-- support/catalog_fingerprint.sql - PINNED, READ-ONLY. rehearse-3b runs it in its own
-- session before and after the rehearsal; both values must be equal.
-- state.sql looks at the names of new objects. This also notices a function, view,
-- constraint or privilege that 015 REPLACES, and any schema that was left behind.
-- One value for all definitions in the schema public and for the list of schemas.
-- Counters and statistics that change by themselves (vacuum, analyze) are left out.
SET SESSION default_transaction_read_only = on;
SET SESSION search_path = pg_catalog;
SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;

DO $fingerprint$
DECLARE
  v_actual text;
  v_hash text;
BEGIN
  IF pg_catalog.current_setting('transaction_read_only') <> 'on' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD fingerprint: must run read-only as postgres' USING ERRCODE = 'RTGRD';
  END IF;
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid') THEN
    RAISE EXCEPTION 'RTGRD fingerprint: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;

  WITH relations AS (
    SELECT c.oid FROM pg_catalog.pg_class AS c WHERE c.relnamespace = 'public'::regnamespace
  ), facts(line) AS (
    -- pg_temp_N schemas belong to the server's own sessions and stay after first use.
    SELECT pg_catalog.concat_ws(' ', 'schema', n.oid, n.nspname, n.nspowner, n.nspacl::text)
    FROM pg_catalog.pg_namespace AS n WHERE n.nspname !~ '^pg_(toast_)?temp_'
    UNION ALL
    SELECT pg_catalog.concat_ws(' ', 'relation', c.oid, c.relname, c.relkind, c.relowner, c.relnatts, c.relchecks,
      c.relrowsecurity, c.relforcerowsecurity, c.reloptions::text, c.relacl::text)
    FROM pg_catalog.pg_class AS c JOIN relations AS r ON r.oid = c.oid
    UNION ALL
    SELECT 'function ' || pg_catalog.md5(p::text) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    UNION ALL
    SELECT 'column ' || pg_catalog.md5(a::text) FROM pg_catalog.pg_attribute AS a JOIN relations AS r ON r.oid = a.attrelid
    UNION ALL
    SELECT 'default ' || pg_catalog.md5(d::text) FROM pg_catalog.pg_attrdef AS d JOIN relations AS r ON r.oid = d.adrelid
    UNION ALL
    SELECT 'constraint ' || pg_catalog.md5(k::text) FROM pg_catalog.pg_constraint AS k WHERE k.connamespace = 'public'::regnamespace
    UNION ALL
    SELECT 'index ' || pg_catalog.md5(x::text) FROM pg_catalog.pg_index AS x JOIN relations AS r ON r.oid = x.indrelid
    UNION ALL
    SELECT 'trigger ' || pg_catalog.md5(t::text) FROM pg_catalog.pg_trigger AS t JOIN relations AS r ON r.oid = t.tgrelid
    UNION ALL
    SELECT 'policy ' || pg_catalog.md5(o::text) FROM pg_catalog.pg_policy AS o JOIN relations AS r ON r.oid = o.polrelid
    UNION ALL
    SELECT 'rule ' || pg_catalog.md5(w::text) FROM pg_catalog.pg_rewrite AS w JOIN relations AS r ON r.oid = w.ev_class
  )
  SELECT pg_catalog.md5(pg_catalog.string_agg(f.line, E'\n' ORDER BY f.line COLLATE "C")) INTO v_hash FROM facts AS f;
  IF v_hash IS NULL THEN
    RAISE EXCEPTION 'RTGRD fingerprint: nothing was read' USING ERRCODE = 'RTGRD';
  END IF;
  RAISE NOTICE 'S3B_CATALOG=%', v_hash;
END
$fingerprint$;
