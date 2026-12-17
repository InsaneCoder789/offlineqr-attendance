from __future__ import annotations

import os
import unittest
from unittest import mock

from backend.app.config import get_settings, validate_production_settings

BASE = {
    "INSTITUTION_SIGNING_SEED_B64URL": "c2lnbmluZy1zZWVkLWZvci10ZXN0cy1vbmx5LTMyYg",
    "INSTITUTION_SIGNING_KEY_ID": "institution-root-2026-01",
    "REDIS_URL": "redis://127.0.0.1:6379/0",
    "CORS_ALLOWED_ORIGINS": "https://faculty.example.edu",
    "INSTITUTION_TIMEZONE": "Asia/Kolkata",
    "WEBAUTHN_RP_ID": "attendance.example.edu",
    "WEBAUTHN_ORIGINS": "https://attendance.example.edu",
}


class EnvironmentTierTest(unittest.TestCase):
    def _validate(self, **env: str) -> None:
        with mock.patch.dict(os.environ, {**BASE, **env}, clear=True):
            validate_production_settings()

    def test_staging_has_no_dev_identity_but_allows_password_sign_in(self) -> None:
        with mock.patch.dict(os.environ, {**BASE, "APP_ENV": "staging", "PASSWORD_AUTH_ENABLED": "true"}, clear=True):
            settings = get_settings()
            self.assertFalse(settings.development_enabled)
            self.assertTrue(settings.faculty_cookie_secure)
            self.assertTrue(settings.redis_required)
            self.assertTrue(settings.password_auth_enabled)
            validate_production_settings()

    def test_staging_still_rejects_demo_signing_key_and_missing_origins(self) -> None:
        with self.assertRaises(RuntimeError):
            self._validate(APP_ENV="staging", INSTITUTION_SIGNING_SEED_B64URL="ERERERERERERERERERERERERERERERERERERERERERE")
        with self.assertRaises(RuntimeError):
            self._validate(APP_ENV="staging", CORS_ALLOWED_ORIGINS="")

    def test_staging_refuses_missing_or_insecure_webauthn_settings(self) -> None:
        for env in ({"WEBAUTHN_RP_ID": ""}, {"WEBAUTHN_ORIGINS": ""}, {"WEBAUTHN_ORIGINS": "http://attendance.example.edu"}):
            with self.assertRaises(RuntimeError, msg=env):
                self._validate(APP_ENV="staging", **env)
        with mock.patch.dict(os.environ, {k: v for k, v in BASE.items() if not k.startswith("WEBAUTHN")} | {"APP_ENV": "staging"}, clear=True):
            with self.assertRaises(RuntimeError):
                validate_production_settings()

    def test_production_still_requires_oidc_attestation_and_no_passwords(self) -> None:
        with self.assertRaises(RuntimeError):
            self._validate(APP_ENV="production", PASSWORD_AUTH_ENABLED="true")
        with self.assertRaises(RuntimeError):
            self._validate(APP_ENV="production")


if __name__ == "__main__":
    unittest.main()
