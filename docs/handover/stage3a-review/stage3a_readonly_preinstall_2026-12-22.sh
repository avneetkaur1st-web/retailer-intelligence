env -i \
  HOME="$HOME" \
  PATH="/opt/homebrew/opt/libpq@17/bin:/usr/bin:/bin" \
  PGHOST="db.wpqhaudrhvbulfejmvkk.supabase.co" \
  PGPORT="5432" \
  PGDATABASE="postgres" \
  PGUSER="postgres" \
  PGSSLMODE="verify-full" \
  PGPASSFILE="/Users/sejalsaraf/.config/ri-stage9/pgpass" \
  PGSSLROOTCERT="/Users/sejalsaraf/.config/ri-stage9/supabase-ca.crt" \
  /bin/bash -s <<'STAGE3A_PREFLIGHT'

set -euo pipefail

cd /Users/sejalsaraf/Documents/retailer-intelligence

# Existing offline connection and checksum safety gate.
bash supabase/tests/stage3a/run_tests.sh guard-check

# No database connection has occurred before this point.
/opt/homebrew/opt/libpq@17/bin/psql \
  -X -w \
  -v ON_ERROR_STOP=1 \
  -v rt_expected_sysid=7719508020808222182 \
  --dbname="host=db.wpqhaudrhvbulfejmvkk.supabase.co port=5432 dbname=postgres user=postgres sslmode=verify-full gssencmode=disable connect_timeout=15 application_name=ri-stage3a-readonly-preflight" \
  -f - <<'SQL'

\set ON_ERROR_STOP on
BEGIN READ ONLY;

SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;

\pset pager off

-- ============================================================
-- 1. MANDATORY IDENTITY GATE
-- ============================================================

\echo '=== 1. SERVER IDENTITY GATE ==='

DO $identity$
DECLARE
    actual_sysid text;
BEGIN
    SELECT system_identifier::text
      INTO actual_sysid
      FROM pg_catalog.pg_control_system();

    IF actual_sysid IS DISTINCT FROM '7719508020808222182' THEN
        RAISE EXCEPTION 'STOP: unexpected PostgreSQL system identifier';
    END IF;

    IF current_database() <> 'postgres'
       OR current_user <> 'postgres'
       OR session_user <> 'postgres' THEN
        RAISE EXCEPTION 'STOP: unexpected database or role';
    END IF;

    IF current_setting('server_version_num')::integer / 10000 <> 17 THEN
        RAISE EXCEPTION 'STOP: PostgreSQL major version is not 17';
    END IF;

    IF current_setting('transaction_read_only') <> 'on' THEN
        RAISE EXCEPTION 'STOP: transaction is not read-only';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM pg_catalog.pg_stat_ssl
         WHERE pid = pg_backend_pid()
           AND ssl
    ) THEN
        RAISE EXCEPTION 'STOP: TLS is not active';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM pg_catalog.pg_roles
         WHERE rolname = current_user
           AND rolbypassrls
    ) THEN
        RAISE EXCEPTION 'STOP: postgres lacks BYPASSRLS';
    END IF;

    RAISE NOTICE 'IDENTITY_GATE_PASS';
END
$identity$;

SELECT
    c.system_identifier::text AS system_identifier,
    current_database() AS database_name,
    current_user AS current_role,
    session_user AS session_role,
    current_setting('server_version') AS server_version,
    current_setting('transaction_read_only') AS read_only,
    r.rolbypassrls AS bypass_rls,
    s.ssl AS tls_active,
    s.version AS tls_version,
    s.cipher AS tls_cipher
FROM pg_catalog.pg_control_system() AS c
CROSS JOIN pg_catalog.pg_roles AS r
CROSS JOIN pg_catalog.pg_stat_ssl AS s
WHERE r.rolname = current_user
  AND s.pid = pg_backend_pid();

-- ============================================================
-- 2. ACTIVE TRANSACTIONS, LOCKS AND VACUUM
-- ============================================================

\echo '=== 2. ACTIVE TRANSACTIONS ==='

SELECT
    pid,
    backend_type,
    usename AS database_role,
    application_name,
    state,
    xact_start,
    clock_timestamp() - xact_start AS transaction_age,
    query_start,
    wait_event_type,
    wait_event,
    pg_blocking_pids(pid) AS blocking_pids
FROM pg_catalog.pg_stat_activity
WHERE datname = current_database()
  AND pid <> pg_backend_pid()
  AND (
      xact_start IS NOT NULL
      OR state = 'active'
      OR backend_type = 'autovacuum worker'
  )
ORDER BY xact_start NULLS LAST, pid;

\echo '=== 2A. RELEVANT RELATION LOCKS ==='

SELECT
    n.nspname AS schema_name,
    c.relname AS relation_name,
    l.pid,
    a.backend_type,
    a.usename AS database_role,
    a.application_name,
    a.state,
    a.xact_start,
    clock_timestamp() - a.xact_start AS transaction_age,
    l.mode,
    l.granted,
    l.waitstart,
    CASE WHEN l.pid IS NOT NULL
         THEN pg_blocking_pids(l.pid)
    END AS blocking_pids
FROM pg_catalog.pg_locks AS l
JOIN pg_catalog.pg_class AS c
  ON c.oid = l.relation
JOIN pg_catalog.pg_namespace AS n
  ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_stat_activity AS a
  ON a.pid = l.pid
WHERE l.database = (
    SELECT oid
    FROM pg_catalog.pg_database
    WHERE datname = current_database()
)
AND n.nspname = 'public'
AND c.relname IN (
    'profiles', 'businesses', 'reorder_queue_items',
    'products', 'inventory_movements',
    'sales', 'sale_items', 'business_invoice_counters'
)
AND l.pid IS DISTINCT FROM pg_backend_pid()
ORDER BY c.relname, l.granted, l.pid;

\echo '=== 2B. VACUUM ACTIVITY ==='

SELECT
    v.pid,
    n.nspname AS schema_name,
    c.relname AS relation_name,
    a.backend_type,
    a.application_name,
    v.phase,
    v.heap_blks_total,
    v.heap_blks_scanned,
    v.heap_blks_vacuumed,
    a.xact_start,
    clock_timestamp() - a.xact_start AS transaction_age
FROM pg_catalog.pg_stat_progress_vacuum AS v
JOIN pg_catalog.pg_class AS c
  ON c.oid = v.relid
JOIN pg_catalog.pg_namespace AS n
  ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_stat_activity AS a
  ON a.pid = v.pid
WHERE v.datid = (
    SELECT oid
    FROM pg_catalog.pg_database
    WHERE datname = current_database()
)
  AND n.nspname = 'public'
  AND c.relname IN (
      'profiles', 'businesses', 'reorder_queue_items',
      'products', 'inventory_movements',
      'sales', 'sale_items', 'business_invoice_counters'
  )
ORDER BY v.pid;

-- ============================================================
-- 3. MIGRATION-HISTORY RECORDS
-- ============================================================

\echo '=== 3. MIGRATION HISTORY ==='

SELECT (
    to_regclass('supabase_migrations.schema_migrations')
    IS NOT NULL
) AS migration_history_exists
\gset

\if :migration_history_exists

SELECT version::text AS recorded_migration_version
FROM supabase_migrations.schema_migrations
ORDER BY version;

SELECT
    lpad(n::text, 3, '0') AS migration,
    CASE WHEN EXISTS (
        SELECT 1
        FROM supabase_migrations.schema_migrations AS m
        WHERE m.version::text = lpad(n::text, 3, '0')
    )
    THEN 'RECORDED'
    ELSE 'NOT RECORDED UNDER EXACT VERSION'
    END AS history_status
FROM generate_series(2, 15) AS g(n);

\else

\echo 'Migration-history table absent; installation must be reconciled through catalog evidence.'

\endif

-- ============================================================
-- 4. REQUIRED BASELINE RELATIONS
-- ============================================================

\echo '=== 4. REQUIRED BASELINE RELATIONS ==='

SELECT
    object_name,
    CASE
        WHEN to_regclass(object_name) IS NOT NULL
        THEN 'PRESENT'
        ELSE 'MISSING'
    END AS status
FROM unnest(ARRAY[
    'auth.users',
    'public.profiles',
    'public.businesses',
    'public.products',
    'public.inventory_movements',
    'public.reorder_queue_items',
    'public.v_products_with_aging',
    'public.business_invoice_counters',
    'public.sales',
    'public.sale_items'
]) AS required(object_name);

DO $baseline$
DECLARE
    required_name text;
BEGIN
    FOREACH required_name IN ARRAY ARRAY[
        'auth.users',
        'public.profiles',
        'public.businesses',
        'public.products',
        'public.inventory_movements',
        'public.reorder_queue_items',
        'public.v_products_with_aging',
        'public.business_invoice_counters',
        'public.sales',
        'public.sale_items'
    ]
    LOOP
        IF to_regclass(required_name) IS NULL THEN
            RAISE EXCEPTION
                'STOP: required baseline object missing: %',
                required_name;
        END IF;
    END LOOP;
END
$baseline$;

-- ============================================================
-- 5. STAGE 3A / 3B ABSENCE CHECK
-- ============================================================

\echo '=== 5. STAGE 3 MIGRATION STATE ==='

\i supabase/tests/stage3a/support/state.sql

DO $absence$
BEGIN
    IF to_regnamespace('rt_ref') IS NOT NULL
       OR to_regclass('public.inventory_import_batches') IS NOT NULL
       OR to_regclass('public.product_cost_changes') IS NOT NULL
       OR to_regclass('public.stock_receipts') IS NOT NULL
       OR to_regclass(
          'public.inventory_movements_movement_seq_seq'
       ) IS NOT NULL
       OR EXISTS (
           SELECT 1
           FROM pg_catalog.pg_attribute AS a
           WHERE NOT a.attisdropped
             AND (
                 (a.attrelid = 'public.products'::regclass
                  AND a.attname IN (
                      'cost_revision', 'cost_updated_at'
                  ))
                 OR
                 (a.attrelid =
                    'public.inventory_movements'::regclass
                  AND a.attname IN (
                      'movement_seq', 'idempotency_key',
                      'reference_type', 'reverses_movement_id',
                      'stock_receipt_id'
                  ))
                 OR
                 (a.attrelid =
                    'public.reorder_queue_items'::regclass
                  AND a.attname = 'received_quantity')
             )
       )
       OR EXISTS (
           SELECT 1
           FROM pg_catalog.pg_proc AS p
           WHERE p.pronamespace = 'public'::regnamespace
             AND p.proname IN (
                 'track_product_cost_revision',
                 'guard_inventory_movement_insert',
                 'write_product_cost_change',
                 'check_product_cost_transition',
                 'check_import_movement_batch',
                 'check_cost_change_revision_reached',
                 'adjust_inventory_stock_v2',
                 'import_inventory_batch_v2',
                 'update_product_unit_cost',
                 'queue_reorder_item',
                 'amend_reorder_item',
                 'transition_reorder_item',
                 'stock_receipt_result',
                 'save_stock_receipt',
                 'record_stock_receipt',
                 'receive_reorder_item_v2'
             )
       )
       OR EXISTS (
           SELECT 1
           FROM pg_catalog.pg_constraint
           WHERE conname IN (
               'rt_s3a_refuse_cost',
               'rt_s3b_refuse_received'
           )
       )
    THEN
        RAISE EXCEPTION
            'STOP: unexpected Stage 3 objects or test residue exist';
    END IF;

    RAISE NOTICE 'STAGE3_ABSENCE_GATE_PASS';
END
$absence$;

-- ============================================================
-- 6. STAGE 0 AND MIGRATIONS 002-004 FUNCTION FINGERPRINTS
-- ============================================================

\echo '=== 6. BASELINE FUNCTION FINGERPRINTS ==='

WITH expected(migration, signature, expected_md5) AS (
    VALUES
    ('Stage 0', 'auth.uid()',
     'cdef18c69c4f4cbbced2eaf81e628b49'),
    ('Stage 0', 'public.handle_new_user()',
     '835aee5f'),
    ('002', 'public.current_user_role()',
     '63a2a739c766ed71f4ebf20a2a5e7910'),
    ('002', 'public.is_retailer()',
     'e418b8da6120faebc6ea435599b834f9'),
    ('002', 'public.is_business_owner(uuid)',
     'c13396a33016e19aee96c9930aadfc22'),
    ('002', 'public.protect_business_columns()',
     '4f85d25a17c05205fbad170570f31658'),
    ('002', 'public.archive_business_on_profile_delete()',
     '3498fb529dae85db571499632af61e4d'),
    ('002', 'public.protect_product_stock_columns()',
     '5924c775b1659ba4ea291f8bfa6757f1'),
    ('002', 'public.prevent_movement_mutation()',
     '73fad4a719f59ea1e6a3998f21770447'),
    ('002', 'public.protect_reorder_queue_columns()',
     'b3408f03a9c92c8fdbdb168ccfaa8770'),
    ('002',
     'public.import_inventory_batch(uuid,jsonb,text,boolean)',
     '364ee6018317d2ffed82403514102977'),
    ('002',
     'public.adjust_inventory_stock(uuid,numeric,text,text)',
     '7192810c764fb15968a5454d47f2926a'),
    ('003',
     'public.receive_reorder_item(uuid,numeric,text)',
     'f02d16f077bbfe875c57701d6bf7a526'),
    ('004', 'public.prevent_sales_mutation()',
     '54c43834090f5119b11e9da93afe92c4'),
    ('004', 'public.prevent_sale_items_mutation()',
     '471c75f310b68ed44d130fdbca91d497'),
    ('004',
     'public.record_sale(uuid,uuid,text,jsonb,text,text,text)',
     'e03fb1825e8b7827880432b04896753c')
)
SELECT
    e.migration,
    e.signature,
    e.expected_md5,
    md5(p.prosrc) AS actual_md5,
    pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AS security_definer,
    CASE
        WHEN p.oid IS NULL THEN 'MISSING'
        WHEN left(md5(p.prosrc), length(e.expected_md5))
             = e.expected_md5 THEN 'MATCH'
        ELSE 'MISMATCH'
    END AS result
FROM expected AS e
LEFT JOIN pg_catalog.pg_proc AS p
  ON p.oid = to_regprocedure(e.signature)
ORDER BY e.migration, e.signature;

-- ============================================================
-- 7. STAGE 10 MIGRATIONS 005-012: REPRESENTATIVE OBJECTS
-- ============================================================

\echo '=== 7. STAGE 10 INSTALLATION MARKERS ==='

WITH markers(migration, object_kind, object_name) AS (
    VALUES
    ('005', 'relation', 'public.business_staff_counters'),
    ('005', 'relation', 'public.employees'),
    ('005', 'relation', 'public.employee_compensation'),
    ('005', 'relation', 'public.attendance_entries'),
    ('005', 'relation', 'public.attendance_day_marks'),
    ('005', 'relation', 'public.payroll_runs'),
    ('005', 'relation', 'public.payroll_lines'),
    ('005', 'relation', 'public.payroll_line_segments'),
    ('005', 'relation', 'public.payroll_adjustments'),
    ('005', 'relation', 'public.salary_payments'),
    ('005', 'relation', 'public.salary_payment_reversals'),
    ('005', 'relation', 'public.staff_expenses'),
    ('005', 'relation', 'public.business_expense_refunds'),
    ('005', 'relation', 'public.reimbursement_payments'),
    ('005', 'relation', 'public.reimbursement_payment_reversals'),
    ('005', 'relation', 'public.v_employee_compensation_effective'),
    ('005', 'relation', 'public.v_payroll_employee_balances'),
    ('005', 'relation', 'public.v_staff_expense_balances'),
    ('005', 'relation', 'public.v_attendance_day_conflicts'),
    ('006', 'function', 'create_employee'),
    ('006', 'function', 'set_employee_compensation'),
    ('007', 'function', 'clock_in'),
    ('007', 'function', 'clock_out'),
    ('008', 'function', 'compute_payroll_draft'),
    ('008', 'function', 'finalize_payroll_run'),
    ('009', 'function', 'record_salary_payment'),
    ('009', 'function', 'reverse_salary_payment'),
    ('010', 'function', 'record_staff_expense'),
    ('010', 'function', 'reverse_reimbursement_payment'),
    ('011', 'function', 'anonymize_former_employee'),
    ('011', 'function', 'anonymize_staff_on_business_archive'),
    ('012', 'function', 'get_report_watermark')
)
SELECT
    migration,
    object_name,
    CASE
        WHEN object_kind = 'relation'
            THEN to_regclass(object_name) IS NOT NULL
        ELSE EXISTS (
            SELECT 1
            FROM pg_catalog.pg_proc AS p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.proname = object_name
        )
    END AS object_present
FROM markers
ORDER BY migration, object_name;

SELECT extname, extversion
FROM pg_catalog.pg_extension
WHERE extname IN ('btree_gist', 'dblink', 'postgres_fdw');

-- ============================================================
-- 8. BASELINE COLUMNS, TYPES AND CONSTRAINTS
-- ============================================================

\echo '=== 8. BASELINE COLUMN DEFINITIONS ==='

SELECT
    c.relname AS table_name,
    a.attnum AS ordinal_position,
    a.attname AS column_name,
    format_type(a.atttypid, a.atttypmod) AS data_type,
    a.attnotnull AS not_null,
    a.atthasdef AS has_default,
    a.attidentity AS identity_type
FROM pg_catalog.pg_attribute AS a
JOIN pg_catalog.pg_class AS c
  ON c.oid = a.attrelid
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN (
      'profiles', 'businesses', 'products',
      'inventory_movements', 'reorder_queue_items',
      'business_invoice_counters', 'sales', 'sale_items'
  )
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY c.relname, a.attnum;

\echo '=== 8A. CRITICAL QUANTITY AND COST COLUMN TYPES ==='

WITH expected(table_name, column_name, expected_type) AS (
    VALUES
    ('products', 'unit_cost', 'numeric(12,2)'),
    ('products', 'selling_price', 'numeric(12,2)'),
    ('products', 'current_stock', 'numeric(12,3)'),
    ('inventory_movements', 'quantity_delta', 'numeric(12,3)'),
    ('inventory_movements', 'stock_before', 'numeric(12,3)'),
    ('inventory_movements', 'stock_after', 'numeric(12,3)'),
    ('inventory_movements', 'unit_cost_snapshot', 'numeric(12,2)'),
    ('reorder_queue_items', 'suggested_quantity', 'numeric(12,3)'),
    ('sale_items', 'quantity', 'numeric(12,3)'),
    ('sale_items', 'unit_price', 'numeric(12,2)'),
    ('sale_items', 'unit_cost', 'numeric(12,2)'),
    ('sale_items', 'line_cost', 'numeric(14,2)'),
    ('sale_items', 'line_total', 'numeric(14,2)'),
    ('sales', 'total_amount', 'numeric(14,2)'),
    ('sales', 'total_cost', 'numeric(14,2)'),
    ('sales', 'amount_paid', 'numeric(14,2)')
)
SELECT
    e.*,
    format_type(a.atttypid, a.atttypmod) AS actual_type,
    CASE
        WHEN a.attname IS NULL THEN 'MISSING'
        WHEN format_type(a.atttypid, a.atttypmod)
             = e.expected_type THEN 'MATCH'
        ELSE 'MISMATCH'
    END AS result
FROM expected AS e
LEFT JOIN pg_catalog.pg_attribute AS a
  ON a.attrelid = to_regclass('public.' || e.table_name)
 AND a.attname = e.column_name
 AND NOT a.attisdropped
ORDER BY e.table_name, e.column_name;

\echo '=== 8B. CONSTRAINTS ==='

SELECT
    c.relname AS table_name,
    k.conname AS constraint_name,
    k.contype AS constraint_type,
    k.convalidated AS validated,
    k.condeferrable AS deferrable,
    k.condeferred AS initially_deferred,
    pg_get_constraintdef(k.oid) AS definition
FROM pg_catalog.pg_constraint AS k
JOIN pg_catalog.pg_class AS c
  ON c.oid = k.conrelid
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN (
      'profiles', 'businesses', 'products',
      'inventory_movements', 'reorder_queue_items',
      'business_invoice_counters', 'sales', 'sale_items'
  )
ORDER BY c.relname, k.conname;

\echo '=== 8C. INDEXES ==='

SELECT
    t.relname AS table_name,
    i.relname AS index_name,
    x.indisunique AS unique_index,
    x.indisvalid AS valid,
    x.indisready AS ready,
    pg_get_indexdef(i.oid) AS definition
FROM pg_catalog.pg_index AS x
JOIN pg_catalog.pg_class AS t
  ON t.oid = x.indrelid
JOIN pg_catalog.pg_class AS i
  ON i.oid = x.indexrelid
WHERE t.relnamespace = 'public'::regnamespace
  AND t.relname IN (
      'profiles', 'businesses', 'products',
      'inventory_movements', 'reorder_queue_items',
      'business_invoice_counters', 'sales', 'sale_items'
  )
ORDER BY t.relname, i.relname;

-- ============================================================
-- 9. TRIGGERS AND RLS
-- ============================================================

\echo '=== 9. TRIGGER DEFINITIONS ==='

SELECT
    n.nspname AS schema_name,
    c.relname AS table_name,
    t.tgname AS trigger_name,
    t.tgenabled AS enabled_mode,
    pg_get_triggerdef(t.oid) AS definition
FROM pg_catalog.pg_trigger AS t
JOIN pg_catalog.pg_class AS c
  ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace AS n
  ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal
  AND (
      (n.nspname = 'auth' AND c.relname = 'users')
      OR
      (n.nspname = 'public' AND c.relname IN (
          'profiles', 'businesses', 'products',
          'inventory_movements', 'reorder_queue_items',
          'business_invoice_counters', 'sales', 'sale_items'
      ))
  )
ORDER BY schema_name, table_name, trigger_name;

\echo '=== 9A. RLS STATUS ==='

SELECT
    schemaname,
    tablename,
    rowsecurity
FROM pg_catalog.pg_tables
WHERE
    (schemaname = 'auth' AND tablename = 'users')
    OR
    (schemaname = 'public' AND tablename IN (
        'profiles', 'businesses', 'products',
        'inventory_movements', 'reorder_queue_items',
        'business_invoice_counters', 'sales', 'sale_items'
    ))
ORDER BY schemaname, tablename;

\echo '=== 9B. RLS POLICIES ==='

SELECT
    schemaname,
    tablename,
    policyname,
    permissive,
    roles,
    cmd,
    qual,
    with_check
FROM pg_catalog.pg_policies
WHERE
    (schemaname = 'auth' AND tablename = 'users')
    OR
    (schemaname = 'public' AND tablename IN (
        'profiles', 'businesses', 'products',
        'inventory_movements', 'reorder_queue_items',
        'business_invoice_counters', 'sales', 'sale_items'
    ))
ORDER BY schemaname, tablename, policyname;

-- ============================================================
-- 10. EFFECTIVE SECURITY AND PRIVILEGES
-- ============================================================

\echo '=== 10. ROLE ATTRIBUTES ==='

SELECT
    rolname,
    rolsuper,
    rolinherit,
    rolcreaterole,
    rolcreatedb,
    rolcanlogin,
    rolreplication,
    rolbypassrls
FROM pg_catalog.pg_roles
WHERE rolname IN (
    'postgres', 'anon', 'authenticated', 'service_role'
)
ORDER BY rolname;

\echo '=== 10A. EFFECTIVE ROLE MEMBERSHIPS ==='

SELECT
    subject.rolname AS subject_role,
    target.rolname AS target_role,
    pg_has_role(subject.oid, target.oid, 'MEMBER') AS member,
    pg_has_role(subject.oid, target.oid, 'USAGE') AS inherits_privileges,
    pg_has_role(subject.oid, target.oid, 'SET') AS can_set_role
FROM pg_catalog.pg_roles AS subject
CROSS JOIN pg_catalog.pg_roles AS target
WHERE subject.rolname IN (
    'postgres', 'anon', 'authenticated', 'service_role'
)
  AND subject.oid <> target.oid
  AND pg_has_role(subject.oid, target.oid, 'MEMBER')
ORDER BY subject_role, target_role;

\echo '=== 10B. SCHEMA PRIVILEGES ==='

SELECT
    r.rolname,
    n.nspname,
    has_schema_privilege(r.oid, n.oid, 'USAGE') AS can_use,
    has_schema_privilege(r.oid, n.oid, 'CREATE') AS can_create,
    n.nspacl AS schema_acl
FROM pg_catalog.pg_roles AS r
CROSS JOIN pg_catalog.pg_namespace AS n
WHERE r.rolname IN (
    'postgres', 'anon', 'authenticated', 'service_role'
)
AND n.nspname IN ('public', 'auth', 'extensions')
ORDER BY r.rolname, n.nspname;

\echo '=== 10C. EFFECTIVE RELATION PRIVILEGES ==='

SELECT
    r.rolname,
    n.nspname,
    c.relname,
    pg_get_userbyid(c.relowner) AS owner,
    c.relrowsecurity,
    c.relforcerowsecurity,
    has_table_privilege(r.oid, c.oid, 'SELECT') AS can_select,
    has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
    has_table_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
    has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete,
    has_table_privilege(r.oid, c.oid, 'TRUNCATE') AS can_truncate,
    has_table_privilege(r.oid, c.oid, 'TRIGGER') AS can_trigger,
    has_table_privilege(r.oid, c.oid, 'REFERENCES') AS can_reference,
    c.relacl AS relation_acl
FROM pg_catalog.pg_roles AS r
CROSS JOIN pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n
  ON n.oid = c.relnamespace
WHERE r.rolname IN (
    'postgres', 'anon', 'authenticated', 'service_role'
)
AND c.relkind IN ('r', 'p', 'v')
AND (
    (n.nspname = 'auth' AND c.relname = 'users')
    OR
    (n.nspname = 'public' AND c.relname IN (
        'profiles', 'businesses', 'products',
        'inventory_movements', 'reorder_queue_items',
        'business_invoice_counters', 'sales', 'sale_items',
        'v_products_with_aging'
    ))
)
ORDER BY r.rolname, n.nspname, c.relname;

\echo '=== 10D. EFFECTIVE COLUMN WRITE PRIVILEGES ==='

SELECT
    r.rolname,
    c.relname AS table_name,
    array_agg(a.attname ORDER BY a.attnum)
      FILTER (WHERE has_column_privilege(
          r.oid, c.oid, a.attnum, 'INSERT'
      )) AS insertable_columns,
    array_agg(a.attname ORDER BY a.attnum)
      FILTER (WHERE has_column_privilege(
          r.oid, c.oid, a.attnum, 'UPDATE'
      )) AS updatable_columns,
    array_agg(a.attname ORDER BY a.attnum)
      FILTER (WHERE has_column_privilege(
          r.oid, c.oid, a.attnum, 'REFERENCES'
      )) AS referenceable_columns
FROM pg_catalog.pg_roles AS r
CROSS JOIN pg_catalog.pg_class AS c
JOIN pg_catalog.pg_attribute AS a
  ON a.attrelid = c.oid
WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
  AND c.relnamespace = 'public'::regnamespace
  AND c.relname IN (
      'businesses', 'products', 'inventory_movements',
      'reorder_queue_items', 'sales', 'sale_items',
      'business_invoice_counters', 'profiles'
  )
  AND a.attnum > 0
  AND NOT a.attisdropped
GROUP BY r.rolname, c.relname
ORDER BY r.rolname, c.relname;

\echo '=== 10E. FUNCTION SECURITY AND EXECUTION PRIVILEGES ==='

SELECT
    n.nspname,
    p.proname,
    pg_get_function_identity_arguments(p.oid) AS arguments,
    pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AS security_definer,
    ARRAY(
        SELECT cfg
        FROM unnest(p.proconfig) AS u(cfg)
        WHERE cfg LIKE 'search_path=%'
           OR cfg LIKE 'lock_timeout=%'
    ) AS relevant_function_settings,
    has_function_privilege(
        'authenticated', p.oid, 'EXECUTE'
    ) AS authenticated_execute,
    has_function_privilege(
        'anon', p.oid, 'EXECUTE'
    ) AS anon_execute,
    has_function_privilege(
        'service_role', p.oid, 'EXECUTE'
    ) AS service_role_execute,
    p.proacl AS function_acl
FROM pg_catalog.pg_proc AS p
JOIN pg_catalog.pg_namespace AS n
  ON n.oid = p.pronamespace
WHERE
    (n.nspname = 'auth' AND p.proname = 'uid')
    OR
    (n.nspname = 'public' AND p.proname IN (
        'handle_new_user',
        'current_user_role', 'is_retailer',
        'is_business_owner', 'protect_business_columns',
        'archive_business_on_profile_delete',
        'protect_product_stock_columns',
        'prevent_movement_mutation',
        'protect_reorder_queue_columns',
        'import_inventory_batch', 'adjust_inventory_stock',
        'receive_reorder_item', 'prevent_sales_mutation',
        'prevent_sale_items_mutation', 'record_sale'
    ))
ORDER BY n.nspname, p.proname, arguments;

\echo '=== 10F. SEQUENCE PRIVILEGES ==='

SELECT
    r.rolname,
    n.nspname,
    c.relname AS sequence_name,
    pg_get_userbyid(c.relowner) AS owner,
    has_sequence_privilege(r.oid, c.oid, 'USAGE') AS can_use,
    has_sequence_privilege(r.oid, c.oid, 'SELECT') AS can_select,
    has_sequence_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
    c.relacl AS sequence_acl
FROM pg_catalog.pg_roles AS r
CROSS JOIN pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n
  ON n.oid = c.relnamespace
WHERE c.relkind = 'S'
  AND n.nspname = 'public'
  AND r.rolname IN (
      'postgres', 'anon', 'authenticated', 'service_role'
  )
ORDER BY sequence_name, r.rolname;

\echo '=== 10G. RELEVANT DEFAULT PRIVILEGES ==='

SELECT
    pg_get_userbyid(d.defaclrole) AS owner_role,
    COALESCE(n.nspname, '<global default>') AS schema_name,
    d.defaclobjtype AS object_type,
    d.defaclacl AS default_acl
FROM pg_catalog.pg_default_acl AS d
LEFT JOIN pg_catalog.pg_namespace AS n
  ON n.oid = d.defaclnamespace
WHERE d.defaclnamespace = 0
   OR n.nspname = 'public'
ORDER BY owner_role, schema_name, object_type;

-- ============================================================
-- 11. EXISTING DATA COUNTS - INFORMATION ONLY
-- ============================================================

\echo '=== 11. EXISTING RECORD COUNTS ==='

SELECT
    (SELECT count(*) FROM public.businesses) AS businesses,
    (SELECT count(*) FROM public.products) AS products,
    (SELECT count(*) FROM public.inventory_movements) AS movements,
    (SELECT count(*) FROM public.reorder_queue_items) AS reorders,
    (SELECT count(*) FROM public.sales) AS sales,
    (SELECT count(*) FROM public.sale_items) AS sale_items,
    (SELECT count(*) FROM public.business_invoice_counters)
        AS invoice_counters;

-- ============================================================
-- 12. EXISTING PINNED FULL RESIDUE CHECK
-- ============================================================

\echo '=== 12. PROTECTED SYNTHETIC NAMESPACE ==='

\i supabase/tests/stage9/lib/residue_check.sql

-- ============================================================
-- 13. END READ-ONLY INSPECTION
-- ============================================================

ROLLBACK;

\echo 'READ_ONLY_INSPECTION_COMPLETE'
\echo 'No installation performed. Review all inspection results.'

SQL

STAGE3A_PREFLIGHT
