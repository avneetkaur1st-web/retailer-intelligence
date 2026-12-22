#!/usr/bin/env python3
"""
Writes the Stage 3A schema attestation (T01) from migrations 013 and 014. PINNED.

    python3 -I attestation.py 013.sql 014.sql [002.sql] > T01_attestation.sql

This script only reads files and prints SQL. It never connects.

The printed SQL runs inside the runner's rolled-back test transaction, or inside
the explicitly guarded installation transaction before commit. It builds a
reference copy of every Stage 3A object from the text of the two migration files in
a scratch schema (rt_ref), then compares the installed objects with that copy as
PostgreSQL itself describes them:
  functions    source text, arguments, result, language, settings, security, owner
               and privileges; no other function of the same name
  triggers     full definition, enabled state; no missing or extra trigger
  tables       columns, defaults, identity, constraints, indexes, policies, row
               level security, owner, table and column privileges
  locks        every trusted function takes its row locks in the approved order
It fails closed: a statement that is not recognised here stops the generation.
Functions and tables that 013 and 014 do not define are not compared.
"""

import re
import sys

REF = "rt_ref"
# Tables that existed before 013. Only what 013 and 014 add to them is compared.
EXISTING = ("products", "inventory_movements", "reorder_queue_items", "businesses")
# Tables whose privileges 013 and 014 set completely.
CREATED = ("inventory_import_batches", "product_cost_changes")

# Triggers of these tables that come from 002. A third file argument (002) makes
# this script check that the text is still the same there.
OLD_TRIGGERS = {
    "trg_protect_product_stock_columns": """CREATE TRIGGER trg_protect_product_stock_columns
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_product_stock_columns()""",
    "trg_prevent_movement_mutation": """CREATE TRIGGER trg_prevent_movement_mutation
  BEFORE UPDATE OR DELETE ON public.inventory_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_movement_mutation()""",
    "trg_protect_reorder_queue_columns": """CREATE TRIGGER trg_protect_reorder_queue_columns
  BEFORE INSERT OR UPDATE ON public.reorder_queue_items
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_reorder_queue_columns()""",
}

PROFILE = "FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE"
# Text that must appear in this order in each function, comments left out.
LOCK_ORDER = {
    "adjust_inventory_stock": (PROFILE, "FOR SHARE OF b", "FOR UPDATE OF p",
                               "UPDATE public.products", "INSERT INTO public.inventory_movements"),
    "import_inventory_batch": (PROFILE, "FROM public.businesses AS b", "FOR UPDATE;",
                               "FROM public.products AS p", "FOR UPDATE;",
                               "INSERT INTO public.inventory_movements"),
    "receive_reorder_item": (PROFILE, "FOR SHARE OF b", "FOR UPDATE OF r",
                             "IF v_reorder.status <> 'ordered'", "FOR UPDATE OF p",
                             "public.adjust_inventory_stock(", "UPDATE public.reorder_queue_items"),
    "adjust_inventory_stock_v2": (PROFILE, "FOR SHARE OF b", "FROM public.products AS p", "FOR UPDATE;",
                                  "FROM public.inventory_movements AS m", "UPDATE public.products"),
    "import_inventory_batch_v2": (PROFILE, "FROM public.businesses AS b", "FOR UPDATE;",
                                  "FROM public.inventory_import_batches AS ib",
                                  "public.import_inventory_batch("),
    "update_product_unit_cost": (PROFILE, "FOR SHARE OF b", "FROM public.products AS p", "FOR UPDATE;",
                                 "FROM public.product_cost_changes AS c", "UPDATE public.products"),
    "queue_reorder_item": (PROFILE, "FOR SHARE OF b", "FOR UPDATE OF p",
                           "INSERT INTO public.reorder_queue_items"),
    "amend_reorder_item": (PROFILE, "FOR SHARE OF b", "FOR UPDATE OF r",
                           "IF v_reorder.status <> p_expected_status", "UPDATE public.reorder_queue_items"),
    "transition_reorder_item": (PROFILE, "FOR SHARE OF b", "FOR UPDATE OF r",
                                "IF v_reorder.status <> p_expected_status", "UPDATE public.reorder_queue_items"),
}


class Refused(Exception):
    pass


def split_statements(src):
    """Splits at ';' outside comments, strings and dollar quotes. Comments between statements go."""
    out, i, n = [], 0, len(src)
    buf = []
    while i < n:
        c = src[i]
        if src.startswith("--", i):
            j = src.find("\n", i)
            i = n if j < 0 else j
            continue
        if src.startswith("/*", i):
            raise Refused("block comments are not supported")
        if c in "'\"":
            j = i + 1
            while True:
                j = src.find(c, j)
                if j < 0:
                    raise Refused("unterminated quote")
                if src.startswith(c, j + 1):
                    j += 2
                    continue
                break
            buf.append(src[i:j + 1])
            i = j + 1
            continue
        m = re.match(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$", src[i:i + 70]) if c == "$" else None
        if m:
            j = src.find(m.group(0), i + len(m.group(0)))
            if j < 0:
                raise Refused("unterminated dollar quote")
            j += len(m.group(0))
            buf.append(src[i:j])
            i = j
            continue
        if c == ";":
            out.append("".join(buf).strip())
            buf = []
        else:
            buf.append(c)
        i += 1
    if "".join(buf).strip():
        raise Refused("text after the last statement")
    return [s for s in out if s]


def without_comments(body):
    return re.sub(r"--[^\n]*", "", body)


def check_lock_order(name, body):
    text, pos = without_comments(body), 0
    for step in LOCK_ORDER[name]:
        found = text.find(step, pos)
        if found < 0:
            raise Refused("%s: lock step missing or out of order: %s" % (name, step))
        pos = found + len(step)


def squash(text):
    return " ".join(text.split())


def quoted(text):
    return "'" + text.replace("'", "''") + "'"


def reference(sources):
    """Returns (statements that build the reference, function names, added columns)."""
    build, functions, bodies, added = [], [], {}, []

    def move(statement, keyword):
        """Points the first `keyword public.x` of a statement at the reference schema."""
        new, count = re.subn(r"(\b%s\s+)public\." % keyword, r"\g<1>%s." % REF, statement, count=1)
        if count != 1:
            raise Refused("no target in: " + squash(statement)[:90])
        return new

    for statement in [s for src in sources for s in split_statements(src)]:
        head = squash(statement)
        m = re.match(r"CREATE (?:OR REPLACE )?FUNCTION public\.(\w+)\(", head)
        if m:
            name = m.group(1)
            body = re.search(r"\bAS \$\$(.*)\$\$\Z", statement, re.S)
            if not body or name in functions:
                raise Refused("unexpected function form: " + name)
            functions.append(name)
            bodies[name] = body.group(1)
            build.append(move(statement, "FUNCTION"))
        elif re.match(r"CREATE TABLE public\.(%s) \(" % "|".join(CREATED), head):
            build.append(move(statement, "TABLE"))
        elif re.match(r"CREATE (UNIQUE )?INDEX \w+ ON public\.", head) \
                or re.match(r"CREATE (CONSTRAINT )?TRIGGER \w+ ", head) \
                or re.match(r"CREATE POLICY \w+ ON public\.", head):
            build.append(move(statement, "ON"))
        elif re.match(r"ALTER TABLE public\.\w+ (DISABLE|ENABLE) TRIGGER trg_prevent_movement_mutation$", head):
            pass    # switched off for the backfill and on again; the state is compared
        elif re.match(r"ALTER TABLE public\.\w+ (ADD (COLUMN|CONSTRAINT)|ALTER COLUMN|OWNER TO postgres"
                      r"|ENABLE ROW LEVEL SECURITY)\b", head):
            table = re.match(r"ALTER TABLE public\.(\w+)", head).group(1)
            added += [(table, c) for c in re.findall(r"\bADD COLUMN (\w+)", head)]
            build.append(move(statement, "TABLE"))
        elif re.match(r"ALTER FUNCTION public\.\w+\([^)]*\) OWNER TO postgres$", head):
            build.append(move(statement, "FUNCTION"))
        elif re.match(r"(GRANT|REVOKE) ", head):
            # Several objects may be listed; keep those that have a reference copy.
            m = re.match(r"((?:GRANT|REVOKE) .*?) ON (TABLE |FUNCTION |SEQUENCE )?(public\..*) ((?:TO|FROM) [\w, ]+)$", head)
            if not m:
                raise Refused("unexpected privilege statement: " + head[:90])
            kind = m.group(2) or ""
            for target in re.findall(r"public\.(\w+(?:\([^)]*\))?)", m.group(3)):
                if kind == "FUNCTION " and target.split("(")[0] not in functions:
                    continue    # a function of 002: T00 checks its effective privileges
                build.append("%s ON %s%s.%s %s" % (m.group(1), kind, REF, target, m.group(4)))
        elif head in ("BEGIN", "COMMIT") or re.match(
                r"SET LOCAL lock_timeout = '10s'$|DO \$(pre|post)\$|LOCK TABLE public\.inventory_movements "
                r"|UPDATE public\.inventory_movements AS m SET movement_seq = |SELECT pg_catalog\.setval\(", head):
            pass    # wrapper, preconditions and the one-time backfill: nothing that stays
        else:
            raise Refused("statement not recognised: " + head[:90])

    for name in LOCK_ORDER:
        if name not in bodies:
            raise Refused("function missing from the migrations: " + name)
        check_lock_order(name, bodies[name])
    return build, functions, added


COMPARE = r"""DO $attest$
DECLARE
  v_problems text[];
  v_problem text;
BEGIN
  WITH want_functions AS (
    SELECT p.oid, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = 'rt_ref'::regnamespace
      AND p.proname NOT IN ('acl_text', 'function_facts')    -- helpers of this file
  ), have_functions AS (
    SELECT p.oid, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_catalog.pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (SELECT w.proname FROM want_functions AS w)
  ), relations AS (
    SELECT c.oid, c.relname, c.relnamespace = 'rt_ref'::regnamespace AS wanted
    FROM pg_catalog.pg_class AS c
    WHERE c.relkind = 'r' AND c.relnamespace IN ('rt_ref'::regnamespace, 'public'::regnamespace)
      AND c.relname = ANY (ARRAY[@TABLES@])
  ), facts AS (
    -- Functions
    SELECT true AS wanted, 'function ' || w.proname || '(' || w.args || ')' AS object, f.aspect, f.value
    FROM want_functions AS w CROSS JOIN LATERAL rt_ref.function_facts(w.oid) AS f
    UNION ALL
    SELECT false, 'function ' || h.proname || '(' || h.args || ')', f.aspect, f.value
    FROM have_functions AS h CROSS JOIN LATERAL rt_ref.function_facts(h.oid) AS f
    -- Triggers
    UNION ALL
    SELECT r.wanted, 'trigger ' || r.relname || '.' || t.tgname, 'definition',
      pg_catalog.concat_ws(' ', t.tgenabled::text, pg_catalog.replace(pg_catalog.pg_get_triggerdef(t.oid), ' ON rt_ref.', ' ON public.'))
    FROM relations AS r JOIN pg_catalog.pg_trigger AS t ON t.tgrelid = r.oid AND NOT t.tgisinternal
    -- Columns: all of the new tables, only the added ones of the older tables
    UNION ALL
    SELECT r.wanted, 'column ' || r.relname || '.' || a.attname, 'definition',
      pg_catalog.concat_ws(' ', pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, 'identity=' || a.attidentity::text,
        'generated=' || a.attgenerated::text, pg_catalog.pg_get_expr(d.adbin, d.adrelid))
    FROM relations AS r
    JOIN pg_catalog.pg_attribute AS a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
    LEFT JOIN pg_catalog.pg_attrdef AS d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE r.relname = ANY (ARRAY[@CREATED@]) OR r.relname || '.' || a.attname = ANY (ARRAY[@ADDED@])
    -- Constraints and indexes
    UNION ALL
    SELECT r.wanted, 'constraint ' || r.relname || '.' || c.conname, 'definition',
      pg_catalog.concat_ws(' ', c.convalidated, pg_catalog.pg_get_constraintdef(c.oid))
    FROM relations AS r JOIN pg_catalog.pg_constraint AS c ON c.conrelid = r.oid AND c.contype IN ('c', 'f', 'p', 'u', 'x')
    UNION ALL
    SELECT r.wanted, 'index ' || r.relname || '.' || i.relname, 'definition',
      pg_catalog.concat_ws(' ', x.indisvalid, x.indisready, x.indisunique,
        pg_catalog.replace(pg_catalog.pg_get_indexdef(i.oid), ' ON rt_ref.', ' ON public.'))
    FROM relations AS r JOIN pg_catalog.pg_index AS x ON x.indrelid = r.oid JOIN pg_catalog.pg_class AS i ON i.oid = x.indexrelid
    -- Owner, row level security, policies and privileges
    UNION ALL
    SELECT r.wanted, 'table ' || r.relname, 'owner and row level security',
      pg_catalog.concat_ws(' ', pg_catalog.pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity)
    FROM relations AS r JOIN pg_catalog.pg_class AS c ON c.oid = r.oid WHERE r.relname = ANY (ARRAY[@CREATED@])
    UNION ALL
    SELECT r.wanted, 'policy ' || r.relname || '.' || p.polname, 'definition',
      pg_catalog.concat_ws(' ', p.polcmd, p.polpermissive, p.polroles::regrole[]::text,
        pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid))
    FROM relations AS r JOIN pg_catalog.pg_policy AS p ON p.polrelid = r.oid WHERE r.relname = ANY (ARRAY[@CREATED@])
    UNION ALL
    SELECT r.wanted, 'table ' || r.relname, 'privileges', rt_ref.acl_text(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner)))
    FROM relations AS r JOIN pg_catalog.pg_class AS c ON c.oid = r.oid
    UNION ALL
    SELECT r.wanted, 'column ' || r.relname || '.' || a.attname, 'privileges', rt_ref.acl_text(a.attacl)
    FROM relations AS r JOIN pg_catalog.pg_attribute AS a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE rt_ref.acl_text(a.attacl) <> ''
    UNION ALL
    SELECT s.relnamespace = 'rt_ref'::regnamespace, 'sequence ' || s.relname, 'privileges',
      rt_ref.acl_text(COALESCE(s.relacl, pg_catalog.acldefault('s', s.relowner)))
    FROM pg_catalog.pg_class AS s
    WHERE s.relkind = 'S' AND s.relname = 'inventory_movements_movement_seq_seq'
      AND s.relnamespace IN ('rt_ref'::regnamespace, 'public'::regnamespace)
  ), compared AS (
    SELECT COALESCE(w.object, h.object) AS object, COALESCE(w.aspect, h.aspect) AS aspect,
      w.value AS want, h.value AS have, w.object IS NOT NULL AS wanted, h.object IS NOT NULL AS found
    FROM (SELECT * FROM facts WHERE wanted) AS w
    FULL JOIN (SELECT * FROM facts WHERE NOT wanted) AS h ON h.object = w.object AND h.aspect = w.aspect
  )
  SELECT pg_catalog.array_agg(
    CASE WHEN NOT c.found THEN 'MISSING ' WHEN NOT c.wanted THEN 'UNEXPECTED ' ELSE 'DIFFERENT ' END
      || c.object || ' (' || c.aspect || ')' ORDER BY c.object, c.aspect)
  INTO v_problems
  FROM compared AS c
  WHERE NOT (c.wanted AND c.found AND c.want IS NOT DISTINCT FROM c.have)
    -- Constraints and indexes that the older tables had before 013 have no reference.
    AND NOT (NOT c.wanted AND c.object ~ '^(constraint|index) (@OLDER@)\.');

  FOREACH v_problem IN ARRAY COALESCE(v_problems, '{}') LOOP
    RAISE NOTICE 'ATTEST %', v_problem;
  END LOOP;
  IF v_problems IS NOT NULL THEN
    RAISE EXCEPTION 'ATTEST the installed schema differs from migrations 013 and 014 in % place(s)',
      pg_catalog.cardinality(v_problems) USING ERRCODE = 'P0004';
  END IF;
END
$attest$;

-- The installed functions take their locks in the approved order and give up after 5 seconds.
DO $locks$
DECLARE
  v_row record;
  v_text text;
  v_step text;
  v_at integer;
BEGIN
  FOR v_row IN SELECT * FROM (VALUES
@LOCKS@
  ) AS v(name, steps) LOOP
    SELECT pg_catalog.regexp_replace(p.prosrc, '--[^\n]*', '', 'g') INTO STRICT v_text
    FROM pg_catalog.pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = v_row.name AND 'lock_timeout=5s' = ANY (p.proconfig);
    FOREACH v_step IN ARRAY v_row.steps LOOP
      v_at := pg_catalog.strpos(v_text, v_step);
      IF v_at = 0 THEN
        RAISE EXCEPTION 'ATTEST %: lock step missing or out of order: %', v_row.name, v_step USING ERRCODE = 'P0004';
      END IF;
      v_text := pg_catalog.substr(v_text, v_at + pg_catalog.length(v_step));
    END LOOP;
  END LOOP;
END
$locks$;

DO $done$
BEGIN
  IF pg_catalog.current_setting('rtguard.install_txid', true) = pg_catalog.txid_current()::text THEN
    PERFORM pg_catalog.set_config('rtguard.attested_txid', pg_catalog.txid_current()::text, true);
  END IF;
  RAISE NOTICE 'PASS FILE T01_attestation';
END
$done$;
"""

HELPERS = r"""-- Privileges of everybody except the owner, in a fixed order.
CREATE FUNCTION rt_ref.acl_text(p_acl aclitem[]) RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $help$
  SELECT COALESCE(pg_catalog.string_agg(pg_catalog.concat_ws(':',
    CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END, x.privilege_type, x.is_grantable), ' '
    ORDER BY x.grantee, x.privilege_type, x.is_grantable), '')
  FROM pg_catalog.aclexplode(p_acl) AS x WHERE x.grantee <> x.grantor
$help$;

CREATE FUNCTION rt_ref.function_facts(p_function oid) RETURNS TABLE (aspect text, value text)
LANGUAGE sql STABLE SET search_path = '' AS $help$
  SELECT f.aspect, f.value
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
  CROSS JOIN LATERAL (VALUES
    ('source', p.prosrc),
    ('arguments', pg_catalog.pg_get_function_arguments(p.oid)),
    ('result', pg_catalog.pg_get_function_result(p.oid)),
    ('settings', (SELECT pg_catalog.string_agg(c.setting, ' ' ORDER BY c.setting) FROM pg_catalog.unnest(p.proconfig) AS c(setting))),
    ('kind', pg_catalog.concat_ws(' ', l.lanname, p.prokind, p.provolatile, p.proparallel,
      'definer=' || p.prosecdef::text, 'strict=' || p.proisstrict::text, 'leakproof=' || p.proleakproof::text)),
    ('owner', pg_catalog.pg_get_userbyid(p.proowner)::text),
    ('privileges', rt_ref.acl_text(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))))
  ) AS f(aspect, value)
  WHERE p.oid = p_function
$help$;
"""

GATE = """DO $gate$
BEGIN
  IF (current_setting('rtest.harness_txid', true) IS DISTINCT FROM txid_current()::text
      AND current_setting('rtguard.install_txid', true) IS DISTINCT FROM txid_current()::text)
     OR now() >= statement_timestamp() OR current_user <> 'postgres'
     OR current_setting('transaction_read_only') <> 'off' THEN
    RAISE EXCEPTION 'run this file through run_tests.sh' USING ERRCODE = 'P0004';
  END IF;
END
$gate$;
-- Qualify relation and function names consistently in catalog deparsing:
-- public and rt_ref must both be outside the search path for the comparison.
SET LOCAL search_path = pg_catalog;
"""


def generate(sources, source_002=None):
    build, functions, added = reference(sources)
    if source_002 is not None:
        known = {squash(s) for s in split_statements(source_002) if s.startswith("CREATE TRIGGER")}
        for name, text in OLD_TRIGGERS.items():
            if squash(text) not in known:
                raise Refused("trigger differs from migration 002: " + name)
    names = lambda items: ", ".join(quoted(i) for i in items)
    parts = ["-- T01_attestation | written by support/attestation.py from migrations 013 and 014. Do not edit.\n",
             GATE, "CREATE SCHEMA %s;\n" % REF]
    for table in EXISTING:
        parts.append("CREATE TABLE %s.%s (LIKE public.%s);\n" % (REF, table, table))
    # 013 adds these columns again below, from its own text.
    parts += ["ALTER TABLE %s.%s DROP COLUMN %s;\n" % (REF, t, c) for t, c in added]
    # 002 lets the application read the stock history; 013 leaves that grant alone.
    parts.append("GRANT SELECT ON TABLE %s.inventory_movements TO authenticated;\n" % REF)
    parts += [s + ";\n" for s in build]
    parts += [re.sub(r"ON public\.", "ON %s." % REF, t, count=1) + ";\n" for t in OLD_TRIGGERS.values()]
    parts.append(HELPERS)
    compare = COMPARE
    for key, value in {
        # businesses is only a target for the shared REVOKE and GRANT lists of 013.
        "@TABLES@": names([t for t in EXISTING if t != "businesses"] + list(CREATED)),
        "@CREATED@": names(CREATED),
        "@ADDED@": names("%s.%s" % pair for pair in added),
        "@OLDER@": "|".join(EXISTING),
        "@LOCKS@": ",\n".join("    (%s, ARRAY[%s])" % (quoted(n), names(steps)) for n, steps in LOCK_ORDER.items()),
    }.items():
        compare = compare.replace(key, value)
    parts.append(compare)
    return "\n".join(parts)


def main(argv):
    if len(argv) not in (3, 4):
        print("usage: attestation.py 013.sql 014.sql [002.sql]", file=sys.stderr)
        return 2
    try:
        texts = [open(path, encoding="utf-8").read() for path in argv[1:]]
        sql = generate(texts[:2], texts[2] if len(texts) == 3 else None)
    except (OSError, UnicodeDecodeError, Refused) as e:
        print("REFUSED: %s" % e, file=sys.stderr)
        return 1
    sys.stdout.write(sql)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
