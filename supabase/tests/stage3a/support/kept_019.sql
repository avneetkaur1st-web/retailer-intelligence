-- support/kept_019.sql - PINNED. Changes nothing. Two values for everything that is NOT part of 005 to
-- 012 and 019, so that both must stay the same when those are installed:
--   definitions  the query of catalog_fingerprint.sql without the new objects. Before the installation
--                nothing is left out, so it equals that fingerprint; afterwards it must still have the
--                same value. This is how 013 to 018 are shown to be unchanged.
--   data         all rows of all older tables in public, and the list of accounts in auth.users
-- The runner reads it after catalog_fingerprint.sql, which makes the session read-only. install-019
-- also runs it twice inside its transaction: the first time it keeps both values, the second time it
-- fails if one is different, which undoes everything.
-- selftest/install_019_lists.py compares the name lists below with the migrations.
DO $kept$
DECLARE
  v_actual text;
  v_txid text := pg_catalog.current_setting('rtguard.install019_txid', true);
  v_expects text := pg_catalog.current_setting('rtguard.install019_expects', true);
  v_path text := pg_catalog.current_setting('search_path');
  v_tables text[] := ARRAY['business_staff_counters', 'employees', 'employee_compensation', 'attendance_entries', 'attendance_day_marks',
    'payroll_runs', 'payroll_lines', 'payroll_line_segments', 'payroll_adjustments', 'salary_payments',
    'salary_payment_reversals', 'staff_expenses', 'business_expense_refunds', 'reimbursement_payments',
    'reimbursement_payment_reversals', 'production_report_counters', 'production_report_numbers'];
  v_views text[] := ARRAY['v_employee_compensation_effective', 'v_payroll_employee_balances', 'v_staff_expense_balances',
    'v_attendance_day_conflicts'];
  v_functions text[] := ARRAY['_stage10_fail', '_stage10_begin', '_stage10_next_number', '_stage10_next_ledger_seq',
    '_stage10_idempotency_check', '_stage10_only_refs_cleared', '_stage10_guard_business_staff_counters',
    '_stage10_guard_employees', '_stage10_guard_employee_compensation', '_stage10_guard_attendance_entries',
    '_stage10_guard_attendance_day_marks', '_stage10_guard_payroll_runs', '_stage10_guard_payroll_lines',
    '_stage10_guard_payroll_line_segments', '_stage10_guard_payroll_adjustments', '_stage10_guard_salary_payments',
    '_stage10_guard_salary_payment_reversals', '_stage10_guard_staff_expenses',
    '_stage10_guard_business_expense_refunds', '_stage10_guard_reimbursement_payments',
    '_stage10_guard_reimbursement_payment_reversals', '_stage10_frozen_through', 'create_employee',
    'update_employee_details', 'deactivate_employee', 'set_employee_compensation', 'withdraw_employee_compensation',
    '_stage10_lock_employee', '_stage10_check_shift', '_stage10_attendance_result', 'clock_in', 'clock_out',
    'record_attendance_interval', 'correct_attendance_entry', 'void_attendance_entry', 'set_attendance_day_mark',
    '_stage10_lock_payroll_run', '_stage10_calculate_payroll', '_stage10_stored_payroll_lines',
    '_stage10_payroll_result', 'compute_payroll_draft', 'discard_payroll_draft', 'finalize_payroll_run',
    'add_payroll_adjustment', 'record_salary_payment', 'reverse_salary_payment', '_stage10_lock_staff_expense',
    '_stage10_staff_expense_result', 'record_staff_expense', 'decide_reimbursement_claim',
    'withdraw_reimbursement_claim', 'void_staff_expense', 'record_business_expense_refund',
    'void_business_expense_refund', 'record_reimbursement_payment', 'reverse_reimbursement_payment',
    'anonymize_former_employee', 'anonymize_staff_on_business_archive', 'get_report_watermark',
    'number_production_event', 'get_report_watermark_v2', 'get_production_cost_breakdown'];
  -- The new triggers of older tables. Those of the new tables go with their table.
  v_triggers text[] := ARRAY['trg_anonymize_staff_on_business_archive', 'trg_number_production_run', 'trg_number_production_correction',
    'trg_number_production_reversal'];
  v_new oid[];
  v_definitions text;
  v_name text;
  v_part text;
  v_data text := '';
  v_kept text;
BEGIN
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM '7719508020808222182'
     OR v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid', true) OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD kept-019: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  -- As in catalog_fingerprint.sql: the text of some values depends on it. Put back below.
  PERFORM pg_catalog.set_config('search_path', 'pg_catalog', true);

  -- The new tables and views, and the indexes of the new tables
  SELECT COALESCE(pg_catalog.array_agg(c.oid), '{}') INTO v_new
  FROM pg_catalog.pg_class AS c
  WHERE c.relnamespace = 'public'::regnamespace
    AND ((c.relkind = 'r' AND c.relname = ANY (v_tables)) OR (c.relkind = 'v' AND c.relname = ANY (v_views)));
  v_new := v_new || ARRAY(SELECT x.indexrelid FROM pg_catalog.pg_index AS x WHERE x.indrelid = ANY (v_new));

  WITH relations AS (
    SELECT c.oid FROM pg_catalog.pg_class AS c WHERE c.relnamespace = 'public'::regnamespace
      AND c.oid <> ALL (v_new)
  ), facts(line) AS (
    -- pg_temp_N schemas belong to the server's own sessions and stay after first use.
    SELECT pg_catalog.concat_ws(' ', 'schema', n.oid, n.nspname, n.nspowner, n.nspacl::text)
    FROM pg_catalog.pg_namespace AS n WHERE n.nspname !~ '^pg_(toast_)?temp_'
    UNION ALL
    SELECT pg_catalog.concat_ws(' ', 'relation', c.oid, c.relname, c.relkind, c.relowner, c.relnatts, c.relchecks,
      c.relrowsecurity, c.relforcerowsecurity, c.reloptions::text, c.relacl::text)
    FROM pg_catalog.pg_class AS c JOIN relations AS r ON r.oid = c.oid
    UNION ALL
    SELECT 'function ' || pg_catalog.md5(p::text) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname <> ALL (v_functions)
    UNION ALL
    SELECT 'column ' || pg_catalog.md5(a::text) FROM pg_catalog.pg_attribute AS a JOIN relations AS r ON r.oid = a.attrelid
    UNION ALL
    SELECT 'default ' || pg_catalog.md5(d::text) FROM pg_catalog.pg_attrdef AS d JOIN relations AS r ON r.oid = d.adrelid
    UNION ALL
    SELECT 'constraint ' || pg_catalog.md5(k::text) FROM pg_catalog.pg_constraint AS k WHERE k.connamespace = 'public'::regnamespace
      AND k.conrelid <> ALL (v_new)
    UNION ALL
    SELECT 'index ' || pg_catalog.md5(x::text) FROM pg_catalog.pg_index AS x JOIN relations AS r ON r.oid = x.indrelid
    UNION ALL
    SELECT 'trigger ' || pg_catalog.md5(t::text) FROM pg_catalog.pg_trigger AS t JOIN relations AS r ON r.oid = t.tgrelid
      WHERE t.tgname <> ALL (v_triggers) AND t.tgconstrrelid <> ALL (v_new)
    UNION ALL
    SELECT 'policy ' || pg_catalog.md5(o::text) FROM pg_catalog.pg_policy AS o JOIN relations AS r ON r.oid = o.polrelid
    UNION ALL
    SELECT 'rule ' || pg_catalog.md5(w::text) FROM pg_catalog.pg_rewrite AS w JOIN relations AS r ON r.oid = w.ev_class
  )
  SELECT pg_catalog.md5(pg_catalog.string_agg(f.line, E'\n' ORDER BY f.line COLLATE "C")) INTO v_definitions FROM facts AS f;

  FOR v_name IN
    SELECT c.relname FROM pg_catalog.pg_class AS c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.oid <> ALL (v_new)
    ORDER BY c.relname COLLATE "C"
  LOOP
    EXECUTE pg_catalog.format('SELECT pg_catalog.concat(pg_catalog.count(*), '':'', pg_catalog.md5(pg_catalog.string_agg(x.h, '''' ORDER BY x.h COLLATE "C")))'
      ' FROM (SELECT pg_catalog.md5(t::text) AS h FROM ONLY public.%I AS t) AS x', v_name) INTO STRICT v_part;
    v_data := pg_catalog.concat(v_data, v_name, ' ', v_part, E'\n');
  END LOOP;
  SELECT pg_catalog.concat(pg_catalog.count(*), ':', pg_catalog.md5(pg_catalog.string_agg(u.id::text, ',' ORDER BY u.id)))
  INTO STRICT v_part FROM auth.users AS u;
  v_data := pg_catalog.concat(v_data, 'auth.users ', v_part);

  IF v_definitions IS NULL OR v_data !~ 'products [0-9]' THEN
    RAISE EXCEPTION 'RTGRD kept-019: nothing was read' USING ERRCODE = 'RTGRD';
  END IF;
  v_kept := pg_catalog.concat(v_definitions, ' ', pg_catalog.md5(v_data));
  PERFORM pg_catalog.set_config('search_path', v_path, true);
  RAISE NOTICE 'S019_KEPT=%', v_kept;

  -- Only in the transaction of install-019 or rehearse-019
  IF COALESCE(v_txid, '') = '' THEN
    RETURN;
  END IF;
  IF v_txid IS DISTINCT FROM pg_catalog.txid_current()::text OR v_expects IS NULL OR v_expects NOT IN ('installed018', 'installed019') THEN
    RAISE EXCEPTION 'RTGRD install-019: the locks of install_gate_019.sql are not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
  IF v_expects = 'installed018' THEN
    -- Under the locks, still exactly the definitions that 018 left behind and 019 was tested on.
    IF v_definitions <> 'f8bf71e1733efa2c9d81211ef7c2aaa2' THEN
      RAISE EXCEPTION 'RTGRD install-019: the definitions are not the ones that 019 was tested on (%)', v_definitions USING ERRCODE = 'RTGRD';
    END IF;
    PERFORM pg_catalog.set_config('rtguard.install019_kept', v_kept, true);
    RAISE NOTICE 'RT_INSTALL019_KEPT_NOTED';
  ELSE
    IF v_kept IS DISTINCT FROM pg_catalog.current_setting('rtguard.install019_kept', true) THEN
      RAISE EXCEPTION 'RTGRD install-019: an older definition or row changed during the installation (% before, % now)',
        pg_catalog.current_setting('rtguard.install019_kept', true), v_kept USING ERRCODE = 'RTGRD';
    END IF;
    RAISE NOTICE 'RT_INSTALL019_KEPT_OK';
  END IF;
END
$kept$;
