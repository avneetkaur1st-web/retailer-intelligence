-- O02_operating_expense_report_watermark | Migration 021 get_report_watermark_v3:
-- Security hardening, least-privilege grants, business isolation, sequence advancement
-- across expense/payment/reversal/void, rollback safety, and V1/V2 preservation.
-- Rollback-only test; compatible with Stage 9 check_sql_safety.py.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off' USING ERRCODE = 'P0004';
  END IF;
  ASSERT to_regprocedure('public.get_report_watermark(uuid)') IS NOT NULL, 'migration 012 not loaded';
  ASSERT to_regprocedure('public.get_report_watermark_v2(uuid)') IS NOT NULL, 'migration 019 not loaded';
  ASSERT to_regclass('public.business_operating_counters') IS NOT NULL, 'migration 020 not loaded';
  ASSERT to_regprocedure('public.get_report_watermark_v3(uuid)') IS NOT NULL, 'migration 021 not loaded';
END;
$test$;

-- 1. Function hardening & least-privilege grants
DO $test$
BEGIN
  ASSERT (
    SELECT p.prosecdef
       AND p.provolatile = 's'
       AND p.proowner = 'postgres'::regrole
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v = 'lock_timeout=5s')
    FROM pg_proc AS p
    WHERE p.oid = 'public.get_report_watermark_v3(uuid)'::regprocedure
  ), 'get_report_watermark_v3 hardening';

  ASSERT (
    SELECT bool_and(
      a.grantee IN ('postgres'::regrole, 'authenticated'::regrole)
      AND NOT (a.grantee = 'authenticated'::regrole AND a.is_grantable)
    )
    FROM pg_proc AS p, aclexplode(p.proacl) AS a
    WHERE p.oid = 'public.get_report_watermark_v3(uuid)'::regprocedure
  ), 'get_report_watermark_v3 grants';

  ASSERT has_function_privilege('authenticated', 'public.get_report_watermark_v3(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.get_report_watermark_v3(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'public.get_report_watermark_v3(uuid)', 'EXECUTE'),
    'get_report_watermark_v3 effective EXECUTE';
END;
$test$;

-- 2. Empty business, sequence advancement, rollback safety, isolation, and V1/V2 preservation
RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  r_v1 jsonb;
  r_v2 jsonb;
  r_exp jsonb;
  r_pay jsonb;
  v_exp_id uuid;
  v_pay_id uuid;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000101', 'wrong identity';

  -- Empty business
  r := public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'sales_seq')::bigint = 0
    AND (r->>'staff_seq')::bigint = 0
    AND (r->>'production_seq')::bigint = 0
    AND (r->>'correction_seq')::bigint = 0
    AND (r->>'operating_seq')::bigint = 0
    AND r->>'business_id' = '9a1e5100-0000-4000-8000-000000000201'
    AND r->>'rules_version' = 'profit-report-3-rules-1'
    AND r->>'timezone' = 'Asia/Kolkata'
    AND (r->>'captured_at')::timestamptz = statement_timestamp()
    AND (SELECT count(*) FROM jsonb_object_keys(r)) = 9,
    'empty business watermark v3';

  -- Expense creation advances operating_seq to 1
  r_exp := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000901',
    '2026-12-05', 'electricity_utilities', 5000.00, 'operating', 'Power bill Dec'
  );
  v_exp_id := (r_exp->>'expense_id')::uuid;
  r := public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'operating_seq')::bigint = 1, 'expense creation advances operating_seq to 1';

  -- Idempotent replay does not advance operating_seq
  PERFORM public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000901',
    '2026-12-05', 'electricity_utilities', 5000.00, 'operating', 'Power bill Dec'
  );
  r := public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'operating_seq')::bigint = 1, 'idempotent replay leaves operating_seq at 1';

  -- Payment advances operating_seq to 2
  r_pay := public.record_operating_expense_payment(
    v_exp_id,
    '9a1e5100-0000-4000-8000-000000000902',
    2000.00, '2026-12-06T10:00:00+05:30', 'upi', 'UPI-1'
  );
  v_pay_id := (r_pay->>'payment_id')::uuid;
  r := public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'operating_seq')::bigint = 2, 'payment advances operating_seq to 2';

  -- Reversal advances operating_seq to 3
  PERFORM public.reverse_operating_expense_payment(
    v_pay_id,
    '9a1e5100-0000-4000-8000-000000000903',
    2000.00,
    'Duplicate transfer'
  );
  r := public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'operating_seq')::bigint = 3, 'reversal advances operating_seq to 3';

  -- Void advances operating_seq to 4
  PERFORM public.void_operating_expense(
    v_exp_id,
    'Entered in error'
  );
  r := public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'operating_seq')::bigint = 4, 'void advances operating_seq to 4';

  -- Rolled-back subtransaction leaves no operating_seq gap
  BEGIN
    PERFORM public.record_operating_expense(
      '9a1e5100-0000-4000-8000-000000000201',
      '9a1e5100-0000-4000-8000-000000000905',
      '2026-12-07', 'rent_internet', 12000.00, 'operating', 'Rolled back'
    );
    r := public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
    ASSERT (r->>'operating_seq')::bigint = 5, 'visible inside subtransaction';
    RAISE EXCEPTION USING ERRCODE = 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  r := public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'operating_seq')::bigint = 4, 'rolled-back write leaves operating_seq at 4';

  -- Existing V1 and V2 watermarks remain unchanged
  r_v1 := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
  r_v2 := public.get_report_watermark_v2('9a1e5100-0000-4000-8000-000000000201');
  ASSERT r_v1->>'rules_version' = 'stage10-rules-1' AND NOT (r_v1 ? 'operating_seq'), 'V1 preserved';
  ASSERT r_v2->>'rules_version' = 'profit-report-2-rules-1' AND NOT (r_v2 ? 'operating_seq'), 'V2 preserved';

  -- Direct read of counters refused
  BEGIN
    PERFORM 1 FROM public.business_operating_counters;
    ASSERT false, 'direct read of business_operating_counters should fail';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    ASSERT v_state = '42501', 'expected 42501 on counters, got ' || v_state;
  END;

  -- Business isolation & unauthorized targets
  BEGIN
    PERFORM public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000202');
    ASSERT false, 'other business 0202 should fail';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message = 'Business not found or access denied.';
  END;

  BEGIN
    PERFORM public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000203');
    ASSERT false, 'other business 0203 should fail';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied';
  END;

  BEGIN
    PERFORM public.get_report_watermark_v3(NULL);
    ASSERT false, 'NULL business should fail';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied';
  END;

  BEGIN
    PERFORM public.get_report_watermark_v3(gen_random_uuid());
    ASSERT false, 'unknown business should fail';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied';
  END;
END;
$test$;

-- 3. Non-authenticated role refusals
RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE anon;
DO $test$
DECLARE
  v_state text;
BEGIN
  BEGIN
    PERFORM public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'anon should not execute get_report_watermark_v3';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    ASSERT v_state = '42501', 'anon expected 42501, got ' || v_state;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  v_state text;
BEGIN
  BEGIN
    PERFORM public.get_report_watermark_v3('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'service_role should not execute get_report_watermark_v3';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    ASSERT v_state = '42501', 'service_role expected 42501, got ' || v_state;
  END;
END;
$test$;
RESET ROLE;
