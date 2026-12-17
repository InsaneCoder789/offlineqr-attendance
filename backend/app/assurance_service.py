"""Assurance engine: collects independent presence evidence and combines it into a level.

Public API (see docs/web-presence/CONTRACT.md):
    record_evidence(conn, *, session_id, student_id, kind, verified, points, signal, proof_id=None) -> UUID
    assess(conn, session_id, student_id) -> dict
    apply_assessment(conn, session_id, student_id) -> dict
    policy_for(conn, session_id) -> dict

All functions take an open psycopg connection that uses ``dict_row`` and run inside the caller's transaction.
"""
from __future__ import annotations

import json
from uuid import UUID

KINDS = (
    "QR_EPOCH", "DEVICE_KEY", "PASSKEY_UV", "WIFI_ASSOCIATION", "ROOM_BEACON",
    "NETWORK_EGRESS", "HW_ATTESTATION", "ANOMALY", "SPOT_CHECK",
    "WIFI_SIGNAL", "SEAT_TAG", "SIGNAL_MISMATCH", "SEAT_MISMATCH", "STACKED",
)
# Kinds that only ever lower the score. Each counts once; ANOMALY is handled separately (it can be resolved by a human).
PENALTY_KINDS = ("SIGNAL_MISMATCH", "SEAT_MISMATCH", "STACKED")
DEFAULT_POINTS = {
    "QR_EPOCH": 0, "DEVICE_KEY": 50, "PASSKEY_UV": 35, "WIFI_ASSOCIATION": 30, "ROOM_BEACON": 25,
    "NETWORK_EGRESS": 10, "HW_ATTESTATION": 10, "SPOT_CHECK": 15,
    "WIFI_SIGNAL": 20, "SEAT_TAG": 10,
}
LEVELS = ("HIGH", "OK", "REVIEW")
NETWORK_KINDS = ("NETWORK_EGRESS", "WIFI_ASSOCIATION", "ROOM_BEACON", "WIFI_SIGNAL")
FALLBACK_POLICY = {"min_ok": 50, "min_high": 70, "require_kinds": []}

# Plain names a teacher understands, used in "required evidence missing" reasons.
KIND_LABELS = {
    "QR_EPOCH": "a current QR code scan",
    "DEVICE_KEY": "the registered phone app",
    "PASSKEY_UV": "phone unlock with biometrics or a screen lock",
    "WIFI_ASSOCIATION": "a campus Wi-Fi connection in the room",
    "ROOM_BEACON": "the room beacon",
    "NETWORK_EGRESS": "a campus network address",
    "HW_ATTESTATION": "a secure-chip check of the phone",
    "SPOT_CHECK": "a passed mid-class check",
    "WIFI_SIGNAL": "a Wi-Fi signal that fits the room",
    "SEAT_TAG": "a scan of the seat tag",
}
VERIFIED_REASONS = {
    "QR_EPOCH": "Scanned the live QR code",
    "DEVICE_KEY": "Registered phone app signed the proof",
    "PASSKEY_UV": "Phone was unlocked with biometrics",
    "WIFI_ASSOCIATION": "Connected to campus Wi-Fi in this room",
    "ROOM_BEACON": "Room beacon confirmed the student was in the room",
    "NETWORK_EGRESS": "Request came from the campus network",
    "HW_ATTESTATION": "Phone passed a secure-chip check",
    "SPOT_CHECK": "Passed the mid-class check",
    "WIFI_SIGNAL": "The room's Wi-Fi signals fit this room",
    "SEAT_TAG": "Scanned the tag on the claimed seat",
}
PENALTY_REASONS = {
    "SIGNAL_MISMATCH": "The Wi-Fi signals do not fit this room",
    "SEAT_MISMATCH": "The Wi-Fi signals do not fit the claimed seat",
    "STACKED": "Another phone at a far seat has the same Wi-Fi signals",
}
UNVERIFIED_REASONS = {
    "QR_EPOCH": "The QR code was not confirmed as current",
    "SPOT_CHECK": "Did not pass the mid-class check",
}


def record_evidence(conn, *, session_id, student_id, kind: str, verified: bool, points: int,
                    signal: dict, proof_id=None) -> UUID:
    """Store one evidence row. Recording the same (proof_id, kind) again returns the first row unchanged."""
    if kind not in KINDS:
        raise ValueError(f"Unknown evidence kind: {kind}")
    points = int(points)
    points = -abs(points) if kind == "ANOMALY" or kind in PENALTY_KINDS else max(points, 0)
    payload = json.dumps(signal or {}, default=str)
    if proof_id is not None:
        row = conn.execute(
            """
            INSERT INTO presence_evidence (session_id, student_id, proof_id, kind, verified, points, signal)
            VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb)
            ON CONFLICT (proof_id, kind) WHERE proof_id IS NOT NULL
            DO UPDATE SET proof_id = presence_evidence.proof_id
            RETURNING id
            """,
            [session_id, student_id, proof_id, kind, verified, points, payload],
        ).fetchone()
    else:
        row = conn.execute(
            """
            INSERT INTO presence_evidence (session_id, student_id, kind, verified, points, signal)
            VALUES (%s, %s, %s, %s, %s, %s::jsonb)
            RETURNING id
            """,
            [session_id, student_id, kind, verified, points, payload],
        ).fetchone()
    return row["id"]


def policy_for(conn, session_id) -> dict:
    """Course policy for the session's course offering, else the institution default, else built-in values."""
    row = conn.execute(
        """
        SELECT p.min_ok, p.min_high, p.require_kinds
        FROM attendance_sessions s
        LEFT JOIN assurance_policies p ON p.course_offering_id = s.course_offering_id
        WHERE s.id = %s
        """,
        [session_id],
    ).fetchone()
    if row is None or row["min_ok"] is None:
        row = conn.execute(
            "SELECT min_ok, min_high, require_kinds FROM assurance_policies WHERE course_offering_id IS NULL"
        ).fetchone()
    if row is None:
        return dict(FALLBACK_POLICY, require_kinds=[])
    return {"min_ok": row["min_ok"], "min_high": row["min_high"], "require_kinds": list(row["require_kinds"] or [])}


def assess(conn, session_id, student_id) -> dict:
    policy = policy_for(conn, session_id)
    rows = conn.execute(
        """
        SELECT kind, verified, points, observed_at, signal
        FROM presence_evidence
        WHERE session_id = %s AND student_id = %s
        ORDER BY observed_at, created_at
        """,
        [session_id, student_id],
    ).fetchall()

    # An anomaly a human has resolved (a false alarm) no longer lowers the score.
    flagged = [str(r["signal"]["anomaly_id"]) for r in rows
               if r["kind"] == "ANOMALY" and isinstance(r["signal"], dict) and r["signal"].get("anomaly_id")]
    resolved_ids: set[str] = set()
    if flagged:
        resolved_ids = {str(r["id"]) for r in conn.execute(
            "SELECT id FROM anomalies WHERE id = ANY(%s::uuid[]) AND state = 'resolved'", [flagged]).fetchall()}

    # Each positive kind counts once (best verified row), so duplicate rows never inflate the score.
    best: dict[str, dict] = {}
    anomalies: list[dict] = []
    penalties: dict[str, dict] = {}
    for row in rows:
        if row["kind"] == "ANOMALY":
            signal = row["signal"] if isinstance(row["signal"], dict) else {}
            if row["verified"] and str(signal.get("anomaly_id")) not in resolved_ids:
                anomalies.append(row)
            continue
        if row["kind"] in PENALTY_KINDS:
            if row["verified"] and row["kind"] not in penalties:
                penalties[row["kind"]] = row
            continue
        current = best.get(row["kind"])
        if current is None or (row["verified"], row["points"]) > (current["verified"], current["points"]):
            best[row["kind"]] = row

    verified_kinds = {k for k, r in best.items() if r["verified"]}
    reasons: list[str] = []
    gate_open = "QR_EPOCH" in verified_kinds
    if not gate_open:
        score = 0
        reasons.append(UNVERIFIED_REASONS["QR_EPOCH"])
    else:
        score = sum(r["points"] for k, r in best.items() if r["verified"])
        score -= sum(abs(r["points"]) for r in anomalies)
        score -= sum(abs(r["points"]) for r in penalties.values())
        score = max(0, min(100, score))
        for kind in KINDS:
            if kind in verified_kinds and kind in VERIFIED_REASONS:
                reasons.append(VERIFIED_REASONS[kind])
        if not any(k in verified_kinds for k in NETWORK_KINDS):
            reasons.append("No campus network evidence")
        if "SPOT_CHECK" in best and not best["SPOT_CHECK"]["verified"]:
            reasons.append(UNVERIFIED_REASONS["SPOT_CHECK"])
        for kind, _row in penalties.items():
            reasons.append(PENALTY_REASONS[kind])
        for row in anomalies:
            detail = (row["signal"] or {}).get("detail") if isinstance(row["signal"], dict) else None
            reasons.append(str(detail) if detail else "Unusual activity was detected")

    if not gate_open:
        level = "REVIEW"
    elif score >= policy["min_high"]:
        level = "HIGH"
    elif score >= policy["min_ok"]:
        level = "OK"
    else:
        level = "REVIEW"
    if gate_open:
        for kind in policy["require_kinds"]:
            if kind not in verified_kinds:
                reasons.append(f"Required evidence is missing: {KIND_LABELS.get(kind, kind.lower())}")
                level = "REVIEW"
    return {
        "score": score,
        "level": level,
        "needs_review": level == "REVIEW",
        "reasons": reasons,
        "evidence": [
            {"kind": r["kind"], "verified": r["verified"], "points": r["points"], "observed_at": r["observed_at"]}
            for r in rows
        ],
    }


def apply_assessment(conn, session_id, student_id) -> dict:
    """Assess and store level and needs_review on the attendance record. A faculty decision is never overwritten."""
    result = assess(conn, session_id, student_id)
    conn.execute(
        """
        UPDATE attendance_records
        SET assurance_level = %(level)s,
            needs_review = CASE WHEN review_state IN ('CONFIRMED', 'REJECTED') THEN false ELSE %(needs_review)s END,
            review_state = CASE
                WHEN review_state IN ('CONFIRMED', 'REJECTED') THEN review_state
                WHEN %(needs_review)s THEN 'PENDING'
                ELSE 'NONE'
            END
        WHERE attendance_session_id = %(session)s AND student_id = %(student)s
        """,
        {"level": result["level"], "needs_review": result["needs_review"], "session": session_id, "student": student_id},
    )
    return result
