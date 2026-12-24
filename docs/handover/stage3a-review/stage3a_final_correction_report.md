# Stage 3A: final local correction

Nothing was run on PostgreSQL or Supabase, and nothing was committed. All results
below come from offline checks. The full diff is in `stage3a_final_correction.diff`.
The request text ended at "7. Final report ... 1. Files changed. 2", so the other
sections of this report are chosen by its author.

## 1. Files changed

| Area | Files |
|---|---|
| Migration | `supabase/migrations/014_stage3a_import_batches_cost_rpcs.sql` |
| App | `src/services/reorderService.ts` |
| Runner (in `supabase/tests/stage3a/`) | `run_tests.sh`, `support/state.sql`, `selftest/runner_selftests.sh`, `README.md`; new: `support/attestation.py`, `support/change_cost.sql` |
| Updated database tests | `tests/` T00, D01, S05, G01, G03, G04; `only3a/` T00, D01; `pinned_tests/G05` |
| New database tests | `tests/` L01, L02, L03, P01 |
| Concurrency tests | `two_session/cases.ts`, `two_session/run.ts` |
| Unit tests | `tests/unit/stage3aTwoSession.test.ts`; new: `tests/unit/reorderLifecycle.test.ts` |

Unchanged, confirmed by SHA-256: migration 015, migration 013, `DashboardLiveInventorySection.tsx`
and every other file that existed before.

## 2. What was done

**Reorder functions (014).** `queue_reorder_item`, `amend_reorder_item` and
`transition_reorder_item`. Each checks the retailer, then locks profile, business and
reorder. Queueing has no reorder yet, so it locks the product. The three service
functions keep their names, arguments and results. Direct INSERT and UPDATE are revoked.

**Applying 014 twice.** The existing-object check now comes before the cost check.
Before, a second run after a normal cost change gave the wrong reason. Both checks
still refuse. R06 and R07 test them.

**Attestation.** T01 rebuilds a reference copy from the approved 013 and 014 and
compares functions, triggers, columns, constraints, indexes, policies and permissions,
plus the lock order of the nine trusted functions. It runs right after T00 in `run-3a`,
without using 015, and stops the run on any difference.

**Tests.** Permissions and ownership (L02), lifecycle (L01), rollback (L03), cost history
and import origin (P01), nine new concurrency cases, and all Stage 9 sales tests except
the wrapper probe.

## 3. Offline results

| Check | Result |
|---|---|
| Unit tests | 1081 of 1081 pass |
| Type checks (app and tests) | Pass |
| Stage 9 / Stage 10 static checks | Pass (38 / 45 files) |
| Stage 3A static check | Pass (55 files for 013-014; 23 combined) |
| Runner self-tests | 53 of 53 pass |
| Lint | 2 errors, both already there: `src/pages/AiCopilotPage.tsx:85` |

## 4. Behaviour that changed

- A reorder that does not exist or belongs to another shop now gives "Reorder item not
  found or access denied." Before, the app showed it as a conflict.
- More than 3 decimals is refused. Before, the database rounded silently.
- If another request holds a lock for 5 seconds, the app says that another change is being saved.

## 5. Open points

1. No database test, including the attestation comparison and the concurrency cases, has
   run on PostgreSQL. SQL errors that only a server finds are still possible.
2. The app needs 015: it reads `received_quantity` and calls `receive_reorder_item_v2`.
   It cannot be released with 013 and 014 alone.
3. An older app version loses reorder changes as soon as 014 is installed ("permission
   denied"). Database and app must be released together.
4. T01 does not compare functions that only 002 to 012 define, nor extra constraints,
   indexes, columns or policies on older tables. It does not cover 015.
5. The concurrency setup still writes one reorder directly as `postgres`, because it needs
   a known id. No application role can do that.
6. Archiving several products in one step still locks them in no fixed order.
