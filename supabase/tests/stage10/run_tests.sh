#!/bin/bash
# =============================================================================
# Stage 10 database test harness runner (ri-stage9-test ONLY).
#
#   ./run_tests.sh check          LOCAL ONLY: pins, checker self-tests, static checks
#   ./run_tests.sh selftest       LOCAL ONLY: guard, redaction and sandbox self-tests
#   ./run_tests.sh guard-check    LOCAL ONLY: validate connection settings; never connects
#   ./run_tests.sh run [PATTERN]  CONNECTS to the TEST project; every test is rolled back
#   ./run_tests.sh install-temp   disabled pending separate review (refuses before any connection)
#   ./run_tests.sh teardown-temp  disabled pending separate review (refuses before any connection)
#
# PATTERN may contain only letters, digits, _ * ?  (default: all tests).
#
# Connection (discrete libpq variables only; any other PG* variable is refused):
#   Direct:  PGHOST=db.wpqhaudrhvbulfejmvkk.supabase.co  PGUSER=postgres
#   Pooler:  PGHOST=aws-N-<region>.pooler.supabase.com   PGUSER=postgres.wpqhaudrhvbulfejmvkk
#   PGPORT=5432  PGDATABASE=postgres  PGSSLMODE=verify-full
#   PGSSLROOTCERT=<Supabase CA certificate file>
#   PGPASSFILE=<file OUTSIDE the repository, mode 600, exactly one line for
#               exactly this host:5432:postgres:user>
# Server identity: read (never written) from ../stage9/expected_server_identity.txt
#   and it must ALSO equal EXPECTED_SYSID below.
# Optional: PSQL=/abs/path/psql (default Homebrew libpq@17), PYTHON=/abs/path/python3
#
# "run": ONE psql session and ONE transaction per test, always ending in ROLLBACK:
#   preamble.sql -> [migration 005 draft body, if the file exists]
#   -> [migration 006 draft body, for E* to K* tests only]
#   -> [migration 007 draft body, for F* to K* tests only]
#   -> [migration 008 draft body, for G* to K* tests only]
#   -> [migration 009 draft body, for H* to K* tests only]
#   -> [migration 010 draft body, for I* to K* tests only]
#   -> [migration 011 draft body, for J* and K* tests only]
#   -> [migration 012 draft body, for report tests K* only] -> fixtures.sql
#   -> <test> -> epilogue.sql
# T00 and the B tests check migration 005 on its own, and the E tests check 006
# without 007, so each migration is also tested as it was reviewed.
# then lib/residue_check.sql in a SEPARATE read-only session after every test and
# on every exit path. Everything executed comes from a read-only snapshot whose
# pins are re-verified before anything connects. psql output is passed through
# lib/redact.py before it is written to a log.
# =============================================================================
set -u
umask 077

HERE="$(cd "$(dirname "$0")" && pwd -P)"
TESTS_ROOT="$(cd "$HERE/.." && pwd -P)"
REPO_SUPABASE="$(cd "$HERE/../.." && pwd -P)"
STAGE9="$TESTS_ROOT/stage9"
MIGRATION_005="$REPO_SUPABASE/migrations/005_stage10_employees_payroll.sql"
MIGRATION_006="$REPO_SUPABASE/migrations/006_stage10_employee_functions.sql"
MIGRATION_007="$REPO_SUPABASE/migrations/007_stage10_attendance_functions.sql"
MIGRATION_008="$REPO_SUPABASE/migrations/008_stage10_payroll_functions.sql"
MIGRATION_009="$REPO_SUPABASE/migrations/009_stage10_salary_payments.sql"
MIGRATION_010="$REPO_SUPABASE/migrations/010_stage10_staff_expenses.sql"
MIGRATION_011="$REPO_SUPABASE/migrations/011_stage10_anonymization.sql"
MIGRATION_012="$REPO_SUPABASE/migrations/012_stage10_report_watermark.sql"
IDENTITY_FILE="$STAGE9/expected_server_identity.txt"

EXPECTED_REF="wpqhaudrhvbulfejmvkk"
FORBIDDEN_REF="fsodvvnifhnnsdkblvhf"
EXPECTED_SYSID="7719508020808222182"
DIRECT_HOST="db.${EXPECTED_REF}.supabase.co"
POOLER_USER="postgres.${EXPECTED_REF}"
PSQL="${PSQL:-/opt/homebrew/opt/libpq@17/bin/psql}"
PY="${PYTHON:-/usr/bin/python3}"

# ---- SHA-256 pins of trusted, runner-owned files ------------------------------
# Update ONLY after reviewing a change to the file. A mismatch stops every command.
PIN_PREAMBLE="344573b52ea4d1f02007c774ed64b350a4f656c95120644f556a4c379a588d9a"
PIN_EPILOGUE="8a803afab8e51c1b3660dd060b76e17b3d4b6ddde8379939e7141cf9e493e2f8"
PIN_RESIDUE="2cf41c14c23d696b3272a9d0657a5cd9e9ec6216bed24158e3f83a00d3fec937"
PIN_REDACT="29e5d1db69e2cabcdfe39dc4fb7410b75e0051ae5324df3b30a1696cae7e203f"
PIN_TEARDOWN="e42eddbfeef2e3790486243d9c85671c5725545c839e007a3a2971b226035a89"
PIN_MANIFEST="354937587b9e2f3a310c8686b39b7e87bf3999e6066f13def4277dfc557fc01c"
# Stage 9 checker and its self-tests, used read-only (same values as the pins in
# ../stage9/run_tests.sh). These files are never modified by Stage 10.
PIN_CHECKER="b651acbb0ada334b8ee50f9bb8924341ca69c52b2f398dd9f5ec44d7ee9bb58d"
PIN_CHECKER_TESTS="c9f3ee20414dfbcd28242d29cd0bef38d6e5abe2ac21ab1269298275bdd6a52e"
# P3-3a draft reviewed locally. This pin does not authorize database execution.
PIN_MIGRATION_005="f5153eb9d421ef66bae4f3f6b4eaddcec755bd18b2c2d3abadb46b797796a53e"
# P3-4 draft reviewed locally. This pin does not authorize database execution.
PIN_MIGRATION_006="9c6bfa7913f98561e3357ec37904d087ff23497ced5b0e85394ce4791a273254"
# P3-5 draft reviewed locally. This pin does not authorize database execution.
PIN_MIGRATION_007="c715225a7ce238a7cb1aea3a98e6458c289cc9a3b2eac3dbb9419ec196a1d290"
# P3-6 draft reviewed locally. This pin does not authorize database execution.
PIN_MIGRATION_008="bd3336c8be0673d20c3a8727bdd15b9af5c3ab9e7a17c8ba14ea6f32aae3303c"
# P3-7 draft reviewed locally. This pin does not authorize database execution.
PIN_MIGRATION_009="7f675d2f5c2da8fabc3d5197f19de846be6948fdf3ae75ca3a7d05e64af972a5"
# P3-8 draft reviewed locally. This pin does not authorize database execution.
PIN_MIGRATION_010="f3ac28c7ab056e92cec7cb8d34931dea1403e249bec0fb50ff5308f718770667"
# P3-9 draft reviewed locally. This pin does not authorize database execution.
PIN_MIGRATION_011="40b2a99559fbae7910c6f8536c1dcf0258716f3b03fa766d4a977573aa5e203c"
# P3-10 draft reviewed locally. This pin does not authorize database execution.
PIN_MIGRATION_012="b1d737e3c304c69fc1d422cf74d92df656dc6855cf71e84e955852e192b132a3"

TEST_NAME_RE='^[A-Z][0-9][0-9]_[A-Za-z0-9_]+\.sql$'
RT_ARMED=0
LOGDIR=""
SNAP=""
SYSID=""
MODE=""

die() { echo "STOP: $*" >&2; exit 2; }

usage() {
  echo "STOP: missing or unknown command. Usage:" >&2
  sed -n '3,11p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

case "$PSQL" in /*) ;; *) die "PSQL must be an absolute path";; esac
case "$PY" in /*) ;; *) die "PYTHON must be an absolute path";; esac
[ -x "$PY" ] || die "python3 not found at $PY (set PYTHON=...)"

sha256_of() {
  "$PY" -I -B -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$1"
}

# verify_pin FILE EXPECTED_HASH
verify_pin() {
  local f="$1" want="$2" got
  [ -L "$f" ] && die "$f is a symlink; refusing"
  [ -f "$f" ] || die "$f is missing"
  case "$want" in __PIN_*|UNSET) die "pin for $(basename "$f") has not been set in run_tests.sh";; esac
  got="$(sha256_of "$f")" || die "cannot hash $f"
  [ "$got" = "$want" ] || die "$f does not match its pinned SHA-256 (got $got); review the change and update the pin"
}

# verify_trusted BASE_DIR CHECKER_DIR
verify_trusted() {
  local b="$1" c="$2"
  verify_pin "$b/lib/preamble.sql"             "$PIN_PREAMBLE"
  verify_pin "$b/lib/epilogue.sql"             "$PIN_EPILOGUE"
  verify_pin "$b/lib/residue_check.sql"        "$PIN_RESIDUE"
  verify_pin "$b/lib/redact.py"                "$PIN_REDACT"
  verify_pin "$b/lib/stage10_object_manifest.json" "$PIN_MANIFEST"
  verify_pin "$b/teardown_005_test_only.sql"   "$PIN_TEARDOWN"
  verify_pin "$c/check_sql_safety.py"          "$PIN_CHECKER"
  verify_pin "$c/test_check_sql_safety.py"     "$PIN_CHECKER_TESTS"
}

# migration_form NUMBER FILE PIN  -> dies unless the draft is a regular file with
# the expected wrapper, no other transaction control, and its pinned SHA-256.
migration_form() {
  local n="$1" file="$2" pin="$3" n_begin n_commit last
  [ -L "$file" ] && die "migration $n is a symlink; refusing"
  [ -f "$file" ] || die "migration $n is not a regular file"
  # Same wrapper as migrations 002-004: exactly one 'BEGIN;' line and one
  # 'COMMIT;' line, COMMIT last. The runner removes only those two lines so the
  # body runs inside the rolled-back test transaction.
  n_begin="$(grep -c -x 'BEGIN;' "$file")"
  n_commit="$(grep -c -x 'COMMIT;' "$file")"
  [ "$n_begin" = "1" ] || die "migration $n must contain exactly one 'BEGIN;' line (found $n_begin)"
  [ "$n_commit" = "1" ] || die "migration $n must contain exactly one 'COMMIT;' line (found $n_commit)"
  last="$(grep -v '^[[:space:]]*$' "$file" | tail -n 1)"
  [ "$last" = "COMMIT;" ] || die "migration $n must end with its 'COMMIT;' line"
  # Any other transaction control or psql meta-command is refused. (The commit
  # tripwire in lib/preamble.sql is the backstop if this check is ever bypassed.)
  if grep -i -E -q '^[[:space:]]*(COMMIT|ROLLBACK|ABORT|END[[:space:]]+(TRANSACTION|WORK)|START[[:space:]]+TRANSACTION|PREPARE[[:space:]]+TRANSACTION|SAVEPOINT|RELEASE)([[:space:]]|;|$)' \
       <(grep -v -x 'COMMIT;' "$file"); then
    die "migration $n contains transaction control besides its single BEGIN;/COMMIT; wrapper"
  fi
  if grep -q '^[[:space:]]*\\' "$file"; then
    die "migration $n contains a psql meta-command (a line starting with a backslash)"
  fi
  if tr 'A-Z' 'a-z' < "$file" | grep -q "$FORBIDDEN_REF"; then
    die "migration $n mentions the LIVE project ref; refusing"
  fi
  verify_pin "$file" "$pin"
}

# migration_status  -> sets MODE to "baseline" (no 005 file) or "draft" (005
# present, well-formed and pinned), and HAVE_006 to 1 when the 006 draft is also
# present, well-formed and pinned (007 to 012 likewise). 006 needs 005 and 007
# needs 006; 008 needs 007; 009 needs 008; 010 needs
# 009; 011 needs 010; 012 needs 011. Never connects.
migration_status() {
  HAVE_006=0
  HAVE_007=0
  if [ -e "$MIGRATION_007" ] || [ -L "$MIGRATION_007" ]; then
    [ -e "$MIGRATION_006" ] || die "migration 007 is present without migration 006; refusing"
  fi
  HAVE_008=0
  HAVE_009=0
  HAVE_010=0
  HAVE_011=0
  HAVE_012=0
  if [ -e "$MIGRATION_008" ] || [ -L "$MIGRATION_008" ]; then
    [ -e "$MIGRATION_007" ] || die "migration 008 is present without migration 007; refusing"
  fi
  if [ -e "$MIGRATION_009" ] || [ -L "$MIGRATION_009" ]; then
    [ -e "$MIGRATION_008" ] || die "migration 009 is present without migration 008; refusing"
  fi
  if [ -e "$MIGRATION_010" ] || [ -L "$MIGRATION_010" ]; then
    [ -e "$MIGRATION_009" ] || die "migration 010 is present without migration 009; refusing"
  fi
  if [ -e "$MIGRATION_011" ] || [ -L "$MIGRATION_011" ]; then
    [ -e "$MIGRATION_010" ] || die "migration 011 is present without migration 010; refusing"
  fi
  if [ -e "$MIGRATION_012" ] || [ -L "$MIGRATION_012" ]; then
    [ -e "$MIGRATION_011" ] || die "migration 012 is present without migration 011; refusing"
  fi
  if [ ! -e "$MIGRATION_005" ] && [ ! -L "$MIGRATION_005" ]; then
    if [ -e "$MIGRATION_006" ] || [ -L "$MIGRATION_006" ]; then
      die "migration 006 is present without migration 005; refusing"
    fi
    MODE="baseline"
    return 0
  fi
  migration_form 005 "$MIGRATION_005" "$PIN_MIGRATION_005"
  MODE="draft"
  if [ -e "$MIGRATION_006" ] || [ -L "$MIGRATION_006" ]; then
    migration_form 006 "$MIGRATION_006" "$PIN_MIGRATION_006"
    HAVE_006=1
  fi
  if [ -e "$MIGRATION_007" ] || [ -L "$MIGRATION_007" ]; then
    migration_form 007 "$MIGRATION_007" "$PIN_MIGRATION_007"
    HAVE_007=1
  fi
  if [ -e "$MIGRATION_008" ] || [ -L "$MIGRATION_008" ]; then
    migration_form 008 "$MIGRATION_008" "$PIN_MIGRATION_008"
    HAVE_008=1
  fi
  if [ -e "$MIGRATION_009" ] || [ -L "$MIGRATION_009" ]; then
    migration_form 009 "$MIGRATION_009" "$PIN_MIGRATION_009"
    HAVE_009=1
  fi
  if [ -e "$MIGRATION_010" ] || [ -L "$MIGRATION_010" ]; then
    migration_form 010 "$MIGRATION_010" "$PIN_MIGRATION_010"
    HAVE_010=1
  fi
  if [ -e "$MIGRATION_011" ] || [ -L "$MIGRATION_011" ]; then
    migration_form 011 "$MIGRATION_011" "$PIN_MIGRATION_011"
    HAVE_011=1
  fi
  if [ -e "$MIGRATION_012" ] || [ -L "$MIGRATION_012" ]; then
    migration_form 012 "$MIGRATION_012" "$PIN_MIGRATION_012"
    HAVE_012=1
  fi
}

# needs_006 FILE  -> true for employee (E*), attendance (F*), payroll (G*), payment (H*), expense (I*), anonymization (J*) and report (K*) tests
needs_006() {
  [[ "$(basename "$1")" == [EFGHIJK]* ]]
}

# needs_007 FILE  -> true for F* to K* tests
needs_007() {
  [[ "$(basename "$1")" == [FGHIJK]* ]]
}

# needs_008 FILE  -> true for G* to K* tests
needs_008() {
  [[ "$(basename "$1")" == [GHIJK]* ]]
}

# needs_009 FILE  -> true for H* to K* tests
needs_009() {
  [[ "$(basename "$1")" == [HIJK]* ]]
}

# needs_010 FILE  -> true for I* to K* tests
needs_010() {
  [[ "$(basename "$1")" == [IJK]* ]]
}

# needs_011 FILE  -> true for anonymization (J*) and report (K*) tests
needs_011() {
  [[ "$(basename "$1")" == [JK]* ]]
}

# needs_012 FILE  -> true for report tests (K*), the only ones that load 012
needs_012() {
  [[ "$(basename "$1")" == K* ]]
}

# expand_tests PATTERN  -> sets TEST_FILES (T00 first, then matches, sorted, no dups)
expand_tests() {
  local pattern="$1" f name dir_real tests_real t00 d
  [[ "$pattern" =~ ^[A-Za-z0-9_*?]+$ ]] \
    || die "pattern '$pattern' may contain only letters, digits, _ * ? (no paths, dots or brackets)"
  for d in "$HERE/tests" "$HERE/lib"; do
    [ -L "$d" ] && die "$d is a symlink; refusing"
    [ -d "$d" ] || die "$d is missing"
  done
  tests_real="$(cd "$HERE/tests" && pwd -P)"
  t00="$HERE/tests/T00_mechanism_probe.sql"
  TEST_FILES=("$t00")
  shopt -s nullglob
  for f in "$HERE"/tests/$pattern.sql; do
    [ "$f" = "$t00" ] && continue
    TEST_FILES+=("$f")
  done
  shopt -u nullglob
  for f in "${TEST_FILES[@]}"; do
    name="$(basename "$f")"
    [[ "$name" =~ $TEST_NAME_RE ]] || die "unexpected test file name: $name"
    [ -L "$f" ] && die "$name is a symlink; refusing"
    [ -f "$f" ] || die "$name is missing or not a regular file"
    dir_real="$(cd "$(dirname "$f")" && pwd -P)"
    [ "$dir_real" = "$tests_real" ] || die "$name is outside $tests_real"
  done
}

# static_check BASE_DIR CHECKER_DIR FILE...  (checker self-tests, then the
# unmodified Stage 9 checker on fixtures and exactly these test files)
static_check() {
  local b="$1" c="$2"; shift 2
  echo "== Static safety check (Stage 9 checker, read-only)"
  "$PY" -I -B "$c/test_check_sql_safety.py" >/dev/null 2>&1 \
    || die "checker self-tests failed; run: $PY -I $c/test_check_sql_safety.py -v"
  "$PY" -I -B "$c/check_sql_safety.py" "$b/lib/fixtures.sql" "$@" \
    || die "static safety check rejected at least one file"
}

# Every PG* value (and PSQL) is checked for the live ref, in any letter case.
no_live_ref_anywhere() {
  local v lc
  for v in $(compgen -e | grep '^PG' || true); do
    lc="$(printf '%s' "${!v}" | tr 'A-Z' 'a-z')"
    case "$lc" in *"$FORBIDDEN_REF"*) die "$v names the LIVE project; refusing";; esac
  done
  lc="$(printf '%s' "$PSQL" | tr 'A-Z' 'a-z')"
  case "$lc" in *"$FORBIDDEN_REF"*) die "PSQL path names the LIVE project; refusing";; esac
}

# connection_guard: validates every setting. Never connects (it only runs
# "psql --version", which does not contact a server). Prints no credential.
connection_guard() {
  local v perm counts ok bad
  for v in $(compgen -e | grep '^PG' || true); do
    case "$v" in
      PGHOST|PGPORT|PGUSER|PGDATABASE|PGPASSFILE|PGSSLMODE|PGSSLROOTCERT|PGCONNECT_TIMEOUT|PGAPPNAME|PGCLIENTENCODING) ;;
      *) die "environment variable $v is not allowed (it could redirect or alter the connection)";;
    esac
  done
  no_live_ref_anywhere
  for v in PGHOST PGPORT PGUSER PGDATABASE PGPASSFILE PGSSLMODE PGSSLROOTCERT; do
    [ -n "${!v:-}" ] || die "$v must be set"
  done
  for v in PGHOST PGUSER PGDATABASE; do
    [ "${!v}" = "$(printf '%s' "${!v}" | tr 'A-Z' 'a-z')" ] || die "$v must be lower-case"
  done
  if [ "$PGHOST" = "$DIRECT_HOST" ]; then
    [ "$PGUSER" = "postgres" ] || die "direct connection requires PGUSER=postgres"
  elif [[ "$PGHOST" =~ ^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$ ]]; then
    [ "$PGUSER" = "$POOLER_USER" ] || die "pooler connection requires PGUSER=$POOLER_USER"
  else
    die "PGHOST must be exactly $DIRECT_HOST or a Supabase session pooler host (no IPs, sockets or other hosts)"
  fi
  [ "$PGPORT" = "5432" ] || die "PGPORT must be 5432"
  [ "$PGDATABASE" = "postgres" ] || die "PGDATABASE must be postgres"

  [ "$PGSSLMODE" = "verify-full" ] || die "PGSSLMODE must be verify-full"
  [ -L "$PGSSLROOTCERT" ] && die "PGSSLROOTCERT must not be a symlink"
  [ -f "$PGSSLROOTCERT" ] || die "PGSSLROOTCERT file does not exist"

  [ -L "$PGPASSFILE" ] && die "PGPASSFILE must not be a symlink"
  [ -f "$PGPASSFILE" ] || die "PGPASSFILE does not exist"
  # Credentials must live outside the repository.
  case "$(cd "$(dirname "$PGPASSFILE")" && pwd -P)/" in
    "$REPO_SUPABASE/"*|"$(cd "$REPO_SUPABASE/.." && pwd -P)/"*)
      die "PGPASSFILE must be outside the project folder";;
  esac
  if perm="$(stat -f '%Lp' "$PGPASSFILE" 2>/dev/null)" && [[ "$perm" =~ ^[0-7]+$ ]]; then
    :   # BSD/macOS stat
  else
    perm="$(stat -c '%a' "$PGPASSFILE" 2>/dev/null || echo unknown)"   # GNU stat
  fi
  [ "$perm" = "600" ] || die "PGPASSFILE must have mode 600 (has $perm)"
  # Every non-comment line must be exactly host:port:db:user for this target
  # (no wildcards, no other servers). Only counts are produced; nothing is printed.
  counts="$(awk -F: -v h="$PGHOST" -v p="$PGPORT" -v d="$PGDATABASE" -v u="$PGUSER" '
      /^[[:space:]]*(#|$)/ { next }
      { if ($1 == h && $2 == p && $3 == d && $4 == u) ok++; else bad++ }
      END { printf "%d %d", ok + 0, bad + 0 }' "$PGPASSFILE")"
  ok="${counts% *}"; bad="${counts#* }"
  [ "$bad" = "0" ] || die "PGPASSFILE has $bad line(s) for other or wildcard targets; use a file with only the test project entry"
  [ "$ok" = "1" ] || die "PGPASSFILE must contain exactly one entry for $PGHOST:5432:postgres:$PGUSER"

  export PGCONNECT_TIMEOUT=15
  export PGAPPNAME="ri-stage10-tests"
  export PGCLIENTENCODING="UTF8"

  [ -x "$PSQL" ] || die "psql not found at $PSQL (set PSQL=...)"
  v="$("$PSQL" --version | awk '{print $NF}')"
  [ "${v%%.*}" -ge 15 ] 2>/dev/null || die "psql 15+ required (found $v)"
}

# read_identity: the Stage 9 identity file is only READ. Its value must equal
# EXPECTED_SYSID, so neither file nor constant alone can redirect a run.
read_identity() {
  [ -L "$IDENTITY_FILE" ] && die "expected_server_identity.txt must not be a symlink"
  [ -f "$IDENTITY_FILE" ] || die "expected_server_identity.txt is missing"
  SYSID="$(head -n 1 "$IDENTITY_FILE" | tr -d '[:space:]')"
  [[ "$SYSID" =~ ^[0-9]{10,20}$ ]] \
    || die "server identity not pinned in ../stage9/expected_server_identity.txt"
  [ "$SYSID" = "$EXPECTED_SYSID" ] \
    || die "server identity in ../stage9/expected_server_identity.txt does not match the Stage 10 pinned value"
}

make_logdir() {
  LOGDIR="${TMPDIR:-/tmp}"
  LOGDIR="${LOGDIR%/}/ri-stage10-$1-$(date +%Y%m%d-%H%M%S)-$$"
  mkdir -m 700 "$LOGDIR" || die "cannot create $LOGDIR"
  echo "== Logs: $LOGDIR"
}

# snapshot FILE...  -> copies trusted files, fixtures, the checker, the 005
# draft body (draft mode) and the given tests into $LOGDIR/snapshot,
# re-verifies pins there, and makes the copy read-only.
snapshot() {
  local f
  SNAP="$LOGDIR/snapshot"
  mkdir -m 700 "$SNAP" "$SNAP/lib" "$SNAP/tests" "$SNAP/checker" || die "cannot create snapshot"
  for f in lib/preamble.sql lib/epilogue.sql lib/residue_check.sql lib/fixtures.sql lib/redact.py \
           lib/stage10_object_manifest.json teardown_005_test_only.sql; do
    [ -L "$HERE/$f" ] && die "$f is a symlink; refusing"
    cp "$HERE/$f" "$SNAP/$f" || die "cannot copy $f"
  done
  for f in check_sql_safety.py test_check_sql_safety.py; do
    [ -L "$STAGE9/$f" ] && die "stage9/$f is a symlink; refusing"
    cp "$STAGE9/$f" "$SNAP/checker/$f" || die "cannot copy stage9/$f"
  done
  for f in "$@"; do
    cp "$f" "$SNAP/tests/$(basename "$f")" || die "cannot copy $(basename "$f")"
  done
  if [ "$MODE" = "draft" ]; then
    cp "$MIGRATION_005" "$SNAP/migration_005.sql" || die "cannot copy migration 005"
    verify_pin "$SNAP/migration_005.sql" "$PIN_MIGRATION_005"
    grep -v -x 'BEGIN;' "$SNAP/migration_005.sql" | grep -v -x 'COMMIT;' > "$SNAP/migration_005_body.sql" \
      || die "cannot prepare migration 005 body"
  fi
  if [ "$HAVE_006" = "1" ]; then
    cp "$MIGRATION_006" "$SNAP/migration_006.sql" || die "cannot copy migration 006"
    verify_pin "$SNAP/migration_006.sql" "$PIN_MIGRATION_006"
    grep -v -x 'BEGIN;' "$SNAP/migration_006.sql" | grep -v -x 'COMMIT;' > "$SNAP/migration_006_body.sql" \
      || die "cannot prepare migration 006 body"
  fi
  if [ "$HAVE_007" = "1" ]; then
    cp "$MIGRATION_007" "$SNAP/migration_007.sql" || die "cannot copy migration 007"
    verify_pin "$SNAP/migration_007.sql" "$PIN_MIGRATION_007"
    grep -v -x 'BEGIN;' "$SNAP/migration_007.sql" | grep -v -x 'COMMIT;' > "$SNAP/migration_007_body.sql" \
      || die "cannot prepare migration 007 body"
  fi
  if [ "$HAVE_008" = "1" ]; then
    cp "$MIGRATION_008" "$SNAP/migration_008.sql" || die "cannot copy migration 008"
    verify_pin "$SNAP/migration_008.sql" "$PIN_MIGRATION_008"
    grep -v -x 'BEGIN;' "$SNAP/migration_008.sql" | grep -v -x 'COMMIT;' > "$SNAP/migration_008_body.sql" \
      || die "cannot prepare migration 008 body"
  fi
  if [ "$HAVE_009" = "1" ]; then
    cp "$MIGRATION_009" "$SNAP/migration_009.sql" || die "cannot copy migration 009"
    verify_pin "$SNAP/migration_009.sql" "$PIN_MIGRATION_009"
    grep -v -x 'BEGIN;' "$SNAP/migration_009.sql" | grep -v -x 'COMMIT;' > "$SNAP/migration_009_body.sql" \
      || die "cannot prepare migration 009 body"
  fi
  if [ "$HAVE_010" = "1" ]; then
    cp "$MIGRATION_010" "$SNAP/migration_010.sql" || die "cannot copy migration 010"
    verify_pin "$SNAP/migration_010.sql" "$PIN_MIGRATION_010"
    grep -v -x 'BEGIN;' "$SNAP/migration_010.sql" | grep -v -x 'COMMIT;' > "$SNAP/migration_010_body.sql" \
      || die "cannot prepare migration 010 body"
  fi
  if [ "$HAVE_011" = "1" ]; then
    cp "$MIGRATION_011" "$SNAP/migration_011.sql" || die "cannot copy migration 011"
    verify_pin "$SNAP/migration_011.sql" "$PIN_MIGRATION_011"
    grep -v -x 'BEGIN;' "$SNAP/migration_011.sql" | grep -v -x 'COMMIT;' > "$SNAP/migration_011_body.sql" \
      || die "cannot prepare migration 011 body"
  fi
  if [ "$HAVE_012" = "1" ]; then
    cp "$MIGRATION_012" "$SNAP/migration_012.sql" || die "cannot copy migration 012"
    verify_pin "$SNAP/migration_012.sql" "$PIN_MIGRATION_012"
    grep -v -x 'BEGIN;' "$SNAP/migration_012.sql" | grep -v -x 'COMMIT;' > "$SNAP/migration_012_body.sql" \
      || die "cannot prepare migration 012 body"
  fi
  verify_trusted "$SNAP" "$SNAP/checker"
  chmod -R a-w "$SNAP"
}

psql_run() {
  "$PSQL" -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose \
    -v "rt_expected_sysid=$SYSID" -v "rt10_mode=$MODE" "$@"
}

# run_residue LOGFILE  -> 0 only if the read-only residue check confirmed clean
run_residue() {
  local -a codes
  psql_run -f "$SNAP/lib/residue_check.sql" 2>&1 | "$PY" -I -B "$SNAP/lib/redact.py" >"$1"
  codes=("${PIPESTATUS[@]}")
  [ "${codes[0]}" -eq 0 ] && [ "${codes[1]}" -eq 0 ] && grep -q 'RT10_CLEAN' "$1"
}

on_exit() {
  local rc=$?
  trap - EXIT INT TERM HUP
  if [ "$RT_ARMED" = "1" ]; then
    echo "== Final residue check (read-only, separate session)"
    if run_residue "$LOGDIR/final_residue.log"; then
      echo "Residue: none"
    else
      echo "Residue check did NOT confirm a clean database; see $LOGDIR/final_residue.log" >&2
      rc=4
    fi
  fi
  exit "$rc"
}

# Run one test file from the snapshot. Prints one summary line; sets RESULT.
run_one() {
  local file="$1" stem log rlog rc rrc state loaded="$MODE"
  local -a codes
  local files=(-f "$SNAP/lib/preamble.sql")
  stem="$(basename "$file" .sql)"
  log="$LOGDIR/$stem.log"
  rlog="$LOGDIR/$stem.residue.log"
  [ "$MODE" = "draft" ] && files+=(-f "$SNAP/migration_005_body.sql")
  if needs_006 "$file"; then
    files+=(-f "$SNAP/migration_006_body.sql")
    loaded="$MODE+006"
  fi
  if needs_007 "$file"; then
    files+=(-f "$SNAP/migration_007_body.sql")
    loaded="$loaded+007"
  fi
  if needs_008 "$file"; then
    files+=(-f "$SNAP/migration_008_body.sql")
    loaded="$loaded+008"
  fi
  if needs_009 "$file"; then
    files+=(-f "$SNAP/migration_009_body.sql")
    loaded="$loaded+009"
  fi
  if needs_010 "$file"; then
    files+=(-f "$SNAP/migration_010_body.sql")
    loaded="$loaded+010"
  fi
  if needs_011 "$file"; then
    files+=(-f "$SNAP/migration_011_body.sql")
    loaded="$loaded+011"
  fi
  if needs_012 "$file"; then
    files+=(-f "$SNAP/migration_012_body.sql")
    loaded="$loaded+012"
  fi
  files+=(-f "$SNAP/lib/fixtures.sql" -f "$file" -f "$SNAP/lib/epilogue.sql")
  psql_run "${files[@]}" 2>&1 | "$PY" -I -B "$SNAP/lib/redact.py" >"$log"
  codes=("${PIPESTATUS[@]}")
  rc=${codes[0]}
  run_residue "$rlog"
  rrc=$?
  state="$(grep -o 'ERROR:  [0-9A-Z]\{5\}' "$log" | head -1 | awk '{print $2}')"
  if [ "$rrc" -ne 0 ] || [ "${codes[1]}" -ne 0 ]; then
    RESULT="GUARD"
  elif grep -q 'rt_trip_fk' "$log" || grep -q 'ERROR:  RTGRD' "$log"; then
    RESULT="GUARD"
  elif [ "$rc" -eq 0 ] && grep -q "PASS FILE $stem\$" "$log" \
       && grep -q 'RT10_IDENTITY_OK' "$log" && grep -q 'RT10_PREAMBLE_OK' "$log" \
       && grep -q 'RT10_EPILOGUE_OK' "$log"; then
    RESULT="PASS"
  elif grep -q 'ERROR:  P0004' "$log"; then
    RESULT="FAIL"
  else
    RESULT="ERROR"
  fi
  printf '%-6s %-45s rc=%s residue=%s sqlstate=%s mode=%s\n' "$RESULT" "$stem" "$rc" \
    "$([ "$rrc" -eq 0 ] && echo clean || echo NOT-CONFIRMED)" "${state:--}" "$loaded" | tee -a "$LOGDIR/summary.txt"
}

cmd="${1:-}"
case "$cmd" in
  check)
    verify_trusted "$HERE" "$STAGE9"
    migration_status
    expand_tests "*"
    static_check "$HERE" "$STAGE9" "${TEST_FILES[@]}"
    echo "Migration 005: $([ "$MODE" = "draft" ] && echo "present and pinned (draft mode)" || echo "not present (baseline mode)")"
    echo "Migration 006: $([ "$HAVE_006" = "1" ] && echo "present and pinned (loaded after 005 for E* to K* tests only)" || echo "not present (E* to K* tests cannot run)")"
    echo "Migration 007: $([ "$HAVE_007" = "1" ] && echo "present and pinned (loaded after 006 for F* to K* tests only)" || echo "not present (F* to K* tests cannot run)")"
    echo "Migration 008: $([ "$HAVE_008" = "1" ] && echo "present and pinned (loaded after 007 for G* to K* tests only)" || echo "not present (G* to K* tests cannot run)")"
    echo "Migration 009: $([ "$HAVE_009" = "1" ] && echo "present and pinned (loaded after 008 for H* to K* tests only)" || echo "not present (H* to K* tests cannot run)")"
    echo "Migration 010: $([ "$HAVE_010" = "1" ] && echo "present and pinned (loaded after 009 for I* to K* tests only)" || echo "not present (I* to K* tests cannot run)")"
    echo "Migration 011: $([ "$HAVE_011" = "1" ] && echo "present and pinned (loaded after 010 for J* and K* tests only)" || echo "not present (J* and K* tests cannot run)")"
    echo "Migration 012: $([ "$HAVE_012" = "1" ] && echo "present and pinned (loaded after 011 for K* tests only)" || echo "not present (K* tests cannot run)")"
    echo "Local check passed: trusted files match their pins; ${#TEST_FILES[@]} test file(s) and fixtures are statically safe. No database was contacted."
    ;;

  selftest)
    [ -f "$HERE/selftest/guard_selftests.sh" ] || die "selftest/guard_selftests.sh is missing"
    exec /bin/bash "$HERE/selftest/guard_selftests.sh"
    ;;

  guard-check)
    verify_trusted "$HERE" "$STAGE9"
    migration_status
    read_identity
    connection_guard
    echo "Connection settings accepted for $PGHOST (identity pin $SYSID, mode $MODE). No connection was made."
    ;;

  run)
    pattern="${2:-*}"
    verify_trusted "$HERE" "$STAGE9"
    migration_status
    expand_tests "$pattern"
    read_identity
    connection_guard
    for f in "${TEST_FILES[@]}"; do
      if needs_006 "$f" && [ "$HAVE_006" != "1" ]; then
        die "$(basename "$f") needs migrations 005 and 006, and 006 is not present"
      fi
      if needs_007 "$f" && [ "$HAVE_007" != "1" ]; then
        die "$(basename "$f") needs migrations 005 to 007, and 007 is not present"
      fi
      if needs_008 "$f" && [ "$HAVE_008" != "1" ]; then
        die "$(basename "$f") needs migrations 005 to 008, and 008 is not present"
      fi
      if needs_009 "$f" && [ "$HAVE_009" != "1" ]; then
        die "$(basename "$f") needs migrations 005 to 009, and 009 is not present"
      fi
      if needs_010 "$f" && [ "$HAVE_010" != "1" ]; then
        die "$(basename "$f") needs migrations 005 to 010, and 010 is not present"
      fi
      if needs_011 "$f" && [ "$HAVE_011" != "1" ]; then
        die "$(basename "$f") needs migrations 005 to 011, and 011 is not present"
      fi
      if needs_012 "$f" && [ "$HAVE_012" != "1" ]; then
        die "$(basename "$f") needs migrations 005 to 012, and 012 is not present"
      fi
    done
    make_logdir run
    snapshot "${TEST_FILES[@]}"
    SNAP_TESTS=()
    for f in "${TEST_FILES[@]}"; do SNAP_TESTS+=("$SNAP/tests/$(basename "$f")"); done
    # Check exactly the snapshot copies that will be executed.
    static_check "$SNAP" "$SNAP/checker" "${SNAP_TESTS[@]}"

    trap on_exit EXIT
    trap 'exit 130' INT TERM HUP
    RT_ARMED=1

    total=0; passed=0
    for f in "${SNAP_TESTS[@]}"; do
      run_one "$f"
      total=$((total + 1))
      [ "$RESULT" = "PASS" ] && passed=$((passed + 1))
      if [ "$RESULT" = "GUARD" ]; then
        echo "A runner guard fired (or residue was not confirmed) in $(basename "$f"). Stopping the run." >&2
        exit 4
      fi
      if [ "$total" -eq 1 ] && [ "$RESULT" != "PASS" ]; then
        echo "T00 did not pass ($RESULT). Stopping: no other test was run." >&2
        echo "Review $LOGDIR/T00_mechanism_probe.log and decide explicitly." >&2
        exit 3
      fi
      if [ "$RESULT" != "PASS" ]; then
        echo "Stopping after first non-passing file." >&2
        exit 1
      fi
    done
    echo "== $passed / $total test files passed (mode $MODE). Summary: $LOGDIR/summary.txt"
    [ "$passed" -eq "$total" ] || exit 1
    ;;

  install-temp|teardown-temp)
    die "'$cmd' is disabled pending separate review: temporary installation and removal require explicit authorization. Nothing was contacted."
    ;;

  *)
    usage
    ;;
esac
