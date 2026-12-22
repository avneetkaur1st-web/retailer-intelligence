-- support/state_017.sql - PINNED, READ-ONLY. Follows state_3c.sql when that reports "installed"
-- (013 to 016), in its own session. Checks the server identity, then reports whether the
-- object NAMES of migration 017 are absent, installed or partial, and looks for test rows.
-- The definitions behind the names are compared by T04 (attestation_017.py).
SET SESSION default_transaction_read_only = on;
SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;

DO $s017$
DECLARE
  v_actual text;
  v_found_017 integer;
  v_residue bigint;
BEGIN
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM '7719508020808222182'
     OR v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid') THEN
    RAISE EXCEPTION 'RTGRD state-017: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.current_setting('transaction_read_only') <> 'on' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD state-017: must run read-only as postgres' USING ERRCODE = 'RTGRD';
  END IF;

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

  IF pg_catalog.to_regclass('public.production_run_wastage') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.production_run_wastage WHERE business_id::text LIKE ''9a1e5000-%''' INTO v_residue;
    IF v_residue <> 0 THEN
      RAISE EXCEPTION 'RTGRD state-017: residue in production_run_wastage (% rows)', v_residue USING ERRCODE = 'RTGRD';
    END IF;
  END IF;

  RAISE NOTICE 'S017_STATE=%', CASE v_found_017 WHEN 0 THEN 'absent' WHEN 6 THEN 'installed' ELSE 'partial' END;
END
$s017$;
