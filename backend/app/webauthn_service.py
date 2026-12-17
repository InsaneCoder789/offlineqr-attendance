"""WebAuthn passkeys for browser attendance proofs.

Registration: server-issued challenge, verified with the ``webauthn`` library, then stored as one active
credential per student. Authentication: the challenge is derived on the phone (see ``derive_challenge``) so
scanning works offline, and every check here is done on the server from the submitted bytes.

Nothing in this module logs challenges, assertions or full credential ids.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import re
import secrets
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any
from uuid import UUID

from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb
from webauthn import (
    generate_registration_options,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import (
    base64url_to_bytes,
    bytes_to_base64url,
    options_to_json_dict,
    parse_attestation_object,
)
from webauthn.helpers.cose import COSEAlgorithmIdentifier
from webauthn.helpers.exceptions import (
    InvalidAuthenticationResponse,
    InvalidRegistrationResponse,
)
from webauthn.helpers.structs import (
    AttestationConveyancePreference,
    AuthenticatorAttachment,
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from .config import get_settings
from .db import connect
from .errors import ApiError
from .redis_service import consume_rate_limit

logger = logging.getLogger(__name__)

PROOF_DOMAIN = b"OFFLINEQR_WEB_PROOF_V2"
# SHA-384 (CNSA 2.0): a quantum collision search costs about 2^(n/3), so 384 bits keeps 128 bits where SHA-256 keeps 85.
PROOF_HASH = hashlib.sha384
CHALLENGE_TTL_SECONDS = 300
REGISTRATION_RATE_LIMIT = 10
APPROVAL_VALID_DAYS = 3
SUPPORTED_ALGS = [COSEAlgorithmIdentifier.ECDSA_SHA_256, COSEAlgorithmIdentifier.RSASSA_PKCS1_v1_5_SHA_256]
ROOT_FORMATS = ("packed", "tpm", "android-key", "apple")

_B64URL = re.compile(r"^[A-Za-z0-9_-]+$")


class WebAuthnError(Exception):
    """A verification failure with a stable protocol code (see docs/web-presence/PROTOCOL.md)."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(code)
        self.code = code
        self.message = message or code


# ---------------------------------------------------------------------------------------------
# Encoding helpers and the offline challenge derivation
# ---------------------------------------------------------------------------------------------

def decode_b64url(value: Any, *, max_bytes: int, field: str) -> bytes:
    if not isinstance(value, str) or not value or len(value) > (max_bytes * 4) // 3 + 4 or not _B64URL.match(value):
        raise WebAuthnError("PROOF_MALFORMED", f"{field} is not valid base64url.")
    try:
        return base64url_to_bytes(value)
    except Exception as exc:  # noqa: BLE001 - any decode failure is malformed input
        raise WebAuthnError("PROOF_MALFORMED", f"{field} is not valid base64url.") from exc


def _reject_floats(value: Any) -> None:
    if isinstance(value, float):
        raise WebAuthnError("PROOF_MALFORMED", "The QR payload may not contain fractional numbers.")
    if isinstance(value, dict):
        for item in value.values():
            _reject_floats(item)
    elif isinstance(value, list):
        for item in value:
            _reject_floats(item)


def canonical_json(value: Any) -> bytes:
    """Sorted keys, no whitespace, UTF-8. Floats are refused so every runtime prints the same text."""
    _reject_floats(value)
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def derive_challenge(*, qr_payload: dict, student_id: UUID | str, captured_at: str, proof_id: UUID | str) -> bytes:
    """SHA-384 over the domain tag, the QR payload, the student, the capture time and the proof id."""
    parts = [
        PROOF_DOMAIN,
        canonical_json(qr_payload),
        str(student_id).lower().encode("ascii"),
        captured_at.encode("ascii"),
        str(proof_id).lower().encode("ascii"),
    ]
    return PROOF_HASH(b"\x00".join(parts)).digest()


def credential_ref(credential_id: str) -> str:
    """Short, non-reversible label for logs and evidence. Never the credential id itself."""
    return hashlib.sha256(credential_id.encode("utf-8")).hexdigest()[:12]


# ---------------------------------------------------------------------------------------------
# Registration
# ---------------------------------------------------------------------------------------------

def registration_options(student_id: UUID) -> dict[str, Any]:
    _rate_limit(student_id)
    settings = get_settings()
    with connect() as conn:
        with conn.transaction():
            student = conn.execute(
                "SELECT roll_number, display_name FROM students WHERE id = %s",
                [student_id],
            ).fetchone()
            if student is None:
                raise ApiError("STUDENT_NOT_FOUND", "Student was not found.", 404)
            existing = conn.execute(
                "SELECT credential_id, user_handle, transports FROM webauthn_credentials WHERE student_id = %s AND status = 'ACTIVE'",
                [student_id],
            ).fetchall()
            handle = existing[0]["user_handle"] if existing else secrets.token_bytes(32)
            challenge = secrets.token_bytes(32)
            row = conn.execute(
                """
                INSERT INTO webauthn_challenges (student_id, purpose, challenge, expires_at)
                VALUES (%s, 'REGISTRATION', %s, now() + (%s || ' seconds')::interval)
                RETURNING id
                """,
                [student_id, challenge, CHALLENGE_TTL_SECONDS],
            ).fetchone()
            conn.execute(
                "DELETE FROM webauthn_challenges WHERE student_id = %s AND (expires_at < now() - interval '1 day' OR used_at IS NOT NULL)",
                [student_id],
            )
    options = generate_registration_options(
        rp_id=settings.webauthn_rp_id,
        rp_name=settings.webauthn_rp_name,
        user_name=student["roll_number"],
        user_display_name=student["display_name"],
        user_id=bytes(handle),
        challenge=challenge,
        timeout=120_000,
        # Direct attestation is only worth asking for when trust roots are loaded to check it against; without them
        # some Android phones return a format that cannot be verified and the registration fails.
        attestation=(
            AttestationConveyancePreference.DIRECT if settings.webauthn_attestation_roots_dir else AttestationConveyancePreference.NONE
        ),
        authenticator_selection=AuthenticatorSelectionCriteria(
            authenticator_attachment=AuthenticatorAttachment.PLATFORM,
            resident_key=ResidentKeyRequirement.PREFERRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=[
            PublicKeyCredentialDescriptor(id=base64url_to_bytes(item["credential_id"])) for item in existing
        ],
        supported_pub_key_algs=SUPPORTED_ALGS,
    )
    return {"challenge_id": row["id"], "options": options_to_json_dict(options)}


def verify_registration(
    student_id: UUID, challenge_id: UUID, credential: dict, label: str | None,
    pq_public_key: str | None = None, pq_enrol_signature: str | None = None,
) -> dict[str, Any]:
    _rate_limit(student_id)
    settings = get_settings()
    label = _clean_label(label)
    if not isinstance(credential, dict):
        raise ApiError("REGISTRATION_INVALID", "The passkey response is not valid.", 400)
    with connect() as conn:
        with conn.transaction():
            # Serialise per student so two registrations cannot both think the slot is free.
            conn.execute("SELECT 1 FROM students WHERE id = %s FOR UPDATE", [student_id])
            challenge = conn.execute(
                """
                UPDATE webauthn_challenges SET used_at = now()
                WHERE id = %s AND student_id = %s AND purpose = 'REGISTRATION' AND used_at IS NULL
                RETURNING challenge, expires_at
                """,
                [challenge_id, student_id],
            ).fetchone()
            if challenge is None:
                raise ApiError("CHALLENGE_NOT_FOUND", "This registration request is not valid. Start again.", 404)
            if challenge["expires_at"] <= datetime.now(UTC):
                raise ApiError("CHALLENGE_EXPIRED", "This registration request expired. Start again.", 410)
            try:
                verified = verify_registration_response(
                    credential=credential,
                    expected_challenge=bytes(challenge["challenge"]),
                    expected_rp_id=settings.webauthn_rp_id,
                    expected_origin=list(settings.webauthn_origins),
                    require_user_presence=True,
                    require_user_verification=True,
                    supported_pub_key_algs=SUPPORTED_ALGS,
                    pem_root_certs_bytes_by_fmt=attestation_roots() or None,
                )
            except InvalidRegistrationResponse as exc:
                logger.warning("passkey registration rejected: %s", exc)
                raise ApiError("REGISTRATION_INVALID", "The passkey could not be verified.", 400) from None
            except Exception as exc:  # noqa: BLE001 - malformed input must never surface as a 500
                logger.warning("passkey registration malformed: %s: %s", type(exc).__name__, exc)
                raise ApiError("REGISTRATION_INVALID", "The passkey response is not valid.", 400) from None

            credential_id = bytes_to_base64url(verified.credential_id)
            level, summary = classify_attestation(verified)
            transports = _transports(credential)
            pq_key = _verified_pq_key(
                pq_public_key, pq_enrol_signature, bytes(challenge["challenge"]), credential_id, settings.webauthn_require_pq
            )
            if conn.execute("SELECT 1 FROM webauthn_credentials WHERE credential_id = %s", [credential_id]).fetchone():
                raise ApiError("CREDENTIAL_EXISTS", "This passkey is already registered.", 409)

            replaced = _authorize_activation(conn, student_id)
            handle = _user_handle(conn, student_id)
            try:
                row = conn.execute(
                    """
                    INSERT INTO webauthn_credentials (
                        student_id, credential_id, user_handle, public_key, algorithm, sign_count,
                        transports, status, attestation_level, attestation_summary, aaguid,
                        backup_eligible, label, pq_public_key, pq_algorithm
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, 'ACTIVE', %s, %s, %s, %s, %s, %s, %s)
                    RETURNING id, status, attestation_level, created_at
                    """,
                    [
                        student_id, credential_id, handle, verified.credential_public_key,
                        _public_key_alg(verified.credential_public_key), verified.sign_count, transports,
                        level, Jsonb(summary), verified.aaguid,
                        verified.credential_device_type.value == "multi_device", label,
                        pq_key, "ML-DSA-65" if pq_key else None,
                    ],
                ).fetchone()
            except (pg_errors.UniqueViolation, pg_errors.CheckViolation):
                raise ApiError("REPLACEMENT_REQUIRED", "This student already has an active device or passkey.", 409) from None
            if replaced is not None:
                conn.execute(
                    """
                    UPDATE passkey_replacement_requests
                    SET status = 'COMPLETED', completed_at = now(), new_credential_row_id = %s
                    WHERE id = %s
                    """,
                    [row["id"], replaced],
                )
            _audit(conn, student_id, "PASSKEY_REGISTERED", row["id"], {"attestation": level, "replacement": replaced is not None, "post_quantum": pq_key is not None})
    logger.info("passkey registered ref=%s attestation=%s", credential_ref(credential_id), level)
    return {
        "credential_id": credential_id,
        "status": row["status"],
        "attestation": row["attestation_level"],
        "created_at": row["created_at"],
        "post_quantum": "ML-DSA-65" if pq_key else None,
    }


def _verified_pq_key(public_key: str | None, signature: str | None, challenge: bytes, credential_id: str, required: bool) -> bytes | None:
    """The phone proves it holds the post-quantum private key by signing the registration challenge with it."""
    from . import pq_service  # imported here because pq_service imports this module

    if public_key is None and signature is None:
        if required:
            raise ApiError("PQ_SIGNATURE_REQUIRED", "This college requires a post-quantum key.", 400)
        return None
    if public_key is None or signature is None:
        raise ApiError("PQ_KEY_INVALID", "The post-quantum key and its proof must be sent together.", 400)
    try:
        key = pq_service.decode_public_key(public_key)
        pq_service.verify(key, signature, pq_service.enrol_message(challenge, credential_id), pq_service.CONTEXT_ENROL)
    except WebAuthnError as exc:
        raise ApiError(exc.code, "The post-quantum key could not be verified.", 400) from None
    return key


def current_credential(student_id: UUID) -> dict[str, Any] | None:
    with connect() as conn:
        row = conn.execute(
            """
            SELECT credential_id, status, label, created_at, last_used_at, attestation_level AS attestation
            FROM webauthn_credentials WHERE student_id = %s AND status = 'ACTIVE'
            """,
            [student_id],
        ).fetchone()
    return dict(row) if row else None


def request_replacement(student_id: UUID, reason: str) -> dict[str, Any]:
    reason = (reason or "").strip()
    if not 3 <= len(reason) <= 500:
        raise ApiError("INVALID_REASON", "Give a reason of 3 to 500 characters.", 422)
    with connect() as conn:
        with conn.transaction():
            conn.execute("SELECT 1 FROM students WHERE id = %s FOR UPDATE", [student_id])
            device = conn.execute(
                "SELECT id FROM device_registrations WHERE student_id = %s AND status = 'ACTIVE'", [student_id]
            ).fetchone()
            passkey = conn.execute(
                "SELECT id FROM webauthn_credentials WHERE student_id = %s AND status = 'ACTIVE'", [student_id]
            ).fetchone()
            if device is None and passkey is None:
                raise ApiError("REPLACEMENT_NOT_NEEDED", "No device or passkey is active. Register a passkey directly.", 409)
            open_request = conn.execute(
                "SELECT id FROM passkey_replacement_requests WHERE student_id = %s AND status IN ('PENDING', 'APPROVED')",
                [student_id],
            ).fetchone()
            if open_request is not None:
                raise ApiError("REPLACEMENT_PENDING", "A passkey request is already open.", 409)
            row = conn.execute(
                """
                INSERT INTO passkey_replacement_requests (student_id, old_device_registration_id, old_credential_row_id, reason)
                VALUES (%s, %s, %s, %s) RETURNING id, status
                """,
                [student_id, device["id"] if device else None, passkey["id"] if passkey else None, reason],
            ).fetchone()
            _audit(conn, student_id, "PASSKEY_REPLACEMENT_REQUESTED", row["id"], {})
    return {"request_id": row["id"], "status": row["status"]}


def list_replacements() -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            """
            SELECT r.id, r.student_id, s.roll_number, s.display_name, r.reason, r.status,
                   r.requested_at, r.old_device_registration_id IS NOT NULL AS replaces_device,
                   r.old_credential_row_id IS NOT NULL AS replaces_passkey
            FROM passkey_replacement_requests r JOIN students s ON s.id = r.student_id
            WHERE r.status IN ('PENDING', 'APPROVED') ORDER BY r.requested_at
            """
        ).fetchall()
    return [dict(row) for row in rows]


def decide_replacement(request_id: UUID, *, approve: bool, decided_by: str, note: str) -> dict[str, Any]:
    with connect() as conn:
        with conn.transaction():
            row = conn.execute(
                """
                UPDATE passkey_replacement_requests
                SET status = %s, decided_by = %s, decided_at = now(), decision_note = %s
                WHERE id = %s AND status = 'PENDING' RETURNING id, student_id, status
                """,
                ["APPROVED" if approve else "REJECTED", decided_by, note, request_id],
            ).fetchone()
            if row is None:
                raise ApiError("REPLACEMENT_NOT_FOUND", "Pending passkey request was not found.", 404)
            _audit(conn, row["student_id"], "PASSKEY_REPLACEMENT_" + ("APPROVED" if approve else "REJECTED"), request_id, {"by": decided_by})
    return {"request_id": row["id"], "status": row["status"]}


def revoke_credential(credential_row_id: UUID, *, revoked_by: str, reason: str) -> dict[str, Any]:
    with connect() as conn:
        with conn.transaction():
            row = conn.execute(
                """
                UPDATE webauthn_credentials SET status = 'REVOKED', revoked_at = now(), revoked_reason = %s
                WHERE id = %s AND status = 'ACTIVE' RETURNING id, student_id
                """,
                [reason, credential_row_id],
            ).fetchone()
            if row is None:
                raise ApiError("PASSKEY_NOT_FOUND", "Active passkey was not found.", 404)
            _audit(conn, row["student_id"], "PASSKEY_REVOKED_BY_ADMIN", row["id"], {"by": revoked_by})
    return {"id": row["id"], "status": "REVOKED"}


def _authorize_activation(conn, student_id: UUID) -> UUID | None:
    """Apply the one-active-device rule. Returns the approved request id when a replacement is consumed."""
    device = conn.execute(
        "SELECT id FROM device_registrations WHERE student_id = %s AND status = 'ACTIVE' FOR UPDATE", [student_id]
    ).fetchone()
    passkey = conn.execute(
        "SELECT id FROM webauthn_credentials WHERE student_id = %s AND status = 'ACTIVE' FOR UPDATE", [student_id]
    ).fetchone()
    if device is None and passkey is None:
        return None
    approved = conn.execute(
        """
        SELECT id FROM passkey_replacement_requests
        WHERE student_id = %s AND status = 'APPROVED' AND decided_at > now() - (%s || ' days')::interval
        FOR UPDATE
        """,
        [student_id, APPROVAL_VALID_DAYS],
    ).fetchone()
    if approved is None:
        raise ApiError(
            "REPLACEMENT_REQUIRED",
            "This student already has an active device or passkey. Ask ICT to approve a replacement first.",
            409,
        )
    if device is not None:
        conn.execute(
            "UPDATE device_registrations SET status = 'REVOKED', revoked_at = now(), updated_at = now() WHERE id = %s",
            [device["id"]],
        )
    if passkey is not None:
        conn.execute(
            "UPDATE webauthn_credentials SET status = 'REVOKED', revoked_at = now(), revoked_reason = 'Replaced after ICT approval' WHERE id = %s",
            [passkey["id"]],
        )
    return approved["id"]


def _user_handle(conn, student_id: UUID) -> bytes:
    row = conn.execute(
        "SELECT user_handle FROM webauthn_credentials WHERE student_id = %s ORDER BY created_at DESC LIMIT 1", [student_id]
    ).fetchone()
    return bytes(row["user_handle"]) if row else secrets.token_bytes(32)


# ---------------------------------------------------------------------------------------------
# Attestation: never claim more than the statement proves
# ---------------------------------------------------------------------------------------------

@lru_cache(maxsize=1)
def _load_roots(directory: str) -> dict[str, list[bytes]]:
    roots: dict[str, list[bytes]] = {}
    if not directory:
        return roots
    base = Path(directory)
    for fmt in ROOT_FORMATS:
        folder = base / fmt
        if folder.is_dir():
            certs = [path.read_bytes() for path in sorted(folder.glob("*.pem"))]
            if certs:
                roots[fmt] = certs
    return roots


def attestation_roots() -> dict[str, list[bytes]]:
    """Operator-configured trust anchors, per attestation format: WEBAUTHN_ATTESTATION_ROOTS_DIR/<format>/*.pem."""
    return _load_roots(get_settings().webauthn_attestation_roots_dir)


def classify_attestation(verified) -> tuple[str, dict[str, Any]]:
    """NONE without a statement, HARDWARE only when a certificate chain verified against a trusted root.

    The library has already checked the statement's signature. A chain counts as anchored when the format is
    Apple (the library always checks Apple's root) or the operator configured roots for the format. Self
    attestation and statements without a certificate chain are SOFTWARE at best.
    """
    fmt = str(getattr(verified.fmt, "value", verified.fmt))
    summary: dict[str, Any] = {"format": fmt}
    if fmt == "none":
        return "NONE", summary
    try:
        statement = parse_attestation_object(verified.attestation_object).att_stmt
        has_chain = bool(getattr(statement, "x5c", None))
    except Exception:  # noqa: BLE001
        has_chain = False
    anchored = has_chain and (fmt == "apple" or bool(attestation_roots().get(fmt)))
    summary["certificate_chain"] = has_chain
    summary["anchored"] = anchored
    if anchored and fmt in ROOT_FORMATS:
        return "HARDWARE", summary
    return "SOFTWARE", summary


def _public_key_alg(cose_key: bytes) -> int:
    from webauthn.helpers import decode_credential_public_key

    return int(decode_credential_public_key(cose_key).alg)


def _transports(credential: dict) -> list[str]:
    raw = (credential.get("response") or {}).get("transports") or credential.get("transports") or []
    if not isinstance(raw, list):
        return []
    return [item for item in raw if isinstance(item, str) and re.fullmatch(r"[a-z-]{2,16}", item)][:6]


def _clean_label(label: str | None) -> str | None:
    if label is None:
        return None
    cleaned = " ".join(label.split())[:60]
    return cleaned or None


# ---------------------------------------------------------------------------------------------
# Authentication (assertion) verification
# ---------------------------------------------------------------------------------------------

def verify_assertion(
    *,
    credential_id: str,
    public_key: bytes,
    stored_sign_count: int,
    expected_challenge: bytes,
    assertion: dict,
) -> dict[str, Any]:
    """Verify one assertion. Raises ``WebAuthnError`` with a protocol code. Returns the new counter and flags."""
    settings = get_settings()
    if not isinstance(assertion, dict):
        raise WebAuthnError("PROOF_MALFORMED", "The assertion is missing.")
    if isinstance(assertion.get("response"), dict):  # standard PublicKeyCredential.toJSON() shape
        assertion = assertion["response"]
    client_data_bytes = decode_b64url(assertion.get("clientDataJSON"), max_bytes=4096, field="clientDataJSON")
    auth_data = decode_b64url(assertion.get("authenticatorData"), max_bytes=2048, field="authenticatorData")
    signature = decode_b64url(assertion.get("signature"), max_bytes=1024, field="signature")
    user_handle = assertion.get("userHandle")
    if user_handle is not None and not isinstance(user_handle, str):
        raise WebAuthnError("PROOF_MALFORMED", "userHandle is not valid.")

    try:
        client_data = json.loads(client_data_bytes.decode("utf-8"))
        if not isinstance(client_data, dict):
            raise ValueError("clientData")
        presented = decode_b64url(client_data.get("challenge"), max_bytes=128, field="challenge")
    except WebAuthnError:
        raise WebAuthnError("INVALID_ASSERTION", "clientDataJSON is not valid.") from None
    except (ValueError, UnicodeDecodeError):
        raise WebAuthnError("INVALID_ASSERTION", "clientDataJSON is not valid.") from None
    if client_data.get("type") != "webauthn.get" or client_data.get("crossOrigin") is True:
        raise WebAuthnError("INVALID_ASSERTION", "This is not a same-origin sign-in assertion.")
    if not hmac.compare_digest(presented, expected_challenge):
        raise WebAuthnError("CHALLENGE_MISMATCH", "The challenge does not match this proof.")
    if client_data.get("origin") not in settings.webauthn_origins:
        raise WebAuthnError("ORIGIN_NOT_ALLOWED", "The origin is not allowed.")

    if len(auth_data) < 37:
        raise WebAuthnError("INVALID_ASSERTION", "authenticatorData is too short.")
    if not hmac.compare_digest(auth_data[:32], hashlib.sha256(settings.webauthn_rp_id.encode("utf-8")).digest()):
        raise WebAuthnError("RP_ID_MISMATCH", "The relying party id does not match.")
    flags = auth_data[32]
    if not flags & 0x01:
        raise WebAuthnError("USER_NOT_PRESENT", "The user was not present.")
    if not flags & 0x04:
        raise WebAuthnError("USER_NOT_VERIFIED", "The user was not verified.")
    new_count = int.from_bytes(auth_data[33:37], "big")
    if (new_count > 0 or stored_sign_count > 0) and new_count <= stored_sign_count:
        raise WebAuthnError("COUNTER_ROLLBACK", "The credential counter went backwards.")

    try:
        verify_authentication_response(
            credential={
                "id": credential_id,
                "rawId": credential_id,
                "type": "public-key",
                "response": {
                    "clientDataJSON": bytes_to_base64url(client_data_bytes),
                    "authenticatorData": bytes_to_base64url(auth_data),
                    "signature": bytes_to_base64url(signature),
                    **({"userHandle": user_handle} if user_handle else {}),
                },
            },
            expected_challenge=expected_challenge,
            expected_rp_id=settings.webauthn_rp_id,
            expected_origin=list(settings.webauthn_origins),
            credential_public_key=bytes(public_key),
            credential_current_sign_count=stored_sign_count,
            require_user_verification=True,
        )
    except InvalidAuthenticationResponse:
        raise WebAuthnError("INVALID_ASSERTION", "The assertion signature is not valid.") from None
    except Exception:  # noqa: BLE001 - never a 500 for hostile input
        raise WebAuthnError("INVALID_ASSERTION", "The assertion could not be verified.") from None
    return {"sign_count": new_count, "user_verified": True}


# ---------------------------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------------------------

def _rate_limit(student_id: UUID) -> None:
    result = consume_rate_limit("webauthn-register", str(student_id), limit=REGISTRATION_RATE_LIMIT, window_seconds=60)
    if not result.allowed:
        raise ApiError("RATE_LIMITED", "Too many passkey requests. Try again shortly.", 429)


def _audit(conn, student_id: UUID, event_type: str, entity_id: UUID, metadata: dict) -> None:
    conn.execute(
        """
        INSERT INTO audit_logs (actor_type, actor_id, event_type, entity_type, entity_id, metadata)
        VALUES ('STUDENT', %s, %s, 'webauthn_credential', %s, %s)
        """,
        [student_id, event_type, entity_id, Jsonb(metadata)],
    )

