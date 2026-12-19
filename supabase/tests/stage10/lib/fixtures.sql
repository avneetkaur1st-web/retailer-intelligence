-- =============================================================================
-- lib/fixtures.sql  -  synthetic Stage 10 test data (runner-included).
--
-- Runs as postgres INSIDE the runner's single test transaction (after
-- preamble.sql and, in draft mode, after the migration 005 draft body), so
-- every row created here is rolled back by epilogue.sql. Nothing in this file
-- is ever committed. It is validated by the unmodified Stage 9 checker
-- (../stage9/check_sql_safety.py): one DO block, no transaction control.
--
-- Stage 10 namespace (distinct from Stage 9 9a1e5000-... and Phase 7 9a1e7...):
--   9a1e5100-0000-4000-8000-xxxxxxxxxxxx, emails @ri-stage10.example.test
--   U1 ...0101 retailer A (owns BA and archived BX)
--   U2 ...0102 retailer B (owns BB)
--   U3 ...0103 investor
--   U4 ...0104 retailer P (owns no business; used by G7 foreign-key tests)
--   UX ...0199 (never created)
--   BA ...0201 (U1, active)  BB ...0202 (U2, active)  BX ...0203 (U1, archived)
-- Later checkpoints add Stage 10 rows (employees, payroll, ...) in their own
-- test files or in reviewed additions to this file, always in this namespace.
--
-- Users are created by inserting into auth.users; the existing
-- on_auth_user_created trigger (handle_new_user) creates their profiles, as in
-- the Stage 9 fixtures. There is no Auth Admin API use and no fallback.
-- =============================================================================

DO $fx$
DECLARE
  c_u1 constant uuid := '9a1e5100-0000-4000-8000-000000000101';
  c_u2 constant uuid := '9a1e5100-0000-4000-8000-000000000102';
  c_u3 constant uuid := '9a1e5100-0000-4000-8000-000000000103';
  c_u4 constant uuid := '9a1e5100-0000-4000-8000-000000000104';
  c_ba constant uuid := '9a1e5100-0000-4000-8000-000000000201';
  c_bb constant uuid := '9a1e5100-0000-4000-8000-000000000202';
  c_bx constant uuid := '9a1e5100-0000-4000-8000-000000000203';
  c_instance constant uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  -- ---- Harness gate: refuse to write anything unless lib/preamble.sql has
  -- opened the protected test transaction in THIS session.
  --   1. session default must be read-only (set by the preamble);
  --   2. this transaction must be READ WRITE (preamble's BEGIN READ WRITE);
  --   3. we must be inside an explicit transaction opened by an EARLIER
  --      statement: in autocommit now() = statement_timestamp();
  --   4. the transaction id recorded by the preamble must be this one;
  --   5. the Stage 10 preamble must have recorded its mode.
  IF pg_catalog.current_setting('default_transaction_read_only') <> 'on'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.now() >= pg_catalog.statement_timestamp()
     OR COALESCE(pg_catalog.current_setting('rtest.harness_txid', true), '')
          IS DISTINCT FROM pg_catalog.txid_current()::text
     OR COALESCE(pg_catalog.current_setting('rtest.stage10_mode', true), '') NOT IN ('baseline', 'draft') THEN
    RAISE EXCEPTION 'FIXTURE GATE: not inside the Stage 10 runner''s protected test transaction; refusing to create any data'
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
    (c_u1, c_instance, 'authenticated', 'authenticated', 'retailer-a@ri-stage10.example.test',
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"role":"retailer","full_name":"Stage10 Retailer A"}'::jsonb, pg_catalog.now(), pg_catalog.now()),
    (c_u2, c_instance, 'authenticated', 'authenticated', 'retailer-b@ri-stage10.example.test',
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"role":"retailer","full_name":"Stage10 Retailer B"}'::jsonb, pg_catalog.now(), pg_catalog.now()),
    (c_u3, c_instance, 'authenticated', 'authenticated', 'investor@ri-stage10.example.test',
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"role":"investor","full_name":"Stage10 Investor"}'::jsonb, pg_catalog.now(), pg_catalog.now()),
    (c_u4, c_instance, 'authenticated', 'authenticated', 'retailer-p@ri-stage10.example.test',
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"role":"retailer","full_name":"Stage10 Retailer P"}'::jsonb, pg_catalog.now(), pg_catalog.now());

  IF (SELECT pg_catalog.count(*) FROM public.profiles AS pf WHERE pf.id IN (c_u1, c_u2, c_u3, c_u4)) <> 4 THEN
    RAISE EXCEPTION 'FIXTURE: signup trigger did not create the 4 test profiles' USING ERRCODE = 'P0004';
  END IF;

  -- ---- Businesses (postgres may set owner and archive state directly) --------
  INSERT INTO public.businesses (
    id, owner_user_id, store_name, legal_name, owner_name, business_category,
    city, state, is_active, archived_at
  )
  VALUES
    (c_ba, c_u1, 'Stage10 Store A', 'Stage10 Store A Legal', 'Stage10 Retailer A', 'fmcg_kirana',
     'Testville', 'Teststate', true, NULL),
    (c_bb, c_u2, 'Stage10 Store B', 'Stage10 Store B Legal', 'Stage10 Retailer B', 'fmcg_kirana',
     'Testville', 'Teststate', true, NULL),
    (c_bx, c_u1, 'Stage10 Archived Store', 'Stage10 Archived Store Legal', 'Stage10 Retailer A', 'fmcg_kirana',
     'Testville', 'Teststate', false, pg_catalog.now());

  RAISE NOTICE 'STAGE10 FIXTURES LOADED (rolled back at end of test)';
END
$fx$;
