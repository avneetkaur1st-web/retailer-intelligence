#!/bin/bash
# Offline check of migrations 016 to 019 and their tests. LOCAL ONLY: it has no command that
# connects to a database. Running the K, W, X and Y tests needs a separately approved step.
set -u
HERE="$(cd "$(dirname "$0")" && pwd -P)"
CHECKER="$HERE/../stage9/check_sql_safety.py"
MIGRATION="$HERE/../../migrations/016_stage3c_recipes_production.sql"
MIGRATION_017="$HERE/../../migrations/017_stage3c_production_wastage.sql"
MIGRATION_018="$HERE/../../migrations/018_stage3c_production_corrections.sql"
MIGRATION_019="$HERE/../../migrations/019_stage3c_profit_report_v2.sql"
PY="${PYTHON:-/usr/bin/python3}"
# Update ONLY after reviewing a change to the migration or the shared checker.
PIN_MIGRATION_016="31dafef50edc9662e7f9a00c9e17b0a1d23e224d2173c6283539e9f6681c0146"
PIN_MIGRATION_017="5e3360080913d137fe1fca93f458411fca6b50b1d762555b53f372e53213b447"
PIN_MIGRATION_018="acb9098f41eb7cc88e5410008212784f978774d641819d040230fb38e7c2dda5"
PIN_MIGRATION_019="da7210b55e05489f1d814ecdf3a9e8753ef60f3b1750a3e62c68ec6d953d2d82"
PIN_CHECKER="b651acbb0ada334b8ee50f9bb8924341ca69c52b2f398dd9f5ec44d7ee9bb58d"

die() { echo "STOP: $*" >&2; exit 2; }
sha() { shasum -a 256 "$1" | awk '{print $1}'; }

for f in "$MIGRATION" "$MIGRATION_017" "$MIGRATION_018" "$MIGRATION_019" "$CHECKER"; do
  [ -f "$f" ] && [ ! -L "$f" ] || die "$f is missing or a symlink"
done
[ "$(sha "$CHECKER")" = "$PIN_CHECKER" ] || die "the safety checker does not match its pin"
[ "$(sha "$MIGRATION")" = "$PIN_MIGRATION_016" ] || die "migration 016 does not match its pin"
[ "$(sha "$MIGRATION_017")" = "$PIN_MIGRATION_017" ] || die "migration 017 does not match its pin"
[ "$(sha "$MIGRATION_018")" = "$PIN_MIGRATION_018" ] || die "migration 018 does not match its pin"
[ "$(sha "$MIGRATION_019")" = "$PIN_MIGRATION_019" ] || die "migration 019 does not match its pin"

# Same wrapper rules as the Stage 3A runner: one BEGIN;, one COMMIT; at the end.
for MIGRATION in "$MIGRATION" "$MIGRATION_017" "$MIGRATION_018" "$MIGRATION_019"; do
  [ "$(grep -c -x 'BEGIN;' "$MIGRATION")" = 1 ] && [ "$(grep -c -x 'COMMIT;' "$MIGRATION")" = 1 ] \
    && [ "$(grep -v '^[[:space:]]*$' "$MIGRATION" | tail -n 1)" = "COMMIT;" ] || die "wrong BEGIN;/COMMIT; wrapper"
  grep -v -x 'COMMIT;' "$MIGRATION" \
    | grep -i -E -q '^[[:space:]]*(COMMIT|ROLLBACK|ABORT|START[[:space:]]+TRANSACTION|SAVEPOINT|RELEASE)([[:space:]]|;|$)' \
    && die "transaction control inside $(basename "$MIGRATION")"
  grep -q '^[[:space:]]*\\' "$MIGRATION" && die "psql command inside $(basename "$MIGRATION")"
done

for f in "$HERE"/tests/*.sql "$HERE"/tests_017/*.sql "$HERE"/tests_018/*.sql "$HERE"/tests_019/*.sql; do
  [ -f "$f" ] && [ ! -L "$f" ] || die "$f is not a regular file"
  grep -q "PASS FILE $(basename "$f" .sql)'" "$f" || die "$(basename "$f") does not report its own name"
done
"$PY" -I -B "$CHECKER" "$HERE"/tests/*.sql "$HERE"/tests_017/*.sql "$HERE"/tests_018/*.sql "$HERE"/tests_019/*.sql || die "a test file was rejected"
echo "Offline check passed. No database was contacted and no SQL was run."
