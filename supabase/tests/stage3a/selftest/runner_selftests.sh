#!/bin/bash
# =============================================================================
# Stage 3A runner self-tests  -  LOCAL ONLY, NEVER CONNECTS.
#
# Every case runs a sandbox copy of the harness in a temporary directory. psql is
# replaced by a stand-in that contacts nothing: it writes down the files of each
# session and prints what a real session would print in the chosen FAKE mode.
# =============================================================================
set -u
umask 077

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
SUPABASE="$(cd "$ROOT/../.." && pwd -P)"
PY="${PYTHON:-/usr/bin/python3}"
HOST="db.wpqhaudrhvbulfejmvkk.supabase.co"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/ri-stage3a-selftest.XXXXXX")" || exit 2
trap 'chmod -R u+w "$WORK"; rm -rf "$WORK"' EXIT
mkdir -p "$WORK/tmp"
printf '%s:5432:postgres:postgres:not-a-real-password\n' "$HOST" > "$WORK/pgpass"
printf 'not a real certificate\n' > "$WORK/ca.crt"

cat > "$WORK/psql" <<STUB
#!/bin/bash
[ "\${1:-}" = "--version" ] && { echo "psql (PostgreSQL) 17.4"; exit 0; }
names=""; t=""; single=0; stop=0; sysid=0; files=()
while [ "\$#" -gt 0 ]; do
  [ "\$1" = "--single-transaction" ] && single=1
  [ "\$1" = "ON_ERROR_STOP=1" ] && stop=1
  [ "\$1" = "rt_expected_sysid=7719508020808222182" ] && sysid=1
  if [ "\$1" = "-f" ]; then
    shift; n="\$(basename "\$1" .sql)"; names="\$names \$n"; files+=("\$1")
    case "\$1" in */tests/*) t="\$n";; esac
  fi
  shift
done
names="\${names# }"; echo "\$names" >> "$WORK/sessions"
[ "\$single" = 1 ] && echo "\$names" >> "$WORK/commits"
mode="\$(cat "$WORK/mode")"; state="\${mode%%:*}"; bad="\${mode#*:}"
case "\$names" in
  state)
    # "leak": something stays installed after the first test
    case "\$bad" in
      install|installuncertain) grep -q install_gate "$WORK/sessions" && state=only3a;;
      installstale) grep -q install_gate "$WORK/sessions" && state=installed;;
      3b-wrong-server) echo 'ERROR:  RTGRD: RTGRD state: connected server is NOT the pinned test project'; exit 3;;
      3b-ok|3b-stale|3b-no-attestation|3b-no-final-check|3b-uncertain) grep -q install_gate_3b "$WORK/sessions" && state=installed;;
      3b-left-partial) grep -q install_gate_3b "$WORK/sessions" && state=partial;;
      r-left-installed) grep -q install_gate_3b "$WORK/sessions" && state=installed;;
      r-left-partial) grep -q install_gate_3b "$WORK/sessions" && state=partial;;
      r-left-schema) grep -q install_gate_3b "$WORK/sessions" && { echo 'ERROR:  RTGRD: RTGRD state: the reference schema of the attestation was left behind'; exit 3; };;
      r-lost-and-unreachable) grep -q install_gate_3b "$WORK/sessions" && { echo 'error: connection refused'; exit 2; };;
      3b-lost) grep -q install_gate_3b "$WORK/sessions" && { echo 'error: connection refused'; exit 2; };;
    esac
    [ "\$bad" = "leak" ] && [ "\$(grep -c -x state "$WORK/sessions")" -gt 1 ] && state=installed
    echo "NOTICE:  00000: S3A_STATE=\$state"; exit 0;;
  catalog_fingerprint)
    [ "\$bad" = "r-no-fingerprint" ] && { echo 'error: connection refused'; exit 2; }
    h=0123456789abcdef0123456789abcdef
    [ "\$bad" = "r-definitions-changed" ] && grep -q install_gate_3b "$WORK/sessions" && h=ffffffffffffffffffffffffffffffff
    echo "NOTICE:  00000: S3B_CATALOG=\$h"; exit 0;;
  residue_check)
    [ "\$bad" = "r-left-rows" ] && grep -q install_gate_3b "$WORK/sessions" && { echo "ERROR:  RTGRD: RTGRD residue found"; exit 3; }
    [ "\$bad" = "residue" ] && { echo "ERROR:  RTGRD: RTGRD residue found"; exit 3; }
    echo "NOTICE:  00000: RT_CLEAN no synthetic rows remain"; exit 0;;
esac
# Simulate a NOWAIT failure before fixtures or migration DDL can execute.
case "\$bad:\$names" in
  locktest:preamble\ rollback_ddl_gate\ *|lock3b:preamble\ rollback_ddl_gate_3b\ *|locktamper:*rollback_ddl_gate*attestation_tamper*|lockrefusal:*rollback_ddl_gate*"migration_013_body migration_013_body"*)
    echo 'RT_IDENTITY_OK'; echo 'RT_PREAMBLE_OK'
    echo 'ERROR:  55P03: could not obtain lock on relation'; exit 3;;
esac
case "\$names" in
  *install_gate_3b*epilogue|preamble*install_gate_3b*)
    # Every transaction statement in the files of this session, in order.
    "$PY" -I -B "$WORK/control.py" "$ROOT/support/attestation.py" "\${files[@]}" > "$WORK/control"
    if [ "\$single\$stop\$sysid" != 011 ]; then echo 'ERROR: invalid rehearsal arguments'; exit 3; fi
    say() { echo "NOTICE:  00000: \$1"; }
    err() { echo "ERROR:  \$1"; exit 3; }
    [ "\$bad" = "r-wrong-server" ] && err 'RTGRD: RTGRD identity: connected server is NOT the pinned test project'
    say RT_IDENTITY_OK; say 'RT_PREAMBLE_OK txid=1'
    [ "\$bad" = "r-wrong-server-inside" ] && err 'RTGRD: RTGRD install-3b: connected server is NOT the pinned test project'
    [ "\$bad" = "r-lock" ] && err '55P03: canceling statement due to lock timeout'
    say RT_INSTALL3B_LOCKED
    [ "\$bad" = "r-state" ] && err 'RTGRD: RTGRD install-3b: unexpected migration state'
    say RT_INSTALL3B_STATE_only3a
    [ "\$bad" = "r-migration" ] && err 'P0001: 015: receipt mutation boundary or required RPC is incorrect.'
    [ "\$bad" = "r-commit-attempt" ] && err '23503: insert or update on table "rt_trip_child" violates foreign key constraint "rt_trip_fk"'
    [ "\$bad" = "r-interrupt" ] && { kill -TERM \$PPID; sleep 1; exit 2; }
    case "\$bad" in r-lost|r-lost-and-unreachable) echo 'server closed the connection unexpectedly'; exit 2;; esac
    [ "\$bad" = "r-definitions" ] && err 'P0004: ATTEST the installed schema differs from migrations 013 to 015 in 1 place(s)'
    [ "\$bad" = "r-no-attestation" ] || say 'PASS FILE T02_attestation_3b'
    [ "\$bad" = "r-finish" ] && err 'RTGRD: RTGRD install-3b: in-transaction attestation not confirmed'
    say RT_INSTALL3B_FINISH_OK
    [ "\$bad" = "r-final-check" ] && err 'RTGRD: RTGRD install-3b: unexpected migration state'
    say RT_INSTALL3B_STATE_installed
    [ "\$bad" = "r-epilogue" ] && err 'RTGRD: RTGRD epilogue: commit tripwire was tampered with'
    [ "\$bad" = "r-no-epilogue" ] || say RT_EPILOGUE_OK
    [ "\$bad" = "r-lost-at-rollback" ] && { echo 'server closed the connection unexpectedly'; exit 2; }
    exit 0;;
  install_gate_3b*)
    if [ "\$single\$stop\$sysid" != 111 ] || [ "\$names" != 'install_gate_3b install_check_3b migration_015_body T02_attestation_3b install_finish_3b install_check_3b' ]; then
      echo 'ERROR: invalid install-3b transaction arguments'; exit 3
    fi
    say() { echo "NOTICE:  00000: \$1"; }
    [ "\$bad" = "3b-wrong-server-inside" ] && { echo 'ERROR:  RTGRD: RTGRD install-3b: connected server is NOT the pinned test project'; exit 3; }
    [ "\$bad" = "3b-lock" ] && { echo 'ERROR:  55P03: canceling statement due to lock timeout'; exit 3; }
    say RT_INSTALL3B_LOCKED
    [ "\$bad" = "3b-stale" ] && { echo 'ERROR:  RTGRD: RTGRD install-3b: unexpected migration state'; exit 3; }
    say RT_INSTALL3B_STATE_only3a
    [ "\$bad" = "3b-migration" ] && { echo 'ERROR:  P0001: 015: receipt mutation boundary or required RPC is incorrect.'; exit 3; }
    [ "\$bad" = "3b-definitions" ] && { echo 'ERROR:  P0004: ATTEST the installed schema differs from migrations 013 to 015 in 1 place(s)'; exit 3; }
    [ "\$bad" = "3b-no-attestation" ] || say 'PASS FILE T02_attestation_3b'
    say RT_INSTALL3B_FINISH_OK
    [ "\$bad" = "3b-no-final-check" ] || say RT_INSTALL3B_STATE_installed
    [ "\$bad" = "3b-lost-still" ] && { echo 'server closed the connection unexpectedly'; exit 2; }
    [ "\$bad" = "3b-interrupt" ] && { kill -TERM \$PPID; sleep 1; exit 2; }
    case "\$bad" in 3b-uncertain|3b-lost) exit 2;; esac
    exit 0;;
  install_gate*)
    if [ "\$single" != 1 ] || [ "\$stop" != 1 ] || [ "\$names" != 'install_gate migration_013_body migration_014_body T01_attestation install_finish' ]; then
      echo 'ERROR: invalid install transaction arguments'; exit 3
    fi
    [ "\$bad" = "installstale" ] && { echo 'ERROR:  RTGRD: Stage 3 objects or test residue present'; exit 3; }
    echo "NOTICE:  00000: RT_INSTALL_GATE_OK"
    [ "\$bad" = "installfails" ] && { echo "ERROR:  55P03: lock timeout"; exit 3; }
    [ "\$bad" = "installattestfails" ] && { echo 'ERROR:  P0004: ATTEST installed schema differs'; exit 3; }
    echo 'NOTICE:  00000: PASS FILE T01_attestation'
    echo 'NOTICE:  00000: RT_INSTALL_FINISH_OK'
    [ "\$bad" = "installuncertain" ] && exit 2
    exit 0;;
  *attestation_tamper*)
    if [ "\$bad" != "blind" ]; then
      echo 'RT_IDENTITY_OK'; echo 'RT_PREAMBLE_OK'
      [ "\$bad" = "tamperincomplete" ] || echo 'RT_TAMPER_OK'
      echo "NOTICE:  00000: ATTEST DIFFERENT function check_import_movement_batch() (source)"
      echo "NOTICE:  00000: ATTEST DIFFERENT trigger products.trg_track_product_cost_revision (definition)"
      [ "\$bad" = "halfblind" ] || echo "NOTICE:  00000: ATTEST UNEXPECTED column reorder_queue_items.note (privileges)"
      echo "NOTICE:  00000: ATTEST MISSING index product_cost_changes.idx_product_cost_changes_source (definition)"
      [ "\$bad" != "extradifference" ] || echo 'NOTICE:  00000: ATTEST UNEXPECTED function other() (source)'
      echo "ERROR:  P0004: ATTEST the installed schema differs from migrations 013 and 014 in 4 place(s)"; exit 3
    fi;;
esac
echo "RT_IDENTITY_OK"; echo "RT_PREAMBLE_OK"
if [ -z "\$t" ]; then
  [ "\$bad" = "norefusal" ] && exit 0
  case "\$state \$names" in
    *"migration_013_body change_cost migration_014_body"*)
      echo "ERROR:  P0001: 014: costs changed since 013 without the audit schema; reconcile before proceeding.";;
    *"migration_014_body change_cost migration_014_body"*)
      echo "ERROR:  P0001: 014: one or more Phase 3A objects already exist; refusing to re-apply.";;
    *"migration_015_body migration_015_body"*|"installed "*migration_015_body*)
      echo "ERROR:  P0001: 015: one or more Stage 3B objects already exist; refusing to re-apply.";;
    *migration_015_body*) echo "ERROR:  P0001: 015: migrations 013 and 014 must be applied first.";;
    *"migration_014_body migration_014_body"*|"installed "*migration_014_body*|"only3a "*migration_014_body*)
      echo "ERROR:  P0001: 014: one or more Phase 3A objects already exist; refusing to re-apply.";;
    *migration_013_body*) echo "ERROR:  P0001: 013: one or more Phase 3A columns already exist; refusing to re-apply.";;
    *) echo "ERROR:  P0001: 014: migration 013 must be applied first.";;
  esac
  exit 3
fi
[ "\$bad" = "\$t" ] && { echo "ERROR:  P0004: assertion failed"; exit 3; }
echo "PASS FILE \$t"; echo "RT_EPILOGUE_OK"
STUB
chmod 700 "$WORK/psql"

# Prints every top-level transaction statement of the files, comments left out.
cat > "$WORK/control.py" <<'PYEOF'
import importlib.util, re, sys
spec = importlib.util.spec_from_file_location("a", sys.argv[1]); a = importlib.util.module_from_spec(spec); spec.loader.exec_module(a)
for path in sys.argv[2:]:
    for statement in a.split_statements(open(path, encoding="utf-8").read()):
        if re.match(r"(BEGIN|START|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE\s+TRANSACTION|SET\s+CONSTRAINTS|\\)", statement, re.I):
            print(a.squash(statement))
PYEOF

PASSED=0; FAILED=0
H="$WORK/proj/supabase/tests/stage3a"
M="$WORK/proj/supabase/migrations"

sandbox() {
  chmod -R u+w "$WORK/proj" 2>/dev/null; rm -rf "$WORK/proj" "$WORK/sessions" "$WORK/commits" "$WORK/control"
  mkdir -p "$WORK/proj/supabase/tests/stage10/lib" "$M"
  cp -R "$SUPABASE/tests/stage9" "$SUPABASE/tests/stage3a" "$WORK/proj/supabase/tests/"
  cp "$SUPABASE/tests/stage10/lib/redact.py" "$WORK/proj/supabase/tests/stage10/lib/"
  cp "$SUPABASE"/migrations/002_*.sql "$SUPABASE"/migrations/004_*.sql "$SUPABASE"/migrations/013_*.sql "$SUPABASE"/migrations/014_*.sql "$SUPABASE"/migrations/015_*.sql "$M/"
}

# expect NAME EXIT_CODE PATTERN MODE [VAR=VALUE ...] -- ARGS...
expect() {
  local name="$1" want="$2" pattern="$3" out rc; printf '%s' "$4" > "$WORK/mode"; shift 4
  local -a extra=()
  while [ "$1" != "--" ]; do extra+=("$1"); shift; done; shift
  out="$(cd "$WORK" && env -i PATH=/usr/bin:/bin HOME="$WORK" TMPDIR="$WORK/tmp" PSQL="$WORK/psql" PYTHON="$PY" \
    PGHOST="$HOST" PGPORT=5432 PGUSER=postgres PGDATABASE=postgres PGPASSFILE="$WORK/pgpass" \
    PGSSLMODE=verify-full PGSSLROOTCERT="$WORK/ca.crt" ${extra[@]+"${extra[@]}"} \
    /bin/bash "$H/run_tests.sh" "$@" 2>&1)"
  rc=$?
  if [ "$rc" -eq "$want" ] && printf '%s' "$out" | grep -q -- "$pattern" \
     && ! printf '%s' "$out" | grep -q 'not-a-real-password'; then
    PASSED=$((PASSED + 1)); echo "PASS  $name"
  else
    FAILED=$((FAILED + 1)); echo "FAIL  $name (exit $rc, wanted $want)"; printf '%s\n' "$out" | tail -n 6 | sed 's/^/      | /'
  fi
}
# sessions NAME EXPECTED  -> the exact psql sessions of the last run
sessions() {
  if [ "$(cat "$WORK/sessions" 2>/dev/null)" = "$2" ]; then PASSED=$((PASSED + 1)); echo "PASS  $1"
  else FAILED=$((FAILED + 1)); echo "FAIL  $1"; diff <(echo "$2") "$WORK/sessions" | head -n 12 | sed 's/^/      | /'; fi
}
# ok NAME  -> records the exit code of the command just before it
ok() {
  if [ "$?" -eq 0 ]; then PASSED=$((PASSED + 1)); echo "PASS  $1"; else FAILED=$((FAILED + 1)); echo "FAIL  $1"; fi
}
CLEAN=$'\nresidue_check\nstate'
COST_REFUSALS=$'\n'"preamble fixtures migration_013_body change_cost migration_014_body epilogue$CLEAN"
COST_REFUSALS="$COST_REFUSALS"$'\n'"preamble fixtures migration_013_body migration_014_body change_cost migration_014_body epilogue$CLEAN"

# The Stage 3C cases have sandboxes of their own, so they can run at the same time.
/bin/bash "$ROOT/selftest/install_3c_selftests.sh" > "$WORK/stage3c.log" 2>&1 & STAGE3C=$!
sandbox
expect A01_check 0 'Local check passed' absent -- check
expect A02_guard_check 0 'No connection was made' absent -- guard-check
expect A03_usage 2 'missing or unknown command' absent -- connect
expect A04_live_host 2 'LIVE project' absent PGHOST=db.fsodvvnifhnnsdkblvhf.supabase.co -- run
expect A05_other_host 2 'PGHOST must be exactly' absent PGHOST=localhost -- run
expect A06_pgoptions 2 'PGOPTIONS is not allowed' absent PGOPTIONS=-csearch_path=x -- run
expect A07_no_verify_full 2 'verify-full' absent PGSSLMODE=require -- run
expect A08_bad_pattern 2 'may contain only' absent -- run '../x'
sessions A09_nothing_connected_so_far ''

for f in "$M/002_stage7b_business_inventory.sql" "$M/004_stage9_sales_pos.sql" "$H/support/attestation.py" "$H/support/attestation_tamper.sql" "$H/support/install_gate.sql" "$H/support/rollback_ddl_gate.sql" "$H/support/rollback_ddl_gate_3b.sql" "$H/support/install_finish.sql" "$H/support/attestation_3b.py" "$H/support/install_gate_3b.sql" "$H/support/install_check_3b.sql" "$H/support/install_finish_3b.sql" "$H/support/catalog_fingerprint.sql" "$M/013_stage3a_inventory_hardening.sql" "$M/014_stage3a_import_batches_cost_rpcs.sql" \
         "$M/015_stage3b_stock_receipts.sql" "$H/pinned_tests/G05_receipt_links.sql" \
         "$H/pinned_tests/C02_cost_history_bypass.sql" "$H/tests/C04_cost_history_mismatch.sql" \
         "$H/pinned_tests/C05_future_revision.sql" "$H/support/state.sql"; do
  sandbox; printf -- '-- changed\n' >> "$f"
  expect "B01_changed_$(basename "${f%.*}")" 2 'does not match its pinned SHA-256' absent -- run
done
sandbox; printf 'SELECT 1;\n' > "$H/pinned_tests/Z01_extra.sql"
expect B02_unpinned_test 2 'has no pin' absent -- run
expect B05_unpinned_exact_test 2 'has no pin' absent -- run-3a Z01_extra
sandbox; expect B06_nonexistent_3a_exact 2 'no Stage 3A-only tests match' absent -- run-3a Z99_missing_test
expect B07_nonexistent_combined_exact 2 'no Stage 3A/3B tests match' absent -- run Z99_missing_test
sessions B08_no_connections_for_nonexistent_tests ''
sandbox; ln -s S05_reorder_received.sql "$H/tests/Z01_symlink.sql"
expect B09_exact_symlink_rejected 2 'Z01_symlink.sql is a symlink; refusing' absent -- run-3a Z01_symlink
sandbox; ln -s nonexistent.sql "$H/tests/Z01_dangling.sql"
expect B10_dangling_symlink_rejected 2 'Z01_dangling.sql is a symlink; refusing' absent -- run-3a Z01_dangling
sandbox; ln -s B20_scalar_validation.sql "$H/../stage9/tests/Z01_symlink.sql"
expect B11_stage9_symlink_rejected 2 'Z01_symlink.sql is a symlink; refusing' absent -- run-3a Z01_symlink
sandbox; mkdir "$H/tests/Z01_directory.sql"
expect B12_nonregular_exact_rejected 2 'Z01_directory.sql is missing or not a regular file' absent -- run-3a Z01_directory
sandbox; printf -- '-- changed\n' >> "$H/pinned_tests/C02_cost_history_bypass.sql"
expect B13_tampered_pin_exact_rejected 2 'does not match its pinned SHA-256' absent -- run-3a C02_cost_history_bypass
sessions B14_no_connections_for_tampered_pin ''
sandbox; printf 'COMMIT;\n' > "$H/tests/Z01_commit.sql"
expect B03_commit_in_test 2 'static safety check rejected' absent -- run
sessions B04_nothing_connected ''

T="preamble fixtures migration_013_body migration_014_body migration_015_body"
sandbox
expect C01_absent 0 '30 passed, 0 skipped, of 30' absent -- run
want="state"
for t in T00_installed_objects A01_access_and_rls C01_cost_history C02_cost_history_bypass C03_update_unit_cost C04_cost_history_mismatch C05_future_revision \
         D01_account_deletion G01_reorder_receipts G02_stock_receipt G03_receipt_access G04_receipt_failures G05_receipt_links \
         L01_reorder_lifecycle L02_reorder_access L03_reorder_rollback M01_movement_backfill P01_import_provenance S01_movement_guard S02_adjust_stock_v2 S03_import_v2 S04_append_only S05_reorder_received; do
  case "$t" in M*) want="$want"$'\n'"preamble fixtures before_013 migration_013_body migration_014_body migration_015_body $t epilogue$CLEAN";;
    *) want="$want"$'\n'"$T $t epilogue$CLEAN";; esac
done
want="$want"$'\n'"preamble migration_013_body migration_013_body epilogue$CLEAN"
want="$want"$'\n'"preamble migration_013_body migration_014_body migration_014_body epilogue$CLEAN"
want="$want"$'\n'"preamble migration_014_body epilogue$CLEAN"$COST_REFUSALS
want="$want"$'\n'"preamble migration_013_body migration_014_body migration_015_body migration_015_body epilogue$CLEAN"
want="$want"$'\n'"preamble migration_013_body migration_015_body epilogue$CLEAN$CLEAN"
sessions C02_absent_sessions "$want"

snap="$(ls -d "$WORK"/tmp/ri-stage3a-run-*/snapshot | head -n 1)"
if ! grep -q -x -e 'BEGIN;' -e 'COMMIT;' "$snap/migration_013_body.sql" "$snap/migration_014_body.sql" "$snap/migration_015_body.sql" \
   && [ "$(grep -v '^[[:space:]]*$' "$snap/epilogue.sql" | tail -n 1)" = "ROLLBACK;" ]; then
  PASSED=$((PASSED + 1)); echo "PASS  C03_bodies_without_commit_and_final_rollback"
else
  FAILED=$((FAILED + 1)); echo "FAIL  C03_bodies_without_commit_and_final_rollback"
fi

sandbox; expect D01_installed 0 '26 passed, 1 skipped, of 27' installed -- run
sandbox; expect D02_installed_loads_nothing 0 '2 passed' installed -- run 'S01*'
sessions D03_installed_sessions "state"$'\n'"preamble fixtures T00_installed_objects epilogue$CLEAN"$'\n'"preamble fixtures S01_movement_guard epilogue$CLEAN$CLEAN"
sandbox; expect D09_only_013_and_014 0 '26 passed, 1 skipped, of 27' only3a -- run
sandbox; expect D10_only_013_and_014_loads_015 0 '2 passed' only3a -- run 'S01*'
sessions D11_only_013_and_014_sessions "state"$'\n'"preamble rollback_ddl_gate_3b fixtures migration_015_body T00_installed_objects epilogue$CLEAN"$'\n'"preamble rollback_ddl_gate_3b fixtures migration_015_body S01_movement_guard epilogue$CLEAN$CLEAN"
sandbox; expect D12_3b_lock_failure 1 '55P03' only3a:lock3b -- run G02_stock_receipt
sessions D13_3b_lock_failure_stops "state"$'\n'"preamble rollback_ddl_gate_3b fixtures migration_015_body T00_installed_objects epilogue${CLEAN}${CLEAN}"
sandbox; expect D04_partial 2 'only partly installed' partial -- run
sandbox; expect D05_failed_test_stops 1 'FAIL   A01_access_and_rls' absent:A01_access_and_rls -- run
sandbox; expect D06_residue_stops 4 'A guard fired' absent:residue -- run
sandbox; expect D07_left_installed_stops 4 'A guard fired' absent:leak -- run
sandbox; expect D08_missing_refusal 1 'FAIL   R01_013_twice' absent:norefusal -- run

# All Stage 9 tests except its wrapper probe run in the 013–014-only profile.
STAGE9_TESTS="$(cd "$SUPABASE/tests/stage9/tests" && ls *.sql | sed 's/[.]sql$//' | LC_ALL=C sort | grep -v '^T00_' | tr '\n' ' ')"

# 013–014-only profile must work with the 015 migration file entirely absent.
sandbox; rm "$M/015_stage3b_stock_receipts.sql"
expect E01_3a_check_without_015 0 '55 test files are accepted' absent -- check-3a
expect E02_3a_no_receipt_tests 2 'no Stage 3A-only tests match' absent -- run-3a 'G*'
sessions E03_no_connections ''
expect E04_3a_absent 0 '62 passed, 0 skipped, of 62' absent -- run-3a '*'
want="state"
for t in T00_installed_objects T01_attestation A01_access_and_rls C01_cost_history C02_cost_history_bypass C03_update_unit_cost C04_cost_history_mismatch C05_future_revision \
         D01_account_deletion L01_reorder_lifecycle L02_reorder_access L03_reorder_rollback M01_movement_backfill P01_import_provenance \
         S01_movement_guard S02_adjust_stock_v2 S03_import_v2 S04_append_only S05_reorder_received $STAGE9_TESTS; do
  case "$t" in M01*) want="$want"$'\n'"preamble fixtures before_013 migration_013_body migration_014_body $t epilogue$CLEAN";;
    *) want="$want"$'\n'"preamble fixtures migration_013_body migration_014_body $t epilogue$CLEAN";; esac
done
want="$want"$'\n'"preamble migration_013_body migration_014_body attestation_tamper T01_attestation epilogue$CLEAN"
want="$want"$'\n'"preamble migration_013_body migration_013_body epilogue$CLEAN"
want="$want"$'\n'"preamble migration_013_body migration_014_body migration_014_body epilogue$CLEAN"
want="$want"$'\n'"preamble migration_014_body epilogue$CLEAN"$COST_REFUSALS"$CLEAN"
# Every absent Stage 3A rollback session must acquire the gate after the preamble.
want="${want//preamble /preamble rollback_ddl_gate }"
sessions E05_3a_absent_sessions "$want"

# Exact Stage 9 names and their wildcard equivalents must select the same test once.
B20_SESSIONS="state"$'\n'"preamble rollback_ddl_gate fixtures migration_013_body migration_014_body T00_installed_objects epilogue$CLEAN"$'\n'"preamble rollback_ddl_gate fixtures migration_013_body migration_014_body T01_attestation epilogue$CLEAN"$'\n'"preamble rollback_ddl_gate fixtures migration_013_body migration_014_body B20_scalar_validation epilogue$CLEAN$CLEAN"
sandbox; expect E21_b20_exact 0 '3 passed, 0 skipped, of 3' absent -- run-3a B20_scalar_validation
sessions E22_b20_exact_sessions "$B20_SESSIONS"
sandbox; expect E23_b20_wildcard 0 '3 passed, 0 skipped, of 3' absent -- run-3a 'B20_scalar_validation*'
sessions E24_b20_wildcard_sessions "$B20_SESSIONS"
sandbox; expect E25_stage3a_exact 0 '3 passed, 0 skipped, of 3' only3a -- run-3a S05_reorder_received
sessions E26_stage3a_exact_sessions "state"$'\n'"preamble fixtures T00_installed_objects epilogue$CLEAN"$'\n'"preamble fixtures T01_attestation epilogue$CLEAN"$'\n'"preamble fixtures S05_reorder_received epilogue$CLEAN$CLEAN"
sandbox; expect E06_3a_only_installed 0 '59 passed, 1 skipped, of 60' only3a -- run-3a
sandbox; expect E07_3a_loads_no_015 0 '3 passed' only3a -- run-3a 'S05*'
sessions E08_3a_only_sessions "state"$'\n'"preamble fixtures T00_installed_objects epilogue$CLEAN"$'\n'"preamble fixtures T01_attestation epilogue$CLEAN"$'\n'"preamble fixtures S05_reorder_received epilogue$CLEAN$CLEAN"
sandbox; expect E09_3a_refuses_stage3b 2 'refuses an installed migration 015' installed -- run-3a
sessions E10_3a_refusal_readonly 'state'

sandbox; expect E11_wrong_definitions_stop_the_run 1 'FAIL   T01_attestation' only3a:T01_attestation -- run-3a
sessions E12_nothing_after_failed_attestation "state"$'\n'"preamble fixtures T00_installed_objects epilogue$CLEAN"$'\n'"preamble fixtures T01_attestation epilogue$CLEAN$CLEAN"

sandbox; expect E13_attestation_that_finds_nothing_fails 1 'FAIL   R08_attestation_finds_changes' only3a:blind -- run-3a
sandbox; expect E14_attestation_that_misses_one_fails 1 'FAIL   R08_attestation_finds_changes' only3a:halfblind -- run-3a
sandbox; expect E15_attestation_that_reports_extra_difference_fails 1 'FAIL   R08_attestation_finds_changes' only3a:extradifference -- run-3a
sandbox; expect E16_incomplete_tamper_fails 1 'FAIL   R08_attestation_finds_changes' only3a:tamperincomplete -- run-3a

# A lock refusal must stop validation, including expected-error test paths.
sandbox; expect E17_nowait_stops_test 1 'ERROR  T00_installed_objects.*sqlstate=55P03' absent:locktest -- run-3a 'S05*'
sessions E18_nowait_test_sessions "state"$'\n'"preamble rollback_ddl_gate fixtures migration_013_body migration_014_body T00_installed_objects epilogue$CLEAN$CLEAN"
sandbox; expect E19_nowait_stops_tamper 1 'FAIL   R08_attestation_finds_changes' absent:locktamper -- run-3a
sandbox; expect E20_nowait_stops_refusal 1 'FAIL   R01_013_twice' absent:lockrefusal -- run-3a

# status-3a only reads; install-3a needs the flag, the state absent and one transaction.
sandbox; expect G01_status 0 'Test project confirmed .*Migration state: absent' absent -- status-3a
sessions G02_status_reads_once 'state'
sandbox; expect G03_status_live_host 2 'LIVE project' absent PGHOST=db.fsodvvnifhnnsdkblvhf.supabase.co -- status-3a
expect G04_install_without_flag 2 'needs --i-accept-permanent-install' absent -- install-3a
expect G05_install_live_host 2 'LIVE project' absent PGHOST=db.fsodvvnifhnnsdkblvhf.supabase.co -- install-3a --i-accept-permanent-install
sessions G06_nothing_connected ''
sandbox; expect G07_install_twice 2 'needs the state absent' only3a -- install-3a --i-accept-permanent-install
sessions G08_only_the_state_was_read 'state'
sandbox; rm "$M/015_stage3b_stock_receipts.sql"
expect G09_install 0 'Installed 013 and 014 permanently' absent:install -- install-3a --i-accept-permanent-install
sessions G10_install_sessions $'state\ninstall_gate migration_013_body migration_014_body T01_attestation install_finish\nstate'
sandbox; expect G11_failed_install 1 'NOT installed as expected .*state now: absent' absent:installfails -- install-3a --i-accept-permanent-install
sandbox; expect G12_install_stale_state_inside_transaction 1 'NOT installed as expected .*state now: installed' absent:installstale -- install-3a --i-accept-permanent-install
sandbox; expect G13_install_attestation_failure 1 'NOT installed as expected .*state now: absent' absent:installattestfails -- install-3a --i-accept-permanent-install
sandbox; expect G14_uncertain_commit_response 1 'state now: only3a.*Do not retry' absent:installuncertain -- install-3a --i-accept-permanent-install
sandbox; expect G15_install_refuses_stage3b 2 'needs the state absent' installed -- install-3a --i-accept-permanent-install
sessions G16_stage3b_only_read_state 'state'

# install-3b needs the flag, the pinned files, the state only3a and one transaction.
YES=--i-accept-permanent-install
S3B='install_gate_3b install_check_3b migration_015_body T02_attestation_3b install_finish_3b install_check_3b'
sandbox; expect H01_3b_without_flag 2 'needs --i-accept-permanent-install' only3a:3b-ok -- install-3b
expect H02_3b_extra_argument 2 'needs --i-accept-permanent-install' only3a:3b-ok -- install-3b $YES again
expect H03_3b_live_host 2 'LIVE project' only3a:3b-ok PGHOST=db.fsodvvnifhnnsdkblvhf.supabase.co -- install-3b $YES
expect H04_3b_other_project_host 2 'PGHOST must be exactly' only3a:3b-ok PGHOST=db.abcdefghijklmnopqrst.supabase.co -- install-3b $YES
expect H05_3b_other_project_user 2 'pooler connection requires PGUSER' only3a:3b-ok PGHOST=aws-0-eu-west-1.pooler.supabase.com PGUSER=postgres.abcdefghijklmnopqrst -- install-3b $YES
echo 7719508020808222183 > "$H/../stage9/expected_server_identity.txt"
expect H06_3b_other_pinned_identity 2 'does not match the Stage 3A pinned value' only3a:3b-ok -- install-3b $YES
sandbox; printf -- '-- changed\n' >> "$M/015_stage3b_stock_receipts.sql"
expect H07_3b_changed_migration 2 '015_stage3b_stock_receipts.sql does not match its pinned SHA-256\|migration 015 must end' only3a:3b-ok -- install-3b $YES
sandbox; sed -i.bak 's/lock_timeout = .5s./lock_timeout = '"'50s'"'/' "$M/015_stage3b_stock_receipts.sql"
expect H08_3b_changed_migration_text 2 '015_stage3b_stock_receipts.sql does not match its pinned SHA-256' only3a:3b-ok -- install-3b $YES
sandbox; printf -- '-- changed\n' >> "$H/support/install_check_3b.sql"
expect H09_3b_changed_check 2 'install_check_3b.sql does not match its pinned SHA-256' only3a:3b-ok -- install-3b $YES
sessions H10_3b_nothing_connected ''
sandbox; sed -i.bak 's/^PIN_MIGRATION_015_BODY="./PIN_MIGRATION_015_BODY="x/' "$H/run_tests.sh"
expect H11_3b_other_executed_text 2 'migration_015_body.sql does not match its pinned SHA-256' only3a:3b-ok -- install-3b $YES
sessions H12_3b_other_text_never_executed 'state'
for st in absent installed partial; do
  sandbox; expect "H13_3b_refuses_state_$st" 2 'needs the state only3a .*nothing was changed' $st:3b-ok -- install-3b $YES
  sessions "H14_3b_only_read_state_$st" 'state'
done
sandbox; expect H15_3b_wrong_server 2 'cannot confirm the test project' only3a:3b-wrong-server -- install-3b $YES
sessions H16_3b_wrong_server_only_read 'state'
# Failures inside the transaction: one attempt, then only the state is read again.
for c in wrong-server-inside lock migration definitions; do
  sandbox; expect "H17_3b_$c" 1 '015 was NOT installed .*still only3a' only3a:3b-$c -- install-3b $YES
  sessions "H18_3b_${c}_sessions" "state"$'\n'"$S3B"$'\n'"state"
done
sandbox; expect H19_3b_state_changed_before_the_locks 1 'NOT confirmed .*state now: installed.*Do not retry' only3a:3b-stale -- install-3b $YES
sandbox; expect H20_3b_attestation_marker_missing 1 'NOT confirmed (psql 0' only3a:3b-no-attestation -- install-3b $YES
sandbox; expect H21_3b_final_check_marker_missing 1 'NOT confirmed (psql 0' only3a:3b-no-final-check -- install-3b $YES
sandbox; expect H22_3b_state_partial_afterwards 1 'NOT confirmed .*state now: partial' only3a:3b-left-partial -- install-3b $YES
sandbox; expect H23_3b_still_only3a_after_success 1 'NOT confirmed (psql 0, state now: only3a' only3a -- install-3b $YES
sandbox; expect H24_3b_uncertain_commit 1 'NOT confirmed (psql 2, state now: installed.*Do not retry' only3a:3b-uncertain -- install-3b $YES
sandbox; expect H25_3b_connection_lost 1 'state now: unknown.*Do not retry' only3a:3b-lost -- install-3b $YES
sandbox; expect H27_3b_lost_and_not_visible_yet 1 'NOT CONFIRMED — DO NOT RETRY.*state now: only3a' only3a:3b-lost-still -- install-3b $YES
sandbox; expect H28_3b_interrupted 1 'NOT CONFIRMED — DO NOT RETRY.*the command was interrupted' only3a:3b-interrupt -- install-3b $YES
sandbox; expect H26_3b_installed 0 'Installed 015 permanently' only3a:3b-ok -- install-3b $YES
sessions H27_3b_install_sessions "state"$'\n'"$S3B"$'\n'"state"

# rehearse-3b: the steps of install-3b, never committed, whatever happens.
READS_AFTER=$'residue_check\nstate\ncatalog_fingerprint'
R_START=$'state\ncatalog_fingerprint'
R_ALL="$R_START"$'\n'"preamble $S3B epilogue"$'\n'"$READS_AFTER"
# rolled_back NAME SESSIONS  -> exactly these sessions; no psql commit mode; the executed
# files open one transaction, and the only statement that ends it is the last ROLLBACK
rolled_back() {
  sessions "$1_sessions" "$2"
  [ ! -e "$WORK/commits" ] && [ "$(cat "$WORK/control" 2>/dev/null)" = $'BEGIN READ WRITE\nROLLBACK' ]
  ok "$1_only_rollback"
}
# never_ran NAME SESSIONS  -> no transaction was opened at all
never_ran() { sessions "$1_sessions" "$2"; [ ! -e "$WORK/commits" ] && [ ! -e "$WORK/control" ]; ok "$1_no_transaction"; }
sandbox; expect P01_rehearsal_passes 0 'REHEARSAL PASSED and rolled back. NOTHING WAS INSTALLED' only3a:r-ok -- rehearse-3b
rolled_back P01 "$R_ALL"
grep -q 'REHEARSAL PASSED' "$(ls -dt "$WORK"/tmp/ri-stage3a-run-* | head -n 1)/summary.txt"; ok P02_result_is_kept
sandbox; out="$(cd "$WORK" && expect P03 0 'Installed 015' only3a:r-ok -- rehearse-3b)"
printf '%s' "$out" | grep -q '^FAIL  P03'; ok P03_never_says_installed
sandbox; expect P04_no_install_flag 2 'takes no options' only3a:r-ok -- rehearse-3b $YES
expect P05_live_host 2 'LIVE project' only3a:r-ok PGHOST=db.fsodvvnifhnnsdkblvhf.supabase.co -- rehearse-3b
printf -- '-- changed\n' >> "$H/support/catalog_fingerprint.sql"
expect P06_changed_file 2 'catalog_fingerprint.sql does not match its pinned SHA-256' only3a:r-ok -- rehearse-3b
never_ran P06 ''
sandbox; sed -i.bak 's/lock_timeout = .5s./lock_timeout = '"'50s'"'/' "$M/015_stage3b_stock_receipts.sql"
expect P07_changed_migration 2 '015_stage3b_stock_receipts.sql does not match its pinned SHA-256' only3a:r-ok -- rehearse-3b
never_ran P07 ''
for st in absent installed partial; do
  sandbox; expect "P08_refuses_state_$st" 2 'rehearse-3b needs the state only3a' $st:r-ok -- rehearse-3b
  never_ran "P08_$st" 'state'
done
sandbox; expect P09_wrong_server_at_start 2 'cannot confirm the test project' only3a:3b-wrong-server -- rehearse-3b
never_ran P09 'state'
sandbox; expect P10_no_fingerprint_before 2 'nothing was executed' only3a:r-no-fingerprint -- rehearse-3b
never_ran P10 "$R_START"
# An error reported by the server at any step: failed, rolled back, verified.
for c in wrong-server wrong-server-inside lock state migration definitions finish final-check epilogue; do
  sandbox; expect "P11_$c" 1 'REHEARSAL FAILED (sqlstate [0-9A-Z]*) and rolled back. Nothing was installed' only3a:r-$c -- rehearse-3b
  rolled_back "P11_$c" "$R_ALL"
done
sandbox; expect P12_commit_attempt 4 'something tried to COMMIT and was refused.*Do not retry' only3a:r-commit-attempt -- rehearse-3b
rolled_back P12 "$R_ALL"
# No clear answer, although the database is unchanged.
for c in lost lost-at-rollback no-attestation no-epilogue; do
  sandbox; expect "P13_$c" 4 'REHEARSAL INCOMPLETE.*not a result. Do not retry' only3a:r-$c -- rehearse-3b
  rolled_back "P13_$c" "$R_ALL"
done
# The checks afterwards do not confirm an unchanged database.
for c in left-rows lost-and-unreachable left-schema left-installed left-partial definitions-changed; do
  case "$c" in
    left-rows) want="${R_ALL%$'\n'state$'\n'catalog_fingerprint}";;
    definitions-changed) want="$R_ALL";;
    *) want="${R_ALL%$'\n'catalog_fingerprint}";;
  esac
  sandbox; expect "P14_$c" 4 'REHEARSAL NOT CONFIRMED.*Do not retry and do not install' only3a:r-$c -- rehearse-3b
  rolled_back "P14_$c" "$want"
done
sandbox; expect P15_interrupted 130 'REHEARSAL INTERRUPTED: no result' only3a:r-interrupt -- rehearse-3b
rolled_back P15 "${R_ALL%$'\n'catalog_fingerprint}"
# The proof above must notice a COMMIT: the same reader on a real migration file.
[ "$("$PY" -I -B "$WORK/control.py" "$ROOT/support/attestation.py" "$SUPABASE"/migrations/015_*.sql)" = $'BEGIN\nCOMMIT' ]
ok P16_reader_finds_a_commit
# In the runner, only the two install commands use psql's commit mode.
[ "$(grep -c 'psql_to_log .*--single-transaction' "$ROOT/run_tests.sh")" = 2 ] \
  && ! sed -n '/^  rehearse-3b|rehearse-3c|rehearse-017|rehearse-018|rehearse-019)/,/^    ;;/p;/^prepare_3b()/,/^}/p;/^prepare_3c()/,/^}/p' "$ROOT/run_tests.sh" | grep -v '^ *#' | grep -q -e '--single-transaction' -e 'COMMIT;'
ok P17_no_commit_mode_in_the_rehearsal
# Three lists: 015, the one migration of -3c, -017 and -018, and the nine of -019. All are made in prepare_*.
grep -q '^  rehearse-3b|rehearse-3c|rehearse-017|rehearse-018|rehearse-019)$' "$ROOT/run_tests.sh" \
  && [ "$(grep -c ' STEPS=(' "$ROOT/run_tests.sh")" = 3 ] \
  && [ "$(grep -c ' STEPS+\{0,1\}=(' "$ROOT/run_tests.sh")" = "$(sed -n '/^prepare_3b()/,/^}/p;/^prepare_3c()/,/^}/p' "$ROOT/run_tests.sh" | grep -c ' STEPS+\{0,1\}=(')" ] \
  && [ "$(grep -c 'psql_to_log .*"${STEPS\[@\]}"' "$ROOT/run_tests.sh")" = 2 ]
ok P18_same_steps_as_the_install

# attest3b NAME EXIT_CODE PATTERN SED_SCRIPT  -> the 3B generator on a changed copy of 015
attest3b() {
  local out rc; local -a m=("$SUPABASE/migrations")
  sed "$4" "$m/015_stage3b_stock_receipts.sql" > "$WORK/015.sql"
  out="$("$PY" -I -B "$ROOT/support/attestation_3b.py" "$m/013_stage3a_inventory_hardening.sql" \
    "$m/014_stage3a_import_batches_cost_rpcs.sql" "$WORK/015.sql" "$m/002_stage7b_business_inventory.sql" "$m/004_stage9_sales_pos.sql" 2>&1)"; rc=$?
  if [ "$rc" -eq "$2" ] && printf '%s' "$out" | grep -q -- "$3"; then PASSED=$((PASSED + 1)); echo "PASS  $1"
  else FAILED=$((FAILED + 1)); echo "FAIL  $1 (exit $rc)"; printf '%s\n' "$out" | tail -n 3 | cut -c1-200; fi
}
attest3b J01_3b_attestation_is_written 0 'CREATE FUNCTION rt_ref.save_stock_receipt(' ''
attest3b J02_3b_view_is_compared 0 'CREATE OR REPLACE VIEW rt_ref.v_products_with_aging' ''
attest3b J03_3b_changed_body_reaches_the_reference 0 'v_marker_of_this_test' 's/^  v_receipt_id := public.save_stock_receipt($/-- v_marker_of_this_test\n&/'
attest3b J04_3b_changed_unit_reaches_the_reference 0 "'kg','mass',1001" "s/'kg','mass',1000/'kg','mass',1001/"
attest3b J05_3b_missing_lock_is_refused 1 'lock step missing' 's/^  FOR SHARE OF b;/  ;/'
attest3b J06_3b_unknown_statement_is_refused 1 'statement not recognised' 's/^COMMIT;$/DROP TABLE public.x; COMMIT;/'
attest3b J07_3b_missing_sale_trigger_is_refused 1 'REFUSED' 's/trg_sale_product_classification/trg_other/'
attest3b J08_3b_unknown_function_privilege_is_refused 1 'not compared' 's/^COMMIT;$/GRANT EXECUTE ON FUNCTION public.is_retailer() TO authenticated; COMMIT;/'
cp "$ROOT/support/attestation_3b.py" "$WORK/"
sed 's/PASS FILE T01_attestation/PASS FILE T01_other/' "$ROOT/support/attestation.py" > "$WORK/attestation.py"
out="$("$PY" -I -B "$WORK/attestation_3b.py" "$SUPABASE"/migrations/013_*.sql "$SUPABASE"/migrations/014_*.sql \
  "$SUPABASE"/migrations/015_*.sql "$SUPABASE"/migrations/002_*.sql "$SUPABASE"/migrations/004_*.sql 2>&1)"
[ "$?" -eq 1 ] && printf '%s' "$out" | grep -q 'T01 template has changed'
ok J09_3b_changed_T01_template_is_refused
# protected NAME PATTERN SED_FOR_002 SED_FOR_004  -> changed older protections stop the generator
protected() {
  sed "$3" "$SUPABASE"/migrations/002_*.sql > "$WORK/002.sql"; sed "$4" "$SUPABASE"/migrations/004_*.sql > "$WORK/004.sql"
  out="$("$PY" -I -B "$ROOT/support/attestation_3b.py" "$SUPABASE"/migrations/013_*.sql "$SUPABASE"/migrations/014_*.sql \
    "$SUPABASE"/migrations/015_*.sql "$WORK/002.sql" "$WORK/004.sql" 2>&1)"
  [ "$?" -eq 1 ] && printf '%s' "$out" | grep -q -- "$2"
  ok "$1"
}
protected J10_3b_missing_row_level_security_is_refused 'protect businesses and sale_items differently' \
  '/ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;/d' ''
protected J11_3b_missing_sale_items_grant_is_refused 'protect businesses and sale_items differently' \
  '' '/GRANT SELECT ON TABLE public.sale_items TO/d'
protected J12_3b_unknown_protection_is_refused 'protection not recognised' \
  '' 's/^COMMIT;$/ALTER TABLE public.sale_items FORCE ROW LEVEL SECURITY; COMMIT;/'

# What the 3B comparison notices: deliberate changes on a fixture in memory (no SQL runs).
# negative NAME EXIT_CODE PATTERN FILE SED_SCRIPT  -> the suite on a changed copy of support/
negative() {
  local out rc
  rm -rf "$WORK/support"; cp -R "$ROOT/support" "$WORK/support"; chmod -R u+w "$WORK/support"
  sed "$5" "$ROOT/support/$4" > "$WORK/support/$4"
  if [ -n "$5" ] && cmp -s "$ROOT/support/$4" "$WORK/support/$4"; then rc=changed-nothing; out=''
  else out="$("$PY" -I -B "$ROOT/selftest/attestation_3b_negative.py" "$WORK/support" "$SUPABASE/migrations" 2>&1)"; rc=$?; fi
  if [ "$rc" = "$2" ] && printf '%s\n' "$out" | grep -q -- "$3"; then PASSED=$((PASSED + 1)); echo "PASS  $1"
  else FAILED=$((FAILED + 1)); echo "FAIL  $1 (exit $rc)"; printf '%s\n' "$out" | tail -n 5 | cut -c1-300; fi
}
negative N01_3b_every_change_is_noticed 0 '^== [1-9][0-9]* changes tested, 0 failures' attestation_3b.py ''
negative N02_previous_filter_fails_the_suite 1 'extra trigger on sale_items: .*not noticed' attestation_3b.py \
  's/(constraint|index) (%s)/(constraint|index|trigger|policy|table) (%s)/'
negative N03_uncompared_policies_fail_the_suite 1 'policy and row level security: .*not noticed' attestation_3b.py \
  's/names(CREATED + PROTECTED)/names(CREATED)/'
negative N04_rewritten_query_fails_the_suite 1 'parts that this suite does not know' attestation.py \
  's/ AND NOT t\.tgisinternal/ AND t.tgenabled <> '"'D'"'/'

# Source-level checks of the install-3b SQL. They do not replace a run on PostgreSQL.
G="$ROOT/support/install_gate_3b.sql"; K="$ROOT/support/install_check_3b.sql"; E="$ROOT/support/install_finish_3b.sql"
counts() { sed -n '/^  SELECT$/,/INTO v_found_015;/p' "$1"; }
[ -n "$(counts "$K")" ] && [ "$(counts "$K")" = "$(counts "$ROOT/support/state.sql")" ]
ok K01_3b_counts_equal_state_sql
locks() { sed -n 's/^\(LOCK TABLE .* MODE\).*;$/\1/p' "$1"; }
[ "$(locks "$G" | wc -l | tr -d ' ')" = 8 ] && [ "$(locks "$G")" = "$(locks "$ROOT/support/rollback_ddl_gate_3b.sql")" ]
ok K02_3b_locks_equal_tested_locks
at() { grep -n -m1 -- "$2" "$1" | cut -d: -f1; }
[ "$(at "$G" "SET LOCAL lock_timeout = '5s'")" -lt "$(at "$G" pg_control_system)" ] \
  && [ "$(at "$G" pg_control_system)" -lt "$(at "$G" '^LOCK TABLE')" ] \
  && [ "$(at "$G" '^LOCK TABLE')" -lt "$(at "$G" 'RT_INSTALL3B_LOCKED')" ]
ok K03_3b_identity_then_locks
grep -q "'7719508020808222182'" "$G" && grep -q "'7719508020808222182'" "$K" \
  && grep -q '^EXPECTED_SYSID="7719508020808222182"' "$ROOT/run_tests.sh" && grep -q '^EXPECTED_REF="wpqhaudrhvbulfejmvkk"' "$ROOT/run_tests.sh"
ok K04_3b_identity_literals
! grep -i -E -q '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START|SAVEPOINT|END)[[:space:]]*;' "$G" "$K" "$E"
ok K05_3b_no_transaction_control

# attest NAME EXIT_CODE PATTERN SED_SCRIPT  -> the generator on a changed copy of 014
attest() {
  local out rc
  sed "$4" "$SUPABASE/migrations/014_stage3a_import_batches_cost_rpcs.sql" > "$WORK/014.sql"
  out="$("$PY" -I -B "$ROOT/support/attestation.py" "$SUPABASE/migrations/013_stage3a_inventory_hardening.sql" "$WORK/014.sql" \
    "$SUPABASE/migrations/002_stage7b_business_inventory.sql" 2>&1)"; rc=$?
  if [ "$rc" -eq "$2" ] && printf '%s' "$out" | grep -q -- "$3"; then PASSED=$((PASSED + 1)); echo "PASS  $1"
  else FAILED=$((FAILED + 1)); echo "FAIL  $1 (exit $rc)"; fi
}
attest F01_attestation_is_written 0 'CREATE FUNCTION rt_ref.transition_reorder_item(' ''
attest F02_changed_body_reaches_the_reference 0 'v_marker_of_this_test' 's/p_next_status$/p_next_status -- v_marker_of_this_test/'
attest F03_missing_lock_is_refused 1 'amend_reorder_item: lock step missing' 's/^  FOR UPDATE OF r;/  ;/'
attest F04_unknown_statement_is_refused 1 'statement not recognised' 's/^COMMIT;$/DROP TABLE public.x; COMMIT;/'
attest F05_missing_function_is_refused 1 'REFUSED' 's/FUNCTION public.queue_reorder_item/FUNCTION public.other_item/'

# C05's rollback assertion must not inspect another fixture's history. This is
# a source-level regression check, not a substitute for executing C05 on PG.
c05="$ROOT/pinned_tests/C05_future_revision.sql"
if grep -Fq "WHERE c.product_id = '9a1e5000-0000-4000-8000-000000000301'), 'no phantom row retained for C05 product';" "$c05" \
   && ! grep -Fq "LIKE '9a1e5000-%'" "$c05"; then
  PASSED=$((PASSED + 1)); echo 'PASS  F06_C05_own_product_only'
else
  FAILED=$((FAILED + 1)); echo 'FAIL  F06_C05_own_product_only'
fi

for f in "$ROOT/run_tests.sh" "$ROOT/selftest/runner_selftests.sh"; do
  /bin/bash -n "$f" || FAILED=$((FAILED + 1))
done
echo "== $PASSED passed, $FAILED failed. No database was contacted."
wait "$STAGE3C" || STAGE3C=failed
cat "$WORK/stage3c.log"; [ "$STAGE3C" != failed ] || FAILED=$((FAILED + 1))
[ "$FAILED" -eq 0 ]
