#!/usr/bin/env python3
"""
Writes the schema attestation of install-018 (T05) from migrations 002, 004 and 013 to 018. PINNED.

    python3 -I attestation_018.py 013.sql 014.sql 015.sql 016.sql 017.sql 018.sql 002.sql 004.sql > T05_attestation_018.sql

This script only reads files and prints SQL. It never connects. It uses attestation_017.py
(T04) and the files behind it, which must be in the same directory and which it does not
change. The printed SQL covers everything T04 covers, replays 018 after 017 in the scratch
schema rt_ref, and so also compares
  018 objects  production_corrections, production_correction_materials, their triggers and
               policies, two unique indexes, correct_production and its two helpers
  replaced     the functions and constraints that 018 replaces: the reference holds the
               version of 018, so an old version is a difference
It fails closed: a statement that is not recognised here stops the generation.
"""

import importlib.util
import os
import re
import sys

_spec = importlib.util.spec_from_file_location(
    "attestation_017", os.path.join(os.path.dirname(os.path.abspath(__file__)), "attestation_017.py"))
d = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(d)

b, REF, Refused, squash, once = d.b, d.REF, d.Refused, d.squash, d.once
TABLES_018 = ("production_corrections", "production_correction_materials")
b.CREATED += TABLES_018
b.LOCK_ORDER["correct_production"] = (
    d.c.PROFILE, "FOR SHARE OF b", "FROM public.products AS p", "ORDER BY p.id FOR UPDATE;",
    "FROM public.production_corrections AS c", "FROM public.production_reversals AS v",
    "INSERT INTO public.production_corrections", "UPDATE public.products")
_generate = b.generate


def generate(sources, source_002, source_004):
    source_018 = sources[5]
    defined = set(re.findall(r"CREATE (?:OR REPLACE )?FUNCTION public\.(\w+)\(", source_018))
    for name in re.findall(r"\bON FUNCTION public\.(\w+)\(", source_018):
        if name not in defined:
            raise Refused("018 sets privileges of a function that is not compared: " + name)
    # T04 prepares 013 to 017; 018 follows them unchanged.
    b.generate = lambda prepared, *older: _generate(prepared + [source_018], *older)
    try:
        sql = d.generate(sources[:5], source_002, source_004)
    finally:
        b.generate = _generate
    for needed in ["CREATE TABLE %s.%s (" % (REF, t) for t in TABLES_018] + [
            "CREATE FUNCTION %s.correct_production(" % REF,
            "CREATE CONSTRAINT TRIGGER production_correction_complete AFTER INSERT ON %s.production_corrections " % REF,
            "CREATE CONSTRAINT TRIGGER production_correction_cost_matches AFTER INSERT ON %s.product_cost_changes " % REF,
            "CREATE UNIQUE INDEX idx_inventory_movements_correction_unique ON %s.inventory_movements " % REF,
            "CREATE UNIQUE INDEX idx_cost_change_correction ON %s.product_cost_changes " % REF]:
        if needed not in squash(sql):
            raise Refused("missing from the reference: " + needed)
    for old, new in (
            ("-- T04_attestation_017 | written by support/attestation_017.py from migrations 002, 004 and 013 to 017.",
             "-- T05_attestation_018 | written by support/attestation_018.py from migrations 002, 004 and 013 to 018."),
            ("differs from migrations 013 to 017 in", "differs from migrations 013 to 018 in"),
            ("set_config('rtguard.attested017_txid'", "set_config('rtguard.attested018_txid'"),
            ("PASS FILE T04_attestation_017", "PASS FILE T05_attestation_018")):
        sql = once(sql, old, new)
    if sql.count("'rtguard.install017_txid'") != 2:
        raise Refused("the T04 template has changed near: install017_txid")
    return sql.replace("'rtguard.install017_txid'", "'rtguard.install018_txid'")


def main(argv):
    if len(argv) != 9:
        print("usage: attestation_018.py 013.sql 014.sql 015.sql 016.sql 017.sql 018.sql 002.sql 004.sql", file=sys.stderr)
        return 2
    try:
        texts = [open(path, encoding="utf-8").read() for path in argv[1:]]
        sql = generate(texts[:6], texts[6], texts[7])
    except (OSError, UnicodeDecodeError, Refused) as e:
        print("REFUSED: %s" % e, file=sys.stderr)
        return 1
    sys.stdout.write(sql)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
