# Stage 3A, 3B and 3C database tests (migrations 013 to 018)

**Status (23 December 2026): 013 to 018 are installed in the test project, and their tests have passed there.**
Results: [Stage 3A](../../../docs/handover/stage3a-review/stage3a_rollback_validation_2026-12-22.md),
[Stage 3B](../../../docs/handover/stage3b_completion_2026-12-22.md),
[Stage 3C, 016](../../../docs/handover/stage3c_completion_2026-12-22.md),
[Stage 3C, 017](../../../docs/handover/stage3c_017_completion_2026-12-23.md),
[Stage 3C, 018](../../../docs/handover/stage3c_018_completion_2026-12-23.md). The sections below were written
before those runs. Where they say that something has not run on PostgreSQL, the results above apply.
Every new run that connects still needs its own approval.

Never run `install-3c`, `install-017` or `install-018` again.

The tests of migration 018 (production corrections) are in `../stage3c/tests_018`.
How it was installed: [procedure for 018](../../../docs/handover/stage3c_018_install_procedure.md).

| Command (from this folder) | Connects? | What it does |
|---|---|---|
| `./run_tests.sh check-3a` | No | Checks only 013–014, the attestation and the Stage 9 regression tests |
| `./run_tests.sh check` | No | Checks the combined 013–015 pins and SQL safety rules |
| `./run_tests.sh selftest` | No | Tests the runner itself with a stand-in for `psql` |
| `./run_tests.sh guard-check` | No | Checks the connection settings |
| `./run_tests.sh run-3a [PATTERN]` | **Test project** | Only 013–014; refuses installed 015; rolled back |
| `./run_tests.sh status-3a` | **Test project** | Read-only: confirms the server identity and shows what is installed |
| `./run_tests.sh install-3a --i-accept-permanent-install` | **Test project** | **Installs and attests 013 and 014 in one transaction**, both or neither; no uninstall |
| `./run_tests.sh rehearse-3b` | **Test project** | Runs the steps of `install-3b` and **always rolls back**; installs nothing |
| `./run_tests.sh install-3b --i-accept-permanent-install` | **Test project** | **Installs and attests 015 in one transaction**; needs 013–014 installed and 015 absent; no uninstall |
| `./run_tests.sh status-3c` | **Test project** | Read-only: identity, state including 016, and a fingerprint of the definitions in `public` and the list of schemas |
| `./run_tests.sh rehearse-3c` | **Test project** | Runs the steps of `install-3c` and **always rolls back**; installs nothing |
| `./run_tests.sh backup-3c` | **Test project** | Read-only: writes and checks a new backup for `install-3c` |
| `./run_tests.sh install-3c --i-accept-permanent-install FOLDER` | **Test project** | **Installs and attests 016 in one transaction**; needs a passed rehearsal and after it a private backup at most 60 minutes old; no uninstall. See `docs/handover/stage3c_install_procedure.md` |
| `./run_tests.sh check-017` / `check-regress-017` | No | Checks the pins and SQL safety rules of 017 and of the tests that the next two commands run |
| `./run_tests.sh run-017 [PATTERN]` | **Test project** | The 7 tests of 017, rolled back. Before 017 is installed, it is applied inside each test and needs exactly the definitions that 016 left behind |
| `./run_tests.sh regress-017 [PATTERN]` | **Test project** | All older tests, those of 016 included, on top of 017; rolled back |
| `./run_tests.sh status-017` | **Test project** | Read-only: like `status-3c`, and also looks for 017 |
| `./run_tests.sh rehearse-017` | **Test project** | Runs the steps of `install-017` and **always rolls back**; installs nothing |
| `./run_tests.sh backup-017` | **Test project** | Read-only: writes and checks a new backup for `install-017` |
| `./run_tests.sh install-017 --i-accept-permanent-install FOLDER` | **Test project** | **Installs and attests 017 in one transaction**; same conditions as `install-3c`, and it can be started only once unless PostgreSQL itself reported a failure; no uninstall |
| `./run_tests.sh check-018` / `check-regress-018` | No | Checks the pins and SQL safety rules of 018 and of the tests that the next two commands run |
| `./run_tests.sh run-018 [PATTERN]` | **Test project** | The 7 tests of 018, rolled back. Before 018 is installed, it is applied inside each test and needs exactly the definitions that 017 left behind |
| `./run_tests.sh regress-018 [PATTERN]` | **Test project** | All older tests, those of 016 and 017 included, on top of 018; rolled back |
| `./run_tests.sh status-018` | **Test project** | Read-only: like `status-017`, and also looks for 018 |
| `./run_tests.sh rehearse-018` | **Test project** | Runs the steps of `install-018` and **always rolls back**; installs nothing |
| `./run_tests.sh backup-018` | **Test project** | Read-only: writes and checks a new backup for `install-018` |
| `./run_tests.sh install-018 --i-accept-permanent-install FOLDER` | **Test project** | **Installs and attests 018 in one transaction**; same conditions as `install-017`, and it can be started only once unless PostgreSQL itself reported a failure; no uninstall |
| `./run_tests.sh run [PATTERN]` | **Test project** | Combined 013–015; rolled back |
| `node two_session/run.ts plan-3a` | No | Lists isolated 013–014 concurrency cases |
| `node two_session/run.ts plan` | No | Lists combined concurrency cases |
| `node two_session/run.ts plan-3c` | No | Lists the production concurrency cases of `../stage3c/two_session` |
| `node two_session/run.ts plan-017` | No | Lists the 22 concurrency cases of production with wastage |
| `node two_session/run.ts plan-018` | No | Lists the 20 concurrency cases of production corrections |
| `node two_session/run.ts run-3a --i-accept-permanent-test-rows` | **Test project** | Requires 013–014 installed and 015 absent; **leaves data behind** |
| `node two_session/run.ts run --i-accept-permanent-test-rows` | **Test project** | Runs them; **leaves data behind** |
| `node two_session/run.ts run-3c --i-accept-permanent-test-rows` | **Test project** | Runs the production cases; requires 013–016 installed; **leaves data behind** |
| `node two_session/run.ts run-017 --i-accept-permanent-test-rows` | **Test project** | Runs the wastage cases; requires 013–017 installed; **leaves data behind** |
| `node two_session/run.ts run-018 --i-accept-permanent-test-rows` | **Test project** | Runs the correction cases; requires 013–018 installed; **leaves data behind** |

Connection settings are the same as for `../stage10/run_tests.sh`. Both runners
accept only the test project and check the server identity first.

## Rolled-back tests

**No database execution is authorized by these instructions.** The profiles and
commands are documented for separately approved future validation. Use `check-3a`
for local checks; use `run-3a` only with separate authorization. It refuses a
partially installed schema or an installed 015, never reads/copies migration 015,
and excludes G01–G05. The alternate T00, D01 and S04 in `only3a/` retain the
applicable assertions without receipt tables. The original combined variants are
unchanged. All Stage 9 sales tests except its wrapper probe T00 also run here, on
top of 013 and 014. The shared state guard detects 015 by catalog metadata only.
It looks at names; T01 (below) compares the definitions behind them. Prefer a
separately authorized baseline without 013/014 when testing migration bodies. M01 can only run on that baseline.


`run` loads the missing migrations inside each test's own transaction, so it works
before anything is installed, with only 013 and 014 installed, and with all three.
Once 013 is installed, M01 (numbering of old movements) is reported as SKIP, because
it needs a database without 013. Any other mixture makes the runner refuse to start.
A full run also checks that no migration can be applied twice, that 014 refuses to
run without 013, and that 015 refuses to run without 014. For 014 two more refusals
are tested, each in a rolled-back transaction: a cost that changed while only 013 was
installed (R06), and a second run after costs changed normally (R07).

### T01: are the installed definitions the approved ones?

Only `run-3a` does this, right after T00, and stops when it fails. The pinned script
`support/attestation.py` reads the pinned migrations 013 and 014 and writes the test.
In the rolled-back transaction the test builds a reference copy in the schema `rt_ref`
and compares it with what is installed: function source, arguments, settings, owner
and privileges; triggers and whether they are switched on; columns, constraints,
indexes, policies, row level security; table, column and sequence privileges. Every
difference is listed. It also checks that the nine trusted functions take their locks
in the approved order and use the 5-second limit.

- The script stops when a migration contains a statement that it does not know, so a
  later change of 013 or 014 cannot be skipped silently.
- Not compared: functions that only 002 to 012 define, and extra constraints, indexes,
  columns or policies on the older tables. T00 and A01 check their effective access.
- `run` (combined) does not do this, because 015 replaces some of these definitions.
  A comparison for 015 belongs to the review of 015.
- R08 tests the negative path: it changes a function, switches a trigger off,
  grants a column and drops an index in a rollback-only test transaction. T01 must
  report exactly these four differences, fail with P0004, and never report PASS.
  The runner also checks the preamble, completed tamper marker and cleanup.
  Offline self-tests only simulate these results; actual detection remains unverified.
- The comparison itself is SQL and has not been run on PostgreSQL.

| Tests | What they cover |
|---|---|
| T00, A01, D01, S04 | Installed objects, access, account deletion, append-only history |
| T01 | Installed definitions equal migrations 013 and 014 (`run-3a` only) |
| M01, S01-S03, S05, C01-C05 | Stage 3A: movements, import, cost history |
| L01-L03 | Queue, amend, order and cancel reorders; access; failed changes save nothing |
| P01 | Cost history is one chain; imported stock and costs name their import |
| G01, G02 | Full, partial and repeated receipts; over-receipt; retries; cost snapshots |
| G03 | Shops cannot see or use each other's receipts; nobody edits a receipt |
| G04, G05 | A failed receipt saves nothing; a receipt and its movement always match |

`pinned_tests/C02_cost_history_bypass.sql` changes `ri.*` settings and adds a
temporary constraint. The safety checker forbids both, so this one file is
protected by a SHA-256 pin in `run_tests.sh` instead.

`tests/C04_cost_history_mismatch.sql` is both checked and pinned.

`pinned_tests/C05_future_revision.sql` tests the rule in 014 that runs at COMMIT: no
history row without its cost change. These tests never commit, so C05 runs that one
check early with `SET CONSTRAINTS`, which the safety checker forbids. It is
therefore pinned too. It does not test a real COMMIT.
Its no-phantom-history assertion is scoped to its own fixture product, not other
test businesses or retained concurrency-test data.

`pinned_tests/G05_receipt_links.sql` does the same for the COMMIT check of 015 (a
receipt must have its movement) and adds a temporary constraint, so it is pinned too.

## Two-session tests

Two sessions can only meet over committed rows. The script therefore commits test
users, shops and products, and deletes each test user afterwards. That archives
the shop; **the archived shops, products and history stay in the test project**,
because history is append-only and the script never switches that protection off.
The combined profile needs 013–015 installed. The isolated `run-3a` profile needs
013–014 installed with 015 absent. Both check their schema before writing.
The isolated cases include two lock-order probes: hold the reorder and verify
that the waiting receiver has not locked the product (`FOR UPDATE NOWAIT` in a
third session); hold the product and verify that a separate reorder-lock attempt
waits for the receiver. They also cover legacy duplicate receiving, cancellation,
sale and import conflicts and conflicting import request keys. Both profiles cover
amending and cancelling against receiving, two queue requests for one product, and
queueing against archiving the product. These are proposed
real concurrency tests, **not executed against PostgreSQL**. The offline mock
validates orchestration, not PostgreSQL row locks or transaction rollback.

Each run gets new ids with 64 random bits. Before writing anything, the script checks
that no row uses them. If they are used it tries new ones, five times at most; if it
cannot confirm that they are unused, it stops without writing.

## Changing a pinned file

After a reviewed change to 002, 013, 014, 015, `support/state.sql`, `support/attestation.py`,
`support/attestation_tamper.sql`, `support/install_gate.sql`, `support/install_finish.sql`, C02, C04, C05 or G05, update its pin in
`run_tests.sh`.

## Proposed isolated validation sequence (not authorised to execute yet)

Use a separately approved, quiet, disposable test project with the verified
earlier baseline (including Stage 9 prerequisites); do not use the live project.
The runner is pinned to the existing isolated test project and its system identity.
Keep all app traffic, scheduled jobs and other migration administrators off that
target for the entire sequence. Supply the already-approved connection settings
as described in Stage 10's runner; never put credentials in the repository or logs.
From `supabase/tests/stage3a`, run each command only after the previous one has
succeeded and its output has been reviewed:

```sh
# Database access: NOT authorised in this local preparation phase.
./run_tests.sh status-3a                          # must report absent
./run_tests.sh run-3a                             # rollback suite including M01, T01 and R08
./run_tests.sh install-3a --i-accept-permanent-install
./run_tests.sh status-3a                          # must report only3a
./run_tests.sh run-3a                             # installed-schema regression; M01 skips
node two_session/run.ts run-3a --i-accept-permanent-test-rows
```

The permanent installer checks identity, explicit consent and the initial state,
then rechecks absence under relation locks in a single `psql --single-transaction`
invocation with `ON_ERROR_STOP=1`. It loads only 013 and 014, runs T01 against the
result, verifies that attestation completed in the same transaction, and removes
`rt_ref` before committing. It does not load the test fixtures or migration 015.
The final read-only check must confirm `only3a` and no reference schema. Any SQL
failure before commit aborts the installation transaction. These are intended
behaviours; they require PostgreSQL verification. The lock gate is not protection
against arbitrary concurrent administrative DDL. If the response is lost or the
state cannot be confirmed, stop and reconcile the actual state; never blindly retry.
The concurrency step commits test data and retains archived history. A failed step
must not be followed by a later one. No migration 015 or frontend deployment is
part of this procedure.

### install-3b: 015 on top of installed 013 and 014

**Written and self-tested offline only. Its SQL has never run on PostgreSQL**, and it
needs its own approval. `support/state.sql` must report `only3a`; any other state is
refused before anything is written. The single transaction then runs, in this order:

1. `install_gate_3b.sql`: timeouts, identity check, then the locks of
   `rollback_ddl_gate_3b.sql` (each waits at most 5 seconds) until COMMIT.
2. `install_check_3b.sql`: identity again, 013 and 014 complete, nothing of 015.
3. Migration 015 without its BEGIN/COMMIT lines; both forms have a pinned checksum
   that is verified again right before this step's connection.
4. T02, written by `support/attestation_3b.py`: replays 013, 014 and 015 in `rt_ref`,
   and what 002 and 004 set to protect `businesses` and `sale_items`, and compares the
   result with the installed definitions, as T01 does.
5. `install_finish_3b.sql`: requires T02 in this transaction and removes `rt_ref`.
6. `install_check_3b.sql` again: identity, and all of 013 to 015 present.

Any error undoes everything. A separate read-only session then reads the state. Only
exit code 0, all five markers and the state `installed` count as success. After an
unclear answer (for example a lost connection at COMMIT) it says not to retry.

### rehearse-3b: the same steps, never committed

**Also self-tested offline only.** It needs its own approval, because it connects and
holds the installer's locks on the test project until the rollback. It takes no options.
Both commands execute the same list of steps (`STEPS_3B` in `run_tests.sh`) after the
same checks. Three things keep the rehearsal from committing:

- the pinned Stage 9 epilogue ends the transaction with ROLLBACK, no file contains a
  COMMIT, and psql's `--single-transaction` (which would send one) is not used;
- when a step fails or the connection ends, the server drops the open transaction;
- the pinned Stage 9 preamble arms a tripwire that makes any COMMIT fail.

Afterwards, separate read-only sessions check for test rows (`residue_check.sql`), the
state `only3a` without `rt_ref` (`state.sql`), and an unchanged fingerprint of all
definitions in `public` and the list of schemas (`catalog_fingerprint.sql`, also read
before the rehearsal). The last one notices functions, views and constraints that 015
replaces under their old name. It does not cover the rows of real shops.

| Exit code | Message | Meaning |
|---|---|---|
| 0 | `REHEARSAL PASSED and rolled back. NOTHING WAS INSTALLED` | Every step reported success; database unchanged |
| 1 | `REHEARSAL FAILED` | The server reported an error; database unchanged. Find the cause first |
| 2 | `STOP` | Refused before the transaction |
| 4 | `REHEARSAL INCOMPLETE` | No clear answer, for example a lost connection; database unchanged now. Not a result |
| 4 | `REHEARSAL STOPPED BY A GUARD` | Something tried to commit and was refused |
| 4 | `REHEARSAL NOT CONFIRMED` | The checks afterwards failed or found a difference. Do not retry or install |
| 130 | `REHEARSAL INTERRUPTED` | Stopped by hand; state and test rows are still checked |

Not rehearsed: a real COMMIT, and the final state check of `install-3b` after it.

### T02: what the definition comparison covers, and what it does not

Reviewed on 2026-12-22 by reading, not on PostgreSQL. Migration 015 has 104 statements.
Five leave nothing behind (BEGIN, COMMIT, its lock timeout and its two own checks). The
other 99 are all replayed, and each kind of result is compared: 19 functions (15 new,
4 replaced), 8 triggers, 3 new tables with their policies, row level security and
privileges, 7 added columns, all added or replaced constraints, 3 indexes, the view and
the rows of `inventory_units`. **For what 015 itself adds or changes, the comparison is
sufficient.**

Also compared since the negative tests below were added: every trigger, policy, row level
security, owner, table and column privilege of `businesses` and `sale_items`. 015 lets the
app set `business_model` when a shop is created and adds a check to every sale line, so
these protections must be intact. The reference comes from 002 and 004 (pinned), then 013
and 015. An extra trigger is reported whatever its name. That includes
`trg_anonymize_staff_on_business_archive` of 011: **once Stage 10 is installed on the
project, T02 stops until 011 is added to the reference.** That is intended.

Still not compared:

| Not compared | Why it matters |
|---|---|
| `businesses`, `sale_items`: older columns, older or extra constraints and indexes | Their triggers, policies and privileges ARE compared, but only by name for the called function: see the functions below |
| `products`, `inventory_movements`, `reorder_queue_items`: policies, row level security, owner, older columns; extra constraints and indexes | Triggers and privileges of these three ARE compared |
| `v_products_with_aging`: owner and privileges | 015 replaces the view but does not set them |
| Functions that only 002 to 012 define: `is_business_owner`, `is_retailer`, `record_sale`, `protect_business_columns`, `prevent_sale_items_mutation` | The new policies and functions rely on the first two; every sale on `record_sale` |
| Switched-off internal foreign key triggers, comments, and the values that existing rows get in the new columns | The constraint definitions are compared, not whether enforcement was switched off |

One limit of the method: it shows that the installed objects equal the migration text,
not that this text is right.

### Negative tests of T02 (offline)

`selftest/attestation_3b_negative.py` runs as part of `./run_tests.sh selftest`. It
executes no SQL. It builds a model of the installed catalog in memory from the migrations,
makes one deliberate change per case (1,755 in all) and requires exactly the expected
finding, nothing less and nothing more. The unchanged model must give no finding.
What is compared is read from the generated T02 text, not repeated in the suite:

- a comparison with one part, table, column or function property less, or with the earlier
  filter, must make the suite fail (69 versions are tried);
- a query that was rewritten is refused as unknown. **After an intended change of the
  query, read the changed part, adapt its model, then its fingerprint in `KNOWN`.**
- a gap of the table above that starts to be noticed also fails, so this list stays true.

**Not proven by this:** that PostgreSQL evaluates the query as the model does. T01 has a
test that makes wrong changes on PostgreSQL and rolls them back (R08); T02 has none yet.
A passed rehearsal does not show that either.

## Tests in other folders that need 013

`../stage10/tests/J04_account_deletion.sql` and
`../stage9/tests/F11_append_only_triggers.sql` test rules that 013 changes. Their
runners do not load 013, so both fail with a clear message until it is installed.

## Security and retry limitations

Migration 002 originally grants `service_role` ALL on products. Migration 013
now revokes the table and protected-column grants, and migration 014 asserts
effective permissions. T00 checks the application roles, helper execution and
column privileges. Actual role membership, SET ROLE, schema creation, ownership,
default ACLs and service workflows still require separately authorized database
validation. Arbitrary postgres-owned code is within the approved trusted boundary.

- A confirmed transaction rollback (e.g. a server-reported lock timeout with the
  transaction aborted) is different from an uncertain client/network response.
  A lost response may have followed a successful commit. Do not automatically
  repeat a non-idempotent legacy stock adjustment: its effects could be duplicated.
  Legacy receiving is terminal and rejects an already-received reorder, rather
  than replaying a successful result. Reconcile server state before retrying.
- V2 retries must reuse the same original idempotency key and payload. A new key
  denotes a new operation. A conflicting payload using the same key must fail.
- Five-second `lock_timeout` applies to each lock wait, not an entire transaction;
  it does not prevent deadlocks or establish automatic retry guarantees.

## Reorder functions

`src/services/reorderService.ts` changes reorders only through `queue_reorder_item`,
`amend_reorder_item` and `transition_reorder_item` (014). Direct INSERT and UPDATE on
`reorder_queue_items` are revoked from every application role.

- Locks: profile, business, then the reorder. Queueing has no reorder yet and locks the
  product instead, so that it cannot be archived meanwhile. Amending and changing the
  status do not lock the product, so a reorder of an archived product can be cancelled.
- When the reorder no longer has the expected status, amend and transition return NULL
  and save nothing. The app shows this as a conflict, as before.
- `received` is refused here; only the receiving functions may set it.
- **Order of release:** an app version from before this change writes directly and gets
  "permission denied" once 014 is installed. A new app version needs 014 (and, for
  receiving, 015). Release the database and the app together.

Archiving several products with one UPDATE still locks them in no fixed order.
