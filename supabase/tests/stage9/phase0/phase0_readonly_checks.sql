-- =============================================================================
-- phase0/phase0_readonly_checks.sql  -  READ-ONLY preflight for Stage 9 tests.
--
-- Target: ri-stage9-test (wpqhaudrhvbulfejmvkk) ONLY. Never the live project.
-- Modifies nothing: session default read-only + READ ONLY transaction + ROLLBACK,
-- and the body is a single SELECT.
--
-- Run with:   ./run_tests.sh phase0   (file is SHA-256 pinned by the runner)
-- Or paste ONLY the SELECT statement (between the markers) into the Supabase
-- SQL Editor of the TEST project; it returns one table. P34 (server identity)
-- needs the runner.
--
-- result column: OK = matches expectation, MISMATCH = investigate before any
-- test run, INFO = recorded for review (no fixed expectation).
--
-- Expected function fingerprints (md5 of prosrc) come from the earlier verified
-- reconciliation of the test project (first 8 hex chars) and, for auth.uid(),
-- from the recovered live schema dump (full md5). The auth.uid() row tells us
-- whether the TEST project's Supabase-managed auth.uid() matches the version
-- the test design relies on.
-- =============================================================================

SET SESSION default_transaction_read_only = on;
BEGIN READ ONLY;

-- ---- SELECT START (safe to paste alone into the SQL Editor) ----------------
SELECT check_id, description, expected, actual,
       CASE WHEN ok IS NULL THEN 'INFO' WHEN ok THEN 'OK' ELSE 'MISMATCH' END AS result
FROM (
  SELECT 'P01' AS check_id, 'connected role' AS description,
         'postgres' AS expected, current_user::text AS actual,
         (current_user = 'postgres') AS ok
  UNION ALL
  SELECT 'P02', 'server major version', '17',
         split_part(current_setting('server_version'), '.', 1),
         split_part(current_setting('server_version'), '.', 1) = '17'
  UNION ALL
  SELECT 'P03', 'transaction is read-only (this check itself)', 'on',
         current_setting('transaction_read_only'),
         current_setting('transaction_read_only') = 'on'
  UNION ALL
  SELECT 'P04', 'postgres can SET ROLE authenticated', 'true',
         pg_has_role('postgres', 'authenticated', 'MEMBER')::text,
         pg_has_role('postgres', 'authenticated', 'MEMBER')
  UNION ALL
  SELECT 'P05', 'postgres can SET ROLE anon', 'true',
         pg_has_role('postgres', 'anon', 'MEMBER')::text,
         pg_has_role('postgres', 'anon', 'MEMBER')
  UNION ALL
  SELECT 'P06', 'postgres can SET ROLE service_role', 'true',
         pg_has_role('postgres', 'service_role', 'MEMBER')::text,
         pg_has_role('postgres', 'service_role', 'MEMBER')
  UNION ALL
  SELECT 'P07', 'postgres has BYPASSRLS (auth.users has RLS and no policies)', 'true',
         r.rolbypassrls::text, r.rolbypassrls
  FROM pg_roles AS r WHERE r.rolname = 'postgres'
  UNION ALL
  SELECT 'P08', 'service_role has BYPASSRLS (used by F09)', 'true',
         r.rolbypassrls::text, r.rolbypassrls
  FROM pg_roles AS r WHERE r.rolname = 'service_role'
  UNION ALL
  SELECT 'P09', 'postgres INSERT privilege on auth.users', 'true',
         has_table_privilege('postgres', 'auth.users', 'INSERT')::text,
         has_table_privilege('postgres', 'auth.users', 'INSERT')
  UNION ALL
  SELECT 'P10', 'postgres SELECT privilege on auth.users', 'true',
         has_table_privilege('postgres', 'auth.users', 'SELECT')::text,
         has_table_privilege('postgres', 'auth.users', 'SELECT')
  UNION ALL
  SELECT 'P11', 'auth.users owner / RLS enabled / RLS forced / policy count', 'INFO',
         format('owner=%s rls=%s force=%s policies=%s',
                pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity,
                (SELECT count(*) FROM pg_policy AS po WHERE po.polrelid = c.oid)),
         NULL::boolean
  FROM pg_class AS c WHERE c.oid = 'auth.users'::regclass
  UNION ALL
  SELECT 'P12', 'triggers on auth.users (name:enabled)',
         'on_auth_user_contact_updated:O,on_auth_user_created:O',
         COALESCE((SELECT string_agg(t.tgname::text || ':' || t.tgenabled::text, ',' ORDER BY t.tgname)
                   FROM pg_trigger AS t
                   WHERE t.tgrelid = 'auth.users'::regclass AND NOT t.tgisinternal), '<none>'),
         COALESCE((SELECT string_agg(t.tgname::text || ':' || t.tgenabled::text, ',' ORDER BY t.tgname)
                   FROM pg_trigger AS t
                   WHERE t.tgrelid = 'auth.users'::regclass AND NOT t.tgisinternal), '<none>')
           = 'on_auth_user_contact_updated:O,on_auth_user_created:O'
  UNION ALL
  SELECT 'P13', 'auth.users NOT NULL columns without default (fixtures supply only id)', 'id',
         COALESCE((SELECT string_agg(a.attname::text, ',' ORDER BY a.attnum)
                   FROM pg_attribute AS a
                   WHERE a.attrelid = 'auth.users'::regclass AND a.attnum > 0
                     AND NOT a.attisdropped AND a.attnotnull AND NOT a.atthasdef
                     AND a.attgenerated = '' AND a.attidentity = ''), '<none>'),
         COALESCE((SELECT string_agg(a.attname::text, ',' ORDER BY a.attnum)
                   FROM pg_attribute AS a
                   WHERE a.attrelid = 'auth.users'::regclass AND a.attnum > 0
                     AND NOT a.attisdropped AND a.attnotnull AND NOT a.atthasdef
                     AND a.attgenerated = '' AND a.attidentity = ''), '<none>') = 'id'
  UNION ALL
  SELECT 'P14', 'auth.users CHECK constraints', 'INFO',
         COALESCE((SELECT string_agg(co.conname::text, ',' ORDER BY co.conname)
                   FROM pg_constraint AS co
                   WHERE co.conrelid = 'auth.users'::regclass AND co.contype = 'c'), '<none>'),
         NULL::boolean
  UNION ALL
  SELECT 'P15', 'auth.uid() body md5 (recovered live definition)', 'cdef18c69c4f4cbbced2eaf81e628b49',
         md5(p.prosrc), md5(p.prosrc) = 'cdef18c69c4f4cbbced2eaf81e628b49'
  FROM pg_proc AS p WHERE p.oid = 'auth.uid()'::regprocedure
  UNION ALL
  SELECT 'P16', 'handle_new_user() body md5 prefix', '835aee5f',
         left(md5(p.prosrc), 8), left(md5(p.prosrc), 8) = '835aee5f'
  FROM pg_proc AS p WHERE p.oid = 'public.handle_new_user()'::regprocedure
  UNION ALL
  SELECT 'P17', 'record_sale() body md5 prefix', 'e03fb182',
         left(md5(p.prosrc), 8), left(md5(p.prosrc), 8) = 'e03fb182'
  FROM pg_proc AS p
  WHERE p.oid = 'public.record_sale(uuid,uuid,text,jsonb,text,text,text)'::regprocedure
  UNION ALL
  SELECT 'P18', 'is_retailer() body md5 prefix', 'e418b8da',
         left(md5(p.prosrc), 8), left(md5(p.prosrc), 8) = 'e418b8da'
  FROM pg_proc AS p WHERE p.oid = 'public.is_retailer()'::regprocedure
  UNION ALL
  SELECT 'P19', 'is_business_owner() body md5 prefix', 'c13396a3',
         left(md5(p.prosrc), 8), left(md5(p.prosrc), 8) = 'c13396a3'
  FROM pg_proc AS p WHERE p.oid = 'public.is_business_owner(uuid)'::regprocedure
  UNION ALL
  SELECT 'P20', 'current_user_role() body md5 prefix', '63a2a739',
         left(md5(p.prosrc), 8), left(md5(p.prosrc), 8) = '63a2a739'
  FROM pg_proc AS p WHERE p.oid = 'public.current_user_role()'::regprocedure
  UNION ALL
  SELECT 'P21', 'authenticated may use plpgsql (DO blocks)', 'true',
         has_language_privilege('authenticated', 'plpgsql', 'USAGE')::text,
         has_language_privilege('authenticated', 'plpgsql', 'USAGE')
  UNION ALL
  SELECT 'P22', 'anon may use plpgsql (DO blocks)', 'true',
         has_language_privilege('anon', 'plpgsql', 'USAGE')::text,
         has_language_privilege('anon', 'plpgsql', 'USAGE')
  UNION ALL
  SELECT 'P23', 'service_role may use plpgsql (DO blocks)', 'true',
         has_language_privilege('service_role', 'plpgsql', 'USAGE')::text,
         has_language_privilege('service_role', 'plpgsql', 'USAGE')
  UNION ALL
  SELECT 'P24', 'anon / authenticated / service_role USAGE on schema public', 'true,true,true',
         concat_ws(',', has_schema_privilege('anon', 'public', 'USAGE'),
                        has_schema_privilege('authenticated', 'public', 'USAGE'),
                        has_schema_privilege('service_role', 'public', 'USAGE')),
         has_schema_privilege('anon', 'public', 'USAGE')
           AND has_schema_privilege('authenticated', 'public', 'USAGE')
           AND has_schema_privilege('service_role', 'public', 'USAGE')
  UNION ALL
  SELECT 'P25', 'authenticated EXECUTE on auth.uid()', 'true',
         has_function_privilege('authenticated', 'auth.uid()', 'EXECUTE')::text,
         has_function_privilege('authenticated', 'auth.uid()', 'EXECUTE')
  UNION ALL
  SELECT 'P26', 'record_sale EXECUTE: authenticated / anon / service_role', 'true,false,false',
         -- Display only: explicit ::text casts render true/false (not t/f).
         concat_ws(',',
           has_function_privilege('authenticated', 'public.record_sale(uuid,uuid,text,jsonb,text,text,text)', 'EXECUTE')::text,
           has_function_privilege('anon', 'public.record_sale(uuid,uuid,text,jsonb,text,text,text)', 'EXECUTE')::text,
           has_function_privilege('service_role', 'public.record_sale(uuid,uuid,text,jsonb,text,text,text)', 'EXECUTE')::text),
         -- Assertion: pure boolean logic, no text formatting involved.
         has_function_privilege('authenticated', 'public.record_sale(uuid,uuid,text,jsonb,text,text,text)', 'EXECUTE')
           AND NOT has_function_privilege('anon', 'public.record_sale(uuid,uuid,text,jsonb,text,text,text)', 'EXECUTE')
           AND NOT has_function_privilege('service_role', 'public.record_sale(uuid,uuid,text,jsonb,text,text,text)', 'EXECUTE')
  UNION ALL
  SELECT 'P27', 'postgres TEMP privilege (commit tripwire uses temp tables)', 'true',
         has_database_privilege('postgres', current_database(), 'TEMP')::text,
         has_database_privilege('postgres', current_database(), 'TEMP')
  UNION ALL
  SELECT 'P28', 'one-active-business-per-owner index present', 'true',
         (to_regclass('public.idx_businesses_active_owner_unique') IS NOT NULL)::text,
         to_regclass('public.idx_businesses_active_owner_unique') IS NOT NULL
  UNION ALL
  SELECT 'P29', 'synthetic namespace 9a1e5000-... unused (users+profiles+businesses+products)', '0',
         ((SELECT count(*) FROM auth.users AS u
            WHERE u.id::text LIKE '9a1e5000-%' OR u.email LIKE '%@ri-stage9.example.test')
          + (SELECT count(*) FROM public.profiles AS pf WHERE pf.id::text LIKE '9a1e5000-%')
          + (SELECT count(*) FROM public.businesses AS b WHERE b.id::text LIKE '9a1e5000-%')
          + (SELECT count(*) FROM public.products AS pr WHERE pr.id::text LIKE '9a1e5000-%'))::text,
         ((SELECT count(*) FROM auth.users AS u
            WHERE u.id::text LIKE '9a1e5000-%' OR u.email LIKE '%@ri-stage9.example.test')
          + (SELECT count(*) FROM public.profiles AS pf WHERE pf.id::text LIKE '9a1e5000-%')
          + (SELECT count(*) FROM public.businesses AS b WHERE b.id::text LIKE '9a1e5000-%')
          + (SELECT count(*) FROM public.products AS pr WHERE pr.id::text LIKE '9a1e5000-%')) = 0
  UNION ALL
  SELECT 'P30', 'Stage 9 row counts sales/sale_items/counters', '0/0/0',
         concat_ws('/', (SELECT count(*) FROM public.sales),
                        (SELECT count(*) FROM public.sale_items),
                        (SELECT count(*) FROM public.business_invoice_counters)),
         concat_ws('/', (SELECT count(*) FROM public.sales),
                        (SELECT count(*) FROM public.sale_items),
                        (SELECT count(*) FROM public.business_invoice_counters)) = '0/0/0'
  UNION ALL
  SELECT 'P31', 'role-level settings (not applied by SET ROLE)', 'INFO',
         COALESCE((SELECT string_agg(r.rolname::text || '=' || COALESCE(array_to_string(r.rolconfig, ';'), '-'), ' | '
                                     ORDER BY r.rolname)
                   FROM pg_roles AS r
                   WHERE r.rolname IN ('postgres', 'authenticated', 'anon', 'service_role')), '<none>'),
         NULL::boolean
  UNION ALL
  SELECT 'P32', 'client_min_messages / max_prepared_transactions / statement_timeout', 'INFO',
         concat_ws(' / ', current_setting('client_min_messages'),
                          current_setting('max_prepared_transactions'),
                          current_setting('statement_timeout')),
         NULL::boolean
  UNION ALL
  SELECT 'P33', 'cross-connection extensions installed (dblink, postgres_fdw)', 'INFO',
         COALESCE((SELECT string_agg(e.extname::text, ',' ORDER BY e.extname)
                   FROM pg_extension AS e WHERE e.extname IN ('dblink', 'postgres_fdw')), '<none>'),
         NULL::boolean
) AS checks
ORDER BY check_id;
-- ---- SELECT END -------------------------------------------------------------

-- ---- P34 SERVER IDENTITY (runner only; needs -v rt_expected_sysid=...) -------
-- Run separately so that a permission problem here cannot hide P01-P33.
-- The runner passes the pinned value from expected_server_identity.txt, or the
-- word UNSET before it has been pinned. If pg_control_system() is not readable
-- this statement fails and the runner cannot be used (fail closed).
SELECT 'P34' AS check_id,
       'server system identifier (pin this in expected_server_identity.txt)' AS description,
       :'rt_expected_sysid' AS expected,
       c.system_identifier::text AS actual,
       CASE WHEN :'rt_expected_sysid' = 'UNSET' THEN 'INFO'
            WHEN c.system_identifier::text = :'rt_expected_sysid' THEN 'OK'
            ELSE 'MISMATCH' END AS result
FROM pg_catalog.pg_control_system() AS c;

ROLLBACK;
