# Stage 3A — Validation Closeout

**Date:** 22 December 2026  
**Target:** isolated test project `ri-stage9-test` (`wpqhaudrhvbulfejmvkk`), system identifier `7719508020808222182`  
**Verdict:** **STAGE 3A VALIDATION CLOSED**  
**Migration state:** `only3a` — 013 and 014 are **installed**, 015 is **absent**

This closes validation on the isolated test project only. It does not authorize Stage 3B, migration 015, or any production installation.

> **Correction.** An earlier version of this document said that migrations 013 and 014 were not installed. That was true of the pre-installation run in section 6, but is no longer true.

## 1. Results

| Validation | Result |
| --- | --- |
| Rollback suite before installation | 62 passed, 0 failed, 0 skipped (section 6) |
| Rollback suite with 013 and 014 installed | 59 passed, 0 failed, 1 expected skip (section 2) |
| Two-session concurrency, first run | Stopped at case 20 of 49; 19 passed (section 3) |
| Two-session concurrency, second run | 49 of 49 passed (section 3) |

### Migration state evidence

- `S3A_STATE=only3a` in all 61 state checks of the installed-state rollback run, the last at 15:47 IST.
- In that run `T01_attestation` passed: the installed definitions matched migrations 013 and 014.
- After the second concurrency run, the dashboard was viewed without the SQL Editor. The 013/014 functions were present, and none of the tables or functions that only 015 adds.
- No formal state check or definition comparison has been run since the concurrency runs.
- The saved logs show `only3a` from the run started at 13:10 IST. No installation log was found, so the exact installation time is not recorded here.

| Migration | SHA-256 | State in test project |
| --- | --- | --- |
| `013_stage3a_inventory_hardening.sql` | `9ff5c96391294187e805b4f08b31950ee78e3b37ade7c4926d8f577b93c51c09` | Installed |
| `014_stage3a_import_batches_cost_rpcs.sql` | `4be5a7a0487eec7c3825659c30d98a1e2e0eb0bbdf0322c9839fc333ee4de58f` | Installed |
| `015_stage3b_stock_receipts.sql` | `09dcfadb484fca60726673e2a6c25ef474454ade076b4c82d6f1d8e755c090bc` | Absent |

## 2. Rollback suite with 013 and 014 installed

Run `20261222-153604-32964`, 15:36–15:47 IST.

- 59 passed, 0 failed, 1 skipped. `M01_movement_backfill` was skipped because it needs a database without 013. It was part of the pre-installation run.
- All 60 residue checks reported `RT_CLEAN no synthetic rows remain`.
- `R01`, `R02`, `R07` and `R08` return `rc=3` by design: they check that a refusal happens.

## 3. Two-session concurrency runs

These tests commit rows, because two sessions can only meet over committed data. The harness stops at the first failure and writes no log file. **No terminal output of either run was found on disk.** This section relies on the results reported by the operator, the Postgres logs and the table contents viewed in the Supabase dashboard.

### First run — stopped at case 20 of 49

- **ID prefix:** `9a1e3a02-9e0e-4f47-8e8f-7ea7a1`
- **Case 20:** `legacy receipt owns reorder before waiting on product`
- **Error:** `The sessions did not meet: the waiting call was never blocked as expected.`
- **Final state of case 20:** reorder `ordered`, rice stock 10, 2 movements, so the receipt was not saved.

The harness did not detect the expected wait. The Postgres logs later confirmed that both expected lock waits did occur. Entries transcribed from the dashboard:

| Time (UTC) | Process | Entry |
| --- | --- | --- |
| 10:25:31.424 | 546161 (first) | still waiting for ShareLock on transaction 4636 after 1000.127 ms; held by 546164 (gate) |
| 10:25:33.173 | 546165 (second) | still waiting for ShareLock on transaction 4637 after 1000.105 ms; held by 546161 (first) |
| 10:25:35.425 | 546161 (first) | ERROR: canceling statement due to lock timeout |
| 10:25:35.425 | 546165 (second) | acquired ShareLock on transaction 4637 after 3251.912 ms |

The session names were inferred from the logged SQL and the order the harness uses. The first session timed out waiting for the product, while the second waited for the first and then acquired its lock.

**The reason the observer did not detect the wait remains unknown.** The logs show the expected locking behaviour, and no evidence of an application locking regression was found. This has not been conclusively shown to be a harness bug.

### Diagnostic change between the runs

Only `supabase/tests/stage3a/two_session/run.ts` was changed (46 lines added, 8 removed). A failed wait now reports which wait failed, every observer check, and the state of each call. SQL, timeouts, lock order and pass/fail rules were not changed.

- SHA-256 before: `e780eaf7005620e19e0e0ab9c57201f5a2ddaea053ee36410faa0e4722dfe101`
- SHA-256 after: `fd60b0db4004cb4b22abfd59643d5cbe08739737f258e0ae242423e502694113`

The unit tests were not run after this change.

### Second run — 49 of 49 passed

- **ID prefix:** `9a1e3a02-f094-40ff-8961-135763`
- **Case 20:** passed; its reorder is `received` and rice stock is 13, as expected.
- The 49 test shops are consistent with the reported result: the harness stops at the first failure, so reaching case 49 means cases 1–48 passed. The pass of case 49 itself rests on the operator's reported output.
- The errors seen in the Postgres logs were of the kinds these tests provoke on purpose.
- Because no wait failed, this run printed no diagnostics and does not explain the first run.

## 4. Rows left in the test project

| Run | Archived test shops |
| --- | --- |
| First | 20 |
| Second | 49 |
| **Total** | **69** |

- All 69 shops are archived and have no owner.
- No test users from these runs remain.
- The shops, their products and their history remain **by design**, because history is append-only. They must not be deleted or changed as part of this closeout.
- `residue_check.sql` does not look for these IDs, so `RT_CLEAN` says nothing about them.

## 5. Preserved evidence

Folder: [`evidence/stage3a_2026-12-22/`](evidence/stage3a_2026-12-22/)

| Item | Contents |
| --- | --- |
| `rollback_run_20261222-153604-32964/` | `summary.txt` and all 180 logs of the installed-state rollback run |
| `rollback_run_20261222-153604-32964_snapshot_sha256.txt` | Checksums of the SQL and scripts used by that run; its 013 and 014 match the table in section 1 |
| `state_check_20261222-153526-32758/` | State check just before that run (`only3a`) |
| `earlier_runs/` | Summaries of nine earlier runs that day, plus the log of each test that did not pass |
| `SHA256SUMS.txt` | Checksums of all 195 copied files |

The copies are byte-identical to the originals. `.txt` was added to the log names because the project's `.gitignore` excludes `*.log`.

**Earlier runs.** Four of the nine stopped at a test that did not pass: `C02_cost_history_bypass`, `D01_account_deletion`, `G05_receipt_links` and `P01_import_provenance`. Each later passed. `G05` belongs to Stage 3B and is not part of the Stage 3A result.

**Not preserved:**

- Logs of the pre-installation run `20261222-013359-2862`: the folder no longer exists.
- Terminal output of both concurrency runs: none was found.
- Postgres logs: only the entries transcribed in section 3. Supabase keeps logs for a limited time.
- One attempt at 13:04 IST that never connected (host name not found): not copied, as it holds no test result.

## 6. Pre-installation rollback run (historical)

Profile `3a`, run before 013 and 014 were installed. It is kept as recorded; its statements about the migration state describe that time only.

### Results

| Check | Result |
| --- | --- |
| Static safety | 56 files checked, 0 rejected |
| Tests passed | 62 |
| Tests failed | 0 |
| Tests skipped | 0 |
| B20 scalar validation | PASS |
| Migration replay/order negative tests | PASS — expected non-zero return codes correctly handled |
| Final residue | None (`RT_CLEAN no synthetic rows remain`) |
| Migration state before and after validation | `S3A_STATE=absent` — 013, 014 and 015 were all absent at that time |

The static safety count is taken from the supplied run output. The test totals, B20 result, expected negative-test failures, and final residue and migration state were corroborated against the existing run logs.

### Evidence as recorded at the time

Original log folder (**no longer present on 22 December 2026 when evidence was collected; these logs could not be preserved**):

`/var/folders/vc/k0z0smms7rx9hysd_5jk76f00000gn/T/ri-stage3a-run-20261222-013359-2862`

- `summary.txt`: 62 PASS entries, 0 FAIL entries and 0 SKIP entries.
- `B20_scalar_validation.log`: `RT_IDENTITY_OK`, `RT_PREAMBLE_OK`, `PASS FILE B20_scalar_validation` and `RT_EPILOGUE_OK`. The summary reports `rc=0`.
- `start.state.log` and `final.state.log`: both report `S3A_STATE=absent`. The runner's state check found none of the monitored migration 013–015 schema objects.
- `final.residue.log`: reports `RT_CLEAN no synthetic rows remain`.

#### Expected negative-test results

| Test | Result | Expected refusal confirmed in the log |
| --- | --- | --- |
| `R01_013_twice` | PASS (`rc=3`) | Migration 013 refuses reapplication (`P0001`). |
| `R02_014_twice` | PASS (`rc=3`) | Migration 014 refuses reapplication (`P0001`). |
| `R03_014_without_013` | PASS (`rc=3`) | Migration 014 requires migration 013 first (`P0001`). |
| `R06_014_after_cost_change` | PASS (`rc=3`) | Migration 014 refuses installation after unaudited cost changes (`P0001`). |
| `R07_014_twice_after_cost_change` | PASS (`rc=3`) | Migration 014 refuses reapplication after a cost change (`P0001`). |
| `R08_attestation_finds_changes` | PASS (`rc=3`) | Attestation detects four schema differences (`P0004`). |

The non-zero return codes in these negative tests are expected outcomes, not failed tests. They are already included in the 62 passed tests.

## 7. Repository status

Reviewed on 22 December 2026, before this document was updated: branch `feature/stage-3a-hardening`, HEAD `bcbd76e`, nothing staged, **97 modified files and 25 untracked entries**.

- `run.ts` was the only file changed between the start of the diagnostic edit and that review. It is **not** the only uncommitted change.
- Substantial earlier work is also uncommitted, including migrations 013 and 014 in their installed form, migration 015, the whole `supabase/tests/stage3a/` folder, and application files under `src/`.
- The exact installed versions of 013 and 014 are therefore not yet in Git history.

## 8. Remaining limitations

1. The missed detection in the first concurrency run is unexplained and could happen again.
2. No formal state check, definition comparison or unit test run has followed the second concurrency run.
3. Evidence for the concurrency runs is partly transcribed or reported, not saved output (sections 3 and 5).
4. Stage 3B, migration 015 and any production installation each need separate explicit approval.

No tests, database operations or Git changes were made to prepare this update.
