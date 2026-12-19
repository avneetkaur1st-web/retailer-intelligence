#!/bin/bash
# =============================================================================
# Stage 9 functional database test runner (ri-stage9-test ONLY).
#
#   ./run_tests.sh check            local validation only (no database)
#   ./run_tests.sh phase0           read-only preflight against the TEST project
#   ./run_tests.sh run [PATTERN]    T00 first, then tests/PATTERN.sql (default: all)
#                                   PATTERN may contain only letters, digits, _ * ?
#
# Connection (discrete libpq variables only; any other PG* variable is refused):
#   Direct:  PGHOST=db.wpqhaudrhvbulfejmvkk.supabase.co  PGUSER=postgres
#   Pooler:  PGHOST=aws-N-<region>.pooler.supabase.com   PGUSER=postgres.wpqhaudrhvbulfejmvkk
#   PGPORT=5432  PGDATABASE=postgres  PGSSLMODE=verify-full
#   PGSSLROOTCERT=<Supabase CA certificate file>
#   PGPASSFILE=<file, mode 600, ONLY lines for exactly this host:port:db:user>
# Server identity: expected_server_identity.txt holds the test project's pinned
#   system identifier (from Phase 0 check P34). "run" refuses while it is UNSET.
# Optional: PSQL=/abs/path/psql (default Homebrew libpq@17), PYTHON=/abs/path/python3
#
# Every test runs in ONE psql session and ONE transaction that always ends in
# ROLLBACK:  preamble.sql -> fixtures.sql -> <test> -> epilogue.sql
# Then lib/residue_check.sql runs in a SEPARATE read-only session after every
# test, and again on every exit path (normal end, failure, guard, Ctrl-C).
# All files are executed from a read-only snapshot copied into the log
# directory; trusted files are SHA-256 pinned below and the snapshot is
# re-verified and statically checked before anything connects.
#
# This script never creates users through the Auth Admin API and never creates
# persistent data. If T00 does not PASS the run stops.
# =============================================================================
set -u
umask 077

HERE="$(cd "$(dirname "$0")" && pwd -P)"
EXPECTED_REF="wpqhaudrhvbulfejmvkk"
FORBIDDEN_REF="fsodvvnifhnnsdkblvhf"
DIRECT_HOST="db.${EXPECTED_REF}.supabase.co"
POOLER_USER="postgres.${EXPECTED_REF}"
PSQL="${PSQL:-/opt/homebrew/opt/libpq@17/bin/psql}"
PY="${PYTHON:-/usr/bin/python3}"

# ---- SHA-256 pins of trusted (not statically checkable) files ----------------
# Update ONLY after reviewing a change to the file. A mismatch stops every command.
PIN_PREAMBLE="5758ba7a559c595d33ea133e49c06fb57d3e1d904781206c02d380d57541a61a"
PIN_EPILOGUE="2a05bb013206e94032cbf979e4753e0bb7abffebf80b0945a937ed410b90e2bf"
PIN_RESIDUE="7b0ed0e0533c074750b01e7279172ea69d35111ff472963c530be08c9b7d758c"
PIN_PHASE0="13384f5ef88b6f234711b13454be2d2facaa0e4e4d28714c5358c3132c3f4a0e"
PIN_CHECKER="b651acbb0ada334b8ee50f9bb8924341ca69c52b2f398dd9f5ec44d7ee9bb58d"
PIN_CHECKER_TESTS="c9f3ee20414dfbcd28242d29cd0bef38d6e5abe2ac21ab1269298275bdd6a52e"

TEST_NAME_RE='^[A-Z][0-9][0-9]_[A-Za-z0-9_]+\.sql$'
RT_ARMED=0
LOGDIR=""
SNAP=""
SYSID=""

die() { echo "STOP: $*" >&2; exit 2; }

usage() {
  sed -n '3,8p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
}

case "$PSQL" in /*) ;; *) die "PSQL must be an absolute path";; esac
case "$PY" in /*) ;; *) die "PYTHON must be an absolute path";; esac
[ -x "$PY" ] || die "python3 not found at $PY (set PYTHON=...)"

sha256_of() {
  "$PY" -I -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$1"
}

# verify_pin FILE EXPECTED_HASH
verify_pin() {
  local f="$1" want="$2" got
  [ -L "$f" ] && die "$f is a symlink; refusing"
  [ -f "$f" ] || die "$f is missing"
  case "$want" in __PIN_*) die "pins have not been set in run_tests.sh";; esac
  got="$(sha256_of "$f")" || die "cannot hash $f"
  [ "$got" = "$want" ] || die "$f does not match its pinned SHA-256 (got $got); review the change and update the pin"
}

# verify_trusted BASE_DIR
verify_trusted() {
  local b="$1"
  verify_pin "$b/lib/preamble.sql"                  "$PIN_PREAMBLE"
  verify_pin "$b/lib/epilogue.sql"                  "$PIN_EPILOGUE"
  verify_pin "$b/lib/residue_check.sql"             "$PIN_RESIDUE"
  verify_pin "$b/phase0/phase0_readonly_checks.sql" "$PIN_PHASE0"
  verify_pin "$b/check_sql_safety.py"               "$PIN_CHECKER"
  verify_pin "$b/test_check_sql_safety.py"          "$PIN_CHECKER_TESTS"
}

# expand_tests PATTERN  -> sets TEST_FILES (T00 first, then matches, sorted, no dups)
expand_tests() {
  local pattern="$1" f name dir_real tests_real t00
  [[ "$pattern" =~ ^[A-Za-z0-9_*?]+$ ]] \
    || die "pattern '$pattern' may contain only letters, digits, _ * ? (no paths, dots or brackets)"
  for d in "$HERE/tests" "$HERE/lib" "$HERE/phase0"; do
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
  [ "${#TEST_FILES[@]}" -ge 1 ] || die "no test files selected"
}

# static_check BASE_DIR FILE...   (checker self-tests + checker on exactly these files)
static_check() {
  local b="$1"; shift
  echo "== Static safety check"
  "$PY" -I "$b/test_check_sql_safety.py" >/dev/null 2>&1 \
    || die "checker self-tests failed; run: $PY -I $b/test_check_sql_safety.py -v"
  "$PY" -I "$b/check_sql_safety.py" "$b/lib/fixtures.sql" "$@" \
    || die "static safety check rejected at least one file"
}

connection_guard() {
  local v perm counts ok bad lc
  # Only these libpq variables may be set; anything else (PGHOSTADDR, PGOPTIONS,
  # PGSERVICE, PGSERVICEFILE, PGSYSCONFDIR, PGPASSWORD, PGSSLCERT, ...) could
  # redirect or alter the connection.
  for v in $(compgen -e | grep '^PG' || true); do
    case "$v" in
      PGHOST|PGPORT|PGUSER|PGDATABASE|PGPASSFILE|PGSSLMODE|PGSSLROOTCERT|PGCONNECT_TIMEOUT|PGAPPNAME|PGCLIENTENCODING) ;;
      *) die "environment variable $v is not allowed (it could redirect or alter the connection)";;
    esac
  done
  for v in PGHOST PGPORT PGUSER PGDATABASE PGPASSFILE PGSSLMODE PGSSLROOTCERT; do
    [ -n "${!v:-}" ] || die "$v must be set"
  done

  lc="$(printf '%s %s %s %s %s' "$PGHOST" "$PGUSER" "$PGDATABASE" "$PGPASSFILE" "$PGSSLROOTCERT" | tr 'A-Z' 'a-z')"
  case "$lc" in *"$FORBIDDEN_REF"*) die "connection settings name the LIVE project; refusing";; esac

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
  export PGAPPNAME="ri-stage9-tests"
  export PGCLIENTENCODING="UTF8"

  [ -x "$PSQL" ] || die "psql not found at $PSQL (set PSQL=...)"
  v="$("$PSQL" --version | awk '{print $NF}')"
  [ "${v%%.*}" -ge 15 ] 2>/dev/null || die "psql 15+ required (found $v)"
}

# read_identity MODE   (MODE=run requires a pinned value; MODE=phase0 allows UNSET)
read_identity() {
  local f="$HERE/expected_server_identity.txt"
  [ -L "$f" ] && die "expected_server_identity.txt must not be a symlink"
  [ -f "$f" ] || die "expected_server_identity.txt is missing"
  SYSID="$(head -n 1 "$f" | tr -d '[:space:]')"
  if [[ "$SYSID" =~ ^[0-9]{10,20}$ ]]; then
    return 0
  fi
  if [ "$1" = "phase0" ] && [ "$SYSID" = "UNSET" ]; then
    return 0
  fi
  if [ "$1" = "phase0" ]; then
    die "expected_server_identity.txt must contain UNSET or a 10-20 digit system identifier"
  fi
  die "server identity not pinned: run Phase 0, confirm P34, and write its value into expected_server_identity.txt"
}

make_logdir() {
  LOGDIR="${TMPDIR:-/tmp}"
  LOGDIR="${LOGDIR%/}/ri-stage9-$1-$(date +%Y%m%d-%H%M%S)-$$"
  mkdir -m 700 "$LOGDIR" || die "cannot create $LOGDIR"
  echo "== Logs: $LOGDIR"
}

# snapshot FILE...  -> copies trusted files, fixtures and the given tests into
# $LOGDIR/snapshot, re-verifies pins there, and makes the copy read-only.
snapshot() {
  local f
  SNAP="$LOGDIR/snapshot"
  mkdir -m 700 "$SNAP" "$SNAP/lib" "$SNAP/tests" "$SNAP/phase0" || die "cannot create snapshot"
  for f in lib/preamble.sql lib/epilogue.sql lib/residue_check.sql lib/fixtures.sql \
           phase0/phase0_readonly_checks.sql check_sql_safety.py test_check_sql_safety.py; do
    [ -L "$HERE/$f" ] && die "$f is a symlink; refusing"
    cp "$HERE/$f" "$SNAP/$f" || die "cannot copy $f"
  done
  for f in "$@"; do
    cp "$f" "$SNAP/tests/$(basename "$f")" || die "cannot copy $(basename "$f")"
  done
  verify_trusted "$SNAP"
  chmod -R a-w "$SNAP"
}

psql_run() {
  "$PSQL" -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -v "rt_expected_sysid=$SYSID" "$@"
}

# run_residue LOGFILE  -> 0 only if the read-only residue check confirmed clean
run_residue() {
  psql_run -f "$SNAP/lib/residue_check.sql" >"$1" 2>&1
  local rc=$?
  [ "$rc" -eq 0 ] && grep -q 'RT_CLEAN' "$1"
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
  local file="$1" stem log rlog rc rrc state
  stem="$(basename "$file" .sql)"
  log="$LOGDIR/$stem.log"
  rlog="$LOGDIR/$stem.residue.log"
  psql_run \
    -f "$SNAP/lib/preamble.sql" \
    -f "$SNAP/lib/fixtures.sql" \
    -f "$file" \
    -f "$SNAP/lib/epilogue.sql" >"$log" 2>&1
  rc=$?
  run_residue "$rlog"
  rrc=$?
  state="$(grep -o 'ERROR:  [0-9A-Z]\{5\}' "$log" | head -1 | awk '{print $2}')"
  if [ "$rrc" -ne 0 ]; then
    RESULT="GUARD"
  elif grep -q 'rt_trip_fk' "$log" || grep -q 'ERROR:  RTGRD' "$log"; then
    RESULT="GUARD"
  elif [ "$rc" -eq 0 ] && grep -q "PASS FILE $stem\$" "$log" \
       && grep -q 'RT_IDENTITY_OK' "$log" && grep -q 'RT_PREAMBLE_OK' "$log" \
       && grep -q 'RT_EPILOGUE_OK' "$log"; then
    RESULT="PASS"
  elif grep -q 'ERROR:  P0004' "$log"; then
    RESULT="FAIL"
  else
    RESULT="ERROR"
  fi
  printf '%-6s %-45s rc=%s residue=%s sqlstate=%s\n' "$RESULT" "$stem" "$rc" \
    "$([ "$rrc" -eq 0 ] && echo clean || echo NOT-CONFIRMED)" "${state:--}" | tee -a "$LOGDIR/summary.txt"
}

cmd="${1:-}"
case "$cmd" in
  check)
    verify_trusted "$HERE"
    expand_tests "*"
    static_check "$HERE" "${TEST_FILES[@]}"
    echo "Local check passed: trusted files match their pins; ${#TEST_FILES[@]} test file(s) and fixtures are statically safe. No database was contacted."
    ;;

  phase0)
    verify_trusted "$HERE"
    read_identity phase0
    connection_guard
    make_logdir phase0
    snapshot
    psql_run -f "$SNAP/phase0/phase0_readonly_checks.sql"
    ;;

  run)
    pattern="${2:-*}"
    verify_trusted "$HERE"
    expand_tests "$pattern"
    read_identity run
    connection_guard
    make_logdir run
    snapshot "${TEST_FILES[@]}"
    SNAP_TESTS=()
    for f in "${TEST_FILES[@]}"; do SNAP_TESTS+=("$SNAP/tests/$(basename "$f")"); done
    # Check exactly the snapshot copies that will be executed.
    static_check "$SNAP" "${SNAP_TESTS[@]}"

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
        echo "Do NOT fall back to creating users through the Auth Admin API automatically;" >&2
        echo "review $LOGDIR/T00_mechanism_probe.log and decide explicitly." >&2
        exit 3
      fi
    done
    echo "== $passed / $total test files passed. Summary: $LOGDIR/summary.txt"
    [ "$passed" -eq "$total" ] || exit 1
    ;;

  *)
    usage
    ;;
esac
