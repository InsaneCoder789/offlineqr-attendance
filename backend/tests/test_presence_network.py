from __future__ import annotations

import os
import unittest
from datetime import UTC, datetime, timedelta
from unittest import mock
from uuid import UUID

import psycopg
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from backend.app import presence_network as pn
from backend.app.config import get_settings
from backend.app.main import app
from backend.app.redis_service import clear_development_state
from backend.tests.support import setUpModule, tearDownModule  # noqa: F401

STUDENT = UUID("50000000-0000-4000-8000-000000000001")
SESSION = UUID("80000000-0000-4000-8000-000000000001")  # 2026-08-10 10:00 IST, room C-304
AP_A, AP_B, AP_OTHER = "aa:bb:cc:00:00:01", "aa:bb:cc:00:00:02", "aa:bb:cc:00:00:09"
TOKEN = "t" * 32
UTC_NOW = lambda: datetime.now(UTC)  # noqa: E731


def connect():
    return psycopg.connect(get_settings().database_url, row_factory=dict_row)


class CidrTest(unittest.TestCase):
    def check(self, ip, campus="10.0.0.0/8, 2001:db8:1::/48", vpn="10.99.0.0/16"):
        with mock.patch.dict(os.environ, {"CAMPUS_EGRESS_CIDRS": campus, "VPN_EGRESS_CIDRS": vpn}):
            return pn.egress_evidence(ip)

    def test_ipv4_inside_campus_is_verified_with_coarse_signal_only(self):
        result = self.check("10.4.5.6")
        self.assertTrue(result["verified"])
        self.assertEqual(result["points"], 10)
        self.assertEqual(result["signal"]["prefix"], "10.4.5.0/24")
        self.assertNotIn("10.4.5.6", str(result["signal"]))

    def test_outside_and_vpn_are_not_verified(self):
        self.assertEqual(self.check("203.0.113.9")["signal"]["reason"], "outside_campus")
        self.assertEqual(self.check("10.99.1.1")["signal"]["reason"], "vpn_range")
        self.assertFalse(self.check("10.99.1.1")["verified"])

    def test_ipv6_and_mapped_ipv4(self):
        self.assertTrue(self.check("2001:db8:1::77")["verified"])
        self.assertEqual(self.check("2001:db8:1::77")["signal"]["prefix"], "2001:db8:1::/48")
        self.assertFalse(self.check("2001:db8:2::77")["verified"])
        self.assertTrue(self.check("::ffff:10.1.2.3")["verified"])
        self.assertFalse(self.check("::ffff:10.99.2.3")["verified"])
        self.assertTrue(self.check("[2001:db8:1::5]")["verified"])

    def test_missing_configuration_or_address_never_raises(self):
        self.assertEqual(self.check("10.1.1.1", campus="")["signal"]["reason"], "not_configured")
        self.assertEqual(self.check(None)["signal"]["reason"], "no_client_address")
        self.assertEqual(self.check("not-an-ip")["signal"]["reason"], "no_client_address")
        self.assertTrue(self.check("10.1.1.1", campus="garbage, 10.0.0.0/8")["verified"])


class AssociationWindowTest(unittest.TestCase):
    T0 = datetime(2026, 8, 10, 4, 30, tzinfo=UTC)

    def covers(self, at_minutes, ended=None, last_seen=0, grace=600):
        return pn.association_covers(self.T0 + timedelta(minutes=at_minutes), self.T0,
                                     None if ended is None else self.T0 + timedelta(minutes=ended),
                                     self.T0 + timedelta(minutes=last_seen), timedelta(seconds=grace))

    def test_open_association_uses_grace_after_last_interim(self):
        self.assertEqual(self.covers(5, last_seen=5), "open")
        self.assertEqual(self.covers(14, last_seen=5), "grace")
        self.assertIsNone(self.covers(16, last_seen=5))

    def test_stopped_association_ends_at_stop(self):
        self.assertEqual(self.covers(20, ended=30, last_seen=30), "stopped")
        self.assertIsNone(self.covers(32, ended=30, last_seen=30))

    def test_before_start_is_not_covered(self):
        self.assertIsNone(self.covers(-1, last_seen=0))


class NetworkDbTest(unittest.TestCase):
    def setUp(self):
        clear_development_state()
        with connect() as conn:
            conn.execute("DELETE FROM wifi_associations")
            conn.execute("DELETE FROM access_points")
            conn.execute("DELETE FROM room_beacons")
            conn.execute("UPDATE timetable_entries SET day_of_week = EXTRACT(ISODOW FROM TIMESTAMP '2026-08-10')::int "
                         "WHERE course_offering_id = '60000000-0000-4000-8000-000000000001'")
            conn.execute("INSERT INTO access_points (ap_mac, room, label) VALUES (%s, 'C-304', 'Back left'), (%s, 'c-304', 'Front'), (%s, 'C-999', 'Elsewhere')",
                         [AP_A, AP_B, AP_OTHER])
        self.scan = datetime(2026, 8, 10, 4, 35, tzinfo=UTC)  # 10:05 IST

    def ingest(self, events, now=None):
        with connect() as conn:
            return pn.ingest_wifi_events(conn, events, source="http", now=now or self.scan + timedelta(hours=1))

    def evidence(self, token=None, at=None):
        with connect() as conn:
            return {e["kind"]: e for e in pn.network_evidence(
                conn, session_id=SESSION, student_id=STUDENT, client_ip="10.1.2.3", beacon_token=token, at=at or self.scan)}

    def ev(self, kind, minutes, ap=AP_A, identity="dev24155001@example.edu"):
        return {"identity": identity, "ap_mac": ap, "event": kind, "at": (self.scan + timedelta(minutes=minutes)).isoformat()}

    def test_session_room_and_all_three_kinds_returned(self):
        evidence = self.evidence()
        self.assertEqual(set(evidence), {"NETWORK_EGRESS", "WIFI_ASSOCIATION", "ROOM_BEACON"})
        self.assertFalse(evidence["WIFI_ASSOCIATION"]["verified"])
        self.assertEqual(evidence["ROOM_BEACON"]["signal"]["reason"], "no_token")

    def test_association_in_room_verifies_and_reports_ap_label_only(self):
        self.ingest([self.ev("START", -10), self.ev("INTERIM", -2)])
        result = self.evidence()["WIFI_ASSOCIATION"]
        self.assertTrue(result["verified"])
        self.assertEqual(result["points"], 30)
        self.assertEqual(result["signal"]["ap_label"], "Back left")
        self.assertNotIn(AP_A, str(result["signal"]))

    def test_other_room_roaming_and_grace(self):
        self.ingest([self.ev("START", -10, AP_OTHER)])
        self.assertFalse(self.evidence()["WIFI_ASSOCIATION"]["verified"])
        # roams from the other room's AP into this room (different AP of the same room, room matched case-insensitively)
        self.ingest([self.ev("STOP", -4, AP_OTHER), self.ev("START", -3, AP_B)])
        result = self.evidence()["WIFI_ASSOCIATION"]
        self.assertTrue(result["verified"])
        self.assertEqual(result["signal"]["ap_label"], "Front")
        # silence beyond the grace stops counting
        self.assertTrue(self.evidence(at=self.scan + timedelta(minutes=6))["WIFI_ASSOCIATION"]["verified"])
        self.assertFalse(self.evidence(at=self.scan + timedelta(minutes=20))["WIFI_ASSOCIATION"]["verified"])

    def test_stopped_association_does_not_cover_later_scan(self):
        self.ingest([self.ev("START", -30), self.ev("STOP", -10)])
        self.assertFalse(self.evidence()["WIFI_ASSOCIATION"]["verified"])
        self.assertTrue(self.evidence(at=self.scan - timedelta(minutes=15))["WIFI_ASSOCIATION"]["verified"])

    def test_roll_number_identity_and_unknown_identity(self):
        self.ingest([self.ev("START", -5, identity="DEV24155001")])
        self.assertTrue(self.evidence()["WIFI_ASSOCIATION"]["verified"])
        self.ingest([self.ev("START", -5, identity="stranger@example.edu")])
        with connect() as conn:
            row = conn.execute("SELECT student_id FROM wifi_associations WHERE identity = 'stranger@example.edu'").fetchone()
        self.assertIsNone(row["student_id"])

    def test_ingest_is_idempotent_and_validates(self):
        batch = [self.ev("START", -10), self.ev("INTERIM", -5), self.ev("STOP", -1)]
        first = self.ingest(batch)
        again = self.ingest(batch)
        self.assertEqual(first["accepted"], 3)
        self.assertEqual((again["accepted"], again["duplicates"]), (0, 3))
        with connect() as conn:
            self.assertEqual(conn.execute("SELECT count(*) AS n FROM wifi_associations").fetchone()["n"], 1)
        bad = self.ingest([{"identity": "x", "ap_mac": "zz", "event": "START", "at": self.scan.isoformat()},
                           self.ev("START", 30)], now=self.scan)
        self.assertEqual([r["reason"] for r in bad["rejected"]], ["invalid_ap_mac", "timestamp_in_future"])

    def test_client_mac_is_stored_as_keyed_hash(self):
        event = {**self.ev("START", -5), "client_mac": "AA-BB-CC-11-22-33"}
        self.ingest([event])
        with connect() as conn:
            stored = conn.execute("SELECT client_mac_hash FROM wifi_associations").fetchone()["client_mac_hash"]
        self.assertEqual(stored, pn.hash_client_mac("aa:bb:cc:11:22:33"))
        self.assertNotIn("11:22:33", stored)

    def test_beacon_key_lifecycle_and_tokens(self):
        room, key_id = "C-304", pn.new_key_id()
        key = pn.derive_room_key(room, key_id)
        with connect() as conn:
            conn.execute("INSERT INTO room_beacons (room, key_id, key_hash) VALUES (%s, %s, %s)", [room, key_id, pn.key_fingerprint(key)])
            at = self.scan
            token = pn.beacon_token(key, room, at)
            self.assertTrue(pn.verify_beacon_token(conn, "c-304", token, at))
            self.assertTrue(pn.verify_beacon_token(conn, room, token, at + timedelta(seconds=12)))
            self.assertFalse(pn.verify_beacon_token(conn, room, token, at + timedelta(seconds=40)))
            self.assertFalse(pn.verify_beacon_token(conn, "C-305", token, at))
            self.assertFalse(pn.verify_beacon_token(conn, room, token[:-1] + ("A" if token[-1] != "A" else "B"), at))
        result = self.evidence(token=token)["ROOM_BEACON"]
        self.assertTrue(result["verified"])
        self.assertEqual(result["points"], 25)

    def test_changed_master_secret_fails_closed(self):
        room, key_id = "C-304", pn.new_key_id()
        key = pn.derive_room_key(room, key_id)
        with connect() as conn:
            conn.execute("INSERT INTO room_beacons (room, key_id, key_hash) VALUES (%s, %s, %s)", [room, key_id, pn.key_fingerprint(key)])
            token = pn.beacon_token(key, room, self.scan)
            with mock.patch.dict(os.environ, {"BEACON_MASTER_SECRET": "a-different-master-secret"}):
                self.assertFalse(pn.verify_beacon_token(conn, room, token, self.scan))


class BeaconTokenUnitTest(unittest.TestCase):
    def test_windows_and_skew(self):
        key = bytes(range(32))
        at = datetime(2026, 8, 10, 4, 35, 3, tzinfo=UTC)
        token = pn.beacon_token(key, "C-304", at)
        self.assertEqual(len(token), 22)
        self.assertEqual(token, pn.beacon_token(key, "c-304 ", at + timedelta(seconds=2)))
        self.assertTrue(pn.check_beacon_token(key, "C-304", token, at + timedelta(seconds=10)))
        self.assertTrue(pn.check_beacon_token(key, "C-304", token, at - timedelta(seconds=10)))
        self.assertFalse(pn.check_beacon_token(key, "C-304", token, at + timedelta(seconds=25)))
        self.assertFalse(pn.check_beacon_token(bytes(32), "C-304", token, at))
        self.assertFalse(pn.check_beacon_token(key, "C-304", "", at))
        self.assertFalse(pn.check_beacon_token(key, "C-304", "x" * 500, at))


class RoutesTest(unittest.TestCase):
    def setUp(self):
        clear_development_state()
        self.client = TestClient(app)
        with connect() as conn:
            conn.execute("DELETE FROM wifi_associations")
            conn.execute("DELETE FROM access_points")
            conn.execute("DELETE FROM room_beacons")
        self.env = mock.patch.dict(os.environ, {"WIFI_INGEST_TOKEN": TOKEN})
        self.env.start()
        self.addCleanup(self.env.stop)

    def body(self, n=1):
        at = UTC_NOW().isoformat()
        return {"events": [{"identity": "dev24155001@example.edu", "ap_mac": AP_A, "event": "START", "at": at} for _ in range(n)]}

    def admin(self):
        response = self.client.post("/api/v1/faculty/auth/login",
                                    json={"email": "ananya.sen@example.edu", "password": "ChangeMe-Dev-Only!2026"})
        self.assertEqual(response.status_code, 200, response.text)
        self.client.headers["x-csrf-token"] = self.client.cookies.get("offlineqr_faculty_csrf")

    def test_ingest_requires_the_token(self):
        url = "/api/v1/presence/wifi-events"
        self.assertEqual(self.client.post(url, json=self.body()).status_code, 401)
        self.assertEqual(self.client.post(url, json=self.body(), headers={"X-Ingest-Token": "wrong"}).status_code, 401)
        ok = self.client.post(url, json=self.body(), headers={"X-Ingest-Token": TOKEN})
        self.assertEqual(ok.status_code, 200, ok.text)
        self.assertEqual(ok.json()["accepted"], 1)
        repeat = self.client.post(url, json=self.body(), headers={"X-Ingest-Token": TOKEN})
        self.assertEqual(repeat.json()["accepted"] + repeat.json()["duplicates"], 1)

    def test_ingest_disabled_without_configuration(self):
        with mock.patch.dict(os.environ, {"WIFI_INGEST_TOKEN": ""}):
            response = self.client.post("/api/v1/presence/wifi-events", json=self.body(), headers={"X-Ingest-Token": ""})
        self.assertEqual(response.status_code, 503)

    def test_ingest_caps_batch_and_body_size(self):
        headers = {"X-Ingest-Token": TOKEN}
        url = "/api/v1/presence/wifi-events"
        self.assertEqual(self.client.post(url, json=self.body(pn.MAX_WIFI_BATCH + 1), headers=headers).status_code, 413)
        big = self.client.post(url, content=b'{"events": [], "pad": "' + b"x" * (pn.MAX_WIFI_BODY_BYTES + 10) + b'"}', headers=headers)
        self.assertEqual(big.status_code, 413)
        self.assertEqual(self.client.post(url, content=b"not json", headers=headers).status_code, 422)

    def test_ingest_rejects_far_future_timestamps(self):
        event = self.body()["events"][0]
        event["at"] = (UTC_NOW() + timedelta(minutes=30)).isoformat()
        response = self.client.post("/api/v1/presence/wifi-events", json={"events": [event]}, headers={"X-Ingest-Token": TOKEN})
        self.assertEqual(response.json()["rejected"][0]["reason"], "timestamp_in_future")

    def test_admin_routes_reject_students_and_anonymous(self):
        student = TestClient(app, headers={"x-student-id": str(STUDENT)})
        for client in (self.client, student):
            self.assertEqual(client.get("/api/v1/admin/presence/access-points").status_code, 401)
            self.assertEqual(client.post("/api/v1/admin/presence/rooms/C-304/beacon-key").status_code, 401)

    def test_admin_access_points_and_beacon_key(self):
        self.admin()
        mapped = self.client.put("/api/v1/admin/presence/access-points/AA-BB-CC-00-00-01", json={"room": "C-304", "label": "Back"})
        self.assertEqual(mapped.status_code, 200, mapped.text)
        self.assertEqual(mapped.json()["ap_mac"], AP_A)
        self.assertEqual(self.client.put("/api/v1/admin/presence/access-points/nonsense", json={"room": "C-304"}).status_code, 422)
        self.assertEqual(len(self.client.get("/api/v1/admin/presence/access-points").json()), 1)
        created = self.client.post("/api/v1/admin/presence/rooms/c-304/beacon-key")
        self.assertEqual(created.status_code, 200, created.text)
        first = created.json()
        key = pn.derive_room_key("c-304", first["beacon_key_id"])
        self.assertEqual(first["beacon_key_b64url"], pn.b64url(key))
        rotated = self.client.post("/api/v1/admin/presence/rooms/C-304/beacon-key").json()
        self.assertNotEqual(rotated["beacon_key_id"], first["beacon_key_id"])
        rooms = self.client.get("/api/v1/admin/presence/rooms").json()
        self.assertEqual(len(rooms), 1)
        self.assertEqual((rooms[0]["ap_count"], rooms[0]["beacon_key_id"]), (1, rotated["beacon_key_id"]))
        self.assertNotIn("beacon_key_b64url", rooms[0])
        self.assertEqual(self.client.delete("/api/v1/admin/presence/access-points/aa:bb:cc:00:00:01").status_code, 200)
        self.assertEqual(self.client.delete("/api/v1/admin/presence/access-points/aa:bb:cc:00:00:01").status_code, 404)

    def test_non_ict_faculty_is_forbidden(self):
        # faculty ids other than the ICT admin sign in with the dev seed password too
        response = self.client.post("/api/v1/faculty/auth/login", json={"email": "vikram.rao@example.edu", "password": "ChangeMe-Dev-Only!2026"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.client.get("/api/v1/admin/presence/access-points").status_code, 403)


if __name__ == "__main__":
    unittest.main()
