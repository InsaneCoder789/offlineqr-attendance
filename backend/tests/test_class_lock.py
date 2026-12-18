"""Class-time lock: one phone per student, no switching identity or signing out while class is live."""
from __future__ import annotations

import unittest
from uuid import UUID

import psycopg

from backend.app.config import get_settings
from backend.app.student_identity_service import _PASSWORD_HASHER
from backend.tests.support import setUpModule, tearDownModule  # noqa: F401
from backend.tests.test_webauthn_passkeys import DEV_STUDENT_ID, SoftwareAuthenticator, WebAuthnBase

PASSWORD = "Class-Lock-Test-Pass-2026!"


def db():
    return psycopg.connect(get_settings().database_url)


class ClassLockTest(WebAuthnBase):
    def setUp(self) -> None:
        super().setUp()
        with db() as conn:
            # Sign-in accepts numeric roll numbers only; the seed's dev student has letters in it.
            self.roll = "24159901"
            conn.execute("UPDATE students SET roll_number = %s WHERE id = %s", [self.roll, DEV_STUDENT_ID])
            conn.execute(
                """
                INSERT INTO student_credentials (student_id, password_hash, must_change_password)
                VALUES (%s, %s, false)
                ON CONFLICT (student_id) DO UPDATE SET password_hash = excluded.password_hash, must_change_password = false,
                    failed_login_count = 0, locked_until = NULL
                """,
                [DEV_STUDENT_ID, _PASSWORD_HASHER.hash(PASSWORD)],
            )
            self.other = conn.execute(
                "SELECT id FROM students WHERE id <> %s AND active = true ORDER BY roll_number LIMIT 1", [DEV_STUDENT_ID]
            ).fetchone()[0]
            conn.execute("DELETE FROM anomalies WHERE kind = 'CLASS_LOCK_SIGN_IN'")

    # --- helpers ---
    def login(self, device: str | None = None, password: str = PASSWORD):
        body = {"roll_number": self.roll, "password": password}
        if device is not None:
            body["device_credential_id"] = device
        return self.client.post("/api/v1/student/auth/login", json=body, headers={"x-student-id": ""})

    def bearer(self, token: str) -> dict:
        return {"authorization": f"Bearer {token}", "x-student-id": ""}

    def own_passkey(self) -> SoftwareAuthenticator:
        return self.active_passkey()  # registered for DEV_STUDENT_ID via the dev header

    def close_session(self, session_id) -> None:
        with db() as conn:
            conn.execute("UPDATE attendance_sessions SET state = 'CLOSED', closed_at = now() WHERE id = %s", [session_id])

    def anomalies(self) -> list[str]:
        with db() as conn:
            return [r[0] for r in conn.execute("SELECT detail->>'reason' FROM anomalies WHERE kind = 'CLASS_LOCK_SIGN_IN'")]

    # --- outside class ---
    def test_sign_in_works_outside_class_and_the_status_is_unlocked(self) -> None:
        response = self.login()
        self.assertEqual(response.status_code, 200, response.text)
        status = self.client.get("/api/v1/student/class-lock", headers=self.bearer(response.json()["access_token"]))
        self.assertEqual(status.json(), {"locked": False})

    def test_one_session_per_student(self) -> None:
        first = self.login().json()["access_token"]
        second = self.login().json()["access_token"]
        self.assertEqual(self.client.get("/api/v1/student/class-lock", headers=self.bearer(first)).status_code, 401)
        self.assertEqual(self.client.get("/api/v1/student/class-lock", headers=self.bearer(second)).status_code, 200)

    def test_a_phone_registered_to_another_student_cannot_sign_in_as_this_one(self) -> None:
        theirs = SoftwareAuthenticator()
        self.assertEqual(self.register(theirs, headers={"x-student-id": str(self.other)}).status_code, 200)
        response = self.login(device=theirs.cid)
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(response.json()["error"]["code"], "DEVICE_REGISTERED_TO_ANOTHER_STUDENT")
        with db() as conn:
            audited = conn.execute(
                "SELECT count(*) FROM audit_logs WHERE event_type = 'SIGN_IN_REFUSED' AND entity_id = %s", [DEV_STUDENT_ID]
            ).fetchone()[0]
        self.assertEqual(audited, 1)

    def test_a_revoked_passkey_releases_the_phone(self) -> None:
        theirs = SoftwareAuthenticator()
        self.register(theirs, headers={"x-student-id": str(self.other)})
        with db() as conn:
            conn.execute("UPDATE webauthn_credentials SET status = 'REVOKED', revoked_at = now() WHERE credential_id = %s", [theirs.cid])
        self.assertEqual(self.login(device=theirs.cid).status_code, 200)

    def test_a_wrong_password_reveals_nothing_about_the_lock(self) -> None:
        theirs = SoftwareAuthenticator()
        self.register(theirs, headers={"x-student-id": str(self.other)})
        response = self.login(device=theirs.cid, password="Wrong-Password-123!")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json()["error"]["code"], "INVALID_CREDENTIALS")

    # --- during class ---
    def test_during_class_only_the_students_own_phone_can_sign_in(self) -> None:
        own = self.own_passkey()
        session = self.start_session()
        self.assertEqual(self.login(device=own.cid).status_code, 200)
        for device in (None, "unknown-device-credential-1234567890"):
            response = self.login(device=device)
            self.assertEqual(response.status_code, 423, response.text)
            self.assertEqual(response.json()["error"]["code"], "CLASS_IN_PROGRESS_LOCKED")
        self.assertEqual(self.anomalies(), ["CLASS_IN_PROGRESS_LOCKED"])  # one finding per student, session and reason
        self.close_session(session["id"])
        self.assertEqual(self.login().status_code, 200)

    def test_a_student_with_no_passkey_yet_can_still_sign_in_to_set_one_up(self) -> None:
        self.start_session()
        self.assertEqual(self.login().status_code, 200)

    def test_sign_out_is_refused_while_class_is_live_and_allowed_after(self) -> None:
        own = self.own_passkey()
        session = self.start_session()
        token = self.login(device=own.cid).json()["access_token"]
        status = self.client.get("/api/v1/student/class-lock", headers=self.bearer(token)).json()
        self.assertTrue(status["locked"])
        self.assertTrue(status["course"])
        refused = self.client.post("/api/v1/student/auth/logout", headers=self.bearer(token))
        self.assertEqual(refused.status_code, 423)
        self.assertEqual(self.client.get("/api/v1/student/class-lock", headers=self.bearer(token)).status_code, 200)
        self.close_session(session["id"])
        self.assertEqual(self.client.post("/api/v1/student/auth/logout", headers=self.bearer(token)).status_code, 200)
        self.assertEqual(self.client.get("/api/v1/student/class-lock", headers=self.bearer(token)).status_code, 401)

    def test_another_students_phone_is_refused_during_class_and_flagged(self) -> None:
        self.own_passkey()
        theirs = SoftwareAuthenticator()
        self.register(theirs, headers={"x-student-id": str(self.other)})
        self.start_session()
        response = self.login(device=theirs.cid)
        self.assertEqual(response.json()["error"]["code"], "DEVICE_REGISTERED_TO_ANOTHER_STUDENT")
        self.assertEqual(self.anomalies(), ["DEVICE_REGISTERED_TO_ANOTHER_STUDENT"])


if __name__ == "__main__":
    unittest.main()
