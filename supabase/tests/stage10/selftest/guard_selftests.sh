#!/bin/bash
# =============================================================================
# Stage 10 harness self-tests  -  LOCAL ONLY, NEVER CONNECTS.
#
#   ./run_tests.sh selftest          (or: /bin/bash selftest/guard_selftests.sh)
#
# Every case runs a throwaway SANDBOX COPY of this harness (plus copies of the
# Stage 9 checker files and identity file it reads) inside a private temporary
# directory, so the real files are never touched. psql is replaced by a stub
# that answers only "--version"; any other call is recorded as a connection
# attempt and fails the case. Credentials are fake placeholders created in the
# temporary directory and deleted afterwards. Then lib/redact.py's unit tests
# and the shell syntax of every harness script are checked.
# =============================================================================
set -u
umask 077

SELF_DIR="$(cd "$(dirname "$0")" && pwd -P)"
ROOT="$(cd "$SELF_DIR/.." && pwd -P)"          # supabase/tests/stage10
TESTS_ROOT="$(cd "$ROOT/.." && pwd -P)"         # supabase/tests
PY="${PYTHON:-/usr/bin/python3}"
TEST_HOST="db.wpqhaudrhvbulfejmvkk.supabase.co"
LIVE_REF="fsodvvnifhnnsdkblvhf"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/ri-stage10-selftest.XXXXXX")" || { echo "cannot create temp dir" >&2; exit 2; }
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

PASSED=0
FAILED=0
FAILED_NAMES=""

mkdir -p "$WORK/bin" "$WORK/creds" "$WORK/tmp"
STUB_MARK="$WORK/stub_connect_attempts"
cat > "$WORK/bin/psql" <<STUB
#!/bin/bash
if [ "\${1:-}" = "--version" ]; then echo "psql (PostgreSQL) 17.4"; exit 0; fi
echo "connect attempt" >> "$STUB_MARK"
exit 97
STUB
chmod 700 "$WORK/bin/psql"

# Fake credentials OUTSIDE the sandbox project (placeholder password only).
printf '%s:5432:postgres:postgres:not-a-real-password\n' "$TEST_HOST" > "$WORK/creds/pgpass"
chmod 600 "$WORK/creds/pgpass"
printf 'aws-1-ap-south-1.pooler.supabase.com:5432:postgres:postgres.wpqhaudrhvbulfejmvkk:not-a-real-password\n' \
  > "$WORK/creds/pgpass_pooler"
chmod 600 "$WORK/creds/pgpass_pooler"
printf 'not a real certificate\n' > "$WORK/creds/ca.crt"

SANDBOX=""
# fresh_sandbox: a clean copy of the harness laid out like the real repository.
fresh_sandbox() {
  rm -rf "$WORK/proj"
  mkdir -p "$WORK/proj/supabase/tests/stage9" "$WORK/proj/supabase/migrations"
  cp -R "$ROOT" "$WORK/proj/supabase/tests/stage10"
  cp "$TESTS_ROOT/stage9/check_sql_safety.py" "$TESTS_ROOT/stage9/test_check_sql_safety.py" \
     "$TESTS_ROOT/stage9/expected_server_identity.txt" "$WORK/proj/supabase/tests/stage9/"
  SANDBOX="$WORK/proj/supabase/tests/stage10"
}

BASE_ENV=(
  "PATH=/usr/bin:/bin"
  "HOME=$WORK"
  "TMPDIR=$WORK/tmp"
  "PSQL=$WORK/bin/psql"
  "PYTHON=$PY"
  "PGHOST=$TEST_HOST"
  "PGPORT=5432"
  "PGUSER=postgres"
  "PGDATABASE=postgres"
  "PGPASSFILE=$WORK/creds/pgpass"
  "PGSSLMODE=verify-full"
  "PGSSLROOTCERT=$WORK/creds/ca.crt"
)

# expect NAME accept|refuse PATTERN [VAR=VALUE ... | -VAR ...] -- COMMAND ARGS...
#   VAR=VALUE overrides or adds a variable; -VAR removes it.
expect() {
  local name="$1" want="$2" pattern="$3"; shift 3
  local envv=() drops=" " a e keep out rc ok=1 why=""
  while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
    case "$1" in
      -*) drops="$drops${1#-} " ;;
      *)  envv+=("$1") ;;
    esac
    shift
  done
  shift   # the --
  local final=()
  for e in "${BASE_ENV[@]}"; do
    keep=1
    case "$drops" in *" ${e%%=*} "*) keep=0;; esac
    for a in ${envv[@]+"${envv[@]}"}; do
      [ "${a%%=*}" = "${e%%=*}" ] && keep=0
    done
    [ "$keep" = "1" ] && final+=("$e")
  done
  final+=(${envv[@]+"${envv[@]}"})
  rm -f "$STUB_MARK"
  out="$(cd "$WORK" && env -i "${final[@]}" /bin/bash "$SANDBOX/run_tests.sh" "$@" 2>&1)"
  rc=$?
  if [ -e "$STUB_MARK" ]; then ok=0; why="psql was called to CONNECT"; fi
  if [ "$want" = "accept" ]; then
    [ "$rc" -eq 0 ] || { ok=0; why="${why:+$why; }expected exit 0, got $rc"; }
  else
    [ "$rc" -eq 2 ] || { ok=0; why="${why:+$why; }expected refusal (exit 2), got $rc"; }
    printf '%s' "$out" | grep -q 'STOP:' || { ok=0; why="${why:+$why; }no STOP message"; }
  fi
  if [ -n "$pattern" ] && ! printf '%s' "$out" | grep -q -- "$pattern"; then
    ok=0; why="${why:+$why; }output lacks: $pattern"
  fi
  if printf '%s' "$out" | grep -q 'not-a-real-password'; then
    ok=0; why="${why:+$why; }credential text appeared in output"
  fi
  if [ "$ok" = "1" ]; then
    PASSED=$((PASSED + 1)); printf 'PASS  %s\n' "$name"
  else
    FAILED=$((FAILED + 1)); FAILED_NAMES="$FAILED_NAMES $name"
    printf 'FAIL  %s  (%s)\n' "$name" "$why"
    printf '%s\n' "$out" | sed 's/^/      | /' | head -n 8
  fi
}

# write_005 CONTENT  -> fake migration 005 in the sandbox (never the real repo)
write_005() {
  printf '%s\n' "$1" > "$WORK/proj/supabase/migrations/005_stage10_employees_payroll.sql"
}

echo "== Stage 10 harness self-tests (local only; psql is a stub; sandbox: $WORK)"

# ---- G: accepted baseline ---------------------------------------------------
fresh_sandbox
expect G01_check_baseline_ok accept "No database was contacted" -- check
expect G02_guard_check_direct_ok accept "No connection was made" -- guard-check
expect G03_guard_check_pooler_ok accept "No connection was made" \
  "PGHOST=aws-1-ap-south-1.pooler.supabase.com" "PGUSER=postgres.wpqhaudrhvbulfejmvkk" \
  "PGPASSFILE=$WORK/creds/pgpass_pooler" -- guard-check

# ---- L: live project and wrong targets are refused --------------------------
expect L01_live_direct_host refuse "LIVE" "PGHOST=db.$LIVE_REF.supabase.co" -- guard-check
expect L02_live_host_uppercase refuse "LIVE" "PGHOST=DB.FSODVVNIFHNNSDKBLVHF.SUPABASE.CO" -- guard-check
expect L03_live_pooler_user refuse "LIVE" "PGHOST=aws-1-ap-south-1.pooler.supabase.com" \
  "PGUSER=postgres.$LIVE_REF" -- guard-check
expect L04_live_ref_in_passfile_path refuse "LIVE" "PGPASSFILE=$WORK/creds/$LIVE_REF/pgpass" -- guard-check
expect L05_live_ref_in_cert_path refuse "LIVE" "PGSSLROOTCERT=$WORK/$LIVE_REF.crt" -- guard-check
expect L06_live_ref_in_appname refuse "LIVE" "PGAPPNAME=x-$LIVE_REF" -- guard-check
expect L07_live_ref_in_psql_path refuse "LIVE" "PSQL=/opt/$LIVE_REF/psql" -- guard-check
expect L08_other_host refuse "PGHOST must be" "PGHOST=db.example.com" -- guard-check
expect L09_ip_host refuse "PGHOST must be" "PGHOST=127.0.0.1" -- guard-check
expect L10_socket_host refuse "PGHOST must be" "PGHOST=/tmp" -- guard-check
expect L11_test_host_uppercase refuse "lower-case" "PGHOST=DB.WPQHAUDRHVBULFEJMVKK.SUPABASE.CO" -- guard-check
expect L12_direct_host_pooler_user refuse "requires PGUSER=postgres" \
  "PGUSER=postgres.wpqhaudrhvbulfejmvkk" -- guard-check
expect L13_pooler_host_plain_user refuse "pooler connection requires" \
  "PGHOST=aws-1-ap-south-1.pooler.supabase.com" -- guard-check
expect L14_wrong_port refuse "PGPORT must be 5432" "PGPORT=6543" -- guard-check
expect L15_wrong_database refuse "PGDATABASE must be postgres" "PGDATABASE=other" -- guard-check
expect L16_sslmode_require refuse "verify-full" "PGSSLMODE=require" -- guard-check
expect L17_missing_cert refuse "PGSSLROOTCERT file does not exist" "PGSSLROOTCERT=$WORK/creds/none.crt" -- guard-check
expect L18_missing_host refuse "PGHOST must be set" -PGHOST -- guard-check

# ---- E: variables that could redirect or alter the connection ---------------
for v in PGPASSWORD PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGSYSCONFDIR PGSSLCERT PGREQUIRESSL; do
  expect "E_${v}_refused" refuse "is not allowed" "$v=x" -- guard-check
done

# ---- P: credential file rules ------------------------------------------------
cp "$WORK/creds/pgpass" "$WORK/creds/pgpass_644"; chmod 644 "$WORK/creds/pgpass_644"
expect P01_passfile_mode_644 refuse "mode 600" "PGPASSFILE=$WORK/creds/pgpass_644" -- guard-check
ln -s "$WORK/creds/pgpass" "$WORK/creds/pgpass_link"
expect P02_passfile_symlink refuse "must not be a symlink" "PGPASSFILE=$WORK/creds/pgpass_link" -- guard-check
{ cat "$WORK/creds/pgpass"; echo "db.example.com:5432:postgres:postgres:other-placeholder"; } > "$WORK/creds/pgpass_extra"
chmod 600 "$WORK/creds/pgpass_extra"
expect P03_passfile_extra_server refuse "other or wildcard" "PGPASSFILE=$WORK/creds/pgpass_extra" -- guard-check
printf '*:*:*:*:wildcard-placeholder\n' > "$WORK/creds/pgpass_wild"; chmod 600 "$WORK/creds/pgpass_wild"
expect P04_passfile_wildcard refuse "other or wildcard" "PGPASSFILE=$WORK/creds/pgpass_wild" -- guard-check
{ cat "$WORK/creds/pgpass"; cat "$WORK/creds/pgpass"; } > "$WORK/creds/pgpass_dup"; chmod 600 "$WORK/creds/pgpass_dup"
expect P05_passfile_two_entries refuse "exactly one entry" "PGPASSFILE=$WORK/creds/pgpass_dup" -- guard-check
expect P06_passfile_missing refuse "PGPASSFILE does not exist" "PGPASSFILE=$WORK/creds/none" -- guard-check
cp "$WORK/creds/pgpass" "$WORK/proj/pgpass_inside"; chmod 600 "$WORK/proj/pgpass_inside"
expect P07_passfile_inside_project refuse "outside the project folder" \
  "PGPASSFILE=$WORK/proj/pgpass_inside" -- guard-check

# ---- I: server identity (Stage 9 identity file is only read) -----------------
printf 'UNSET\n' > "$WORK/proj/supabase/tests/stage9/expected_server_identity.txt"
expect I01_identity_unset refuse "not pinned" -- guard-check
printf '1234567890123456789\n' > "$WORK/proj/supabase/tests/stage9/expected_server_identity.txt"
expect I02_identity_different refuse "does not match" -- guard-check
rm "$WORK/proj/supabase/tests/stage9/expected_server_identity.txt"
ln -s "$TESTS_ROOT/stage9/expected_server_identity.txt" "$WORK/proj/supabase/tests/stage9/expected_server_identity.txt"
expect I03_identity_symlink refuse "must not be a symlink" -- guard-check
fresh_sandbox

# ---- R: "run" refuses before any connection ----------------------------------
expect R01_run_live_host refuse "LIVE" "PGHOST=db.$LIVE_REF.supabase.co" -- run
expect R02_run_bad_pattern refuse "may contain only" -- run "../etc"
expect R03_run_pattern_with_dot refuse "may contain only" -- run "A01.sql"
printf 'UNSET\n' > "$WORK/proj/supabase/tests/stage9/expected_server_identity.txt"
expect R04_run_identity_unset refuse "not pinned" -- run
fresh_sandbox
expect R05_install_temp_disabled refuse "disabled pending separate review" -- install-temp
expect R06_teardown_temp_disabled refuse "disabled pending separate review" -- teardown-temp
expect R07_relative_psql_path refuse "absolute path" "PSQL=psql" -- guard-check

# ---- T: tampering with trusted files is detected ------------------------------
printf -- '-- tampered\n' >> "$SANDBOX/lib/preamble.sql"
expect T01_preamble_tampered refuse "does not match its pinned SHA-256" -- check
fresh_sandbox
printf -- '-- tampered\n' >> "$SANDBOX/lib/residue_check.sql"
expect T02_residue_tampered refuse "does not match its pinned SHA-256" -- check
fresh_sandbox
printf '\n' >> "$SANDBOX/lib/redact.py"
expect T03_redactor_tampered refuse "does not match its pinned SHA-256" -- check
fresh_sandbox
printf -- '-- tampered\n' >> "$SANDBOX/teardown_005_test_only.sql"
expect T04_teardown_tampered refuse "does not match its pinned SHA-256" -- check
fresh_sandbox
printf '# tampered\n' >> "$WORK/proj/supabase/tests/stage9/check_sql_safety.py"
expect T05_stage9_checker_copy_tampered refuse "does not match its pinned SHA-256" -- check
fresh_sandbox
rm "$SANDBOX/lib/epilogue.sql"
expect T06_epilogue_missing refuse "is missing" -- check
fresh_sandbox

# ---- S: test files ------------------------------------------------------------
ln -s "$SANDBOX/tests/T00_mechanism_probe.sql" "$SANDBOX/tests/A01_linked.sql"
expect S01_symlinked_test refuse "symlink" -- check
fresh_sandbox
printf 'DO $t$ BEGIN NULL; END $t$;\n' > "$SANDBOX/tests/a01_lowercase.sql"
expect S02_bad_test_name refuse "unexpected test file name" -- check
fresh_sandbox
printf 'DO $t$ BEGIN COMMIT; END $t$;\n' > "$SANDBOX/tests/A01_commit.sql"
expect S03_commit_in_test refuse "static safety check rejected" -- check
fresh_sandbox
printf 'CREATE TABLE public.x (id int);\n' > "$SANDBOX/tests/A01_ddl.sql"
expect S04_ddl_in_test refuse "static safety check rejected" -- check
fresh_sandbox
printf 'DO $t$ BEGIN PERFORM 1 FROM rtguard_x; END $t$;\n' > "$SANDBOX/tests/A01_guard_ref.sql"
expect S05_guard_object_in_test refuse "static safety check rejected" -- check
fresh_sandbox
printf 'DO $t$ BEGIN PERFORM 1; END $t$;\n' > "$SANDBOX/tests/A01_ok.sql"
sandbox_tests=("$SANDBOX"/tests/*.sql)
expect S06_safe_extra_test_ok accept "${#sandbox_tests[@]} test file(s)" -- check
fresh_sandbox

# ---- M: migration 005 handling (fake file in the SANDBOX only) ----------------
write_005 $'BEGIN;\nCREATE TABLE public.employees (id uuid);\nCOMMIT;'
expect M01_005_wrong_pin refuse "005_stage10_employees_payroll.sql does not match its pinned SHA-256" -- check
write_005 $'BEGIN;\nCREATE TABLE public.employees (id uuid);\nCOMMIT;\nCOMMIT;'
expect M02_005_two_commits refuse "exactly one 'COMMIT;'" -- check
write_005 $'CREATE TABLE public.employees (id uuid);\nCOMMIT;'
expect M03_005_no_begin refuse "exactly one 'BEGIN;'" -- check
write_005 $'BEGIN;\nCOMMIT;\nCREATE TABLE public.employees (id uuid);'
expect M04_005_commit_not_last refuse "must end with its 'COMMIT;'" -- check
write_005 $'BEGIN;\nCREATE TABLE public.a (id int);\nROLLBACK;\nCOMMIT;'
expect M05_005_extra_rollback refuse "transaction control" -- check
write_005 $'BEGIN;\n  commit work;\nCOMMIT;'
expect M06_005_extra_commit_work refuse "transaction control" -- check
write_005 $'BEGIN;\nSAVEPOINT s1;\nCOMMIT;'
expect M07_005_savepoint refuse "transaction control" -- check
write_005 $'BEGIN;\n\\i other.sql\nCOMMIT;'
expect M08_005_meta_command refuse "meta-command" -- check
write_005 $'BEGIN;\n-- see FSODVVNIFHNNSDKBLVHF\nCOMMIT;'
expect M09_005_mentions_live_ref refuse "LIVE project ref" -- check
rm -f "$WORK/proj/supabase/migrations/005_stage10_employees_payroll.sql"
ln -s "$WORK/creds/ca.crt" "$WORK/proj/supabase/migrations/005_stage10_employees_payroll.sql"
expect M10_005_symlink refuse "symlink" -- check
fresh_sandbox
rm -f "$WORK/proj/supabase/migrations/005_stage10_employees_payroll.sql"

# ---- N: migration 006 handling (sandbox only) -----------------------------------
M005="005_stage10_employees_payroll.sql"
M006="006_stage10_employee_functions.sql"
M007="007_stage10_attendance_functions.sql"
M008="008_stage10_payroll_functions.sql"
M009="009_stage10_salary_payments.sql"
M010="010_stage10_staff_expenses.sql"
M011="011_stage10_anonymization.sql"
M012="012_stage10_report_watermark.sql"
REAL_MIG="$TESTS_ROOT/../migrations"
SAND_MIG="$WORK/proj/supabase/migrations"
# draft_sandbox: a clean sandbox with copies of the real 005 to 012 drafts.
draft_sandbox() {
  fresh_sandbox
  cp "$REAL_MIG/$M005" "$REAL_MIG/$M006" "$REAL_MIG/$M007" "$REAL_MIG/$M008" "$REAL_MIG/$M009" "$REAL_MIG/$M010" "$REAL_MIG/$M011" "$REAL_MIG/$M012" "$SAND_MIG/"
}
draft_sandbox
expect N01_005_and_006_ok accept "Migration 006: present and pinned" -- check
rm -f "$SAND_MIG/$M005" "$SAND_MIG/$M007" "$SAND_MIG/$M008" "$SAND_MIG/$M009" "$SAND_MIG/$M010" "$SAND_MIG/$M011" "$SAND_MIG/$M012"
expect N02_006_without_005 refuse "006 is present without migration 005" -- check
draft_sandbox
printf -- '-- tampered\n' | cat - "$REAL_MIG/$M006" > "$SAND_MIG/$M006"
expect N03_006_wrong_pin refuse "$M006 does not match its pinned SHA-256" -- check
printf 'BEGIN;\nSAVEPOINT s1;\nCOMMIT;\n' > "$SAND_MIG/$M006"
expect N04_006_savepoint refuse "006 contains transaction control" -- check
rm -f "$SAND_MIG/$M006"; ln -s "$REAL_MIG/$M006" "$SAND_MIG/$M006"
expect N05_006_symlink refuse "006 is a symlink" -- check
rm -f "$SAND_MIG/$M006" "$SAND_MIG/$M007" "$SAND_MIG/$M008" "$SAND_MIG/$M009" "$SAND_MIG/$M010" "$SAND_MIG/$M011" "$SAND_MIG/$M012"
expect N06_005_only_still_ok accept "Migration 006: not present" -- check
expect N07_run_E_without_006 refuse "needs migrations 005 and 006" -- run "E01*"
draft_sandbox
expect N08_007_ok accept "Migration 007: present and pinned" -- check
rm -f "$SAND_MIG/$M006"
expect N09_007_without_006 refuse "007 is present without migration 006" -- check
draft_sandbox
printf -- '-- tampered\n' | cat - "$REAL_MIG/$M007" > "$SAND_MIG/$M007"
expect N10_007_wrong_pin refuse "$M007 does not match its pinned SHA-256" -- check
rm -f "$SAND_MIG/$M007" "$SAND_MIG/$M008" "$SAND_MIG/$M009" "$SAND_MIG/$M010" "$SAND_MIG/$M011" "$SAND_MIG/$M012"
expect N11_run_F_without_007 refuse "needs migrations 005 to 007" -- run "F01*"
draft_sandbox
expect N12_008_ok accept "Migration 008: present and pinned" -- check
rm -f "$SAND_MIG/$M007"
expect N13_008_without_007 refuse "008 is present without migration 007" -- check
draft_sandbox
printf -- '-- tampered\n' | cat - "$REAL_MIG/$M008" > "$SAND_MIG/$M008"
expect N14_008_wrong_pin refuse "$M008 does not match its pinned SHA-256" -- check
rm -f "$SAND_MIG/$M008" "$SAND_MIG/$M009" "$SAND_MIG/$M010" "$SAND_MIG/$M011" "$SAND_MIG/$M012"
expect N15_run_G_without_008 refuse "needs migrations 005 to 008" -- run "G01*"
draft_sandbox
expect N16_009_ok accept "Migration 009: present and pinned" -- check
rm -f "$SAND_MIG/$M008"
expect N17_009_without_008 refuse "009 is present without migration 008" -- check
draft_sandbox
printf -- '-- tampered\n' | cat - "$REAL_MIG/$M009" > "$SAND_MIG/$M009"
expect N18_009_wrong_pin refuse "$M009 does not match its pinned SHA-256" -- check
rm -f "$SAND_MIG/$M009" "$SAND_MIG/$M010" "$SAND_MIG/$M011" "$SAND_MIG/$M012"
expect N19_run_H_without_009 refuse "needs migrations 005 to 009" -- run "H01*"
draft_sandbox
expect N20_010_ok accept "Migration 010: present and pinned" -- check
rm -f "$SAND_MIG/$M009"
expect N21_010_without_009 refuse "010 is present without migration 009" -- check
draft_sandbox
printf -- '-- tampered\n' | cat - "$REAL_MIG/$M010" > "$SAND_MIG/$M010"
expect N22_010_wrong_pin refuse "$M010 does not match its pinned SHA-256" -- check
rm -f "$SAND_MIG/$M010" "$SAND_MIG/$M011" "$SAND_MIG/$M012"
expect N23_run_I_without_010 refuse "needs migrations 005 to 010" -- run "I01*"
draft_sandbox
expect N24_011_ok accept "Migration 011: present and pinned" -- check
rm -f "$SAND_MIG/$M010"
expect N25_011_without_010 refuse "011 is present without migration 010" -- check
draft_sandbox
printf -- '-- tampered\n' | cat - "$REAL_MIG/$M011" > "$SAND_MIG/$M011"
expect N26_011_wrong_pin refuse "$M011 does not match its pinned SHA-256" -- check
rm -f "$SAND_MIG/$M011" "$SAND_MIG/$M012"
expect N27_run_J_without_011 refuse "needs migrations 005 to 011" -- run "J01*"
draft_sandbox
expect N28_012_ok accept "Migration 012: present and pinned" -- check
rm -f "$SAND_MIG/$M011"
expect N29_012_without_011 refuse "012 is present without migration 011" -- check
draft_sandbox
printf -- '-- tampered\n' | cat - "$REAL_MIG/$M012" > "$SAND_MIG/$M012"
expect N30_012_wrong_pin refuse "$M012 does not match its pinned SHA-256" -- check
rm -f "$SAND_MIG/$M012"
expect N31_run_K_without_012 refuse "needs migrations 005 to 012" -- run "K01*"

# ---- Q: what "run" would send to psql. A recorder replaces psql: it contacts
#      nothing, writes down the files of each session and prints the markers a
#      passing session would print (or the failure asked for in FAKE_MODE).
REC="$WORK/psql_sessions"
cat > "$WORK/bin/psql_recorder" <<STUB
#!/bin/bash
if [ "\${1:-}" = "--version" ]; then echo "psql (PostgreSQL) 17.4"; exit 0; fi
names=""; test_name=""
while [ "\$#" -gt 0 ]; do
  if [ "\$1" = "-f" ]; then
    shift; names="\$names \$(basename "\$1" .sql)"
    case "\$1" in */tests/*) test_name="\$(basename "\$1" .sql)";; esac
  fi
  shift
done
echo "\${names# }" >> "$REC"
mode="\$(cat "$WORK/fake_mode")"
if [ -z "\$test_name" ]; then
  [ "\$mode" = "residue" ] && { echo "ERROR:  RTGRD: residue found"; exit 3; }
  echo "NOTICE:  00000: RT10_CLEAN"; exit 0
fi
echo "RT10_IDENTITY_OK"; echo "RT10_PREAMBLE_OK"
[ "\$mode" = "fail:\$test_name" ] && { echo "ERROR:  P0004: assertion failed"; exit 3; }
echo "PASS FILE \$test_name"; echo "RT10_EPILOGUE_OK"
STUB
chmod 700 "$WORK/bin/psql_recorder"

# expect_run NAME FAKE_MODE EXIT_CODE PATTERN EXPECTED_SESSIONS
expect_run() {
  local name="$1" want_rc="$3" out rc
  printf '%s' "$2" > "$WORK/fake_mode"; rm -f "$REC"
  out="$(cd "$WORK" && env -i "${BASE_ENV[@]}" "PSQL=$WORK/bin/psql_recorder" \
    /bin/bash "$SANDBOX/run_tests.sh" run "$4" 2>&1)"
  rc=$?
  if [ "$rc" -eq "$want_rc" ] && [ "$(cat "$REC" 2>/dev/null)" = "$5" ]; then
    PASSED=$((PASSED + 1)); printf 'PASS  %s\n' "$name"
  else
    FAILED=$((FAILED + 1)); FAILED_NAMES="$FAILED_NAMES $name"
    printf 'FAIL  %s  (exit %s, wanted %s; sessions below)\n' "$name" "$rc" "$want_rc"
    { cat "$REC" 2>/dev/null; printf '%s\n' "$out" | tail -n 6; } | sed 's/^/      | /'
  fi
}
# session TEST  -> the two sessions one test must produce: itself, then residue.
session() {
  local m="migration_005_body"
  case "$1" in
    E*) m="$m migration_006_body";;
    F*) m="$m migration_006_body migration_007_body";;
    G*) m="$m migration_006_body migration_007_body migration_008_body";;
    H*) m="$m migration_006_body migration_007_body migration_008_body migration_009_body";;
    I*) m="$m migration_006_body migration_007_body migration_008_body migration_009_body migration_010_body";;
    J*) m="$m migration_006_body migration_007_body migration_008_body migration_009_body migration_010_body migration_011_body";;
    K*) m="$m migration_006_body migration_007_body migration_008_body migration_009_body migration_010_body migration_011_body migration_012_body";;
  esac
  printf 'preamble %s fixtures %s epilogue\nresidue_check\n' "$m" "$1"
}
all_sessions=""
for f in T00_mechanism_probe $(cd "$ROOT/tests" && ls | sed 's/\.sql$//' | grep -v '^T00_'); do
  all_sessions="$all_sessions$(session "$f")
"
done
draft_sandbox
expect_run Q01_every_test_order_and_residue ok 0 "*" "${all_sessions}residue_check"
expect_run Q02_failed_test_stops_after_residue fail:E01_create_employee 1 "E0*" \
  "$(session T00_mechanism_probe)
$(session E01_create_employee)
residue_check"
expect_run Q03_unclean_residue_stops_run residue 4 "E01*" \
  "$(session T00_mechanism_probe)
residue_check"

# The bodies that were sent: the drafts minus exactly their BEGIN;/COMMIT; lines,
# and an epilogue whose last statement is ROLLBACK.
snap="$(ls -d "$WORK"/tmp/ri-stage10-run-*/snapshot | head -n 1)"
ok=1
for n in 005 006 007 008 009 010 011 012; do
  case "$n" in 005) real="$M005";; 006) real="$M006";; 007) real="$M007";; 008) real="$M008";; 009) real="$M009";; 010) real="$M010";; 011) real="$M011";; *) real="$M012";; esac
  cmp -s "$snap/migration_${n}_body.sql" <(grep -v -x -e 'BEGIN;' -e 'COMMIT;' "$REAL_MIG/$real") || ok=0
  grep -q -x -e 'BEGIN;' -e 'COMMIT;' "$snap/migration_${n}_body.sql" && ok=0
done
[ "$(grep -v '^[[:space:]]*$' "$snap/lib/epilogue.sql" | tail -n 1)" = "ROLLBACK;" ] || ok=0
if [ "$ok" = "1" ]; then
  PASSED=$((PASSED + 1)); echo "PASS  Q04_bodies_without_commit_and_final_rollback"
else
  FAILED=$((FAILED + 1)); FAILED_NAMES="$FAILED_NAMES Q04"; echo "FAIL  Q04_bodies_without_commit_and_final_rollback"
fi
fresh_sandbox

# ---- U: usage -------------------------------------------------------------------
expect U01_no_command_shows_usage refuse "" --
expect U02_unknown_command refuse "" -- connect

echo "== Redaction unit tests (lib/redact.py)"
# Counted on their own (13 unittest cases), NOT added to the guard-case total.
REDACT_OK=0
if "$PY" -I -B "$SELF_DIR/test_redact.py" >"$WORK/redact.log" 2>&1; then
  REDACT_OK=1
  REDACT_N="$(grep -o 'Ran [0-9]* tests' "$WORK/redact.log" | awk '{print $2}')"
  echo "PASS  redaction unit tests: $REDACT_N run, 0 failed"
else
  echo "FAIL  redaction unit tests"; sed 's/^/      | /' "$WORK/redact.log" | tail -n 20
fi

echo "== Shell syntax (checks, not tests; not added to any total)"
SYNTAX_OK=1
for f in "$ROOT/run_tests.sh" "$ROOT/selftest/guard_selftests.sh"; do
  if /bin/bash -n "$f"; then echo "OK    syntax $(basename "$f")"; else SYNTAX_OK=0; echo "FAIL  syntax $(basename "$f")"; fi
done

echo "== Guard cases: $PASSED passed, $FAILED failed (sandbox only; psql stub never asked to connect unless a FAIL says so)"
[ "$FAILED" -eq 0 ] || echo "Failed guard cases:$FAILED_NAMES" >&2
[ "$FAILED" -eq 0 ] && [ "$REDACT_OK" = "1" ] && [ "$SYNTAX_OK" = "1" ] || exit 1
exit 0
