#!/usr/bin/env python3
"""
Writes the schema attestation of install-019 (T06) from migrations 005 to 012 and 019. PINNED.

    python3 -I attestation_019.py 005.sql 006.sql ... 012.sql 019.sql > T06_attestation_019.sql

This script only reads files and prints SQL. It never connects. It uses the parser, the helpers
and the comparison of attestation.py (T01), which must be in the same directory and which it
does not change.

The printed SQL makes a reference copy of every object of 005 to 012 and 019 in the scratch
schema rt_ref, from the text of the migrations, and compares it with what was installed:
functions, triggers, tables, columns, constraints, indexes, policies, row level security, owners
and privileges, and the four views. No text of 013 to 018 is used or executed. That those are
unchanged is shown by kept_019.sql, which also finds a trigger that does not belong on an older table.
It fails closed: a statement that is not recognised here stops the generation.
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
NUMBERS = ("005", "006", "007", "008", "009", "010", "011", "012", "019")
# Older tables that get a trigger. Only the new triggers are created on their reference copy.
OLDER = ("businesses", "production_corrections", "production_reversals", "production_runs")
EXPECTED = {"TABLE": 17, "VIEW": 4, "FUNCTION": 62, "TRIGGER": 22, "INDEX": 30, "POLICY": 14}


def once(text, old, new):
    """Replaces the only occurrence; a changed T01 template cannot be adapted silently."""
    if text.count(old) != 1:
        raise Refused("the T01 template has changed near: " + squash(old)[:70])
    return text.replace(old, new)


def reference(sources):
    """Returns (statements that build the reference, {kind: [names]}, added columns)."""
    build, made, added = [], {k: [] for k in EXPECTED}, []

    def move(statement, keyword):
        new, count = re.subn(r"(\b%s\s+)public\." % keyword, r"\g<1>%s." % REF, statement, count=1)
        if count != 1:
            raise Refused("no target in: " + squash(statement)[:90])
        build.append(new)

    def new(kind, name):
        if name in made[kind]:
            raise Refused("defined twice: " + name)
        made[kind].append(name)

    for statement in [s for source in sources for s in base.split_statements(source)]:
        head = squash(statement)
        tables = made["TABLE"]
        m = re.match(r"CREATE (TABLE|VIEW|FUNCTION) public\.(\w+)(?= ?\(| WITH \(security_invoker = true\) AS )", head)
        if m:
            if m.group(1) == "FUNCTION" and not re.search(r"\bAS (\$\w*\$).*\1\Z", statement, re.S):
                raise Refused("unexpected function form: " + m.group(2))
            new(*m.groups())
            move(statement, m.group(1))
            continue
        m = re.match(r"CREATE (?:UNIQUE )?(INDEX|TRIGGER|POLICY) (\w+) .*?\bON public\.(\w+) ", head)
        if m:
            if m.group(3) not in tables and not (m.group(1) == "TRIGGER" and m.group(3) in OLDER):
                raise Refused("%s on an older table: %s" % (m.group(1), m.group(2)))
            new(m.group(1), m.group(2))
            move(statement, "ON")
            continue
        m = re.match(r"ALTER TABLE public\.(\w+) (ADD (?:COLUMN|CONSTRAINT)|DROP CONSTRAINT|OWNER TO postgres$|ENABLE ROW LEVEL SECURITY$)", head)
        if m:
            if m.group(1) not in tables:
                raise Refused("changes an older table: " + head[:90])
            added += ["%s.%s" % (m.group(1), c) for c in re.findall(r"\bADD COLUMN (\w+)", head)]
            move(statement, "TABLE")
            continue
        m = re.match(r"ALTER FUNCTION public\.(\w+)\([^)]*\) OWNER TO postgres$", head)
        if m and m.group(1) in made["FUNCTION"]:
            move(statement, "FUNCTION")
            continue
        m = re.match(r"((?:GRANT|REVOKE) [A-Z]+) ON (TABLE|FUNCTION) (public\..*) ((?:TO|FROM) [\w, ]+)$", head)
        if m:
            targets = re.findall(r"public\.(\w+)((?:\([^)]*\))?)", m.group(3))
            if ", ".join("public.%s%s" % t for t in targets) != m.group(3):
                raise Refused("unexpected privilege statement: " + head[:90])
            for name, arguments in targets:
                if name not in (made["FUNCTION"] if m.group(2) == "FUNCTION" else tables + made["VIEW"]):
                    raise Refused("privileges of an older object: " + name)
                build.append("%s ON %s %s.%s%s %s" % (m.group(1), m.group(2), REF, name, arguments, m.group(4)))
            continue
        # Nothing of these stays, or it is no definition: the wrapper, the own checks and the lock of 019,
        # its numbers for older productions (install_check_019.sql counts them), and the extension that
        # is there already (install_check_019.sql looks for it before and after).
        if head not in ("BEGIN", "COMMIT", "SET LOCAL lock_timeout = '5s'",
                        "CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions",
                        "LOCK TABLE public.production_runs, public.production_corrections, public.production_reversals"
                        " IN SHARE ROW EXCLUSIVE MODE") \
                and not re.match(r"DO \$(pre|post)\$|INSERT INTO public\.production_report_(numbers|counters) ?\(", head):
            raise Refused("statement not recognised: " + head[:90])

    found = {k: len(v) for k, v in made.items()}
    if found != EXPECTED:
        raise Refused("005 to 012 and 019 define other objects: %s" % found)
    return build, made, added


VIEW_FACTS = """    UNION ALL
    SELECT v.relnamespace = 'rt_ref'::regnamespace, 'view ' || v.relname, f.aspect, f.value
    FROM pg_catalog.pg_class AS v CROSS JOIN LATERAL (VALUES
      ('definition', pg_catalog.concat_ws(' ', v.reloptions::text, pg_catalog.pg_get_viewdef(v.oid))),
      ('owner', pg_catalog.pg_get_userbyid(v.relowner)::text),
      ('privileges', rt_ref.acl_text(COALESCE(v.relacl, pg_catalog.acldefault('r', v.relowner))))
    ) AS f(aspect, value)
    WHERE v.relkind = 'v' AND v.relname = ANY (ARRAY[@VIEWS@])
      AND v.relnamespace IN ('rt_ref'::regnamespace, 'public'::regnamespace)
  ), compared AS (
"""


def generate(sources):
    build, made, added = reference(sources)
    names = lambda items: ", ".join(quoted(i) for i in items)
    gate = once(base.GATE, """  IF (current_setting('rtest.harness_txid', true) IS DISTINCT FROM txid_current()::text
      AND current_setting('rtguard.install_txid', true) IS DISTINCT FROM txid_current()::text)
""", """  IF current_setting('rtguard.install019_txid', true) IS DISTINCT FROM txid_current()::text
""")
    parts = ["-- T06_attestation_019 | written by support/attestation_019.py from migrations 005 to 012 and 019. Do not edit.\n",
             gate, "CREATE SCHEMA %s;\n" % REF]
    parts += ["CREATE TABLE %s.%s (LIKE public.%s);\n" % (REF, t, t) for t in OLDER]
    parts += [s + ";\n" for s in build]
    parts.append(base.HELPERS)

    compare = once(base.COMPARE, "  ), compared AS (\n", VIEW_FACTS)
    # Of the older tables only the new triggers are compared here; kept_019.sql covers the rest.
    compare = once(compare, "    AND NOT (NOT c.wanted AND c.object ~ '^(constraint|index) (@OLDER@)\\.');",
                   "    AND NOT (NOT c.wanted AND c.object ~ '^(constraint|index|trigger) (@OLDER@)\\.')\n"
                   "    AND NOT (c.object ~ '^((table|column) (@OLDER@)(\\.|$)|sequence )');")
    compare = once(compare, "differs from migrations 013 and 014 in", "differs from migrations 005 to 012 and 019 in")
    # The lock order of T01 is about functions of 013 and 014.
    start, end = compare.index("-- The installed functions take their locks"), compare.index("DO $done$")
    compare = compare[:start] + compare[end:]
    compare = once(compare, "current_setting('rtguard.install_txid', true)", "current_setting('rtguard.install019_txid', true)")
    compare = once(compare, "set_config('rtguard.attested_txid'", "set_config('rtguard.attested019_txid'")
    compare = once(compare, "PASS FILE T01_attestation", "PASS FILE T06_attestation_019")
    for key, value in {
        "@TABLES@": names(list(OLDER) + made["TABLE"]),
        "@CREATED@": names(made["TABLE"]),
        "@ADDED@": names(added),
        "@VIEWS@": names(made["VIEW"]),
        "@OLDER@": "|".join(OLDER),
    }.items():
        compare = compare.replace(key, value)
    parts.append(compare)
    return "\n".join(parts)


def main(argv):
    if len(argv) != 1 + len(NUMBERS):
        print("usage: attestation_019.py " + " ".join(n + ".sql" for n in NUMBERS), file=sys.stderr)
        return 2
    try:
        sql = generate([open(path, encoding="utf-8").read() for path in argv[1:]])
    except (OSError, UnicodeDecodeError, Refused) as e:
        print("REFUSED: %s" % e, file=sys.stderr)
        return 1
    sys.stdout.write(sql)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
