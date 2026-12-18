from __future__ import annotations

import hashlib
import importlib.util
import struct
import unittest
from datetime import UTC, datetime
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "radius_ingest.py"
spec = importlib.util.spec_from_file_location("radius_ingest", SCRIPT)
radius = importlib.util.module_from_spec(spec)
spec.loader.exec_module(radius)

SECRET = b"s3cret-shared-value"
EVENT_TIME = 1_786_000_000

# A hand-built Accounting-Request (Interim-Update) so the parser is not only tested against our own builder.
def _fixture() -> bytes:
    def attr(kind: int, value: bytes) -> bytes:
        return bytes([kind, len(value) + 2]) + value

    attrs = (
        attr(1, b"dev24155001@example.edu")
        + attr(30, b"AA-BB-CC-00-00-01:Student-WiFi")
        + attr(31, b"11-22-33-44-55-66")
        + attr(40, struct.pack("!I", 3))
        + attr(55, struct.pack("!I", EVENT_TIME))
    )
    header = struct.pack("!BBH", 4, 77, 20 + len(attrs))
    authenticator = hashlib.md5(header + b"\x00" * 16 + attrs + SECRET, usedforsecurity=False).digest()
    return header + authenticator + attrs


class RadiusParserTest(unittest.TestCase):
    def test_fixture_parses_and_authenticates(self):
        packet = radius.parse_packet(_fixture())
        self.assertEqual((packet["code"], packet["identifier"]), (4, 77))
        self.assertTrue(radius.request_authenticator_ok(packet, SECRET))
        self.assertFalse(radius.request_authenticator_ok(packet, b"another-secret-value"))
        event = radius.event_from_packet(packet)
        self.assertEqual(event["identity"], "dev24155001@example.edu")
        self.assertEqual(event["ap_mac"], "AA-BB-CC-00-00-01")
        self.assertEqual(event["ssid"], "Student-WiFi")
        self.assertEqual(event["client_mac"], "11-22-33-44-55-66")
        self.assertEqual(event["event"], "INTERIM")
        self.assertEqual(event["at"], datetime.fromtimestamp(EVENT_TIME, UTC))

    def test_reply_is_a_valid_accounting_response(self):
        stored = []
        reply = radius.handle_datagram(_fixture(), SECRET, stored.append)
        self.assertEqual(len(stored), 1)
        code, identifier, length = struct.unpack("!BBH", reply[:4])
        self.assertEqual((code, identifier, length), (5, 77, 20))
        request_auth = _fixture()[4:20]
        expected = hashlib.md5(reply[:4] + request_auth + SECRET, usedforsecurity=False).digest()
        self.assertEqual(reply[4:20], expected)

    def test_bad_authenticator_is_dropped_without_storing(self):
        tampered = bytearray(_fixture())
        tampered[-1] ^= 0x01
        stored = []
        self.assertIsNone(radius.handle_datagram(bytes(tampered), SECRET, stored.append))
        self.assertIsNone(radius.handle_datagram(_fixture(), b"wrong-secret-value", stored.append))
        self.assertEqual(stored, [])

    def test_malformed_and_other_codes_are_dropped(self):
        self.assertIsNone(radius.handle_datagram(b"\x04\x01", SECRET, lambda e: None))
        broken = bytearray(_fixture())
        broken[21] = 250  # attribute length beyond the packet
        self.assertIsNone(radius.handle_datagram(bytes(broken), SECRET, lambda e: None))
        access_request = bytearray(_fixture())
        access_request[0] = 1
        self.assertIsNone(radius.handle_datagram(bytes(access_request), SECRET, lambda e: None))

    def test_builder_round_trip_and_status_names(self):
        for status, name in ((1, "START"), (2, "STOP"), (3, "INTERIM")):
            data = radius.build_request(5, [(1, b"u@example.edu"), (30, b"aabbcc000001"), (40, struct.pack("!I", status))], SECRET)
            event = radius.event_from_packet(radius.parse_packet(data))
            self.assertEqual(event["event"], name)
            self.assertEqual(event["ap_mac"], "aabbcc000001")
        accounting_on = radius.build_request(6, [(1, b"u@example.edu"), (30, b"aabbcc000001"), (40, struct.pack("!I", 7))], SECRET)
        self.assertIsNone(radius.event_from_packet(radius.parse_packet(accounting_on)))

    def test_database_failure_means_no_reply(self):
        def boom(_event):
            raise RuntimeError("database down")

        with self.assertRaises(RuntimeError):
            radius.handle_datagram(_fixture(), SECRET, boom)


if __name__ == "__main__":
    unittest.main()
