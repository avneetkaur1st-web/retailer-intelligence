-- =============================================================================
-- lib/fixtures.sql  -  synthetic Stage 9 test data (runner-included).
--
-- Runs as postgres INSIDE the runner's single test transaction (after
-- preamble.sql), so every row created here is rolled back by epilogue.sql.
-- Nothing in this file is ever committed. It is also validated by
-- check_sql_safety.py (single DO block, no transaction control).
--
-- All identifiers are deterministic, RFC-4122-shaped (version 4 / variant 8)
-- UUIDs in the 9a1e5000-0000-4000-8000-xxxxxxxxxxxx namespace:
--   U1 ...0101 retailer A   U2 ...0102 retailer B   U3 ...0103 investor
--   UX ...0199 (never created)
--   BA ...0201 (U1, active)  BB ...0202 (U2, active)  BX ...0203 (U1, archived)
--   P1 ...0301 TEST-RICE      stock 10.000  cost 40.00  price 55.00 (kg)
--   P2 ...0302 TEST-SOAP      stock  5.000  cost 18.50  price 25.00
--   P3 ...0303 TEST-OIL       stock  2.500  cost 120.00 price 149.99 (litre)
--   P4 ...0304 TEST-INACTIVE  stock  3.000  cost 10.00  price 15.00 (inactive)
--   P5 ...0305 TEST-EMPTY     stock  0.000  cost 5.00   price 9.00
--   PB ...0306 TEST-B-ITEM    stock 10.000  cost 5.00   price 8.00  (business BB)
--   PH1 ...0307 TEST-HIGH-1   stock 2000    cost 1.00   price 999999999.99
--   PH2 ...0308 TEST-HIGH-2   stock 2000    cost 1.00   price 999999999.99
--   PZ ...0399 (never created)
--   idempotency keys ...04xx (per test)
--   import batch ...0500; initial_import movements ...0501-0508
--
-- Users are created by inserting into auth.users; the existing
-- on_auth_user_created trigger (handle_new_user) creates their profiles.
-- If postgres cannot insert into auth.users this block fails, T00 fails, and
-- run_tests.sh stops. There is no automatic fallback.
-- =============================================================================

DO $fx$
DECLARE
  c_u1  constant uuid := '9a1e5000-0000-4000-8000-000000000101';
  c_u2  constant uuid := '9a1e5000-0000-4000-8000-000000000102';
  c_u3  constant uuid := '9a1e5000-0000-4000-8000-000000000103';
  c_ba  constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_bb  constant uuid := '9a1e5000-0000-4000-8000-000000000202';
  c_bx  constant uuid := '9a1e5000-0000-4000-8000-000000000203';
  c_p1  constant uuid := '9a1e5000-0000-4000-8000-000000000301';
  c_p2  constant uuid := '9a1e5000-0000-4000-8000-000000000302';
  c_p3  constant uuid := '9a1e5000-0000-4000-8000-000000000303';
  c_p4  constant uuid := '9a1e5000-0000-4000-8000-000000000304';
  c_p5  constant uuid := '9a1e5000-0000-4000-8000-000000000305';
  c_pb  constant uuid := '9a1e5000-0000-4000-8000-000000000306';
  c_ph1 constant uuid := '9a1e5000-0000-4000-8000-000000000307';
  c_ph2 constant uuid := '9a1e5000-0000-4000-8000-000000000308';
  c_batch constant uuid := '9a1e5000-0000-4000-8000-000000000500';
  v_batch_b uuid := c_batch;
  c_instance constant uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  -- ---- Harness gate: refuse to write anything unless lib/preamble.sql has
  -- opened the protected test transaction in THIS session. If the preamble is
  -- missing, edited or failed, these checks raise before any row is written,
  -- so nothing can be committed by autocommit.
  --   1. session default must be read-only (set by the preamble);
  --   2. this transaction must be READ WRITE (preamble's BEGIN READ WRITE);
  --   3. we must be inside an explicit transaction opened by an EARLIER
  --      statement: in autocommit now() = statement_timestamp();
  --   4. the transaction id recorded by the preamble must be this one.
  IF pg_catalog.current_setting('default_transaction_read_only') <> 'on'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.now() >= pg_catalog.statement_timestamp()
     OR COALESCE(pg_catalog.current_setting('rtest.harness_txid', true), '')
          IS DISTINCT FROM pg_catalog.txid_current()::text THEN
    RAISE EXCEPTION 'FIXTURE GATE: not inside the runner''s protected test transaction; refusing to create any data'
      USING ERRCODE = 'P0004';
  END IF;

  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'FIXTURE: must run as postgres (got %)', current_user USING ERRCODE = 'P0004';
  END IF;

  -- ---- Users (signup trigger creates profiles) ------------------------------
  INSERT INTO auth.users (
    id, instance_id, aud, role, email,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES
    (c_u1, c_instance, 'authenticated', 'authenticated', 'retailer-a@ri-stage9.example.test',
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"role":"retailer","full_name":"Test Retailer A"}'::jsonb, pg_catalog.now(), pg_catalog.now()),
    (c_u2, c_instance, 'authenticated', 'authenticated', 'retailer-b@ri-stage9.example.test',
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"role":"retailer","full_name":"Test Retailer B"}'::jsonb, pg_catalog.now(), pg_catalog.now()),
    (c_u3, c_instance, 'authenticated', 'authenticated', 'investor@ri-stage9.example.test',
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"role":"investor","full_name":"Test Investor"}'::jsonb, pg_catalog.now(), pg_catalog.now());

  IF (SELECT pg_catalog.count(*) FROM public.profiles AS pf WHERE pf.id IN (c_u1, c_u2, c_u3)) <> 3 THEN
    RAISE EXCEPTION 'FIXTURE: signup trigger did not create the 3 test profiles' USING ERRCODE = 'P0004';
  END IF;

  -- ---- Businesses (postgres may set owner and archive state directly) --------
  INSERT INTO public.businesses (
    id, owner_user_id, store_name, legal_name, owner_name, business_category,
    city, state, is_active, archived_at
  )
  VALUES
    (c_ba, c_u1, 'Test Store A', 'Test Store A Legal', 'Test Retailer A', 'fmcg_kirana',
     'Testville', 'Teststate', true, NULL),
    (c_bb, c_u2, 'Test Store B', 'Test Store B Legal', 'Test Retailer B', 'fmcg_kirana',
     'Testville', 'Teststate', true, NULL),
    (c_bx, c_u1, 'Test Archived Store', 'Test Archived Store Legal', 'Test Retailer A', 'fmcg_kirana',
     'Testville', 'Teststate', false, pg_catalog.now());

  -- ---- Products (postgres may initialise stock directly) ---------------------
  INSERT INTO public.products (
    id, business_id, sku, product_name, category, unit_label,
    unit_cost, selling_price, current_stock, is_active
  )
  VALUES
    (c_p1,  c_ba, 'TEST-RICE',     'Test Rice',          'Test Grocery', 'kg',    40.00,  55.00,         10.000,   true),
    (c_p2,  c_ba, 'TEST-SOAP',     'Test Soap',          'Test Grocery', 'units', 18.50,  25.00,          5.000,   true),
    (c_p3,  c_ba, 'TEST-OIL',      'Test Oil',           'Test Grocery', 'litre', 120.00, 149.99,         2.500,   true),
    (c_p4,  c_ba, 'TEST-INACTIVE', 'Test Inactive Item', 'Test Grocery', 'units', 10.00,  15.00,          3.000,   false),
    (c_p5,  c_ba, 'TEST-EMPTY',    'Test Empty Item',    'Test Grocery', 'units', 5.00,   9.00,           0.000,   true),
    (c_pb,  c_bb, 'TEST-B-ITEM',   'Test Store B Item',  'Test Grocery', 'units', 5.00,   8.00,          10.000,   true),
    (c_ph1, c_ba, 'TEST-HIGH-1',   'Test High Value 1',  'Test Grocery', 'units', 1.00,   999999999.99, 2000.000,  true),
    (c_ph2, c_ba, 'TEST-HIGH-2',   'Test High Value 2',  'Test Grocery', 'units', 1.00,   999999999.99, 2000.000,  true);

  -- A test against installed 014 needs real fixture batch headers. A pre-013
  -- fixture has its original historical references, with no audit fabrication.
  IF pg_catalog.to_regclass('public.inventory_import_batches') IS NOT NULL THEN
    v_batch_b := '9a1e5000-0000-4000-8000-000000000509';
    INSERT INTO public.inventory_import_batches (
      id, business_id, idempotency_key, request_fingerprint, existing_policy,
      item_count, added_count, updated_count, skipped_count, created_by
    ) VALUES
      (c_batch, c_ba, c_batch, repeat('a',64), 'skip', 7, 7, 0, 0, c_u1),
      (v_batch_b, c_bb, v_batch_b, repeat('b',64), 'skip', 1, 1, 0, 0, c_u2);
  END IF;

  -- ---- Opening stock history (mirrors import_inventory_batch: one
  --      initial_import movement per product with stock > 0) ------------------
  INSERT INTO public.inventory_movements (
    id, business_id, product_id, movement_type, quantity_delta,
    stock_before, stock_after, unit_cost_snapshot, reference_id, note, created_by
  )
  VALUES
    ('9a1e5000-0000-4000-8000-000000000501', c_ba, c_p1,  'initial_import',   10.000, 0,   10.000, 40.00,  c_batch, 'Test fixture initial import', c_u1),
    ('9a1e5000-0000-4000-8000-000000000502', c_ba, c_p2,  'initial_import',    5.000, 0,    5.000, 18.50,  c_batch, 'Test fixture initial import', c_u1),
    ('9a1e5000-0000-4000-8000-000000000503', c_ba, c_p3,  'initial_import',    2.500, 0,    2.500, 120.00, c_batch, 'Test fixture initial import', c_u1),
    ('9a1e5000-0000-4000-8000-000000000504', c_ba, c_p4,  'initial_import',    3.000, 0,    3.000, 10.00,  c_batch, 'Test fixture initial import', c_u1),
    ('9a1e5000-0000-4000-8000-000000000506', c_bb, c_pb,  'initial_import',   10.000, 0,   10.000, 5.00,   v_batch_b, 'Test fixture initial import', c_u2),
    ('9a1e5000-0000-4000-8000-000000000507', c_ba, c_ph1, 'initial_import', 2000.000, 0, 2000.000, 1.00,   c_batch, 'Test fixture initial import', c_u1),
    ('9a1e5000-0000-4000-8000-000000000508', c_ba, c_ph2, 'initial_import', 2000.000, 0, 2000.000, 1.00,   c_batch, 'Test fixture initial import', c_u1);

  RAISE NOTICE 'FIXTURES LOADED (rolled back at end of test)';
END
$fx$;
