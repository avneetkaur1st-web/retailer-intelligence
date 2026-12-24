# Phase 3A: final corrections (Prompt 2 of 2)

Branch `feature/stage-3a-hardening`, on commit `bcbd76e`. **No SQL has ever been run
or parsed by PostgreSQL, in this pass or in Prompt 1.** The SQL checks below are static.

- `stage3a_phase3A_final_consolidated.diff`: all of Phase 3A (41 files), compared with `bcbd76e`
- `stage3a_phase3A_report.md`, `stage3a_phase3A_complete.diff`: the Prompt 1 originals, unchanged

## 1. Files changed in this pass

| Area | Files |
|---|---|
| A | `supabase/tests/stage10/`: `run_tests.sh`, `selftest/guard_selftests.sh`, `README.md`, `tests/J04_account_deletion.sql` |
| B | `supabase/tests/stage3a/two_session/`: `cases.ts`, `run.ts`; `tests/unit/stage3aTwoSession.test.ts` |
| C | `supabase/tests/stage3a/`: `tests/C04_cost_history_mismatch.sql` (new), `run_tests.sh`, `selftest/runner_selftests.sh` |
| D | `src/services/inventoryService.ts`, `src/hooks/useBusinessInventory.ts`, `src/utils/productSaveOutcome.ts` (new), `tests/unit/inventoryRpcV2.test.ts`, `tests/unit/productSaveOutcome.test.ts` (new) |
| E | `supabase/tests/stage3a/README.md` (also describes B and C) |

Migrations 002 to 014 were not changed in this pass.

## 2 and 3. Stage 10 is independent again (A)

The Stage 10 runner and its self-tests are byte-identical to the committed version,
and the runner does not mention 013. J04 keeps its improved checks and now says that
013 must already be installed. **Until then, J04 fails with "PREREQUISITE MISSING".**
Stage 9's F11 has the same prerequisite, from Prompt 1.

## 4. Two-session ids (B)

- Each run gets 64 random bits from the system's secure generator (before: 16).
  All ids of a run come from that one value, so every session shares them.
- Before the first write, a read-only query looks for the ids in nine tables. If they
  are used, new ones are tried, five times at most. If this cannot be confirmed, the
  run stops and nothing is written.
- If the database refuses to create the test shop, the script now deletes nothing,
  because the rows with those ids may not be its own.
- `--i-accept-permanent-test-rows` is still required, and the warning is unchanged.

The request mentions five two-session scripts. There are two: `cases.ts` (27 cases)
and `run.ts`. Both were inspected. Neither was run against a database.

## 5. Cost-history mismatch tests (C)

Expected results were read from the trigger and constraints in 014. Not yet run.

| History row written in advance | Expected |
|---|---|
| Wrong old cost, wrong new cost, or wrong source | Error 23505 on `product_cost_changes_revision_unique`; row and cost change both undone |
| Exact match | Accepted; it stays the only row |
| Stale: same costs, but an earlier revision | Not accepted; the change gets its own row |
| Wrong revision (a future one) | The change succeeds with its own correct row, **but the wrong row stays** |
| Import that fails after changing a cost | Product and history both undone |

**Design problem in 014.** The last-but-one case breaks the rule that no incorrect
history row may remain. The trigger never checks such a row by itself. When the product
reaches that revision, the next cost change is refused unless the row happens to match it.
Only code running as postgres can write such a row; app users and `service_role` have
read-only access according to 014, and `update_product_unit_cost` writes the right
revision and undoes everything on a mismatch. C04 records this as a KNOWN GAP. Fixing it
means changing 014, which needs your decision.

## 6. Messages after a lost response (D)

| Situation | What the user is told |
|---|---|
| Everything confirmed | Success |
| Cost saved, details refused | The cost was saved, the details were not, and why |
| Details response lost, product reloaded, all as requested | Success, based on the reloaded product |
| Details response lost, reloaded values differ | The connection was lost; these are the saved values |
| Cost response lost | Reloaded product decides; the details were not sent |
| Response lost and reload failed | The outcome is not known; check the product first |

Nothing is sent again automatically. Request-key rules are the same: a retry with the
same cost and reason uses the same key. Archiving, reactivating, stock adjustments,
imports and new products now also reload after a lost response. Errors 08xxx, 40003 and
PGRST001 count as "not known", because the server itself lost its database connection.

## 7. Unresolved security review item: `service_role` and TRIGGER on `products` (E)

**Not a verified exploit or a confirmed vulnerability.** Migration 002, line 610, grants
ALL on `products` to `service_role`, which includes TRIGGER. In theory a holder who can
also run SQL could attach a trigger that runs inside trusted updates. Local files cannot
show the real grants, who can use the role, or what depends on it, so nothing was
changed. The checks to make are in `supabase/tests/stage3a/README.md`.

## 8. Offline results

| Check | Result |
|---|---|
| Unit tests | 1060 of 1060 (Prompt 1: 1031) |
| TypeScript, app and new tests | Pass |
| Production build | Pass, with the existing large-file warning |
| Lint | 2 errors, both existing: `src/pages/AiCopilotPage.tsx:85`. None new |
| Static SQL safety, Stage 9 / 10 / 3A | 38 / 45 / 13 test files accepted. C02 is pinned instead of checked |
| Stage 3A runner self-tests (stand-in for psql) | 28 of 28 |
| Stage 10 runner self-tests (stand-in for psql) | 105 of 105, as before Prompt 1 |
| Two-session scripts | Read, type-checked, unit-tested with a stand-in; `plan` lists 27 cases |

The new messages were not viewed in the running app, because it connects to Supabase.

Review of 013 and 014: approved design unchanged. The one session setting left,
`ri.cost_change_source`, only labels a history row as an import; it is not used for trust.

## 9. Remaining risks

- The SQL may contain errors that only PostgreSQL can find.
- The gap in section 5 and the question in section 7 are open.
- A reload right after a lost response can be too early to show a save that is still
  running. For the cost, the request key makes a retry safe. Saving the details twice
  stores the same values, but could overwrite a change made elsewhere in between.
- The app now needs 013 and 014. Do not release it before they are installed.

## 10. Database checks still to do, each needing separate approval

1. Read-only catalog inspection (v6) of the test project, and the privilege review of section 7
2. Stage 3A rolled-back tests, including C02, C04 and M01
3. Decision on the gap in 014, then installing 013 and 014 in the test project
4. Stage 9 F11 and Stage 10 J04, then the full Stage 9 and Stage 10 suites
5. The 27 two-session cases, which leave rows behind permanently
6. The app against the test project, including lost connections

## 11 to 13. Final state

```
 M src/components/inventory/InventoryImportModal.tsx
 M src/components/inventory/ProductFormModal.tsx
 M src/components/inventory/StockAdjustmentModal.tsx
 M src/hooks/useBusinessInventory.ts
 M src/pages/InventoryManagementPage.tsx
 M src/services/inventoryService.ts
 M src/types/inventory.ts
 M src/utils/productValidation.ts
 M supabase/migrations/013_stage3a_inventory_hardening.sql
 M supabase/migrations/014_stage3a_import_batches_cost_rpcs.sql
 M supabase/tests/stage10/README.md
 M supabase/tests/stage10/tests/J04_account_deletion.sql
 M supabase/tests/stage9/tests/F11_append_only_triggers.sql
?? "Employees and payroll dashboard.png"
?? docs/handover/stage3a-review/
?? src/utils/costChangeReason.ts
?? src/utils/productSaveOutcome.ts
?? src/utils/requestKey.ts
?? stage3a_readonly_catalog_inspect_s09_s17_v5.sql
?? stage3a_readonly_catalog_inspect_s09_s17_v6.sql
?? supabase/tests/stage3a/
?? tests/unit/inventoryRpcV2.test.ts
?? tests/unit/productCostUpdate.test.ts
?? tests/unit/productSaveOutcome.test.ts
?? tests/unit/requestKey.test.ts
?? tests/unit/stage3aTwoSession.test.ts
```

Nothing is staged, committed or pushed. No database was contacted and no SQL was run.
The dashboard image and the v5 and v6 SQL files were not touched.
