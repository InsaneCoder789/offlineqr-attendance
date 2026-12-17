from __future__ import annotations

import unittest
from uuid import UUID

import psycopg
from fastapi.testclient import TestClient

from backend.app.attendance_service import start_attendance_session
from backend.app.config import get_settings
from backend.app.main import app
from backend.tests.support import setUpModule, tearDownModule  # noqa: F401
from backend.tests.test_assurance_service import DEV_STUDENT_ID, clear_state, find_faculty_and_offering
from backend.tests.test_goal07_sync_reconciliation import Goal07SyncReconciliationTest

ADMIN_ID = "40000000-0000-4000-8000-000000000001"  # seeded ICT admin
OTHER_FACULTY_ID = "40000000-0000-4000-8000-000000000003"


def db():
    return psycopg.connect(get_settings().database_url)


class NativeProofIntegrationTest(unittest.TestCase):
    def setUp(self) -> None:
        self.helper = Goal07SyncReconciliationTest("test_proof_submission_is_idempotent_and_creates_present_record")
        self.helper.setUp()

    def tearDown(self) -> None:
        self.helper.tearDown()
        clear_state()

    def test_native_proof_records_evidence_and_level_once(self) -> None:
        submission = self.helper._submission()
        sid = submission["proof"]["session_id"]
        first = self.helper.client.post("/api/v1/attendance/proofs", json=submission)
        second = self.helper.client.post("/api/v1/attendance/proofs", json=submission)
        self.assertEqual((first.json()["result"], second.json()["result"]), ("ACCEPTED", "ALREADY_ACCEPTED"))
        with db() as conn:
            kinds = conn.execute(
                "SELECT kind, verified, points FROM presence_evidence WHERE session_id = %s ORDER BY kind", [sid]
            ).fetchall()
            record = conn.execute(
                "SELECT assurance_level, needs_review, review_state FROM attendance_records WHERE attendance_session_id = %s", [sid]
            ).fetchone()
        self.assertEqual(kinds, [("DEVICE_KEY", True, 50), ("QR_EPOCH", True, 0)])
        # A native proof alone scores 50: OK at the default threshold, so it is not flagged.
        self.assertEqual(record, ("OK", False, "NONE"))

    def test_roster_exposes_assurance_fields(self) -> None:
        submission = self.helper._submission()
        sid = submission["proof"]["session_id"]
        self.helper.client.post("/api/v1/attendance/proofs", json=submission)
        faculty_id, _ = find_faculty_and_offering()
        roster = self.helper.client.get(
            f"/api/v1/faculty/attendance-sessions/{sid}/roster", headers={"x-faculty-id": str(faculty_id)}
        ).json()
        mine = [r for r in roster if r["student_id"] == str(DEV_STUDENT_ID)][0]
        self.assertEqual((mine["assurance_level"], mine["needs_review"]), ("OK", False))
        others = [r for r in roster if r["student_id"] != str(DEV_STUDENT_ID)]
        self.assertTrue(all(r["assurance_level"] is None and r["needs_review"] is False for r in others))


class AssuranceRoutesTest(unittest.TestCase):
    def setUp(self) -> None:
        clear_state()
        self.faculty_id, self.offering_id = find_faculty_and_offering()
        self.session = start_attendance_session(self.faculty_id, self.offering_id)
        self.sid = str(self.session["id"])
        self.admin = TestClient(app, headers={"x-faculty-id": ADMIN_ID})
        self.owner = TestClient(app, headers={"x-faculty-id": str(self.faculty_id)})
        self.other = TestClient(app, headers={"x-faculty-id": OTHER_FACULTY_ID if str(self.faculty_id) != OTHER_FACULTY_ID else "40000000-0000-4000-8000-000000000002"})
        self.anon = TestClient(app)
        with db() as conn:
            conn.execute(
                "INSERT INTO attendance_records (attendance_session_id, student_id, status, method, recorded_at, assurance_level, needs_review, review_state) "
                "VALUES (%s, %s, 'PRESENT', 'DYNAMIC_QR', now(), 'REVIEW', true, 'PENDING')",
                [self.sid, DEV_STUDENT_ID],
            )
            conn.execute(
                "INSERT INTO presence_evidence (session_id, student_id, kind, verified, points) VALUES (%s, %s, 'QR_EPOCH', true, 0), (%s, %s, 'PASSKEY_UV', true, 35)",
                [self.sid, DEV_STUDENT_ID, self.sid, DEV_STUDENT_ID],
            )

    def tearDown(self) -> None:
        clear_state()

    def review_url(self, student: str | None = None) -> str:
        base = f"/api/v1/faculty/attendance-sessions/{self.sid}/review"
        return f"{base}/{student}" if student else base

    def test_policy_requires_ict_admin(self) -> None:
        self.assertEqual(self.anon.get("/api/v1/admin/assurance/policy").status_code, 401)
        self.assertEqual(self.owner.get("/api/v1/admin/assurance/policy").status_code, 403)
        body = {"min_ok": 40, "min_high": 60, "require_kinds": []}
        self.assertEqual(self.owner.put("/api/v1/admin/assurance/policy", json=body).status_code, 403)
        self.assertEqual(self.owner.get("/api/v1/admin/assurance/summary").status_code, 403)

    def test_policy_get_put_default_and_course(self) -> None:
        got = self.admin.get("/api/v1/admin/assurance/policy").json()
        self.assertEqual(got["default"], {"min_ok": 50, "min_high": 70, "require_kinds": []})
        # Every course is listed so a first override can be created; none is an override yet.
        self.assertTrue(got["courses"])
        self.assertFalse(any(c["is_override"] for c in got["courses"]))
        self.assertTrue(all(c["policy"] == got["default"] for c in got["courses"]))
        put = self.admin.put("/api/v1/admin/assurance/policy", json={"min_ok": 45, "min_high": 75, "require_kinds": ["WIFI_ASSOCIATION"]})
        self.assertEqual(put.status_code, 200, put.text)
        put = self.admin.put("/api/v1/admin/assurance/policy", json={"course_offering_id": str(self.offering_id), "min_ok": 30, "min_high": 50, "require_kinds": ["PASSKEY_UV", "PASSKEY_UV"]})
        self.assertEqual(put.status_code, 200, put.text)
        got = self.admin.get("/api/v1/admin/assurance/policy").json()
        self.assertEqual(got["default"], {"min_ok": 45, "min_high": 75, "require_kinds": ["WIFI_ASSOCIATION"]})
        overrides = [c for c in got["courses"] if c["is_override"]]
        self.assertEqual(len(overrides), 1)
        self.assertEqual(overrides[0]["policy"], {"min_ok": 30, "min_high": 50, "require_kinds": ["PASSKEY_UV"]})
        self.assertEqual(got["courses"][0]["course_offering_id"], overrides[0]["course_offering_id"])  # overrides sort first
        removed = self.admin.delete(f"/api/v1/admin/assurance/policy/{self.offering_id}")
        self.assertEqual((removed.status_code, removed.json()["removed"]), (200, True))
        self.assertFalse(any(c["is_override"] for c in self.admin.get("/api/v1/admin/assurance/policy").json()["courses"]))
        self.admin.put("/api/v1/admin/assurance/policy", json={"course_offering_id": str(self.offering_id), "min_ok": 30, "min_high": 50, "require_kinds": ["PASSKEY_UV"]})
        with db() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM assurance_policies WHERE course_offering_id IS NULL").fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM audit_logs WHERE event_type = 'ASSURANCE_POLICY_UPDATED'").fetchone()[0], 3)

    def test_policy_validation(self) -> None:
        bad = [
            {"min_ok": 80, "min_high": 70, "require_kinds": []},
            {"min_ok": 50, "min_high": 101, "require_kinds": []},
            {"min_ok": 50, "min_high": 70, "require_kinds": ["TELEPATHY"]},
            {"min_ok": 50, "min_high": 70, "require_kinds": ["ANOMALY"]},
            {"course_offering_id": "00000000-0000-4000-8000-000000000999", "min_ok": 50, "min_high": 70, "require_kinds": []},
        ]
        codes = [self.admin.put("/api/v1/admin/assurance/policy", json=b).status_code for b in bad]
        self.assertEqual(codes, [422, 422, 422, 422, 404])

    def test_summary(self) -> None:
        body = self.admin.get("/api/v1/admin/assurance/summary?days=7").json()
        self.assertEqual(body["levels"], {"HIGH": 0, "OK": 0, "REVIEW": 1})
        self.assertEqual(body["open_reviews"], 1)
        self.assertEqual(body["open_anomalies"], 0)
        self.assertEqual({r["kind"] for r in body["by_kind"]}, {"QR_EPOCH", "PASSKEY_UV"})
        self.assertEqual(len(body["daily"]), 1)

    def test_review_list_authorisation(self) -> None:
        self.assertEqual(self.anon.get(self.review_url()).status_code, 401)
        self.assertEqual(self.other.get(self.review_url()).status_code, 403)
        self.assertEqual(self.other.post(self.review_url(str(DEV_STUDENT_ID)), json={"decision": "CONFIRM", "note": ""}).status_code, 403)
        self.assertEqual(self.owner.get(f"/api/v1/faculty/attendance-sessions/{DEV_STUDENT_ID}/review").status_code, 404)

    def test_review_list_contents(self) -> None:
        body = self.owner.get(self.review_url()).json()
        self.assertEqual(len(body), 1)
        self.assertEqual(body[0]["roll_number"], "DEV24155001")
        self.assertEqual((body[0]["assurance_level"], body[0]["score"], body[0]["review_state"]), ("REVIEW", 35, "PENDING"))
        self.assertIn("Phone was unlocked with biometrics", body[0]["reasons"])

    def test_confirm_keeps_present_and_audits(self) -> None:
        r = self.owner.post(self.review_url(str(DEV_STUDENT_ID)), json={"decision": "CONFIRM", "note": "Saw him in class"})
        self.assertEqual(r.status_code, 200, r.text)
        with db() as conn:
            row = conn.execute("SELECT status::text, review_state, needs_review, reviewed_by, reviewed_at IS NOT NULL, review_note FROM attendance_records WHERE attendance_session_id = %s", [self.sid]).fetchone()
            audit = conn.execute("SELECT COUNT(*) FROM audit_logs WHERE event_type = 'ATTENDANCE_REVIEW_CONFIRMED'").fetchone()[0]
        self.assertEqual(row, ("PRESENT", "CONFIRMED", False, self.faculty_id, True, "Saw him in class"))
        self.assertEqual(audit, 1)

    def test_reject_marks_absent_without_deleting(self) -> None:
        no_note = self.owner.post(self.review_url(str(DEV_STUDENT_ID)), json={"decision": "REJECT", "note": " "})
        self.assertEqual(no_note.status_code, 422)
        r = self.owner.post(self.review_url(str(DEV_STUDENT_ID)), json={"decision": "REJECT", "note": "Not in the room"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["attendance_status"], "ABSENT")
        with db() as conn:
            row = conn.execute("SELECT status::text, method, review_state, needs_review, review_note FROM attendance_records WHERE attendance_session_id = %s", [self.sid]).fetchone()
            audit = conn.execute("SELECT COUNT(*) FROM audit_logs WHERE event_type = 'ATTENDANCE_REVIEW_REJECTED'").fetchone()[0]
        self.assertEqual(row, ("ABSENT", None, "REJECTED", False, "Not in the room"))
        self.assertEqual(audit, 1)

    def test_review_unknown_student_and_bad_decision(self) -> None:
        self.assertEqual(self.owner.post(self.review_url("50000000-0000-4000-8000-000000000002"), json={"decision": "CONFIRM", "note": ""}).status_code, 404)
        self.assertEqual(self.owner.post(self.review_url(str(DEV_STUDENT_ID)), json={"decision": "MAYBE"}).status_code, 422)

    def test_review_blocked_after_session_reconciled(self) -> None:
        with db() as conn:
            conn.execute("UPDATE attendance_sessions SET state = 'RECONCILED' WHERE id = %s", [self.sid])
        r = self.owner.post(self.review_url(str(DEV_STUDENT_ID)), json={"decision": "CONFIRM", "note": ""})
        self.assertEqual(r.status_code, 409)


if __name__ == "__main__":
    unittest.main()
