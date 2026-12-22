#!/usr/bin/env python3
"""
Writes the schema attestation of install-3c (T03) from migrations 002, 004 and 013 to 016. PINNED.

    python3 -I attestation_3c.py 013.sql 014.sql 015.sql 016.sql 002.sql 004.sql > T03_attestation_3c.sql

This script only reads files and prints SQL. It never connects. It uses attestation_3b.py
(T02) and attestation.py (T01), which must be in the same directory and which it does not
change. The printed SQL covers everything T02 covers, replays 016 after 015 in the scratch
schema rt_ref, and so also compares
  016 objects  its functions (all overloads), tables, columns, constraints, indexes,
               triggers, policies and privileges
  replaced     the function and the four constraints that 016 replaces: the reference
               holds the version of 016, so an old version is a difference
It fails closed: a statement that is not recognised here stops the generation.
"""

import importlib.util
import os
import re
import sys

_spec = importlib.util.spec_from_file_location(
    "attestation_3b", os.path.join(os.path.dirname(os.path.abspath(__file__)), "attestation_3b.py"))
b = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(b)

REF, Refused, squash, once = b.REF, b.Refused, b.squash, b.once
TABLES_016 = ("product_recipes", "product_recipe_materials", "production_runs",
              "production_run_materials", "production_reversals")
b.CREATED += TABLES_016
PROFILE = "FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE"
b.LOCK_ORDER.update({
    "save_product_recipe": (PROFILE, "FOR SHARE OF b", "FROM public.products AS p", "ORDER BY p.id FOR UPDATE;",
                            "INSERT INTO public.product_recipes"),
    "record_production": (PROFILE, "FOR SHARE OF b", "FROM public.products AS p", "ORDER BY p.id FOR UPDATE;",
                          "FROM public.production_runs AS r", "INSERT INTO public.production_runs",
                          "UPDATE public.products"),
    "reverse_production": (PROFILE, "FOR SHARE OF b", "FROM public.products AS p", "ORDER BY p.id FOR UPDATE;",
                           "FROM public.production_reversals AS v", "INSERT INTO public.production_reversals",
                           "UPDATE public.products"),
})


def generate(sources, source_002, source_004):
    # 002 created this constraint. The reference table starts without the constraints of
    # 002, so there is nothing to drop; the new version of 016 is added and compared.
    source_016 = once(sources[3], "DROP CONSTRAINT inventory_movements_type_check,", "")
    defined = set(re.findall(r"CREATE (?:OR REPLACE )?FUNCTION public\.(\w+)\(", source_016))
    for name in re.findall(r"\bON FUNCTION public\.(\w+)\(", source_016):
        if name not in defined:
            raise Refused("016 sets privileges of a function that is not compared: " + name)
    sql = b.generate(sources[:3] + [source_016], source_002, source_004)
    for needed in ["CREATE TABLE %s.%s (" % (REF, t) for t in TABLES_016] + [
            "CREATE CONSTRAINT TRIGGER production_cost_history_matches AFTER INSERT ON %s.product_cost_changes " % REF,
            "CREATE UNIQUE INDEX idx_inventory_movements_production_unique ON %s.inventory_movements " % REF,
            "CREATE UNIQUE INDEX idx_cost_change_production ON %s.product_cost_changes " % REF]:
        if needed not in squash(sql):
            raise Refused("missing from the reference: " + needed)
    for old, new in (
            ("-- T02_attestation_3b | written by support/attestation_3b.py from migrations 002, 004 and 013 to 015.",
             "-- T03_attestation_3c | written by support/attestation_3c.py from migrations 002, 004 and 013 to 016."),
            ("differs from migrations 013 to 015 in", "differs from migrations 013 to 016 in"),
            ("set_config('rtguard.attested3b_txid'", "set_config('rtguard.attested3c_txid'"),
            ("PASS FILE T02_attestation_3b", "PASS FILE T03_attestation_3c")):
        sql = once(sql, old, new)
    if sql.count("'rtguard.install3b_txid'") != 2:
        raise Refused("the T02 template has changed near: install3b_txid")
    return sql.replace("'rtguard.install3b_txid'", "'rtguard.install3c_txid'")


def main(argv):
    if len(argv) != 7:
        print("usage: attestation_3c.py 013.sql 014.sql 015.sql 016.sql 002.sql 004.sql", file=sys.stderr)
        return 2
    try:
        texts = [open(path, encoding="utf-8").read() for path in argv[1:]]
        sql = generate(texts[:4], texts[4], texts[5])
    except (OSError, UnicodeDecodeError, Refused) as e:
        print("REFUSED: %s" % e, file=sys.stderr)
        return 1
    sys.stdout.write(sql)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
