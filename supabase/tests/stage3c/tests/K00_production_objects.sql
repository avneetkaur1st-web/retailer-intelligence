-- K00_production_objects | objects, owners, settings and grants of 016 (runs first)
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
  FOREACH v_name IN ARRAY ARRAY['public.save_product_recipe(uuid,numeric,jsonb)',
      'public.record_production(uuid,uuid,numeric,jsonb,numeric,text)', 'public.reverse_production(uuid,uuid,text)'] LOOP
    ASSERT to_regprocedure(v_name) IS NOT NULL, v_name || ' is missing';
    ASSERT (SELECT p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres' AND p.proconfig @> ARRAY['search_path=""', 'lock_timeout=5s']
            FROM pg_proc AS p WHERE p.oid = to_regprocedure(v_name)), v_name || ': owner or settings';
    ASSERT has_function_privilege('authenticated', v_name, 'EXECUTE') AND NOT has_function_privilege('anon', v_name, 'EXECUTE')
      AND NOT has_function_privilege('service_role', v_name, 'EXECUTE'), v_name || ': grants';
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['public.production_run_result(uuid,boolean)', 'public.production_reversal_result(uuid,boolean)',
      'public.check_production_movements()', 'public.check_production_cost_history()', 'public.prevent_production_line_mutation()',
      'public.guard_inventory_movement_insert()'] LOOP
    ASSERT (SELECT pg_get_userbyid(p.proowner) = 'postgres' AND p.proconfig @> ARRAY['search_path=""']
            FROM pg_proc AS p WHERE p.oid = to_regprocedure(v_name)), v_name || ': missing, owner or settings';
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      ASSERT NOT has_function_privilege(v_role, v_name, 'EXECUTE'), v_name || ': ' || v_role || ' may not run it';
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['product_recipes', 'product_recipe_materials', 'production_runs', 'production_run_materials', 'production_reversals'] LOOP
    ASSERT (SELECT c.relrowsecurity AND pg_get_userbyid(c.relowner) = 'postgres' FROM pg_class AS c WHERE c.oid = to_regclass('public.' || v_name)), v_name || ': RLS or owner';
    ASSERT (SELECT count(*) = 1 FROM pg_policy AS y WHERE y.polrelid = to_regclass('public.' || v_name)), v_name || ': one policy';
    ASSERT (SELECT count(*) = 2 AND bool_and(t.tgenabled = 'O') FROM pg_trigger AS t
            WHERE t.tgrelid = to_regclass('public.' || v_name) AND t.tgname LIKE 'trg_prevent_%'), v_name || ': append-only triggers';
    FOREACH v_role IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
      ASSERT has_table_privilege(v_role, 'public.' || v_name, 'SELECT')
        AND NOT has_table_privilege(v_role, 'public.' || v_name, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'), v_name || ': ' || v_role || ' must only read';
    END LOOP;
    ASSERT NOT has_table_privilege('anon', 'public.' || v_name, 'SELECT, INSERT, UPDATE, DELETE'), v_name || ': anon has access';
  END LOOP;
  ASSERT (SELECT count(*) = 3 AND bool_and(t.tgdeferrable AND t.tginitdeferred AND t.tgenabled = 'O') FROM pg_trigger AS t
          WHERE t.tgname IN ('production_run_complete', 'production_reversal_complete', 'production_cost_history_matches')), 'checks at COMMIT';
  ASSERT (SELECT count(*) = 2 AND bool_and(i.indisunique) FROM pg_index AS i WHERE i.indexrelid IN
          (to_regclass('public.idx_inventory_movements_production_unique'), to_regclass('public.idx_cost_change_production'))), 'unique production indexes';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE K00_production_objects';
END
$t$;
