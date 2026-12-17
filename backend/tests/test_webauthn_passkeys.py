"""Passkey enrolment, the one-active-device rule and web attendance proofs, using a software authenticator."""
from __future__ import annotations

import base64
import hashlib
import json
import secrets
import sys
import unittest
from datetime import UTC, datetime, timedelta
from unittest import mock
from uuid import UUID, uuid4

import cbor2
import psycopg
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from backend.app.attendance_service import start_attendance_session
from backend.app.config import get_settings
from backend.app.device_crypto import b64url_encode, public_key_fingerprint
from backend.app.main import app
from backend.app.redis_service import clear_development_state
from backend.app import web_proof_service, webauthn_service
from backend.tests.support import setUpModule, tearDownModule  # noqa: F401

DEV_STUDENT_ID = UUID("50000000-0000-4000-8000-000000000001")
RP_ID = "localhost"
ORIGIN = "http://localhost:5201"
UP, UV, AT = 0x01, 0x04, 0x40


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def web_time(value: datetime) -> str:
    return value.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{value.microsecond // 1000:03d}Z"


class SoftwareAuthenticator:
    """A platform passkey that signs whatever the test asks, including wrong things."""

    def __init__(self) -> None:
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.credential_id = secrets.token_bytes(32)
        self.counter = 0

    @property
    def cid(self) -> str:
        return b64(self.credential_id)

    def cose_key(self) -> bytes:
        numbers = self.key.public_key().public_numbers()
        return cbor2.dumps({1: 2, 3: -7, -1: 1, -2: numbers.x.to_bytes(32, "big"), -3: numbers.y.to_bytes(32, "big")})

    def create(self, challenge_b64: str, *, origin: str = ORIGIN, rp_id: str = RP_ID, flags: int = UP | UV | AT) -> dict:
        auth_data = (
            hashlib.sha256(rp_id.encode()).digest() + bytes([flags]) + self.counter.to_bytes(4, "big")
            + b"\x00" * 16 + len(self.credential_id).to_bytes(2, "big") + self.credential_id + self.cose_key()
        )
        client = json.dumps({"type": "webauthn.create", "challenge": challenge_b64, "origin": origin, "crossOrigin": False}).encode()
        attestation = cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": auth_data})
        return {
            "id": self.cid, "rawId": self.cid, "type": "public-key",
            "response": {"clientDataJSON": b64(client), "attestationObject": b64(attestation), "transports": ["internal"]},
            "clientExtensionResults": {},
        }

    def assert_(self, challenge: bytes, *, counter: int | None = None, origin: str = ORIGIN, rp_id: str = RP_ID,
                flags: int = UP | UV, kind: str = "webauthn.get") -> dict:
        if counter is None:
            self.counter += 1
            counter = self.counter
        else:
            self.counter = counter
        auth_data = hashlib.sha256(rp_id.encode()).digest() + bytes([flags]) + counter.to_bytes(4, "big")
        client = json.dumps({"type": kind, "challenge": b64(challenge), "origin": origin, "crossOrigin": False}).encode()
        signature = self.key.sign(auth_data + hashlib.sha256(client).digest(), ec.ECDSA(hashes.SHA256()))
        return {"clientDataJSON": b64(client), "authenticatorData": b64(auth_data), "signature": b64(signature)}


def independent_challenge(qr: dict, student_id, captured_at: str, proof_id: str) -> bytes:
    """The derivation written out separately from the service, straight from the contract."""
    canonical = json.dumps(qr, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    return hashlib.sha384(
        b"OFFLINEQR_WEB_PROOF_V2\x00" + canonical + b"\x00" + str(student_id).encode() + b"\x00"
        + captured_at.encode() + b"\x00" + proof_id.encode()
    ).digest()


class WebAuthnBase(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app, headers={
            "x-student-id": str(DEV_STUDENT_ID),
            "x-faculty-id": "40000000-0000-4000-8000-000000000001",
        })
        self._clear_state()

    def tearDown(self) -> None:
        self._clear_state()

    def _clear_state(self) -> None:
        clear_development_state()
        with psycopg.connect(get_settings().database_url) as conn:
            for table in (
                "web_attendance_proofs", "passkey_replacement_requests", "webauthn_challenges", "webauthn_credentials",
                "presence_evidence", "attendance_proofs", "presence_responses", "presence_challenges",
                "attendance_claims", "faculty_attestations", "attendance_records", "session_authorizations",
                "attendance_sessions", "device_activation_tokens", "device_replacement_requests", "device_challenges",
            ):
                conn.execute(f"DELETE FROM {table}")
            conn.execute("UPDATE attendance_records SET device_registration_id = NULL")
            conn.execute("DELETE FROM device_registrations")
            conn.execute("DELETE FROM audit_logs")

    # --- helpers ---------------------------------------------------------------------------
    def register(self, authenticator: SoftwareAuthenticator, *, headers: dict | None = None, **create_kwargs):
        options = self.client.post("/api/v1/web/passkeys/register/options", json={}, headers=headers)
        self.assertEqual(options.status_code, 200, options.text)
        body = options.json()
        challenge = body["options"]["challenge"]
        credential = authenticator.create(challenge, **create_kwargs)
        return self.client.post(
            "/api/v1/web/passkeys/register/verify",
            json={"challenge_id": body["challenge_id"], "credential": credential, "label": "Test phone"},
            headers=headers,
        )

    def active_passkey(self) -> SoftwareAuthenticator:
        authenticator = SoftwareAuthenticator()
        response = self.register(authenticator)
        self.assertEqual(response.status_code, 200, response.text)
        return authenticator

    def native_device(self, student_id: UUID = DEV_STUDENT_ID, status: str = "ACTIVE") -> UUID:
        device_id = uuid4()
        key = b64url_encode(secrets.token_bytes(32))
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute(
                """
                INSERT INTO device_registrations (id, student_id, public_key, public_key_algorithm, key_fingerprint,
                                                  platform, status, registered_at)
                VALUES (%s, %s, %s, 'Ed25519', %s, 'Android', %s, now())
                """,
                [device_id, student_id, key, public_key_fingerprint(key), status],
            )
        return device_id

    def start_session(self) -> dict:
        from backend.app.institution_clock import institution_today

        with psycopg.connect(get_settings().database_url) as conn:
            row = conn.execute(
                """
                SELECT fa.faculty_id, te.course_offering_id
                FROM timetable_entries te
                JOIN enrollments e ON e.course_offering_id = te.course_offering_id
                JOIN faculty_assignments fa ON fa.course_offering_id = te.course_offering_id
                WHERE e.student_id = %s AND te.day_of_week = %s AND fa.active = true
                ORDER BY te.start_time LIMIT 1
                """,
                [DEV_STUDENT_ID, institution_today().isoweekday()],
            ).fetchone()
        self.assertIsNotNone(row, "the seed needs a class for the dev student today")
        self.faculty_id = row[0]
        return start_attendance_session(row[0], row[1])

    def fetch_qr(self, session: dict) -> dict:
        response = self.client.get(
            f"/api/v1/faculty/attendance-sessions/{session['id']}/qr", headers={"x-faculty-id": str(self.faculty_id)}
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def build_proof(self, authenticator: SoftwareAuthenticator, qr: dict, *, offset_ms: int = 1000,
                    student_id: UUID = DEV_STUDENT_ID, proof_id: str | None = None, **assert_kwargs) -> dict:
        issued = datetime.fromisoformat(qr["issued_at"].replace("Z", "+00:00"))
        captured_at = web_time(issued + timedelta(milliseconds=offset_ms))
        proof_id = proof_id or str(uuid4())
        challenge = independent_challenge(qr, student_id, captured_at, proof_id)
        return {
            "proof_id": proof_id, "qr_payload": qr, "captured_at": captured_at,
            "credential_id": authenticator.cid, "assertion": authenticator.assert_(challenge, **assert_kwargs),
        }

    def post_proof(self, proof: dict, **kwargs):
        return self.client.post("/api/v1/web/proofs", json=proof, **kwargs)

    def records(self, session_id) -> list[tuple]:
        with psycopg.connect(get_settings().database_url) as conn:
            return conn.execute(
                "SELECT status::text, method::text, needs_review, assurance_level FROM attendance_records WHERE attendance_session_id = %s",
                [session_id],
            ).fetchall()


class ChallengeDerivationTest(unittest.TestCase):
    def test_known_answer_matches_the_contract(self) -> None:
        qr = {"b": 1, "a": {"z": "é", "y": [1, 2]}}
        got = webauthn_service.derive_challenge(
            qr_payload=qr, student_id="50000000-0000-4000-8000-000000000001",
            captured_at="2026-03-02T09:30:05.123Z", proof_id="11111111-2222-4333-8444-555555555555",
        )
        expected = hashlib.sha384(
            b'OFFLINEQR_WEB_PROOF_V2\x00{"a":{"y":[1,2],"z":"\xc3\xa9"},"b":1}\x0050000000-0000-4000-8000-000000000001\x00'
            b"2026-03-02T09:30:05.123Z\x0011111111-2222-4333-8444-555555555555"
        ).digest()
        self.assertEqual(got, expected)

    def test_floats_are_refused(self) -> None:
        with self.assertRaises(webauthn_service.WebAuthnError):
            webauthn_service.canonical_json({"epoch": 1.5})


class PasskeyRegistrationTest(WebAuthnBase):
    def test_registration_creates_one_active_credential_with_honest_attestation(self) -> None:
        authenticator = SoftwareAuthenticator()
        options = self.client.post("/api/v1/web/passkeys/register/options", json={}).json()["options"]
        self.assertEqual(options["authenticatorSelection"]["userVerification"], "required")
        self.assertEqual(options["authenticatorSelection"]["authenticatorAttachment"], "platform")
        self.assertEqual(options["authenticatorSelection"]["residentKey"], "preferred")
        self.assertEqual(options["attestation"], "none")
        self.assertEqual(options["rp"]["id"], RP_ID)

        response = self.register(authenticator)
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["credential_id"], authenticator.cid)
        self.assertEqual(body["status"], "ACTIVE")
        self.assertEqual(body["attestation"], "NONE")  # a none statement proves nothing

        current = self.client.get("/api/v1/web/passkeys/current").json()
        self.assertEqual(current["credential_id"], authenticator.cid)
        self.assertEqual(current["label"], "Test phone")

    def test_current_is_null_without_a_passkey(self) -> None:
        response = self.client.get("/api/v1/web/passkeys/current")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json())

    def test_challenge_works_once(self) -> None:
        authenticator = SoftwareAuthenticator()
        options = self.client.post("/api/v1/web/passkeys/register/options", json={}).json()
        payload = {"challenge_id": options["challenge_id"], "credential": authenticator.create(options["options"]["challenge"])}
        self.assertEqual(self.client.post("/api/v1/web/passkeys/register/verify", json=payload).status_code, 200)
        again = self.client.post("/api/v1/web/passkeys/register/verify", json=payload)
        self.assertEqual(again.status_code, 404)
        self.assertEqual(again.json()["error"]["code"], "CHALLENGE_NOT_FOUND")

    def test_registration_checks_origin_rp_and_user_verification(self) -> None:
        for kwargs in ({"origin": "https://evil.example"}, {"rp_id": "evil.example"}, {"flags": UP | AT}):
            response = self.register(SoftwareAuthenticator(), **kwargs)
            self.assertEqual(response.status_code, 400, kwargs)
            self.assertEqual(response.json()["error"]["code"], "REGISTRATION_INVALID")
        self.assertIsNone(self.client.get("/api/v1/web/passkeys/current").json())

    def test_expired_challenge_is_refused(self) -> None:
        authenticator = SoftwareAuthenticator()
        options = self.client.post("/api/v1/web/passkeys/register/options", json={}).json()
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute("UPDATE webauthn_challenges SET created_at = now() - interval '1 hour', expires_at = now() - interval '59 minutes'")
        response = self.client.post(
            "/api/v1/web/passkeys/register/verify",
            json={"challenge_id": options["challenge_id"], "credential": authenticator.create(options["options"]["challenge"])},
        )
        self.assertEqual(response.json()["error"]["code"], "CHALLENGE_EXPIRED")

    def test_same_credential_cannot_be_registered_twice(self) -> None:
        authenticator = self.active_passkey()
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute("UPDATE webauthn_credentials SET status = 'REVOKED', revoked_at = now()")
        response = self.register(authenticator)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"]["code"], "CREDENTIAL_EXISTS")

    def test_registration_requires_a_student_session(self) -> None:
        anonymous = TestClient(app)
        self.assertEqual(anonymous.post("/api/v1/web/passkeys/register/options", json={}).status_code, 401)
        self.assertEqual(anonymous.post("/api/v1/web/proofs", json={}).status_code, 401)

    def test_registration_is_rate_limited(self) -> None:
        statuses = [self.client.post("/api/v1/web/passkeys/register/options", json={}).status_code for _ in range(12)]
        self.assertEqual(statuses[:10], [200] * 10)
        self.assertEqual(statuses[10:], [429, 429])

    def test_hardware_is_never_claimed_without_a_trusted_chain(self) -> None:
        class Verified:
            fmt = "packed"
            attestation_object = cbor2.dumps({"fmt": "packed", "attStmt": {"alg": -7, "sig": b"x", "x5c": [b"cert"]}, "authData": b"\x00" * 37})

        level, summary = webauthn_service.classify_attestation(Verified())
        self.assertEqual(level, "SOFTWARE")  # chain present but no operator-configured root
        self.assertFalse(summary["anchored"])
        with mock.patch.object(webauthn_service, "attestation_roots", return_value={"packed": [b"root"]}):
            level, _ = webauthn_service.classify_attestation(Verified())
        self.assertEqual(level, "HARDWARE")


class OneActiveDeviceTest(WebAuthnBase):
    def test_active_native_device_blocks_passkey_until_replacement_is_approved(self) -> None:
        device_id = self.native_device()
        blocked = self.register(SoftwareAuthenticator())
        self.assertEqual(blocked.status_code, 409)
        self.assertEqual(blocked.json()["error"]["code"], "REPLACEMENT_REQUIRED")

        request = self.client.post("/api/v1/web/passkeys/replacement", json={"reason": "I use the browser now"})
        self.assertEqual(request.status_code, 200, request.text)
        self.assertEqual(request.json()["status"], "PENDING")
        still_blocked = self.register(SoftwareAuthenticator())
        self.assertEqual(still_blocked.json()["error"]["code"], "REPLACEMENT_REQUIRED")
        duplicate = self.client.post("/api/v1/web/passkeys/replacement", json={"reason": "again please"})
        self.assertEqual(duplicate.json()["error"]["code"], "REPLACEMENT_PENDING")

        self.approve(request.json()["request_id"])
        authenticator = SoftwareAuthenticator()
        allowed = self.register(authenticator)
        self.assertEqual(allowed.status_code, 200, allowed.text)
        with psycopg.connect(get_settings().database_url) as conn:
            self.assertEqual(conn.execute("SELECT status::text FROM device_registrations WHERE id = %s", [device_id]).fetchone()[0], "REVOKED")
            self.assertEqual(conn.execute("SELECT status FROM passkey_replacement_requests").fetchone()[0], "COMPLETED")

    def test_approval_is_consumed_once(self) -> None:
        self.native_device()
        request = self.client.post("/api/v1/web/passkeys/replacement", json={"reason": "new phone"}).json()
        self.approve(request["request_id"])
        self.assertEqual(self.register(SoftwareAuthenticator()).status_code, 200)
        again = self.register(SoftwareAuthenticator())
        self.assertEqual(again.json()["error"]["code"], "REPLACEMENT_REQUIRED")

    def test_active_passkey_blocks_native_enrolment(self) -> None:
        self.active_passkey()
        challenge = self.client.post("/api/v1/devices/enrollment/challenge")
        self.assertEqual(challenge.status_code, 200, challenge.text)
        from backend.app.device_crypto import canonical_enrollment_payload, canonical_timestamp
        from nacl.signing import SigningKey

        key = SigningKey(bytes([9]) * 32)
        public_key = b64url_encode(bytes(key.verify_key))
        body = challenge.json()
        payload = canonical_enrollment_payload(
            student_id=DEV_STUDENT_ID, challenge_id=UUID(body["challenge_id"]), challenge=body["challenge"],
            issued_at=body["issued_at"] if isinstance(body.get("issued_at"), str) else canonical_timestamp(datetime.now(UTC)),
            public_key_fingerprint_value=public_key_fingerprint(public_key),
        )
        response = self.client.post(
            "/api/v1/devices/enrollment/complete",
            json={
                "challenge_id": body["challenge_id"], "public_key": public_key, "public_key_algorithm": "Ed25519",
                "signature": b64url_encode(key.sign(payload).signature), "platform": "Android", "display_label": "Pixel",
                "app_instance_metadata": {}, "device_profile": {"manufacturer": "Google", "model": "Pixel", "os_version": "15", "os_api_level": 35, "is_physical_device": True},
                "key_protection": "PLATFORM_STORED",
            },
        )
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(response.json()["error"]["code"], "ACTIVE_PASSKEY_EXISTS")

    def test_database_refuses_two_active_devices_of_different_kinds(self) -> None:
        self.active_passkey()
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.native_device()

    def test_second_passkey_needs_approval_and_replaces_the_first(self) -> None:
        first = self.active_passkey()
        second = SoftwareAuthenticator()
        self.assertEqual(self.register(second).json()["error"]["code"], "REPLACEMENT_REQUIRED")
        request = self.client.post("/api/v1/web/passkeys/replacement", json={"reason": "lost my phone"}).json()
        self.approve(request["request_id"])
        self.assertEqual(self.register(second).status_code, 200)
        self.assertEqual(self.client.get("/api/v1/web/passkeys/current").json()["credential_id"], second.cid)
        with psycopg.connect(get_settings().database_url) as conn:
            status = conn.execute("SELECT status FROM webauthn_credentials WHERE credential_id = %s", [first.cid]).fetchone()[0]
        self.assertEqual(status, "REVOKED")

    def test_no_replacement_needed_without_an_active_device(self) -> None:
        response = self.client.post("/api/v1/web/passkeys/replacement", json={"reason": "nothing to replace"})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"]["code"], "REPLACEMENT_NOT_NEEDED")

    def test_ict_can_revoke_a_passkey_and_reject_a_request(self) -> None:
        self.active_passkey()
        request = self.client.post("/api/v1/web/passkeys/replacement", json={"reason": "just testing"}).json()
        headers = self.ict_headers()
        listed = self.client.get("/api/v1/admin/web/passkey-replacements", headers=headers)
        self.assertEqual(listed.status_code, 200, listed.text)
        self.assertEqual(len(listed.json()), 1)
        rejected = self.client.post(
            f"/api/v1/admin/web/passkey-replacements/{request['request_id']}/reject", json={"note": "not needed"}, headers=headers
        )
        self.assertEqual(rejected.json()["status"], "REJECTED")
        with psycopg.connect(get_settings().database_url) as conn:
            row_id = conn.execute("SELECT id FROM webauthn_credentials WHERE status = 'ACTIVE'").fetchone()[0]
        revoked = self.client.post(f"/api/v1/admin/web/passkeys/{row_id}/revoke", json={"note": "lost phone"}, headers=headers)
        self.assertEqual(revoked.status_code, 200, revoked.text)
        self.assertIsNone(self.client.get("/api/v1/web/passkeys/current").json())

    def test_admin_routes_need_an_ict_session(self) -> None:
        response = self.client.get("/api/v1/admin/web/passkey-replacements", headers={"x-faculty-id": "40000000-0000-4000-8000-000000000002"})
        self.assertIn(response.status_code, {401, 403})

    def ict_headers(self) -> dict[str, str]:
        login = self.client.post(
            "/api/v1/faculty/auth/login",
            json={"email": "ananya.sen@example.edu", "password": "ChangeMe-Dev-Only!2026"},
        )
        self.assertEqual(login.status_code, 200, login.text)
        return {"x-csrf-token": self.client.cookies.get("offlineqr_faculty_csrf")}

    def approve(self, request_id: str) -> None:
        response = self.client.post(
            f"/api/v1/admin/web/passkey-replacements/{request_id}/approve", json={"note": "verified in person"},
            headers=self.ict_headers(),
        )
        self.assertEqual(response.status_code, 200, response.text)


class WebProofTest(WebAuthnBase):
    def setUp(self) -> None:
        super().setUp()
        self.authenticator = self.active_passkey()
        self.session = self.start_session()
        self.qr = self.fetch_qr(self.session)

    def test_happy_path_accepts_and_flags_weak_network_evidence_for_review(self) -> None:
        proof = self.build_proof(self.authenticator, self.qr)
        response = self.post_proof(proof)
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["result"], "ACCEPTED", body)
        self.assertEqual(body["proof_id"], proof["proof_id"])
        self.assertTrue(body["attendance_record_id"])
        self.assertEqual(body["assurance_level"], "REVIEW")  # passkey alone is 35 points
        self.assertTrue(body["needs_review"])
        self.assertTrue(body["reasons"])
        self.assertFalse(body["retryable"])
        self.assertEqual(self.records(self.session["id"]), [("PRESENT", "WEB_PASSKEY", True, "REVIEW")])
        with psycopg.connect(get_settings().database_url) as conn:
            kinds = {row[0] for row in conn.execute("SELECT kind FROM presence_evidence WHERE session_id = %s", [self.session["id"]])}
        self.assertTrue({"QR_EPOCH", "PASSKEY_UV", "NETWORK_EGRESS"} <= kinds)

    def test_client_derived_challenge_is_what_the_server_checks(self) -> None:
        proof = self.build_proof(self.authenticator, self.qr)
        client = json.loads(unb64(proof["assertion"]["clientDataJSON"]))
        expected = independent_challenge(self.qr, DEV_STUDENT_ID, proof["captured_at"], proof["proof_id"])
        self.assertEqual(unb64(client["challenge"]), expected)
        self.assertEqual(self.post_proof(proof).json()["result"], "ACCEPTED")

    def test_idempotent_retry_returns_already_accepted(self) -> None:
        proof = self.build_proof(self.authenticator, self.qr)
        first = self.post_proof(proof).json()
        second = self.post_proof(proof).json()
        self.assertEqual(second["result"], "ALREADY_ACCEPTED")
        self.assertEqual(second["attendance_record_id"], first["attendance_record_id"])
        self.assertEqual(second["assurance_level"], first["assurance_level"])
        self.assertEqual(len(self.records(self.session["id"])), 1)

    def test_tampered_fields_are_rejected(self) -> None:
        cases = {
            "captured_at": lambda p: p.update(captured_at=web_time(datetime.fromisoformat(p["captured_at"].replace("Z", "+00:00")) + timedelta(milliseconds=5))),
            "proof_id": lambda p: p.update(proof_id=str(uuid4())),
            "qr_extra_field": lambda p: p["qr_payload"].update(extra="x"),
        }
        for name, mutate in cases.items():
            proof = self.build_proof(self.authenticator, self.qr)
            proof["qr_payload"] = json.loads(json.dumps(proof["qr_payload"]))
            mutate(proof)
            body = self.post_proof(proof).json()
            self.assertEqual(body["result"], "REJECTED", name)
            self.assertEqual(body["error_code"], "CHALLENGE_MISMATCH", name)
            self.assertFalse(body["retryable"])
        self.assertEqual(self.records(self.session["id"]), [])

    def test_tampered_qr_signature_is_rejected(self) -> None:
        qr = dict(self.qr, signature=b64(secrets.token_bytes(64)))
        body = self.post_proof(self.build_proof(self.authenticator, qr)).json()
        self.assertEqual(body["error_code"], "INVALID_QR_SIGNATURE")

    def test_forged_qr_epoch_is_rejected(self) -> None:
        qr = dict(self.qr, epoch=self.qr["epoch"] + 1)
        self.assertEqual(self.post_proof(self.build_proof(self.authenticator, qr)).json()["error_code"], "QR_TAMPERED")

    def test_stale_qr_is_rejected(self) -> None:
        body = self.post_proof(self.build_proof(self.authenticator, self.qr, offset_ms=60_000)).json()
        self.assertEqual(body["result"], "REJECTED")
        self.assertEqual(body["error_code"], "QR_EXPIRED")

    def test_wrong_origin_rp_id_and_flags(self) -> None:
        cases = [
            ({"origin": "https://evil.example"}, "ORIGIN_NOT_ALLOWED"),
            ({"rp_id": "evil.example"}, "RP_ID_MISMATCH"),
            ({"flags": UP}, "USER_NOT_VERIFIED"),
            ({"flags": UV}, "USER_NOT_PRESENT"),
            ({"kind": "webauthn.create"}, "INVALID_ASSERTION"),
        ]
        for kwargs, code in cases:
            body = self.post_proof(self.build_proof(self.authenticator, self.qr, **kwargs)).json()
            self.assertEqual((body["result"], body["error_code"]), ("REJECTED", code), kwargs)

    def test_signature_from_another_key_is_rejected(self) -> None:
        stranger = SoftwareAuthenticator()
        stranger.credential_id = self.authenticator.credential_id  # claims the same credential, signs with another key
        body = self.post_proof(self.build_proof(stranger, self.qr)).json()
        self.assertEqual(body["error_code"], "INVALID_ASSERTION")

    def test_assertion_cannot_be_replayed_under_a_new_proof_id(self) -> None:
        proof = self.build_proof(self.authenticator, self.qr)
        self.assertEqual(self.post_proof(proof).json()["result"], "ACCEPTED")
        replay = dict(proof, proof_id=str(uuid4()))
        self.assertEqual(self.post_proof(replay).json()["error_code"], "CHALLENGE_MISMATCH")

    def test_counter_rollback_is_detected_but_zero_counters_are_allowed(self) -> None:
        self.assertEqual(self.post_proof(self.build_proof(self.authenticator, self.qr, counter=5)).json()["result"], "ACCEPTED")
        for counter in (5, 3):
            body = self.post_proof(self.build_proof(self.authenticator, self.qr, counter=counter)).json()
            self.assertEqual(body["error_code"], "COUNTER_ROLLBACK", counter)
        again = self.post_proof(self.build_proof(self.authenticator, self.qr, counter=6)).json()
        self.assertEqual(again["result"], "ALREADY_ACCEPTED")

    def test_synced_passkeys_with_counter_zero_are_accepted(self) -> None:
        self.assertEqual(self.post_proof(self.build_proof(self.authenticator, self.qr, counter=0)).json()["result"], "ACCEPTED")
        self.assertEqual(self.post_proof(self.build_proof(self.authenticator, self.qr, counter=0)).json()["result"], "ALREADY_ACCEPTED")

    def test_revoked_credential_is_rejected(self) -> None:
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute("UPDATE webauthn_credentials SET status = 'REVOKED', revoked_at = now() - interval '1 day'")
        body = self.post_proof(self.build_proof(self.authenticator, self.qr)).json()
        self.assertEqual(body["error_code"], "PASSKEY_REVOKED")

    def test_credential_revoked_after_capture_still_counts_but_is_flagged(self) -> None:
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute("UPDATE webauthn_credentials SET status = 'REVOKED', revoked_at = now() + interval '1 hour'")
        body = self.post_proof(self.build_proof(self.authenticator, self.qr)).json()
        self.assertEqual(body["result"], "ACCEPTED", body)
        self.assertTrue(body["needs_review"])

    def test_another_students_credential_is_rejected(self) -> None:
        with psycopg.connect(get_settings().database_url) as conn:
            other = conn.execute("SELECT id FROM students WHERE id <> %s ORDER BY id LIMIT 1", [DEV_STUDENT_ID]).fetchone()[0]
        thief_key = SoftwareAuthenticator()
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute(
                "INSERT INTO webauthn_credentials (student_id, credential_id, user_handle, public_key, algorithm) VALUES (%s, %s, %s, %s, -7)",
                [other, thief_key.cid, b"h" * 32, thief_key.cose_key()],
            )
        body = self.post_proof(self.build_proof(thief_key, self.qr)).json()
        self.assertEqual(body["error_code"], "PASSKEY_NOT_OWNER")
        unknown = self.post_proof(self.build_proof(SoftwareAuthenticator(), self.qr)).json()
        self.assertEqual(unknown["error_code"], "PASSKEY_NOT_FOUND")

    def test_student_not_on_the_roster_is_rejected(self) -> None:
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute("DELETE FROM attendance_session_roster WHERE attendance_session_id = %s AND student_id = %s", [self.session["id"], DEV_STUDENT_ID])
        self.assertEqual(self.post_proof(self.build_proof(self.authenticator, self.qr)).json()["error_code"], "STUDENT_NOT_ELIGIBLE")

    def test_closed_session_after_reconcile_window_is_rejected(self) -> None:
        proof = self.build_proof(self.authenticator, self.qr)
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute(
                "UPDATE attendance_sessions SET state = 'SYNCING', closed_at = now() + interval '1 hour', reconcile_until = now() - interval '1 minute' WHERE id = %s",
                [self.session["id"]],
            )
        self.assertEqual(self.post_proof(proof).json()["error_code"], "SESSION_CLOSED")

    def test_proof_synced_after_close_inside_the_window_is_accepted(self) -> None:
        proof = self.build_proof(self.authenticator, self.qr)
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute(
                "UPDATE attendance_sessions SET state = 'SYNCING', closed_at = now() + interval '1 hour', reconcile_until = now() + interval '7 days' WHERE id = %s",
                [self.session["id"]],
            )
        self.assertEqual(self.post_proof(proof).json()["result"], "ACCEPTED")

    def test_faculty_attestation_is_never_downgraded(self) -> None:
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute(
                "INSERT INTO attendance_records (attendance_session_id, student_id, status, method, recorded_at) VALUES (%s, %s, 'PRESENT', 'FACULTY_ATTESTATION', now())",
                [self.session["id"], DEV_STUDENT_ID],
            )
        body = self.post_proof(self.build_proof(self.authenticator, self.qr)).json()
        self.assertEqual(body["result"], "ALREADY_ACCEPTED")
        self.assertEqual(self.records(self.session["id"])[0][1], "FACULTY_ATTESTATION")

    def test_malformed_payloads_are_rejected_not_errors(self) -> None:
        good = self.build_proof(self.authenticator, self.qr)
        for name, mutate in {
            "no proof id": lambda p: p.pop("proof_id"),
            "bad time format": lambda p: p.update(captured_at="2026-03-02T09:30:05Z"),
            "no qr": lambda p: p.pop("qr_payload"),
            "float epoch": lambda p: p["qr_payload"].update(epoch=1.5),
            "bad protocol": lambda p: p["qr_payload"].update(protocol_version="OTHER"),
            "assertion not object": lambda p: p.update(assertion="x"),
            "assertion garbage": lambda p: p["assertion"].update(signature="!!!"),
            "credential id garbage": lambda p: p.update(credential_id="a"),
        }.items():
            proof = json.loads(json.dumps(good))
            mutate(proof)
            response = self.post_proof(proof)
            self.assertEqual(response.status_code, 200, name)
            self.assertEqual(response.json()["result"], "REJECTED", name)
            self.assertIn(response.json()["error_code"], {"PROOF_MALFORMED", "UNSUPPORTED_PROTOCOL"}, name)

    def test_logs_never_contain_credential_ids_or_assertions(self) -> None:
        proof = self.build_proof(self.authenticator, self.qr, counter=1)
        with self.assertLogs(level="DEBUG") as captured:
            self.post_proof(proof)
            webauthn_service.logger.info("sentinel")
        text = "\n".join(captured.output)
        self.assertNotIn(self.authenticator.cid, text)
        self.assertNotIn(proof["assertion"]["signature"], text)


class WebProofBatchTest(WebAuthnBase):
    def test_batch_returns_one_result_per_proof_in_order(self) -> None:
        authenticator = self.active_passkey()
        session = self.start_session()
        qr = self.fetch_qr(session)
        good = self.build_proof(authenticator, qr, counter=1)
        bad = self.build_proof(authenticator, qr, counter=2, flags=UP)
        bad_malformed = {"proof_id": str(uuid4())}
        duplicate = dict(good)
        response = self.client.post("/api/v1/web/proofs/batch", json={"proofs": [bad, good, bad_malformed, duplicate]})
        self.assertEqual(response.status_code, 200, response.text)
        results = response.json()["results"]
        self.assertEqual([r["result"] for r in results], ["REJECTED", "ACCEPTED", "REJECTED", "ALREADY_ACCEPTED"])
        self.assertEqual(results[0]["error_code"], "USER_NOT_VERIFIED")
        self.assertEqual(results[2]["error_code"], "PROOF_MALFORMED")
        self.assertEqual(results[0]["proof_id"], bad["proof_id"])

    def test_batch_runs_in_capture_order_so_counters_advance(self) -> None:
        authenticator = self.active_passkey()
        session = self.start_session()
        qr = self.fetch_qr(session)
        later = self.build_proof(authenticator, qr, offset_ms=2000, counter=2)
        earlier = self.build_proof(authenticator, qr, offset_ms=1000, counter=1)
        results = self.client.post("/api/v1/web/proofs/batch", json={"proofs": [later, earlier]}).json()["results"]
        self.assertEqual([r["proof_id"] for r in results], [later["proof_id"], earlier["proof_id"]])
        self.assertEqual(results[1]["result"], "ACCEPTED")  # processed first
        self.assertEqual(results[0]["result"], "ALREADY_ACCEPTED")

    def test_batch_is_capped_at_fifty(self) -> None:
        response = self.client.post("/api/v1/web/proofs/batch", json={"proofs": [{}] * 51})
        self.assertEqual(response.status_code, 422)


class UnpatchedEndToEndTest(WebAuthnBase):
    def setUp(self) -> None:
        super().setUp()
        self.authenticator = self.active_passkey()
        self.session = self.start_session()
        self.qr = self.fetch_qr(self.session)

    def test_passkey_alone_is_35_points_review_but_accepted(self) -> None:
        body = self.post_proof(self.build_proof(self.authenticator, self.qr)).json()
        self.assertEqual((body["result"], body["assurance_level"], body["needs_review"]), ("ACCEPTED", "REVIEW", True))

    def test_passkey_plus_campus_egress_reaches_ok(self) -> None:
        from backend.app import presence_network

        verified = lambda *a, **k: [{"kind": "NETWORK_EGRESS", "verified": True, "points": 10, "signal": {}},
                                    {"kind": "ROOM_BEACON", "verified": True, "points": 25, "signal": {}}]
        with mock.patch.object(presence_network, "network_evidence", verified):
            body = self.post_proof(self.build_proof(self.authenticator, self.qr)).json()
        self.assertEqual(body["result"], "ACCEPTED", body)
        self.assertEqual(body["assurance_level"], "HIGH")
        self.assertFalse(body["needs_review"])

    def test_passkey_plus_real_campus_egress_config(self) -> None:
        with mock.patch.dict("os.environ", {"CAMPUS_EGRESS_CIDRS": "127.0.0.0/8,testclient/32"}):
            from backend.app import presence_network
            real = presence_network.network_evidence
            body = self.post_proof(self.build_proof(self.authenticator, self.qr)).json()
        self.assertEqual(body["result"], "ACCEPTED", body)
        self.assertIn(body["assurance_level"], {"REVIEW", "OK"})

    def test_spot_check_entry_point_signature(self) -> None:
        from backend.app import anomaly_service

        ok, reasons = anomaly_service._verify_fresh_proof(DEV_STUDENT_ID, self.build_proof(self.authenticator, self.qr))
        self.assertTrue(ok, reasons)
        bad, reasons = anomaly_service._verify_fresh_proof(DEV_STUDENT_ID, {"proof_id": "x"})
        self.assertFalse(bad)
        self.assertTrue(reasons)

    def test_standard_nested_assertion_shape_is_accepted(self) -> None:
        proof = self.build_proof(self.authenticator, self.qr)
        proof["assertion"] = {"id": self.authenticator.cid, "rawId": self.authenticator.cid, "type": "public-key",
                              "response": proof["assertion"]}
        self.assertEqual(self.post_proof(proof).json()["result"], "ACCEPTED")


class EvidenceIntegrationTest(WebAuthnBase):
    def setUp(self) -> None:
        super().setUp()
        self.authenticator = self.active_passkey()
        self.session = self.start_session()
        self.qr = self.fetch_qr(self.session)

    def test_network_and_assurance_modules_are_called_as_the_contract_says(self) -> None:
        recorded: list[dict] = []
        network_calls: list[dict] = []

        def fake_network(conn, **kwargs):
            network_calls.append(kwargs)
            return [{"kind": "NETWORK_EGRESS", "verified": True, "points": 10, "signal": {"x": 1}}]

        def fake_record(conn, **kwargs):
            recorded.append(kwargs)
            return uuid4()

        def fake_apply(conn, session_id, student_id):
            return {"score": 90, "level": "HIGH", "needs_review": False, "reasons": ["fake"], "evidence": []}

        from backend.app import assurance_service, presence_network

        with mock.patch.object(presence_network, "network_evidence", fake_network), \
                mock.patch.object(assurance_service, "record_evidence", fake_record), \
                mock.patch.object(assurance_service, "apply_assessment", fake_apply):
            proof = self.build_proof(self.authenticator, self.qr)
            proof["beacon_token"] = "beacon-abc"
            response = self.client.post("/api/v1/web/proofs", json=proof, headers={"x-forwarded-for": "10.1.2.3"})
        body = response.json()
        self.assertEqual((body["result"], body["assurance_level"], body["needs_review"], body["reasons"]), ("ACCEPTED", "HIGH", False, ["fake"]))
        self.assertEqual({item["kind"] for item in recorded}, {"QR_EPOCH", "PASSKEY_UV", "NETWORK_EGRESS"})
        self.assertTrue(all(item["proof_id"] == UUID(proof["proof_id"]) for item in recorded))
        self.assertEqual(network_calls[0]["beacon_token"], "beacon-abc")
        self.assertEqual(network_calls[0]["student_id"], DEV_STUDENT_ID)
        self.assertIsInstance(network_calls[0]["at"], datetime)

    def test_hardware_attested_passkey_adds_hw_evidence(self) -> None:
        with psycopg.connect(get_settings().database_url) as conn:
            conn.execute("UPDATE webauthn_credentials SET attestation_level = 'HARDWARE'")
        self.assertEqual(self.post_proof_ok().json()["result"], "ACCEPTED")
        with psycopg.connect(get_settings().database_url) as conn:
            kinds = {row[0] for row in conn.execute("SELECT kind FROM presence_evidence")}
        self.assertIn("HW_ATTESTATION", kinds)

    def post_proof_ok(self):
        return self.client.post("/api/v1/web/proofs", json=self.build_proof(self.authenticator, self.qr))

    def test_missing_evidence_modules_fall_back_to_review_not_rejection(self) -> None:
        import backend.app as package
        from backend.app import presence_network

        saved = package.presence_network
        try:
            del package.presence_network
            with mock.patch.dict(sys.modules, {"backend.app.presence_network": None}):
                body = self.post_proof_ok().json()
        finally:
            package.presence_network = saved
            sys.modules["backend.app.presence_network"] = presence_network
        self.assertEqual(body["result"], "ACCEPTED", body)
        self.assertTrue(body["needs_review"])

    def test_database_failure_is_retryable(self) -> None:
        with mock.patch.object(web_proof_service, "_accept", side_effect=psycopg.OperationalError("down")):
            body = self.post_proof_ok().json()
        self.assertEqual((body["result"], body["error_code"], body["retryable"]), ("REJECTED", "TEMPORARY_DATABASE_ERROR", True))


if __name__ == "__main__":
    unittest.main()
