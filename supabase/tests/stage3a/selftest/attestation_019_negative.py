#!/usr/bin/env python3
"""
Offline negative tests of the definition comparison of install-019 (T06): the in-memory model of
attestation_3b_negative.py with all migrations on top, in the order of the test project (013 to 018,
then 005 to 012 and 019). NOTHING HERE CONNECTS OR EXECUTES SQL. The limits written there apply here
too: only a run on the test project shows that PostgreSQL evaluates the query in the same way.

    python3 -I -B attestation_019_negative.py SUPPORT_DIR MIGRATIONS_DIR
"""

import copy
import glob
import importlib.util
import os
import re
import sys

_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "attestation_3b_negative.py")
_spec = importlib.util.spec_from_file_location("negative_3b", _path)
n3b = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(n3b)


class Catalog(n3b.Catalog):
    """Also knows the few statement forms that only 005 to 012 and 019 use, and view privileges."""

    def __init__(self):
        super().__init__()
        self.view_facts = {}

    @staticmethod
    def types(arguments, original=n3b.Catalog.types):
        # OUT arguments are not part of the signature.
        return original(", ".join(a for a in n3b.split_top(arguments) if not a.startswith("OUT ")))

    def apply(self, statement):
        s = n3b.squash(statement)
        if re.match(r"CREATE EXTENSION |INSERT INTO public\.production_report_", s):
            return None
        m = re.match(r"ALTER TABLE (\w+)\.(\w+) OWNER TO postgres$", s)
        if m and m.groups() in self.views:
            self.view_facts[m.groups()]["owner"] = "postgres"
            return None
        m = re.match(r"CREATE FUNCTION (\w+\.\w+)(?=\()", s)
        if m and re.search(r"\bOUT o_\w+ ", n3b.bracket(s, m.end())[0]):
            # No RETURNS: the result is made of the OUT arguments.
            statement = re.sub(r"\)(\s+LANGUAGE )", r") RETURNS record\1", statement, count=1)
        m = re.match(r"(GRANT|REVOKE) (\w+) ON (TABLE )?(.*) (?:TO|FROM) (.*)$", s)
        if m:
            for target in m.group(4).split(", "):
                view = self.view_facts.get(tuple(target.split(".")))
                for role in m.group(5).split(", ") if view is not None else ():
                    held = view["acl"].setdefault(role, set())
                    words = set(n3b.ALL) if m.group(2) == "ALL" else {m.group(2)}
                    held.update(words) if m.group(1) == "GRANT" else held.difference_update(words)
        super().apply(statement)
        m = re.match(r"CREATE (?:OR REPLACE )?VIEW (\w+)\.(\w+)", s)
        if m:
            self.view_facts[m.groups()] = {"owner": "postgres", "acl": {}}
        return None


def constraint(table_name, t, name, text, original=n3b.Catalog.constraint):
    original(table_name, t, name, text)
    if text.startswith("EXCLUDE"):
        t["indexes"][name] = [True, False, "index of " + text]


def views(cat, schema, scope, aspects):
    for name in scope["only"]:
        if (schema, name) in cat.views:
            facts = cat.view_facts[(schema, name)]
            yield "view " + name, "definition", str(cat.views[(schema, name)])
            yield "view " + name, "owner", facts["owner"]
            yield "view " + name, "privileges", n3b.acl_text(facts["acl"])


def main(argv):
    support, migrations = argv[1:]
    n3b.Catalog.constraint = staticmethod(constraint)
    base = n3b.load(os.path.join(support, "attestation.py"), "attestation")
    generator = n3b.load(os.path.join(support, "attestation_019.py"), "attestation_019")
    order = ["002", "003", "004", "013", "014", "015", "016", "017", "018"]
    text = {n: open(glob.glob(os.path.join(migrations, n + "_*.sql"))[0], encoding="utf-8").read()
            for n in order + list(generator.NUMBERS)}
    sql = generator.generate([text[n] for n in generator.NUMBERS])

    installed = Catalog()
    installed.new_table("public", "profiles")
    for n in order:
        for s in base.split_statements(text[n]):
            installed.apply(s)
    before = copy.deepcopy(installed)
    for n in generator.NUMBERS:
        for s in base.split_statements(text[n]):
            installed.apply(s)

    # The part about the views is new. Its text is checked here, everything else by the 3B suite.
    view_part = generator.VIEW_FACTS.split("UNION ALL", 1)[1].split("  ), compared AS (")[0]
    # T06 follows T01. The view and the unit rows of 013 to 015, which T02 added, belong to kept_019.sql here.
    n3b.KNOWN = {k: v for k, v in n3b.KNOWN.items() if k not in ("21f3e690135d897c", "2717ca950c30ce9c", "334d87fbbf678a26")}
    n3b.KNOWN[n3b.short(re.sub(r"ARRAY\[[^\]]*\]", "ARRAY[]", view_part))] = (("rt_ref", "public"), views)
    older = "businesses|production_corrections|production_reversals|production_runs"
    for old, new in (    # what T06 says differently from the T02 text that the 3B suite knows
            ("differs from migrations 005 to 012 and 019 in", "differs from migrations 013 to 015 in"),):
        assert sql.count(old) == 1
        sql = sql.replace(old, new)
    comparison = n3b.Comparison(base, sql)
    failed = ["unknown part: " + u for u in comparison.unknown]
    failed += ["missing parts: %s" % sorted(set(n3b.KNOWN) - set(comparison.seen))] if sorted(comparison.seen) != sorted(n3b.KNOWN) else []
    filters = [(f[0], f[1].pattern, f[2]) for f in comparison.filters]
    if filters != [(True, r"^(constraint|index|trigger) (%s)\." % older, []),
                   (False, r"^((table|column) (%s)(\.|$)|sequence )" % older, [])]:
        failed.append("other filters: %s" % filters)
    failed += ["not a difference: %s" % (d,) for d in comparison.run(installed)]

    cases = []    # (name, object that must be reported, change)
    for key in [k for k in installed.functions if k not in before.functions]:
        obj = "function %s(" % key[1]
        cases.append((obj + ") missing", obj, lambda c, k=key: c.functions.pop(k)))
        cases.append((obj + ") other text", obj, lambda c, k=key: c.functions[k].update(source=c.functions[k]["source"] + " ")))
        cases.append((obj + ") open to anon", obj, lambda c, k=key: c.functions[k]["privileges"].update(anon={"EXECUTE"})))
        cases.append((obj + ") other settings", obj, lambda c, k=key: c.functions[k].update(settings="")))
    new = [n for (s, n) in installed.tables if (s, n) not in before.tables]
    for name in [n for (s, n) in installed.tables if s == "public"]:
        t, was = installed.table("public." + name), before.tables.get(("public", name))
        for kind, word in (("triggers", "trigger"), ("constraints", "constraint"), ("indexes", "index"), ("policies", "policy")):
            for item, value in t[kind].items():
                if was and was[kind].get(item) == value:
                    continue
                obj = "%s %s.%s" % (word, name, item)
                cases.append((obj + " missing", obj, lambda c, n=name, k=kind, i=item: c.table("public." + n)[k].pop(i)))
                if kind == "triggers":
                    cases.append((obj + " switched off", obj, lambda c, n=name, i=item: c.table("public." + n)["triggers"][i].__setitem__(0, "D")))
        if name not in new:
            if was["columns"] != t["columns"]:
                failed.append("an older table has other columns: " + name)
            continue
        obj = "table " + name
        cases.append((obj + " without row level security", obj, lambda c, n=name: c.table("public." + n).update(rls=False)))
        cases.append((obj + " can be written", obj, lambda c, n=name: c.table("public." + n)["acl"].setdefault("authenticated", set()).add("INSERT")))
        cases.append((obj + " with an extra trigger", "trigger " + name, lambda c, n=name: c.table("public." + n)["triggers"].update(extra=["O", "x"])))
        cases.append((obj + " with an extra policy", "policy " + name, lambda c, n=name: c.table("public." + n)["policies"].update(extra="x")))
        for column in t["columns"]:
            cases.append(("column %s.%s missing" % (name, column), "column %s.%s" % (name, column),
                          lambda c, n=name, x=column: c.table("public." + n)["columns"].pop(x)))
    fresh = [v for v in installed.views if v not in before.views]
    for key in fresh:
        obj = "view " + key[1]
        cases.append((obj + " missing", obj, lambda c, k=key: c.views.pop(k)))
        cases.append((obj + " other query", obj, lambda c, k=key: c.views[k].__setitem__(1, "SELECT 1")))
        cases.append((obj + " without security_invoker", obj, lambda c, k=key: c.views[k].__setitem__(0, None)))
        cases.append((obj + " other owner", obj, lambda c, k=key: c.view_facts[k].update(owner="service_role")))
        cases.append((obj + " open to anon", obj, lambda c, k=key: c.view_facts[k]["acl"].update(anon={"SELECT"})))
    if (len(new), len(fresh)) != (17, 4):
        failed.append("unexpected objects: %s %s" % (new, fresh))
    for name, obj, change in cases:
        cat = copy.deepcopy(installed)
        change(cat)
        if not any(d[1].startswith(obj) for d in comparison.run(cat)):
            failed.append("not noticed: " + name)

    # The generator fails closed: each of these must stop it.
    refused = 0
    for extra in ("ALTER TABLE public.products ADD COLUMN extra text", "DROP TABLE public.employees", "CREATE TABLE public.extra (id uuid)",
                  "CREATE OR REPLACE FUNCTION public.record_sale() RETURNS void LANGUAGE sql AS $$SELECT$$", "UPDATE public.products SET name = ''",
                  "GRANT SELECT ON TABLE public.products TO anon", "CREATE POLICY extra ON public.sales FOR ALL TO anon USING (true)",
                  "CREATE TRIGGER extra BEFORE INSERT ON public.sales FOR EACH ROW EXECUTE FUNCTION public.record_sale()", "CREATE EXTENSION hstore"):
        try:
            generator.generate([text[n] for n in generator.NUMBERS[:-1]] + [text["019"].replace("\nCOMMIT;", "\n%s;\nCOMMIT;" % extra)])
            failed.append("accepted: " + extra)
        except base.Refused:
            refused += 1
        except generator.Refused:
            refused += 1
    for f in failed:
        print("FAIL  " + f)
    print("== %d changes tested, %d foreign statements refused, %d failures. No SQL was executed." % (len(cases), refused, len(failed)))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
