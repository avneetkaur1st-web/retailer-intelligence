-- =============================================================================
-- lib/residue_check.sql  -  RUNNER-OWNED, SHA-256 PINNED in ../run_tests.sh. READ-ONLY.
--
-- run_tests.sh runs this file in its OWN psql session (never chained after a
-- test), after EVERY test whatever its result, and once more on every exit
-- path of a run. It modifies nothing and runs only in READ ONLY transactions.
--
-- Required psql variables:
--   -v rt_expected_sysid=<pinned system identifier>
--   -v rt10_mode=baseline|draft   (accepted for symmetry; both modes expect
--                                  NO Stage 10 object to remain)
--
-- It reports "clean" (RT10_CLEAN) only if:
--   * the server is the pinned test project, the role is postgres with
--     BYPASSRLS, and the transaction is read-only;
--   * no row of the Stage 10 synthetic namespace (9a1e5100-...,
--     @ri-stage10.example.test) exists in any table the fixtures may touch;
--   * none of the 15 Stage 10 tables, the 4 Stage 10 views, or the
--     rt10_ddl_probe table exists (so a migration 005 draft and the DDL probe
--     were rolled back);
--   * no Stage 10 function (stage10_* / _stage10_*) exists, and none of the
--     public functions from migrations 006 to 012 exists.
-- The Stage 9 residue check (../stage9/lib/residue_check.sql) is separate and
-- is not modified or replaced by this file.
-- =============================================================================

SET SESSION default_transaction_read_only = on;

SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;
SELECT pg_catalog.set_config('rtguard.mode', :'rt10_mode', false) AS rt10_mode_loaded;

DO $rt_res$
DECLARE
  v_expected text := COALESCE(pg_catalog.current_setting('rtguard.expected_sysid', true), '');
  v_actual text;
  v_rows bigint;
  v_name text;
  v_present text[] := ARRAY[]::text[];
  v_functions bigint;
  v_stage10_objects constant text[] := ARRAY[
    'business_staff_counters', 'employees', 'employee_compensation',
    'attendance_entries', 'attendance_day_marks', 'payroll_runs', 'payroll_lines',
    'payroll_line_segments', 'payroll_adjustments', 'salary_payments',
    'salary_payment_reversals', 'staff_expenses', 'business_expense_refunds',
    'reimbursement_payments', 'reimbursement_payment_reversals',
    'v_employee_compensation_effective', 'v_payroll_employee_balances',
    'v_staff_expense_balances', 'v_attendance_day_conflicts',
    'rt10_ddl_probe'
  ];
  v_public_functions constant text[] := ARRAY[
    'create_employee', 'update_employee_details', 'deactivate_employee',
    'set_employee_compensation', 'withdraw_employee_compensation',
    'clock_in', 'clock_out', 'record_attendance_interval',
    'correct_attendance_entry', 'void_attendance_entry', 'set_attendance_day_mark',
    'compute_payroll_draft', 'discard_payroll_draft', 'finalize_payroll_run',
    'add_payroll_adjustment', 'record_salary_payment', 'reverse_salary_payment',
    'record_staff_expense', 'decide_reimbursement_claim', 'withdraw_reimbursement_claim',
    'void_staff_expense', 'record_business_expense_refund', 'void_business_expense_refund',
    'record_reimbursement_payment', 'reverse_reimbursement_payment',
    'anonymize_former_employee', 'anonymize_staff_on_business_archive',
    'get_report_watermark'
  ];
BEGIN
  IF pg_catalog.current_setting('transaction_read_only') <> 'on' THEN
    RAISE EXCEPTION 'RTGRD residue: must run in a READ ONLY transaction'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF v_expected !~ '^[0-9]{10,20}$' THEN
    RAISE EXCEPTION 'RTGRD residue: no valid pinned system identifier was supplied'
      USING ERRCODE = 'RTGRD';
  END IF;
  BEGIN
    SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'RTGRD residue: cannot read pg_control_system() (%)', SQLERRM
      USING ERRCODE = 'RTGRD';
  END;
  IF v_actual IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'RTGRD residue: connected server is NOT the pinned test project'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD residue: must run as postgres, got %', current_user
      USING ERRCODE = 'RTGRD';
  END IF;
  IF NOT COALESCE((SELECT r.rolbypassrls FROM pg_catalog.pg_roles AS r WHERE r.rolname = current_user), false) THEN
    RAISE EXCEPTION 'RTGRD residue: current role lacks BYPASSRLS; counts could be hidden by row security'
      USING ERRCODE = 'RTGRD';
  END IF;

  SELECT
      (SELECT pg_catalog.count(*) FROM auth.users AS u
        WHERE u.id::text LIKE '9a1e5100-%' OR u.email LIKE '%@ri-stage10.example.test')
    + (SELECT pg_catalog.count(*) FROM public.profiles AS p
        WHERE p.id::text LIKE '9a1e5100-%' OR p.email LIKE '%@ri-stage10.example.test')
    + (SELECT pg_catalog.count(*) FROM public.businesses AS b
        WHERE b.id::text LIKE '9a1e5100-%' OR b.owner_user_id::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.products AS pr
        WHERE pr.id::text LIKE '9a1e5100-%' OR pr.business_id::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.inventory_movements AS m
        WHERE m.id::text LIKE '9a1e5100-%' OR m.business_id::text LIKE '9a1e5100-%'
           OR m.product_id::text LIKE '9a1e5100-%' OR m.created_by::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.sales AS s
        WHERE s.id::text LIKE '9a1e5100-%' OR s.business_id::text LIKE '9a1e5100-%'
           OR s.created_by::text LIKE '9a1e5100-%' OR s.idempotency_key::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.sale_items AS si
        WHERE si.business_id::text LIKE '9a1e5100-%' OR si.product_id::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.business_invoice_counters AS ic
        WHERE ic.business_id::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.reorder_queue_items AS q
        WHERE q.business_id::text LIKE '9a1e5100-%' OR q.product_id::text LIKE '9a1e5100-%')
  INTO v_rows;

  FOREACH v_name IN ARRAY v_stage10_objects LOOP
    IF pg_catalog.to_regclass('public.' || v_name) IS NOT NULL THEN
      v_present := v_present || v_name;
    END IF;
  END LOOP;

  SELECT pg_catalog.count(*) INTO v_functions
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND (pg_catalog.left(p.proname, 8) = 'stage10_' OR pg_catalog.left(p.proname, 9) = '_stage10_'
         OR p.proname::text = ANY (v_public_functions));

  IF v_rows <> 0 OR pg_catalog.cardinality(v_present) <> 0 OR v_functions <> 0 THEN
    RAISE EXCEPTION 'RTGRD residue found: synthetic_rows=% stage10_objects=% stage10_functions=%',
      v_rows, v_present, v_functions
      USING ERRCODE = 'RTGRD';
  END IF;

  RAISE NOTICE 'RT10_CLEAN no Stage 10 synthetic rows, objects or functions remain';
END
$rt_res$;
