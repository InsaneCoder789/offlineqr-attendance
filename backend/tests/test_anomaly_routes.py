"""HTTP level checks for the anomaly review and spot check routes."""
from __future__ import annotations

import unittest
from datetime import UTC, datetime
from unittest import mock

from fastapi.testclient import TestClient

from backend.app import anomaly_service as svc
from backend.app.main import app
from backend.tests.anomaly_helpers import (
    FACULTY_OTHER, FACULTY_OWNER, T0, connect, evidence, make_session, make_students, scan,
)
from backend.tests.support import reseed_database, setUpModule, tearDownModule  # noqa: F401


def faculty_headers(faculty) -> dict:
    return {"x-faculty-id": str(faculty)}


def student_headers(student) -> dict:
    return {"x-student-id": str(student)}


class AnomalyRoutesTest(unittest.TestCase):
    def setUp(self) -> None:
        reseed_database()
        self.client = TestClient(app)
        with connect() as conn:
            self.students = make_students(conn, 10)
            self.session = make_session(conn, started=datetime.now(UTC), state="ACTIVE")
            for s in self.students:
                scan(conn, self.session, s, datetime.now(UTC))
                evidence(conn, self.session, s, "QR_EPOCH")
            findings = [svc.Finding(kind="LATE_BURST", severity=2, dedupe_key="route:1", student_ids=self.students[:2],
                                    summary="Two scans arrived together.", session_id=self.session)]
            svc.persist(conn, findings, apply=True)
            self.anomaly_id = str(conn.execute("SELECT id FROM anomalies").fetchone()["id"])
            conn.commit()

    def test_admin_list_and_resolve(self) -> None:
        listing = self.client.get("/api/v1/admin/assurance/anomalies", headers=faculty_headers(FACULTY_OWNER))
        self.assertEqual(listing.status_code, 200, listing.text)
        rows = listing.json()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["kind"], "LATE_BURST")
        self.assertEqual(len(rows[0]["students"]), 2)
        self.assertEqual(set(rows[0]["students"][0]), {"roll_number", "name"})
        self.assertEqual(rows[0]["detail"]["summary"], "Two scans arrived together.")

        url = f"/api/v1/admin/assurance/anomalies/{self.anomaly_id}/resolve"
        self.assertEqual(self.client.post(url, json={"note": ""}, headers=faculty_headers(FACULTY_OWNER)).status_code, 422)
        done = self.client.post(url, json={"note": "Checked with the teacher"}, headers=faculty_headers(FACULTY_OWNER))
        self.assertEqual(done.status_code, 200, done.text)
        self.assertEqual(self.client.post(url, json={"note": "again"}, headers=faculty_headers(FACULTY_OWNER)).status_code, 409)
        self.assertEqual(self.client.get("/api/v1/admin/assurance/anomalies", headers=faculty_headers(FACULTY_OWNER)).json(), [])
        resolved = self.client.get("/api/v1/admin/assurance/anomalies?state=resolved", headers=faculty_headers(FACULTY_OWNER)).json()
        self.assertEqual(len(resolved), 1)
        missing = self.client.post("/api/v1/admin/assurance/anomalies/00000000-0000-4000-8000-000000000000/resolve",
                                   json={"note": "x"}, headers=faculty_headers(FACULTY_OWNER))
        self.assertEqual(missing.status_code, 404)

    def test_admin_routes_refuse_non_admins_and_anonymous(self) -> None:
        url = "/api/v1/admin/assurance/anomalies"
        self.assertEqual(self.client.get(url, headers=faculty_headers(FACULTY_OTHER)).status_code, 403)
        self.assertEqual(self.client.get(url).status_code, 401)
        self.assertEqual(self.client.get(url, headers=student_headers(self.students[0])).status_code, 401)
        resolve = f"{url}/{self.anomaly_id}/resolve"
        self.assertEqual(self.client.post(resolve, json={"note": "x"}, headers=faculty_headers(FACULTY_OTHER)).status_code, 403)
        self.assertEqual(self.client.post(resolve, json={"note": "x"}).status_code, 401)

    def start_spot_check(self, percent: int = 30) -> dict:
        response = self.client.post(f"/api/v1/faculty/attendance-sessions/{self.session}/spot-check",
                                    json={"percent": percent}, headers=faculty_headers(FACULTY_OWNER))
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_spot_check_authorisation(self) -> None:
        url = f"/api/v1/faculty/attendance-sessions/{self.session}/spot-check"
        self.assertEqual(self.client.post(url, json={"percent": 10}, headers=faculty_headers(FACULTY_OTHER)).status_code, 403)
        self.assertEqual(self.client.post(url, json={"percent": 10}).status_code, 401)
        self.assertEqual(self.client.post(url, json={"percent": 10}, headers=student_headers(self.students[0])).status_code, 401)
        for bad in (0, 31, -1):
            self.assertEqual(self.client.post(url, json={"percent": bad}, headers=faculty_headers(FACULTY_OWNER)).status_code, 422)
        self.assertEqual(self.client.post(url.replace(str(self.session), "00000000-0000-4000-8000-000000000000"),
                                          json={"percent": 10}, headers=faculty_headers(FACULTY_OWNER)).status_code, 404)

    def test_students_only_see_and_answer_their_own_targets(self) -> None:
        made = self.start_spot_check(30)
        self.assertEqual(made["selected"], 3)
        with connect() as conn:
            targets = {r["student_id"] for r in conn.execute("SELECT student_id FROM spot_check_targets").fetchall()}
        others = [s for s in self.students if s not in targets]
        target = next(iter(targets))

        pending = self.client.get("/api/v1/web/spot-checks/pending", headers=student_headers(target))
        self.assertEqual(pending.status_code, 200, pending.text)
        self.assertEqual([p["spot_check_id"] for p in pending.json()], [made["spot_check_id"]])
        self.assertEqual(self.client.get("/api/v1/web/spot-checks/pending", headers=student_headers(others[0])).json(), [])
        self.assertEqual(self.client.get("/api/v1/web/spot-checks/pending").status_code, 401)
        with connect() as conn:
            self.assertEqual(conn.execute("SELECT count(*) AS n FROM spot_check_targets WHERE notified_at IS NOT NULL").fetchone()["n"], 1)

        body = {"qr_payload": {"session_id": str(self.session)}, "captured_at": datetime.now(UTC).isoformat()}
        respond = f"/api/v1/web/spot-checks/{made['spot_check_id']}/respond"
        self.assertEqual(self.client.post(respond, json=body, headers=student_headers(others[0])).status_code, 404)
        self.assertEqual(self.client.post(respond, json=body).status_code, 401)
        with mock.patch.object(svc, "_verify_fresh_proof", return_value=(True, [])):
            ok = self.client.post(respond, json=body, headers=student_headers(target))
        self.assertEqual(ok.status_code, 200, ok.text)
        self.assertEqual(ok.json()["result"], "ACCEPTED")
        self.assertEqual(self.client.get("/api/v1/web/spot-checks/pending", headers=student_headers(target)).json(), [])

    def test_response_after_expiry_is_refused(self) -> None:
        made = self.start_spot_check(30)
        with connect() as conn:
            target = conn.execute("SELECT student_id FROM spot_check_targets").fetchone()["student_id"]
            conn.execute("UPDATE spot_checks SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes'")
            conn.commit()
        body = {"qr_payload": {"session_id": str(self.session)}, "captured_at": datetime.now(UTC).isoformat()}
        response = self.client.post(f"/api/v1/web/spot-checks/{made['spot_check_id']}/respond", json=body, headers=student_headers(target))
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"]["code"], "SPOT_CHECK_EXPIRED")
        self.assertEqual(self.client.get("/api/v1/web/spot-checks/pending", headers=student_headers(target)).json(), [])


if __name__ == "__main__":
    unittest.main()
