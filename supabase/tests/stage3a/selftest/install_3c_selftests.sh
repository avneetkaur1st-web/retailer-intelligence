#!/bin/bash
# Self-tests of the status, rehearse, backup and install commands of 016 (-3c), 017 (-017) and
# 018 (-018), and of run-017, regress-017, run-018 and regress-018. The parts called 017-*,
# 018-* and 019-* are the same tests for the -017, -018 and -019 commands (install-019 executes
# 005 to 012 and 019). 019-kept tests what only the -019 commands do.
# LOCAL ONLY, NEVER CONNECTS.
# Called by runner_selftests.sh. A sandbox copy of the harness runs with stand-ins for psql,
# pg_dump and pg_restore that contact nothing and write down how they were called.
# Without an argument all parts run at the same time, each in a sandbox of its own.
set -u
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
SUPABASE="$(cd "$ROOT/../.." && pwd -P)"
PY="${PYTHON:-/usr/bin/python3}"
PARTS="wastage address rehearse backup refuse fail interrupt folder source
  017-address 017-rehearse 017-backup 017-refuse 017-fail 017-interrupt 017-folder 017-source 017-attempt
  018-wastage 018-address 018-rehearse 018-backup 018-refuse 018-fail 018-interrupt 018-folder 018-source 018-attempt
  019-run 019-regress 019-states-run 019-states-regress 019-guards-run 019-guards-regress 019-changed 019-adds
  019-address 019-rehearse 019-backup 019-refuse 019-fail 019-interrupt 019-folder 019-source 019-attempt 019-kept"
if [ "$#" -eq 0 ]; then
  OUTDIR="$(mktemp -d "${TMPDIR:-/tmp}/ri-stage3c-parts.XXXXXX")" || exit 2
  trap 'rm -rf "$OUTDIR"' EXIT
  for part in $PARTS; do /bin/bash "$0" "$part" > "$OUTDIR/$part" 2>&1 & done
  wait
  unfinished=0
  for part in $PARTS; do
    grep -v '^PART-END' "$OUTDIR/$part"
    grep -q '^PART-END' "$OUTDIR/$part" || { unfinished=$((unfinished + 1)); echo "FAIL  the part $part did not finish"; }
  done
  passed="$(cat "$OUTDIR"/* | grep -c '^PASS  ')"; failed=$(($(cat "$OUTDIR"/* | grep -c '^FAIL  ') + unfinished))
  echo "== Stage 3C: $passed passed, $failed failed. No database was contacted."
  [ "$failed" -eq 0 ]; exit
fi
PART="$1"
# What differs between the three migrations. OTHER: a migration state that only this one must refuse.
V=3c; N=016; UP=3C; ATT=T03_attestation_3c; LABEL=""
BEFORE=installed; NEXT=installed3c; OTHER=""; DEFS=cacc690d06d1749a18939ae35cdab3f2
START=$'state\nstate_3c\ncatalog_fingerprint'; ENDSTATE=$'state\nstate_3c'
case "$PART" in 017-*)
  V=017; N=017; UP=017; ATT=T04_attestation_017; LABEL="017 "
  BEFORE=installed3c; NEXT=installed017; OTHER=installed; DEFS=2c14d90a69067b0d0fdfe5ca291dbbec
  START=$'state\nstate_3c\nstate_017\ncatalog_fingerprint'; ENDSTATE=$'state\nstate_3c\nstate_017';;
018-*)
  V=018; N=018; UP=018; ATT=T05_attestation_018; LABEL="018 "
  BEFORE=installed017; NEXT=installed018; OTHER="installed installed3c"; DEFS=a148b39e886a3866dd83b0479eafd089
  START=$'state\nstate_3c\nstate_017\nstate_018\ncatalog_fingerprint'; ENDSTATE=$'state\nstate_3c\nstate_017\nstate_018';;
019-*)
  V=019; N=019; UP=019; ATT=T06_attestation_019; LABEL="019 "; BEFORE=installed018; NEXT=installed019
  OTHER="installed installed3c installed017"; DEFS=f8bf71e1733efa2c9d81211ef7c2aaa2
  START=$'state\nstate_3c\nstate_017\nstate_018\nstate_019\ncatalog_fingerprint\ncatalog_fingerprint kept_019'
  ENDSTATE=$'state\nstate_3c\nstate_017\nstate_018\nstate_019\ncatalog_fingerprint\ncatalog_fingerprint kept_019';;
esac
# For the messages: what is installed, "is" or "are", "was" or "were", and what it is compared with.
WHAT=$N; IS=is; WAS=was; RANGE="013 to $N"
[ "$V" != 019 ] || { WHAT="005 to 012 and 019"; IS=are; WAS=were; RANGE="005 to 012 and 019"; }
PART="${PART#01[789]-}"
HOST="db.wpqhaudrhvbulfejmvkk.supabase.co"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/ri-stage3c-selftest.XXXXXX")" || exit 2
trap 'chmod -R u+w "$WORK"; rm -rf "$WORK"' EXIT
mkdir -p "$WORK/tmp" "$WORK/bin"
printf '%s:5432:postgres:postgres:not-a-real-password\n' "$HOST" > "$WORK/pgpass"
printf 'not a real certificate\n' > "$WORK/ca.crt"

cat > "$WORK/bin/psql" <<STUB
#!/bin/bash
W="$WORK"; V=$V; N=$N; UP=$UP; ATT=$ATT; BEFORE=$BEFORE; NEXT=$NEXT; DEFS=$DEFS
STUB
cat >> "$WORK/bin/psql" <<'STUB'
[ "${1:-}" = "--version" ] && { echo "psql (PostgreSQL) 17.4"; exit 0; }
names=""; single=0; stop=0; sysid=0; last=""
while [ "$#" -gt 0 ]; do
  case "$1" in --single-transaction) single=1;; ON_ERROR_STOP=1) stop=1;; rt_expected_sysid=7719508020808222182) sysid=1;; esac
  if [ "$1" = "-f" ]; then shift; n="$(basename "$1" .sql)"; names="$names $n"; case "$1" in */tests/*) last="$n";; esac; fi
  shift
done
names="${names# }"; echo "$names" >> "$W/sessions"; [ "$single" = 1 ] && echo "$names" >> "$W/commits"
mode="$(cat "$W/mode")"; state="${mode%%:*}"; bad="${mode#*:}"
say() { echo "NOTICE:  00000: $1"; }
err() { echo "ERROR:  $1"; exit 3; }
[ "$stop$sysid" = 11 ] || err 'XXXXX: wrong psql arguments'
ROWS=11111111111111111111111111111111; [ ! -e "$W/rows" ] || ROWS="$(cat "$W/rows")"
ran=0; grep -q install_gate_$V "$W/sessions" && ran=1
dumped=0; [ -e "$W/dumped" ] && dumped=1
# Ctrl-C reaches every program of the terminal's foreground group; this stand-in survives it.
ctrl_c() { trap '' INT; kill -INT 0; sleep 0.3; }
[ "$ran" = 1 ] && case "$bad" in ok|uncertain|no-marker|no-kept-marker|int-committed|term-committed|kept-changed-after|kept-lost-after) state=$NEXT;; left-installed) state=$NEXT;; left-partial) state=partial;; esac
case "$names" in
  state)
    [ "$bad" = wrong-server ] && err 'RTGRD: RTGRD state: connected server is NOT the pinned test project'
    [ "$ran:$bad" = 1:int-twice ] && { ctrl_c; exit 2; }
    [ "$ran:$bad" = 1:lost ] && { echo 'error: connection refused'; exit 2; }
    case "$state" in installed3c|installed017|installed018|installed019|partial) say S3A_STATE=installed;; *) say "S3A_STATE=$state";; esac; exit 0;;
  state_3c)
    case "$state" in installed) say S3C_STATE=absent;; installed3c|installed017|installed018|installed019) say S3C_STATE=installed;; *) say S3C_STATE=partial;; esac; exit 0;;
  state_017)
    case "$state:$bad" in *:partial-017) say S017_STATE=partial;; installed3c:*) say S017_STATE=absent;; *) say S017_STATE=installed;; esac; exit 0;;
  state_018)
    case "$state:$bad" in *:partial-018) say S018_STATE=partial;; installed017:*) say S018_STATE=absent;; *) say S018_STATE=installed;; esac; exit 0;;
  state_019)
    case "$state:$bad" in *:partial-019) say S019_STATE=partial;; installed018:*) say S019_STATE=absent;; *) say S019_STATE=installed;; esac; exit 0;;
  catalog_fingerprint)
    h=$DEFS
    [ "$bad" = other-definitions ] && h=0123456789abcdef0123456789abcdef
    [ "$ran:$bad" = 1:definitions-changed ] && h=ffffffffffffffffffffffffffffffff
    [ "$dumped:$bad" = 1:changed-during-dump ] && h=ffffffffffffffffffffffffffffffff
    [ "$bad" = after-016 ] && h=2c14d90a69067b0d0fdfe5ca291dbbec
    [ "$bad" = left-017 ] && { h=2c14d90a69067b0d0fdfe5ca291dbbec; ! grep -q ^preamble "$W/sessions" || h=ffffffffffffffffffffffffffffffff; }
    [ "$bad" = after-017 ] && h=a148b39e886a3866dd83b0479eafd089
    [ "$bad" = left-019 ] && grep -q ^preamble "$W/sessions" && h=ffffffffffffffffffffffffffffffff
    [ "$bad" = left-018 ] && { h=a148b39e886a3866dd83b0479eafd089; ! grep -q ^preamble "$W/sessions" || h=ffffffffffffffffffffffffffffffff; }
    # After the installation the fingerprint of everything is another one.
    [ "$ran:$state" = 1:installed019 ] && [ "$bad" != left-installed ] && h=22222222222222222222222222222222
    say "S3B_CATALOG=$h"; exit 0;;
  'catalog_fingerprint kept_019')
    d=$DEFS
    [ "$bad" = other-definitions ] && d=0123456789abcdef0123456789abcdef
    [ "$bad" = older-definitions ] && d=0123456789abcdef0123456789abcdef
    [ "$bad" = no-kept ] && err 'RTGRD: RTGRD kept-019: nothing was read'
    [ "$ran:$bad" = 1:kept-lost-after ] && { echo 'error: connection refused'; exit 2; }
    case "$ran:$dumped:$bad" in 1:*:kept-changed-after|1:*:rows-changed|0:1:rows-during-dump) ROWS=33333333333333333333333333333333;; esac
    say S3B_CATALOG=x; say "S019_KEPT=$d $ROWS"; exit 0;;
  residue_check) say 'RT_CLEAN no synthetic rows remain'; exit 0;;
  preamble*|install_gate_$V*) ;;
  *) err 'XXXXX: unexpected session';;
esac
case "$names" in preamble*) say RT_IDENTITY_OK; say 'RT_PREAMBLE_OK txid=1';; esac
[ "$bad" = refuses-nothing ] || case "$names" in
  'preamble migration_019_body epilogue') err 'P0001: 019: migration 012 must be applied first.';;
  *'migration_012_body migration_019_body migration_019_body epilogue') err 'P0001: 019: one or more Profit Report V2 objects already exist; refusing to re-apply.';;
esac
case "$names" in
  *install_gate_$V*)
    [ "$bad" = wrong-server-inside ] && err "RTGRD: RTGRD install-$V: connected server is NOT the pinned test project"
    [ "$bad" = lock ] && err '55P03: canceling statement due to lock timeout'
    say RT_INSTALL${UP}_LOCKED
    [ "$bad" = state ] && err "RTGRD: RTGRD install-$V: unexpected migration state"
    say RT_INSTALL${UP}_STATE_$BEFORE
    [ "$V" != 019 ] || say RT_INSTALL019_KEPT_NOTED
    case "$bad" in
      int-canceled) ctrl_c; err '57014: canceling statement due to user request';;
      int-between) ctrl_c; exit 3;; # psql stopped between two statements and reported no error
      server-stopped) echo 'FATAL:  57P01: terminating connection due to administrator command'; err '57P01: terminating connection due to administrator command';;
      lost-early) echo 'psql: error: connection to server was lost'; exit 2;;
    esac
    [ "$bad" = migration ] && err "P0001: $N: a check of the migration failed."
    [ "$bad" = commit-attempt ] && err '23503: insert or update on table "rt_trip_child" violates foreign key constraint "rt_trip_fk"'
    [ "$bad" = definitions ] && err "P0004: ATTEST the installed schema differs from migrations in 1 place(s)"
    [ "$bad" = no-marker ] || say "PASS FILE $ATT"
    say RT_INSTALL${UP}_FINISH_OK; say RT_INSTALL${UP}_STATE_$NEXT
    [ "$bad" = kept ] && err 'RTGRD: RTGRD install-019: an older definition or row changed during the installation'
    [ "$V" != 019 ] || [ "${bad%-undone}" = no-kept-marker ] || say RT_INSTALL019_KEPT_OK
    case "$bad" in
      commit-refused) err '23503: insert or update on table "x" violates foreign key constraint "y"';;
      lost-after-error) echo 'ERROR:  23503: something'; echo 'server closed the connection unexpectedly'; exit 3;;
      int-committed) ctrl_c;;
      term-committed) kill -TERM $PPID; sleep 0.3;;
      int-lost|int-twice) ctrl_c; echo 'server closed the connection unexpectedly'; exit 2;;
      hup-lost) kill -HUP $PPID; sleep 0.3; exit 2;;
    esac
    case "$bad" in uncertain|lost|lost-still) echo 'server closed the connection unexpectedly'; exit 2;; esac;;
  *) say "PASS FILE $last";;
esac
case "$names" in *epilogue) say RT_EPILOGUE_OK;; esac
exit 0
STUB
cat > "$WORK/bin/pg_dump" <<STUB
#!/bin/bash
W="$WORK"
STUB
cat >> "$WORK/bin/pg_dump" <<'STUB'
bad="$(cat "$W/mode")"; bad="${bad#*:}"; touch "$W/dumped"
{ env | grep -v -e '^PWD=' -e '^SHLVL=' -e '^_='; printf '%s\n' "$@"; } > "$W/dump-call"
echo 'pg_dump: reading extensions' >&2
[ "$bad" = dump-fails ] && { echo 'pg_dump: error: connection to server failed' >&2; exit 1; }
[ "$bad" = dump-warns ] && echo 'pg_dump: warning: something' >&2
for a in "$@"; do case "$a" in --file=*) echo "archive" > "${a#--file=}";; esac; done
STUB
cat > "$WORK/bin/pg_restore" <<STUB
#!/bin/bash
W="$WORK"; V=$V
STUB
cat >> "$WORK/bin/pg_restore" <<'STUB'
bad="$(cat "$W/mode")"; bad="${bad#*:}"
if [ "$1" != "--list" ]; then [ "$bad" != unreadable ]; exit; fi
for n in 'TABLE public products' 'TABLE DATA public products' 'TABLE DATA public businesses' 'TABLE DATA public sales' \
  'TABLE DATA public inventory_movements' 'TABLE DATA public product_cost_changes' 'TABLE DATA public stock_receipts' \
  'TABLE DATA auth users' 'FUNCTION public adjust_inventory_stock_v2(uuid)' 'FUNCTION public record_stock_receipt(uuid)'; do
  [ "$bad" = no-login-rows ] && [ "$n" = 'TABLE DATA auth users' ] || echo "1; 1259 1 $n postgres"
done
if [ "$V" = 3c ]; then
  [ "$bad" = has-new ] && echo '1; 1259 1 TABLE public production_runs postgres'
  exit 0
fi
for n in 'TABLE public product_recipes' 'TABLE DATA public product_recipes' 'TABLE DATA public production_runs' 'TABLE DATA public production_run_materials' \
  'TABLE DATA public production_reversals' 'FUNCTION public record_production(uuid)' 'FUNCTION public reverse_production(uuid)'; do
  [ "$bad" = no-016-rows ] && [ "$n" = 'TABLE DATA public production_runs' ] || echo "1; 1259 1 $n postgres"
done
if [ "$V" = 017 ]; then
  [ "$bad" = has-new ] && echo '1; 1259 1 TABLE public production_run_wastage postgres'
  exit 0
fi
[ "$bad" = no-017-rows ] || echo '1; 1259 1 TABLE DATA public production_run_wastage postgres'
echo '1; 1259 1 FUNCTION public record_production_v2(uuid) postgres'
if [ "$V" = 018 ]; then
  [ "$bad" = has-new ] && echo '1; 1259 1 TABLE public production_corrections postgres'
  exit 0
fi
[ "$bad" = no-018-rows ] || echo '1; 1259 1 TABLE DATA public production_corrections postgres'
echo '1; 1259 1 TABLE DATA public production_correction_materials postgres'
echo '1; 1259 1 FUNCTION public correct_production(uuid) postgres'
[ "$bad" = has-new ] && echo '1; 1259 1 TABLE public employees postgres'
[ "$bad" = has-019 ] && echo '1; 1259 1 TABLE public production_report_numbers postgres'
exit 0
STUB
chmod 700 "$WORK"/bin/*

# Starts the runner like a terminal does: a process group of its own, with the normal effect of Ctrl-C.
cat > "$WORK/terminal.py" <<'STUB'
import os, signal, sys
os.setsid()
for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP): signal.signal(s, signal.SIG_DFL)
os.execv(sys.argv[1], sys.argv[1:])
STUB

PASSED=0; FAILED=0
H="$WORK/proj/supabase/tests/stage3a"; M="$WORK/proj/supabase/migrations"
sandbox() {
  chmod -R u+w "$WORK/proj" 2>/dev/null; rm -rf "$WORK/proj" "$WORK/sessions" "$WORK/commits" "$WORK/dumped" "$WORK/dump-call" "$BK/attempt-017.txt" "$BK/attempt-018.txt" "$BK/attempt-019.txt" "$WORK/rows"
  mkdir -p "$WORK/proj/supabase/tests/stage10/lib" "$M"
  cp -R "$SUPABASE/tests/stage9" "$SUPABASE/tests/stage3a" "$SUPABASE/tests/stage3c" "$WORK/proj/supabase/tests/"
  cp "$SUPABASE/tests/stage10/lib/redact.py" "$WORK/proj/supabase/tests/stage10/lib/"
  cp "$SUPABASE"/migrations/00[24]_*.sql "$SUPABASE"/migrations/01[3-8]_*.sql "$M/"
  # Only the -019 commands may need these files; all other parts run without them.
  if [ "$V" = 019 ]; then cp "$SUPABASE"/migrations/00[5-9]_*.sql "$SUPABASE"/migrations/01[0129]_*.sql "$M/"; fi
}
ok() { if [ "$?" -eq 0 ]; then PASSED=$((PASSED + 1)); echo "PASS  $LABEL$1"; else FAILED=$((FAILED + 1)); echo "FAIL  $LABEL$1"; fi; }
finish() { echo "PART-END $LABEL$PART"; [ "$FAILED" -eq 0 ]; exit; }
# expect NAME EXIT_CODE PATTERN MODE [VAR=VALUE ...] -- ARGS...
expect() {
  local name="$1" want="$2" pattern="$3" rc; printf '%s' "$4" > "$WORK/mode"; shift 4
  local -a extra=()
  while [ "$1" != "--" ]; do extra+=("$1"); shift; done; shift
  OUT="$(cd "$WORK" && env -i PATH=/usr/bin:/bin HOME="$WORK" TMPDIR="$WORK/tmp" PSQL="$WORK/bin/psql" PYTHON="$PY" \
    PGHOST="$HOST" PGPORT=5432 PGUSER=postgres PGDATABASE=postgres PGPASSFILE="$WORK/pgpass" \
    PGSSLMODE=verify-full PGSSLROOTCERT="$WORK/ca.crt" ${extra[@]+"${extra[@]}"} "$PY" -I -B "$WORK/terminal.py" /bin/bash "$H/run_tests.sh" "$@" 2>&1)"
  rc=$?
  [ "$rc" -eq "$want" ] && printf '%s' "$OUT" | grep -q -- "$pattern" && ! printf '%s' "$OUT" | grep -q not-a-real-password
  ok "$name (exit $rc)"
}
sessions() { [ "$(cat "$WORK/sessions" 2>/dev/null)" = "$2" ]; ok "$1"; }
no_commit() { [ ! -e "$WORK/commits" ]; ok "$1"; }

YES=--i-accept-permanent-install
STEPS="install_gate_$V install_check_$V migration_${N}_body $ATT install_finish_$V install_check_$V"
AFTER="residue_check"$'\n'"$START"; AGAIN=$'\ncatalog_fingerprint'
if [ "$V" = 019 ]; then
  STEPS="install_gate_019 install_check_019 kept_019 $(printf 'migration_%s_body ' 005 006 007 008 009 010 011 012 019)$ATT install_finish_019 install_check_019 kept_019"
  AFTER="${AFTER%$'\n'*}"; AGAIN=$'\ncatalog_fingerprint\ncatalog_fingerprint kept_019'
fi

BK="$WORK/retailer-intelligence-backups"
RECORD="$BK/rehearsal-$N.txt"
POOLER="PGHOST=aws-0-eu-west-1.pooler.supabase.com PGUSER=postgres.wpqhaudrhvbulfejmvkk PGPASSFILE=$WORK/pgpass-pooler"
printf 'aws-0-eu-west-1.pooler.supabase.com:5432:postgres:postgres.wpqhaudrhvbulfejmvkk:not-a-real-password\n' > "$WORK/pgpass-pooler"
# ready  -> a passed rehearsal and a backup after it; sets B
ready() {
  sandbox; expect "${PART}_rehearsed" 0 "Recorded for install-$V" $BEFORE:rehearsal -- rehearse-$V
  sandbox; expect "${PART}_backed_up" 0 'BACKUP VERIFIED' $BEFORE:backup -- backup-$V
  B="$(printf '%s\n' "$OUT" | sed -n 's/^BACKUP VERIFIED: //p')"
}
once() { [ "$(grep -c "^install_gate_$V" "$WORK/sessions")" = 1 ]; ok "$1"; }

case "$PART" in
wastage)
  # run-017 and regress-017 (run-018 and regress-018): the new migration only inside a transaction
  # that is rolled back. P: the migration before it. TESTS: its own tests. ALL: the files of regress.
  V=017; N=017; P=016; BEFORE=installed3c; NEXT=installed017; TESTS='W0[0-6]_[a-z_]*'; ALL=68; EARLIER="absent only3a partial installed"
  if [ "$LABEL" = "018 " ]; then V=018; N=018; P=017; BEFORE=installed017; NEXT=installed018; TESTS='X0[0-6]_[a-z_]*'; ALL=75; EARLIER="$EARLIER installed3c"; fi
  sandbox; expect X01_check 0 'Local check passed: pins match and 7 test files' $BEFORE:after-$P -- check-$V
  expect X02_check_regress 0 "Local check passed: pins match and $ALL test files" $BEFORE:after-$P -- check-regress-$V
  sessions X03_nothing_connected ''
  sandbox; expect X04_run_all 0 '== 7 passed, 0 skipped, of 7' $BEFORE:after-$P -- run-$V
  [ "$(grep -c "^preamble rollback_ddl_gate_$V fixtures migration_${N}_body $TESTS epilogue\$" "$WORK/sessions")" = 7 ] \
    && [ "$(grep -c '^preamble' "$WORK/sessions")" = 7 ] && [ "$(grep -c '^residue_check$' "$WORK/sessions")" = 8 ]; ok X05_exact_sessions
  no_commit X06_never_commits
  sandbox; expect X07_regress_all 0 "== $((ALL - 1)) passed, 1 skipped, of $ALL" $BEFORE:after-$P -- regress-$V
  [ "$(grep -c "^preamble rollback_ddl_gate_$V fixtures migration_${N}_body [A-Z][0-9][0-9]_[A-Za-z0-9_]* epilogue\$" "$WORK/sessions")" = $((ALL - 1)) ] \
    && [ "$(grep -c '^preamble' "$WORK/sessions")" = $((ALL - 1)) ] && [ "$(grep -c '_body K0' "$WORK/sessions")" = 8 ]; ok X08_exact_sessions
  no_commit X09_never_commits
  for c in run-$V regress-$V; do
    for st in $EARLIER; do
      sandbox; expect "X10_${c}_refuses_$st" 2 'STOP: ' "$st:after-$P" -- "$c"
      ! grep -q preamble "$WORK/sessions"; ok "X11_nothing_executed_${c}_$st"
    done
    sandbox; expect "X12_other_definitions_$c" 2 "not the ones that $P left behind" $BEFORE:other-definitions -- "$c"
    ! grep -q preamble "$WORK/sessions"; ok "X13_nothing_executed_$c"
    sandbox; expect "X14_live_host_$c" 2 'LIVE project' $BEFORE:after-$P PGHOST=db.fsodvvnifhnnsdkblvhf.supabase.co -- "$c"
    for f in "$M/$N"_*.sql "$H/support/rollback_ddl_gate_$V.sql"; do
      sandbox; printf -- '-- changed\n' >> "$f"; expect "X15_changed_$(basename "$f" .sql)_$c" 2 'does not match its pinned SHA-256' $BEFORE:after-$P -- "$c"
    done
    sessions "X16_nothing_connected_$c" ''
  done
  sandbox; expect X17_definitions_left_behind 4 'A guard fired' $BEFORE:left-$N -- run-$V
  sandbox; expect X18_unknown_test 2 'no Stage 3C tests match' $BEFORE:after-$P -- run-$V W99_missing
  if [ "$V" = 017 ]; then
    # The commands of 016 do not touch 017.
    sandbox; rm "$M"/017_*.sql "$H"/support/*_017.*; expect X19_run_3c_without_017 0 '== 8 passed' installed3c:none -- run-3c
    ! grep -q 017 "$WORK/sessions"; ok X20_016_commands_never_apply_017
  else
    sandbox; expect X21_older_tests_of_017 0 '== 8 passed' installed017:after-017 -- regress-018 'W0*'
    [ "$(grep -c 'migration_018_body W0' "$WORK/sessions")" = 7 ]; ok X22_tests_of_017_run_on_018
    # The commands of 017 do not touch 018.
    sandbox; rm "$M"/018_*.sql "$H"/support/*_018.*; expect X19_run_017_without_018 0 '== 7 passed' installed3c:after-016 -- run-017
    ! grep -q 018 "$WORK/sessions"; ok X20_017_commands_never_apply_018
  fi
  finish;;

run|regress|states-run|states-regress|guards-run|guards-regress|changed|adds)
  # run-019 and regress-019: Stage 10 and 019 only inside a transaction that is rolled back.
  TEN="$(printf 'migration_%s_body ' 005 006 007 008 009 010 011 012)"
  BEGINNING="preamble rollback_ddl_gate_019 ${TEN}fixtures migration_019_body"
  if [ "$PART" = run ]; then
  sandbox; expect Y01_check 0 'Local check passed: pins match and 8 test files' installed018:none -- check-019
  expect Y02_check_regress 0 'Local check passed: pins match and 82 test files' installed018:none -- check-regress-019
  sessions Y03_nothing_connected ''
  sandbox; expect Y04_run_all 0 '== 10 passed, 0 skipped, of 10' installed018:none -- run-019
  [ "$(grep -c "^$BEGINNING Y0[0-7]_[a-z0-9_]* epilogue\$" "$WORK/sessions")" = 8 ] && [ "$(grep -c '^preamble' "$WORK/sessions")" = 10 ] \
    && [ "$(grep -c -x "preamble migration_019_body epilogue" "$WORK/sessions")" = 1 ] \
    && [ "$(grep -c -x "preamble rollback_ddl_gate_019 ${TEN}migration_019_body migration_019_body epilogue" "$WORK/sessions")" = 1 ] \
    && [ "$(grep -c '^residue_check$' "$WORK/sessions")" = 11 ]; ok Y05_exact_sessions
  no_commit Y06_never_commits
  sandbox; expect Y07_a_missing_refusal_is_noticed 1 'FAIL   R09_019_without_012' installed018:refuses-nothing -- run-019
  finish; fi
  if [ "$PART" = regress ]; then
  sandbox; expect Y08_regress 0 '== 8 passed, 0 skipped, of 8' installed018:none -- regress-019 'X0*'
  [ "$(grep -c "^$BEGINNING [TX]0[0-6]_[A-Za-z0-9_]* epilogue\$" "$WORK/sessions")" = 8 ] && [ "$(grep -c '^preamble' "$WORK/sessions")" = 8 ]; ok Y09_exact_sessions
  no_commit Y10_never_commits
  finish; fi
  case "$PART" in states-*|guards-*)
    c="run-019 Y01*"; [ "${PART#*-}" = run ] || c="regress-019 X01*"
    n="${c%% *}"
    if [ "${PART%-*}" = states ]; then
    sandbox; expect "Y11_${n}_after_installation" 0 ', 0 skipped' installed019:none -- $c
    ! grep -q -e migration_ -e rollback_ddl "$WORK/sessions" && grep -q '^preamble fixtures .* epilogue$' "$WORK/sessions"; ok "Y12_not_applied_again_$n"
    for st in absent only3a partial installed installed3c installed017; do
      sandbox; expect "Y13_${n}_refuses_$st" 2 'STOP: ' "$st:none" -- $c
      ! grep -q preamble "$WORK/sessions"; ok "Y14_nothing_executed_${n}_$st"
    done
    finish; fi
    sandbox; expect "Y15_partial_$n" 2 'only partly installed' installed018:partial-019 -- $c
    ! grep -q preamble "$WORK/sessions"; ok "Y16_nothing_executed_$n"
    sandbox; expect "Y17_other_definitions_$n" 2 'not the ones that 018 left behind' installed018:other-definitions -- $c
    ! grep -q preamble "$WORK/sessions"; ok "Y18_nothing_executed_$n"
    sandbox; expect "Y19_live_host_$n" 2 'LIVE project' installed018:none PGHOST=db.fsodvvnifhnnsdkblvhf.supabase.co -- $c
    sessions "Y20_nothing_connected_$n" ''
    finish;;
  esac
  if [ "$PART" = changed ]; then
  sandbox    # the list below names the copied files
  for f in "$M"/00[5-9]_*.sql "$M"/01[0129]_*.sql "$H/support/rollback_ddl_gate_019.sql" "$H/support/state_019.sql"; do
    sandbox; printf -- '-- changed\n' >> "$f"; expect "Y21_changed_$(basename "$f" .sql)" 2 'does not match its pinned SHA-256\|must end with its' installed018:none -- run-019
  done
  sessions Y22_nothing_connected ''
  sandbox; expect Y23_definitions_left_behind 4 'A guard fired' installed018:left-019 -- run-019
  finish; fi
  sandbox
  # 019 changes no saved row and replaces nothing: comments and function bodies left out, it only creates.
  cat > "$WORK/only_adds.py" <<'PYEOF'
import re, sys
sql = re.sub(r"--[^\n]*", "", open(sys.argv[1]).read())
top = re.sub(r"(\$\w*\$).*?\1", "", sql, flags=re.S)
new = r"public\.(production_report_counters|production_report_numbers|number_production_event|get_report_watermark_v2|get_production_cost_breakdown)\b"
allowed = [r"BEGIN$", r"COMMIT$", r"SET LOCAL lock_timeout", r"DO$", r"LOCK TABLE", r"CREATE TABLE " + new, r"CREATE FUNCTION " + new,
  r"ALTER (TABLE|FUNCTION) " + new, r"CREATE (UNIQUE )?INDEX \w+\s+ON " + new, r"INSERT INTO " + new, r"(REVOKE|GRANT) [A-Z]+ ON (TABLE|FUNCTION) " + new,
  r"CREATE TRIGGER trg_(prevent|number)_\w+\s+(BEFORE|AFTER INSERT ON public\.production_(runs|corrections|reversals))"]
bad = [s for s in (x.strip() for x in top.split(";")) if s and not any(re.match(a, s) for a in allowed)]
writes = [t for t in re.findall(r"\b(?:INSERT INTO|UPDATE|DELETE FROM|TRUNCATE)\s+(public\.\w+)", sql) if not re.match(new, t)]
print(bad, writes); sys.exit(bool(bad or writes))
PYEOF
  "$PY" -I -B "$WORK/only_adds.py" "$M"/019_*.sql; ok Y26_019_only_adds
  for line in 'UPDATE public.production_runs SET note = NULL;' 'CREATE OR REPLACE FUNCTION public.record_sale() RETURNS void LANGUAGE sql AS $$ $$;' 'ALTER TABLE public.production_runs ADD COLUMN x int;'; do
    { cat "$M"/019_*.sql; echo "$line"; } > "$WORK/changed.sql"; ! "$PY" -I -B "$WORK/only_adds.py" "$WORK/changed.sql" >/dev/null; ok "Y27_noticed_${line%% *}"
  done
  # The rollback gate locks everything that 019 locks, and each table that Stage 10 points to.
  missing=0
  for t in production_runs production_corrections production_reversals $(cat "$M"/00[5-9]_*.sql "$M"/01[0129]_*.sql | grep -o -E 'REFERENCES public\.(profiles|businesses|products|sales)' | sed 's/.*\.//' | sort -u); do
    grep -q "^LOCK TABLE ONLY public.$t IN SHARE ROW EXCLUSIVE MODE NOWAIT;" "$H/support/rollback_ddl_gate_019.sql" || missing=1
  done; [ "$missing" = 0 ]; ok Y28_gate_locks_everything
  # The pins of 005 to 012 are the ones of the Stage 10 runner.
  missing=0; while IFS='|' read -r n f p; do grep -q "^PIN_MIGRATION_$n=\"$p\"" "$SUPABASE/tests/stage10/run_tests.sh" || missing=1
  done < <(grep -o -E '0[01][0-9]\|0[0-9a-z_]*\.sql\|[0-9a-f]{64}' "$H/run_tests.sh"); [ "$missing" = 0 ]; ok Y29_same_pins_as_stage_10
  finish;;

address)
  sandbox; expect Q01_status 0 "Migration state: $BEFORE. Definitions: $DEFS" $BEFORE:ok -- status-$V
  sessions Q02_status_only_reads "$START"
  sandbox; expect Q03_status_after_install 0 "Migration state: $NEXT" $NEXT:none -- status-$V
  ready
  for c in status-$V rehearse-$V backup-$V install-$V; do
    args="$c"; [ "$c" = install-$V ] && args="$c $YES $B"
    sandbox
    expect "Q04_live_host_$c" 2 'LIVE project' $BEFORE:ok PGHOST=db.fsodvvnifhnnsdkblvhf.supabase.co -- $args
    expect "Q05_live_user_$c" 2 'LIVE project' $BEFORE:ok PGUSER=postgres.fsodvvnifhnnsdkblvhf -- $args
    expect "Q06_pooler_$c" 2 "$c needs PGHOST=db.wpqhaudrhvbulfejmvkk" $BEFORE:ok $POOLER -- $args
    expect "Q07_other_host_$c" 2 'PGHOST must be exactly' $BEFORE:ok PGHOST=localhost -- $args
    sessions "Q08_nothing_connected_$c" ''; [ ! -e "$WORK/dumped" ]; ok "Q09_nothing_dumped_$c"
  done
  [ "$V" = 3c ] || finish    # the parts 017-attempt and 018-attempt test run-017 and run-018 after the installation
  # run-3c before and after the installation
  sandbox; expect W01_before 0 'PASS' installed:none -- run-3c K01_recipes
  grep -q 'preamble rollback_ddl_gate_3c fixtures migration_016_body K01_recipes epilogue' "$WORK/sessions"; ok W02_016_in_the_transaction
  sandbox; expect W03_after 0 'PASS' installed3c:none -- run-3c K01_recipes
  grep -q 'preamble fixtures K01_recipes epilogue' "$WORK/sessions" && ! grep -q migration_016 "$WORK/sessions"; ok W04_016_not_applied_again
  finish;;

rehearse)
sandbox; expect S01_rehearsal 0 "REHEARSAL PASSED and rolled back. NOTHING WAS INSTALLED: $WHAT $IS still absent" $BEFORE:rehearsal -- rehearse-$V
sessions S02_rehearsal_sessions "$START"$'\ncatalog_fingerprint\n'"preamble $STEPS epilogue"$'\n'"$AFTER$AGAIN"
no_commit S03_rehearsal_never_commits
grep -q '^passed [0-9]*$' "$RECORD" && grep -q "^definitions $DEFS\$" "$RECORD"; ok S14_passed_rehearsal_is_recorded
for f in support/install_gate_$V.sql support/install_check_$V.sql support/install_finish_$V.sql support/state_$V.sql support/attestation_$V.py; do
  sandbox; printf '\n' >> "$H/$f"; expect "S04_changed_$(basename "$f")" 2 'does not match its pinned SHA-256' $BEFORE:rehearsal -- rehearse-$V
  sessions S04_nothing_connected ''
done
sandbox; sed -i.bak "s/lock_timeout = '5s'/lock_timeout = '50s'/" "$M/$N"_*.sql
expect S05_changed_migration 2 'does not match its pinned SHA-256' $BEFORE:rehearsal -- rehearse-$V
sessions S06_nothing_connected ''
for st in absent only3a partial $OTHER $NEXT; do
  sandbox; expect "S07_refuses_$st" 2 "needs the state $BEFORE .*nothing was changed" $st:none -- rehearse-$V
  ! grep -q install_gate "$WORK/sessions"; ok S07_nothing_executed
done
sandbox; expect S08_other_definitions 2 "not the ones that $N was tested on" $BEFORE:other-definitions -- rehearse-$V
sandbox; expect S09_wrong_server 2 'cannot confirm the test project' $BEFORE:wrong-server -- rehearse-$V
sessions S10_wrong_server_only_read state
for c in wrong-server-inside lock state migration definitions; do
  mkdir -p "$BK"; echo 'passed 1' > "$RECORD"
  sandbox; expect "S11_$c" 1 'REHEARSAL FAILED .*rolled back' $BEFORE:$c -- rehearse-$V; no_commit "S11_${c}_no_commit"
  [ ! -e "$RECORD" ]; ok "S15_${c}_removes_the_old_record"
done
sandbox; expect S12_commit_attempt 4 'something tried to COMMIT' $BEFORE:commit-attempt -- rehearse-$V
for c in left-installed left-partial definitions-changed lost; do
  sandbox; expect "S13_$c" 4 'REHEARSAL NOT CONFIRMED' $BEFORE:$c -- rehearse-$V
  [ ! -e "$RECORD" ]; ok "S16_${c}_not_recorded"
done
finish;;

backup)
sandbox; expect U01_backup 0 'BACKUP VERIFIED' $BEFORE:backup -- backup-$V
B="$(printf '%s\n' "$OUT" | sed -n 's/^BACKUP VERIFIED: //p')"
sessions U02_backup_only_reads "$START"$'\n'"$START"; no_commit U03_backup_never_commits
grep -q "^--dbname=host=$HOST port=5432 dbname=postgres user=postgres sslmode=verify-full " "$WORK/dump-call" \
  && ! grep -q '^PG' "$WORK/dump-call" && ! grep -q not-a-real-password "$WORK/dump-call"; ok U04_target_is_fixed
EXTRA=""; [ "$V" = 3c ] || EXTRA=no-016-rows; case "$V" in 018|019) EXTRA="$EXTRA no-017-rows";; esac; [ "$V" != 019 ] || EXTRA="$EXTRA no-018-rows has-019 rows-during-dump"
for c in dump-fails dump-warns changed-during-dump unreadable no-login-rows has-new $EXTRA; do
  sandbox; sleep 1; expect "U07_$c" 1 'BACKUP NOT COMPLETE' $BEFORE:$c -- backup-$V
  [ ! -e "$(ls -dt "$WORK"/retailer-intelligence-backups/* | head -n 1)/VERIFIED.txt" ]; ok "U07_${c}_not_verified"
done
sandbox; expect U08_refuses_installed 2 "needs the state $BEFORE" $NEXT:none -- backup-$V
sandbox; mkdir "$WORK/.git"; expect U09_git_folder 2 'inside a Git repository' $BEFORE:backup -- backup-$V
sessions U10_nothing_connected ''; rmdir "$WORK/.git"
chmod 777 "$BK"; expect U11_folder_open_to_others 2 'can be changed by others' $BEFORE:backup -- backup-$V
sessions U12_nothing_connected ''; chmod 700 "$BK"
mv "$BK" "$WORK/elsewhere"; ln -s "$WORK/elsewhere" "$BK"; expect U13_folder_is_a_link 2 'cannot use' $BEFORE:backup -- backup-$V
sessions U14_nothing_connected ''
finish;;

refuse)
ready
sandbox; expect V01_without_flag 2 'needs --i-accept-permanent-install' $BEFORE:ok -- install-$V
expect V02_without_backup 2 'needs --i-accept-permanent-install and the folder' $BEFORE:ok -- install-$V $YES
expect V03_no_such_backup 2 'does not exist' $BEFORE:ok -- install-$V $YES "$BK/none"
bad_backup() { chmod -R u+w "$BK/copy" 2>/dev/null; rm -rf "$BK/copy"; cp -R "$B" "$BK/copy"; chmod -R u+w "$BK/copy"; }
bad_backup; rm "$BK/copy/VERIFIED.txt"; expect V04_unverified 2 'not verified' $BEFORE:ok -- install-$V $YES "$BK/copy"
bad_backup; echo x >> "$BK/copy/ri-stage9-test-before-$N.dump"; expect V05_changed_dump 2 'does not match its VERIFIED' $BEFORE:ok -- install-$V $YES "$BK/copy"
bad_backup; sed -i.bak "s/^started .*/started $(($(date +%s) - 3700))/" "$BK/copy/VERIFIED.txt"; expect V06_old_backup 2 'older than 60 minutes' $BEFORE:ok -- install-$V $YES "$BK/copy"
bad_backup; expect V07_good_copy_reaches_the_server 2 'cannot confirm the test project' $BEFORE:wrong-server -- install-$V $YES "$BK/copy"
rm -f "$WORK/sessions"
cp -p "$RECORD" "$WORK/record"
rm "$RECORD"; expect V17_no_rehearsal 2 'no passed rehearsal is recorded' $BEFORE:ok -- install-$V $YES "$B"
for k in project server definitions files runner; do
  sed "s/^$k .*/$k other/" "$WORK/record" > "$RECORD"; expect "V18_rehearsal_of_other_$k" 2 'was for other files or definitions' $BEFORE:ok -- install-$V $YES "$B"
done
sed "s/^passed .*/passed $(($(date +%s) + 60))/" "$WORK/record" > "$RECORD"; expect V19_backup_before_the_rehearsal 2 'older than the last passed rehearsal' $BEFORE:ok -- install-$V $YES "$B"
cp -p "$WORK/record" "$RECORD"; printf '\n# changed\n' >> "$H/run_tests.sh"; expect V20_runner_changed_since 2 'was for other files or definitions' $BEFORE:ok -- install-$V $YES "$B"
sessions V08_nothing_connected ''
for st in absent only3a partial $OTHER $NEXT; do
  sandbox; expect "V09_refuses_$st" 2 "needs the state $BEFORE" $st:none -- install-$V $YES "$B"; no_commit "V09_${st}_no_commit"
done
sandbox; expect V10_other_definitions 2 "not the ones that $N was tested on" $BEFORE:other-definitions -- install-$V $YES "$B"
# The rehearsal and the installation share this check; install-$V already refuses the changed runner.
sandbox; sed -i.bak -e 's/^PIN_MIGRATION_'$N'_BODY="./PIN_MIGRATION_'$N'_BODY="x/' -e 's/^MIGRATION_'$N'_BODIES="005|./MIGRATION_'$N'_BODIES="005|x/' "$H/run_tests.sh"
expect V11_other_executed_text 2 'was for other files' $BEFORE:ok -- install-$V $YES "$B"; no_commit V11_no_commit
expect V21_other_executed_text_rehearsal 2 "migration_$([ "$V" = 019 ] && echo 005 || echo "$N")_body.sql does not match" $BEFORE:ok -- rehearse-$V
finish;;

fail)
ready
for c in wrong-server-inside lock state migration definitions commit-refused; do
  sandbox; expect "V12_$c" 1 "$WHAT $WAS NOT installed .*rolled back; the state is still $BEFORE" $BEFORE:$c -- install-$V $YES "$B"; once "V12_${c}_once"
done
for c in uncertain no-marker left-partial lost lost-still lost-early lost-after-error server-stopped; do
  sandbox; expect "V13_$c" 1 'NOT CONFIRMED — DO NOT RETRY.*Do not retry' $BEFORE:$c -- install-$V $YES "$B"
  once "V13_${c}_once"; ! printf '%s' "$OUT" | grep -q -e 'NOT installed' -e 'before trying again'; ok "V13_${c}_claims_no_undo"
done
sandbox; expect V14_installed 0 "Installed $WHAT permanently; the installed definitions match $RANGE" $BEFORE:ok -- install-$V $YES "$B"
sessions V15_install_sessions "$START"$'\n'"$STEPS"$'\n'"$ENDSTATE"
[ "$(cat "$WORK/commits")" = "$STEPS" ]; ok V16_one_transaction
finish;;

interrupt)
ready
# summary NAME PATTERN  -> the last run also left its result in summary.txt, for a closed terminal
summary() { grep -q -- "$2" "$(ls -dt "$WORK"/tmp/ri-stage3a-run-* | head -n 1)/summary.txt"; ok "$1"; }
sandbox; expect Y01_canceled 1 'NOT installed (psql 3) (the command was interrupted): PostgreSQL reported an error and rolled back' $BEFORE:int-canceled -- install-$V $YES "$B"
once Y02_once
for c in int-between int-lost int-twice hup-lost; do
  sandbox; expect "Y03_$c" 1 'NOT CONFIRMED — DO NOT RETRY.*the command was interrupted' $BEFORE:$c -- install-$V $YES "$B"
  once "Y04_${c}_once"; ! printf '%s' "$OUT" | grep -q 'NOT installed'; ok "Y05_${c}_claims_no_undo"; summary "Y06_${c}_summary" 'DO NOT RETRY'
  tail -n 1 "$WORK/sessions" | grep -q '^state'; ok "Y07_${c}_state_read_afterwards"
done
for c in int-committed term-committed; do
  sandbox; expect "Y08_$c" 0 "Installed $WHAT permanently (the command was interrupted)" $BEFORE:$c -- install-$V $YES "$B"; once "Y09_${c}_once"
done
finish;;

folder)
ready
refused() { expect "$1" 2 "$2" $BEFORE:ok -- install-$V $YES "$3"; }
sandbox
mkdir "$B/.git"; refused Z01_git_folder 'inside a Git repository' "$B"; rmdir "$B/.git"
echo 'gitdir: /x' > "$WORK/.git"; refused Z02_git_worktree_above 'inside a Git repository' "$B"; rm "$WORK/.git"
mkdir "$WORK/objects" "$WORK/refs"; touch "$WORK/HEAD"; refused Z03_bare_repository_above 'inside a Git repository' "$B"; rm -r "$WORK/objects" "$WORK/refs" "$WORK/HEAD"
for m in 750 705 711; do chmod $m "$B"; refused "Z04_mode_$m" 'not private' "$B"; done; chmod 700 "$B"
if [ "$(uname)" = Darwin ]; then
  chmod +a 'everyone allow list' "$B"; refused Z05_access_list 'not private' "$B"; chmod -N "$B"
fi
D="$B/ri-stage9-test-before-$N.dump"
chmod 444 "$D"; refused Z06_open_dump 'files are not private' "$B"; chmod 400 "$D"
chmod 444 "$B/VERIFIED.txt"; refused Z07_open_verified 'files are not private' "$B"; chmod 400 "$B/VERIFIED.txt"
mv "$D" "$WORK/d"; ln -s "$WORK/d" "$D"; refused Z08_dump_is_a_link 'files are not private' "$B"; rm "$D"; mv "$WORK/d" "$D"
cp -Rp "$B" "$WORK/other"; refused Z09_other_place 'directly inside' "$WORK/other"
ln -s "$B" "$BK/link"; refused Z10_folder_is_a_link 'does not exist' "$BK/link"
chmod 777 "$BK"; refused Z11_parent_open_to_others 'can be changed by others' "$B"; chmod 700 "$BK"
chmod 644 "$RECORD"; refused Z12_open_rehearsal_record 'no passed rehearsal' "$B"; chmod 600 "$RECORD"
sessions Z13_nothing_connected ''
expect Z14_restored_folder_is_accepted 0 "Installed $WHAT permanently" $BEFORE:ok -- install-$V $YES "$B"
finish;;

attempt)
# install-017 or install-018 can be started only once, unless PostgreSQL itself reported that it failed.
MARK="$BK/attempt-$N.txt"
refuses() { # NAME  -> all three commands refuse without connecting; status still works
  local c
  for c in rehearse-$V backup-$V "install-$V $YES $B"; do
    rm -f "$WORK/sessions"; expect "${1}_${c%% *}_refuses" 2 'was already started .*Do not retry' $BEFORE:ok -- $c
    sessions "${1}_${c%% *}_nothing_connected" ''
  done
  expect "${1}_status_works" 0 "Migration state: $BEFORE" $BEFORE:ok -- status-$V
}
ready
sandbox; expect O01_failed 1 'NOT installed' $BEFORE:migration -- install-$V $YES "$B"; [ ! -e "$MARK" ]; ok O02_known_failure_leaves_no_mark
for c in uncertain lost left-partial int-lost; do
  sandbox; expect "O03_$c" 1 'NOT CONFIRMED' $BEFORE:$c -- install-$V $YES "$B"
  grep -q '^started [0-9]*$' "$MARK" && grep -q '^NOT CONFIRMED' "$MARK"; ok "O04_${c}_mark_stays"
done
refuses O05_after_uncertain
sandbox; echo 'started 1' > "$MARK"; refuses O06_after_a_crash
sandbox; ln -s "$WORK/none" "$MARK"; refuses O07_mark_is_a_link
sandbox; expect O08_installed 0 "Installed $WHAT permanently" $BEFORE:ok -- install-$V $YES "$B"
grep -q "^Installed $WHAT permanently" "$MARK"; ok O09_success_is_recorded
refuses O10_after_success
# The checks after the installation: the migration is there and is not applied again.
own=W01_production_wastage; case "$V" in 018) own=X01_correct_production;; 019) own=Y01_sequences;; esac
for c in "run-$V $own" "regress-$V K04_reversal" "regress-$V A01*"; do
  sandbox; expect "O11_${c%% *}_after" 0 ', 0 skipped' $NEXT:none -- $c
  ! grep -q -e migration_ -e rollback_ddl "$WORK/sessions" && grep -q '^preamble fixtures .* epilogue$' "$WORK/sessions"; ok O12_not_applied_again; no_commit O13_no_commit
done
for c in status-$V rehearse-$V backup-$V "install-$V $YES $B" run-$V regress-$V; do
  sandbox; want=2; text='STOP: '; [ "$c" = status-$V ] && { want=0; text='state: partial'; }
  expect "O14_partial_${c%% *}" $want "$text" $BEFORE:partial-$V -- $c; ! grep -q -e preamble -e install_gate "$WORK/sessions"; ok "O15_nothing_executed_${c%% *}"
done
finish;;

kept)
# Only install-019: every older definition and row must stay the same.
sandbox; expect N01_status 0 'definitions '"$DEFS"' (the same as after 018), rows 1111' $BEFORE:ok -- status-019
sandbox; expect N02_status_notices_another_definition 0 'NOT the same as after 018' $BEFORE:older-definitions -- status-019
ready
grep -q "^kept $DEFS 11111111111111111111111111111111\$" "$B/VERIFIED.txt"; ok N03_backup_records_both_values
for c in rehearse-019 backup-019 "install-019 $YES $B"; do
  sandbox; expect "N04_older_definitions_${c%% *}" 2 'not the ones that 018 left behind; nothing was changed' $BEFORE:older-definitions -- $c
  ! grep -q install_gate "$WORK/sessions" && [ ! -e "$WORK/dumped" ]; ok "N05_nothing_executed_${c%% *}"
  sandbox; expect "N06_cannot_be_read_${c%% *}" 2 'cannot read the older definitions and rows; nothing was executed' $BEFORE:no-kept -- $c
  ! grep -q install_gate "$WORK/sessions" && [ ! -e "$WORK/dumped" ]; ok "N07_nothing_executed_${c%% *}"
done
sandbox; echo 44444444444444444444444444444444 > "$WORK/rows"
expect N08_a_row_changed_after_the_backup 2 'changed after the backup; nothing was changed' $BEFORE:ok -- install-019 $YES "$B"; no_commit N09_no_commit
[ ! -e "$BK/attempt-019.txt" ]; ok N10_not_recorded_as_started
cp -Rp "$B" "$BK/copy"; chmod u+w "$BK/copy/VERIFIED.txt"; sed -i.bak '/^kept /d' "$BK/copy/VERIFIED.txt"
sandbox; expect N11_backup_without_these_values 2 'changed after the backup' $BEFORE:ok -- install-019 $YES "$BK/copy"; no_commit N12_no_commit
sandbox; expect N13_changed_inside 1 'were NOT installed .*rolled back' $BEFORE:kept -- install-019 $YES "$B"; once N14_once
sandbox; expect N15_not_compared_inside 1 'NOT CONFIRMED — DO NOT RETRY' $BEFORE:no-kept-marker -- install-019 $YES "$B"; once N16_once
for c in kept-changed-after kept-lost-after; do
  sandbox; expect "N17_$c" 1 'INSTALLED, BUT THE LAST CHECK DID NOT PASS — DO NOT RETRY' $BEFORE:$c -- install-019 $YES "$B"; once "N18_${c}_once"
  grep -q '^INSTALLED, BUT' "$BK/attempt-019.txt"; ok "N19_${c}_is_recorded"
done
sandbox; expect N20_new_fingerprint_is_reported 0 "Definitions now: 22222222222222222222222222222222. All older definitions and rows are unchanged ($DEFS 1111" $BEFORE:ok -- install-019 $YES "$B"
grep -q 'Definitions now: 22222222222222222222222222222222' "$BK/attempt-019.txt"; ok N21_and_recorded
sandbox; expect N22_rehearsal_changes_a_row 4 'REHEARSAL NOT CONFIRMED' $BEFORE:rows-changed -- rehearse-019; [ ! -e "$RECORD" ]; ok N23_not_recorded
sandbox; expect N24_rehearsal_without_the_comparison 4 'REHEARSAL INCOMPLETE' $BEFORE:no-kept-marker-undone -- rehearse-019; [ ! -e "$RECORD" ]; ok N25_not_recorded
# 013 to 018 are never executed, not even when the list of the runner names one of them.
! grep -h -q -E 'migration_01[3-8]' "$WORK/sessions"; ok N26_older_migrations_are_not_executed
sandbox; sed -i.bak 's/^MIGRATION_019_BODIES="005|/MIGRATION_019_BODIES="018|/' "$H/run_tests.sh"
expect N27_older_migration_in_the_list 2 'STOP: ' $BEFORE:rehearsal -- rehearse-019; ! grep -q install_gate "$WORK/sessions" 2>/dev/null; ok N28_nothing_executed
for f in "$M"/01[3-8]_*.sql "$H/support/kept_019.sql"; do
  n="$(basename "$f")"; sandbox; printf '\n' >> "$f"; expect "N29_changed_$n" 2 'does not match its pinned SHA-256' $BEFORE:rehearsal -- rehearse-019; sessions "N30_nothing_connected_$n" ''
done
finish;;

source) ;;
*) echo "unknown part $PART" >&2; exit 2;;
esac

# Source-level checks of the SQL of install-3c, install-017 and install-018. They do not replace a run on PostgreSQL.
G="$ROOT/support/install_gate_$V.sql"; K="$ROOT/support/install_check_$V.sql"; E="$ROOT/support/install_finish_$V.sql"; T="$ROOT/support/state_$V.sql"
# part FILE FROM TO  -> the lines from the first FROM to the first TO after it
part() { awk -v from="$2" -v to="$3" 'index($0, from) { on = 1 } on { print } on && index($0, to) { exit }' "$1"; }
older="$(part "$ROOT/support/state.sql" "a.attname IN ('cost_revision'" 'INTO v_found_015;')"
[ -n "$older" ] && [ "$(part "$K" "a.attname IN ('cost_revision'" 'INTO v_found_015;')" = "$older" ]; ok X01_older_counts_equal_state_sql
newer="$(part "$ROOT/support/state_3c.sql" "c.relname IN ('product_recipes'" 'INTO v_found_016;')"
[ -n "$newer" ] && [ "$(part "$K" "c.relname IN ('product_recipes'" 'INTO v_found_016;')" = "$newer" ]; ok X02_016_counts_equal
if [ "$V" != 3c ]; then
  T017="$ROOT/support/state_017.sql"
  newer="$(part "$T017" "c.relname IN ('production_run_wastage'" 'INTO v_found_017;')"
  [ -n "$newer" ] && [ "$(part "$K" "c.relname IN ('production_run_wastage'" 'INTO v_found_017;')" = "$newer" ]; ok X02_017_counts_equal
fi
if [ "$V" = 018 ] || [ "$V" = 019 ]; then
  newer="$(part "$ROOT/support/state_018.sql" "c.relname IN ('production_corrections'" 'INTO v_found_018;')"
  [ -n "$newer" ] && [ "$(part "$K" "c.relname IN ('production_corrections'" 'INTO v_found_018;')" = "$newer" ]; ok X02_018_counts_equal
fi
at() { grep -n -m1 -- "$2" "$1" | cut -d: -f1; }
[ "$(at "$G" "SET LOCAL lock_timeout = '5s'")" -lt "$(at "$G" pg_control_system)" ] && [ "$(at "$G" pg_control_system)" -lt "$(at "$G" '^LOCK TABLE')" ]
ok X03_identity_then_locks
[ "$(at "$T" pg_control_system)" -lt "$(at "$T" to_regclass)" ] && [ "$(at "$T" pg_control_system)" -lt "$(at "$T" pg_class)" ]; ok X04_identity_before_the_catalog
for f in "$G" "$K" "$T"; do grep -q "'7719508020808222182'" "$f"; ok "X05_identity_literal_$(basename "$f")"; done
# Every lock of the tested rollback gate, at the same strength.
missing=0; while IFS= read -r l; do grep -q -x -F "${l% NOWAIT;};" "$G" || missing=1; done < <(grep '^LOCK TABLE' "$ROOT/support/rollback_ddl_gate_$V.sql"); [ "$missing" = 0 ]; ok X06_tested_locks_are_taken
# Every table that the attestation points to with a foreign key is locked first (its own new tables excepted).
if [ "$V" = 019 ]; then
  for f in "$ROOT/support/kept_019.sql"; do
    [ "$(at "$f" pg_control_system)" -lt "$(at "$f" pg_class)" ] && grep -q "'7719508020808222182'" "$f"; ok X05_identity_literal_kept_019
    ! grep -i -E -q '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START|SAVEPOINT|END)[[:space:]]*;' "$f"; ok X08_no_transaction_control_kept_019
  done
  # The gate and the runner know the same definitions.
  grep -q "^EXPECTED_CATALOG_019=\"$DEFS\"" "$ROOT/run_tests.sh" && grep -q "v_definitions <> '$DEFS'" "$ROOT/support/kept_019.sql"; ok X11_same_fingerprint
  "$PY" -I -B "$ROOT/selftest/install_019_lists.py" "$ROOT/support" "$SUPABASE/migrations"; ok X12_lists_equal_the_migrations
  # A name that is missing in a list, or an older object that is left out, must be noticed.
  cp -R "$ROOT/support" "$WORK/support"
  for e in "install_check_019.sql:s/'clock_in', //" "install_check_019.sql:s/ELSE 135 END/ELSE 134 END/" "kept_019.sql:s/'employees', //" "kept_019.sql:s/'trg_number_production_run', /'trg_number_production_run', 'other', /" \
           "kept_019.sql:s/'clock_out',/'clock_out', 'record_sale',/" "kept_019.sql:s/SELECT 'policy '.*/SELECT 'policy'/"; do
    f="${e%%:*}"; cp "$ROOT/support/$f" "$WORK/support/$f"; sed -i.bak "${e#*:}" "$WORK/support/$f"
    ! cmp -s "$ROOT/support/$f" "$WORK/support/$f" && ! "$PY" -I -B "$ROOT/selftest/install_019_lists.py" "$WORK/support" "$SUPABASE/migrations" > /dev/null; ok "X13_noticed_${e#*:}"
    cp "$ROOT/support/$f" "$WORK/support/$f"
  done
  "$PY" -I -B "$ROOT/support/attestation_019.py" "$SUPABASE"/migrations/00[5-9]_*.sql "$SUPABASE"/migrations/01[0129]_*.sql > "$WORK/T03.sql"
  missing=0
  for t in $(grep -o -E '(REFERENCES|LIKE) public\.[a-z_]*' "$WORK/T03.sql" | sed 's/.*\.//' | sort -u); do
    grep -q "^CREATE TABLE rt_ref.$t (\$" "$WORK/T03.sql" || grep -q "^LOCK TABLE ONLY public.$t IN " "$G" || missing=1
  done; [ "$missing" = 0 ]; ok X07_referenced_tables_are_locked
  # Everything that the reference creates or changes is in its own schema.
  ! grep -E '^(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|GRANT|REVOKE|LOCK|TRUNCATE) ' "$WORK/T03.sql" | grep -v -E '^CREATE (UNIQUE )?INDEX [a-z_]+$|^CREATE TRIGGER [a-z_0-9]+$|^CREATE POLICY [a-z_0-9]+' | grep -v 'rt_ref' | grep -q .; ok X14_only_the_reference_schema
  ! grep -i -E -q '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START|SAVEPOINT|END)[[:space:]]*;' "$G" "$K" "$E" "$T"; ok X08_no_transaction_control
  "$PY" -I -B "$ROOT/selftest/attestation_019_negative.py" "$ROOT/support" "$SUPABASE/migrations"; ok X09_every_change_of_019_is_noticed
  finish
fi
last=6; [ "$V" = 3c ] || last="${V#01}"
missing=0; "$PY" -I -B "$ROOT/support/attestation_$V.py" "$SUPABASE"/migrations/01[3-$last]_*.sql "$SUPABASE"/migrations/002_*.sql "$SUPABASE"/migrations/004_*.sql > "$WORK/T03.sql"
for t in $(grep -o 'REFERENCES public\.[a-z_]*' "$WORK/T03.sql" | sed 's/.*\.//' | sort -u); do
  [ "$V" = 3c ] && case "$t" in product_recipes|production_runs) continue;; esac
  [ "$V" = 018 ] && [ "$t" = production_corrections ] && continue
  grep -q "^LOCK TABLE ONLY public.$t IN " "$G" || missing=1
done; [ "$missing" = 0 ]; ok X07_referenced_tables_are_locked
! grep -i -E -q '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START|SAVEPOINT|END)[[:space:]]*;' "$G" "$K" "$E" "$T"; ok X08_no_transaction_control
"$PY" -I -B "$ROOT/selftest/attestation_3c_negative.py" "$ROOT/support" "$SUPABASE/migrations" "$N"; ok "X09_every_change_of_${N}_is_noticed"
[ "$V" = 3c ] || finish

# K07 may look only at its own shop: every read of a business table after the deletion names a shop.
cat > "$WORK/k07.py" <<'STUB'
import re, sys
s = open(sys.argv[1]).read()
reads = re.findall(r"FROM public\.(?:product_recipes|production_runs|production_reversals|inventory_movements|product_cost_changes) AS \w+([^)]*)", s)
own = r" WHERE \w\.business_id (=|<>) '9a1e5000-0000-4000-8000-00000000020[12]'$"
sys.exit(not (len(reads) == 22 and all(re.match(own, r) for r in reads)
    and s.index("'the other shop must have production records'") < s.index("DELETE FROM auth.users")))
STUB
K07="$SUPABASE/tests/stage3c/tests/K07_production_account_deletion.sql"
"$PY" -I -B "$WORK/k07.py" "$K07"; ok X10_K07_counts_only_its_own_shop
sed "s/ FROM public.production_runs AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'production_runs: kept/ FROM public.production_runs AS x), 'production_runs: kept/" "$K07" > "$WORK/K07_wide.sql"
! cmp -s "$K07" "$WORK/K07_wide.sql" && ! "$PY" -I -B "$WORK/k07.py" "$WORK/K07_wide.sql"; ok X11_a_project_wide_count_is_noticed
finish
