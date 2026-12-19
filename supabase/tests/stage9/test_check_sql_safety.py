#!/usr/bin/env python3
"""
Self-tests for check_sql_safety.py (standard library unittest only).
Run:  python3 -I test_check_sql_safety.py -v
No database is involved.
"""

import importlib.util
import os
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("check_sql_safety", os.path.join(_HERE, "check_sql_safety.py"))
chk = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(chk)

U1 = "9a1e5000-0000-4000-8000-000000000101"

ACCEPT = {
    "do_block_with_end_variants": """
        DO $t$
        DECLARE v int := 0;
        BEGIN
          IF v = 0 THEN v := 1; END IF;
          FOR i IN 1..2 LOOP v := v + i; END LOOP;
          v := CASE WHEN v > 1 THEN 2 ELSE 3 END;
          BEGIN
            PERFORM 1;
          EXCEPTION WHEN others THEN
            NULL;
          END;
        END;
        $t$;
    """,
    "allowed_role_and_claims_switches": """
        SET LOCAL request.jwt.claims = '{"sub":"%s","role":"authenticated"}';
        SET LOCAL ROLE authenticated;
        SET LOCAL ROLE anon;
        SET LOCAL ROLE service_role;
        RESET ROLE;
        SET LOCAL request.jwt.claims = '';
        set local request.jwt.claims to '{"sub":"%s"}';
    """ % (U1, U1),
    "commit_word_inside_string_and_comment": """
        -- COMMIT; END; ROLLBACK; (comment only)
        /* nested /* COMMIT; */ still comment END; */
        DO $t$ BEGIN RAISE NOTICE 'please COMMIT; then END; ROLLBACK'; END $t$;
    """,
    "update_set_inside_do": """
        DO $t$ BEGIN
          UPDATE public.products SET selling_price = 1 WHERE id IS NULL;
          UPDATE public.products AS p SET unit_cost = 1 WHERE p.id IS NULL;
          UPDATE "weird name" SET x = 1 WHERE false;
          INSERT INTO t (a) VALUES (1) ON CONFLICT (a) DO UPDATE SET a = 2;
        END $t$;
    """,
    "set_config_rtest": """
        DO $t$ BEGIN PERFORM set_config('rtest.sale_id', 'x', true);
                     PERFORM pg_catalog.set_config('rtest.y', 'z', true); END $t$;
    """,
    "do_with_language_plpgsql": """
        DO LANGUAGE plpgsql $t$ BEGIN NULL; END $t$;
        DO $t$ BEGIN NULL; END $t$ LANGUAGE plpgsql;
    """,
    "identifier_containing_dollar_and_param": """
        DO $t$ DECLARE a$b int; BEGIN a$b := 1; END $t$;
    """,
    "case_statement_and_labels": """
        DO $t$
        DECLARE i int := 1; v text;
        BEGIN
          CASE i
            WHEN 1 THEN v := 'a'; PERFORM 1;
            WHEN 2, 3 THEN v := 'b';
            ELSE v := 'c';
          END CASE;
          <<outer>>
          FOR j IN 1..3 LOOP
            EXIT outer WHEN j = 2;
            CONTINUE WHEN j = 1;
          END LOOP outer;
          WHILE i < 3 LOOP i := i + 1; END LOOP;
          FOREACH v IN ARRAY ARRAY['x', 'y'] LOOP NULL; END LOOP;
        END
        $t$;
    """,
    "dml_forms_and_diagnostics": """
        DO $t$
        DECLARE n int; st text; arr int[] := '{1,2}'; r record;
        BEGIN
          INSERT INTO t (a) VALUES (1) ON CONFLICT (a) DO NOTHING;
          WITH c AS (SELECT 1 AS x) SELECT c.x INTO n FROM c;
          DELETE FROM t WHERE a = 1;
          TRUNCATE t;
          GET DIAGNOSTICS n = ROW_COUNT;
          arr[1] := 3;
          SELECT 1 AS a INTO r;
          ASSERT n >= 0;
          BEGIN
            PERFORM 1 / 0;
          EXCEPTION WHEN division_by_zero OR others THEN
            GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE;
          END;
          DECLARE
            inner_v int := 2;
          BEGIN
            inner_v := inner_v + 1;
          END;
          RETURN;
        END
        $t$;
    """,
}

REJECT = {
    "top_level_commit": "COMMIT;",
    "top_level_end": "DO $t$ BEGIN NULL; END $t$; END;",
    "top_level_commit_lowercase_work": "commit work;",
    "top_level_rollback": "ROLLBACK;",
    "top_level_abort": "ABORT;",
    "top_level_begin": "BEGIN;",
    "top_level_start_transaction": "START TRANSACTION;",
    "top_level_savepoint": "SAVEPOINT s1;",
    "top_level_release": "RELEASE SAVEPOINT s1;",
    "top_level_prepare_transaction": "PREPARE TRANSACTION 'x';",
    "top_level_commit_prepared": "COMMIT PREPARED 'x';",
    "comment_split_commit": "COM/**/MIT;",
    "psql_connect": "\\c postgres\nDO $t$ BEGIN NULL; END $t$;",
    "psql_connect_long": "\\connect other",
    "psql_shell": "\\! rm -rf /",
    "psql_gexec_at_line_end": "DO $t$ BEGIN NULL; END $t$ \\gexec",
    "backslash_inside_string": "DO $t$ BEGIN RAISE NOTICE E'a\\nb'; END $t$;",
    "set_session_read_only_off": "SET default_transaction_read_only = off;",
    "set_session_keyword": "SET SESSION statement_timeout = 0;",
    "set_role_without_local": "SET ROLE authenticated;",
    "set_local_role_postgres": "SET LOCAL ROLE postgres;",
    "set_local_other_guc": "SET LOCAL statement_timeout = 0;",
    "set_constraints_top_level": "SET CONSTRAINTS ALL IMMEDIATE;",
    "set_session_characteristics": "SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE;",
    "reset_all": "RESET ALL;",
    "discard_all": "DISCARD ALL;",
    "claims_non_literal": "SET LOCAL request.jwt.claims = current_setting('x');",
    "claims_bad_sub": "SET LOCAL request.jwt.claims = '{\"sub\":\"not-a-uuid\"}';",
    "claims_extra_key": "SET LOCAL request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"service_role\"}';" % U1,
    "top_level_select": "SELECT 1;",
    "top_level_insert": "INSERT INTO public.sales DEFAULT VALUES;",
    "top_level_create": "CREATE TEMP TABLE x (a int);",
    "do_commit": "DO $t$ BEGIN COMMIT; END $t$;",
    "do_rollback_lowercase": "DO $t$ BEGIN perform 1; rollback; END $t$;",
    "do_execute_dynamic": "DO $t$ BEGIN EXECUTE 'COMMIT'; END $t$;",
    "do_call": "DO $t$ BEGIN CALL p(); END $t$;",
    "do_set_constraints": "DO $t$ BEGIN SET CONSTRAINTS ALL IMMEDIATE; END $t$;",
    "do_set_local_role": "DO $t$ BEGIN NULL; SET LOCAL ROLE postgres; END $t$;",
    "do_set_at_body_start": "DO $t$ BEGIN SET search_path = ''; END $t$;",
    "do_set_after_then": "DO $t$ BEGIN IF true THEN SET statement_timeout = 0; END IF; END $t$;",
    "do_set_after_label": "DO $t$ <<l>> BEGIN NULL; END $t$; DO $u$ BEGIN <<x>> SET a = 1; END $u$;",
    "do_reset": "DO $t$ BEGIN RESET statement_timeout; END $t$;",
    "do_set_config_session_setting": "DO $t$ BEGIN PERFORM set_config('default_transaction_read_only', 'off', false); END $t$;",
    "do_set_config_qualified": "DO $t$ BEGIN PERFORM pg_catalog.set_config('role', 'postgres', true); END $t$;",
    "do_set_config_non_literal": "DO $t$ DECLARE n text := 'rtest.x'; BEGIN PERFORM set_config(n, 'y', true); END $t$;",
    "do_dblink": "DO $t$ BEGIN PERFORM dblink_exec('dbname=x', 'COMMIT'); END $t$;",
    "do_terminate_backend": "DO $t$ BEGIN PERFORM pg_terminate_backend(1); END $t$;",
    "do_copy": "DO $t$ BEGIN COPY x TO STDOUT; END $t$;",
    "do_drop_table": "DO $t$ BEGIN DROP TABLE x; END $t$;",
    "do_alter_table": "DO $t$ BEGIN ALTER TABLE x DISABLE TRIGGER ALL; END $t$;",
    "do_create_function": "DO $t$ BEGIN CREATE FUNCTION f() RETURNS int AS 'select 1' LANGUAGE sql; END $t$;",
    "do_grant": "DO $t$ BEGIN GRANT ALL ON x TO anon; END $t$;",
    "do_notify": "DO $t$ BEGIN NOTIFY ch; END $t$;",
    "tripwire_reference": "DO $t$ BEGIN DELETE FROM rt_trip_child; END $t$;",
    "tripwire_reference_in_string": "DO $t$ BEGIN RAISE NOTICE 'rt_trip_fk'; END $t$;",
    "guard_txid_reference": "DO $t$ BEGIN PERFORM current_setting('rtguard.txid'); END $t$;",
    "pg_temp_reference": "DO $t$ BEGIN PERFORM 1 FROM pg_temp.x; END $t$;",
    "do_language_sql": "DO LANGUAGE sql $t$ COMMIT $t$;",
    "do_single_quoted_body": "DO 'BEGIN NULL; END';",
    "unterminated_string": "DO $t$ BEGIN NULL; END $t$; SET LOCAL request.jwt.claims = 'abc",
    "unterminated_dollar": "DO $t$ BEGIN NULL; END;",
    "unterminated_comment": "/* never closed DO $t$ BEGIN NULL; END $t$;",
    "unterminated_identifier": "DO $t$ BEGIN PERFORM \"abc; END $t$;",
    # ---- audit fixes: nested DO / dynamic bodies ------------------------------
    "nested_do_dollar_body": "DO $o$ BEGIN DO $i$ BEGIN SET SESSION default_transaction_read_only = off; END $i$; END $o$;",
    "nested_do_string_body": "DO $o$ BEGIN DO 'BEGIN NULL; END'; END $o$;",
    "nested_do_lowercase_string_body": "DO $o$ BEGIN do language plpgsql 'BEGIN NULL; END'; END $o$;",
    "nested_dollar_in_expression": "DO $outer$ BEGIN RAISE NOTICE '%', $inner$ a; b; END; $inner$; END $outer$;",
    "query_to_xml_runner": "DO $t$ BEGIN PERFORM query_to_xml('SELECT 1', true, true, ''); END $t$;",
    # ---- audit fixes: quoted identifiers ------------------------------------
    "quoted_set_config": "DO $t$ BEGIN PERFORM \"set_config\"('default_transaction_read_only', 'off', false); END $t$;",
    "qualified_quoted_set_config": "DO $t$ BEGIN PERFORM pg_catalog.\"set_config\"('role', 'postgres', true); END $t$;",
    "quoted_terminate_backend": "DO $t$ BEGIN PERFORM \"pg_terminate_backend\"(1); END $t$;",
    "quoted_dblink_exec": "DO $t$ BEGIN PERFORM \"dblink_exec\"('dbname=x', 'COMMIT'); END $t$;",
    "quoted_commit_identifier": "DO $t$ BEGIN PERFORM \"commit\" FROM (SELECT 1 AS \"commit\") AS q; END $t$;",
    # ---- audit fixes: pg_settings -------------------------------------------
    "update_pg_settings": "DO $t$ BEGIN UPDATE pg_settings SET setting = 'off' WHERE name = 'default_transaction_read_only'; END $t$;",
    "update_pg_catalog_quoted_pg_settings": "DO $t$ BEGIN UPDATE pg_catalog.\"pg_settings\" SET setting = '0' WHERE name = 'lock_timeout'; END $t$;",
    "select_pg_file_settings": "DO $t$ BEGIN PERFORM 1 FROM pg_file_settings; END $t$;",
    # ---- audit fixes: Unicode escapes ---------------------------------------
    "unicode_identifier_uescape": "DO $t$ BEGIN DELETE FROM U&\"rt!005Ftrip_child\" UESCAPE '!'; END $t$;",
    "unicode_string": "DO $t$ BEGIN RAISE NOTICE '%', U&'d!0061t!+000061' UESCAPE '!'; END $t$;",
    "unicode_lowercase_prefix": "DO $t$ BEGIN PERFORM u&\"x\"; END $t$;",
    "uescape_word": "DO $t$ BEGIN PERFORM 'a' UESCAPE '!'; END $t$;",
    # ---- audit fixes: PL/pgSQL statement allowlist --------------------------
    "do_reassign_owned": "DO $t$ BEGIN REASSIGN OWNED BY anon TO authenticated; END $t$;",
    "do_show": "DO $t$ BEGIN SHOW search_path; END $t$;",
    "do_start_transaction": "DO $t$ BEGIN START TRANSACTION; END $t$;",
    "do_merge": "DO $t$ BEGIN MERGE INTO t USING s ON true WHEN MATCHED THEN DELETE; END $t$;",
    "do_open_cursor": "DO $t$ DECLARE c refcursor; BEGIN OPEN c FOR SELECT 1; END $t$;",
    "do_fetch": "DO $t$ DECLARE c refcursor; BEGIN FETCH c INTO x; END $t$;",
    "do_unknown_word_statement": "DO $t$ BEGIN deallocate all; END $t$;",
    "do_bare_identifier_statement": "DO $t$ BEGIN foo bar; END $t$;",
    "do_set_after_then_inside_case": "DO $t$ BEGIN CASE 1 WHEN 1 THEN SET search_path = ''; END CASE; END $t$;",
    "do_set_after_exception_when": "DO $t$ BEGIN NULL; EXCEPTION WHEN others THEN SET lock_timeout = 0; END $t$;",
    "do_set_config_in_declare": "DO $t$ DECLARE x text := set_config('default_transaction_read_only', 'off', false); BEGIN NULL; END $t$;",
    # ---- audit fixes: non-transactional side effects ------------------------
    "do_nextval": "DO $t$ BEGIN PERFORM nextval('s'); END $t$;",
    "do_setval": "DO $t$ BEGIN PERFORM setval('s', 1); END $t$;",
    "do_session_advisory_lock": "DO $t$ BEGIN PERFORM pg_advisory_lock(1); END $t$;",
    "do_try_advisory_lock": "DO $t$ BEGIN PERFORM pg_try_advisory_lock(1); END $t$;",
    # ---- SQL-string execution via text-search functions --------------------
    "ts_stat_direct": "DO $t$ BEGIN PERFORM ts_stat('SELECT to_tsvector(''a'')'); END $t$;",
    "ts_stat_two_args": "DO $t$ BEGIN PERFORM ts_stat('SELECT to_tsvector(''a'')', 'ab'); END $t$;",
    "ts_stat_mixed_case": "DO $t$ BEGIN PERFORM Ts_Stat('SELECT 1'); END $t$;",
    "ts_stat_upper_qualified": "DO $t$ BEGIN PERFORM PG_CATALOG.TS_STAT('SELECT 1'); END $t$;",
    "ts_stat_quoted": "DO $t$ BEGIN PERFORM \"ts_stat\"('SELECT 1'); END $t$;",
    "ts_stat_qualified_quoted": "DO $t$ BEGIN PERFORM pg_catalog.\"ts_stat\"('SELECT 1'); END $t$;",
    "ts_stat_concatenated_sql": "DO $t$ DECLARE q text := 'SELECT set_' || 'config(''x'', ''y'', false)::tsvector'; BEGIN PERFORM ts_stat(q); END $t$;",
    "ts_stat_concat_inline": "DO $t$ BEGIN PERFORM ts_stat('SELECT 1 FROM ' || 'some_' || 'table'); END $t$;",
    "ts_stat_in_select_into": "DO $t$ DECLARE r record; BEGIN SELECT * INTO r FROM ts_stat('SELECT 1'); END $t$;",
    "ts_rewrite_direct": "DO $t$ BEGIN PERFORM ts_rewrite('a'::tsquery, 'SELECT ''a''::tsquery, ''b''::tsquery'); END $t$;",
    "ts_rewrite_mixed_case": "DO $t$ BEGIN PERFORM TS_Rewrite('a'::tsquery, 'SELECT 1'); END $t$;",
    "ts_rewrite_quoted": "DO $t$ BEGIN PERFORM \"ts_rewrite\"('a'::tsquery, 'SELECT 1'); END $t$;",
    "ts_rewrite_qualified_quoted": "DO $t$ BEGIN PERFORM pg_catalog.\"ts_rewrite\"('a'::tsquery, 'SELECT 1'); END $t$;",
    "ts_rewrite_concatenated_sql": "DO $t$ BEGIN PERFORM ts_rewrite('a'::tsquery, 'SELECT ' || 'q1, ' || 'q2 FROM aliases'); END $t$;",
}


class AcceptTests(unittest.TestCase):
    pass


class RejectTests(unittest.TestCase):
    pass


def _make_accept(src):
    def test(self):
        self.assertEqual(chk.check_text(src), [], msg="unexpected rejection")
    return test


def _make_reject(src):
    def test(self):
        self.assertNotEqual(chk.check_text(src), [], msg="expected rejection but file passed")
    return test


for _name, _src in ACCEPT.items():
    setattr(AcceptTests, "test_accept_" + _name, _make_accept(_src))
for _name, _src in REJECT.items():
    setattr(RejectTests, "test_reject_" + _name, _make_reject(_src))


class FileLevelTests(unittest.TestCase):
    def test_reject_non_utf8_file(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "bad.sql")
            with open(p, "wb") as fh:
                fh.write(b"DO $t$ BEGIN RAISE NOTICE '\xff\xfe'; END $t$;")
            self.assertEqual(chk.main(["x", p]), 1)

    def test_reject_missing_file(self):
        self.assertEqual(chk.main(["x", "/nonexistent/stage9/none.sql"]), 1)

    def test_accept_good_file(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "good.sql")
            with open(p, "w", encoding="utf-8") as fh:
                fh.write("DO $t$ BEGIN NULL; END $t$;")
            self.assertEqual(chk.main(["x", p]), 0)


if __name__ == "__main__":
    unittest.main()
