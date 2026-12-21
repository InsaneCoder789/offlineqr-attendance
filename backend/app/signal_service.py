"""Wi-Fi signal evidence: controller readings, room fingerprints, seat tags and close-time scoring.

Pure maths lives in ``wifi_signal``. This module is the database glue:

* ``ingest_readings``  stores what each access point heard from a phone (controller report, idempotent).
* ``save_fingerprint`` / ``load_fingerprint`` keep a room's survey-walk fingerprint.
* ``seat_token`` / ``check_seat_token`` prove a student scanned the tag on the claimed seat (NFC tag or rotating QR).
* ``seat_tag_evidence`` is cheap and runs at scan time; ``score_session`` runs when a session closes.

Everything here is evidence: it raises or lowers a score and never rejects a scan.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from . import assurance_service as assurance
from . import presence_network as pn
from . import wifi_signal as ws

logger = logging.getLogger("offlineqr.signal")

MAX_READINGS_PER_EVENT = 32
MAX_EVENTS_PER_CALL = 5000
READING_WINDOW = timedelta(seconds=90)      # a reading counts for a scan this close in time
QR_SEAT_WINDOW_SECONDS = 30                 # a rotating seat QR changes this often
QR_SEAT_SKEW_WINDOWS = 1
SEAT_TOKEN_BYTES = 12
_SEAT_DOMAIN = b"offlineqr.seat.v1\x00"
_FP_TTL = 60.0
_fp_cache: dict[str, tuple[float, ws.RoomFingerprint | None, str]] = {}


# --------------------------------------------------------------------------------------------------
# Fingerprints
# --------------------------------------------------------------------------------------------------

def fingerprint_to_json(fp: ws.RoomFingerprint) -> dict:
    return {
        "room_index": fp.room_index, "ap_ids": fp.ap_ids, "seat_means": fp.seat_means,
        "seat_xy": {k: list(v) for k, v in fp.seat_xy.items()}, "room_mean": fp.room_mean, "room_sigma": fp.room_sigma,
    }


def fingerprint_from_json(data: dict) -> ws.RoomFingerprint:
    fp = ws.RoomFingerprint(int(data["room_index"]), [str(a) for a in data["ap_ids"]])
    fp.seat_means = {str(k): [float(x) for x in v] for k, v in data["seat_means"].items()}
    fp.seat_xy = {str(k): (float(v[0]), float(v[1])) for k, v in data["seat_xy"].items()}
    fp.room_mean = [float(x) for x in data["room_mean"]]
    fp.room_sigma = [float(x) for x in data["room_sigma"]]
    return fp


def build_from_survey(room: str, ap_macs: list[str], room_ap_mac: str,
                      spots: dict[str, dict]) -> ws.RoomFingerprint:
    """spots: seat id -> {"x": m, "z": m, "samples": [{ap_mac: dbm, ...}, ...]} from a survey walk with one phone."""
    macs = [pn.normalise_mac(m) for m in ap_macs]
    own = pn.normalise_mac(room_ap_mac)
    if own is None or any(m is None for m in macs) or own not in macs:
        raise ValueError("Access point list must include the room's own access point, all as valid addresses.")
    survey = {}
    for seat, spot in spots.items():
        samples = []
        for sample in spot.get("samples", []):
            norm = {pn.normalise_mac(k): v for k, v in sample.items()}
            samples.append([float(norm[m]) if norm.get(m) is not None else ws.FLOOR_DBM for m in macs])
        if len(samples) < 3:
            raise ValueError(f"Seat {seat} needs at least 3 samples.")
        survey[seat] = ((float(spot["x"]), float(spot["z"])), samples)
    if len(survey) < 4:
        raise ValueError("A fingerprint needs at least 4 survey spots.")
    return ws.build_fingerprint(macs.index(own), macs, survey)


def save_fingerprint(conn, room: str, fp: ws.RoomFingerprint, *, profile: str = "strict", admin_id=None) -> None:
    if profile not in ws.PROFILES:
        raise ValueError("Unknown profile.")
    key = pn.room_key(room)
    conn.execute(
        """
        INSERT INTO room_fingerprints (room, fingerprint, profile, surveyed_by, surveyed_at)
        VALUES (%s, %s::jsonb, %s, %s, now())
        ON CONFLICT (room) DO UPDATE
          SET fingerprint = EXCLUDED.fingerprint, profile = EXCLUDED.profile,
              surveyed_by = EXCLUDED.surveyed_by, surveyed_at = now()
        """,
        [key, json.dumps(fingerprint_to_json(fp)), profile, admin_id],
    )
    _fp_cache.pop(key, None)


def load_fingerprint(conn, room: str | None) -> tuple[ws.RoomFingerprint, str] | None:
    if not room:
        return None
    key = pn.room_key(room)
    cached = _fp_cache.get(key)
    now = time.monotonic()
    if cached and now - cached[0] < _FP_TTL:
        return (cached[1], cached[2]) if cached[1] is not None else None
    row = conn.execute("SELECT fingerprint, profile FROM room_fingerprints WHERE room = %s", [key]).fetchone()
    if row is None:
        _fp_cache[key] = (now, None, "strict")
        return None
    fp = fingerprint_from_json(row["fingerprint"])
    _fp_cache[key] = (now, fp, row["profile"])
    return fp, row["profile"]


# --------------------------------------------------------------------------------------------------
# Controller readings
# --------------------------------------------------------------------------------------------------

def ingest_readings(conn, events: list[dict], *, now: datetime | None = None) -> dict:
    """Store controller reports. Each event: {"identity", "at", "readings": {ap_mac: dbm}}. Replays change nothing."""
    now = now or datetime.now(UTC)
    summary: dict[str, Any] = {"accepted": 0, "duplicates": 0, "rejected": []}
    cache: dict[str, UUID | None] = {}
    for index, raw in enumerate(events[:MAX_EVENTS_PER_CALL]):
        reason = None
        readings: dict[str, int] = {}
        at = None
        identity = raw.get("identity") if isinstance(raw, dict) else None
        if not isinstance(raw, dict):
            reason = "not_an_object"
        elif not isinstance(identity, str) or not identity.strip() or len(identity) > 254 or "\x00" in identity:
            reason = "invalid_identity"
        else:
            at = pn._parse_at(raw.get("at"))  # noqa: SLF001 - shared timestamp parser
            raw_readings = raw.get("readings")
            if at is None:
                reason = "invalid_timestamp"
            elif at > now + pn.WIFI_FUTURE_TOLERANCE:
                reason = "timestamp_in_future"
            elif at < now - pn.WIFI_MAX_AGE:
                reason = "timestamp_too_old"
            elif not isinstance(raw_readings, dict) or not raw_readings or len(raw_readings) > MAX_READINGS_PER_EVENT:
                reason = "invalid_readings"
            else:
                for mac, dbm in raw_readings.items():
                    norm = pn.normalise_mac(mac)
                    if norm is None or isinstance(dbm, bool) or not isinstance(dbm, (int, float)) or not -120 <= dbm <= 0:
                        reason = "invalid_readings"
                        break
                    readings[norm] = int(round(dbm))
        if reason:
            summary["rejected"].append({"index": index, "reason": reason})
            continue
        identity = identity.strip()
        student_id = pn.resolve_student_id(conn, identity, cache)
        created = conn.execute(
            """
            INSERT INTO wifi_signal_readings (identity, student_id, observed_at, readings)
            VALUES (%s, %s, %s, %s::jsonb) ON CONFLICT (identity, observed_at) DO NOTHING
            """,
            [identity, student_id, at, json.dumps(readings)],
        ).rowcount
        summary["accepted" if created else "duplicates"] += 1
    return summary


def _vector(readings: dict[str, int], fp: ws.RoomFingerprint) -> list[float]:
    return [float(readings[m]) if m in readings else ws.FLOOR_DBM for m in fp.ap_ids]


def reading_near(conn, student_id: UUID, at: datetime) -> dict[str, int] | None:
    row = conn.execute(
        """
        SELECT readings FROM wifi_signal_readings
        WHERE student_id = %s AND observed_at BETWEEN %s AND %s
        ORDER BY abs(extract(epoch FROM (observed_at - %s))) LIMIT 1
        """,
        [student_id, at - READING_WINDOW, at + READING_WINDOW, at],
    ).fetchone()
    return None if row is None else row["readings"]


# --------------------------------------------------------------------------------------------------
# Seat tags (NFC sticker or rotating QR)
# --------------------------------------------------------------------------------------------------

def _seat_mac(room_key_bytes: bytes, room: str, seat_id: str, mode: str, window: int) -> str:
    message = _SEAT_DOMAIN + pn.room_key(room).encode() + b"\x00" + seat_id.encode() + b"\x00" + mode.encode() + b"\x00" + str(window).encode()
    return pn.b64url(hmac.new(room_key_bytes, message, hashlib.sha256).digest()[:SEAT_TOKEN_BYTES])


def seat_token(room_key_bytes: bytes, room: str, seat_id: str, mode: str = "nfc", at: datetime | None = None) -> str:
    """'n.<mac>' for a fixed NFC sticker, 'q.<mac>' for a QR that rotates every 30 seconds."""
    if mode == "nfc":
        return "n." + _seat_mac(room_key_bytes, room, seat_id, "n", 0)
    if mode == "qr":
        window = int((at or datetime.now(UTC)).timestamp()) // QR_SEAT_WINDOW_SECONDS
        return "q." + _seat_mac(room_key_bytes, room, seat_id, "q", window)
    raise ValueError("mode must be 'nfc' or 'qr'")


def check_seat_token(room_key_bytes: bytes, room: str, seat_id: str, token: str, at: datetime) -> str | None:
    """Return 'nfc' or 'qr' when the token is valid for the seat, else None. Constant time per window."""
    if not isinstance(token, str) or len(token) > 64 or len(token) < 3 or token[1] != "." or not seat_id or len(seat_id) > 40:
        return None
    mode = token[0]
    if mode == "n":
        ok = hmac.compare_digest(("n." + _seat_mac(room_key_bytes, room, seat_id, "n", 0)).encode(), token.encode("utf-8", "ignore"))
        return "nfc" if ok else None
    if mode == "q":
        current = int(pn._as_utc(at).timestamp()) // QR_SEAT_WINDOW_SECONDS  # noqa: SLF001
        ok = False
        for window in range(current - QR_SEAT_SKEW_WINDOWS, current + QR_SEAT_SKEW_WINDOWS + 1):
            ok |= hmac.compare_digest(("q." + _seat_mac(room_key_bytes, room, seat_id, "q", window)).encode(), token.encode("utf-8", "ignore"))
        return "qr" if ok else None
    return None


def seat_tag_evidence(conn, *, session_id: UUID, room: str | None, seat_id: str | None, token: str | None, at: datetime) -> dict | None:
    """SEAT_TAG evidence for a scan, or None when the student sent no seat. Never raises."""
    if not seat_id and not token:
        return None
    base = {"kind": "SEAT_TAG", "verified": False, "points": 0}
    if not room or not seat_id or not token:
        return {**base, "signal": {"seat_id": seat_id, "reason": "incomplete"}}
    try:
        row = pn._beacon_row(conn, room)  # noqa: SLF001
        if row is None:
            return {**base, "signal": {"seat_id": seat_id, "reason": "room_has_no_key"}}
        key = pn.derive_room_key(row["room"], row["key_id"])
        mode = check_seat_token(key, row["room"], seat_id, token, at)
    except Exception:  # noqa: BLE001 - evidence must never break a scan
        logger.exception("seat tag check failed")
        return {**base, "signal": {"seat_id": seat_id, "reason": "error"}}
    if mode is None:
        return {**base, "signal": {"seat_id": seat_id, "reason": "token_invalid"}}
    return {**base, "verified": True, "points": ws.POINTS["SEAT_TAG"], "signal": {"seat_id": seat_id, "mode": mode}}


# --------------------------------------------------------------------------------------------------
# Close-time scoring
# --------------------------------------------------------------------------------------------------

SIGNAL_KINDS = ("WIFI_SIGNAL", "SIGNAL_MISMATCH", "SEAT_MISMATCH", "STACKED")


def score_session(conn, session_id: UUID) -> dict:
    """Score every scanned student's signals against the room fingerprint, then re-assess them.

    Idempotent: earlier signal rows for the session are replaced. Returns counts for the caller and the scale test.
    """
    out = {"room": None, "scored": 0, "no_reading": 0, "mismatch": 0, "stacked": 0, "reassessed": 0, "skipped": None}
    room = pn.session_room(conn, session_id)
    out["room"] = room
    loaded = load_fingerprint(conn, room)
    if loaded is None:
        out["skipped"] = "no_fingerprint"
        return out
    fp, profile_name = loaded
    profile = ws.PROFILES[profile_name]
    scans = conn.execute(
        """
        SELECT e.student_id, e.observed_at, e.signal, e.verified
        FROM presence_evidence e
        WHERE e.session_id = %s AND e.kind = 'QR_EPOCH' AND e.verified
        """,
        [session_id],
    ).fetchall()
    if not scans:
        out["skipped"] = "no_scans"
        return out
    seats = {r["student_id"]: (r["signal"] or {}).get("seat_id") for r in conn.execute(
        "SELECT student_id, signal FROM presence_evidence WHERE session_id = %s AND kind = 'SEAT_TAG' AND verified", [session_id]).fetchall()}
    # One query for every reading near any scan, then match in memory.
    ids = [s["student_id"] for s in scans]
    low = min(s["observed_at"] for s in scans) - READING_WINDOW
    high = max(s["observed_at"] for s in scans) + READING_WINDOW
    readings_by_student: dict[Any, list[tuple[datetime, dict]]] = {}
    for r in conn.execute(
        "SELECT student_id, observed_at, readings FROM wifi_signal_readings WHERE student_id = ANY(%s::uuid[]) AND observed_at BETWEEN %s AND %s",
        [ids, low, high],
    ).fetchall():
        readings_by_student.setdefault(r["student_id"], []).append((r["observed_at"], r["readings"]))

    obs: dict[Any, ws.Observation] = {}
    for scan in scans:
        sid, at = scan["student_id"], scan["observed_at"]
        near = [(abs((t - at).total_seconds()), rd) for t, rd in readings_by_student.get(sid, ()) if abs(t - at) <= READING_WINDOW]
        if not near:
            out["no_reading"] += 1
            continue
        obs[sid] = ws.relative_vector(_vector(min(near, key=lambda x: x[0])[1], fp), fp.room_index)

    order = list(obs)
    offsets = ws.cohort_offsets(fp, [obs[s] for s in order], [seats.get(s) or "" for s in order])
    stacked = ws.stacked_ids(fp, [(str(s), seats[s], obs[s]) for s in order if seats.get(s)], profile.stack)

    conn.execute("DELETE FROM presence_evidence WHERE session_id = %s AND kind = ANY(%s)", [session_id, list(SIGNAL_KINDS)])
    rows: list[list] = []
    for sid in order:
        result = ws.assess(fp, obs[sid], seats.get(sid), offsets, profile, stacked=str(sid) in stacked)
        out["scored"] += 1
        signal_base = {"z_room": _r(result["z_room"]), "z_seat": _r(result["z_seat"]), "profile": profile_name, "phase": "close"}
        for kind in result["evidence"]:
            if kind == "SEAT_TAG":      # the tag itself is the proof; signal only confirms or contradicts it
                continue
            if kind == "SEAT_MISMATCH" and not seats.get(sid):
                continue
            rows.append([session_id, sid, kind, ws.POINTS[kind], json.dumps(signal_base)])
            out["mismatch"] += kind in ("SIGNAL_MISMATCH", "SEAT_MISMATCH")
            out["stacked"] += kind == "STACKED"
    if rows:
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO presence_evidence (session_id, student_id, kind, verified, points, signal) VALUES (%s, %s, %s, true, %s, %s::jsonb)",
                rows,
            )
    # Re-assess everyone whose evidence changed or could have changed.
    touched = {r[1] for r in rows} | {s["student_id"] for s in scans if s["student_id"] in obs}
    for sid in touched:
        assurance.apply_assessment(conn, session_id, sid)
        out["reassessed"] += 1
    return out


def _r(value: float | None) -> float | None:
    return None if value is None else round(float(value), 2)
