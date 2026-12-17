from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

import psycopg

from backend.app import migrate
from backend.app.config import get_settings

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"
SEED = Path(__file__).resolve().parents[1] / "seeds" / "goal02_dev_seed.sql"
SCRATCH = "offlineqr_test_assurance_mig"


class EvidenceMigrationTest(unittest.TestCase):
    def setUp(self) -> None:
        base = get_settings().database_url
        self.admin_url = base.rsplit("/", 1)[0] + "/postgres"
        self.url = base.rsplit("/", 1)[0] + "/" + SCRATCH
        with psycopg.connect(self.admin_url, autocommit=True) as conn:
            conn.execute(f"DROP DATABASE IF EXISTS {SCRATCH}")
            conn.execute(f"CREATE DATABASE {SCRATCH}")
        self.tmp = Path(tempfile.mkdtemp())
        for path in MIGRATIONS.glob("00*.up.sql"):
            shutil.copy(path, self.tmp)
        self.original = migrate.MIGRATIONS
        migrate.MIGRATIONS = self.tmp

    def tearDown(self) -> None:
        migrate.MIGRATIONS = self.original
        shutil.rmtree(self.tmp, ignore_errors=True)
        with psycopg.connect(self.admin_url, autocommit=True) as conn:
            conn.execute(f"DROP DATABASE IF EXISTS {SCRATCH}")

    def test_applies_over_existing_attendance_rows_and_is_idempotent(self) -> None:
        self.assertEqual(migrate.run(self.url), 0)
        with psycopg.connect(self.url) as conn:
            conn.execute(SEED.read_text())
            self.assertGreater(conn.execute("SELECT COUNT(*) FROM attendance_records").fetchone()[0], 0)
        # Add the evidence migration alongside the already-applied ones.
        shutil.copy(MIGRATIONS / "010_web_presence_evidence.up.sql", self.tmp)
        self.assertEqual(migrate.run(self.url), 0)
        sql = (MIGRATIONS / "010_web_presence_evidence.up.sql").read_text()
        with psycopg.connect(self.url) as conn:
            rows = conn.execute("SELECT DISTINCT assurance_level, needs_review, review_state FROM attendance_records").fetchall()
            self.assertEqual(rows, [(None, False, None)])
            conn.execute(sql)  # running the file again must be a no-op
            conn.execute(sql)
            defaults = conn.execute("SELECT min_ok, min_high, require_kinds FROM assurance_policies WHERE course_offering_id IS NULL").fetchall()
            self.assertEqual(defaults, [(50, 70, [])])
            with self.assertRaises(psycopg.errors.UniqueViolation):
                conn.execute("INSERT INTO assurance_policies (course_offering_id) VALUES (NULL)")
        self.assertEqual(migrate.run(self.url), 0)  # nothing pending, checksums intact

    def test_down_migration_removes_everything(self) -> None:
        migrate.run(self.url)
        shutil.copy(MIGRATIONS / "010_web_presence_evidence.up.sql", self.tmp)
        migrate.run(self.url)
        with psycopg.connect(self.url) as conn:
            conn.execute((MIGRATIONS / "010_web_presence_evidence.down.sql").read_text())
            tables = conn.execute("SELECT to_regclass('presence_evidence'), to_regclass('assurance_policies')").fetchone()
            cols = conn.execute("SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'attendance_records' AND column_name = 'assurance_level'").fetchone()[0]
        self.assertEqual((tables, cols), ((None, None), 0))


if __name__ == "__main__":
    unittest.main()
