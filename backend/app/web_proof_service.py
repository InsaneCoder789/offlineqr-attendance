"""Web attendance proofs: a QR scan signed with a passkey, verified entirely on the server.

See docs/web-presence/PROTOCOL.md. A proof that passes the QR and passkey checks is ACCEPTED even when the
network evidence is weak: the record then carries ``needs_review`` for the teacher. Only cryptographic
failures, wrong or revoked credentials, stale QR codes, wrong enrolment and replays are REJECTED.
"""
from __future__ import annotations

import logging
import re
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from .attendance_protocol import CLOCK_SKEW_SECONDS
from .attendance_service import _session_by_id, _validate_signed_qr_evidence
from .db import connect
from .errors import ApiError
from .webauthn_service import (
    WebAuthnError,
    canonical_json,
    credential_ref,
    derive_challenge,
    verify_assertion,
)
from . import pq_service
from .config import get_settings

logger = logging.getLogger(__name__)

QR_PROTOCOL = "ATTENDANCE_QR_V1"
MAX_BATCH = 50
MAX_QR_BYTES = 8192
PASSKEY_POINTS = 35
HARDWARE_POINTS = 10
_CAPTURED_AT = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")
_CREDENTIAL_ID = re.compile(r"^[A-Za-z0-9_-]{16,1400}$")
_TEMPORARY = {"TEMPORARY_DATABASE_ERROR", "COORDINATION_UNAVAILABLE"}

REASON_TEXT = {
    "PROOF_MALFORMED": "The scan was not in the expected format.",
    "UNSUPPORTED_PROTOCOL": "This QR code version is not supported.",
    "QR_EXPIRED": "The QR code was no longer current when it was scanned.",
    "QR_TAMPERED": "The QR code does not match the class session.",
    "INVALID_QR_SIGNATURE": "The QR code signature could not be verified.",
    "QR_KEY_MISMATCH": "The QR code does not belong to this class session.",
    "SESSION_NOT_FOUND": "The class session was not found.",
    "SESSION_CLOSED": "This class session no longer accepts attendance.",
    "STUDENT_NOT_ELIGIBLE": "The student is not on this class roster.",
    "PASSKEY_NOT_FOUND": "No passkey is registered with this id.",
    "PASSKEY_NOT_OWNER": "This passkey belongs to another student.",
    "PASSKEY_REVOKED": "This passkey is no longer active.",
    "CHALLENGE_MISMATCH": "The unlock was not bound to this scan.",
    "ORIGIN_NOT_ALLOWED": "The unlock came from an unrecognised web address.",
    "RP_ID_MISMATCH": "The unlock was made for a different site.",
    "USER_NOT_PRESENT": "The phone did not confirm someone was present.",
    "USER_NOT_VERIFIED": "The phone was not unlocked with biometrics or a screen lock.",
    "INVALID_ASSERTION": "The passkey signature could not be verified.",
    "PQ_SIGNATURE_INVALID": "The post-quantum signature did not verify.",
    "PQ_SIGNATURE_REQUIRED": "A post-quantum signature is required for this passkey.",
    "PQ_KEY_INVALID": "The post-quantum key is not valid.",
    "COUNTER_ROLLBACK": "The passkey looks cloned or replayed.",
    "PROOF_CONFLICT": "This proof id was already used for another scan.",
    "TEMPORARY_DATABASE_ERROR": "The server is busy. The scan will be retried.",
}
# Failures worth an audit row even though the transaction rolls back.
_AUDITED = {"COUNTER_ROLLBACK", "PASSKEY_NOT_OWNER", "CHALLENGE_MISMATCH", "PQ_SIGNATURE_INVALID", "PQ_SIGNATURE_REQUIRED", "INVALID_ASSERTION", "ORIGIN_NOT_ALLOWED", "RP_ID_MISMATCH"}


class _Reject(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def submit_web_proof(student_id: UUID, payload: Any, client_ip: str | None = None, conn=None) -> dict[str, Any]:
    """Verify and record one web proof. Never raises for bad input: the result carries the error code."""
    proof_id = _proof_id(payload)
    try:
        parsed = _parse(payload)
    except _Reject as exc:
        return _rejection(proof_id, exc.code)
    try:
        if conn is not None:
            with conn.transaction():
                return _accept(conn, student_id, parsed, client_ip)
        with connect() as own:
            with own.transaction():
                return _accept(own, student_id, parsed, client_ip)
    except (_Reject, WebAuthnError, ApiError) as exc:
        code = exc.code
        if code not in REASON_TEXT:
            code = "QR_EXPIRED" if code.startswith("QR_") else code
        logger.info("web proof rejected code=%s", code)
        if code in _AUDITED:
            _audit_failure(conn, student_id, parsed["proof_id"], code)
        return _rejection(parsed["proof_id"], code, retryable=code in _TEMPORARY)
    except psycopg.Error:
        logger.exception("web proof database error")
        return _rejection(parsed["proof_id"], "TEMPORARY_DATABASE_ERROR", retryable=True)


def submit_web_proof_batch(student_id: UUID, items: list, client_ip: str | None = None) -> list[dict[str, Any]]:
    """Process up to 50 proofs. They run in capture order so sign counters advance in order, and results come back
    in the order the client sent them."""
    items = list(items)[:MAX_BATCH]

    def captured(item: Any) -> str:
        value = item.get("captured_at") if isinstance(item, dict) else None
        return value if isinstance(value, str) and _CAPTURED_AT.match(value) else "9999"

    order = sorted(range(len(items)), key=lambda index: (captured(items[index]), index))
    results: dict[int, dict[str, Any]] = {}
    for index in order:
        results[index] = submit_web_proof(student_id, items[index], client_ip)
    return [results[index] for index in range(len(items))]


# ---------------------------------------------------------------------------------------------

def _proof_id(payload: Any) -> str | None:
    value = payload.get("proof_id") if isinstance(payload, dict) else None
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        return None


def _parse(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise _Reject("PROOF_MALFORMED")
    proof_id = _proof_id(payload)
    if proof_id is None:
        raise _Reject("PROOF_MALFORMED")
    captured_at = payload.get("captured_at")
    if not isinstance(captured_at, str) or not _CAPTURED_AT.match(captured_at):
        raise _Reject("PROOF_MALFORMED")
    try:
        captured = datetime.strptime(captured_at, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=UTC)
    except ValueError:
        raise _Reject("PROOF_MALFORMED") from None
    credential_id = payload.get("credential_id")
    if not isinstance(credential_id, str) or not _CREDENTIAL_ID.match(credential_id):
        raise _Reject("PROOF_MALFORMED")
    qr = payload.get("qr_payload")
    if not isinstance(qr, dict):
        raise _Reject("PROOF_MALFORMED")
    if qr.get("protocol_version") != QR_PROTOCOL:
        raise _Reject("UNSUPPORTED_PROTOCOL")
    for key in ("issued_at", "expires_at", "challenge", "key_id", "signature"):
        if not isinstance(qr.get(key), str) or not qr[key] or len(qr[key]) > 512:
            raise _Reject("PROOF_MALFORMED")
    epoch = qr.get("epoch")
    if isinstance(epoch, bool) or not isinstance(epoch, int) or epoch < 0:
        raise _Reject("PROOF_MALFORMED")
    try:
        session_id = UUID(str(qr.get("session_id")))
        encoded = canonical_json(qr)
    except (ValueError, WebAuthnError):
        raise _Reject("PROOF_MALFORMED") from None
    if len(encoded) > MAX_QR_BYTES:
        raise _Reject("PROOF_MALFORMED")
    if not isinstance(payload.get("assertion"), dict):
        raise _Reject("PROOF_MALFORMED")
    beacon = payload.get("beacon_token")
    if beacon is not None and (not isinstance(beacon, str) or len(beacon) > 256):
        raise _Reject("PROOF_MALFORMED")
    seat_id, seat_token = payload.get("seat_id"), payload.get("seat_token")
    for value, limit in ((seat_id, 40), (seat_token, 64)):
        if value is not None and (not isinstance(value, str) or len(value) > limit):
            raise _Reject("PROOF_MALFORMED")
    pq_signature = payload.get("pq_signature")
    if pq_signature is not None and (not isinstance(pq_signature, str) or len(pq_signature) > 6000):
        raise _Reject("PROOF_MALFORMED")
    hint = payload.get("device_hint")
    if hint is not None and (not isinstance(hint, str) or len(hint) > 120):
        raise _Reject("PROOF_MALFORMED")
    return {
        "proof_id": proof_id, "captured_at": captured_at, "captured": captured, "credential_id": credential_id,
        "qr": qr, "session_id": session_id, "assertion": payload["assertion"], "beacon": beacon, "seat_id": seat_id, "seat_token": seat_token, "hint": hint, "pq_signature": pq_signature,
    }


def _accept(conn, student_id: UUID, proof: dict[str, Any], client_ip: str | None) -> dict[str, Any]:
    proof_id = UUID(proof["proof_id"])
    prior = conn.execute(
        "SELECT student_id, attendance_record_id FROM web_attendance_proofs WHERE proof_id = %s", [proof_id]
    ).fetchone()
    if prior is not None:
        if prior["student_id"] != student_id:
            raise _Reject("PROOF_CONFLICT")
        return _already_accepted(conn, proof["proof_id"], prior["attendance_record_id"])

    session = _session_by_id(conn, proof["session_id"])
    now = datetime.now(UTC)
    _check_session_open(session, proof["captured"], now)
    if conn.execute(
        "SELECT 1 FROM attendance_session_roster WHERE attendance_session_id = %s AND student_id = %s",
        [proof["session_id"], student_id],
    ).fetchone() is None:
        raise _Reject("STUDENT_NOT_ELIGIBLE")

    qr = proof["qr"]
    try:
        _validate_signed_qr_evidence(
            conn,
            {
                "session_id": proof["session_id"], "qr_epoch": qr["epoch"], "qr_challenge": qr["challenge"],
                "qr_issued_at": qr["issued_at"], "qr_expires_at": qr["expires_at"], "qr_signature": qr["signature"],
                "qr_captured_at": proof["captured_at"],
            },
            session,
        )
    except ApiError as exc:
        if exc.code in {"QR_EXPIRED", "QR_TAMPERED", "INVALID_QR_SIGNATURE", "QR_KEY_MISMATCH", "SESSION_NOT_FOUND"}:
            raise _Reject(exc.code) from None
        if exc.code == "SESSION_AUTHORIZATION_NOT_FOUND":
            raise _Reject("QR_KEY_MISMATCH") from None
        raise

    credential = conn.execute(
        """
        SELECT id, student_id, public_key, sign_count, status, revoked_at, attestation_level, aaguid, backup_eligible,
               pq_public_key
        FROM webauthn_credentials WHERE credential_id = %s FOR UPDATE
        """,
        [proof["credential_id"]],
    ).fetchone()
    if credential is None:
        raise _Reject("PASSKEY_NOT_FOUND")
    if credential["student_id"] != student_id:
        raise _Reject("PASSKEY_NOT_OWNER")
    revoked_after_capture = False
    if credential["status"] != "ACTIVE":
        # A passkey replaced after the scan was captured still vouches for a scan made while it was active.
        revoked_at = credential["revoked_at"]
        if credential["status"] == "REVOKED" and revoked_at is not None and proof["captured"] <= revoked_at:
            revoked_after_capture = True
        else:
            raise _Reject("PASSKEY_REVOKED")

    expected = derive_challenge(
        qr_payload=qr, student_id=student_id, captured_at=proof["captured_at"], proof_id=proof["proof_id"]
    )
    result = verify_assertion(
        credential_id=proof["credential_id"],
        public_key=bytes(credential["public_key"]),
        stored_sign_count=int(credential["sign_count"]),
        expected_challenge=expected,
        assertion=proof["assertion"],
    )

    # Hybrid check: the post-quantum signature must verify too, and it is bound to the passkey signature above.
    proof["pq_algorithm"] = pq_service.check_proof(
        stored_public_key=credential["pq_public_key"], required=get_settings().webauthn_require_pq,
        pq_signature=proof["pq_signature"], challenge=expected, assertion=proof["assertion"],
    )

    existing = conn.execute(
        "SELECT id, status::text AS status FROM attendance_records WHERE attendance_session_id = %s AND student_id = %s FOR UPDATE",
        [proof["session_id"], student_id],
    ).fetchone()
    conn.execute(
        "UPDATE webauthn_credentials SET sign_count = GREATEST(sign_count, %s), last_used_at = now() WHERE id = %s",
        [result["sign_count"], credential["id"]],
    )
    if existing is not None and existing["status"] == "PRESENT":
        record_id = existing["id"]
        _remember(conn, proof_id, student_id, proof, credential["id"], record_id, result["sign_count"])
        return _already_accepted(conn, proof["proof_id"], record_id)

    record = conn.execute(
        """
        INSERT INTO attendance_records (attendance_session_id, student_id, status, method, technical_state, recorded_at)
        VALUES (%s, %s, 'PRESENT', 'WEB_PASSKEY', 'SERVER_VERIFIED', %s)
        ON CONFLICT (attendance_session_id, student_id)
        DO UPDATE SET status = 'PRESENT', method = 'WEB_PASSKEY', technical_state = 'SERVER_VERIFIED',
                      recorded_at = excluded.recorded_at, updated_at = now()
        RETURNING id
        """,
        [proof["session_id"], student_id, proof["captured"]],
    ).fetchone()
    record_id = record["id"]
    _remember(conn, proof_id, student_id, proof, credential["id"], record_id, result["sign_count"])
    conn.execute(
        """
        INSERT INTO audit_logs (actor_type, actor_id, event_type, entity_type, entity_id, metadata)
        VALUES ('STUDENT', %s, 'WEB_PROOF_ACCEPTED', 'attendance_record', %s, %s)
        """,
        [student_id, record_id, Jsonb({"credential_ref": credential_ref(proof["credential_id"])})],
    )

    assessment = _collect_evidence(
        conn, student_id, proof, credential, record_id, client_ip, now, revoked_after_capture
    )
    return {
        "proof_id": proof["proof_id"],
        "result": "ACCEPTED",
        "attendance_record_id": record_id,
        "assurance_level": assessment["level"],
        "needs_review": assessment["needs_review"],
        "reasons": assessment["reasons"],
        "retryable": False,
    }


def _collect_evidence(conn, student_id, proof, credential, record_id, client_ip, now, revoked_after_capture) -> dict:
    session_id = proof["session_id"]
    proof_uuid = UUID(proof["proof_id"])
    try:
        from . import assurance_service
        from . import presence_network
    except ImportError:  # the evidence modules ship separately: fail safe to review, never to rejection
        logger.warning("assurance modules unavailable; web proof stored for review")
        return {"level": "REVIEW", "needs_review": True, "reasons": ["Presence evidence was unavailable, so a teacher should review this."]}

    def record(kind: str, verified: bool, points: int, signal: dict) -> None:
        assurance_service.record_evidence(
            conn, session_id=session_id, student_id=student_id, kind=kind, verified=verified,
            points=points, signal=signal, proof_id=proof_uuid,
        )

    record("QR_EPOCH", True, 0, {"epoch": proof["qr"]["epoch"], "channel": "web"})
    record(
        "PASSKEY_UV", True, PASSKEY_POINTS,
        {
            "credential_ref": credential_ref(proof["credential_id"]),
            "attestation": credential["attestation_level"],
            "backup_eligible": bool(credential["backup_eligible"]),
            "aaguid": credential["aaguid"],
            "revoked_after_capture": revoked_after_capture,
            "device_hint": proof["hint"],
            "post_quantum": proof.get("pq_algorithm"),
        },
    )
    if credential["attestation_level"] == "HARDWARE":
        record("HW_ATTESTATION", True, HARDWARE_POINTS, {"source": "passkey_attestation", "aaguid": credential["aaguid"]})
    for item in presence_network.network_evidence(
        conn, session_id=session_id, student_id=student_id, client_ip=client_ip,
        beacon_token=proof["beacon"], at=proof["captured"],
    ):
        record(item["kind"], bool(item["verified"]), int(item.get("points", 0)), item.get("signal") or {})
    seat_item = _seat_evidence(conn, session_id, proof)
    if seat_item is not None:
        record(seat_item["kind"], bool(seat_item["verified"]), int(seat_item.get("points", 0)), seat_item.get("signal") or {})
    assessment = assurance_service.apply_assessment(conn, session_id, student_id)
    reasons = list(assessment.get("reasons") or [])
    if revoked_after_capture:
        reasons.append("The passkey was replaced after this scan, so a teacher may want to check it.")
        conn.execute(
            "UPDATE attendance_records SET needs_review = true, review_state = COALESCE(NULLIF(review_state, 'NONE'), 'PENDING') WHERE id = %s",
            [record_id],
        )
        assessment = dict(assessment, needs_review=True)
    return {"level": assessment["level"], "needs_review": bool(assessment["needs_review"]), "reasons": reasons}


def _seat_evidence(conn, session_id, proof) -> dict | None:
    """SEAT_TAG evidence from the optional seat tag in the proof. Never raises; a savepoint isolates failures."""
    if not proof.get("seat_id") and not proof.get("seat_token"):
        return None
    from . import presence_network, signal_service
    try:
        with conn.transaction():
            room = presence_network.session_room(conn, session_id)
            return signal_service.seat_tag_evidence(
                conn, session_id=session_id, room=room, seat_id=proof.get("seat_id"),
                token=proof.get("seat_token"), at=proof["captured"],
            )
    except Exception:  # noqa: BLE001
        logger.exception("seat evidence failed")
        return None


def _check_session_open(session: dict, captured: datetime, now: datetime) -> None:
    state = session["state"]
    if state == "ACTIVE":
        pass
    elif state == "SYNCING":
        until = session.get("reconcile_until")
        if until is not None and now > until:
            raise _Reject("SESSION_CLOSED")
    else:
        raise _Reject("SESSION_CLOSED")
    skew = timedelta(seconds=CLOCK_SKEW_SECONDS)
    started = session.get("started_at")
    closed = session.get("closed_at")
    if started is not None and captured < started - skew:
        raise _Reject("QR_EXPIRED")
    if closed is not None and captured > closed + skew:
        raise _Reject("QR_EXPIRED")


def _remember(conn, proof_id, student_id, proof, credential_row_id, record_id, sign_count) -> None:
    conn.execute(
        """
        INSERT INTO web_attendance_proofs (
            proof_id, student_id, attendance_session_id, credential_row_id, attendance_record_id, captured_at, sign_count
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (proof_id) DO NOTHING
        """,
        [proof_id, student_id, proof["session_id"], credential_row_id, record_id, proof["captured"], sign_count],
    )


def _already_accepted(conn, proof_id: str, record_id: UUID) -> dict[str, Any]:
    level, needs_review = None, False
    try:
        with conn.transaction():
            row = conn.execute(
                "SELECT assurance_level, needs_review FROM attendance_records WHERE id = %s", [record_id]
            ).fetchone()
            if row is not None:
                level, needs_review = row["assurance_level"], bool(row["needs_review"])
    except psycopg.errors.UndefinedColumn:  # database without the assurance migration
        pass
    return {
        "proof_id": proof_id,
        "result": "ALREADY_ACCEPTED",
        "attendance_record_id": record_id,
        "assurance_level": level,
        "needs_review": needs_review,
        "reasons": [],
        "retryable": False,
    }


def _rejection(proof_id: str | None, code: str, retryable: bool = False) -> dict[str, Any]:
    return {
        "proof_id": proof_id,
        "result": "REJECTED",
        "assurance_level": None,
        "needs_review": False,
        "reasons": [REASON_TEXT.get(code, "This scan could not be accepted.")],
        "error_code": code,
        "retryable": retryable,
    }


def _audit_failure(conn, student_id: UUID, proof_id: str, code: str) -> None:
    """Record security-relevant failures after the proof's transaction has rolled back."""
    try:
        if conn is not None:
            conn.execute(
                "INSERT INTO audit_logs (actor_type, actor_id, event_type, entity_type, entity_id, metadata) "
                "VALUES ('STUDENT', %s, 'WEB_PROOF_REJECTED', 'web_proof', %s, %s)",
                [student_id, proof_id, Jsonb({"code": code})],
            )
            return
        with connect() as own:
            own.execute(
                "INSERT INTO audit_logs (actor_type, actor_id, event_type, entity_type, entity_id, metadata) "
                "VALUES ('STUDENT', %s, 'WEB_PROOF_REJECTED', 'web_proof', %s, %s)",
                [student_id, proof_id, Jsonb({"code": code})],
            )
    except psycopg.Error:
        logger.warning("could not audit web proof failure")
