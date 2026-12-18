"""Post-quantum signatures for web attendance proofs (hybrid ML-DSA-65, FIPS 204).

Why: a passkey signs with an elliptic-curve signature, which a large quantum computer could forge. Attendance records are kept
for years, so a signature that is safe today must stay safe later. Each phone therefore also holds an ML-DSA-65 key.
Both signatures cover the same scan, and the server accepts a proof only when BOTH verify. Breaking one algorithm
is not enough.

Binding: the post-quantum signature covers the derived challenge AND a hash of the passkey signature, so a valid
post-quantum signature cannot be paired with a different passkey assertion (no mix and match).

Downgrade protection: once a passkey has a post-quantum key on file, every proof for it must carry a signature.
Stripping the field cannot lower the bar. WEBAUTHN_REQUIRE_PQ=1 makes the signature mandatory for every passkey.
"""
from __future__ import annotations

import hashlib
import hmac
from typing import Any

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives.asymmetric import mldsa

from .webauthn_service import WebAuthnError, decode_b64url

ALGORITHM = "ML-DSA-65"
PUBLIC_KEY_BYTES = 1952
SIGNATURE_BYTES = 3309
CONTEXT_PROOF = b"OFFLINEQR_PQ_PROOF_V2"
CONTEXT_ENROL = b"OFFLINEQR_PQ_ENROL_V2"


def decode_public_key(value: Any) -> bytes:
    raw = decode_b64url(value, max_bytes=PUBLIC_KEY_BYTES, field="pq_public_key")
    if len(raw) != PUBLIC_KEY_BYTES:
        raise WebAuthnError("PQ_KEY_INVALID", "The post-quantum key has the wrong length.")
    try:
        mldsa.MLDSA65PublicKey.from_public_bytes(raw)
    except (ValueError, UnsupportedAlgorithm):
        raise WebAuthnError("PQ_KEY_INVALID", "The post-quantum key is not valid.") from None
    return raw


def enrol_message(registration_challenge: bytes, credential_id: str) -> bytes:
    """What the phone signs to prove it holds the post-quantum private key at enrolment."""
    return b"\x00".join([registration_challenge, credential_id.encode("ascii")])


def proof_message(challenge: bytes, assertion: dict) -> bytes:
    """Derived challenge plus a hash of the passkey signature, so the two signatures cannot be separated."""
    signature = decode_b64url(assertion.get("signature"), max_bytes=1024, field="assertion.signature")
    return challenge + hashlib.sha384(signature).digest()


def verify(public_key: bytes, signature_b64: Any, message: bytes, context: bytes) -> None:
    signature = decode_b64url(signature_b64, max_bytes=SIGNATURE_BYTES, field="pq_signature")
    if len(signature) != SIGNATURE_BYTES:
        raise WebAuthnError("PQ_SIGNATURE_INVALID", "The post-quantum signature has the wrong length.")
    try:
        mldsa.MLDSA65PublicKey.from_public_bytes(public_key).verify(signature, message, context)
    except (InvalidSignature, ValueError, UnsupportedAlgorithm):
        raise WebAuthnError("PQ_SIGNATURE_INVALID", "The post-quantum signature did not verify.") from None


def check_proof(*, stored_public_key: bytes | None, required: bool, pq_signature: Any, challenge: bytes, assertion: dict) -> str | None:
    """Return the algorithm name when a post-quantum signature was verified, else None. Raises on any failure."""
    if stored_public_key is None:
        if required:
            raise WebAuthnError("PQ_SIGNATURE_REQUIRED", "This college requires a post-quantum signature.")
        return None
    if pq_signature is None:
        raise WebAuthnError("PQ_SIGNATURE_REQUIRED", "This passkey needs a post-quantum signature.")
    verify(bytes(stored_public_key), pq_signature, proof_message(challenge, assertion), CONTEXT_PROOF)
    return ALGORITHM


def same(a: bytes, b: bytes) -> bool:
    return hmac.compare_digest(a, b)
