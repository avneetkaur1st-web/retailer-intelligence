-- support/install_check_019.sql - PINNED. Runs twice in the transaction of install-019: right after
-- the locks (013 to 018 installed, 005 to 012 and 019 absent) and near its end (all installed).
-- Changes nothing. The counts of 013 to 018 are those of state.sql, state_3c.sql, state_017.sql and
-- state_018.sql. The second time it also checks what each app role may do with the new objects,
-- and the rows: Stage 10 is empty, and every production, correction and reversal has one number.
-- selftest/install_019_lists.py compares the name lists below with the migrations.
DO $check$
DECLARE
  v_actual text;
  v_expects text := pg_catalog.current_setting('rtguard.install019_expects', true);
  v_found integer;
  v_found_015 integer;
  v_found_016 integer;
  v_found_017 integer;
  v_found_018 integer;
  v_found_new integer;
  v_name text;
  v_rows bigint;
  v_wrong text;
  -- Everything that 005 to 012 and 019 create: 17 tables, 4 views, 62 functions, 22 triggers, 30 indexes.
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
  v_triggers text[] := ARRAY['business_staff_counters.trg_stage10_guard_business_staff_counters', 'employees.trg_stage10_guard_employees',
    'employees.trg_stage10_scrub_employee_snapshots', 'employee_compensation.trg_stage10_guard_employee_compensation',
    'attendance_entries.trg_stage10_guard_attendance_entries',
    'attendance_day_marks.trg_stage10_guard_attendance_day_marks', 'payroll_runs.trg_stage10_guard_payroll_runs',
    'payroll_lines.trg_stage10_guard_payroll_lines', 'payroll_line_segments.trg_stage10_guard_payroll_line_segments',
    'payroll_adjustments.trg_stage10_guard_payroll_adjustments', 'salary_payments.trg_stage10_guard_salary_payments',
    'salary_payment_reversals.trg_stage10_guard_salary_payment_reversals',
    'staff_expenses.trg_stage10_guard_staff_expenses',
    'business_expense_refunds.trg_stage10_guard_business_expense_refunds',
    'reimbursement_payments.trg_stage10_guard_reimbursement_payments',
    'reimbursement_payment_reversals.trg_stage10_guard_reimbursement_payment_reversals',
    'businesses.trg_anonymize_staff_on_business_archive',
    'production_report_numbers.trg_prevent_report_number_mutation',
    'production_report_numbers.trg_prevent_report_number_truncate', 'production_runs.trg_number_production_run',
    'production_corrections.trg_number_production_correction', 'production_reversals.trg_number_production_reversal'];
  v_indexes text[] := ARRAY['idx_employee_compensation_employee_business', 'attendance_entries_one_open_shift_uidx',
    'attendance_entries_replaces_once_uidx', 'idx_attendance_entries_employee_business',
    'idx_attendance_entries_replaces_employee_business', 'idx_attendance_day_marks_employee_business',
    'payroll_runs_one_draft_per_business_uidx', 'idx_payroll_runs_business_finalized_seq',
    'idx_payroll_lines_run_business', 'idx_payroll_lines_employee_business',
    'idx_payroll_line_segments_line_employee_business', 'idx_payroll_line_segments_compensation_employee_business',
    'idx_payroll_adjustments_run_business', 'idx_payroll_adjustments_employee_business',
    'idx_payroll_adjustments_business_ledger_seq', 'idx_salary_payments_run_business',
    'idx_salary_payments_employee_business', 'idx_salary_payments_business_ledger_seq',
    'idx_salary_payment_reversals_payment_business', 'idx_salary_payment_reversals_business_ledger_seq',
    'idx_staff_expenses_employee_business', 'idx_staff_expenses_business_ledger_seq',
    'idx_business_expense_refunds_expense_business', 'idx_business_expense_refunds_business_ledger_seq',
    'idx_reimbursement_payments_expense_business', 'idx_reimbursement_payments_business_ledger_seq',
    'idx_reimbursement_payment_reversals_payment_business', 'idx_reimbursement_payment_reversals_business_ledger_seq',
    'idx_production_report_numbers_run', 'idx_production_report_numbers_run_changes'];
  -- The only functions that the app (authenticated) may call, and the only tables that it and
  -- service_role may read. The four views are for authenticated only.
  v_callable text[] := ARRAY['create_employee', 'update_employee_details', 'deactivate_employee', 'set_employee_compensation',
    'withdraw_employee_compensation', 'clock_in', 'clock_out', 'record_attendance_interval',
    'correct_attendance_entry', 'void_attendance_entry', 'set_attendance_day_mark', 'compute_payroll_draft',
    'discard_payroll_draft', 'finalize_payroll_run', 'add_payroll_adjustment', 'record_salary_payment',
    'reverse_salary_payment', 'record_staff_expense', 'decide_reimbursement_claim', 'withdraw_reimbursement_claim',
    'void_staff_expense', 'record_business_expense_refund', 'void_business_expense_refund',
    'record_reimbursement_payment', 'reverse_reimbursement_payment', 'anonymize_former_employee',
    'get_report_watermark', 'get_report_watermark_v2', 'get_production_cost_breakdown'];
  v_readable text[] := ARRAY['employees', 'employee_compensation', 'attendance_entries', 'attendance_day_marks', 'payroll_runs',
    'payroll_lines', 'payroll_line_segments', 'payroll_adjustments', 'salary_payments', 'salary_payment_reversals',
    'staff_expenses', 'business_expense_refunds', 'reimbursement_payments', 'reimbursement_payment_reversals'];
BEGIN
  IF pg_catalog.current_setting('rtguard.install019_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR v_expects IS NULL OR v_expects NOT IN ('installed018', 'installed019') THEN
    RAISE EXCEPTION 'RTGRD install-019: the locks of install_gate_019.sql are not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM '7719508020808222182'
     OR v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid', true)
     OR current_user <> 'postgres' OR pg_catalog.current_database() <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD install-019: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.to_regnamespace('rt_ref') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c
       WHERE c.conname IN ('rt_s3a_refuse_cost', 'rt_s3b_refuse_received')) THEN
    RAISE EXCEPTION 'RTGRD install-019: test residue or a reference schema is present' USING ERRCODE = 'RTGRD';
  END IF;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attribute AS a
      WHERE NOT a.attisdropped
        AND ((a.attrelid = 'public.products'::regclass AND a.attname IN ('cost_revision', 'cost_updated_at'))
          OR (a.attrelid = 'public.inventory_movements'::regclass
              AND a.attname IN ('movement_seq', 'idempotency_key', 'reference_type', 'reverses_movement_id'))))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
          AND c.relname IN ('inventory_import_batches', 'product_cost_changes'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('track_product_cost_revision', 'guard_inventory_movement_insert', 'write_product_cost_change',
                            'check_product_cost_transition', 'check_import_movement_batch', 'check_cost_change_revision_reached',
                            'adjust_inventory_stock_v2', 'import_inventory_batch_v2', 'update_product_unit_cost',
                            'queue_reorder_item', 'amend_reorder_item', 'transition_reorder_item'))
  INTO v_found;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attribute AS a
      WHERE NOT a.attisdropped
        AND ((a.attrelid = 'public.reorder_queue_items'::regclass AND a.attname IN ('received_quantity','received_quantity_known'))
          OR (a.attrelid = 'public.businesses'::regclass AND a.attname = 'business_model')
          OR (a.attrelid = 'public.products'::regclass AND a.attname IN ('product_classification','stock_unit_code','pos_eligible'))
          OR (a.attrelid = 'public.inventory_movements'::regclass AND a.attname = 'stock_receipt_id')))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname IN ('stock_receipts','inventory_units','product_purchase_units'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('stock_receipt_result', 'save_stock_receipt', 'record_stock_receipt', 'receive_reorder_item_v2',
            'receipt_stock_quantity','record_stock_receipt_internal','receive_reorder_item_v2_internal',
            'guard_product_classification_unit','set_business_model','configure_inventory_product',
            'define_product_purchase_unit','guard_sale_product_classification','check_receipt_cost_history'))
  INTO v_found_015;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('product_recipes', 'product_recipe_materials', 'production_runs', 'production_run_materials',
                          'production_reversals', 'idx_inventory_movements_production_unique', 'idx_cost_change_production'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('save_product_recipe', 'record_production', 'reverse_production', 'production_run_result',
                            'production_reversal_result', 'check_production_movements', 'check_production_cost_history',
                            'prevent_production_line_mutation'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
        WHERE NOT t.tgisinternal
          AND t.tgname IN ('production_run_complete', 'production_reversal_complete', 'production_cost_history_matches'))
  INTO v_found_016;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('production_run_wastage', 'idx_production_run_wastage_product'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attribute AS a
        WHERE a.attrelid = pg_catalog.to_regclass('public.production_runs')
          AND a.attname = 'wastage_cost' AND NOT a.attisdropped)
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'record_production_v2')
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
        WHERE NOT t.tgisinternal
          AND t.tgname IN ('trg_prevent_run_wastage_mutation', 'trg_prevent_run_wastage_truncate'))
  INTO v_found_017;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('production_corrections', 'production_correction_materials', 'idx_production_correction_materials_product',
                          'idx_inventory_movements_correction_unique', 'idx_cost_change_correction'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('correct_production', 'production_correction_result', 'check_production_correction'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
        WHERE NOT t.tgisinternal
          AND t.tgname IN ('trg_prevent_correction_mutation', 'trg_prevent_correction_truncate',
                           'trg_prevent_correction_material_mutation', 'trg_prevent_correction_material_truncate',
                           'production_correction_complete', 'production_correction_cost_matches'))
  INTO v_found_018;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
      WHERE c.relnamespace = 'public'::regnamespace
        AND ((c.relkind = 'r' AND c.relname = ANY (v_tables)) OR (c.relkind = 'v' AND c.relname = ANY (v_views))
          OR (c.relkind = 'i' AND c.relname = ANY (v_indexes))))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (v_functions))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
          AND pg_catalog.concat(c.relname, '.', t.tgname) = ANY (v_triggers))
  INTO v_found_new;

  IF v_found <> 20 OR v_found_015 <> 25 OR v_found_016 <> 18 OR v_found_017 <> 6 OR v_found_018 <> 14
     OR v_found_new <> (CASE v_expects WHEN 'installed018' THEN 0 ELSE 135 END) THEN
    RAISE EXCEPTION 'RTGRD install-019: unexpected migration state (013/014: % of 20, 015: % of 25, 016: % of 18, 017: % of 6, 018: % of 14, 005 to 012 and 019: % of 135), wanted %',
      v_found, v_found_015, v_found_016, v_found_017, v_found_018, v_found_new, v_expects USING ERRCODE = 'RTGRD';
  END IF;
  -- 005 needs this extension. It is there already, so that installing 005 adds none.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_extension AS e
                 WHERE e.extname = 'btree_gist' AND e.extnamespace = pg_catalog.to_regnamespace('extensions')) THEN
    RAISE EXCEPTION 'RTGRD install-019: the extension btree_gist is not installed in the schema extensions' USING ERRCODE = 'RTGRD';
  END IF;

  IF v_expects = 'installed019' THEN
    -- What each role can really do, also through PUBLIC or another role.
    SELECT pg_catalog.string_agg(pg_catalog.concat(r.role, ' on ', p.proname), ', ') INTO v_wrong
    FROM pg_catalog.pg_proc AS p CROSS JOIN pg_catalog.unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r(role)
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (v_functions)
      AND pg_catalog.has_function_privilege(r.role::name, p.oid, 'EXECUTE')
          IS DISTINCT FROM (r.role = 'authenticated' AND p.proname = ANY (v_callable));
    IF v_wrong IS NOT NULL THEN
      RAISE EXCEPTION 'RTGRD install-019: wrong function privileges: %', v_wrong USING ERRCODE = 'RTGRD';
    END IF;
    SELECT pg_catalog.string_agg(pg_catalog.concat(r.role, ' on ', c.relname), ', ') INTO v_wrong
    FROM pg_catalog.pg_class AS c CROSS JOIN pg_catalog.unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r(role)
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (v_tables || v_views)
      AND (pg_catalog.has_table_privilege(r.role::name, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        OR pg_catalog.has_any_column_privilege(r.role::name, c.oid, 'INSERT, UPDATE, REFERENCES')
        OR pg_catalog.has_any_column_privilege(r.role::name, c.oid, 'SELECT') IS DISTINCT FROM
           ((r.role <> 'anon' AND c.relname = ANY (v_readable)) OR (r.role = 'authenticated' AND c.relname = ANY (v_views))));
    IF v_wrong IS NOT NULL THEN
      RAISE EXCEPTION 'RTGRD install-019: wrong table privileges: %', v_wrong USING ERRCODE = 'RTGRD';
    END IF;
    SELECT pg_catalog.string_agg(c.relname, ', ') INTO v_wrong
    FROM pg_catalog.pg_class AS c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (v_tables) AND NOT c.relrowsecurity;
    IF v_wrong IS NOT NULL THEN
      RAISE EXCEPTION 'RTGRD install-019: row level security is off: %', v_wrong USING ERRCODE = 'RTGRD';
    END IF;

    -- Rows. Stage 10 starts empty; 019 numbered what was there and nothing else.
    FOREACH v_name IN ARRAY v_tables LOOP
      CONTINUE WHEN v_name IN ('production_report_counters', 'production_report_numbers');
      EXECUTE pg_catalog.format('SELECT count(*) FROM public.%I', v_name) INTO v_rows;
      IF v_rows <> 0 THEN
        RAISE EXCEPTION 'RTGRD install-019: the new table % has % row(s)', v_name, v_rows USING ERRCODE = 'RTGRD';
      END IF;
    END LOOP;
    IF (SELECT pg_catalog.count(*) FROM public.production_report_numbers AS n WHERE n.sequence_name = 'production')
         <> (SELECT pg_catalog.count(*) FROM public.production_runs)
       OR (SELECT pg_catalog.count(*) FROM public.production_report_numbers AS n WHERE n.sequence_name = 'correction')
         <> (SELECT pg_catalog.count(*) FROM public.production_corrections) + (SELECT pg_catalog.count(*) FROM public.production_reversals)
       OR (SELECT pg_catalog.count(*) FROM public.production_report_numbers)
         <> (SELECT COALESCE(pg_catalog.sum(c.last_production_seq + c.last_correction_seq), 0) FROM public.production_report_counters AS c) THEN
      RAISE EXCEPTION 'RTGRD install-019: the report numbers do not match the productions, corrections and reversals' USING ERRCODE = 'RTGRD';
    END IF;
  END IF;
  RAISE NOTICE 'RT_INSTALL019_STATE_%', v_expects;
END
$check$;
