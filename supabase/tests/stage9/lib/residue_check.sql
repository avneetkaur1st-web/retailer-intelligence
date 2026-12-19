-- =============================================================================
-- lib/residue_check.sql  -  RUNNER-OWNED, SHA-256 PINNED in run_tests.sh. READ-ONLY.
--
-- run_tests.sh runs this file in its OWN psql session (never chained after a
-- test), after EVERY test whatever its result, and once more on every exit
-- path of a run (normal end, failure, guard stop, Ctrl-C). It proves that no
-- synthetic row from the 9a1e5000-... namespace exists on the pinned test
-- server. It runs only in READ ONLY transactions and modifies nothing.
--
-- Required psql variable:  -v rt_expected_sysid=<pinned system identifier>
--
-- It refuses to report "clean" unless:
--   * the server is the pinned test project (system identifier),
--   * the current role is postgres AND has BYPASSRLS (so row security cannot
--     hide rows from the counts),
--   * the transaction is read-only.
-- =============================================================================

SET SESSION default_transaction_read_only = on;

SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;

DO $rt_res$
DECLARE
  v_expected text := COALESCE(pg_catalog.current_setting('rtguard.expected_sysid', true), '');
  v_actual text;
  v_users bigint;
  v_profiles bigint;
  v_businesses bigint;
  v_products bigint;
  v_movements bigint;
  v_sales bigint;
  v_items bigint;
  v_counters bigint;
  v_reorder bigint;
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

  SELECT pg_catalog.count(*) INTO v_users FROM auth.users AS u
    WHERE u.id::text LIKE '9a1e5000-%' OR u.email LIKE '%@ri-stage9.example.test';
  SELECT pg_catalog.count(*) INTO v_profiles FROM public.profiles AS p
    WHERE p.id::text LIKE '9a1e5000-%' OR p.email LIKE '%@ri-stage9.example.test';
  SELECT pg_catalog.count(*) INTO v_businesses FROM public.businesses AS b
    WHERE b.id::text LIKE '9a1e5000-%' OR b.owner_user_id::text LIKE '9a1e5000-%';
  SELECT pg_catalog.count(*) INTO v_products FROM public.products AS pr
    WHERE pr.id::text LIKE '9a1e5000-%' OR pr.business_id::text LIKE '9a1e5000-%';
  SELECT pg_catalog.count(*) INTO v_movements FROM public.inventory_movements AS m
    WHERE m.id::text LIKE '9a1e5000-%' OR m.business_id::text LIKE '9a1e5000-%'
       OR m.product_id::text LIKE '9a1e5000-%' OR m.created_by::text LIKE '9a1e5000-%';
  SELECT pg_catalog.count(*) INTO v_sales FROM public.sales AS s
    WHERE s.id::text LIKE '9a1e5000-%' OR s.business_id::text LIKE '9a1e5000-%'
       OR s.created_by::text LIKE '9a1e5000-%' OR s.idempotency_key::text LIKE '9a1e5000-%';
  SELECT pg_catalog.count(*) INTO v_items FROM public.sale_items AS si
    WHERE si.business_id::text LIKE '9a1e5000-%' OR si.product_id::text LIKE '9a1e5000-%';
  SELECT pg_catalog.count(*) INTO v_counters FROM public.business_invoice_counters AS ic
    WHERE ic.business_id::text LIKE '9a1e5000-%';
  SELECT pg_catalog.count(*) INTO v_reorder FROM public.reorder_queue_items AS q
    WHERE q.business_id::text LIKE '9a1e5000-%' OR q.product_id::text LIKE '9a1e5000-%';

  IF v_users + v_profiles + v_businesses + v_products + v_movements + v_sales + v_items
     + v_counters + v_reorder <> 0 THEN
    RAISE EXCEPTION 'RTGRD residue found: users=% profiles=% businesses=% products=% movements=% sales=% sale_items=% counters=% reorder_queue=%',
      v_users, v_profiles, v_businesses, v_products, v_movements, v_sales, v_items, v_counters, v_reorder
      USING ERRCODE = 'RTGRD';
  END IF;

  RAISE NOTICE 'RT_CLEAN no synthetic rows remain';
END
$rt_res$;
