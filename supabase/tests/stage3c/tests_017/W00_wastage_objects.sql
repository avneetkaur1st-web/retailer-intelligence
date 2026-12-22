-- W00_wastage_objects | objects, owners, settings and grants of 017 (runs first)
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
  FOREACH v_name IN ARRAY ARRAY['public.record_production_v2(uuid,uuid,numeric,jsonb,jsonb,numeric,text)',
      'public.record_production(uuid,uuid,numeric,jsonb,numeric,text)', 'public.reverse_production(uuid,uuid,text)'] LOOP
    ASSERT to_regprocedure(v_name) IS NOT NULL, v_name || ' is missing';
    ASSERT (SELECT p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres' AND p.proconfig @> ARRAY['search_path=""', 'lock_timeout=5s']
            FROM pg_proc AS p WHERE p.oid = to_regprocedure(v_name)), v_name || ': owner or settings';
    ASSERT has_function_privilege('authenticated', v_name, 'EXECUTE') AND NOT has_function_privilege('anon', v_name, 'EXECUTE')
      AND NOT has_function_privilege('service_role', v_name, 'EXECUTE'), v_name || ': grants';
  END LOOP;
  ASSERT (SELECT count(*) = 2 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('record_production', 'record_production_v2')), 'one version of each function';
  ASSERT (SELECT c.relrowsecurity AND pg_get_userbyid(c.relowner) = 'postgres' FROM pg_class AS c WHERE c.oid = to_regclass('public.production_run_wastage')), 'RLS or owner';
  ASSERT (SELECT count(*) = 1 FROM pg_policy AS y WHERE y.polrelid = to_regclass('public.production_run_wastage')), 'one policy';
  ASSERT (SELECT count(*) = 2 AND bool_and(t.tgenabled = 'O') FROM pg_trigger AS t
          WHERE t.tgrelid = to_regclass('public.production_run_wastage') AND t.tgname LIKE 'trg_prevent_%'), 'append-only triggers';
  FOREACH v_role IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
    ASSERT has_table_privilege(v_role, 'public.production_run_wastage', 'SELECT')
      AND NOT has_table_privilege(v_role, 'public.production_run_wastage', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'), v_role || ' must only read';
  END LOOP;
  ASSERT NOT has_table_privilege('anon', 'public.production_run_wastage', 'SELECT, INSERT, UPDATE, DELETE'), 'anon has access';
  ASSERT (SELECT i.indisunique AND i.indnkeyatts = 3 FROM pg_index AS i WHERE i.indexrelid = to_regclass('public.idx_inventory_movements_production_unique')), 'one movement per run, product and type';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE W00_wastage_objects';
END
$t$;
