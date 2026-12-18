"""Hybrid post-quantum signing: ML-DSA-65 next to the passkey signature."""
from __future__ import annotations

import hashlib
import os
import unittest
from unittest import mock

import psycopg
from cryptography.hazmat.primitives.asymmetric import mldsa

from backend.app import pq_service
from backend.app.config import get_settings
from backend.tests.support import setUpModule, tearDownModule  # noqa: F401
from backend.tests.test_webauthn_passkeys import (
    DEV_STUDENT_ID,
    SoftwareAuthenticator,
    WebAuthnBase,
    b64,
    independent_challenge,
    unb64,
)


class PhoneKey:
    """The ML-DSA-65 key a phone keeps next to its passkey."""

    def __init__(self) -> None:
        self.private = mldsa.MLDSA65PrivateKey.generate()
        self.public = self.private.public_key().public_bytes_raw()

    def enrol(self, registration_challenge_b64: str, credential_id: str) -> dict:
        message = pq_service.enrol_message(unb64(registration_challenge_b64), credential_id)
        return {
            "pq_public_key": b64(self.public),
            "pq_enrol_signature": b64(self.private.sign(message, pq_service.CONTEXT_ENROL)),
        }

    def sign(self, challenge: bytes, assertion: dict) -> str:
        return b64(self.private.sign(pq_service.proof_message(challenge, assertion), pq_service.CONTEXT_PROOF))


class PqBase(WebAuthnBase):
    def register_hybrid(self, authenticator: SoftwareAuthenticator, phone: PhoneKey, **overrides):
        options = self.client.post("/api/v1/web/passkeys/register/options", json={})
        self.assertEqual(options.status_code, 200, options.text)
        body = options.json()
        credential = authenticator.create(body["options"]["challenge"])
        extra = phone.enrol(body["options"]["challenge"], authenticator.cid)
        extra.update(overrides)
        return self.client.post(
            "/api/v1/web/passkeys/register/verify",
            json={"challenge_id": body["challenge_id"], "credential": credential, "label": "Test phone", **extra},
        )

    def hybrid_proof(self, authenticator, phone, qr, *, sign_pq=True, **kwargs) -> dict:
        proof = self.build_proof(authenticator, qr, **kwargs)
        challenge = independent_challenge(qr, DEV_STUDENT_ID, proof["captured_at"], proof["proof_id"])
        if sign_pq:
            proof["pq_signature"] = phone.sign(challenge, proof["assertion"])
        return proof


class PqEnrolmentTest(PqBase):
    def test_hybrid_enrolment_stores_the_key_and_reports_it(self) -> None:
        phone = PhoneKey()
        response = self.register_hybrid(SoftwareAuthenticator(), phone)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["post_quantum"], "ML-DSA-65")
        with psycopg.connect(get_settings().database_url) as conn:
            row = conn.execute("SELECT pq_public_key, pq_algorithm FROM webauthn_credentials").fetchone()
        self.assertEqual(bytes(row[0]), phone.public)
        self.assertEqual(row[1], "ML-DSA-65")

    def test_classical_only_enrolment_still_works_by_default(self) -> None:
        response = self.register(SoftwareAuthenticator())
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(response.json()["post_quantum"])

    def test_key_without_proof_of_possession_is_refused(self) -> None:
        phone = PhoneKey()
        other = PhoneKey()
        authenticator = SoftwareAuthenticator()
        options = self.client.post("/api/v1/web/passkeys/register/options", json={}).json()
        stolen = other.enrol(options["options"]["challenge"], authenticator.cid)
        response = self.client.post(
            "/api/v1/web/passkeys/register/verify",
            json={"challenge_id": options["challenge_id"], "credential": authenticator.create(options["options"]["challenge"]),
                  "pq_public_key": b64(phone.public), "pq_enrol_signature": stolen["pq_enrol_signature"]},
        )
        self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(response.json()["error"]["code"], "PQ_SIGNATURE_INVALID")

    def test_key_and_proof_must_come_together(self) -> None:
        phone = PhoneKey()
        for drop in ("pq_public_key", "pq_enrol_signature"):
            authenticator = SoftwareAuthenticator()
            options = self.client.post("/api/v1/web/passkeys/register/options", json={}).json()
            fields = phone.enrol(options["options"]["challenge"], authenticator.cid)
            fields.pop(drop)
            response = self.client.post(
                "/api/v1/web/passkeys/register/verify",
                json={"challenge_id": options["challenge_id"], "credential": authenticator.create(options["options"]["challenge"]), **fields},
            )
            self.assertEqual(response.status_code, 400, response.text)

    def test_wrong_length_or_garbage_key_is_refused(self) -> None:
        phone = PhoneKey()
        for bad in (b64(b"short"), b64(b"\x01" * pq_service.PUBLIC_KEY_BYTES)[:-4] + "AAAA"):
            response = self.register_hybrid(SoftwareAuthenticator(), phone, pq_public_key=bad)
            self.assertEqual(response.status_code, 400, response.text)

    def test_required_mode_refuses_classical_only_enrolment(self) -> None:
        real = get_settings()
        with mock.patch("backend.app.webauthn_service.get_settings", return_value=type(real)(**{**real.__dict__, "webauthn_require_pq": True})):
            response = self.register(SoftwareAuthenticator())
        self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(response.json()["error"]["code"], "PQ_SIGNATURE_REQUIRED")


class PqProofTest(PqBase):
    def setUp(self) -> None:
        super().setUp()
        self.authenticator = SoftwareAuthenticator()
        self.phone = PhoneKey()
        self.assertEqual(self.register_hybrid(self.authenticator, self.phone).status_code, 200)
        self.session = self.start_session()
        self.qr = self.fetch_qr(self.session)

    def test_both_signatures_valid_is_accepted_and_recorded(self) -> None:
        proof = self.hybrid_proof(self.authenticator, self.phone, self.qr)
        body = self.post_proof(proof).json()
        self.assertEqual(body["result"], "ACCEPTED", body)
        with psycopg.connect(get_settings().database_url) as conn:
            signal = conn.execute("SELECT signal FROM presence_evidence WHERE kind = 'PASSKEY_UV'").fetchone()[0]
        self.assertEqual(signal["post_quantum"], "ML-DSA-65")

    def test_stripping_the_pq_signature_cannot_downgrade(self) -> None:
        proof = self.hybrid_proof(self.authenticator, self.phone, self.qr, sign_pq=False)
        body = self.post_proof(proof).json()
        self.assertEqual(body["result"], "REJECTED")
        self.assertEqual(body["error_code"], "PQ_SIGNATURE_REQUIRED")

    def test_forged_classical_signature_with_valid_pq_is_rejected(self) -> None:
        attacker = SoftwareAuthenticator()
        proof = self.hybrid_proof(self.authenticator, self.phone, self.qr)
        forged = self.build_proof(attacker, self.qr, proof_id=proof["proof_id"], offset_ms=1000)
        proof["assertion"] = forged["assertion"]
        self.assertEqual(self.post_proof(proof).json()["result"], "REJECTED")

    def test_valid_classical_with_forged_pq_is_rejected(self) -> None:
        proof = self.hybrid_proof(self.authenticator, PhoneKey(), self.qr)
        body = self.post_proof(proof).json()
        self.assertEqual((body["result"], body["error_code"]), ("REJECTED", "PQ_SIGNATURE_INVALID"))

    def test_pq_signature_is_bound_to_this_passkey_assertion(self) -> None:
        proof = self.hybrid_proof(self.authenticator, self.phone, self.qr)
        other = self.build_proof(self.authenticator, self.qr, proof_id=proof["proof_id"], offset_ms=1000)
        proof["assertion"] = other["assertion"]  # a different valid assertion for the same challenge
        body = self.post_proof(proof).json()
        self.assertEqual((body["result"], body["error_code"]), ("REJECTED", "PQ_SIGNATURE_INVALID"))

    def test_pq_signature_cannot_be_moved_to_another_scan(self) -> None:
        first = self.hybrid_proof(self.authenticator, self.phone, self.qr)
        second = self.hybrid_proof(self.authenticator, self.phone, self.qr, offset_ms=2000)
        second["pq_signature"] = first["pq_signature"]
        body = self.post_proof(second).json()
        self.assertEqual((body["result"], body["error_code"]), ("REJECTED", "PQ_SIGNATURE_INVALID"))

    def test_truncated_or_malformed_signature_is_rejected_not_an_error(self) -> None:
        for bad in ("AAAA", "!!!", 12, "A" * 7000):
            proof = self.hybrid_proof(self.authenticator, self.phone, self.qr)
            proof["pq_signature"] = bad
            response = self.post_proof(proof)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["result"], "REJECTED")

    def test_classical_passkeys_without_a_pq_key_still_work(self) -> None:
        self._clear_state()
        classical = self.active_passkey()
        session = self.start_session()
        qr = self.fetch_qr(session)
        self.assertEqual(self.post_proof(self.build_proof(classical, qr)).json()["result"], "ACCEPTED")


class PqPrimitiveTest(unittest.TestCase):
    def test_known_sizes(self) -> None:
        key = PhoneKey()
        self.assertEqual(len(key.public), pq_service.PUBLIC_KEY_BYTES)
        self.assertEqual(len(unb64(key.sign(b"\x00" * 32, {"signature": b64(b"sig")}))), pq_service.SIGNATURE_BYTES)

    def test_message_binds_challenge_and_passkey_signature(self) -> None:
        message = pq_service.proof_message(b"\x01" * 48, {"signature": b64(b"abc")})
        self.assertEqual(message, b"\x01" * 48 + hashlib.sha384(b"abc").digest())

    def test_signing_contexts_are_not_interchangeable(self) -> None:
        key = PhoneKey()
        signature = key.private.sign(b"message", pq_service.CONTEXT_ENROL)
        with self.assertRaises(Exception):
            pq_service.verify(key.public, b64(signature), b"message", pq_service.CONTEXT_PROOF)


if __name__ == "__main__":
    unittest.main()
