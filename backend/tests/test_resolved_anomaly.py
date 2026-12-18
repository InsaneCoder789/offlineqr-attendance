from __future__ import annotations

import unittest

import psycopg

from backend.app.anomaly_service import resolve_anomaly
from backend.app.assurance_service import assess, record_evidence
from backend.tests.test_assurance_service import DEV_STUDENT_ID, AssuranceServiceTest


class ResolvedAnomalyTest(AssuranceServiceTest):
    """A false alarm that a human resolves must stop lowering the student's score."""

    def test_resolving_an_anomaly_restores_the_score(self) -> None:
        self.ev("QR_EPOCH", 0)
        self.ev("DEVICE_KEY", 50)
        self.ev("WIFI_ASSOCIATION", 30)
        row = self.conn.execute(
            "INSERT INTO anomalies (kind, severity, session_id, detail, dedupe_key) "
            "VALUES ('CO_SCAN', 2, %s, '{}'::jsonb, 'test-resolved') RETURNING id", [self.sid]).fetchone()
        record_evidence(self.conn, session_id=self.sid, student_id=DEV_STUDENT_ID, kind="ANOMALY", verified=True,
                        points=-15, signal={"anomaly_id": str(row["id"]), "detail": "Scans always land with another student's."})
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["score"], 65)
        resolve_anomaly(self.conn, row["id"], self.faculty_id, "Sit together by choice.")
        result = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertEqual(result["score"], 80)
        self.assertFalse(any("always land" in r for r in result["reasons"]))


if __name__ == "__main__":
    unittest.main()
