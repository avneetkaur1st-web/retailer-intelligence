# Stage 10 concurrency catalogue

Run `node --test concurrency/stage10Catalogue.test.ts` from this directory.
All 24 IDs select deterministic schedules in memory. The runner checks the whole
plan before dispatch. The C–F branch cannot launch a transport or supply journal
evidence. L probes cannot be mixed into a C–F run. A non-pass stops dispatch.
Only fixed negative controls can change model responses.

## Shared contract for every row

Two synthetic worker sessions share an in-memory lock manager. One logical
observer checks committed state, error responses, ownership of locks and final
invariants. It runs in the same process. There is no third connection. Both
workers acknowledge each named barrier after the designated actor acts.
The first number is the step and the second identifies the actor. A wait means
the lock manager observed a conflicting holder. A later step resumes the
attempt after release, or the scenario models a timeout or victim abort.
No wall-clock delay establishes an ordering. Defaults are 15 seconds per case,
five seconds per barrier and 60 seconds per run.

Each worker starts a private transaction on its first action after a boundary.
Commit publishes only modeled changes. Rollback and every expected error
discard the private state and release the worker's locks. The observer checks
that errors did not change committed rows. Every case requires zero remaining
transactions and locks, an unchanged full B fixture, and the expected complete
modeled A state. Cleanup aborts any remaining work, resets the in-memory state
and discards the fixtures. No real residue check is implied.

A and B are separate businesses with distinct employees and profile identities.
A has a draft and a prior finalized period unless stated otherwise. Insertion
fixtures start without a draft line or dependent segment. D03 has no dependent
draft segment, so the attempted delete is meaningful under the restrictive FK.
Financial history includes amounts, segment data, payment reference and time,
finalization metadata and fingerprint. This is a projection of selected fields,
not an implementation of every schema constraint. D05 models the SET NULL
effects for the selected user, with a different user's references preserved.
It does not delete a profile or an authentication user.

## Schedules and outcomes

The schedule column lists all barriers in execution order. Diagnostic names
are expanded below. A dash indicates an error-free schedule. The shared worker,
observer, rollback, cleanup and timeout rules above apply to every case.

| ID | Purpose | Prerequisites | Barriers | Expected result | Expected errors in order | Scope |
|---|---|---|---|---|---|---|
| C01 | Business serialization | A and B initialized at zero | s1_w1_begin → s2_w2_beginB → s3_w2_commit → s4_w2_begin → s5_w1_commit → s6_w2_begin → s7_w2_commit | B proceeds while second A waits | — | 005 model |
| C02 | Concurrent ledger allocation | A and B initialized at zero | s1_w1_allocate → s2_w2_allocate → s3_w1_commit → s4_w2_allocate → s5_w2_commit | A ledger 1 then 2 | — | 005 model |
| C03 | Unique document numbers | A and B initialized at zero | s1_w1_numbers → s2_w2_numbers → s3_w1_commit → s4_w2_numbers → s5_w2_commit | Two unique numbers per prefix | — | 005 model |
| C04 | Counter rollback | A and B initialized at zero | s1_w1_allocate → s2_w2_allocate → s3_w1_rollback → s4_w2_allocate → s5_w2_commit | Abandoned ledger 1 reused | — | 005 model |
| C05 | First use | A counter absent, B initialized | s1_w1_begin → s2_w2_begin → s3_w1_allocate → s4_w1_commit → s5_w2_begin → s6_w2_allocate → s7_w2_commit | Single A row, ledger 2 | — | 005 model |
| C06 | Lock budget | A and B initialized at zero | s1_w1_begin → s2_w2_begin → s3_w2_expire → s4_w1_commit | Blocked transaction expires without writing | timeout 55P03 | 005 model |
| D01 | Insertion before scrub | A draft without line, A finalized snapshot and independent B payroll | s1_w2_mask → s2_w1_insert → s3_w2_rollback → s4_w1_insert → s5_w2_mask → s6_w1_commit → s7_w2_mask → s8_w2_commit | Fresh scrub sees committed insertion | contention 55P03 | 005 model |
| D02 | Scrub rollback | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_mask → s2_w2_line → s3_w1_rollback → s4_w2_read → s5_w2_commit | NOWAIT conflict then original rows visible | contention 55P03 | 005 model |
| D03 | Reconstruction | A and B payroll, A draft without dependent segments | s1_w1_mask → s2_w1_commit → s3_w2_delete → s4_w2_insert → s5_w2_restore → s6_w2_delete → s7_w2_rebuild → s8_w2_commit | Reject restoration, permit masked rebuild | immutableLine 42501, immutableLine 42501 | 005 model |
| D04 | Business isolation | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_mask → s2_w2_readB → s3_w1_commit → s4_w2_readB → s5_w2_commit | B unchanged throughout A scrub | — | 005 model |
| D05 | Profile references | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_mask → s2_w1_commit → s3_w2_clearRefs → s4_w1_read → s5_w2_commit → s6_w1_read → s7_w1_commit | Only A profile U references cleared | — | 005 model |
| D06 | Financial history | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_mask → s2_w2_read → s3_w1_commit → s4_w2_read → s5_w2_commit | Final snapshot masked without financial changes | — | 005 model |
| E01 | Parent versus line | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_finalize → s2_w2_line → s3_w1_commit → s4_w2_line | Finalized parent rejects waiting line | immutableLine 42501 | 005 model |
| E02 | Segment versus parent | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_segment → s2_w2_finalize → s3_w1_commit → s4_w2_finalize → s5_w2_commit → s6_w1_segment | Draft segment completes first, further edits refused | immutableSegment 42501 | 005 model |
| E03 | Competing transitions | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_finalize → s2_w2_finalize → s3_w1_commit → s4_w2_finalize | Only first finalization survives | immutableRun 42501 | 005 model |
| E04 | Parent versus scrub | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_finalize → s2_w2_mask → s3_w1_commit → s4_w2_mask → s5_w2_commit | NOWAIT aborts scrub, fresh scrub succeeds | contention 55P03 | 005 model |
| E05 | Parent before child | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_parent → s2_w2_parent → s3_w1_child → s4_w1_commit → s5_w2_parent → s6_w2_child → s7_w2_commit | Second writer cannot enter child first | — | future writer lock contract |
| E06 | Draft and final guards | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_line → s2_w2_finalize → s3_w1_commit → s4_w2_finalize → s5_w2_commit → s6_w1_line → s7_w1_delete → s8_w1_segment | Draft edit survives, final edits refused | immutableLine 42501, immutableLine 42501, immutableSegment 42501 | 005 model |
| F01 | Read Committed | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_mask → s2_w2_read → s3_w1_commit → s4_w2_read → s5_w2_commit | Reader sees committed masking only | — | 005 model |
| F02 | Repeatable Read | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_rr → s2_w2_read → s3_w1_mask → s4_w2_commit | Reject before scrub | repeatable 0A000 | 005 model |
| F03 | Serializable | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_serial → s2_w2_read → s3_w1_mask → s4_w2_commit | Reject before scrub | serializable 0A000 | 005 model |
| F04 | Mixed isolation | A draft without line, A finalized snapshot and independent B payroll | s1_w1_rr → s2_w1_insert → s3_w2_mask → s4_w1_commit → s5_w2_mask → s6_w2_commit | Read Committed sees Repeatable Read insertion | — | 005 model |
| F05 | Mid-scrub failure | Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references | s1_w1_partial → s2_w2_read → s3_w1_mask → s4_w2_read → s5_w2_commit | Partial private write discarded, no visible change | injected Z1001 | synthetic failure injection |
| F06 | Whole transaction retries | A and B initialized at zero | s1_w1_begin → s2_w2_begin → s3_w2_expire → s4_w1_commit → s5_w2_retry → s6_w2_commit → s7_w1_beginB → s8_w2_allocate → s9_w1_begin → s10_w2_beginB → s11_w2_deadlock → s12_w1_begin → s13_w1_commit → s14_w2_retry → s15_w2_commit → s16_w2_serial → s17_w2_allocate → s18_w2_serialization → s19_w2_retry → s20_w2_commit | Timeout, deadlock and serialization each restart once | timeout 55P03, deadlock 40P01, serialization 40001 | future retry contract with synthetic database errors |

## Diagnostic contract

| Name | SQLSTATE | Hint | Operation or normalized diagnostic |
|---|---|---|---|
| immutableLine | 42501 | immutable_change | payroll_lines |
| immutableSegment | 42501 | immutable_change | payroll_line_segments |
| immutableRun | 42501 | immutable_change | payroll_runs |
| contention | 55P03 | — | nowait |
| timeout | 55P03 | — | lock timeout |
| deadlock | 40P01 | — | deadlock detected |
| serialization | 40001 | — | could not serialize access |
| repeatable | 0A000 | — | Employee anonymization requires Read Committed isolation (current: repeatable read) |
| serializable | 0A000 | — | Employee anonymization requires Read Committed isolation (current: serializable) |
| injected | Z1001 | — | synthetic scrub interruption |

These diagnostics are synthetic tuples. The guard checks use table context
and the exact hint. Isolation rejection uses the isolation-specific message.
Lock categories distinguish NOWAIT from waiting until a timeout. These are
normalized model responses, not captured PostgreSQL error reports.

## Interpretation and limitations

- C01–C06 model business counter locking, the ledger and all seven document
  prefixes. Simulated first-use initialization and reuse do not prove the
  server's lock scheduler or allocation behavior.
- D01 covers an insertion refused while the employee is locked, followed by
  rollback, an insertion that wins the race, and a scrub that sees the new
  committed line. D02–D06 cover rollback, restoration attempts, isolation,
  selective reference clearing and preservation of finalized history.
- E01–E04 and E06 model direct row transitions and guards only. Finalization
  changes the status, time, user and sequence once. No calculation, balance
  recomputation, public payroll API or RPC correctness is tested. E05 describes
  the future parent-first writer contract. A trigger does not guarantee that
  every future caller acquires locks in that order.
- F01–F04 model specific visibility and rejection schedules. F04 covers a
  Repeatable Read inserter and a Read Committed scrubber. The model does not
  implement PostgreSQL MVCC or serializable conflict detection.
- F05 stages a masked employee and first line with the finalized line still
  visible only in its prior shape. The observer sees the original committed
  state before and after Z1001. A partial-commit negative control must fail.
  No failure-injection trigger exists.
- F06a models lock timeout (55P03) after a wait. F06b establishes a two-worker
  wait cycle and models a deadlock victim (40P01). F06c supplies a synthetic
  serialization failure (40001). Each abort discards the transaction. Each
  retry begins with a new transaction ID, the original logical key and
  isolation level, no held locks or writes, and a new business-lock acquisition.
  The expected ledger attempts are 1, 2, 2, 3, 3 with final ledger 3.
  Only the exact expected responses permit those scheduled retries. Unknown
  errors fail the case. No automated production retry policy is enabled.
