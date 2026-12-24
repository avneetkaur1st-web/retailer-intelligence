#!/usr/bin/env python3
"""
Two-session concurrency test for Migration 021 get_report_watermark_v3.
Verifies that a concurrent uncommitted write does not block get_report_watermark_v3,
is not visible at the pre-commit operating_seq, and becomes visible only at the
post-commit operating_seq while preserving the pre-commit cutoff snapshot.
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
    u2 = "9a1e5299-0000-4000-8000-000000000101"
    b2 = "9a1e5299-0000-4000-8000-000000000201"
    k_init = "9a1e5299-0000-4000-8000-000000000901"
    k_conc = "9a1e5299-0000-4000-8000-000000000902"

    # 1. Setup synthetic user, business, and initial expense (operating_seq = 1)
    setup_sql = f"""
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES ('{u2}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            'opx-wm-conc@ri-stage11.example.test', '{{"provider":"email","providers":["email"]}}'::jsonb,
            '{{"role":"retailer","full_name":"OPX WM Concurrency"}}'::jsonb, now(), now());
    INSERT INTO public.businesses (id, owner_user_id, store_name, legal_name, owner_name, business_category, city, state, is_active)
    VALUES ('{b2}', '{u2}', 'OPX WM Store', 'OPX WM Legal', 'OPX WM Owner', 'fmcg_kirana', 'Pune', 'MH', true);
    SET LOCAL request.jwt.claims = '{{"sub":"{u2}","role":"authenticated"}}';
    SET LOCAL ROLE authenticated;
    SELECT public.record_operating_expense(
      '{b2}', '{k_init}', '2026-12-01', 'electricity_utilities', 2500.00, 'operating', 'Initial Bill'
    );
    """
    res = run_sql(setup_sql)
    if res.returncode != 0:
        print("Setup failed:", res.stderr, file=sys.stderr)
        return 1

    # 2. Session 1: acquires counter lock, records second expense (ledger_seq = 2), holds tx open for 1.5s, then commits
    s1_sql = f"""
    BEGIN;
    SET LOCAL request.jwt.claims = '{{"sub":"{u2}","role":"authenticated"}}';
    SET LOCAL ROLE authenticated;
    SELECT public.record_operating_expense(
      '{b2}', '{k_conc}', '2026-12-02', 'rent_internet', 10000.00, 'operating', 'Concurrent Bill'
    );
    RESET ROLE;
    SELECT pg_sleep(1.5);
    COMMIT;
    """

    # 3. Session 2: reads watermark while Session 1 is uncommitted; must not block and must see operating_seq = 1
    s2_sql = f"""
    SET LOCAL request.jwt.claims = '{{"sub":"{u2}","role":"authenticated"}}';
    SET LOCAL ROLE authenticated;
    SELECT (public.get_report_watermark_v3('{b2}')->>'operating_seq')::bigint;
    """

    p1 = subprocess.Popen(
        [PSQL, "-X", "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", s1_sql],
        env=ENV, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    time.sleep(0.3)
    t_start = time.monotonic()
    p2 = subprocess.Popen(
        [PSQL, "-X", "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", s2_sql],
        env=ENV, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    out2, err2 = p2.communicate(timeout=5)
    elapsed = time.monotonic() - t_start

    assert p2.returncode == 0, f"Session 2 watermark read failed: {err2}"
    wm_during = int(out2.strip().splitlines()[-1])
    assert wm_during == 1, f"Expected pre-commit operating_seq=1, got {wm_during}"
    assert elapsed < 1.0, f"get_report_watermark_v3 blocked on concurrent write ({elapsed:.2f}s)"

    out1, err1 = p1.communicate(timeout=15)
    assert p1.returncode == 0, f"Session 1 write failed: {err1}"

    # 4. After Session 1 commits, watermark advances to 2 and cutoff=1 remains reproducible
    post_sql = f"""
    SET LOCAL request.jwt.claims = '{{"sub":"{u2}","role":"authenticated"}}';
    SET LOCAL ROLE authenticated;
    SELECT
      (public.get_report_watermark_v3('{b2}')->>'operating_seq')::bigint AS wm_after,
      (SELECT count(*) FROM public.business_operating_expenses WHERE business_id = '{b2}' AND ledger_seq <= 1) AS cnt_at_1,
      (SELECT count(*) FROM public.business_operating_expenses WHERE business_id = '{b2}' AND ledger_seq <= 2) AS cnt_at_2;
    """
    r_post = run_sql(post_sql)
    assert r_post.returncode == 0, f"Post-commit check failed: {r_post.stderr}"
    wm_after, cnt_at_1, cnt_at_2 = r_post.stdout.strip().splitlines()[-1].split("|")
    assert (wm_after, cnt_at_1, cnt_at_2) == ("2", "1", "2"), (
        f"Unexpected post-commit counts: {(wm_after, cnt_at_1, cnt_at_2)}"
    )

    print("PASS two-session watermark v3 concurrency & cutoff reproducibility (seq 1->2, non-blocking)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
