-- Y00_report_objects | the objects of 019 exist with the right owner, rights and triggers
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through the test runner';
END
$t$;

DO $t$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['public.get_report_watermark_v2(uuid)', 'public.get_production_cost_breakdown(uuid,date,date,bigint,bigint)'] LOOP
    ASSERT to_regprocedure(v_name) IS NOT NULL, v_name || ' is missing';
    ASSERT (SELECT p.prosecdef AND p.provolatile = 's' AND pg_get_userbyid(p.proowner) = 'postgres' AND p.proconfig = ARRAY['search_path=""']
            FROM pg_proc AS p WHERE p.oid = to_regprocedure(v_name)), v_name || ': owner or settings';
    ASSERT has_function_privilege('authenticated', v_name, 'EXECUTE') AND NOT has_function_privilege('anon', v_name, 'EXECUTE')
      AND NOT has_function_privilege('service_role', v_name, 'EXECUTE'), v_name || ': grants';
  END LOOP;
  ASSERT (SELECT p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres' AND p.proconfig @> ARRAY['search_path=""', 'lock_timeout=5s']
          FROM pg_proc AS p WHERE p.oid = to_regprocedure('public.number_production_event()')), 'number_production_event: owner or settings';
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    ASSERT NOT has_function_privilege(v_role, 'public.number_production_event()', 'EXECUTE'), 'number_production_event must be private';
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['production_report_counters', 'production_report_numbers'] LOOP
    ASSERT (SELECT c.relrowsecurity AND pg_get_userbyid(c.relowner) = 'postgres' FROM pg_class AS c WHERE c.oid = to_regclass('public.' || v_name)), v_name || ': RLS or owner';
    ASSERT NOT EXISTS (SELECT 1 FROM pg_policy AS y WHERE y.polrelid = to_regclass('public.' || v_name)), v_name || ': no policy';
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      ASSERT NOT has_table_privilege(v_role, 'public.' || v_name, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'), v_name || ': ' || v_role || ' has access';
    END LOOP;
  END LOOP;
  ASSERT (SELECT count(*) = 2 AND bool_and(t.tgenabled = 'O') FROM pg_trigger AS t
          WHERE t.tgrelid = to_regclass('public.production_report_numbers') AND t.tgname LIKE 'trg_prevent_%'), 'append-only triggers';
  ASSERT (SELECT string_agg(t.tgrelid::regclass::text || ' ' || t.tgname, ', ' ORDER BY t.tgname)
            = 'production_corrections trg_number_production_correction, production_reversals trg_number_production_reversal, production_runs trg_number_production_run'
            AND bool_and(t.tgenabled = 'O' AND NOT t.tgdeferrable)
          FROM pg_trigger AS t WHERE t.tgfoid = to_regprocedure('public.number_production_event()')), 'numbering triggers';
  -- The report function of 012 is still there, next to the new one.
  ASSERT has_function_privilege('authenticated', 'public.get_report_watermark(uuid)', 'EXECUTE'), 'the first report function must stay';
END
$t$;


RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE Y00_report_objects';
END
$t$;
