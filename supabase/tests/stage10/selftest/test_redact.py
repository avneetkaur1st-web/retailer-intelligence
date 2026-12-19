#!/usr/bin/env python3
"""
Self-tests for ../lib/redact.py (standard library unittest only).
Run:  python3 -I selftest/test_redact.py -v
No database, network or real credential is involved: every "secret" below is a
made-up placeholder.
"""

import importlib.util
import os
import subprocess
import sys
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_REDACT = os.path.join(_HERE, "..", "lib", "redact.py")
_spec = importlib.util.spec_from_file_location("stage10_redact", _REDACT)
rd = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rd)

FAKE_JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLXVzZXIifQ.ZmFrZXNpZ25hdHVyZQ"
FAKE_SECRET_KEY = "sb_secret_FAKEfakeFAKEfake1234"
FAKE_PUBLISHABLE_KEY = "sb_publishable_FAKEfakeFAKE5678"
FAKE_PAT = "sbp_0123456789abcdefFAKE"
FAKE_PASSWORD = "Not-A-Real-Pass-42"


class RedactTests(unittest.TestCase):
    def assertGone(self, secret, text):
        out = rd.redact(text)
        self.assertNotIn(secret, out)
        return out

    def test_jwt(self):
        out = self.assertGone(FAKE_JWT, "auth header " + FAKE_JWT + " end")
        self.assertIn("[REDACTED_JWT]", out)

    def test_supabase_secret_key(self):
        out = self.assertGone(FAKE_SECRET_KEY, "key=" + FAKE_SECRET_KEY)
        self.assertNotIn("FAKEfake", out)

    def test_supabase_publishable_key(self):
        out = self.assertGone(FAKE_PUBLISHABLE_KEY, "using " + FAKE_PUBLISHABLE_KEY)
        self.assertIn("[REDACTED_SUPABASE_KEY]", out)

    def test_personal_access_token(self):
        out = self.assertGone(FAKE_PAT, "token " + FAKE_PAT)
        self.assertIn("[REDACTED_TOKEN]", out)

    def test_postgres_uri_password(self):
        uri = "postgresql://postgres:" + FAKE_PASSWORD + "@db.example.invalid:5432/postgres"
        out = self.assertGone(FAKE_PASSWORD, "connecting to " + uri)
        self.assertIn("postgresql://postgres:[REDACTED_PASSWORD]@db.example.invalid", out)

    def test_postgres_uri_password_upper_scheme(self):
        out = self.assertGone(FAKE_PASSWORD, "POSTGRES://u:" + FAKE_PASSWORD + "@h/db")
        self.assertIn("[REDACTED_PASSWORD]", out)

    def test_key_value_password_forms(self):
        for text in (
            "password=" + FAKE_PASSWORD,
            "PASSWORD = " + FAKE_PASSWORD,
            "PGPASSWORD=" + FAKE_PASSWORD,
            "pwd: " + FAKE_PASSWORD,
            '"password": "' + FAKE_PASSWORD + '"',
            "host=x password='" + FAKE_PASSWORD + "' user=y",
        ):
            with self.subTest(text=text):
                out = self.assertGone(FAKE_PASSWORD, text)
                self.assertIn("[REDACTED]", out)

    def test_other_secret_keys(self):
        for key in ("secret", "token", "apikey", "api_key", "service_role_key", "anon_key", "authorization"):
            with self.subTest(key=key):
                self.assertGone(FAKE_PASSWORD, key + "=" + FAKE_PASSWORD)

    def test_bearer(self):
        self.assertGone("opaque-token-value", "Authorization: Bearer opaque-token-value")

    def test_multiple_secrets_one_line(self):
        text = "a " + FAKE_JWT + " b " + FAKE_SECRET_KEY + " c password=" + FAKE_PASSWORD
        out = rd.redact(text)
        for s in (FAKE_JWT, FAKE_SECRET_KEY, FAKE_PASSWORD):
            self.assertNotIn(s, out)

    def test_ordinary_text_unchanged(self):
        for text in (
            "PASS FILE T00_mechanism_probe",
            "RT10_PREAMBLE_OK txid=12345 mode=baseline",
            "9a1e5100-0000-4000-8000-000000000101",
            "system identifier 7719508020808222182",
            "db.wpqhaudrhvbulfejmvkk.supabase.co:5432",
            "ERROR:  P0004: FAIL T00.1: (got 3)",
            "passwords must not be printed",
            "sb_ alone is fine",
        ):
            with self.subTest(text=text):
                self.assertEqual(rd.redact(text), text)

    def test_idempotent(self):
        text = "x " + FAKE_JWT + " password=" + FAKE_PASSWORD + " " + FAKE_PAT
        once = rd.redact(text)
        self.assertEqual(rd.redact(once), once)

    def test_cli_filter(self):
        proc = subprocess.run(
            [sys.executable, "-I", "-B", _REDACT],
            input=("line1 " + FAKE_JWT + "\npassword=" + FAKE_PASSWORD + "\n").encode("utf-8"),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False, timeout=30,
        )
        self.assertEqual(proc.returncode, 0)
        out = proc.stdout.decode("utf-8")
        self.assertNotIn(FAKE_JWT, out)
        self.assertNotIn(FAKE_PASSWORD, out)
        self.assertEqual(out.count("\n"), 2)


if __name__ == "__main__":
    unittest.main()
