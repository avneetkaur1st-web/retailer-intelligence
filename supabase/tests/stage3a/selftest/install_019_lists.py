#!/usr/bin/env python3
"""
Offline check of the name lists of install-019. NOTHING HERE CONNECTS OR EXECUTES SQL.

    python3 -I -B install_019_lists.py SUPPORT_DIR MIGRATIONS_DIR

Reads every CREATE and GRANT of migrations 005 to 012 and 019 and compares them with the lists in
install_check_019.sql and kept_019.sql. Also: kept_019.sql uses the query of catalog_fingerprint.sql,
with exactly four conditions added, and older objects do not have a name of the lists.
"""

import glob
import importlib.util
import os
import re
import sys

support, migrations = sys.argv[1:]
spec = importlib.util.spec_from_file_location("attestation", os.path.join(support, "attestation.py"))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
read = lambda name: open(os.path.join(support, name), encoding="utf-8").read()
statements = lambda n: [base.squash(s) for s in base.split_statements(
    open(glob.glob(os.path.join(migrations, n + "_*.sql"))[0], encoding="utf-8").read())]
failed = []


def check(name, ok):
    if not ok:
        failed.append(name)


def names(numbers, grants=True):
    out = {k: [] for k in ("tables", "views", "functions", "triggers", "indexes", "callable", "readable")}
    for s in [s for n in numbers for s in statements(n)]:
        for key, pattern in (("tables", r"CREATE TABLE (?:IF NOT EXISTS )?public\.(\w+)"), ("views", r"CREATE (?:OR REPLACE )?VIEW public\.(\w+)"),
                             ("functions", r"CREATE (?:OR REPLACE )?FUNCTION public\.(\w+)"),
                             ("indexes", r"CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?(\w+)")):
            m = re.match(pattern, s)
            if m:
                out[key].append(m.group(1))
        m = re.match(r"CREATE (?:CONSTRAINT )?TRIGGER (\w+) .*? ON public\.(\w+) ", s)
        if m:
            out["triggers"].append("%s.%s" % (m.group(2), m.group(1)))
        m = re.match(r"GRANT (\w+) ON (TABLE|FUNCTION) (.*) TO (.*)$", s)
        if not grants:
            continue
        if m and m.group(2) == "FUNCTION":
            check("grant: " + s, m.group(1) == "EXECUTE" and m.group(4) == "authenticated")
            out["callable"].append(re.match(r"public\.(\w+)", m.group(3)).group(1))
        elif m:
            targets = re.findall(r"public\.(\w+)", m.group(3))
            view = targets[0].startswith("v_")
            check("grant: " + s, m.group(1) == "SELECT" and m.group(4) == ("authenticated" if view else "authenticated, service_role"))
            out["granted_views" if view else "readable"] = targets
    return out


new = names(["005", "006", "007", "008", "009", "010", "011", "012", "019"])
old = names(["002", "003", "004", "013", "014", "015", "016", "017", "018"], grants=False)
check("every view is granted", sorted(new.pop("granted_views")) == sorted(new["views"]))
arrays = lambda text: {k: re.findall(r"'([^']*)'", v) for k, v in re.findall(r"v_(\w+) text\[\] := ARRAY\[([^\]]*)\]", text)}
installed, kept, query = read("install_check_019.sql"), read("kept_019.sql"), read("catalog_fingerprint.sql")
lists, kept_lists = arrays(installed), arrays(kept)
for key, value in new.items():
    check("install_check_019: " + key, sorted(lists.get(key, [])) == sorted(value) and len(set(value)) == len(value))
for key in ("tables", "views", "functions"):
    check("kept_019: " + key, sorted(kept_lists.get(key, [])) == sorted(new[key]))
check("kept_019: triggers", sorted(kept_lists.get("triggers", [])) == sorted(t.split(".")[1] for t in new["triggers"] if t.split(".")[0] not in new["tables"]))
total = sum(len(new[k]) for k in ("tables", "views", "functions", "triggers", "indexes"))
check("the total is %d" % total, installed.count("ELSE %d END" % total) == 1 and installed.count("%% of %d)" % total) == 1)
# An older object with one of these names would be left out of the comparison without a word.
for key in ("tables", "views", "functions", "indexes"):
    check("older %s with a new name" % key, not set(new[key]) & set(old[key]))
check("older triggers with a new name", not {t.split(".")[1] for t in old["triggers"]} & set(kept_lists["triggers"]))

part = lambda text: text[text.index("  WITH relations AS ("):text.index(" FROM facts AS f;")]
mine = part(kept)
for extra in ("\n      AND c.oid <> ALL (v_new)", "\n      AND p.proname <> ALL (v_functions)", "\n      AND k.conrelid <> ALL (v_new)",
              "\n      WHERE t.tgname <> ALL (v_triggers) AND t.tgconstrrelid <> ALL (v_new)"):
    check("condition: " + extra.strip(), mine.count(extra) == 1)
    mine = mine.replace(extra, "")
check("kept_019 uses the query of catalog_fingerprint", mine.replace("v_definitions", "v_hash") == part(query))
for f in failed:
    print("FAIL  " + f)
print("== %d new objects compared, %d failures. No SQL was executed." % (total, len(failed)))
sys.exit(1 if failed else 0)
