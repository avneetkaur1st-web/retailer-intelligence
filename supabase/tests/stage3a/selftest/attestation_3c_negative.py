#!/usr/bin/env python3
"""
Offline negative tests of the Stage 3C definition comparisons, T03 (016), T04 (017) and T05 (018): the in-memory
model of attestation_3b_negative.py, with migration 016, 016 and 017, or 016 to 018, on top. NOTHING HERE CONNECTS OR EXECUTES SQL.
The limits written there apply here too: only a run on the test project shows that
PostgreSQL evaluates the query in the same way.

    python3 -I -B attestation_3c_negative.py SUPPORT_DIR MIGRATIONS_DIR 016|017|018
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


def main(argv):
    support, migrations, number = argv[1:]
    script = {"016": "attestation_3c", "017": "attestation_017", "018": "attestation_018"}[number]
    replayed = [n for n in ("013", "014", "015", "016", "017", "018") if n <= number]
    previous = replayed[-2]
    base = n3b.load(os.path.join(support, "attestation.py"), "attestation")
    generator = n3b.load(os.path.join(support, script + ".py"), script)
    text = {n: open(glob.glob(os.path.join(migrations, n + "_*.sql"))[0], encoding="utf-8").read()
            for n in ["002", "003", "004"] + replayed}
    sql = generator.generate([text[n] for n in replayed], text["002"], text["004"])

    installed = n3b.Catalog()
    installed.new_table("public", "profiles")
    before = None
    for n in sorted(text):
        if n == number:
            before = copy.deepcopy(installed)
        for s in base.split_statements(text[n]):
            installed.apply(s)
    # Only this message differs from the T02 text that the 3B suite knows.
    comparison = n3b.Comparison(base, sql.replace("differs from migrations 013 to %s in" % number, "differs from migrations 013 to 015 in"))
    failed = ["unknown part: " + u for u in comparison.unknown]
    failed += ["missing parts"] if sorted(comparison.seen) != sorted(n3b.KNOWN) else []
    failed += ["not a difference: %s" % (d,) for d in comparison.run(installed)]

    cases = []    # (name, object that must be reported, change)
    tables = {n: t for (s, n), t in installed.tables.items() if s == "public"}
    new = [n for n in tables if ("public", n) not in before.tables]
    for key, f in installed.functions.items():
        old = before.functions.get(key)
        if key[0] != "public" or (old and old == f):
            continue
        obj = "function %s(" % key[1]
        cases.append((obj + ") missing", obj, lambda c, k=key: c.functions.pop(k)))
        cases.append((obj + ") other text", obj, lambda c, k=key: c.functions[k].update(source=c.functions[k]["source"] + " ")))
        cases.append((obj + ") open to anon", obj, lambda c, k=key: c.functions[k]["privileges"].update(anon={"EXECUTE"})))
        if old:
            cases.append((obj + ") version of " + previous, obj, lambda c, k=key, o=old: c.functions.update({k: copy.deepcopy(o)})))
    for name, t in tables.items():
        was = before.tables.get(("public", name))
        for kind, word in (("triggers", "trigger"), ("constraints", "constraint"), ("indexes", "index"), ("policies", "policy")):
            for item, value in t[kind].items():
                if was and was[kind].get(item) == value:
                    continue
                obj = "%s %s.%s" % (word, name, item)
                cases.append((obj + " missing", obj, lambda c, n=name, k=kind, i=item: c.table("public." + n)[k].pop(i)))
                if was and item in was[kind]:
                    cases.append((obj + " version of " + previous, obj, lambda c, n=name, k=kind, i=item, o=was[kind][item]:
                                  c.table("public." + n)[k].update({i: copy.deepcopy(o)})))
                if kind == "triggers":
                    cases.append((obj + " switched off", obj, lambda c, n=name, i=item: c.table("public." + n)["triggers"][i].__setitem__(0, "D")))
    for name in new:
        obj = "table " + name
        cases.append((obj + " without row level security", obj, lambda c, n=name: c.table("public." + n).update(rls=False)))
        cases.append((obj + " can be written", obj, lambda c, n=name: c.table("public." + n)["acl"].setdefault("authenticated", set()).add("INSERT")))
        for column in tables[name]["columns"]:
            cases.append(("column %s.%s missing" % (name, column), "column %s.%s" % (name, column),
                          lambda c, n=name, x=column: c.table("public." + n)["columns"].pop(x)))
    for name in tables:    # columns that the migration adds to an older table
        for column in tables[name]["columns"]:
            if name not in new and column not in before.tables[("public", name)]["columns"]:
                obj = "column %s.%s" % (name, column)
                cases.append((obj + " missing", obj, lambda c, n=name, x=column: c.table("public." + n)["columns"].pop(x)))
    versions = [c for c in cases if c[0].endswith("version of " + previous)]
    # 016: 5 tables; one function and four constraints replaced. 017: 1 table; five functions,
    # three constraints and one index replaced. 018: 2 tables; four functions and five constraints replaced.
    if (len(new), len(versions)) != {"016": (5, 5), "017": (1, 9), "018": (2, 9)}[number]:
        failed.append("unexpected objects of %s: %s, %s" % (number, new, [v[0] for v in versions]))
    for name, obj, change in cases:
        cat = copy.deepcopy(installed)
        change(cat)
        if not any(d[1].startswith(obj) for d in comparison.run(cat)):
            failed.append("not noticed: " + name)
    for f in failed:
        print("FAIL  " + f)
    print("== %d changes of %s tested, %d failures. No SQL was executed." % (len(cases), number, len(failed)))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
