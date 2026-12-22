#!/usr/bin/env python3
"""
Writes the schema attestation of install-017 (T04) from migrations 002, 004 and 013 to 017. PINNED.

    python3 -I attestation_017.py 013.sql 014.sql 015.sql 016.sql 017.sql 002.sql 004.sql > T04_attestation_017.sql

This script only reads files and prints SQL. It never connects. It uses attestation_3c.py
(T03) and the files behind it, which must be in the same directory and which it does not
change. The printed SQL covers everything T03 covers, replays 017 after 016 in the scratch
schema rt_ref, and so also compares
  017 objects  production_run_wastage, the column production_runs.wastage_cost, record_production_v2
  replaced     the functions, constraints and index that 017 replaces: the reference holds
               the version of 017, so an old version is a difference
It fails closed: a statement that is not recognised here stops the generation.
"""

import importlib.util
import os
import re
import sys

_spec = importlib.util.spec_from_file_location(
    "attestation_3c", os.path.join(os.path.dirname(os.path.abspath(__file__)), "attestation_3c.py"))
c = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(c)

b, REF, Refused, squash, once = c.b, c.REF, c.Refused, c.squash, c.once
b.CREATED += ("production_run_wastage",)
b.LOCK_ORDER["record_production_v2"] = b.LOCK_ORDER["record_production"]
b.LOCK_ORDER["record_production"] = ("public.record_production_v2(",)    # 017: only passes the request on

INDEX = "idx_inventory_movements_production_unique"
_reference = b.reference


def reference(sources):
    """The columns that 017 adds to a table of 016 are compared with that whole table."""
    build, added = _reference(sources)
    return build, [(t, column) for t, column in added if t in b.EXISTING]


b.reference = reference


def without_statement(source, start):
    """Leaves out the only statement that starts with this text."""
    found = [s for s in b.base.split_statements(source) if squash(s).startswith(start)]
    if len(found) != 1:
        raise Refused("expected one statement: " + start)
    return once(source, found[0] + ";", "")


def generate(sources, source_002, source_004):
    # As in T03: the reference starts without the constraints of 002.
    source_016 = once(sources[3], "DROP CONSTRAINT inventory_movements_type_check,", "")
    # 017 drops this index of 016 and creates it again. The reference only gets the new one.
    source_016 = without_statement(source_016, "CREATE UNIQUE INDEX %s ON " % INDEX)
    source_017 = without_statement(sources[4], "DROP INDEX public.%s" % INDEX)
    defined = set()
    for number, source in (("016", source_016), ("017", source_017)):
        defined |= set(re.findall(r"CREATE (?:OR REPLACE )?FUNCTION public\.(\w+)\(", source))
        for name in re.findall(r"\bON FUNCTION public\.(\w+)\(", source):
            if name not in defined:
                raise Refused("%s sets privileges of a function that is not compared: %s" % (number, name))
    sql = b.generate(sources[:3] + [source_016, source_017], source_002, source_004)
    for needed in ["CREATE TABLE %s.%s (" % (REF, t) for t in c.TABLES_016 + ("production_run_wastage",)] + [
            "ALTER TABLE %s.production_runs ADD COLUMN wastage_cost " % REF,
            "CREATE OR REPLACE FUNCTION %s.reverse_production(" % REF,
            "CREATE UNIQUE INDEX %s ON %s.inventory_movements (reference_id, product_id, movement_type)" % (INDEX, REF)]:
        if needed not in squash(sql):
            raise Refused("missing from the reference: " + needed)
    for old, new in (
            ("-- T02_attestation_3b | written by support/attestation_3b.py from migrations 002, 004 and 013 to 015.",
             "-- T04_attestation_017 | written by support/attestation_017.py from migrations 002, 004 and 013 to 017."),
            ("differs from migrations 013 to 015 in", "differs from migrations 013 to 017 in"),
            ("set_config('rtguard.attested3b_txid'", "set_config('rtguard.attested017_txid'"),
            ("PASS FILE T02_attestation_3b", "PASS FILE T04_attestation_017")):
        sql = once(sql, old, new)
    if sql.count("'rtguard.install3b_txid'") != 2:
        raise Refused("the T02 template has changed near: install3b_txid")
    return sql.replace("'rtguard.install3b_txid'", "'rtguard.install017_txid'")


def main(argv):
    if len(argv) != 8:
        print("usage: attestation_017.py 013.sql 014.sql 015.sql 016.sql 017.sql 002.sql 004.sql", file=sys.stderr)
        return 2
    try:
        texts = [open(path, encoding="utf-8").read() for path in argv[1:]]
        sql = generate(texts[:5], texts[5], texts[6])
    except (OSError, UnicodeDecodeError, Refused) as e:
        print("REFUSED: %s" % e, file=sys.stderr)
        return 1
    sys.stdout.write(sql)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
