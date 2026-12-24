#!/usr/bin/env python3
"""
Two-session concurrency test for Migration 020 duplicate recurring-bill protection.
Spawns two real concurrent psql sessions against a local test database.
"""
import os
import subprocess
import sys
import time

PSQL = os.environ.get("PSQL", "/opt/homebrew/opt/libpq@17/bin/psql")
HOST = os.environ["PGHOST"]
PORT = os.environ["PGPORT"]
DB = os.environ["PGDATABASE"]
USER = os.environ["PGUSER"]
PASSFILE = os.environ["PGPASSFILE"]

ENV = {
    **os.environ,
    "PGHOST": HOST,
    "PGPORT": PORT,
    "PGDATABASE": DB,
    "PGUSER": USER,
    "PGSSLMODE": "disable",
    "PGPASSFILE": PASSFILE,
}


def run_sql(sql: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [PSQL, "-X", "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", sql],
        env=ENV,
        text=True,
        capture_output=True,
    )


def main() -> int:
    u1 = "9a1e5199-0000-4000-8000-000000000101"
    b1 = "9a1e5199-0000-4000-8000-000000000201"
    s1 = "9a1e5199-0000-4000-8000-000000000801"
    k_apr = "9a1e5199-0000-4000-8000-000000000810"
    k_may_1 = "9a1e5199-0000-4000-8000-000000000811"
    k_may_2 = "9a1e5199-0000-4000-8000-000000000812"

    # 1. Setup synthetic user, business, and initial April recurring bill
    setup_sql = f"""
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES ('{u1}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            'opx-conc@ri-stage11.example.test', '{{"provider":"email","providers":["email"]}}'::jsonb,
            '{{"role":"retailer","full_name":"OPX Concurrency"}}'::jsonb, now(), now());
    INSERT INTO public.businesses (id, owner_user_id, store_name, legal_name, owner_name, business_category, city, state, is_active)
    VALUES ('{b1}', '{u1}', 'OPX Conc Store', 'OPX Conc Legal', 'OPX Owner', 'fmcg_kirana', 'Pune', 'MH', true);
    SET LOCAL request.jwt.claims = '{{"sub":"{u1}","role":"authenticated"}}';
    SET LOCAL ROLE authenticated;
    SELECT public.record_operating_expense(
      '{b1}', '{k_apr}', '2026-04-01', 'rent_internet', 12000.00, 'operating',
      'April Rent', 'Landlord', 'RENT-04', NULL, true, 'monthly', '2026-04-01', '{s1}'
    );
    """
    res = run_sql(setup_sql)
    if res.returncode != 0:
        print("Setup failed:", res.stderr, file=sys.stderr)
        return 1

    # 2. Session 1: acquires counter lock, records May bill, holds tx open for 1.5s, then commits
    s1_sql = f"""
    BEGIN;
    SET LOCAL request.jwt.claims = '{{"sub":"{u1}","role":"authenticated"}}';
    SET LOCAL ROLE authenticated;
    SELECT public.record_operating_expense(
      '{b1}', '{k_may_1}', '2026-05-01', 'rent_internet', 12000.00, 'operating',
      'May Rent', 'Landlord', 'RENT-05', NULL, true, 'monthly', '2026-05-01', '{s1}'
    );
    RESET ROLE;
    SELECT pg_sleep(1.5);
    COMMIT;
    """
    # 3. Session 2: attempts May bill for SAME series_id with DIFFERENT key_2 while Session 1 holds lock
    s2_sql = f"""
    BEGIN;
    SET LOCAL request.jwt.claims = '{{"sub":"{u1}","role":"authenticated"}}';
    SET LOCAL ROLE authenticated;
    SELECT public.record_operating_expense(
      '{b1}', '{k_may_2}', '2026-05-01', 'rent_internet', 12000.00, 'operating',
      'May Rent Concurrent', 'Landlord', 'RENT-05-DUP', NULL, true, 'monthly', '2026-05-01', '{s1}'
    );
    COMMIT;
    """

    p1 = subprocess.Popen(
        [PSQL, "-X", "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", s1_sql],
        env=ENV, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    time.sleep(0.3)
    p2 = subprocess.Popen(
        [PSQL, "-X", "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", s2_sql],
        env=ENV, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )

    out1, err1 = p1.communicate(timeout=15)
    out2, err2 = p2.communicate(timeout=15)

    assert p1.returncode == 0, f"Session 1 should succeed, got rc={p1.returncode}: {err1}"
    assert p2.returncode != 0, "Session 2 should be rejected as duplicate recurring period"
    assert "duplicate_recurring_period" in err2 or "already exists" in err2, f"Unexpected Session 2 error: {err2}"

    # 4. Verify idempotent retry with k_may_1 succeeds with replayed=true and total May count = 1
    retry_sql = f"""
    SET LOCAL request.jwt.claims = '{{"sub":"{u1}","role":"authenticated"}}';
    SET LOCAL ROLE authenticated;
    SELECT (public.record_operating_expense(
      '{b1}', '{k_may_1}', '2026-05-01', 'rent_internet', 12000.00, 'operating',
      'May Rent', 'Landlord', 'RENT-05', NULL, true, 'monthly', '2026-05-01', '{s1}'
    )->>'replayed')::boolean;
    """
    r_retry = run_sql(retry_sql)
    assert r_retry.returncode == 0 and r_retry.stdout.strip().splitlines()[-1] == "t", f"Retry failed: {r_retry.stdout} {r_retry.stderr}"

    cnt = run_sql(f"SELECT count(*) FROM public.business_operating_expenses WHERE business_id = '{b1}' AND billing_period = '2026-05-01';")
    assert cnt.returncode == 0 and cnt.stdout.strip() == "1", f"Expected 1 May row, got {cnt.stdout}"

    print("PASS two-session duplicate recurring-bill concurrency & idempotent retry (May count=1)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
