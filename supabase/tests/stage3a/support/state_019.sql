-- support/state_019.sql - PINNED, READ-ONLY. Follows state_018.sql when that reports "installed"
-- (013 to 018), in its own session. Checks the server identity, then reports whether the object
-- NAMES of migration 019 are absent, installed or partial, and looks for test rows.
-- 019 needs Stage 10 (005 to 012). "absent" means that both are absent, "installed" that both are
-- there. Stage 10 without 019 counts as partial: nothing here was tested on that state.
SET SESSION default_transaction_read_only = on;
SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;

DO $s019$
DECLARE
  v_actual text;
  v_found_stage10 integer;
  v_found_019 integer;
  v_residue bigint;
BEGIN
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM '7719508020808222182'
     OR v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid') THEN
    RAISE EXCEPTION 'RTGRD state-019: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.current_setting('transaction_read_only') <> 'on' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD state-019: must run read-only as postgres' USING ERRCODE = 'RTGRD';
  END IF;

  -- Stage 10: two names of 005 and the one of 012.
  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('business_staff_counters', 'employees'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'get_report_watermark')
  INTO v_found_stage10;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('production_report_counters', 'production_report_numbers', 'idx_production_report_numbers_run',
                          'idx_production_report_numbers_run_changes'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('number_production_event', 'get_report_watermark_v2', 'get_production_cost_breakdown'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
        WHERE NOT t.tgisinternal
          AND t.tgname IN ('trg_prevent_report_number_mutation', 'trg_prevent_report_number_truncate',
                           'trg_number_production_run', 'trg_number_production_correction', 'trg_number_production_reversal'))
  INTO v_found_019;

  IF pg_catalog.to_regclass('public.production_report_counters') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.production_report_counters WHERE business_id::text LIKE ''9a1e5000-%''' INTO v_residue;
    IF v_residue <> 0 THEN
      RAISE EXCEPTION 'RTGRD state-019: residue in production_report_counters (% rows)', v_residue USING ERRCODE = 'RTGRD';
    END IF;
  END IF;

  RAISE NOTICE 'S019_STATE=%', CASE WHEN v_found_019 = 0 AND v_found_stage10 = 0 THEN 'absent'
    WHEN v_found_019 = 12 AND v_found_stage10 = 3 THEN 'installed' ELSE 'partial' END;
END
$s019$;
