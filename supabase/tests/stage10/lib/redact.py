#!/usr/bin/env python3
"""
lib/redact.py  -  RUNNER-OWNED, SHA-256 PINNED in ../run_tests.sh.

Removes secrets from text before it is shown or written to a log.
Standard library only. Usage as a filter:

    python3 -I lib/redact.py < raw.log > safe.log

Redacted forms:
  * JSON Web Tokens (eyJ....eyJ....sig)              -> [REDACTED_JWT]
  * Supabase API keys (sb_publishable_..., sb_secret_...) -> [REDACTED_SUPABASE_KEY]
  * Supabase personal access tokens (sbp_...)         -> [REDACTED_TOKEN]
  * passwords inside postgres:// or postgresql:// URIs -> user:[REDACTED_PASSWORD]@
  * key=value / key: value pairs whose key names a secret
    (password, passwd, pwd, pgpassword, secret, token, apikey, api_key,
     service_role_key, anon_key, authorization)        -> key=[REDACTED]
  * "Bearer <token>"                                   -> Bearer [REDACTED]

It never reads files other than standard input and never prints the original
value of anything it redacts.
"""

import re
import sys

_JWT_RE = re.compile(r"eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}")
_SUPABASE_KEY_RE = re.compile(r"(?<![A-Za-z0-9_])sb_(?:publishable|secret)_[A-Za-z0-9_-]+")
_PAT_RE = re.compile(r"(?<![A-Za-z0-9_])sbp_[A-Za-z0-9_-]+")
_URI_PASSWORD_RE = re.compile(r"(postgres(?:ql)?://[^:\s/@]+:)([^@\s]+)(@)", re.IGNORECASE)
_BEARER_RE = re.compile(r"(\bBearer\s+)[^\s\"']+", re.IGNORECASE)
_KEY_VALUE_RE = re.compile(
    r"(\b(?:pgpassword|password|passwd|pwd|secret|token|apikey|api_key|"
    r"service_role_key|anon_key|authorization)\b[\"']?\s*[:=]\s*[\"']?)"
    r"([^\s\"'&,;]+)",
    re.IGNORECASE,
)


def redact(text):
    """Return text with every recognised secret replaced by a fixed marker."""
    out = _JWT_RE.sub("[REDACTED_JWT]", text)
    out = _SUPABASE_KEY_RE.sub("[REDACTED_SUPABASE_KEY]", out)
    out = _PAT_RE.sub("[REDACTED_TOKEN]", out)
    out = _URI_PASSWORD_RE.sub(r"\1[REDACTED_PASSWORD]\3", out)
    out = _BEARER_RE.sub(r"\1[REDACTED]", out)

    def _kv(match):
        if match.group(2).startswith("[REDACTED"):
            return match.group(0)
        return match.group(1) + "[REDACTED]"

    return _KEY_VALUE_RE.sub(_kv, out)


def main():
    data = sys.stdin.buffer.read().decode("utf-8", errors="replace")
    sys.stdout.write(redact(data))
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
