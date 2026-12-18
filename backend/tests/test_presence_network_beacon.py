from __future__ import annotations

import importlib.util
import json
import threading
import unittest
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

from backend.app import presence_network as pn

SERVER = Path(__file__).resolve().parents[2] / "beacon" / "beacon_server.py"
spec = importlib.util.spec_from_file_location("beacon_server", SERVER)
beacon = importlib.util.module_from_spec(spec)
spec.loader.exec_module(beacon)

KEY = bytes(range(1, 33))


class BeaconServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        state = beacon.State("LH-204", KEY, [])
        cls.server = beacon.build_server(state, "127.0.0.1", 0, None, None)
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_token_matches_backend_algorithm(self):
        for moment in (1_786_000_003.2, 1_786_000_009.99, 1_786_000_010.0):
            token, valid_until = beacon.make_token(KEY, "lh-204", moment)
            at = datetime.fromtimestamp(moment, UTC)
            self.assertEqual(token, pn.beacon_token(KEY, "LH-204", at))
            self.assertEqual(valid_until, int(pn.token_valid_until(at).timestamp()))

    def test_get_token_over_http_verifies_on_the_backend(self):
        with urllib.request.urlopen(f"{self.base}/token", timeout=5) as response:  # nosec B310
            body = json.load(response)
            headers = response.headers
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertIn("valid_until", body)
        self.assertTrue(pn.check_beacon_token(KEY, "LH-204", body["token"], datetime.now(UTC)))
        self.assertFalse(pn.check_beacon_token(KEY, "LH-205", body["token"], datetime.now(UTC)))

    def test_preflight_opts_in_to_private_network_access(self):
        request = urllib.request.Request(f"{self.base}/token", method="OPTIONS", headers={
            "Origin": "https://attendance.example.edu", "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Private-Network": "true"})
        with urllib.request.urlopen(request, timeout=5) as response:  # nosec B310
            self.assertEqual(response.status, 204)
            self.assertEqual(response.headers["Access-Control-Allow-Private-Network"], "true")
            self.assertEqual(response.headers["Access-Control-Allow-Origin"], "*")

    def test_origin_allow_list_is_enforced(self):
        state = beacon.State("LH-204", KEY, ["https://attendance.example.edu"])
        server = beacon.build_server(state, "127.0.0.1", 0, None, None)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            base = f"http://127.0.0.1:{server.server_address[1]}"
            for origin, expected in (("https://attendance.example.edu", "https://attendance.example.edu"), ("https://evil.example", None)):
                request = urllib.request.Request(f"{base}/token", headers={"Origin": origin})
                with urllib.request.urlopen(request, timeout=5) as response:  # nosec B310
                    self.assertEqual(response.headers["Access-Control-Allow-Origin"], expected)
        finally:
            server.shutdown()
            server.server_close()

    def test_key_decoding(self):
        encoded = pn.b64url(KEY)
        self.assertEqual(beacon.decode_key(encoded), KEY)


if __name__ == "__main__":
    unittest.main()
