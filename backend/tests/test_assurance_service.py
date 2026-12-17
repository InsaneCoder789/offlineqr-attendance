from __future__ import annotations

import unittest
from uuid import UUID, uuid4

import psycopg
from psycopg.rows import dict_row

from backend.app.assurance_service import apply_assessment, assess, policy_for, record_evidence
from backend.app.attendance_service import start_attendance_session
from backend.app.config import get_settings
from backend.tests.support import setUpModule, tearDownModule  # noqa: F401

DEV_STUDENT_ID = UUID("50000000-0000-4000-8000-000000000001")


def find_faculty_and_offering() -> tuple[UUID, UUID]:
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
    assert row is not None
    return row[0], row[1]


def clear_state() -> None:
    with psycopg.connect(get_settings().database_url) as conn:
        for table in ("presence_evidence", "attendance_proofs", "presence_responses", "presence_challenges",
                      "attendance_claims", "faculty_attestations", "attendance_records", "session_authorizations",
                      "attendance_sessions", "device_replacement_requests", "device_challenges",
                      "device_registrations", "audit_logs"):
            conn.execute(f"DELETE FROM {table}")
        conn.execute("DELETE FROM assurance_policies WHERE course_offering_id IS NOT NULL")
        # The shared test reseed truncates every table, which removes the migration's default row.
        conn.execute("DELETE FROM assurance_policies")
        conn.execute("INSERT INTO assurance_policies (course_offering_id, min_ok, min_high, require_kinds) VALUES (NULL, 50, 70, '{}')")


class AssuranceServiceTest(unittest.TestCase):
    def setUp(self) -> None:
        clear_state()
        self.faculty_id, self.offering_id = find_faculty_and_offering()
        self.session = start_attendance_session(self.faculty_id, self.offering_id)
        self.sid = self.session["id"]
        self.conn = psycopg.connect(get_settings().database_url, row_factory=dict_row)

    def tearDown(self) -> None:
        self.conn.close()
        clear_state()

    def ev(self, kind: str, points: int, verified: bool = True, proof_id=None, signal=None):
        return record_evidence(self.conn, session_id=self.sid, student_id=DEV_STUDENT_ID, kind=kind,
                               verified=verified, points=points, signal=signal or {}, proof_id=proof_id)

    def test_default_policy(self) -> None:
        self.assertEqual(policy_for(self.conn, self.sid), {"min_ok": 50, "min_high": 70, "require_kinds": []})

    def test_no_evidence_is_review_with_zero(self) -> None:
        result = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertEqual((result["score"], result["level"], result["needs_review"]), (0, "REVIEW", True))
        self.assertEqual(result["evidence"], [])

    def test_qr_epoch_is_a_gate(self) -> None:
        self.ev("PASSKEY_UV", 35)
        self.ev("WIFI_ASSOCIATION", 30)
        self.ev("ROOM_BEACON", 25)
        result = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertEqual((result["score"], result["level"]), (0, "REVIEW"))
        self.assertIn("The QR code was not confirmed as current", result["reasons"])

    def test_unverified_qr_epoch_does_not_open_gate(self) -> None:
        self.ev("QR_EPOCH", 0, verified=False)
        self.ev("DEVICE_KEY", 50)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["score"], 0)

    def test_levels_and_reasons(self) -> None:
        self.ev("QR_EPOCH", 0)
        self.ev("PASSKEY_UV", 35)
        result = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertEqual((result["score"], result["level"]), (35, "REVIEW"))
        self.assertIn("Phone was unlocked with biometrics", result["reasons"])
        self.assertIn("No campus network evidence", result["reasons"])
        self.ev("NETWORK_EGRESS", 10)
        self.ev("ROOM_BEACON", 25)
        result = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertEqual((result["score"], result["level"], result["needs_review"]), (70, "HIGH", False))
        self.assertNotIn("No campus network evidence", result["reasons"])

    def test_ok_band_and_cap_and_floor(self) -> None:
        self.ev("QR_EPOCH", 0)
        self.ev("DEVICE_KEY", 50)
        self.ev("NETWORK_EGRESS", 10)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["level"], "OK")
        for kind, pts in (("PASSKEY_UV", 35), ("WIFI_ASSOCIATION", 30), ("ROOM_BEACON", 25)):
            self.ev(kind, pts)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["score"], 100)
        self.ev("ANOMALY", 40)  # sign is normalised: anomalies always subtract
        self.ev("ANOMALY", -40)
        self.ev("ANOMALY", -40)
        self.ev("ANOMALY", -40)
        result = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertEqual(result["score"], 0)  # floor
        self.assertEqual(result["level"], "REVIEW")

    def test_anomaly_reduces_and_uses_detail(self) -> None:
        self.ev("QR_EPOCH", 0)
        self.ev("DEVICE_KEY", 50)
        self.ev("NETWORK_EGRESS", 10)
        self.ev("ANOMALY", -20, signal={"detail": "Same phone seen for two students"})
        result = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertEqual((result["score"], result["level"]), (40, "REVIEW"))
        self.assertIn("Same phone seen for two students", result["reasons"])

    def test_unverified_evidence_adds_nothing(self) -> None:
        self.ev("QR_EPOCH", 0)
        self.ev("DEVICE_KEY", 50)
        self.ev("WIFI_ASSOCIATION", 30, verified=False)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["score"], 50)

    def test_require_kinds_caps_level_and_names_kind(self) -> None:
        self.conn.execute("UPDATE assurance_policies SET require_kinds = ARRAY['WIFI_ASSOCIATION'] WHERE course_offering_id IS NULL")
        self.ev("QR_EPOCH", 0)
        self.ev("DEVICE_KEY", 50)
        self.ev("ROOM_BEACON", 25)
        self.ev("NETWORK_EGRESS", 10)
        result = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertEqual(result["score"], 85)
        self.assertEqual(result["level"], "REVIEW")
        self.assertTrue(result["needs_review"])
        self.assertTrue(any("campus Wi-Fi" in r and r.startswith("Required evidence") for r in result["reasons"]), result["reasons"])
        self.ev("WIFI_ASSOCIATION", 30)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["level"], "HIGH")

    def test_native_only_is_ok_but_review_when_required_kind_missing(self) -> None:
        self.ev("QR_EPOCH", 0)
        self.ev("DEVICE_KEY", 50)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["level"], "OK")
        self.conn.execute("UPDATE assurance_policies SET require_kinds = ARRAY['ROOM_BEACON'] WHERE course_offering_id IS NULL")
        result = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertEqual((result["score"], result["level"], result["needs_review"]), (50, "REVIEW", True))

    def test_idempotent_by_proof_and_kind(self) -> None:
        proof = uuid4()
        first = self.ev("DEVICE_KEY", 50, proof_id=proof)
        second = self.ev("DEVICE_KEY", 50, proof_id=proof)
        self.ev("QR_EPOCH", 0, proof_id=proof)
        self.assertEqual(first, second)
        count = self.conn.execute("SELECT COUNT(*) AS n FROM presence_evidence WHERE proof_id = %s", [proof]).fetchone()["n"]
        self.assertEqual(count, 2)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["score"], 50)

    def test_duplicates_without_proof_id_do_not_double_count(self) -> None:
        self.ev("QR_EPOCH", 0)
        self.ev("DEVICE_KEY", 50)
        self.ev("DEVICE_KEY", 50)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["score"], 50)

    def test_unknown_kind_rejected(self) -> None:
        with self.assertRaises(ValueError):
            self.ev("MAGIC", 10)

    def test_course_policy_overrides_default(self) -> None:
        self.conn.execute(
            "INSERT INTO assurance_policies (course_offering_id, min_ok, min_high, require_kinds) VALUES (%s, 30, 40, ARRAY['PASSKEY_UV'])",
            [self.offering_id],
        )
        self.assertEqual(policy_for(self.conn, self.sid), {"min_ok": 30, "min_high": 40, "require_kinds": ["PASSKEY_UV"]})
        self.ev("QR_EPOCH", 0)
        self.ev("PASSKEY_UV", 35)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["level"], "OK")

    def test_apply_assessment_stores_level_and_respects_decision(self) -> None:
        self.conn.execute(
            "INSERT INTO attendance_records (attendance_session_id, student_id, status, method, recorded_at) VALUES (%s, %s, 'PRESENT', 'DYNAMIC_QR', now())",
            [self.sid, DEV_STUDENT_ID],
        )
        self.ev("QR_EPOCH", 0)
        self.ev("PASSKEY_UV", 35)
        result = apply_assessment(self.conn, self.sid, DEV_STUDENT_ID)
        row = self.conn.execute("SELECT assurance_level, needs_review, review_state FROM attendance_records WHERE attendance_session_id = %s", [self.sid]).fetchone()
        self.assertEqual((row["assurance_level"], row["needs_review"], row["review_state"]), (result["level"], True, "PENDING"))
        self.conn.execute("UPDATE attendance_records SET review_state = 'CONFIRMED', needs_review = false WHERE attendance_session_id = %s", [self.sid])
        apply_assessment(self.conn, self.sid, DEV_STUDENT_ID)
        row = self.conn.execute("SELECT needs_review, review_state FROM attendance_records WHERE attendance_session_id = %s", [self.sid]).fetchone()
        self.assertEqual((row["needs_review"], row["review_state"]), (False, "CONFIRMED"))

    def test_apply_assessment_without_record_is_harmless(self) -> None:
        self.ev("QR_EPOCH", 0)
        self.assertEqual(apply_assessment(self.conn, self.sid, DEV_STUDENT_ID)["level"], "REVIEW")


if __name__ == "__main__":
    unittest.main()
