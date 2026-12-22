#!/usr/bin/env python3
"""
Writes the schema attestation of install-3b (T02) from migrations 002, 004 and 013 to 015. PINNED.

    python3 -I attestation_3b.py 013.sql 014.sql 015.sql 002.sql 004.sql > T02_attestation_3b.sql

This script only reads files and prints SQL. It never connects. It uses the parser
and the comparison of attestation.py (T01), which must be in the same directory and
which it does not change.

The printed SQL replays the text of 013, then 014, then 015 in the scratch schema
rt_ref, in the order in which they were installed, and compares the result with what
is installed. That covers everything T01 covers, and also:
  015 objects  its functions (all overloads), triggers, tables, columns, constraints,
               indexes, policies and privileges
  replaced     functions, constraints and the view that 015 replaces: the reference
               holds the version of 015, so an old version is a difference
  unit rows    the content of inventory_units
  protections  of businesses (002) and sale_items (004): all triggers, policies, row
               level security, owner, table and column privileges. Their older columns,
               constraints and indexes are not compared.
It fails closed: a statement that is not recognised here stops the generation.
A trigger that a later migration adds to these two tables (011 does) is reported as
unexpected: the pinned test project does not have Stage 10.
selftest/attestation_3b_negative.py tests offline what this comparison notices.
"""

import importlib.util
import os
import re
import sys

_spec = importlib.util.spec_from_file_location(
    "attestation", os.path.join(os.path.dirname(os.path.abspath(__file__)), "attestation.py"))
base = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(base)

REF, Refused, squash, quoted = base.REF, base.Refused, base.squash, base.quoted
EXISTING = base.EXISTING + ("sale_items",)
CREATED = base.CREATED + ("inventory_units", "product_purchase_units", "stock_receipts")
VIEW = "v_products_with_aging"
# Older tables whose triggers, policies, row level security, owner and privileges are
# compared in full. The numbers are what 002 and 004 must define for them.
PROTECTED = ("businesses", "sale_items")
PROTECTIONS = {"TRIGGER": 2, "POLICY": 4, "ENABLE ROW LEVEL SECURITY": 2, "GRANT": 5, "REVOKE": 2}
# The only constraint of these two tables that has a reference (015 adds it).
PROTECTED_CONSTRAINT = "constraint businesses.businesses_business_model_check"

LOCK_ORDER = dict(base.LOCK_ORDER)
LOCK_ORDER.update({
    # 015: the old call only passes the request on.
    "receive_reorder_item": ("public.receive_reorder_item_v2(",),
    "receive_reorder_item_v2_internal": (
        base.PROFILE, "FOR SHARE OF b", "FROM public.reorder_queue_items AS r", "FOR UPDATE;",
        "FROM public.stock_receipts AS s", "FROM public.products AS p", "FOR UPDATE;",
        "public.save_stock_receipt(", "UPDATE public.reorder_queue_items"),
    "record_stock_receipt_internal": (
        base.PROFILE, "FOR SHARE OF b", "FROM public.products AS p", "FOR UPDATE;",
        "FROM public.stock_receipts AS s", "public.save_stock_receipt("),
    "set_business_model": ("FROM public.profiles WHERE id=v_uid FOR SHARE", "FROM public.businesses",
                           "FOR UPDATE;", "UPDATE public.businesses"),
    "configure_inventory_product": ("FROM public.profiles WHERE id=v_uid FOR SHARE", "FOR SHARE OF b",
                                    "FROM public.products", "FOR UPDATE;", "UPDATE public.products"),
    "define_product_purchase_unit": ("FROM public.profiles WHERE id=v_uid FOR SHARE", "FOR SHARE OF b",
                                     "FROM public.products", "FOR UPDATE;",
                                     "INSERT INTO public.product_purchase_units"),
})


def once(text, old, new):
    """Replaces the only occurrence; a changed T01 template cannot be adapted silently."""
    if text.count(old) != 1:
        raise Refused("the T01 template has changed near: " + squash(old)[:70])
    return text.replace(old, new)


def protections(sources):
    """Returns the statements of 002 and 004 that protect the PROTECTED tables, for the reference."""
    build, count = [], dict.fromkeys(PROTECTIONS, 0)
    tables = "|".join(PROTECTED)
    for statement in [s for source in sources for s in base.split_statements(source)]:
        head = squash(statement)
        target = re.search(r"\b(?:ON|TABLE) (?:TABLE )?(?:IF NOT EXISTS )?public\.(?:%s)\b" % tables, head)
        if not target or re.match(r"(CREATE (OR REPLACE )?(FUNCTION|VIEW)|DO) ", head):
            continue
        if re.match(r"(CREATE TABLE IF NOT EXISTS|CREATE (UNIQUE )?INDEX|DROP (TRIGGER|POLICY) IF EXISTS) ", head):
            continue    # columns, constraints and indexes are not compared; nothing is left to drop
        m = (re.match(r"CREATE (TRIGGER|POLICY) \w+ .*?\bON public\.(?:%s) " % tables, head)
             or re.match(r"ALTER TABLE public\.(?:%s) (ENABLE ROW LEVEL SECURITY)$" % tables, head)
             or re.match(r"(GRANT|REVOKE) [^;]* ON TABLE public\.(?:%s) (?:TO|FROM) [\w, ]+$" % tables, head))
        if not m:
            raise Refused("protection not recognised: " + head[:90])
        count[m.group(1)] += 1
        new, moved = re.subn(r"(\b(?:ON|TABLE)\s+(?:TABLE\s+)?)public\.", r"\g<1>%s." % REF, statement, count=1)
        if moved != 1:
            raise Refused("no target in: " + head[:90])
        build.append(new)
    if count != PROTECTIONS:
        raise Refused("002 and 004 protect businesses and sale_items differently: %s" % count)
    return build


def reference(sources):
    """Returns (statements that build the reference, added columns)."""
    build, bodies, added = [], {}, []

    def move(statement, keyword):
        new, count = re.subn(r"(\b%s\s+)public\." % keyword, r"\g<1>%s." % REF, statement, count=1)
        if count != 1:
            raise Refused("no target in: " + squash(statement)[:90])
        return new

    for number, source in enumerate(sources):
        defined_here = set()
        for statement in base.split_statements(source):
            head = squash(statement)
            m = re.match(r"CREATE (OR REPLACE )?FUNCTION public\.(\w+)\((.*?)\) RETURNS ", head)
            if m:
                name = m.group(2)
                signature = (name, m.group(3))
                body = re.search(r"\bAS \$\$(.*)\$\$\Z", statement, re.S)
                if not body or signature in defined_here or (name in bodies and not m.group(1)
                                                             and name not in {n for n, _ in defined_here}):
                    raise Refused("unexpected function form: " + name)
                defined_here.add(signature)
                bodies[name] = body.group(1)
                build.append(move(statement, "FUNCTION"))
            elif re.match(r"CREATE TABLE public\.(%s) \(" % "|".join(CREATED), head):
                build.append(move(statement, "TABLE"))
            elif re.match(r"CREATE OR REPLACE VIEW public\.%s WITH \(security_invoker = true\) AS SELECT " % VIEW, head):
                build.append(move(statement, "VIEW"))
            elif re.match(r"INSERT INTO public\.inventory_units\(code, dimension, base_factor\) VALUES ", head):
                build.append(move(statement, "INTO"))
            elif re.match(r"CREATE (UNIQUE )?INDEX \w+ ON public\.", head) \
                    or re.match(r"CREATE (CONSTRAINT )?TRIGGER \w+ ", head) \
                    or re.match(r"CREATE POLICY \w+ ON public\.", head):
                build.append(move(statement, "ON"))
            elif re.match(r"ALTER TABLE public\.\w+ (DISABLE|ENABLE) TRIGGER trg_prevent_movement_mutation$", head):
                pass    # switched off for the backfill and on again; the state is compared
            elif re.match(r"ALTER TABLE public\.\w+ (ADD (COLUMN|CONSTRAINT)|DROP CONSTRAINT|ALTER COLUMN"
                          r"|OWNER TO postgres|ENABLE ROW LEVEL SECURITY)\b", head):
                table = re.match(r"ALTER TABLE public\.(\w+)", head).group(1)
                added += [(table, c) for c in re.findall(r"\bADD COLUMN (\w+)", head)]
                build.append(move(statement, "TABLE"))
            elif re.match(r"ALTER FUNCTION public\.\w+\([^)]*\) OWNER TO postgres$", head):
                build.append(move(statement, "FUNCTION"))
            elif re.match(r"(GRANT|REVOKE) ", head):
                m = re.match(r"((?:GRANT|REVOKE) .*?) ON (TABLE |FUNCTION |SEQUENCE )?(public\..*) "
                             r"((?:TO|FROM) [\w, ]+)$", head)
                if not m:
                    raise Refused("unexpected privilege statement: " + head[:90])
                kind = m.group(2) or ""
                for target in re.findall(r"public\.(\w+(?:\([^)]*\))?)", m.group(3)):
                    if kind == "FUNCTION " and target.split("(")[0] not in bodies:
                        if number == 2:
                            raise Refused("015 sets privileges of a function that is not compared: " + target)
                        continue    # a function of 002: T00 checks its effective privileges
                    build.append("%s ON %s%s.%s %s" % (m.group(1), kind, REF, target, m.group(4)))
            elif head in ("BEGIN", "COMMIT") or re.match(
                    r"SET LOCAL lock_timeout = '(5|10)s'$|DO \$(pre|post)\$|LOCK TABLE public\.inventory_movements "
                    r"|UPDATE public\.inventory_movements AS m SET movement_seq = |SELECT pg_catalog\.setval\(", head):
                pass    # wrapper, own checks and the one-time backfill of 013: nothing that stays
            else:
                raise Refused("statement not recognised: " + head[:90])

    for name, steps in LOCK_ORDER.items():
        if name not in bodies:
            raise Refused("function missing from the migrations: " + name)
        text, pos = base.without_comments(bodies[name]), 0
        for step in steps:
            found = text.find(step, pos)
            if found < 0:
                raise Refused("%s: lock step missing or out of order: %s" % (name, step))
            pos = found + len(step)
    everything = "\n".join(squash(s) for s in build)
    for needed in ("CREATE TRIGGER trg_sale_product_classification BEFORE INSERT ON %s.sale_items " % REF,
                   "ALTER TABLE %s.businesses ADD COLUMN business_model " % REF,
                   "CREATE OR REPLACE VIEW %s.%s " % (REF, VIEW),
                   "INSERT INTO %s.inventory_units(" % REF):
        if needed not in everything:
            raise Refused("missing from the reference: " + needed)
    return build, added


EXTRA_FACTS = """    UNION ALL
    SELECT v.relnamespace = 'rt_ref'::regnamespace, 'view ' || v.relname, 'definition',
      pg_catalog.concat_ws(' ', v.reloptions::text, pg_catalog.pg_get_viewdef(v.oid))
    FROM pg_catalog.pg_class AS v
    WHERE v.relkind = 'v' AND v.relname = 'v_products_with_aging'
      AND v.relnamespace IN ('rt_ref'::regnamespace, 'public'::regnamespace)
    UNION ALL
    SELECT true, 'unit ' || u.code, 'values', pg_catalog.concat_ws(' ', u.dimension, u.base_factor)
    FROM rt_ref.inventory_units AS u
    UNION ALL
    SELECT false, 'unit ' || u.code, 'values', pg_catalog.concat_ws(' ', u.dimension, u.base_factor)
    FROM public.inventory_units AS u
  ), compared AS (
"""


def generate(sources, source_002, source_004):
    build, added = reference(sources)
    known = {squash(s) for s in base.split_statements(source_002) if s.startswith("CREATE TRIGGER")}
    for name, text in base.OLD_TRIGGERS.items():
        if squash(text) not in known:
            raise Refused("trigger differs from migration 002: " + name)
    names = lambda items: ", ".join(quoted(i) for i in items)

    gate = once(base.GATE, """  IF (current_setting('rtest.harness_txid', true) IS DISTINCT FROM txid_current()::text
      AND current_setting('rtguard.install_txid', true) IS DISTINCT FROM txid_current()::text)
""", """  IF current_setting('rtguard.install3b_txid', true) IS DISTINCT FROM txid_current()::text
""")
    parts = ["-- T02_attestation_3b | written by support/attestation_3b.py from migrations 002, 004 and 013 to 015. Do not edit.\n",
             gate, "CREATE SCHEMA %s;\n" % REF]
    for table in EXISTING:
        parts.append("CREATE TABLE %s.%s (LIKE public.%s);\n" % (REF, table, table))
    # The migrations add these columns again below, from their own text.
    parts += ["ALTER TABLE %s.%s DROP COLUMN %s;\n" % (REF, t, c) for t, c in added]
    # 002 lets the application read the stock history; the later migrations leave that grant alone.
    parts.append("GRANT SELECT ON TABLE %s.inventory_movements TO authenticated;\n" % REF)
    parts += [s + ";\n" for s in protections([source_002, source_004]) + build]
    parts += [re.sub(r"ON public\.", "ON %s." % REF, t, count=1) + ";\n" for t in base.OLD_TRIGGERS.values()]
    parts.append(base.HELPERS)

    compare = once(base.COMPARE, "  ), compared AS (\n", EXTRA_FACTS)
    compare = once(compare, "\n  FOREACH v_problem IN", "\n".join([
        "    -- The older constraints and indexes of these two tables have no reference either.",
        "    AND NOT (c.object ~ '^(constraint|index) (%s)\\.'" % "|".join(PROTECTED),
        "             AND c.object NOT IN (%s));" % quoted(PROTECTED_CONSTRAINT),
        "\n  FOREACH v_problem IN"]))
    # Owner, row level security and policies: also of the protected older tables.
    for branch in ("pg_catalog.pg_class AS c ON c.oid = r.oid", "pg_catalog.pg_policy AS p ON p.polrelid = r.oid"):
        compare = once(compare, branch + " WHERE r.relname = ANY (ARRAY[@CREATED@])",
                       branch + " WHERE r.relname = ANY (ARRAY[@PROTECTED@])")
    compare = once(compare, "(constraint|index) (@OLDER@)\\.');", "(constraint|index) (@OLDER@)\\.')")
    compare = once(compare, "differs from migrations 013 and 014 in", "differs from migrations 013 to 015 in")
    compare = once(compare, "current_setting('rtguard.install_txid', true)", "current_setting('rtguard.install3b_txid', true)")
    compare = once(compare, "set_config('rtguard.attested_txid'", "set_config('rtguard.attested3b_txid'")
    compare = once(compare, "PASS FILE T01_attestation", "PASS FILE T02_attestation_3b")
    for key, value in {
        "@TABLES@": names(EXISTING + CREATED),
        "@CREATED@": names(CREATED),
        "@PROTECTED@": names(CREATED + PROTECTED),
        "@ADDED@": names("%s.%s" % pair for pair in added),
        "@OLDER@": "|".join(base.EXISTING),
        "@LOCKS@": ",\n".join("    (%s, ARRAY[%s])" % (quoted(n), names(steps)) for n, steps in LOCK_ORDER.items()),
    }.items():
        compare = compare.replace(key, value)
    parts.append(compare)
    return "\n".join(parts)


def main(argv):
    if len(argv) != 6:
        print("usage: attestation_3b.py 013.sql 014.sql 015.sql 002.sql 004.sql", file=sys.stderr)
        return 2
    try:
        texts = [open(path, encoding="utf-8").read() for path in argv[1:]]
        sql = generate(texts[:3], texts[3], texts[4])
    except (OSError, UnicodeDecodeError, Refused) as e:
        print("REFUSED: %s" % e, file=sys.stderr)
        return 1
    sys.stdout.write(sql)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
