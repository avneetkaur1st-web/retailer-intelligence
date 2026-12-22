# Stage 10 database test harness

Target: the **test project only** (`ri-stage9-test`, ref `wpqhaudrhvbulfejmvkk`).
The live project (`fsodvvnifhnnsdkblvhf`) is refused everywhere, in any letter case.

Migration 005 remains a draft. P3-3b.4 is offline only. Database execution needs
separate approval. Temporary install and teardown remain disabled.

The harness runs T00 first. Each B file needs draft mode and its own protected
transaction. Static checking cannot verify PostgreSQL behavior.

| File | Checks |
| --- | --- |
| B01 | 135 direct writes plus 48 populated INSERT probes and effective privileges |
| B02 | Policies, tenant and role isolation, counters and four views |
| B03 | Private functions, guard bindings, authorization, transactional counters |
| B04 | Forbidden changes, repeated transitions and draft deletion |
| B05 | Allowed changes paired with forbidden extra fields |
| B06 | 18 profile references, isolated and combined clearing, synthetic profile deletion |
| E01 | Employee creation, numbering per business, input checks |
| E02 | Editing, stale-update rejection, anonymized records |
| E03 | Salary history, effective dates, withdrawal, append-only rows |
| E04 | Deactivation rules and preserved history |
| E05 | Retries, conflicting keys, keys per business |
| E06 | Cross-business reads and writes refused |
| E07 | Other roles, function privileges, direct table writes |
| E08 | Dates inside finalized payroll months refused |
| E09 | Nothing left after a failure inside a function or after several writes |
| F01 | Clock-in and clock-out, several shifts a day, retries |
| F02 | Invalid intervals, overlaps, overnight shifts, India-date boundaries |
| F03 | Day marks, reasons, absence conflicts, no effect on salary |
| F04 | Corrections and voids with reasons, linked audit history |
| F05 | Cross-business access, other roles, privileges, direct writes |
| F06 | Key conflicts, finalized months, history after deactivation |
| G01 | Payroll amounts: proration, salary changes, joining, leaving, absences, rounding |
| G02 | Start month, month order, one draft, discard and recreate, empty months, month end |
| G03 | Stale drafts, finalize blockers, finalizing, locked history |
| G04 | Adjustments, reasons, retries and balances, including a payment reversal |
| G05 | Cross-business access, other roles, privileges, direct writes |
| H01 | Full and partial payments, methods, dates, references, PAY numbers |
| H02 | Drafts and overpayments refused, retries, conflicting keys |
| H03 | Reversals: reasons, partial and full, limits, retries, REV numbers |
| H04 | Balances with payments, reversals and adjustments; invalid balances; locked history |
| H05 | Cross-business access, other roles, privileges, direct writes |
| I01 | Business-paid expenses and claims: validation, EXP numbers, retries |
| I02 | Claims approved, rejected or withdrawn; expenses voided |
| I03 | Refunds of business-paid expenses: limits, voids, ERF numbers, retries |
| I04 | Reimbursements and reversals: limits, statuses, RMB and RRV numbers, retries |
| I05 | Monthly expense, profit and cash figures; salaries unaffected; locked history |
| I06 | Cross-business access, other roles, privileges, direct writes |
| J01 | One former employee anonymized: refusals, allowed fields only, retry, drafts |
| J02 | What is refused and what still works after anonymization |
| J03 | Archive trigger: when it fires, allowed fields only, rollback after a failure |
| J04 | Account deletion: cascade, archive, anonymization, cleared user references |
| J05 | Cross-business access, other roles, privileges, direct writes |
| K01 | Report watermark: values, one moment, refusals, other roles, privileges |
| K02 | Report figures at a watermark; later changes left out; agreement with the balance views |

E files test migration 006 (employee functions) and F files test 007 (attendance
functions). G files test 008 (payroll functions), H files test 009 (salary
payments), I files test 010 (staff expenses), J files test 011
(anonymization) and K files test 012 (report watermark). All are drafts. The runner
loads 005 and 006 for E files, 005 to 007 for F files, 005 to 008 for G files,
005 to 009 for H files, 005 to 010 for I files, 005 to 011 for J files and 005 to 012 for K files. T00 and B files check 005 on its
own (B03 counts its exact private functions). All eight drafts are pinned. T00, B01-B06 and E01-E09
passed on the test project (rolled back, 2026-12-19).

### P3-10 Reports: PostgreSQL test run (2026-12-19)

One authorized rollback-only run, 11:09-11:12 IST. Only the isolated test
project was contacted (verified system identifier `7719508020808222182`); the
live project was never accessed.

- All three test files passed: T00, K01 and K02 (3/3).
- Each K test loaded migrations 005 -> 006 -> 007 -> 008 -> 009 -> 010 -> 011 ->
  012 -> fixtures -> test -> ROLLBACK. T00 followed its existing preflight
  sequence (005 only).
- All three per-test residue checks were clean, and the final independent check
  reported `Residue: none`.
- Migrations 005-012 were not persistently installed.
- No project files were changed during the run.

| File | SHA-256 |
|---|---|
| `012_stage10_report_watermark.sql` | `b1d737e3c304c69fc1d422cf74d92df656dc6855cf71e84e955852e192b132a3` |
| `K01_report_watermark.sql` | `f400717c7b56f80aeece36c274e888b2592438ff51a1a6721ffdc0f8293e90b9` |
| `K02_report_cutoff.sql` | `531482edb681d0cd96b63fc41c14de9a861f97d941a203d3ce7f69a3d97e4d84` |

Migration 012 adds one read-only function, `get_report_watermark`. The formulas,
cutoffs, references and exports are app code (`src/utils/staffReportCalc.ts`,
`reportReference.ts`, `staffReportExport.ts`, `src/services/staffReportService.ts`).
The run did not execute that code: it is tested offline, with mocked clients, in
`tests/unit/staffReports.test.ts`. K02 checks the same rules with its own SQL.

**Changed after the run, in app code only (P3-11):** the attendance report now
counts half-day marks in their own column, and it reads the finalized payrolls
to decide which months are provisional. Both were tested offline only. No
migration or SQL test changed.

**Known gaps in K02: changes after the cutoff that it does not test**

- New refunds, reimbursements and reversals recorded after the cutoff.
- Rejected and withdrawn claims.
- Attendance corrections.
- Reproducing a report after an employee was anonymized.

**Deferred to the final integration audit (not yet tested):**

- A watermark read while another session holds an uncommitted sale or staff
  change: it must not wait, and the later number must be higher.
- Real lock timeouts.
- The same reports through the real Supabase API, with Supabase Auth.
- Permanent installation.

### P3-9 Anonymization and account archive: PostgreSQL test run (2026-12-19)

One authorized, complete rollback-only run, 03:48-03:55 IST. Only the isolated
test project was contacted (project ref `wpqhaudrhvbulfejmvkk`, verified system
identifier `7719508020808222182`); the live project was never accessed.

- All six test files passed: T00 and J01-J05 (6/6).
- Each J test loaded migrations 005 -> 006 -> 007 -> 008 -> 009 -> 010 -> 011 ->
  fixtures -> test -> end-of-test check -> ROLLBACK. T00 followed its existing
  preflight sequence (005 only).
- Rollback evidence: all six files passed the end-of-test check, after which
  `ROLLBACK` is the next and last statement, and a separate session after each
  test found nothing left behind.
- All six per-test residue checks were clean, and the final independent check
  reported `Residue: none`.
- Migrations 005-011 were not persistently installed.
- No project files were changed during the run.

| File | SHA-256 |
|---|---|
| `011_stage10_anonymization.sql` | `40b2a99559fbae7910c6f8536c1dcf0258716f3b03fa766d4a977573aa5e203c` |
| `J03_business_archive.sql` (corrected) | `3f4e013b70303809c3b2749029379002b190d36b1b987717441ac83355f5bc82` |

An earlier authorized run the same day (03:39-03:44 IST) passed T00, J01 and J02
and stopped at J03 with `22P02`: the test reused one saved name for an employee
ID and for the employee's record. It left no residue. Only J03 was corrected, by
renaming that value; no assertion was removed or changed in meaning, and
migration 011 was not touched.

**Known limitations:**

- Account deletion was tested directly in PostgreSQL, not through Supabase Auth.
- Deleting the account of an owner with inventory movements is still refused as
  a whole (Stage 7B issue L2, not fixed). J04 confirms that nothing changes.
  *Later change: J04 was updated for Stage 3A migration 013 and has not been run
  since. It now needs 013 to be installed already; this runner does not load it.*
- Names typed into free-text notes and reasons are not anonymized.

**Deferred to the final integration audit (not yet tested):**

- Archive or account deletion at the same time as another write, in both orders.
- Real lock timeouts.
- Isolation levels other than Read Committed.
- Supabase API/Auth integration, including deletion through Supabase Auth.
- Permanent installation.

### P3-9 Anonymization and account archive: decisions

`anonymize_former_employee` and the archive trigger write the employee row only;
the 005 trigger masks the payroll names in the same statement.

- A salary or reimbursement that is not settled is refused with `state_conflict`,
  an undecided claim with `pending_claims`. An overpayment counts as not settled.
- A business-paid expense linked to an anonymized employee can still be refunded
  or voided. That is the business's own money, and the employee is not involved.
- Retrying an old payment request for an anonymized employee is refused; it does
  not return the earlier result.

### P3-8 Staff Expenses & Reimbursements: PostgreSQL test run (2026-12-19)

One authorized rollback-only run, 03:21-03:29 IST. Only the isolated test
project was contacted (verified system identifier `7719508020808222182`); the
live project was never accessed.

- All seven test files passed: T00 and I01-I06 (7/7).
- Each I test loaded migrations 005 -> 006 -> 007 -> 008 -> 009 -> 010 ->
  fixtures -> test -> ROLLBACK. T00 followed its existing preflight sequence.
- All seven per-test residue checks and the final independent residue check were
  clean.
- No Stage 10 migrations (005-010) were persistently installed.
- No project files were changed during the run.

**Not yet tested:**

- Real simultaneous requests and lock timeouts.
- Supabase API/auth integration.
- Permanent migration installation.

Anonymized employee expense/reimbursement restrictions were tested later, in J02
(P3-9).

### P3-8 Staff expenses: simultaneous requests

As for salary payments (below), two real requests at once cannot be run here.
Every function takes the counters lock before it reads a balance, which a unit
test checks; I03 and I04 send the same requests one after the other. A real
two-connection test is deferred to the final integration audit.

### P3-7 Salary Payments & Reversals: PostgreSQL test run (2026-12-19)

One authorized rollback-only run. Only the isolated test project was contacted;
the live project was never accessed.

- All six test files passed: T00 and H01-H05.
- Each H test loaded migrations 005 -> 006 -> 007 -> 008 -> 009 -> fixtures ->
  test -> ROLLBACK. T00 followed its existing preflight sequence.
- All six per-test residue checks and the final independent residue check were
  clean.
- Migrations 005-009 were not persistently installed.
- No project files were changed during the run.

**Deferred to the final integration audit (not yet tested):**

- Real simultaneous payment/reversal requests and lock timeouts.
- Supabase API/auth integration.
- Permanent installation.

Anonymized employee payment/reversal restrictions were tested later, in J02
(P3-9).

### P3-7 Salary payments: simultaneous requests

The concurrency harness here runs synthetic models and read-only probes. It
cannot run two real payments at once. Two requests for one business are kept
apart by the counters lock, which a unit test checks is taken before the balance
is read. H02 and H03 cover the same requests one after the other. A real
two-connection test is deferred to the final integration audit.

### P3-6 Payroll: where each requirement is tested

All five files passed on the test project (results below).
There is no G06: G01-G05 hold every P3-6 requirement.

| Requirement | Test |
|---|---|
| Salary change inside a month; calendar-day proration | G01 |
| Unpaid-absence deductions; half-day and paid leave never deduct | G01 |
| Joining or leaving during a month; no payable salary | G01 |
| Empty months; month order and skipped months | G02 |
| One draft; discard and recreate; finalizing before month end | G02 |
| Finalizing and fingerprint checks; finalized payroll locked | G03 |
| Append-only adjustments with a reason; balances | G04 |
| Cross-business and unauthorized access | G05 |
| Retries and conflicting retries | G02 (drafts), G03 (finalize), G04 (adjustments) |

### P3-6 Payroll: PostgreSQL test run (2026-12-19)

One authorized rollback-only run on the isolated test project. The live project
was never contacted.

- All six test files passed: T00 and G01-G05.
- Each G test loaded migrations 005 -> 006 -> 007 -> 008 -> fixtures -> test ->
  ROLLBACK. T00 followed its existing preflight sequence.
- All six per-test residue checks and the final independent residue check were
  clean.
- Migrations 005-008 were not persistently installed.
- No project files were changed during the run.

**Deferred to the final integration audit (not yet tested):**

- Concurrent payroll operations and lock timeouts.
- Supabase API/auth integration.
- Permanent installation in the isolated project.
- Actual month-end behavior in IST.

### P3-5 Attendance & Shifts: PostgreSQL test run (2026-12-19)

One authorized rollback-only run on the isolated test project. The live project
was never contacted.

- All seven test files passed: T00 and F01-F06.
- Each F test loaded migrations 005 -> 006 -> 007 -> fixtures -> test -> ROLLBACK.
- Every per-test residue check and the final residue check were clean.
- Migrations 002-007 retained their approved checksums.
- No project files were changed during the database run.

**Deferred to the final integration audit (not yet tested):**

- Concurrent clock-ins and lock-timeout behavior.
- Supabase API/auth integration.
- Permanent installation in the isolated test project.
- Actual runtime behavior across IST midnight.
- Rechecking `btree_gist` against its saved baseline.

### Mandatory locking contract for future payroll RPCs

1. Authenticate the caller.
2. Call `_stage10_begin` before reading payroll data. It checks authorization and
   locks the profile and business for share, then the business counters for update.
3. Read the calculation inputs while holding the business lock.
4. Lock the parent payroll run before child DML. Take the strongest required mode
   up front, including FOR UPDATE for recalculation or finalization.
5. Lock children in deterministic order (employee IDs, line IDs, then segment IDs,
   sorted within each group). For deletion, remove segments before their lines.
   Never rely on a child trigger to acquire the first parent lock.
6. Revalidate ownership, draft status, employee masking, input fingerprint and
   totals after locking. Reject stale calculations.
7. Mutate and allocate numbers inside the same transaction.
8. Commit at the caller's transaction boundary. The test harness always rolls back.

Use this order across every writer, including anonymization. A masked draft line
can be deleted only after its employee is anonymized. Rebuild it with
`name_anonymized=true` and `employee_name_snapshot='Former employee'`.
The draft guard checks the employee on insertion and modification. Changes
to financial values cannot be combined with the initial masking transition.

### Employee privacy and retained history

An authorized employee update changes `is_anonymized` from false to true once.
The employee guard requires `full_name='Former employee'`, clears `phone` and
`deactivation_reason`, and records `anonymized_at` and the nullable actor
`anonymized_by`. Existing timestamps, including `updated_at`, are preserved.

The 15 BEFORE guards remain active. One conditional AFTER UPDATE trigger reuses
the employee guard to mask every outstanding payroll name for the same business
and employee, including all draft and finalized periods. It changes only
`employee_name_snapshot` to `Former employee` and `name_anonymized` to true.
Previously masked lines are skipped. An error or incomplete scrub aborts the
employee statement, and rolling back the transaction restores both sets of rows.

Employee IDs, codes, designation, employment dates, payroll periods, attendance,
calculation inputs, segments, totals, deductions, adjustments, payments, refunds,
reversals, fingerprints, timestamps and existing audit references stay intact.
This is targeted name and contact masking. Stable identifiers still link records.
It cannot remove identifying text entered into unrelated fields such as job
titles or notes. Migration 005 itself adds no archive hook, client write grant or
public RPC; the RPC and the archive trigger are in 011 (P3-9).

For anonymization, lock all affected runs in ID order before the employee in
the future writer. The trigger already holds the employee when it runs. It uses
NOWAIT to acquire run shares and then line locks in ID order. Draft line changes
also use NOWAIT when checking the employee. A conflict aborts with 55P03 instead
of waiting in reverse order. Employee anonymization requires **Read Committed
only**. The AFTER trigger checks the actual transaction setting before payroll
locks or writes. Every other value, including Repeatable Read, Serializable and
an explicitly requested Read Uncommitted, raises SQLSTATE `0A000` and aborts the
employee statement. The error reports the current isolation level. Do not catch
this error as success or retry in the same transaction. Use a new Read Committed
transaction. Fixed snapshots can miss lines committed by a concurrent writer
before the employee lock was acquired.

The invoker guard sets row_security off so filtering by an RLS policy raises an
error instead of hiding eligible lines. This setting does not grant RLS bypass.

### Retry policy

On deadlock (40P01) or serialization failure (40001), abort and retry the whole
transaction with a bounded retry count and randomized backoff. On lock timeout
(55P03), roll back and report contention or retry within the caller's remaining
time budget. Reuse the original idempotency key and request fingerprint, reacquire
locks and revalidate on every attempt. Never retry a single failed mutation in
isolation. Configure timeouts in the outer RPC as helper-local settings expire
when each helper returns.

### Outstanding PostgreSQL verification (none executed)

These scenarios require separate authorization. The local safety checker does
not compile SQL or verify database behavior. Do not change isolation mid-test.

| Scenario | Required observation |
| --- | --- |
| Read Committed | Mask draft and finalized names atomically. Preserve other employees, Business B, prior masks, amounts and audit fields. |
| Repeatable Read | Start at this isolation level. Expect 0A000 and unchanged employee and payroll rows. |
| Serializable | Independently expect 0A000 with no partial changes, even with Read Committed writers. |
| Mid-scrub failure | Induce a failure after one line changes. Verify the entire employee statement is undone. B04 separately requests rollback after a successful scrub. |
| Payroll-run contention | Hold a conflicting run lock in another session. Verify 55P03 and no partial scrub. |
| Payroll-line contention | Hold a conflicting line lock separately. Verify 55P03 and no partial scrub. |
| Concurrent insert and anonymization | Test both acquisition orders. A committed line must be scrubbed or the conflicting write must fail and retry with a masked name. |
| Concurrent finalization | Race draft maintenance, finalization and masking. Verify consistent totals, no restored names and bounded retries. |
| Mixed isolation | Vary the payroll writer's isolation and commit order. Confirm Read Committed anonymization sees committed inserts and rejects stale identity writes. Unsupported anonymization levels must always fail. |

### Local coverage and limitations

B01 seeds rows in dependency order after checking the same inserts as each client.
The shared checker permits only authenticated and anon JWT roles. Service-role
probes assert the actual SQL role with empty claims and no user identity.
B01 and B03 expect English PostgreSQL permission errors to distinguish ACL denial
from a trigger or application error. Expected assertion failures use P0004.
B03 checks the trigger predicate and ordinary edits. B04 compares draft and
finalized snapshots, another employee, a separate business and financial
history across masking and a forced subtransaction rollback. B05 checks full rows and verifies the generated attendance period separately.
B06 compares masked lines, run timestamps and complete affected rows after
deleting a synthetic profile, including an
expense whose other user reference must survive. Static checks cannot establish
runtime authorization, rollback, concurrent execution or committed persistence.

The Stage 9 harnesses (`../stage9/`, `../stage9-phase7/`) are **not modified**.
This harness only *reads* three Stage 9 files, each checked before use:

| Stage 9 file | How Stage 10 uses it |
|---|---|
| `../stage9/check_sql_safety.py` | Static checker, run unchanged; SHA-256 must equal the Stage 9 pin |
| `../stage9/test_check_sql_safety.py` | Checker self-tests, run unchanged; SHA-256 must equal the Stage 9 pin |
| `../stage9/expected_server_identity.txt` | Read only; its value must also equal the identity pinned in `run_tests.sh` |

`concurrency/stage10Guards.ts` imports the Phase 7 guards from
`../stage9-phase7/safetyGuards.ts` unchanged, and `concurrency/stage10Runner.ts`
imports the Phase 7 session adapter (`VerifiedPsqlSession`, `createStepBarrier`)
from `../stage9-phase7/psqlSession.ts` unchanged.

## Layout

| Path | Purpose | Protection |
|---|---|---|
| `run_tests.sh` | Runner (commands below) | Reviewed by hand |
| `lib/preamble.sql` | Identity check, opens the transaction, arms guards, DDL rollback probe | SHA-256 pinned |
| `lib/epilogue.sql` | Re-checks guards, then `ROLLBACK` | SHA-256 pinned |
| `lib/residue_check.sql` | Read-only proof that no Stage 10 rows, tables, views or functions remain | SHA-256 pinned |
| `lib/redact.py` | Removes secrets from every psql log line | SHA-256 pinned |
| `teardown_005_test_only.sql` | Refusal-only interlock with no cleanup statements | SHA-256 pinned |
| `lib/fixtures.sql` | Synthetic users and businesses (rolled back) | Stage 9 static checker |
| `tests/*.sql` | `T00` mechanism probe; B01–B06 security tests; E01–E09 employee tests; F01–F06 attendance tests; G01–G05 payroll tests; H01–H05 salary payment tests; I01–I06 staff expense tests; J01–J05 anonymization tests; K01–K02 report tests | Stage 9 static checker |
| `selftest/guard_selftests.sh` | 105 sandboxed guard, tamper, migration-form, session-order and usage cases; then the redaction suite and shell syntax, reported separately | Local only |
| `selftest/test_redact.py` | Redaction unit tests | Local only |
| `concurrency/stage10Guards.ts` | Stage 10 namespace, object names, pre-connection guard, redaction (Phase 7 + `lib/redact.py` rules) | Local only (unit-tested) |
| `concurrency/stage10Guards.test.ts` | Unit tests for those guards | Local only |
| `concurrency/stage10Runner.ts` | Multi-session runner: preflight, spawn-time gate, Phase 7 identity gate, Stage 10 per-connection checks, fail-closed case execution. No entry point yet | Local only (unit-tested with a fake psql) |
| `concurrency/stage10Runner.test.ts` | Safety tests for the runner, driven only by an in-memory fake psql | Local only |

## Commands

| Command | Connects? | What it does |
|---|---|---|
| `./run_tests.sh check` | **No** | Verifies every pin, runs the checker self-tests, statically checks fixtures and every test file, reports migration 005 to 012 status |
| `./run_tests.sh selftest` | **No** | Runs `selftest/guard_selftests.sh`: every case runs a throwaway sandbox copy with a stub `psql`; also redaction tests and shell syntax |
| `./run_tests.sh guard-check` | **No** | Validates the connection settings and identity pin exactly as `run` would, then stops (only `psql --version` is executed) |
| `./run_tests.sh run [PATTERN]` | **Yes (test project)** | Full guarded run; every test is rolled back |
| `./run_tests.sh install-temp` | — | Disabled pending separate review |
| `./run_tests.sh teardown-temp` | — | Disabled pending separate review |
| `node --test supabase/tests/stage10/concurrency/` | **No** | Guard and runner tests (run from the project root); every test injects a fake psql |

`PATTERN` may contain only letters, digits, `_`, `*` and `?`. `T00` always runs first.

## Connection rules (checked before any connection)

The same rules as Stage 9, plus Stage 10 additions:

* Only `PGHOST PGPORT PGUSER PGDATABASE PGPASSFILE PGSSLMODE PGSSLROOTCERT PGCONNECT_TIMEOUT PGAPPNAME PGCLIENTENCODING` may be set. Any other `PG*` variable (for example `PGPASSWORD`, `PGHOSTADDR`, `PGSERVICE`, `PGOPTIONS`) stops the runner.
* Host and user: `db.wpqhaudrhvbulfejmvkk.supabase.co` with `postgres`, or a Supabase session pooler host with `postgres.wpqhaudrhvbulfejmvkk`. Lower case only; no IPs or sockets.
* `PGPORT=5432`, `PGDATABASE=postgres`, `PGSSLMODE=verify-full`, existing non-symlink `PGSSLROOTCERT`.
* `PGPASSFILE`: mode 600, not a symlink, exactly one line for exactly `host:5432:postgres:user`, no wildcards, and (Stage 10) **outside the project folder**. Its contents are never printed.
* (Stage 10) The live ref in **any** `PG*` value or in the `PSQL` path stops the runner.
* Server identity: `../stage9/expected_server_identity.txt` must contain `7719508020808222182`, which must also equal `EXPECTED_SYSID` in `run_tests.sh`. The preamble and residue check compare it with the connected server's `system_identifier` and stop with `RTGRD` on any difference.

## Multi-session runner (`concurrency/stage10Runner.ts`)

### P3-3b.3 local orchestration

The four L probes exercise the adapter. The separate [C–F catalogue](CONCURRENCY.md) uses only in-memory model sessions. No CLI or default process launcher
exists. The trusted test transport is injected. Never supply a real transport.
No real database cases or user-defined case bodies are enabled. SQL-shaped protocol
messages go to local fakes only. The local child cancellation test runs a Node
process that acknowledges input and waits for termination.

| ID | Workers | Fixtures | Case budget | Expected outcome | Cleanup |
|---|---:|---|---|---|---|
| L01_single | 1 | None | 15 s | All acknowledged | Roll back, close and observe |
| L02_pair | 2 | None | 15 s | All acknowledged | Roll back, close and observe |
| L03_trio | 3 | None | 15 s | All acknowledged | Roll back, close and observe |
| L08_limit | 8 | None | 15 s | All acknowledged | Roll back, close and observe |

1. The entire plan must contain only distinct IDs from stage10Registry.ts.
   Unknown IDs are refused before any spawn. A separate observer comes first.
   Workers open sequentially and enter the probe concurrently after verification.
2. Preflight: `confirmTestProjectRef` must be exactly `wpqhaudrhvbulfejmvkk`; the Phase 7
   connection rules plus the Stage 10 psql-path rules; the read-only identity file must hold
   the pinned `7719508020808222182`; not already aborted.
3. Phase 7 `VerifiedPsqlSession.open` scrubs and re-validates the environment, then the
   Stage 10 spawn-time gate (`guardedSpawn`) checks the exact psql path and arguments,
   test-project host and user, port/database/TLS, only `PG*` variables, no password
   variable and no live ref anywhere, before a process may start.
4. Phase 7 identity gate (`system_identifier` and `current_user = postgres`) before any
   other SQL on that connection.
5. Stage 10 per-connection check: `current_database() = postgres` and read-only default,
   then statement/lock/idle timeouts.

Connection budgets must be whole seconds from 2 through 30. The validated
PGCONNECT_TIMEOUT is supplied before Phase 7 scrubbing and checked again at
spawn. Each worker PID and backend start timestamp must match a separate
verified observer. The worker cap excludes this single observer.

Named ready and finished barriers each require every worker exactly once.
The default barrier deadline is five seconds. The default overall watchdog
is 60 seconds. The earliest applicable deadline cancels work. Bounded cleanup
can extend beyond the work deadline. The observer uses a separate cleanup
signal. A waiting transaction receives a rollback request. The Stage 9 adapter
terminates a client aborted during a step. That path relies on disconnect for
rollback and requires observed backend disappearance. A local close alone
never establishes a clean result. Actual server rollback remains unverified.

The outcomes are passed, failed, refused, cancelled, timed_out and not_run.
Any non-pass ends dispatch. Details are fixed strings. The runner accepts no
case SQL or callback. It exposes no raw session to a case caller.

Transport-only unit tests may omit the journal. Journal-bound simulations use
a fresh installed lifecycle within the original lease and a separately supplied
trusted head. Each worker records starting, opened, completed or cancelled,
then closed or unverified, with a fixed probe, ordinal, PID and start stamp.
An interruption before identification retains zero placeholders. A passing case returns a
separate candidateHead for independent review. The supplied trust anchor stays unchanged. No
external anchor service is bundled. Incomplete or cancelled histories refuse
removal. A fresh independent worker check remains mandatory at lifecycle
transition time. No timeout or cancellation initiates recovery or teardown.

## How one test runs (`run`)

1. Pins are verified; migration 005 status decides the mode:
   * **baseline**: no `supabase/migrations/005_stage10_employees_payroll.sql` (P3-1).
   * **draft** (from P3-2): the file exists, has exactly one `BEGIN;` line and one final `COMMIT;` line like 002–004, no other transaction control, no psql meta-command, no live ref, and matches `PIN_MIGRATION_005`. While that pin is `UNSET`, any 005 file is refused.
2. Trusted files, the Stage 9 checker, fixtures, the selected tests and (draft) the 005 body without its `BEGIN;`/`COMMIT;` lines are copied into a read-only snapshot in a private log directory. Pins are re-verified on the copies and the checker runs on exactly those copies.
3. One psql session (`-X`, `ON_ERROR_STOP=1`) runs
   `preamble.sql -> [005 body] -> [006 body, E to K files] -> [007 body, F to K files] -> [008 body, G to K files] -> [009 body, H to K files] -> [010 body, I to K files] -> [011 body, J and K files] -> [012 body, K files only] -> fixtures.sql -> <test> -> epilogue.sql`,
   all one transaction that always ends in `ROLLBACK`. A deliberately violated
   deferred foreign key (`rt_trip_fk`) makes any `COMMIT`, including one hidden in a
   migration draft, fail and roll everything back.
4. All psql output passes through `lib/redact.py` before it reaches a log. A failed filter or non-passing file stops dispatch.
5. `residue_check.sql` runs in a **separate read-only session** after every test and
   on every exit path. It must confirm no `9a1e5100-…` rows, none of the 15 Stage 10
   tables or 4 views, no `stage10_*`/`_stage10_*` functions, and no `rt10_ddl_probe`.

Results per file are PASS / FAIL / GUARD / ERROR exactly as in Stage 9, using the
`RT10_IDENTITY_OK`, `RT10_PREAMBLE_OK`, `RT10_EPILOGUE_OK` and `RT10_CLEAN` markers.

## Synthetic data namespace

`9a1e5100-0000-4000-8000-xxxxxxxxxxxx` and `@ri-stage10.example.test`, separate from
Stage 9 Phase 3 (`9a1e5000-`) and Phase 7 (`9a1e7…`). The Stage 9 fixtures and
residue checks are untouched.

| Id | Meaning |
|---|---|
| U1 `…0101` | Retailer A (owns BA and archived BX) |
| U2 `…0102` | Retailer B (owns BB) |
| U3 `…0103` | Investor |
| U4 `…0104` | Retailer P, owns no business (G7 foreign-key tests) |
| BA `…0201`, BB `…0202`, BX `…0203` | Active A, active B, archived (U1) |

## Conventions later checkpoints must follow

* Every Stage 10 helper or trigger function is named `stage10_*` or `_stage10_*`; the
  public API uses the approved 1D/1E/1G names. Residue detection uses naming conventions. Removal never uses prefixes.
* Test files are named like `A01_name.sql` (letter + two digits) and use only what the
  Stage 9 checker allows: `DO` blocks, `SET LOCAL ROLE`, `RESET ROLE` and
  `SET LOCAL request.jwt.claims`.
* Changing any pinned file requires a reviewed pin update in `run_tests.sh`.

## Known limitations (P3-3a)

* The earlier isolated rollback run passed T00 and B01–B06 with clean residue.
  It did not establish temporary installation or teardown safety.
* The multi-session runner (`concurrency/stage10Runner.ts`) has no command-line entry point
  and no real cases yet; both require separate review. Until then it
  has only been exercised against synthetic transports and local test children.
* Phase 7's environment scrubber sets its own application name; the Stage 10 spawn gate
  replaces it with `ri-stage10-concurrency` at spawn time.

## P3-3b.1 offline ownership model

Both temporary commands still refuse before connecting. The standalone teardown
file raises RTGRD. Run the model tests locally with
`node --test concurrency/stage10Manifest.test.ts`. The planner has no SQL
executor. The following is a required design for future integration. No journal,
marker, catalog reader or database lock is created by this checkpoint.

### Inventory and evidence

`lib/stage10_object_manifest.json` pins the exact 005 source. Each source digest
covers CREATE through its terminating semicolon, including internal whitespace.
Names include schema and function input types. For triggers and policies, use
the parent's schema and owner and identify the object by parent plus local name.
Indexes inherit table ownership. Dependencies include logical PL/pgSQL references
that may lack pg_depend edges. The attendance self-reference is intentional.

Only 4 views, 15 tables and 21 exact functions are removal roots. Reverse each
group in that order with RESTRICT. The 16 triggers, 14 policies, 28 explicit
indexes, 61 constraint indexes and 50 foreign keys belong to verified parents.
Follow constraint-owned internal triggers even on referenced prerequisite tables.
Never remove a prerequisite, extension, unrelated function, public API or
anonymize_staff_on_business_archive. Preserve the baseline of unrelated objects.
Refuse all overloads of reserved function names, relation/type collisions and
unexpected dependents, including auto-dropped children.

A future reader must independently verify the guarded direct connection and
system ID, effective postgres role, database and TLS on every session. Require
pre-existing btree_gist in extensions with the compatible default GiST UUID
operator class owned by that extension. Bind extension OID, version, membership,
prerequisite definitions, owners, ACLs, protected schema and unrelated identifiers
to a stable baseline digest. Exclude only the proven installation delta when
comparing the baseline, including generated FK triggers. Require complete visibility
and fail closed on unknown catalog versions, incomplete scans or RLS filtering.

Before installation, separately review an OID-independent reference profile for
the pinned migration and server version. Never derive approval from the candidate
installation. Hash UTF-8 compact JSON of ordered [definition, closure] digest pairs
in manifest order. Canonical definitions must include columns, defaults, generated
expressions, constraints, ACLs, RLS, policies, function body and settings, triggers,
index predicates and view rules. Closure covers both directions of dependency,
including automatic and internal objects, row types, arrays, TOAST, rules and
constraint children. Also hash sorted catalog/class, OID and subobject identities
for all children per entry. The receipt combines these with root catalog IDs and
OIDs. A source digest alone cannot attest a live definition. The fake tests use
synthetic fingerprints. No real reference profile has been approved.

## P3-3b.2 local journal and marker contract

The local check verifies eight trusted files plus migration 005 when present.
The SQL checker separately counts eight inputs (fixtures, T00 and six B files).
The journal is isolated from the shell runner. Neither temporary command is enabled.
Run the offline tests with `node --test concurrency/stage10Journal.test.ts`.

### Storage and trust boundary

Use one dedicated, canonical private coordinator directory outside the checkout
on a trusted local filesystem, with trusted ancestors. Initialization requires
an empty directory and independently reviewed clean evidence. Never initialize
to recover a missing journal. The parent retains stage10.genesis even if the
project subdirectory disappears. The lock is an exclusive directory. A second
process cannot take it. A crash can leave the lock in place indefinitely.
Stop for review and preserve every file. No stale lock removal is implemented.

Directories require 0700 and files require 0600 with the effective user's UID.
The code rejects symlink paths and multiply linked files. Each numbered JSON
record includes version, sequence, previous SHA-256 and a fixed-field snapshot.
The snapshot binds a unique run UUID, target constants, both pins, baseline,
extension identity, reviewed reference digest, observer UUID, phase and inventory
digest when available. The initial clean checkpoint uses a separate UUID.
Only allowlisted evidence is serialized. Never supply secrets as identifiers.
Raw observations, session settings and credentials are excluded.

The writer syncs a new file, renames it within the same directory and syncs
the directory. It publishes history before atomically replacing HEAD. Reads
replay the entire chain, transitions, genesis and caller-supplied trusted head.
Retain the latest acknowledged digest independently. Never derive that trust
anchor from the journal being checked. The module does not provide an external
anchor service. Replacing the entire coordinator and its trusted anchor together
cannot be detected locally. Filesystem ACLs, malicious same-UID writers and
power-loss behavior beyond fsync require separate operational review.

### Lifecycle and marker

Use one lease for a complete cycle. Native Promise callbacks retain the lock until settlement. Reopened unresolved states are
inspection-only. No automatic adoption, reset, repair or retry is supported.
The observations below are synthetic in this checkpoint.

| Transition | Required evidence |
|---|---|
| CLEAR → PREPARED | Fresh run, same protected baseline, compatible extension, complete empty catalog, zero residue and no marker |
| PREPARED → RECORDED | Inside installation transaction, verified object inventory and no existing marker |
| RECORDED → INSTALLED | Commit acknowledgement, fresh observer, exact marker and complete matching inventory |
| INSTALLED → REMOVING | Verified worker closure, no active workers, locked matching catalog and marker, zero table data |
| REMOVING → CLEAR | Committed removal, independent fresh observer, restored baseline, no marker, objects or synthetic rows |

A future installation must create exactly one version-1 marker in the same
transaction as installation after durable recording and before commit.
The marker contains the exact receipt (run, target including system ID, migration
and manifest hashes, reference, baseline, extension and inventory). A table
comment on public.business_staff_counters is only a candidate pending catalog
review of ownership, ambiguity, absence and safe transactional removal. No
location is approved yet. Verify marker contents separately from the inventory
digest. Marker deletion must occur in the same transaction as verified cleanup.

A marker without a journal, or an installed receipt without its exact marker,
requires refusal. Missing, malformed, duplicate or conflicting evidence cannot
authorize recovery. Interrupted RECORDED and REMOVING with exact markers are
review-only. An absent marker after an interrupted removal never establishes
CLEAR. Only the normal completion transition accepts independent clean evidence.

Future integration must independently verify connection identity, backend
closure including PID and start time, complete catalog visibility, actual
commit outcomes and residue. Hold an exclusive database lease and prevent
unrelated writers and DDL across comparisons and removal. Recheck ownership
under locks before any action. The local journal cannot authorize deletion.
No live adapter, SQL, marker writer, fixture cleanup or recovery override is
provided by this checkpoint.
