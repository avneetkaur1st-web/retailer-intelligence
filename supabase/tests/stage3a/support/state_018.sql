-- support/state_018.sql - PINNED, READ-ONLY. Follows state_017.sql when that reports "installed"
-- (013 to 017), in its own session. Checks the server identity, then reports whether the
-- object NAMES of migration 018 are absent, installed or partial, and looks for test rows.
-- The definitions behind the names are compared by T05 (attestation_018.py).
SET SESSION default_transaction_read_only = on;
SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;

DO $s018$
DECLARE
  v_actual text;
  v_found_018 integer;
  v_residue bigint;
BEGIN
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM '7719508020808222182'
     OR v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid') THEN
    RAISE EXCEPTION 'RTGRD state-018: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.current_setting('transaction_read_only') <> 'on' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD state-018: must run read-only as postgres' USING ERRCODE = 'RTGRD';
  END IF;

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

  IF pg_catalog.to_regclass('public.production_corrections') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.production_corrections WHERE business_id::text LIKE ''9a1e5000-%''' INTO v_residue;
    IF v_residue <> 0 THEN
      RAISE EXCEPTION 'RTGRD state-018: residue in production_corrections (% rows)', v_residue USING ERRCODE = 'RTGRD';
    END IF;
  END IF;

  RAISE NOTICE 'S018_STATE=%', CASE v_found_018 WHEN 0 THEN 'absent' WHEN 14 THEN 'installed' ELSE 'partial' END;
END
$s018$;
