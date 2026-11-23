from __future__ import annotations

import base64
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "sign_update_manifest.py"
SEED = base64.urlsafe_b64encode(b"unit-test-update-seed-32-bytes!!").rstrip(b"=").decode()


def run(*args: str, **env: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True, env={**os.environ, **env})


class UpdateManifestTest(unittest.TestCase):
    def test_sign_verify_and_detect_tampering(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "app-arm64-v8a-release.apk").write_bytes(b"apk-bytes")
            out = Path(folder, "manifest.json")
            made = run("--version", "1.2.3", "--build", "123", "--base-url", "https://get.example.edu/a", "--apk-dir", folder, "--out", str(out),
                       UPDATE_SIGNING_SEED_B64URL=SEED)
            self.assertEqual(made.returncode, 0, made.stderr)
            public = run("--print-public-key", UPDATE_SIGNING_SEED_B64URL=SEED).stdout.strip()
            self.assertEqual(run("--verify", str(out), "--public-key", public).returncode, 0)
            document = json.loads(out.read_text())
            self.assertEqual(document["payload"]["apks"][0]["abi"], "arm64-v8a")
            document["payload"]["apks"][0]["sha256"] = "0" * 64
            out.write_text(json.dumps(document))
            self.assertEqual(run("--verify", str(out), "--public-key", public).returncode, 1)


if __name__ == "__main__":
    unittest.main()
