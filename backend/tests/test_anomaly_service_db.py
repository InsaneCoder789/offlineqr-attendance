"""Anomaly service against a real (throwaway) database with the real assurance engine."""
from __future__ import annotations

import random
import unittest
from datetime import timedelta
from unittest import mock

from backend.app import anomaly_service as svc
from backend.app.assurance_service import assess, record_evidence
from backend.tests.anomaly_helpers import T0, connect, device, evidence, make_session, make_students, scan
from backend.tests.support import reseed_database, setUpModule, tearDownModule  # noqa: F401


def count(conn, sql: str, *args) -> int:
    return conn.execute(sql, list(args)).fetchone()["n"]


def gate_open(conn, session, student, points: int = 45) -> None:
    """QR gate plus strong evidence so a penalty is visible in the score."""
    evidence(conn, session, student, "QR_EPOCH", points=0)
    evidence(conn, session, student, "DEVICE_KEY", points=points)


class ScanIntegrationTest(unittest.TestCase):
    def setUp(self) -> None:
        reseed_database()

    def build_pair_history(self, conn):
        students = make_students(conn, 12)
        a, b = students[0], students[1]
        rng = random.Random(3)
        sessions = []
        for k in range(6):
            sid = make_session(conn, started=T0 + timedelta(days=k))
            sessions.append(sid)
            base = rng.uniform(100, 700)
            scan(conn, sid, a, T0 + timedelta(days=k, seconds=base))
            scan(conn, sid, b, T0 + timedelta(days=k, seconds=base + 1))
            for s in students[2:]:
                scan(conn, sid, s, T0 + timedelta(days=k, seconds=rng.uniform(0, 900)))
            gate_open(conn, sid, a)
            gate_open(conn, sid, b)
        conn.commit()
        return a, b, sessions

    def test_dry_run_writes_nothing_then_apply_then_rerun_is_idempotent(self) -> None:
        now = T0 + timedelta(days=7)
        with connect() as conn:
            a, b, sessions = self.build_pair_history(conn)
            records_before = count(conn, "SELECT count(*) AS n FROM attendance_records WHERE status = 'PRESENT'")
            dry = svc.run_scan(conn, since_days=30, apply=False, now=now)
            self.assertTrue(any(f["kind"] == "CO_SCAN" and f["new"] for f in dry["findings"]))
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM anomalies"), 0)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM presence_evidence WHERE kind = 'ANOMALY'"), 0)

            before = assess(conn, sessions[-1], a)["score"]
            first = svc.run_scan(conn, since_days=30, apply=True, now=now)
            conn.commit()
            co = [f for f in first["findings"] if f["kind"] == "CO_SCAN"]
            self.assertEqual(len(co), 1)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM anomalies WHERE kind = 'CO_SCAN'"), 1)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM anomaly_students"), 2)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM presence_evidence WHERE kind = 'ANOMALY'"), 2)
            after = assess(conn, sessions[-1], a)
            self.assertLess(after["score"], before)
            self.assertTrue(any("scanned within 3 seconds" in r for r in after["reasons"]))
            # The scan never rejects: the attendance record is untouched.
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM attendance_records WHERE status = 'PRESENT'"), records_before)

            second = svc.run_scan(conn, since_days=30, apply=True, now=now)
            conn.commit()
            self.assertEqual(second["new"], 0)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM anomalies"), len(first["findings"]))
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM presence_evidence WHERE kind = 'ANOMALY'"), 2)

    def test_penalty_never_exceeds_forty_per_student(self) -> None:
        with connect() as conn:
            (student,) = make_students(conn, 1)
            session = make_session(conn)
            gate_open(conn, session, student, points=45)
            findings = [
                svc.Finding(kind="LATE_BURST", severity=3, dedupe_key=f"cap:{i}", student_ids=[student],
                            summary=f"synthetic finding {i}", session_id=session, evidence_sessions={student: session})
                for i in range(5)
            ]
            results = svc.persist(conn, findings, apply=True)
            penalties = [r["students"][str(student)] for r in results]
            self.assertEqual(penalties, [25, 15, 0, 0, 0])
            total = count(conn, "SELECT COALESCE(-SUM(points), 0)::int AS n FROM presence_evidence WHERE kind = 'ANOMALY' AND student_id = %s", student)
            self.assertEqual(total, 40)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM anomalies WHERE dedupe_key LIKE 'cap:%%'"), 5)
            self.assertEqual(assess(conn, session, student)["score"], 5)  # 45 minus the capped 40

    def test_resolving_frees_the_cap(self) -> None:
        with connect() as conn:
            (student,) = make_students(conn, 1)
            session = make_session(conn)
            gate_open(conn, session, student)
            f1 = svc.Finding(kind="LATE_BURST", severity=3, dedupe_key="r:1", student_ids=[student], summary="x",
                             session_id=session, evidence_sessions={student: session})
            f2 = svc.Finding(kind="LATE_BURST", severity=3, dedupe_key="r:2", student_ids=[student], summary="y",
                             session_id=session, evidence_sessions={student: session})
            svc.persist(conn, [f1, f2], apply=True)
            row = conn.execute("SELECT id FROM anomalies WHERE dedupe_key = 'r:1'").fetchone()
            from backend.tests.anomaly_helpers import FACULTY_OWNER
            svc.resolve_anomaly(conn, row["id"], FACULTY_OWNER, "Siblings, confirmed with the class teacher")
            f3 = svc.Finding(kind="LATE_BURST", severity=2, dedupe_key="r:3", student_ids=[student], summary="z",
                             session_id=session, evidence_sessions={student: session})
            out = svc.persist(conn, [f3], apply=True)
            self.assertEqual(out[0]["students"][str(student)], 15)  # 25 was freed, 15 open remains, 15 more fits under 40

    def test_late_burst_and_churn_from_database(self) -> None:
        with connect() as conn:
            students = make_students(conn, 22)
            session = make_session(conn)
            for i, s in enumerate(students[:8]):
                scan(conn, session, s, T0 + timedelta(seconds=i * 20))
            for i, s in enumerate(students[8:20]):
                scan(conn, session, s, T0 + timedelta(seconds=900 + i * 0.05))
            churner = students[20]
            for k in range(5):
                device(conn, churner, T0 + timedelta(days=k))
            quiet = students[21]
            device(conn, quiet, T0)
            for s in (churner, quiet):
                scan(conn, make_session(conn, started=T0 + timedelta(days=3)), s, T0 + timedelta(days=3, seconds=5))
            result = svc.run_scan(conn, since_days=30, apply=True, now=T0 + timedelta(days=10))
            kinds = {}
            for f in result["findings"]:
                kinds.setdefault(f["kind"], []).append(f)
            self.assertEqual(len(kinds["LATE_BURST"]), 1)
            self.assertEqual(len(kinds["CREDENTIAL_CHURN"]), 1)
            self.assertEqual(len(kinds["LATE_BURST"][0]["students"]), 12)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM anomalies WHERE kind = 'CREDENTIAL_CHURN'"), 1)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM anomaly_students WHERE student_id = %s", quiet), 0)

    def test_room_change_and_egress_split_from_evidence_rows(self) -> None:
        with connect() as conn:
            students = make_students(conn, 8)
            s1 = make_session(conn)
            s2 = make_session(conn)
            mover = students[0]
            scan(conn, s1, mover, T0 + timedelta(seconds=100))
            evidence(conn, s1, mover, "QR_EPOCH")
            evidence(conn, s1, mover, "WIFI_ASSOCIATION", points=30, signal={"room": "R101"}, at=T0 + timedelta(seconds=100))
            evidence(conn, s2, mover, "WIFI_ASSOCIATION", points=30, signal={"room": "R305"}, at=T0 + timedelta(seconds=140))
            evidence(conn, s2, mover, "WIFI_ASSOCIATION", points=30, signal={"room": "R305"}, at=T0 + timedelta(seconds=900))
            # egress: the same coarse prefix is attributed to two rooms at the same moment
            for i, s in enumerate(students[1:4]):
                evidence(conn, s1, s, "NETWORK_EGRESS", points=10, signal={"prefix": "10.4.7.0/24"}, at=T0 + timedelta(seconds=200 + i))
            for i, s in enumerate(students[4:7]):
                evidence(conn, s2, s, "NETWORK_EGRESS", points=10, signal={"prefix": "10.4.7.0/24"}, at=T0 + timedelta(seconds=205 + i))
            conn.execute("UPDATE attendance_sessions SET state = 'CLOSED'")
            # rooms for the egress rows come from the signal, so add them
            conn.execute("UPDATE presence_evidence SET signal = signal || jsonb_build_object('room', 'R101') WHERE kind = 'NETWORK_EGRESS' AND session_id = %s", [s1])
            conn.execute("UPDATE presence_evidence SET signal = signal || jsonb_build_object('room', 'R305') WHERE kind = 'NETWORK_EGRESS' AND session_id = %s", [s2])
            result = svc.run_scan(conn, since_days=30, apply=True, now=T0 + timedelta(days=1))
            kinds = [f["kind"] for f in result["findings"]]
            self.assertEqual(kinds.count("IMPOSSIBLE_ROOM_CHANGE"), 1)
            self.assertEqual(kinds.count("SHARED_EGRESS_SPLIT"), 1)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM presence_evidence WHERE kind = 'ANOMALY' AND student_id = %s", mover), 1)


class SpotCheckServiceTest(unittest.TestCase):
    def setUp(self) -> None:
        reseed_database()

    def setup_class_room(self, conn, n: int = 40):
        students = make_students(conn, n)
        session = make_session(conn, state="ACTIVE")
        for s in students:
            scan(conn, session, s, T0 + timedelta(seconds=30))
            gate_open(conn, session, s)
        conn.commit()
        return session, students

    def test_selection_percentage_and_record(self) -> None:
        from backend.tests.anomaly_helpers import FACULTY_OWNER
        with connect() as conn:
            session, _ = self.setup_class_room(conn)
            made = svc.create_spot_check(conn, FACULTY_OWNER, session, 25, now=T0)
            self.assertEqual(made["selected"], 10)
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM spot_check_targets WHERE spot_check_id = %s::uuid", made["spot_check_id"]), 10)
            row = conn.execute("SELECT percent, created_by, expires_at FROM spot_checks").fetchone()
            self.assertEqual((row["percent"], row["created_by"]), (25, FACULTY_OWNER))
            self.assertEqual(row["expires_at"], T0 + timedelta(seconds=svc.SPOT_CHECK_WINDOW_SECONDS))
            with self.assertRaises(svc.ApiError) as ctx:  # one at a time
                svc.create_spot_check(conn, FACULTY_OWNER, session, 10, now=T0 + timedelta(seconds=10))
            self.assertEqual(ctx.exception.code, "SPOT_CHECK_ACTIVE")

    def test_small_class_gets_at_least_one_and_repeats_spread_the_load(self) -> None:
        from backend.tests.anomaly_helpers import FACULTY_OWNER
        with connect() as conn:
            session, students = self.setup_class_room(conn, 10)
            seen: set = set()
            for round_no in range(3):
                made = svc.create_spot_check(conn, FACULTY_OWNER, session, 1, now=T0 + timedelta(minutes=10 * round_no))
                self.assertEqual(made["selected"], 1)
                picked = {r["student_id"] for r in conn.execute(
                    "SELECT student_id FROM spot_check_targets WHERE spot_check_id = %s::uuid", [made["spot_check_id"]]).fetchall()}
                self.assertFalse(picked & seen)
                seen |= picked

    def test_only_present_students_and_bounds(self) -> None:
        from backend.tests.anomaly_helpers import FACULTY_OWNER, FACULTY_OTHER
        with connect() as conn:
            session, students = self.setup_class_room(conn, 10)
            conn.execute("UPDATE attendance_records SET status = 'ABSENT', method = NULL WHERE student_id = ANY(%s)", [students[:5]])
            made = svc.create_spot_check(conn, FACULTY_OWNER, session, 30, now=T0)
            picked = {r["student_id"] for r in conn.execute(
                "SELECT student_id FROM spot_check_targets WHERE spot_check_id = %s::uuid", [made["spot_check_id"]]).fetchall()}
            self.assertTrue(picked <= set(students[5:]))
            with self.assertRaises(svc.ApiError) as ctx:
                svc.create_spot_check(conn, FACULTY_OTHER, session, 10, now=T0 + timedelta(hours=1))
            self.assertEqual(ctx.exception.status_code, 403)
            for bad in (0, 31):
                with self.assertRaises(svc.ApiError):
                    svc.create_spot_check(conn, FACULTY_OWNER, session, bad, now=T0 + timedelta(hours=1))
            closed = make_session(conn, state="CLOSED")
            with self.assertRaises(svc.ApiError) as ctx:
                svc.create_spot_check(conn, FACULTY_OWNER, closed, 10, now=T0)
            self.assertEqual(ctx.exception.code, "SESSION_NOT_ACTIVE")

    def test_pass_records_plus_fifteen(self) -> None:
        from backend.tests.anomaly_helpers import FACULTY_OWNER
        with connect() as conn:
            session, students = self.setup_class_room(conn, 4)
            made = svc.create_spot_check(conn, FACULTY_OWNER, session, 30, now=T0)
            target = conn.execute("SELECT student_id FROM spot_check_targets").fetchone()["student_id"]
            body = {"qr_payload": {"session_id": str(session)}, "captured_at": (T0 + timedelta(seconds=20)).isoformat()}
            before = assess(conn, session, target)["score"]
            with mock.patch.object(svc, "_verify_fresh_proof", return_value=(True, [])):
                out = svc.respond_to_spot_check(conn, target, __import__("uuid").UUID(made["spot_check_id"]), body, now=T0 + timedelta(seconds=30))
            self.assertEqual(out["result"], "ACCEPTED")
            self.assertEqual(assess(conn, session, target)["score"], min(100, before + 15))
            self.assertEqual(conn.execute("SELECT result FROM spot_check_targets WHERE student_id = %s", [target]).fetchone()["result"], "PASSED")
            with self.assertRaises(svc.ApiError) as ctx, mock.patch.object(svc, "_verify_fresh_proof", return_value=(True, [])):
                svc.respond_to_spot_check(conn, target, __import__("uuid").UUID(made["spot_check_id"]), body, now=T0 + timedelta(seconds=40))
            self.assertEqual(ctx.exception.code, "SPOT_CHECK_ALREADY_ANSWERED")

    def test_failed_stale_wrong_session_and_non_target(self) -> None:
        from uuid import UUID, uuid4
        from backend.tests.anomaly_helpers import FACULTY_OWNER
        with connect() as conn:
            session, students = self.setup_class_room(conn, 4)
            made = svc.create_spot_check(conn, FACULTY_OWNER, session, 30, now=T0)
            sc = UUID(made["spot_check_id"])
            target = conn.execute("SELECT student_id FROM spot_check_targets").fetchone()["student_id"]
            outsider = next(s for s in students if s != target)
            good = {"qr_payload": {"session_id": str(session)}, "captured_at": (T0 + timedelta(seconds=20)).isoformat()}
            now = T0 + timedelta(seconds=30)
            with mock.patch.object(svc, "_verify_fresh_proof", return_value=(False, ["Signature check failed"])):
                out = svc.respond_to_spot_check(conn, target, sc, good, now=now)
            self.assertEqual(out["result"], "REJECTED")
            self.assertEqual(out["reasons"], ["Signature check failed"])
            self.assertIsNone(conn.execute("SELECT responded_at FROM spot_check_targets WHERE student_id = %s", [target]).fetchone()["responded_at"])
            stale = {**good, "captured_at": (T0 - timedelta(seconds=5)).isoformat()}
            wrong = {**good, "qr_payload": {"session_id": str(uuid4())}}
            for body, code in ((stale, "SPOT_CHECK_PROOF_STALE"), (wrong, "SPOT_CHECK_WRONG_SESSION")):
                with self.assertRaises(svc.ApiError) as ctx:
                    svc.respond_to_spot_check(conn, target, sc, body, now=now)
                self.assertEqual(ctx.exception.code, code)
            with self.assertRaises(svc.ApiError) as ctx:
                svc.respond_to_spot_check(conn, outsider, sc, good, now=now)
            self.assertEqual(ctx.exception.status_code, 404)
            with self.assertRaises(svc.ApiError) as ctx:
                svc.respond_to_spot_check(conn, target, sc, good, now=T0 + timedelta(minutes=6))
            self.assertIn(ctx.exception.code, {"SPOT_CHECK_EXPIRED", "SPOT_CHECK_NOT_FOUND"})

    def test_expiry_marks_no_response_as_review_reason_only(self) -> None:
        from backend.tests.anomaly_helpers import FACULTY_OWNER
        with connect() as conn:
            session, students = self.setup_class_room(conn, 4)
            svc.create_spot_check(conn, FACULTY_OWNER, session, 30, now=T0)
            target = conn.execute("SELECT student_id FROM spot_check_targets").fetchone()["student_id"]
            self.assertEqual(svc.expire_spot_checks(conn, now=T0 + timedelta(minutes=1)), 0)
            self.assertEqual(svc.expire_spot_checks(conn, now=T0 + timedelta(minutes=6)), 1)
            self.assertEqual(conn.execute("SELECT result FROM spot_check_targets WHERE student_id = %s", [target]).fetchone()["result"], "NO_RESPONSE")
            self.assertEqual(count(conn, "SELECT count(*) AS n FROM anomalies WHERE kind = 'SPOT_CHECK_NO_RESPONSE'"), 1)
            self.assertEqual(count(conn, "SELECT -SUM(points)::int AS n FROM presence_evidence WHERE kind = 'ANOMALY' AND student_id = %s", target), 10)
            self.assertIn("did not respond", " ".join(assess(conn, session, target)["reasons"]).lower())
            status = conn.execute("SELECT status::text AS s FROM attendance_records WHERE student_id = %s", [target]).fetchone()["s"]
            self.assertEqual(status, "PRESENT")  # never a rejection
            self.assertEqual(svc.expire_spot_checks(conn, now=T0 + timedelta(minutes=7)), 0)  # idempotent


if __name__ == "__main__":
    unittest.main()
