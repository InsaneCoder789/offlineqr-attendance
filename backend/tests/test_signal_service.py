from __future__ import annotations

import json
import unittest
from datetime import UTC, datetime, timedelta

import psycopg
from psycopg.rows import dict_row

from backend.app import presence_network as pn
from backend.app import signal_service as sig
from backend.app.assurance_service import KINDS, assess, record_evidence
from backend.app.attendance_service import close_attendance_session, start_attendance_session
from backend.app.config import get_settings
from backend.tests.support import setUpModule, tearDownModule  # noqa: F401
from backend.tests.test_assurance_service import DEV_STUDENT_ID, clear_state, find_faculty_and_offering

APS = ["aa:00:00:00:00:01", "aa:00:00:00:00:02", "aa:00:00:00:00:03", "aa:00:00:00:00:04"]
KEY = b"k" * 32


def survey() -> dict:
    # Room AP (index 0) is loud everywhere; neighbours are weak and shift slowly with position.
    def spot(x, z, d):
        base = {APS[0]: -48, APS[1]: -72 + d, APS[2]: -75 - d, APS[3]: -78 + d}
        return {"x": x, "z": z, "samples": [{m: v + j for m, v in base.items()} for j in (-1, 0, 1)]}
    return {"A1": spot(1, 1, 0), "A2": spot(3, 1, 1), "B1": spot(1, 4, -1), "B2": spot(3, 4, 2)}


class SeatTagTest(unittest.TestCase):
    def test_nfc_tag_is_bound_to_seat_and_room(self) -> None:
        now = datetime.now(UTC)
        token = sig.seat_token(KEY, "LH-101", "A1", "nfc")
        self.assertEqual(sig.check_seat_token(KEY, "LH-101", "A1", token, now), "nfc")
        self.assertIsNone(sig.check_seat_token(KEY, "LH-101", "A2", token, now))
        self.assertIsNone(sig.check_seat_token(KEY, "LH-102", "A1", token, now))
        self.assertIsNone(sig.check_seat_token(b"x" * 32, "LH-101", "A1", token, now))

    def test_qr_tag_expires_and_cannot_be_reused_as_nfc(self) -> None:
        now = datetime.now(UTC)
        token = sig.seat_token(KEY, "LH-101", "A1", "qr", now)
        self.assertEqual(sig.check_seat_token(KEY, "LH-101", "A1", token, now), "qr")
        self.assertEqual(sig.check_seat_token(KEY, "LH-101", "A1", token, now + timedelta(seconds=40)), "qr")
        self.assertIsNone(sig.check_seat_token(KEY, "LH-101", "A1", token, now + timedelta(minutes=5)))
        self.assertIsNone(sig.check_seat_token(KEY, "LH-101", "A1", "n." + token[2:], now))

    def test_garbage_tokens_are_refused_without_raising(self) -> None:
        now = datetime.now(UTC)
        for bad in ("", "x", "n.", "n." + "A" * 200, "z.abcd", None, 5):
            self.assertIsNone(sig.check_seat_token(KEY, "LH-101", "A1", bad, now))


class PenaltyKindTest(unittest.TestCase):
    def test_new_kinds_are_registered(self) -> None:
        for kind in ("WIFI_SIGNAL", "SEAT_TAG", "SIGNAL_MISMATCH", "SEAT_MISMATCH", "STACKED"):
            self.assertIn(kind, KINDS)


class SignalDatabaseTest(unittest.TestCase):
    def setUp(self) -> None:
        clear_state()
        self.faculty_id, self.offering_id = find_faculty_and_offering()
        self.session = start_attendance_session(self.faculty_id, self.offering_id)
        self.sid = self.session["id"]
        self.conn = psycopg.connect(get_settings().database_url, row_factory=dict_row, autocommit=True)
        self.room = pn.session_room(self.conn, self.sid) or "ROOM-X"
        self.conn.execute("DELETE FROM wifi_signal_readings")
        self.conn.execute("DELETE FROM room_fingerprints")
        sig._fp_cache.clear()  # noqa: SLF001
        self.fp = sig.build_from_survey(self.room, APS, APS[0], survey())
        sig.save_fingerprint(self.conn, self.room, self.fp, profile="strict")
        self.at = datetime.now(UTC)
        record_evidence(self.conn, session_id=self.sid, student_id=DEV_STUDENT_ID, kind="QR_EPOCH", verified=True, points=0, signal={})
        record_evidence(self.conn, session_id=self.sid, student_id=DEV_STUDENT_ID, kind="DEVICE_KEY", verified=True, points=50, signal={})

    def tearDown(self) -> None:
        self.conn.execute("DELETE FROM wifi_signal_readings")
        self.conn.execute("DELETE FROM room_fingerprints")
        self.conn.close()
        clear_state()

    def _report(self, readings: dict, at: datetime | None = None) -> dict:
        return sig.ingest_readings(self.conn, [{"identity": "student@example.test", "at": (at or self.at).isoformat(), "readings": readings}])

    def test_ingest_is_idempotent_and_rejects_bad_events(self) -> None:
        good = {APS[0]: -50, APS[1]: -72, APS[2]: -75, APS[3]: -78}
        first = self._report(good)
        again = self._report(good)
        self.assertEqual((first["accepted"], again["accepted"], again["duplicates"]), (1, 0, 1))
        bad = sig.ingest_readings(self.conn, [
            {"identity": "x@example.test", "at": self.at.isoformat(), "readings": {"nope": -50}},
            {"identity": "x@example.test", "at": self.at.isoformat(), "readings": {APS[0]: 5}},
            {"identity": "x@example.test", "at": (self.at + timedelta(days=2)).isoformat(), "readings": {APS[0]: -50}},
            "not an object",
        ])
        self.assertEqual(bad["accepted"], 0)
        self.assertEqual(len(bad["rejected"]), 4)

    def test_close_scoring_rewards_a_fitting_phone_and_penalises_a_misfit(self) -> None:
        self.conn.execute("UPDATE wifi_signal_readings SET student_id = %s", [DEV_STUDENT_ID])
        fits = {APS[0]: -48, APS[1]: -72, APS[2]: -75, APS[3]: -78}
        self._report(fits)
        self.conn.execute("UPDATE wifi_signal_readings SET student_id = %s", [DEV_STUDENT_ID])
        result = sig.score_session(self.conn, self.sid)
        self.assertEqual(result["scored"], 1, result)
        kinds = {r["kind"] for r in self.conn.execute("SELECT kind FROM presence_evidence WHERE session_id = %s", [self.sid]).fetchall()}
        self.assertIn("WIFI_SIGNAL", kinds)
        good_score = assess(self.conn, self.sid, DEV_STUDENT_ID)["score"]
        self.assertEqual(good_score, 70)

        # The same student, but the neighbours now read like the room next door: the phone is elsewhere.
        self.conn.execute("DELETE FROM wifi_signal_readings")
        self._report({APS[0]: -75, APS[1]: -45, APS[2]: -50, APS[3]: -52})
        self.conn.execute("UPDATE wifi_signal_readings SET student_id = %s", [DEV_STUDENT_ID])
        sig.score_session(self.conn, self.sid)
        after = assess(self.conn, self.sid, DEV_STUDENT_ID)
        self.assertIn("SIGNAL_MISMATCH", {e["kind"] for e in after["evidence"]})
        self.assertNotIn("WIFI_SIGNAL", {e["kind"] for e in after["evidence"]})
        self.assertLess(after["score"], good_score)
        self.assertIn("The Wi-Fi signals do not fit this room", after["reasons"])

    def test_scoring_twice_does_not_double_count(self) -> None:
        self._report({APS[0]: -48, APS[1]: -72, APS[2]: -75, APS[3]: -78})
        self.conn.execute("UPDATE wifi_signal_readings SET student_id = %s", [DEV_STUDENT_ID])
        sig.score_session(self.conn, self.sid)
        once = assess(self.conn, self.sid, DEV_STUDENT_ID)["score"]
        sig.score_session(self.conn, self.sid)
        self.assertEqual(assess(self.conn, self.sid, DEV_STUDENT_ID)["score"], once)
        count = self.conn.execute(
            "SELECT count(*) AS n FROM presence_evidence WHERE session_id = %s AND kind = 'WIFI_SIGNAL'", [self.sid]).fetchone()["n"]
        self.assertEqual(count, 1)

    def test_room_without_fingerprint_is_skipped_and_closing_still_works(self) -> None:
        self.conn.execute("DELETE FROM room_fingerprints")
        sig._fp_cache.clear()  # noqa: SLF001
        self.assertEqual(sig.score_session(self.conn, self.sid)["skipped"], "no_fingerprint")
        closed = close_attendance_session(self.faculty_id, self.sid)
        self.assertEqual(closed["state"], "SYNCING")

    def test_seat_tag_evidence_uses_the_room_key(self) -> None:
        key_id = pn.new_key_id()
        key = pn.derive_room_key(self.room, key_id)
        self.conn.execute("DELETE FROM room_beacons WHERE lower(btrim(room)) = %s", [pn.room_key(self.room)])
        self.conn.execute("INSERT INTO room_beacons (room, key_id, key_hash) VALUES (%s, %s, %s)",
                          [self.room, key_id, pn.key_fingerprint(key)])
        token = sig.seat_token(key, self.room, "A1", "nfc")
        ok = sig.seat_tag_evidence(self.conn, session_id=self.sid, room=self.room, seat_id="A1", token=token, at=self.at)
        self.assertTrue(ok["verified"])
        self.assertEqual(ok["points"], 10)
        wrong = sig.seat_tag_evidence(self.conn, session_id=self.sid, room=self.room, seat_id="A2", token=token, at=self.at)
        self.assertFalse(wrong["verified"])
        self.assertIsNone(sig.seat_tag_evidence(self.conn, session_id=self.sid, room=self.room, seat_id=None, token=None, at=self.at))


if __name__ == "__main__":
    unittest.main()
