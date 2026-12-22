-- support/state_3c.sql - PINNED, READ-ONLY. Follows state.sql when that reports "installed"
-- (013 to 015), in its own session. Checks the server identity, then reports whether the
-- object NAMES of migration 016 are absent, installed or partial, and looks for test rows.
-- The definitions behind the names are compared by T03 (attestation_3c.py).
SET SESSION default_transaction_read_only = on;
SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;

DO $s3c$
DECLARE
  v_actual text;
  v_found_016 integer;
  v_table text;
  v_residue bigint;
BEGIN
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM '7719508020808222182'
     OR v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid') THEN
    RAISE EXCEPTION 'RTGRD state-3c: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.current_setting('transaction_read_only') <> 'on' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD state-3c: must run read-only as postgres' USING ERRCODE = 'RTGRD';
  END IF;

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

  FOREACH v_table IN ARRAY ARRAY['product_recipes','product_recipe_materials','production_runs','production_run_materials','production_reversals'] LOOP
    IF pg_catalog.to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE pg_catalog.format('SELECT count(*) FROM public.%I WHERE business_id::text LIKE ''9a1e5000-%%''', v_table) INTO v_residue;
      IF v_residue <> 0 THEN
        RAISE EXCEPTION 'RTGRD state-3c: residue in % (% rows)', v_table, v_residue USING ERRCODE = 'RTGRD';
      END IF;
    END IF;
  END LOOP;

  RAISE NOTICE 'S3C_STATE=%', CASE v_found_016 WHEN 0 THEN 'absent' WHEN 18 THEN 'installed' ELSE 'partial' END;
END
$s3c$;
