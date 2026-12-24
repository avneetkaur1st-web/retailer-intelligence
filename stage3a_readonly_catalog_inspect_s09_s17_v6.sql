-- =============================================================================
-- Stage 3A Preflight — S09-S17 Standalone Fail-Closed Read-Only Catalog Inspection (v6)
-- Target: ri-stage9-test (wpqhaudrhvbulfejmvkk) ONLY. NEVER live.
--
-- No execution command is provided. This artifact is for offline review only.
-- Any future execution requires separate explicit approval and a fresh operator
-- review of target identity, connection parameters, and the exact file path.
--
-- Connection identity & TLS notes:
--   * Approved target project ref: wpqhaudrhvbulfejmvkk (live ref
--     fsodvvnifhnnsdkblvhf is explicitly refused).
--   * Supports BOTH approved connection methods from the frozen Stage 9/10
--     runners (stage9/run_tests.sh, stage10/run_tests.sh):
--       1. Direct:         HOST = db.wpqhaudrhvbulfejmvkk.supabase.co
--                          USER = postgres
--       2. Session Pooler: HOST ~ ^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$
--                          USER = postgres.wpqhaudrhvbulfejmvkk
--   * psql must be invoked with -X (disabling ~/.psqlrc) and -v ON_ERROR_STOP=1
--     so built-in connection variables HOST and USER reflect PQhost()/PQuser().
--   * Server-side SSL limits (pg_catalog.pg_stat_ssl):
--       - On a DIRECT connection, pg_stat_ssl.ssl reflects the client-to-PG TLS
--         socket; the gate fails closed (RTGRD) if ssl IS DISTINCT FROM true.
--       - On a SUPAVISOR SESSION POOLER connection, Supavisor terminates client
--         TLS and pg_stat_ssl reflects only the internal pooler-to-PG backend
--         hop (which may be false unless "Enforce SSL" is enabled on the tenant).
--         Pooler mode records pg_stat_ssl factually in NOTICE and S00A without
--         falsely aborting.
--       - In ALL modes, server-side pg_stat_ssl CANNOT prove client-side CA or
--         hostname verification (PGSSLMODE=verify-full + PGSSLROOTCERT); those
--         MUST be enforced externally by connection_guard() / libpq environment.
--   * Authoritative cluster identity anchor:
--       pg_catalog.pg_control_system().system_identifier = 7719508020808222182.
--
-- Properties:
--   * Strictly read-only: session default_transaction_read_only = on,
--     explicit BEGIN READ ONLY transaction, statement_timeout = 15s, ROLLBACK.
--   * Fail-closed identity gate runs BEFORE all catalog inspection queries.
--   * All nullable comparisons use IS DISTINCT FROM (zero <> or != in file).
--   * Zero writes, zero migrations, zero DDL, zero psql meta-commands.
--   * S09-S17 cover Phase 3A migrations 013-014 and explicitly exclude 015-019.
--   * Missing objects are reported as absent; no migration state is assumed.
--   * Offline static review only; this file has NOT been parsed or executed by PostgreSQL.
-- =============================================================================

SET SESSION default_transaction_read_only = on;
SET SESSION client_min_messages = notice;

SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false)
  AS expected_sysid_loaded;

-- HOST and USER are built-in psql connection variables initialized from libpq
-- PQhost()/PQuser() on connect (requires psql -X -v ON_ERROR_STOP=1).
-- If any variable is unavailable, psql substitution fails and ON_ERROR_STOP
-- halts execution before BEGIN READ ONLY.
SELECT pg_catalog.set_config('rtguard.expected_project_ref', :'rt_expected_project_ref', false)
         AS expected_project_ref_loaded,
       pg_catalog.set_config('rtguard.actual_connection_host', :'HOST', false)
         AS actual_connection_host_loaded,
       pg_catalog.set_config('rtguard.actual_connection_user', :'USER', false)
         AS actual_connection_user_loaded;

BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';

-- -----------------------------------------------------------------------------
-- 0. FAIL-CLOSED IDENTITY & READ-ONLY GATE (executes BEFORE all catalog queries)
-- -----------------------------------------------------------------------------
DO $gate$
DECLARE
  v_expected        text := pg_catalog.current_setting('rtguard.expected_sysid', true);
  v_actual          text;
  v_project_ref     text := pg_catalog.current_setting('rtguard.expected_project_ref', true);
  v_connection_host text := pg_catalog.current_setting('rtguard.actual_connection_host', true);
  v_connection_user text := pg_catalog.current_setting('rtguard.actual_connection_user', true);
  v_direct_host     text;
  v_pooler_user     text;
  v_conn_mode       text;
  v_ro              text := pg_catalog.current_setting('transaction_read_only', true);
  v_db              text := pg_catalog.current_database();
  v_bypassrls       boolean;
  v_ssl_active      boolean;
  v_ssl_version     text;
BEGIN
  IF v_ro IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'RTGRD gate: transaction_read_only is %, expected on',
      COALESCE(v_ro, '<NULL>')
      USING ERRCODE = 'RTGRD';
  END IF;

  IF v_expected IS NULL
     OR v_expected !~ '^[0-9]{10,20}$'
     OR v_expected IS DISTINCT FROM '7719508020808222182' THEN
    RAISE EXCEPTION 'RTGRD gate: invalid or unexpected rt_expected_sysid (%)',
      COALESCE(v_expected, '<NULL>')
      USING ERRCODE = 'RTGRD';
  END IF;

  IF v_project_ref IS DISTINCT FROM 'wpqhaudrhvbulfejmvkk' THEN
    RAISE EXCEPTION 'RTGRD gate: unexpected Supabase project reference (%)',
      COALESCE(v_project_ref, '<NULL>')
      USING ERRCODE = 'RTGRD';
  END IF;

  -- Explicit defense-in-depth block against the forbidden live project ref.
  IF lower(COALESCE(v_project_ref, '')) LIKE '%fsodvvnifhnnsdkblvhf%'
     OR lower(COALESCE(v_connection_host, '')) LIKE '%fsodvvnifhnnsdkblvhf%'
     OR lower(COALESCE(v_connection_user, '')) LIKE '%fsodvvnifhnnsdkblvhf%' THEN
    RAISE EXCEPTION 'RTGRD gate: forbidden LIVE project reference detected; refusing'
      USING ERRCODE = 'RTGRD';
  END IF;

  v_direct_host := 'db.' || v_project_ref || '.supabase.co';
  v_pooler_user := 'postgres.' || v_project_ref;

  -- Enforce exact lowercase host/user pairings matching frozen runner guards.
  IF v_connection_host IS NOT DISTINCT FROM v_direct_host
     AND v_connection_user IS NOT DISTINCT FROM 'postgres' THEN
    v_conn_mode := 'direct';
  ELSIF v_connection_host IS NOT NULL
        AND v_connection_host ~ '^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$'
        AND v_connection_user IS NOT DISTINCT FROM v_pooler_user THEN
    v_conn_mode := 'session_pooler';
  ELSE
    RAISE EXCEPTION 'RTGRD gate: unapproved host/user pairing (host=%, user=%, expected direct %/postgres or pooler aws-N-<region>.pooler.supabase.com/%)',
      COALESCE(v_connection_host, '<NULL>'),
      COALESCE(v_connection_user, '<NULL>'),
      v_direct_host,
      v_pooler_user
      USING ERRCODE = 'RTGRD';
  END IF;

  BEGIN
    SELECT c.system_identifier::text
      INTO STRICT v_actual
    FROM pg_catalog.pg_control_system() AS c;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'RTGRD gate: cannot read pg_catalog.pg_control_system() (%)', SQLERRM
      USING ERRCODE = 'RTGRD';
  END;

  IF v_actual IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'RTGRD gate: system_identifier mismatch (got %, expected %)',
      COALESCE(v_actual, '<NULL>'), v_expected
      USING ERRCODE = 'RTGRD';
  END IF;

  IF v_db IS DISTINCT FROM 'postgres' THEN
    RAISE EXCEPTION 'RTGRD gate: unexpected database %',
      COALESCE(v_db, '<NULL>')
      USING ERRCODE = 'RTGRD';
  END IF;

  IF current_user IS DISTINCT FROM 'postgres' THEN
    RAISE EXCEPTION 'RTGRD gate: unexpected current_user %',
      COALESCE(current_user::text, '<NULL>')
      USING ERRCODE = 'RTGRD';
  END IF;

  SELECT r.rolbypassrls
    INTO v_bypassrls
  FROM pg_catalog.pg_roles AS r
  WHERE r.rolname = current_user;

  IF v_bypassrls IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'RTGRD gate: current role % lacks BYPASSRLS (rolbypassrls=%)',
      current_user, COALESCE(v_bypassrls::text, '<NULL>')
      USING ERRCODE = 'RTGRD';
  END IF;

  BEGIN
    SELECT s.ssl, s.version
      INTO STRICT v_ssl_active, v_ssl_version
    FROM pg_catalog.pg_stat_ssl AS s
    WHERE s.pid = pg_catalog.pg_backend_pid();
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'RTGRD gate: cannot read pg_catalog.pg_stat_ssl (%)', SQLERRM
      USING ERRCODE = 'RTGRD';
  END;

  IF v_conn_mode IS NOT DISTINCT FROM 'direct' AND v_ssl_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'RTGRD gate: direct connection is not TLS-encrypted (pg_stat_ssl.ssl=%)',
      COALESCE(v_ssl_active::text, '<NULL>')
      USING ERRCODE = 'RTGRD';
  END IF;

  RAISE NOTICE 'STAGE3A_RO_GATE_OK mode=% host=% login_user=% sysid=% db=% role=% bypassrls=% ro=% backend_ssl=% ssl_ver=%',
    v_conn_mode, v_connection_host, v_connection_user, v_actual, v_db, current_user,
    v_bypassrls, v_ro, COALESCE(v_ssl_active::text, '<NULL>'), COALESCE(v_ssl_version, '<none>');
END;
$gate$;

-- Record server-side SSL observation and platform-role availability factually.
-- NOTE: Server-side pg_stat_ssl cannot verify client-side PGSSLMODE=verify-full
-- certificate chain or hostname matching; those remain external libpq guards.
SELECT 'S00A_CONNECTION_SSL_OBSERVATION' AS section,
       pg_catalog.current_setting('rtguard.actual_connection_host', true) AS connection_host,
       pg_catalog.current_setting('rtguard.actual_connection_user', true) AS connection_login_user,
       s.ssl AS backend_ssl_active,
       s.version AS backend_ssl_version,
       s.cipher AS backend_ssl_cipher,
       'Server-side pg_stat_ssl observes backend PG socket only; client verify-full CA/hostname checks must be enforced externally.' AS ssl_verification_limit
FROM pg_catalog.pg_stat_ssl AS s
WHERE s.pid = pg_catalog.pg_backend_pid();

SELECT 'S00B_EXPECTED_PLATFORM_ROLES' AS section,
       expected.role_name,
       r.oid IS NOT NULL AS role_present,
       r.rolsuper,
       r.rolbypassrls
FROM (VALUES ('anon'), ('authenticated'), ('service_role'), ('postgres')) AS expected(role_name)
LEFT JOIN pg_catalog.pg_roles AS r ON r.rolname = expected.role_name
ORDER BY expected.role_name;

-- -----------------------------------------------------------------------------
-- 1. STAGE 0: public.profiles columns, types, nullability, and defaults
-- -----------------------------------------------------------------------------
SELECT 'S01_PROFILES_COLUMNS' AS section,
       a.attnum,
       a.attname,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
       a.attnotnull,
       a.attidentity,
       a.attgenerated,
       pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expr
FROM pg_catalog.pg_attribute AS a
LEFT JOIN pg_catalog.pg_attrdef AS d
  ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE a.attrelid = pg_catalog.to_regclass('public.profiles')
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY a.attnum;

-- -----------------------------------------------------------------------------
-- 2. STAGE 0: public.profiles constraints, outbound FKs, and inbound FKs
-- -----------------------------------------------------------------------------
SELECT 'S02_PROFILES_CONSTRAINTS' AS section,
       c.conname,
       c.contype,
       c.conrelid::regclass::text AS source_table,
       CASE WHEN c.confrelid IS DISTINCT FROM 0::oid THEN c.confrelid::regclass::text ELSE NULL END AS target_table,
       c.confupdtype,
       c.confdeltype,
       pg_catalog.pg_get_constraintdef(c.oid, true) AS definition
FROM pg_catalog.pg_constraint AS c
WHERE c.conrelid = pg_catalog.to_regclass('public.profiles')
   OR c.confrelid = pg_catalog.to_regclass('public.profiles')
ORDER BY source_table, c.contype, c.conname;

-- -----------------------------------------------------------------------------
-- 3. STAGE 0: public.profiles ownership, RLS flags, policies, and grants
-- -----------------------------------------------------------------------------
SELECT 'S03A_PROFILES_META' AS section,
       c.relname,
       pg_catalog.pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_catalog.pg_class AS c
WHERE c.oid = pg_catalog.to_regclass('public.profiles');

SELECT 'S03B_PROFILES_POLICIES' AS section,
       pol.polname,
       pol.polcmd,
       pol.polpermissive,
       ARRAY(
         SELECT CASE WHEN u.role_oid = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(u.role_oid) END
         FROM unnest(pol.polroles) AS u(role_oid)
         ORDER BY 1
       ) AS roles,
       pg_catalog.pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
       pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid) AS with_check_expr
FROM pg_catalog.pg_policy AS pol
WHERE pol.polrelid = pg_catalog.to_regclass('public.profiles')
ORDER BY pol.polname;

SELECT 'S03C_PROFILES_GRANTS' AS section,
       c.relname AS table_name,
       CASE WHEN acl.grantee = 0::oid THEN 'PUBLIC'
            ELSE pg_catalog.pg_get_userbyid(acl.grantee) END AS grantee,
       acl.privilege_type,
       acl.is_grantable,
       pg_catalog.pg_get_userbyid(acl.grantor) AS grantor
FROM pg_catalog.pg_class AS c
CROSS JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))
) AS acl
WHERE c.oid = pg_catalog.to_regclass('public.profiles')
ORDER BY grantee, acl.privilege_type;

-- -----------------------------------------------------------------------------
-- 4. TRIGGERS on auth.users, public.profiles, and inventory/sales/staff tables
-- -----------------------------------------------------------------------------
SELECT 'S04_TRIGGERS' AS section,
       t.tgrelid::regclass::text AS table_name,
       t.tgname,
       t.tgenabled,
       pg_catalog.pg_get_triggerdef(t.oid, true) AS trigger_def,
       p.oid::regprocedure::text AS func_sig,
       pg_catalog.pg_get_userbyid(p.proowner) AS func_owner,
       p.prosecdef,
       p.proconfig
FROM pg_catalog.pg_trigger AS t
JOIN pg_catalog.pg_proc AS p ON p.oid = t.tgfoid
WHERE NOT t.tgisinternal
  AND t.tgrelid IN (
    pg_catalog.to_regclass('auth.users'),
    pg_catalog.to_regclass('public.profiles'),
    pg_catalog.to_regclass('public.businesses'),
    pg_catalog.to_regclass('public.products'),
    pg_catalog.to_regclass('public.inventory_movements'),
    pg_catalog.to_regclass('public.reorder_queue_items'),
    pg_catalog.to_regclass('public.product_cost_changes'),
    pg_catalog.to_regclass('public.inventory_import_batches'),
    pg_catalog.to_regclass('public.business_invoice_counters'),
    pg_catalog.to_regclass('public.sales'),
    pg_catalog.to_regclass('public.sale_items'),
    pg_catalog.to_regclass('public.employees'),
    pg_catalog.to_regclass('public.business_staff_counters'),
    pg_catalog.to_regclass('public.payroll_runs'),
    pg_catalog.to_regclass('public.staff_expenses')
  )
ORDER BY table_name, t.tgname;

-- -----------------------------------------------------------------------------
-- 5. ALL NON-EXTENSION FUNCTIONS IN public (Stage 0 + installed RPCs 002-014)
-- -----------------------------------------------------------------------------
SELECT 'S05_PUBLIC_FUNCTIONS' AS section,
       p.oid::regprocedure::text AS func_sig,
       p.prokind,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef,
       p.proconfig,
       (SELECT string_agg(r.rolname, ',' ORDER BY r.rolname)
        FROM pg_catalog.pg_roles AS r
        WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
          AND pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE')) AS exec_roles,
       (SELECT string_agg(expected.role_name, ',' ORDER BY expected.role_name)
        FROM (VALUES ('anon'), ('authenticated'), ('service_role'), ('postgres'))
             AS expected(role_name)
        WHERE NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_roles AS present
          WHERE present.rolname = expected.role_name
        )) AS missing_expected_roles,
       EXISTS (
         SELECT 1
         FROM pg_catalog.aclexplode(
           COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
         ) AS acl
         WHERE acl.grantee = 0::oid
           AND acl.privilege_type = 'EXECUTE'
       ) AS public_exec,
       md5(p.prosrc) AS prosrc_md5
FROM pg_catalog.pg_proc AS p
JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dep
    WHERE dep.classid = 'pg_catalog.pg_proc'::regclass
      AND dep.objid = p.oid
      AND dep.deptype = 'e'
  )
ORDER BY p.proname, p.oid::regprocedure::text;

-- -----------------------------------------------------------------------------
-- 6. STAGE 0 FUNCTION DEFINITIONS (read directly from catalog; never invented)
--    Captures every non-extension trigger function on auth.users /
--    public.profiles plus the known Stage 0 helper functions in public.
-- -----------------------------------------------------------------------------
SELECT 'S06_STAGE0_FUNC_DEFS' AS section,
       p.oid::regprocedure::text AS func_sig,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef,
       p.proconfig,
       l.lanname AS func_language,
       md5(p.prosrc) AS prosrc_md5,
       CASE
         WHEN l.lanname NOT IN ('c', 'internal')
         THEN pg_catalog.pg_get_functiondef(p.oid)
         ELSE '(unsupported ' || l.lanname::text || '-language function; pg_get_functiondef skipped)'
       END AS func_def
FROM pg_catalog.pg_proc AS p
JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
WHERE p.prokind = 'f'
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dep
    WHERE dep.classid = 'pg_catalog.pg_proc'::regclass
      AND dep.objid = p.oid
      AND dep.deptype = 'e'
  )
  AND (
    p.oid IN (
      SELECT t.tgfoid
      FROM pg_catalog.pg_trigger AS t
      WHERE NOT t.tgisinternal
        AND t.tgrelid IN (
          pg_catalog.to_regclass('auth.users'),
          pg_catalog.to_regclass('public.profiles')
        )
    )
    OR (
      n.nspname = 'public'
      AND p.proname IN (
        'handle_new_user',
        'is_retailer',
        'is_business_owner',
        'current_user_role'
      )
    )
  )
ORDER BY func_sig;

-- -----------------------------------------------------------------------------
-- 7. INSTALLED EXTENSIONS & MIGRATION STATE (Stage 0 and migrations 002-012)
-- -----------------------------------------------------------------------------
SELECT 'S07A_EXTENSIONS' AS section,
       e.extname,
       e.extversion,
       e.extnamespace::regnamespace::text AS schema_name
FROM pg_catalog.pg_extension AS e
ORDER BY e.extname;

SELECT 'S07B_PUBLIC_RELATIONS' AS section,
       c.relkind,
       c.relname,
       pg_catalog.pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm')
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dep
    WHERE dep.classid = 'pg_catalog.pg_class'::regclass
      AND dep.objid = c.oid
      AND dep.deptype = 'e'
  )
ORDER BY c.relkind, c.relname;

SELECT 'S07C_MIGRATION_STATE_MATRIX' AS section,
       m.migration_tag,
       m.object_kind,
       m.object_name,
       m.is_present
FROM (
  VALUES
    ('Stage0', 'table',    'public.profiles',                   pg_catalog.to_regclass('public.profiles') IS NOT NULL),
    ('002',    'table',    'public.businesses',                 pg_catalog.to_regclass('public.businesses') IS NOT NULL),
    ('002',    'table',    'public.products',                   pg_catalog.to_regclass('public.products') IS NOT NULL),
    ('002',    'table',    'public.inventory_movements',        pg_catalog.to_regclass('public.inventory_movements') IS NOT NULL),
    ('002',    'table',    'public.reorder_queue_items',        pg_catalog.to_regclass('public.reorder_queue_items') IS NOT NULL),
    ('002',    'view',     'public.v_products_with_aging',      pg_catalog.to_regclass('public.v_products_with_aging') IS NOT NULL),
    ('002',    'function', 'public.import_inventory_batch',     EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'import_inventory_batch')),
    ('002',    'function', 'public.adjust_inventory_stock',     EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'adjust_inventory_stock')),
    ('003',    'function', 'public.receive_reorder_item',       EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'receive_reorder_item')),
    ('004',    'table',    'public.business_invoice_counters',  pg_catalog.to_regclass('public.business_invoice_counters') IS NOT NULL),
    ('004',    'table',    'public.sales',                      pg_catalog.to_regclass('public.sales') IS NOT NULL),
    ('004',    'table',    'public.sale_items',                 pg_catalog.to_regclass('public.sale_items') IS NOT NULL),
    ('004',    'function', 'public.record_sale',                EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'record_sale')),
    ('005',    'ext',      'btree_gist',                        EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'btree_gist')),
    ('005',    'table',    'public.employees',                  pg_catalog.to_regclass('public.employees') IS NOT NULL),
    ('005',    'table',    'public.business_staff_counters',    pg_catalog.to_regclass('public.business_staff_counters') IS NOT NULL),
    ('005',    'table',    'public.payroll_runs',               pg_catalog.to_regclass('public.payroll_runs') IS NOT NULL),
    ('005',    'table',    'public.staff_expenses',             pg_catalog.to_regclass('public.staff_expenses') IS NOT NULL),
    ('005',    'view',     'public.v_payroll_employee_balances', pg_catalog.to_regclass('public.v_payroll_employee_balances') IS NOT NULL),
    ('006',    'function', 'public.create_employee',            EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'create_employee')),
    ('007',    'function', 'public.clock_in',                   EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'clock_in')),
    ('008',    'function', 'public.compute_payroll_draft',      EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'compute_payroll_draft')),
    ('009',    'function', 'public.record_salary_payment',      EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'record_salary_payment')),
    ('010',    'function', 'public.record_staff_expense',       EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'record_staff_expense')),
    ('011',    'function', 'public.anonymize_former_employee',  EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'anonymize_former_employee')),
    ('012',    'function', 'public.get_report_watermark',       EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_report_watermark')),
    ('Meta',   'table',    'supabase_migrations.schema_migrations', pg_catalog.to_regclass('supabase_migrations.schema_migrations') IS NOT NULL)
) AS m(migration_tag, object_kind, object_name, is_present)
ORDER BY m.migration_tag, m.object_kind, m.object_name;

-- -----------------------------------------------------------------------------
-- 8. STAGE 3A BUSINESS / INVENTORY / SALES / PAYROLL RELATION INSPECTION
--    Consistent explicit relation scope for columns, constraints, indexes,
--    policies, direct ACLs, security metadata (incl. view reloptions), and
--    effective table privileges.
-- -----------------------------------------------------------------------------
SELECT 'S08A_STAGE3_RELATION_COLUMNS' AS section,
       a.attrelid::regclass::text AS table_name,
       a.attnum,
       a.attname,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
       a.attnotnull,
       a.attidentity,
       a.attgenerated,
       pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expr
FROM pg_catalog.pg_attribute AS a
LEFT JOIN pg_catalog.pg_attrdef AS d
  ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE a.attrelid IN (
    pg_catalog.to_regclass('public.profiles'),
    pg_catalog.to_regclass('public.businesses'),
    pg_catalog.to_regclass('public.products'),
    pg_catalog.to_regclass('public.inventory_movements'),
    pg_catalog.to_regclass('public.reorder_queue_items'),
    pg_catalog.to_regclass('public.product_cost_changes'),
    pg_catalog.to_regclass('public.inventory_import_batches'),
    pg_catalog.to_regclass('public.business_invoice_counters'),
    pg_catalog.to_regclass('public.sales'),
    pg_catalog.to_regclass('public.sale_items'),
    pg_catalog.to_regclass('public.employees'),
    pg_catalog.to_regclass('public.business_staff_counters'),
    pg_catalog.to_regclass('public.payroll_runs'),
    pg_catalog.to_regclass('public.staff_expenses'),
    pg_catalog.to_regclass('public.v_products_with_aging'),
    pg_catalog.to_regclass('public.v_payroll_employee_balances')
  )
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY table_name, a.attnum;

SELECT 'S08B_STAGE3_RELATION_CONSTRAINTS' AS section,
       c.conrelid::regclass::text AS table_name,
       c.conname,
       c.contype,
       CASE WHEN c.confrelid IS DISTINCT FROM 0::oid
            THEN c.confrelid::regclass::text ELSE NULL END AS target_table,
       c.confupdtype,
       c.confdeltype,
       c.convalidated,
       pg_catalog.pg_get_constraintdef(c.oid, true) AS definition
FROM pg_catalog.pg_constraint AS c
WHERE c.conrelid IN (
    pg_catalog.to_regclass('public.profiles'),
    pg_catalog.to_regclass('public.businesses'),
    pg_catalog.to_regclass('public.products'),
    pg_catalog.to_regclass('public.inventory_movements'),
    pg_catalog.to_regclass('public.reorder_queue_items'),
    pg_catalog.to_regclass('public.product_cost_changes'),
    pg_catalog.to_regclass('public.inventory_import_batches'),
    pg_catalog.to_regclass('public.business_invoice_counters'),
    pg_catalog.to_regclass('public.sales'),
    pg_catalog.to_regclass('public.sale_items'),
    pg_catalog.to_regclass('public.employees'),
    pg_catalog.to_regclass('public.business_staff_counters'),
    pg_catalog.to_regclass('public.payroll_runs'),
    pg_catalog.to_regclass('public.staff_expenses'),
    pg_catalog.to_regclass('public.v_products_with_aging'),
    pg_catalog.to_regclass('public.v_payroll_employee_balances')
  )
   OR c.confrelid IN (
    pg_catalog.to_regclass('public.profiles'),
    pg_catalog.to_regclass('public.businesses'),
    pg_catalog.to_regclass('public.products'),
    pg_catalog.to_regclass('public.inventory_movements'),
    pg_catalog.to_regclass('public.reorder_queue_items'),
    pg_catalog.to_regclass('public.product_cost_changes'),
    pg_catalog.to_regclass('public.inventory_import_batches'),
    pg_catalog.to_regclass('public.business_invoice_counters'),
    pg_catalog.to_regclass('public.sales'),
    pg_catalog.to_regclass('public.sale_items'),
    pg_catalog.to_regclass('public.employees'),
    pg_catalog.to_regclass('public.business_staff_counters'),
    pg_catalog.to_regclass('public.payroll_runs'),
    pg_catalog.to_regclass('public.staff_expenses'),
    pg_catalog.to_regclass('public.v_products_with_aging'),
    pg_catalog.to_regclass('public.v_payroll_employee_balances')
  )
ORDER BY table_name, c.contype, c.conname;

SELECT 'S08C_STAGE3_RELATION_INDEXES' AS section,
       i.tablename,
       i.indexname,
       i.indexdef
FROM pg_catalog.pg_indexes AS i
WHERE i.schemaname = 'public'
  AND i.tablename IN (
    'profiles', 'businesses', 'products', 'inventory_movements',
    'reorder_queue_items', 'product_cost_changes', 'inventory_import_batches',
    'business_invoice_counters', 'sales', 'sale_items', 'employees',
    'business_staff_counters', 'payroll_runs', 'staff_expenses',
    'v_products_with_aging', 'v_payroll_employee_balances'
  )
ORDER BY i.tablename, i.indexname;

SELECT 'S08D_STAGE3_RELATION_POLICIES' AS section,
       pol.polrelid::regclass::text AS table_name,
       pol.polname,
       pol.polcmd,
       pol.polpermissive,
       ARRAY(
         SELECT CASE WHEN u.role_oid = 0::oid THEN 'PUBLIC'
                     ELSE pg_catalog.pg_get_userbyid(u.role_oid) END
         FROM unnest(pol.polroles) AS u(role_oid)
         ORDER BY 1
       ) AS roles,
       pg_catalog.pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
       pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid) AS with_check_expr
FROM pg_catalog.pg_policy AS pol
WHERE pol.polrelid IN (
    pg_catalog.to_regclass('public.profiles'),
    pg_catalog.to_regclass('public.businesses'),
    pg_catalog.to_regclass('public.products'),
    pg_catalog.to_regclass('public.inventory_movements'),
    pg_catalog.to_regclass('public.reorder_queue_items'),
    pg_catalog.to_regclass('public.product_cost_changes'),
    pg_catalog.to_regclass('public.inventory_import_batches'),
    pg_catalog.to_regclass('public.business_invoice_counters'),
    pg_catalog.to_regclass('public.sales'),
    pg_catalog.to_regclass('public.sale_items'),
    pg_catalog.to_regclass('public.employees'),
    pg_catalog.to_regclass('public.business_staff_counters'),
    pg_catalog.to_regclass('public.payroll_runs'),
    pg_catalog.to_regclass('public.staff_expenses'),
    pg_catalog.to_regclass('public.v_products_with_aging'),
    pg_catalog.to_regclass('public.v_payroll_employee_balances')
  )
ORDER BY table_name, pol.polname;

SELECT 'S08E_STAGE3_RELATION_GRANTS' AS section,
       c.relname AS table_name,
       CASE WHEN acl.grantee = 0::oid THEN 'PUBLIC'
            ELSE pg_catalog.pg_get_userbyid(acl.grantee) END AS grantee,
       acl.privilege_type,
       acl.is_grantable,
       pg_catalog.pg_get_userbyid(acl.grantor) AS grantor
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(
    c.relacl,
    pg_catalog.acldefault(
      CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END,
      c.relowner
    )
  )
) AS acl
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
  AND c.relname IN (
    'profiles', 'businesses', 'products', 'inventory_movements',
    'reorder_queue_items', 'product_cost_changes', 'inventory_import_batches',
    'business_invoice_counters', 'sales', 'sale_items', 'employees',
    'business_staff_counters', 'payroll_runs', 'staff_expenses',
    'v_products_with_aging', 'v_payroll_employee_balances'
  )
ORDER BY c.relname, grantee, acl.privilege_type;

SELECT 'S08F_STAGE3_RELATION_SECURITY' AS section,
       c.oid::regclass::text AS relation_name,
       c.relkind,
       pg_catalog.pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced,
       c.relreplident AS replica_identity,
       c.reloptions
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'profiles', 'businesses', 'products', 'inventory_movements',
    'reorder_queue_items', 'product_cost_changes', 'inventory_import_batches',
    'business_invoice_counters', 'sales', 'sale_items', 'employees',
    'business_staff_counters', 'payroll_runs', 'staff_expenses',
    'v_products_with_aging', 'v_payroll_employee_balances'
  )
ORDER BY c.relname;

SELECT 'S08G_CORE_INVENTORY_EFFECTIVE_PRIVILEGES' AS section,
       c.oid::regclass::text AS relation_name,
       c.relkind,
       r.rolname AS role_name,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT') AS can_select,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
CROSS JOIN pg_catalog.pg_roles AS r
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm')
  AND c.relname IN (
    'profiles', 'businesses', 'products', 'inventory_movements',
    'reorder_queue_items', 'v_products_with_aging',
    'business_invoice_counters', 'sales', 'sale_items'
  )
  AND r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
ORDER BY relation_name, r.rolname;


-- =============================================================================
-- ACCEPTED STAGE 3A INSPECTION SPECIFICATION: S09-S17
-- =============================================================================

-- ----------------------------------------------------------------------------
-- S09. Phase 3A schema/column inventory and migration 013-014 object status.
--      Reports presence/absence factually; absence is never a SQL error.
-- ----------------------------------------------------------------------------
SELECT 'S09A_PHASE3A_OBJECT_STATUS' AS section,
       x.migration_tag, x.object_kind, x.object_name, x.is_present
FROM (
  VALUES
    ('013','column','public.products.cost_revision',
      EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.products') AND a.attname = 'cost_revision' AND a.attnum > 0 AND NOT a.attisdropped)),
    ('013','column','public.products.cost_updated_at',
      EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.products') AND a.attname = 'cost_updated_at' AND a.attnum > 0 AND NOT a.attisdropped)),
    ('013','column','public.inventory_movements.movement_seq',
      EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.inventory_movements') AND a.attname = 'movement_seq' AND a.attnum > 0 AND NOT a.attisdropped)),
    ('013','column','public.inventory_movements.reference_type',
      EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.inventory_movements') AND a.attname = 'reference_type' AND a.attnum > 0 AND NOT a.attisdropped)),
    ('013','column','public.inventory_movements.idempotency_key',
      EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.inventory_movements') AND a.attname = 'idempotency_key' AND a.attnum > 0 AND NOT a.attisdropped)),
    ('013','column','public.inventory_movements.reverses_movement_id',
      EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.inventory_movements') AND a.attname = 'reverses_movement_id' AND a.attnum > 0 AND NOT a.attisdropped)),
    ('014','table','public.inventory_import_batches', pg_catalog.to_regclass('public.inventory_import_batches') IS NOT NULL),
    ('014','table','public.product_cost_changes', pg_catalog.to_regclass('public.product_cost_changes') IS NOT NULL),
    ('014','function','public.import_inventory_batch_v2', EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'import_inventory_batch_v2')),
    ('014','function','public.adjust_inventory_stock_v2', EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'adjust_inventory_stock_v2')),
    ('014','function','public.update_product_unit_cost', EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'update_product_unit_cost'))
) AS x(migration_tag, object_kind, object_name, is_present)
ORDER BY x.migration_tag, x.object_kind, x.object_name;

SELECT 'S09B_PHASE3A_TARGET_COLUMNS' AS section,
       c.oid::regclass::text AS relation_name,
       a.attnum, a.attname,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
       a.attnotnull, a.attidentity, a.attgenerated,
       pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expr
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE n.nspname = 'public'
  AND c.relname IN ('products', 'inventory_movements', 'reorder_queue_items', 'product_cost_changes', 'inventory_import_batches')
  AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY relation_name, a.attnum;

SELECT 'S09C_PHASE3A_TARGET_CONSTRAINTS' AS section,
       c.conrelid::regclass::text AS relation_name,
       c.conname, c.contype, c.convalidated,
       CASE WHEN c.confrelid IS DISTINCT FROM 0::oid THEN c.confrelid::regclass::text ELSE NULL END AS referenced_relation,
       pg_catalog.pg_get_constraintdef(c.oid, true) AS definition
FROM pg_catalog.pg_constraint c
WHERE c.conrelid IN (
  pg_catalog.to_regclass('public.products'),
  pg_catalog.to_regclass('public.inventory_movements'),
  pg_catalog.to_regclass('public.reorder_queue_items'),
  pg_catalog.to_regclass('public.product_cost_changes'),
  pg_catalog.to_regclass('public.inventory_import_batches')
)
ORDER BY relation_name, c.conname;

-- S09D: Explicit reorder_queue_items column acceptance inventory.
-- Distinguishes retained Stage 7B (002) baseline columns (ALREADY_INSTALLED vs
-- MISSING) from Phase 3A (013-014) receipt-column specification ambiguity.
-- Frozen Stage 2 Final Refinement & Closure assigned partial-receiving columns
-- to Phase 3B Migration 015 (EXCLUDED) and did not freeze exact additive Phase
-- 3A (013-014) column names on public.reorder_queue_items. Rather than guessing
-- or inventing column names, this section flags the gap for clarification.
SELECT 'S09D_REORDER_QUEUE_COLUMN_ACCEPTANCE_INVENTORY' AS section,
       r.column_name,
       r.lifecycle_category,
       r.expected_migration,
       r.actual_state,
       r.acceptance_note
FROM (
  VALUES
    ('id', 'RETAINED_002', '002',
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items') AND a.attname = 'id' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'ALREADY_INSTALLED' ELSE 'MISSING' END,
      'Retained Stage 7B primary key (uuid); immutable.'),
    ('business_id', 'RETAINED_002', '002',
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items') AND a.attname = 'business_id' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'ALREADY_INSTALLED' ELSE 'MISSING' END,
      'Retained Stage 7B tenant FK to public.businesses(id); immutable.'),
    ('product_id', 'RETAINED_002', '002',
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items') AND a.attname = 'product_id' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'ALREADY_INSTALLED' ELSE 'MISSING' END,
      'Retained Stage 7B composite FK to public.products(id, business_id); immutable.'),
    ('suggested_quantity', 'RETAINED_002', '002',
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items') AND a.attname = 'suggested_quantity' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'ALREADY_INSTALLED' ELSE 'MISSING' END,
      'Retained Stage 7B optional reorder quantity (numeric(12,3)).'),
    ('status', 'RETAINED_002', '002',
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items') AND a.attname = 'status' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'ALREADY_INSTALLED' ELSE 'MISSING' END,
      'Retained Stage 7B lifecycle status; Phase 3A Migration 013 restricts ordered->received to postgres only via protect_reorder_queue_columns().'),
    ('note', 'RETAINED_002', '002',
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items') AND a.attname = 'note' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'ALREADY_INSTALLED' ELSE 'MISSING' END,
      'Retained Stage 7B optional note (char_length <= 300).'),
    ('queued_by', 'RETAINED_002', '002',
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items') AND a.attname = 'queued_by' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'ALREADY_INSTALLED' ELSE 'MISSING' END,
      'Retained Stage 7B user FK (ON DELETE SET NULL); Phase 3A Migration 013 L2 permits NOT NULL->NULL clearing on account deletion.'),
    ('created_at', 'RETAINED_002', '002',
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items') AND a.attname = 'created_at' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'ALREADY_INSTALLED' ELSE 'MISSING' END,
      'Retained Stage 7B creation timestamp; immutable.'),
    ('updated_at', 'RETAINED_002', '002',
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items') AND a.attname = 'updated_at' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'ALREADY_INSTALLED' ELSE 'MISSING' END,
      'Retained Stage 7B modification timestamp; trigger-maintained.'),
    ('<PHASE3A_RECEIPT_COLUMNS_UNSPECIFIED>', 'CLARIFICATION_REQUIRED', '013-014 (TBD)',
      'NOT_EVALUATED_SPEC_AMBIGUITY',
      'Stage 2 Draft 1/2 mentioned receipt tracking columns on reorder_queue_items in 013, whereas Stage 2 Final Refinement & Closure assigned partial-receiving columns to Phase 3B Migration 015 (EXCLUDED) and did not specify exact Phase 3A 013-014 additive column names. Clarify before implementing 013 whether Phase 3A adds zero new columns to reorder_queue_items (trigger/RPC hardening only).')
) AS r(column_name, lifecycle_category, expected_migration, actual_state, acceptance_note)
ORDER BY r.lifecycle_category, r.column_name;

-- S09E: Dynamic discovery of ANY non-baseline column already installed on
-- public.reorder_queue_items (flags unexpected, untracked, or out-of-scope
-- additions without inventing or referencing Phase 3B/3C column names).
SELECT 'S09E_REORDER_QUEUE_NON_BASELINE_COLUMNS' AS section,
       a.attnum,
       a.attname AS column_name,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
       a.attnotnull,
       pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expr,
       'UNEXPECTED_OR_UNSPECIFIED_NON_BASELINE'::text AS classification,
       'Present on public.reorder_queue_items outside retained 002 baseline; verify whether intentional, untracked, or out-of-scope drift.' AS review_action
FROM pg_catalog.pg_attribute AS a
LEFT JOIN pg_catalog.pg_attrdef AS d
  ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE a.attrelid = pg_catalog.to_regclass('public.reorder_queue_items')
  AND a.attnum > 0
  AND NOT a.attisdropped
  AND a.attname NOT IN (
    'id', 'business_id', 'product_id', 'suggested_quantity',
    'status', 'note', 'queued_by', 'created_at', 'updated_at'
  )
ORDER BY a.attnum;

-- ----------------------------------------------------------------------------
-- S10. Product/movement trigger hardening, SECURITY INVOKER guard triggers,
--      and SECURITY DEFINER mutation functions touching Phase 3A relations.
-- ----------------------------------------------------------------------------
SELECT 'S10A_PHASE3A_TRIGGERS' AS section,
       t.tgrelid::regclass::text AS relation_name,
       t.tgname, t.tgenabled,
       pg_catalog.pg_get_triggerdef(t.oid, true) AS trigger_definition,
       p.oid::regprocedure::text AS trigger_function,
       pg_catalog.pg_get_userbyid(p.proowner) AS function_owner,
       p.prosecdef, p.proconfig,
       l.lanname AS function_language,
       CASE
         WHEN l.lanname NOT IN ('c', 'internal')
         THEN pg_catalog.pg_get_functiondef(p.oid)
         ELSE '(unsupported ' || l.lanname::text || '-language function; pg_get_functiondef skipped)'
       END AS function_definition
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
JOIN pg_catalog.pg_language l ON l.oid = p.prolang
WHERE NOT t.tgisinternal
  AND p.prokind = 'f'
  AND t.tgrelid IN (
    pg_catalog.to_regclass('public.products'),
    pg_catalog.to_regclass('public.inventory_movements')
  )
ORDER BY relation_name, t.tgname;

SELECT 'S10B_RELEVANT_GUARD_AND_DEFINER_FUNCTIONS' AS section,
       p.oid::regprocedure::text AS function_signature,
       CASE WHEN p.prosecdef THEN 'SECURITY_DEFINER' ELSE 'SECURITY_INVOKER' END AS security_mode,
       'DIRECT_NAME_OR_SOURCE_TEXT_INFERRED'::text AS evidence_classification,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef, p.proconfig,
       l.lanname AS function_language,
       md5(p.prosrc) AS source_md5,
       CASE
         WHEN l.lanname NOT IN ('c', 'internal')
         THEN pg_catalog.pg_get_functiondef(p.oid)
         ELSE '(unsupported ' || l.lanname::text || '-language function; pg_get_functiondef skipped)'
       END AS function_definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid = p.prolang
WHERE n.nspname = 'public'
  AND p.prokind = 'f'
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dep
    WHERE dep.classid = 'pg_catalog.pg_proc'::regclass
      AND dep.objid = p.oid
      AND dep.deptype = 'e'
  )
  AND (
    -- Guard trigger functions (typically SECURITY INVOKER so CURRENT_USER works)
    p.proname IN (
      'protect_product_stock_columns',
      'prevent_movement_mutation',
      'protect_reorder_queue_columns'
    )
    OR (
      -- Any SECURITY DEFINER function directly referencing Phase 3A inventory tables/guards
      p.prosecdef
      AND (
        p.prosrc ILIKE '%protect_product_stock_columns%'
        OR p.prosrc ILIKE '%prevent_movement_mutation%'
        OR p.prosrc ILIKE '%protect_reorder_queue_columns%'
        OR p.prosrc ILIKE '%inventory_movements%'
        OR p.prosrc ILIKE '%products%'
        OR p.prosrc ILIKE '%reorder_queue_items%'
        OR p.prosrc ILIKE '%product_cost_changes%'
        OR p.prosrc ILIKE '%inventory_import_batches%'
      )
    )
  )
ORDER BY security_mode, function_signature;

-- S10C: Catalog-confirmed dependencies (pg_catalog.pg_depend ONLY) for all
-- non-extension user-schema functions referencing Phase 3A relations, their
-- composite row types, or other non-extension functions.
-- NOTE: PostgreSQL records pg_depend entries for function signatures/types and
-- SQL-standard BEGIN ATOMIC function bodies, NOT for opaque AS $$...$$ bodies.
SELECT 'S10C_CATALOG_CONFIRMED_FUNCTION_DEPENDENCIES' AS section,
       'CATALOG_CONFIRMED_PG_DEPEND'::text AS evidence_classification,
       n.nspname AS caller_schema,
       p.oid::regprocedure::text AS caller_signature,
       CASE WHEN p.prosecdef THEN 'SECURITY_DEFINER' ELSE 'SECURITY_INVOKER' END AS caller_security_mode,
       pg_catalog.pg_get_userbyid(p.proowner) AS caller_owner,
       d.deptype,
       d.refclassid::regclass::text AS referenced_catalog,
       pg_catalog.pg_describe_object(d.refclassid, d.refobjid, d.refobjsubid) AS referenced_object
FROM pg_catalog.pg_proc AS p
JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_depend AS d
  ON d.classid = 'pg_catalog.pg_proc'::regclass
 AND d.objid = p.oid
LEFT JOIN pg_catalog.pg_type AS t
  ON d.refclassid = 'pg_catalog.pg_type'::regclass
 AND t.oid = d.refobjid
WHERE p.prokind = 'f'
  AND n.nspname NOT IN (
    'pg_catalog', 'information_schema', 'pg_toast',
    'auth', 'storage', 'realtime', 'extensions',
    'graphql', 'graphql_public', 'pgbouncer',
    'pgsodium', 'pgsodium_masks', 'supabase_migrations',
    'vault', 'net', 'supabase_functions'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS extdep
    WHERE extdep.classid = 'pg_catalog.pg_proc'::regclass
      AND extdep.objid = p.oid
      AND extdep.deptype = 'e'
  )
  AND (
    (
      d.refclassid = 'pg_catalog.pg_class'::regclass
      AND d.refobjid IN (
        pg_catalog.to_regclass('public.businesses'),
        pg_catalog.to_regclass('public.products'),
        pg_catalog.to_regclass('public.inventory_movements'),
        pg_catalog.to_regclass('public.reorder_queue_items'),
        pg_catalog.to_regclass('public.product_cost_changes'),
        pg_catalog.to_regclass('public.inventory_import_batches')
      )
    )
    OR (
      t.typrelid IS DISTINCT FROM 0::oid
      AND t.typrelid IN (
        pg_catalog.to_regclass('public.businesses'),
        pg_catalog.to_regclass('public.products'),
        pg_catalog.to_regclass('public.inventory_movements'),
        pg_catalog.to_regclass('public.reorder_queue_items'),
        pg_catalog.to_regclass('public.product_cost_changes'),
        pg_catalog.to_regclass('public.inventory_import_batches')
      )
    )
    OR (
      d.refclassid = 'pg_catalog.pg_proc'::regclass
      AND d.refobjid IS DISTINCT FROM p.oid
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS target_p
        JOIN pg_catalog.pg_namespace AS target_n ON target_n.oid = target_p.pronamespace
        WHERE target_p.oid = d.refobjid
          AND target_n.nspname NOT IN ('pg_catalog', 'information_schema')
      )
    )
  )
ORDER BY caller_security_mode, caller_signature, referenced_catalog, referenced_object;

-- S10D: Bounded recursive discovery (max depth 5, cycle-safe) of direct and
-- indirect call chains reaching Phase 3A inventory tables/guards, combining
-- catalog-confirmed pg_depend edges with heuristic source-text call matching.
-- Every row explicitly distinguishes CATALOG_CONFIRMED_PG_DEPEND from
-- SOURCE_TEXT_INFERRED_PROSRC and MIXED_CATALOG_AND_SOURCE_TEXT_INFERRED.
-- This is an investigative aid, NOT a complete proof of all call paths.
WITH RECURSIVE non_ext_funcs AS (
  SELECT p.oid,
         n.nspname::text AS schema_name,
         p.proname::text AS func_name,
         p.oid::regprocedure::text AS func_sig,
         pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_name,
         p.prosecdef,
         p.proconfig,
         l.lanname::text AS func_lang,
         COALESCE(p.prosrc, '')::text AS prosrc
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
  WHERE p.prokind = 'f'
    AND n.nspname NOT IN (
      'pg_catalog', 'information_schema', 'pg_toast',
      'auth', 'storage', 'realtime', 'extensions',
      'graphql', 'graphql_public', 'pgbouncer',
      'pgsodium', 'pgsodium_masks', 'supabase_migrations',
      'vault', 'net', 'supabase_functions'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_depend AS dep
      WHERE dep.classid = 'pg_catalog.pg_proc'::regclass
        AND dep.objid = p.oid
        AND dep.deptype = 'e'
    )
),
direct_catalog_targets AS (
  SELECT DISTINCT
         f.oid AS func_oid,
         'CATALOG_CONFIRMED_PG_DEPEND'::text AS evidence_type,
         pg_catalog.pg_describe_object(d.refclassid, d.refobjid, d.refobjsubid)::text AS target_label
  FROM non_ext_funcs AS f
  JOIN pg_catalog.pg_depend AS d
    ON d.classid = 'pg_catalog.pg_proc'::regclass
   AND d.objid = f.oid
  LEFT JOIN pg_catalog.pg_type AS t
    ON d.refclassid = 'pg_catalog.pg_type'::regclass
   AND t.oid = d.refobjid
  WHERE (
          d.refclassid = 'pg_catalog.pg_class'::regclass
          AND d.refobjid IN (
            pg_catalog.to_regclass('public.businesses'),
            pg_catalog.to_regclass('public.products'),
            pg_catalog.to_regclass('public.inventory_movements'),
            pg_catalog.to_regclass('public.reorder_queue_items'),
            pg_catalog.to_regclass('public.product_cost_changes'),
            pg_catalog.to_regclass('public.inventory_import_batches')
          )
        )
     OR (
          t.typrelid IS DISTINCT FROM 0::oid
          AND t.typrelid IN (
            pg_catalog.to_regclass('public.businesses'),
            pg_catalog.to_regclass('public.products'),
            pg_catalog.to_regclass('public.inventory_movements'),
            pg_catalog.to_regclass('public.reorder_queue_items'),
            pg_catalog.to_regclass('public.product_cost_changes'),
            pg_catalog.to_regclass('public.inventory_import_batches')
          )
        )
),
direct_source_targets AS (
  SELECT f.oid AS func_oid,
         'SOURCE_TEXT_INFERRED_PROSRC'::text AS evidence_type,
         'direct_phase3a_prosrc_match'::text AS target_label
  FROM non_ext_funcs AS f
  WHERE f.func_name IN (
          'protect_product_stock_columns',
          'prevent_movement_mutation',
          'protect_reorder_queue_columns'
        )
     OR f.prosrc ILIKE '%protect_product_stock_columns%'
     OR f.prosrc ILIKE '%prevent_movement_mutation%'
     OR f.prosrc ILIKE '%protect_reorder_queue_columns%'
     OR f.prosrc ILIKE '%businesses%'
     OR f.prosrc ILIKE '%inventory_movements%'
     OR f.prosrc ILIKE '%products%'
     OR f.prosrc ILIKE '%reorder_queue_items%'
     OR f.prosrc ILIKE '%product_cost_changes%'
     OR f.prosrc ILIKE '%inventory_import_batches%'
),
direct_seeds AS (
  -- A function found by both methods keeps one seed row per evidence type.
  SELECT func_oid, evidence_type, target_label FROM direct_catalog_targets
  UNION
  SELECT func_oid, evidence_type, target_label FROM direct_source_targets
),
call_edges AS (
  -- 1. Catalog-confirmed function-to-function dependencies (pg_depend)
  SELECT caller.oid AS caller_oid,
         callee.oid AS callee_oid,
         'CATALOG_CONFIRMED_PG_DEPEND'::text AS edge_evidence
  FROM non_ext_funcs AS caller
  JOIN pg_catalog.pg_depend AS d
    ON d.classid = 'pg_catalog.pg_proc'::regclass
   AND d.objid = caller.oid
   AND d.refclassid = 'pg_catalog.pg_proc'::regclass
  JOIN non_ext_funcs AS callee
    ON callee.oid = d.refobjid
  WHERE caller.oid IS DISTINCT FROM callee.oid
  UNION
  -- 2. Heuristic source-text inferred function calls (opaque AS $$...$$ bodies)
  SELECT caller.oid AS caller_oid,
         callee.oid AS callee_oid,
         'SOURCE_TEXT_INFERRED_PROSRC'::text AS edge_evidence
  FROM non_ext_funcs AS caller
  JOIN non_ext_funcs AS callee
    ON caller.oid IS DISTINCT FROM callee.oid
  WHERE (
          callee.func_name ~ '^[A-Za-z_][A-Za-z0-9_$]*$'
          AND caller.prosrc ~* ('\m' || pg_catalog.replace(callee.func_name, '$', '\$') || '\s*\(')
        )
     OR (
          callee.func_name !~ '^[A-Za-z_][A-Za-z0-9_$]*$'
          AND pg_catalog.strpos(lower(caller.prosrc), lower(callee.func_name) || '(') > 0
        )
),
dedup_edges AS (
  SELECT caller_oid,
         callee_oid,
         CASE
           WHEN pg_catalog.bool_or(edge_evidence = 'CATALOG_CONFIRMED_PG_DEPEND')
            AND pg_catalog.bool_or(edge_evidence = 'SOURCE_TEXT_INFERRED_PROSRC')
           THEN 'MIXED_CATALOG_AND_SOURCE_TEXT_INFERRED'::text
           WHEN pg_catalog.bool_or(edge_evidence = 'CATALOG_CONFIRMED_PG_DEPEND')
           THEN 'CATALOG_CONFIRMED_PG_DEPEND'::text
           ELSE 'SOURCE_TEXT_INFERRED_PROSRC'::text
         END AS edge_evidence
  FROM call_edges
  GROUP BY caller_oid, callee_oid
),
chains AS (
  SELECT 0::integer AS hop_depth,
         f.oid AS root_caller_oid,
         f.func_sig AS root_caller_signature,
         (CASE WHEN f.prosecdef THEN 'SECURITY_DEFINER' ELSE 'SECURITY_INVOKER' END)::text AS root_security_mode,
         f.owner_name AS root_owner,
         ds.target_label::text AS immediate_callee_or_target,
         ds.evidence_type::text AS edge_evidence_type,
         ds.evidence_type::text AS chain_evidence_classification,
         (f.func_sig || ' -> ' || ds.target_label)::text AS call_path,
         ARRAY[f.oid]::oid[] AS path_oids,
         f.prosecdef AS chain_has_security_definer
  FROM direct_seeds AS ds
  JOIN non_ext_funcs AS f ON f.oid = ds.func_oid
  UNION ALL
  SELECT (ch.hop_depth + 1)::integer,
         caller.oid,
         caller.func_sig,
         (CASE WHEN caller.prosecdef THEN 'SECURITY_DEFINER' ELSE 'SECURITY_INVOKER' END)::text,
         caller.owner_name,
         ch.root_caller_signature,
         e.edge_evidence,
         (CASE
            WHEN ch.chain_evidence_classification = e.edge_evidence THEN ch.chain_evidence_classification
            ELSE 'MIXED_CATALOG_AND_SOURCE_TEXT_INFERRED'
          END)::text,
         (caller.func_sig || ' -> ' || ch.call_path)::text,
         ch.path_oids || caller.oid,
         (ch.chain_has_security_definer OR caller.prosecdef)
  FROM chains AS ch
  JOIN dedup_edges AS e ON e.callee_oid = ch.root_caller_oid
  JOIN non_ext_funcs AS caller ON caller.oid = e.caller_oid
  WHERE ch.hop_depth < 5
    AND NOT (caller.oid = ANY(ch.path_oids))
)
SELECT 'S10D_INDIRECT_DEFINER_CALL_CHAINS' AS section,
       ch.hop_depth,
       ch.root_caller_signature AS caller_signature,
       ch.root_security_mode AS caller_security_mode,
       ch.root_owner AS caller_owner,
       ch.chain_has_security_definer,
       ch.chain_evidence_classification,
       ch.edge_evidence_type,
       ch.immediate_callee_or_target,
       ch.call_path,
       (f.prosrc ~* '\mexecute\M') AS caller_has_dynamic_execute_token,
       CASE
         WHEN ch.hop_depth > 0 AND f.prosecdef THEN
           CASE
             WHEN f.func_lang NOT IN ('c', 'internal')
             THEN pg_catalog.pg_get_functiondef(f.oid)
             ELSE '(unsupported ' || f.func_lang || '-language function; pg_get_functiondef skipped)'
           END
         WHEN ch.hop_depth = 0 THEN '(hop 0 direct function; see S10A/S10B/S11/S15)'
         ELSE '(indirect SECURITY_INVOKER caller; inspect manually if chain_has_security_definer=true)'
       END AS indirect_definer_definition
FROM chains AS ch
JOIN non_ext_funcs AS f ON f.oid = ch.root_caller_oid
WHERE ch.chain_has_security_definer
   OR ch.hop_depth > 0
ORDER BY ch.hop_depth, ch.chain_evidence_classification, ch.root_caller_signature, ch.call_path;

-- S10E: Complete safety-net inventory of ALL non-extension SECURITY DEFINER
-- functions in public and non-platform custom schemas, ensuring no wrapper
-- (including dynamic SQL EXECUTE or depth > 5 wrappers) is silently missed.
SELECT 'S10E_ALL_USER_SECURITY_DEFINER_INVENTORY' AS section,
       n.nspname AS schema_name,
       p.oid::regprocedure::text AS function_signature,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner,
       l.lanname AS function_language,
       p.proconfig,
       (
         p.prosrc ILIKE '%protect_product_stock_columns%'
         OR p.prosrc ILIKE '%prevent_movement_mutation%'
         OR p.prosrc ILIKE '%protect_reorder_queue_columns%'
         OR p.prosrc ILIKE '%inventory_movements%'
         OR p.prosrc ILIKE '%products%'
         OR p.prosrc ILIKE '%reorder_queue_items%'
         OR p.prosrc ILIKE '%product_cost_changes%'
         OR p.prosrc ILIKE '%inventory_import_batches%'
       ) AS directly_matched_in_s10b,
       (COALESCE(p.prosrc, '') ~* '\mexecute\M') AS has_dynamic_execute_token,
       (SELECT string_agg(r.rolname, ',' ORDER BY r.rolname)
        FROM pg_catalog.pg_roles AS r
        WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
          AND pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE')) AS exec_roles,
       EXISTS (
         SELECT 1
         FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS acl
         WHERE acl.grantee = 0::oid AND acl.privilege_type = 'EXECUTE'
       ) AS public_exec,
       md5(p.prosrc) AS source_md5
FROM pg_catalog.pg_proc AS p
JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
WHERE p.prosecdef
  AND p.prokind = 'f'
  AND n.nspname NOT IN (
    'pg_catalog', 'information_schema', 'pg_toast',
    'auth', 'storage', 'realtime', 'extensions',
    'graphql', 'graphql_public', 'pgbouncer',
    'pgsodium', 'pgsodium_masks', 'supabase_migrations',
    'vault', 'net', 'supabase_functions'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dep
    WHERE dep.classid = 'pg_catalog.pg_proc'::regclass
      AND dep.objid = p.oid
      AND dep.deptype = 'e'
  )
ORDER BY n.nspname, function_signature;

-- S10F: Explicit catalog limitations on function call-chain analysis.
SELECT 'S10F_CALL_CHAIN_INSPECTION_LIMITATIONS' AS section,
       'PostgreSQL does NOT record pg_depend entries for table or function references inside opaque AS $$...$$ function bodies (including plpgsql and quoted sql); only SQL-standard BEGIN ATOMIC bodies and signature/rowtype references appear in pg_depend.' AS pg_depend_limitation,
       'S10D source-text inference (\m<proname>\s*\() is heuristic only: it can yield false positives (comments, string literals, same-named overloads) and false negatives (dynamic EXECUTE, format(), regprocedure/trigger indirection, or call depth > 5).' AS source_text_inference_limitation,
       'NOT COMPLETE CALL-CHAIN PROOF: Manually audit every SECURITY DEFINER function returned in S10E (especially any with has_dynamic_execute_token = true or directly_matched_in_s10b = false).' AS proof_boundary;

-- ----------------------------------------------------------------------------
-- S11. L1 retained RPC hardening. Full definitions emitted here for manual
--      comparison with Stage 1; no common lock mode or overload assumed.
-- ----------------------------------------------------------------------------
SELECT 'S11_L1_RETAINED_RPC_OVERLOADS' AS section,
       p.oid::regprocedure::text AS function_signature,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       pg_catalog.pg_get_function_result(p.oid) AS result_type,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef, p.proconfig,
       COALESCE(
         (SELECT string_agg(
                   (CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END)
                   || ':' || a.privilege_type || ':grantable=' || a.is_grantable
                   || ':grantor=' || pg_catalog.pg_get_userbyid(a.grantor),
                   ',' ORDER BY a.grantee, a.privilege_type
                 )
          FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a),
         '(no explicit ACL rows)'
       ) AS acl_entries,
       EXISTS (
         SELECT 1
         FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
         WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE'
       ) AS public_execute_acl,
       (SELECT string_agg(r.rolname, ',' ORDER BY r.rolname)
        FROM pg_catalog.pg_roles r
        WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
          AND pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE')) AS effective_execute_roles,
       md5(p.prosrc) AS source_md5,
       pg_catalog.pg_get_functiondef(p.oid) AS function_definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prokind = 'f'
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dep
    WHERE dep.classid = 'pg_catalog.pg_proc'::regclass
      AND dep.objid = p.oid
      AND dep.deptype = 'e'
  )
  AND p.proname IN ('import_inventory_batch', 'adjust_inventory_stock', 'receive_reorder_item')
ORDER BY p.proname, function_signature;

-- ----------------------------------------------------------------------------
-- S12. L2 deletion/anonymization and reorder receipt protections.
-- ----------------------------------------------------------------------------
SELECT 'S12A_L2_RELEVANT_TRIGGERS' AS section,
       t.tgrelid::regclass::text AS relation_name, t.tgname, t.tgenabled,
       pg_catalog.pg_get_triggerdef(t.oid, true) AS trigger_definition,
       p.oid::regprocedure::text AS function_signature,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner, p.prosecdef, p.proconfig,
       l.lanname AS function_language,
       CASE
         WHEN l.lanname NOT IN ('c', 'internal')
         THEN pg_catalog.pg_get_functiondef(p.oid)
         ELSE '(unsupported ' || l.lanname::text || '-language function; pg_get_functiondef skipped)'
       END AS function_definition
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
JOIN pg_catalog.pg_language l ON l.oid = p.prolang
WHERE NOT t.tgisinternal
  AND p.prokind = 'f'
  AND t.tgrelid IN (
    pg_catalog.to_regclass('public.inventory_movements'),
    pg_catalog.to_regclass('public.reorder_queue_items'),
    pg_catalog.to_regclass('public.sales'),
    pg_catalog.to_regclass('public.profiles'),
    pg_catalog.to_regclass('auth.users')
  )
ORDER BY relation_name, t.tgname;

SELECT 'S12B_L2_RELEVANT_FUNCTIONS' AS section,
       p.oid::regprocedure::text AS function_signature,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner, p.prosecdef, p.proconfig,
       pg_catalog.pg_get_functiondef(p.oid) AS function_definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prokind = 'f'
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dep
    WHERE dep.classid = 'pg_catalog.pg_proc'::regclass
      AND dep.objid = p.oid
      AND dep.deptype = 'e'
  )
  AND (
    p.proname IN ('prevent_movement_mutation', 'protect_reorder_queue_columns', 'prevent_sales_mutation', 'anonymize_former_employee')
    OR p.prosrc ILIKE '%queued_by%'
    OR p.prosrc ILIKE '%created_by%'
  )
ORDER BY function_signature;

-- ----------------------------------------------------------------------------
-- S13. product_cost_changes full metadata, security, dependencies and indexes.
-- ----------------------------------------------------------------------------
SELECT 'S13A_PRODUCT_COST_CHANGES_META' AS section,
       c.oid::regclass::text AS relation_name, pg_catalog.pg_get_userbyid(c.relowner) AS owner,
       c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.relreplident, c.reloptions
FROM pg_catalog.pg_class c
WHERE c.oid = pg_catalog.to_regclass('public.product_cost_changes');

SELECT 'S13B_PRODUCT_COST_CHANGES_INDEXES' AS section,
       i.indexname, i.indexdef
FROM pg_catalog.pg_indexes i
WHERE i.schemaname = 'public' AND i.tablename = 'product_cost_changes'
ORDER BY i.indexname;

SELECT 'S13C_PRODUCT_COST_CHANGES_POLICIES' AS section,
       pol.polname, pol.polcmd, pol.polpermissive,
       ARRAY(
         SELECT CASE WHEN u.role_oid = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(u.role_oid) END
         FROM unnest(pol.polroles) u(role_oid)
         ORDER BY 1
       ) AS roles,
       pg_catalog.pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
       pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid) AS with_check_expr
FROM pg_catalog.pg_policy pol
WHERE pol.polrelid = pg_catalog.to_regclass('public.product_cost_changes')
ORDER BY pol.polname;

SELECT 'S13C2_PRODUCT_COST_CHANGES_DIRECT_ACL' AS section,
       CASE WHEN acl.grantee = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(acl.grantee) END AS grantee,
       acl.privilege_type, acl.is_grantable, pg_catalog.pg_get_userbyid(acl.grantor) AS grantor,
       c.relacl IS NULL AS uses_default_acl
FROM pg_catalog.pg_class c
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) acl
WHERE c.oid = pg_catalog.to_regclass('public.product_cost_changes')
ORDER BY grantee, acl.privilege_type;

SELECT 'S13D_PRODUCT_COST_CHANGES_TRIGGERS' AS section,
       t.tgname, t.tgenabled, pg_catalog.pg_get_triggerdef(t.oid, true) AS trigger_definition,
       p.oid::regprocedure::text AS trigger_function, pg_catalog.pg_get_userbyid(p.proowner) AS function_owner,
       p.prosecdef, p.proconfig
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
WHERE t.tgrelid = pg_catalog.to_regclass('public.product_cost_changes')
  AND NOT t.tgisinternal
ORDER BY t.tgname;

SELECT 'S13E_PRODUCT_COST_CHANGES_EFFECTIVE_PRIVILEGES' AS section,
       c.oid::regclass::text AS relation_name,
       r.rolname AS role_name,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT') AS can_select,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete
FROM pg_catalog.pg_class c
CROSS JOIN pg_catalog.pg_roles r
WHERE c.oid = pg_catalog.to_regclass('public.product_cost_changes')
  AND r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
ORDER BY r.rolname;

SELECT 'S13F_PRODUCT_COST_CHANGES_DEPENDENCIES' AS section,
       d.deptype,
       d.classid::regclass::text AS dependent_catalog,
       d.objid::text AS dependent_object_oid,
       pg_catalog.pg_describe_object(d.classid, d.objid, d.objsubid) AS dependent_object,
       d.refclassid::regclass::text AS referenced_catalog,
       d.refobjid::text AS referenced_object_oid,
       d.refobjsubid,
       pg_catalog.pg_describe_object(d.refclassid, d.refobjid, d.refobjsubid) AS referenced_object
FROM pg_catalog.pg_depend d
WHERE (d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = pg_catalog.to_regclass('public.product_cost_changes'))
   OR (d.refclassid = 'pg_catalog.pg_class'::regclass AND d.refobjid = pg_catalog.to_regclass('public.product_cost_changes'))
ORDER BY d.deptype, dependent_catalog, dependent_object;

-- ----------------------------------------------------------------------------
-- S14. inventory_import_batches: determine retained vs migration-introduced
--      from installed metadata; inspect full table/security/index surface.
-- ----------------------------------------------------------------------------
SELECT 'S14A_INVENTORY_IMPORT_BATCHES_META' AS section,
       c.oid::regclass::text AS relation_name, pg_catalog.pg_get_userbyid(c.relowner) AS owner,
       c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.relreplident, c.reloptions
FROM pg_catalog.pg_class c
WHERE c.oid = pg_catalog.to_regclass('public.inventory_import_batches');

SELECT 'S14B_INVENTORY_IMPORT_BATCHES_INDEXES' AS section,
       i.indexname, i.indexdef
FROM pg_catalog.pg_indexes i
WHERE i.schemaname = 'public' AND i.tablename = 'inventory_import_batches'
ORDER BY i.indexname;

SELECT 'S14C_INVENTORY_IMPORT_BATCHES_POLICIES' AS section,
       pol.polname, pol.polcmd, pol.polpermissive,
       ARRAY(
         SELECT CASE WHEN u.role_oid = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(u.role_oid) END
         FROM unnest(pol.polroles) u(role_oid)
         ORDER BY 1
       ) AS roles,
       pg_catalog.pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
       pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid) AS with_check_expr
FROM pg_catalog.pg_policy pol
WHERE pol.polrelid = pg_catalog.to_regclass('public.inventory_import_batches')
ORDER BY pol.polname;

SELECT 'S14C2_INVENTORY_IMPORT_BATCHES_DIRECT_ACL' AS section,
       CASE WHEN acl.grantee = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(acl.grantee) END AS grantee,
       acl.privilege_type, acl.is_grantable, pg_catalog.pg_get_userbyid(acl.grantor) AS grantor,
       c.relacl IS NULL AS uses_default_acl
FROM pg_catalog.pg_class c
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) acl
WHERE c.oid = pg_catalog.to_regclass('public.inventory_import_batches')
ORDER BY grantee, acl.privilege_type;

SELECT 'S14D_INVENTORY_IMPORT_BATCHES_TRIGGERS' AS section,
       t.tgname, t.tgenabled, pg_catalog.pg_get_triggerdef(t.oid, true) AS trigger_definition,
       p.oid::regprocedure::text AS trigger_function, pg_catalog.pg_get_userbyid(p.proowner) AS function_owner,
       p.prosecdef, p.proconfig
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
WHERE t.tgrelid = pg_catalog.to_regclass('public.inventory_import_batches')
  AND NOT t.tgisinternal
ORDER BY t.tgname;

SELECT 'S14E_INVENTORY_IMPORT_BATCHES_EFFECTIVE_PRIVILEGES' AS section,
       c.oid::regclass::text AS relation_name,
       r.rolname AS role_name,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT') AS can_select,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete
FROM pg_catalog.pg_class c
CROSS JOIN pg_catalog.pg_roles r
WHERE c.oid = pg_catalog.to_regclass('public.inventory_import_batches')
  AND r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
ORDER BY r.rolname;

SELECT 'S14F_INVENTORY_IMPORT_BATCHES_DEPENDENCIES' AS section,
       d.deptype,
       d.classid::regclass::text AS dependent_catalog,
       d.objid::text AS dependent_object_oid,
       pg_catalog.pg_describe_object(d.classid, d.objid, d.objsubid) AS dependent_object,
       d.refclassid::regclass::text AS referenced_catalog,
       d.refobjid::text AS referenced_object_oid,
       d.refobjsubid,
       pg_catalog.pg_describe_object(d.refclassid, d.refobjid, d.refobjsubid) AS referenced_object
FROM pg_catalog.pg_depend d
WHERE (d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = pg_catalog.to_regclass('public.inventory_import_batches'))
   OR (d.refclassid = 'pg_catalog.pg_class'::regclass AND d.refobjid = pg_catalog.to_regclass('public.inventory_import_batches'))
ORDER BY d.deptype, dependent_catalog, dependent_object;

-- ----------------------------------------------------------------------------
-- S15. Actual Phase 3A RPC overload inventory, definitions and privilege paths.
--      Installed identity arguments are read from catalogs; no signature guessed.
--      Retained RPC bodies are emitted once in S11 (referenced here to avoid
--      duplicate output); v2/cost RPC bodies are emitted in full here.
-- ----------------------------------------------------------------------------
SELECT 'S15_PHASE3A_RPC_OVERLOADS' AS section,
       p.proname, p.oid::regprocedure::text AS function_signature,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       pg_catalog.pg_get_function_result(p.oid) AS result_type,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner, p.prosecdef, p.proconfig,
       p.proacl IS NULL AS uses_default_function_acl,
       COALESCE(
         (SELECT string_agg(
                   (CASE WHEN acl.grantee = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(acl.grantee) END)
                   || ':' || acl.privilege_type || ':grantable=' || acl.is_grantable
                   || ':grantor=' || pg_catalog.pg_get_userbyid(acl.grantor),
                   ',' ORDER BY acl.grantee, acl.privilege_type
                 )
          FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl),
         '(no explicit ACL rows)'
       ) AS acl_entries,
       EXISTS (
         SELECT 1
         FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
         WHERE acl.grantee = 0::oid AND acl.privilege_type = 'EXECUTE'
       ) AS public_execute_acl,
       (SELECT string_agg(r.rolname || '=' || pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE'), ',' ORDER BY r.rolname)
        FROM pg_catalog.pg_roles r
        WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')) AS effective_execute_by_role,
       md5(p.prosrc) AS source_md5,
       CASE
         WHEN p.proname IN ('import_inventory_batch_v2', 'adjust_inventory_stock_v2', 'update_product_unit_cost')
         THEN pg_catalog.pg_get_functiondef(p.oid)
         ELSE '(retained RPC body emitted in S11_L1_RETAINED_RPC_OVERLOADS)'
       END AS function_definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prokind = 'f'
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dep
    WHERE dep.classid = 'pg_catalog.pg_proc'::regclass
      AND dep.objid = p.oid
      AND dep.deptype = 'e'
  )
  AND p.proname IN (
    'import_inventory_batch', 'adjust_inventory_stock', 'receive_reorder_item',
    'import_inventory_batch_v2', 'adjust_inventory_stock_v2', 'update_product_unit_cost'
  )
ORDER BY p.proname, function_signature;

SELECT 'S15B_PHASE3A_RPC_DIRECT_ACL_ENTRIES' AS section,
       p.oid::regprocedure::text AS function_signature,
       CASE WHEN acl.grantee = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(acl.grantee) END AS grantee,
       acl.privilege_type, acl.is_grantable, pg_catalog.pg_get_userbyid(acl.grantor) AS grantor,
       p.proacl IS NULL AS uses_default_function_acl
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
WHERE n.nspname = 'public'
  AND p.prokind = 'f'
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dep
    WHERE dep.classid = 'pg_catalog.pg_proc'::regclass
      AND dep.objid = p.oid
      AND dep.deptype = 'e'
  )
  AND p.proname IN (
    'import_inventory_batch', 'adjust_inventory_stock', 'receive_reorder_item',
    'import_inventory_batch_v2', 'adjust_inventory_stock_v2', 'update_product_unit_cost'
  )
ORDER BY function_signature, grantee, acl.privilege_type;

-- ----------------------------------------------------------------------------
-- S16. Sequence ownership, dependency, parameters, explicit/default ACLs
--      (using lowercase 's' for acldefault OBJECT_SEQUENCE), effective
--      USAGE/SELECT/UPDATE rights, and public schema default ACLs across
--      tables ('r'), sequences ('S'), and functions ('f').
-- ----------------------------------------------------------------------------
SELECT 'S16A_PHASE3A_SEQUENCES' AS section,
       s.oid::regclass::text AS sequence_name,
       pg_catalog.pg_get_userbyid(s.relowner) AS sequence_owner,
       dep.refobjid::regclass::text AS owned_by_relation,
       a.attname AS owned_by_column,
       ps.seqtypid::regtype::text AS sequence_data_type,
       ps.seqstart, ps.seqincrement, ps.seqmax, ps.seqmin, ps.seqcache, ps.seqcycle,
       s.relacl IS NULL AS uses_default_acl
FROM pg_catalog.pg_class s
JOIN pg_catalog.pg_namespace ns ON ns.oid = s.relnamespace
JOIN pg_catalog.pg_sequence ps ON ps.seqrelid = s.oid
LEFT JOIN pg_catalog.pg_depend dep
  ON dep.classid = 'pg_catalog.pg_class'::regclass
 AND dep.objid = s.oid
 AND dep.refclassid = 'pg_catalog.pg_class'::regclass
 AND dep.deptype IN ('a', 'i')
 AND dep.refobjsubid > 0
LEFT JOIN pg_catalog.pg_attribute a
  ON a.attrelid = dep.refobjid
 AND a.attnum = dep.refobjsubid
WHERE ns.nspname = 'public'
  AND s.relkind = 'S'
  AND (
    dep.refobjid IN (
      pg_catalog.to_regclass('public.products'),
      pg_catalog.to_regclass('public.inventory_movements'),
      pg_catalog.to_regclass('public.reorder_queue_items'),
      pg_catalog.to_regclass('public.product_cost_changes'),
      pg_catalog.to_regclass('public.inventory_import_batches')
    )
    OR s.relname ILIKE '%inventory%'
    OR s.relname ILIKE '%product%'
    OR s.relname ILIKE '%reorder%'
    OR s.relname ILIKE '%cost_change%'
  )
ORDER BY sequence_name;

SELECT 'S16B_PHASE3A_SEQUENCE_ACL_DIRECT' AS section,
       s.oid::regclass::text AS sequence_name,
       CASE WHEN acl.grantee = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(acl.grantee) END AS grantee,
       acl.privilege_type, acl.is_grantable, pg_catalog.pg_get_userbyid(acl.grantor) AS grantor,
       s.relacl IS NULL AS acl_was_defaulted
FROM pg_catalog.pg_class s
JOIN pg_catalog.pg_namespace ns ON ns.oid = s.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(s.relacl, pg_catalog.acldefault('s', s.relowner))) acl
WHERE ns.nspname = 'public'
  AND s.relkind = 'S'
  AND (
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_depend d
      WHERE d.classid = 'pg_catalog.pg_class'::regclass
        AND d.objid = s.oid
        AND d.refclassid = 'pg_catalog.pg_class'::regclass
        AND d.deptype IN ('a', 'i')
        AND d.refobjsubid > 0
        AND d.refobjid IN (
          pg_catalog.to_regclass('public.products'),
          pg_catalog.to_regclass('public.inventory_movements'),
          pg_catalog.to_regclass('public.reorder_queue_items'),
          pg_catalog.to_regclass('public.product_cost_changes'),
          pg_catalog.to_regclass('public.inventory_import_batches')
        )
    )
    OR s.relname ILIKE '%inventory%'
    OR s.relname ILIKE '%product%'
    OR s.relname ILIKE '%reorder%'
    OR s.relname ILIKE '%cost_change%'
  )
ORDER BY sequence_name, grantee, acl.privilege_type;

SELECT 'S16C_PHASE3A_SEQUENCE_EFFECTIVE_PRIVILEGES' AS section,
       s.oid::regclass::text AS sequence_name,
       r.rolname AS role_name,
       pg_catalog.has_sequence_privilege(r.oid, s.oid, 'USAGE') AS effective_usage,
       pg_catalog.has_sequence_privilege(r.oid, s.oid, 'SELECT') AS effective_select,
       pg_catalog.has_sequence_privilege(r.oid, s.oid, 'UPDATE') AS effective_update
FROM pg_catalog.pg_class s
JOIN pg_catalog.pg_namespace ns ON ns.oid = s.relnamespace
CROSS JOIN pg_catalog.pg_roles r
WHERE ns.nspname = 'public'
  AND s.relkind = 'S'
  AND r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
  AND (
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_depend d
      WHERE d.classid = 'pg_catalog.pg_class'::regclass
        AND d.objid = s.oid
        AND d.refclassid = 'pg_catalog.pg_class'::regclass
        AND d.deptype IN ('a', 'i')
        AND d.refobjsubid > 0
        AND d.refobjid IN (
          pg_catalog.to_regclass('public.products'),
          pg_catalog.to_regclass('public.inventory_movements'),
          pg_catalog.to_regclass('public.reorder_queue_items'),
          pg_catalog.to_regclass('public.product_cost_changes'),
          pg_catalog.to_regclass('public.inventory_import_batches')
        )
    )
    OR s.relname ILIKE '%inventory%'
    OR s.relname ILIKE '%product%'
    OR s.relname ILIKE '%reorder%'
    OR s.relname ILIKE '%cost_change%'
  )
ORDER BY sequence_name, role_name;

SELECT 'S16D_PUBLIC_SCHEMA_DEFAULT_ACLS' AS section,
       pg_catalog.pg_get_userbyid(d.defaclrole) AS default_acl_owner,
       COALESCE(n.nspname, '<GLOBAL>') AS schema_name,
       d.defaclobjtype,
       CASE d.defaclobjtype
         WHEN 'r' THEN 'table'
         WHEN 'S' THEN 'sequence'
         WHEN 'f' THEN 'function'
         ELSE d.defaclobjtype::text
       END AS object_type_label,
       CASE WHEN acl.grantee = 0::oid THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(acl.grantee) END AS grantee,
       acl.privilege_type, acl.is_grantable, pg_catalog.pg_get_userbyid(acl.grantor) AS grantor
FROM pg_catalog.pg_default_acl d
LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(d.defaclacl) acl
WHERE d.defaclobjtype IN ('r', 'S', 'f')
  AND (d.defaclnamespace = 0::oid OR n.nspname = 'public')
ORDER BY default_acl_owner, schema_name, d.defaclobjtype, grantee, acl.privilege_type;

-- ----------------------------------------------------------------------------
-- S17. Consolidated status/boundary report. Presence checks are factual only;
--      output does not claim a migration was applied or an RPC is correct.
-- ----------------------------------------------------------------------------
SELECT 'S17A_PHASE3A_REQUIRED_OBJECT_STATUS' AS section,
       z.phase_scope, z.object_name, z.status
FROM (
  SELECT '013'::text AS phase_scope, 'products.cost_revision'::text AS object_name,
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.products') AND a.attname = 'cost_revision' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'PRESENT' ELSE 'MISSING' END AS status
  UNION ALL SELECT '013', 'products.cost_updated_at',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.products') AND a.attname = 'cost_updated_at' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'PRESENT' ELSE 'MISSING' END
  UNION ALL SELECT '013', 'inventory_movements.movement_seq',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.inventory_movements') AND a.attname = 'movement_seq' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'PRESENT' ELSE 'MISSING' END
  UNION ALL SELECT '013', 'inventory_movements.reference_type',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.inventory_movements') AND a.attname = 'reference_type' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'PRESENT' ELSE 'MISSING' END
  UNION ALL SELECT '013', 'inventory_movements.idempotency_key',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.inventory_movements') AND a.attname = 'idempotency_key' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'PRESENT' ELSE 'MISSING' END
  UNION ALL SELECT '013', 'inventory_movements.reverses_movement_id',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = pg_catalog.to_regclass('public.inventory_movements') AND a.attname = 'reverses_movement_id' AND a.attnum > 0 AND NOT a.attisdropped) THEN 'PRESENT' ELSE 'MISSING' END
  UNION ALL SELECT '014', 'inventory_import_batches',
         CASE WHEN pg_catalog.to_regclass('public.inventory_import_batches') IS NOT NULL THEN 'PRESENT' ELSE 'MISSING' END
  UNION ALL SELECT '014', 'product_cost_changes',
         CASE WHEN pg_catalog.to_regclass('public.product_cost_changes') IS NOT NULL THEN 'PRESENT' ELSE 'MISSING' END
  UNION ALL SELECT '014', 'import_inventory_batch_v2',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'import_inventory_batch_v2') THEN 'PRESENT' ELSE 'MISSING' END
  UNION ALL SELECT '014', 'adjust_inventory_stock_v2',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'adjust_inventory_stock_v2') THEN 'PRESENT' ELSE 'MISSING' END
  UNION ALL SELECT '014', 'update_product_unit_cost',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'update_product_unit_cost') THEN 'PRESENT' ELSE 'MISSING' END
) z(phase_scope, object_name, status)
ORDER BY z.phase_scope, z.object_name;

SELECT 'S17A2_PHASE3A_SPEC_CLARIFICATIONS' AS section,
       '013-014'::text AS phase_scope,
       'public.reorder_queue_items (Phase 3A receipt columns)'::text AS subject,
       'CLARIFICATION_REQUIRED'::text AS status,
       'See S09D/S09E: retained 002 columns are checked explicitly; frozen Stage 2 Final Refinement & Closure assigned partial-receiving columns to excluded Phase 3B Migration 015 and froze no exact additive Phase 3A receipt column names on reorder_queue_items.' AS detail;

SELECT 'S17B_MIGRATION_LEDGER_AVAILABILITY' AS section,
       pg_catalog.to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS migration_ledger_present,
       CASE WHEN pg_catalog.to_regclass('supabase_migrations.schema_migrations') IS NULL
            THEN 'UNRESOLVED: migration ledger relation absent'
            ELSE 'Ledger relation present; inspect recorded versions separately against deployment source of truth' END AS interpretation;

SELECT 'S17C_EXPLICIT_PHASE_BOUNDARIES' AS section,
       'Phase 3A: migrations 013-014 only; prerequisite hardening, product cost revision/history, inventory movement sequence/linkage, import batches and approved RPCs.' AS phase_3a_scope,
       'Phase 3B EXCLUDED: migration 015, business model/item classification, measurement units, unit conversions, partial receiving, receive_reorder_item_v2.' AS phase_3b_exclusion,
       'Phase 3C EXCLUDED: migrations 016-019, BOMs, production runs/consumption, wastage, full reversals, partial corrections and Profit Report V2.' AS phase_3c_exclusion;

-- Static/manual checks still required after results are collected:
-- * Compare each retained RPC separately with Stage 1 L1 requirements, including
--   profiles FOR SHARE first, profile/business lock order, 5s lock_timeout,
--   product locks ORDER BY id ASC, and the RPC-specific remaining lock mode.
-- * Confirm receive_reorder_item writes inventory_movements.reference_id=p_reorder_id.
-- * Verify L2 permits only created_by and queued_by NOT NULL->NULL transitions.
-- * Trace SECURITY DEFINER call chains and CURRENT_USER behavior from full
--   definitions; catalog dependency metadata cannot prove dynamic call paths.
-- * Verify update_product_unit_cost against the frozen Stage 2 signature:
--   (p_product_id uuid, p_idempotency_key uuid, p_new_unit_cost numeric,
--    p_reason text). The query intentionally discovers actual overloads.
-- * Compare the complete in-scope relation inventory to frozen Stage 2 and
--   migration source files; catalog presence alone cannot prove intended scope.
-- * Effective privilege checks cover named platform roles and membership-based
--   privilege resolution; they are not an exhaustive enumeration of every role.

ROLLBACK;
