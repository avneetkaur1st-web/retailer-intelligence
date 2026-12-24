# Stage 3A closure and Stage 3B (stock receipts)

Local work only. **No database was contacted, no SQL was run, nothing was committed or
pushed.** PostgreSQL has never read migrations 013, 014 or 015. "Done" below means
written and checked offline.

Focused diff (this request only): `stage3b_stage3a_closure.diff`.

## 1. Please confirm these choices

The full Stage 2 design document is not in this repository or elsewhere on this Mac. I
used the decisions quoted in your messages. I had to choose the following myself:

1. **Only one of the two links is checked at COMMIT.** A receipt and its movement name
   each other. The receipt is written first, so its link to the movement must wait for
   COMMIT. The movement is written second, so its link back is checked at once. The
   guarantee is the same. If the frozen design says both links must wait, that is a
   one-line change in 015, plus its test expectations.
2. **Over-receipt is refused.** Receiving more than the remaining quantity gives an error.
3. **After the first delivery the ordered quantity is fixed.** To change it, cancel the
   rest and queue a new reorder.
4. **A reorder without a quantity is completed by its first receipt.**
5. **An archived product cannot receive stock.**
6. **A receipt copies the product's current cost.** It does not take a purchase price
   and never changes the product's cost.
7. **The old `receive_reorder_item` now follows the new rules.** Otherwise it would be a
   way to close a reorder without a receipt. A smaller quantity now leaves it "ordered".
8. **Names and result fields** of the new functions and columns.
9. **Lock order for receiving:** profile, shop, reorder, product. Your approved order has
   no place for the reorder; this is the order 013 already uses.

## 2. The migrations

| Migration | Change in this request |
|---|---|
| 013 | `cost_revision` starts at 1, not 0, and cannot be lower than 1 |
| 014 | A history row must have revision 2 or higher |
| 015 (new) | `stock_receipts`; `stock_receipt_id` on movements; `received_quantity` on reorders; `record_stock_receipt`; `receive_reorder_item_v2`; stricter reorder rules |

**Cost revisions:** revision 1 is the starting cost and has no history row. The first cost
change creates revision 2, the next one revision 3. Earlier reports in this folder that
say revision 0 are out of date on this point. The RPC signature is unchanged.

## 3. Stage 3A closure checklist

"Test" names the SQL test that is written for it. None has been run.

| Item | State | Test |
|---|---|---|
| 014 future-revision fix | Kept, now with baseline 1 | C05 |
| Baseline 0 or 1 | Resolved: 1 everywhere | C01, C03, T00 |
| First, second and later cost changes | Written | C01, C03, C05 |
| COMMIT check and rollback | Written; a real COMMIT is pending | C02, C05 |
| Exact row written in advance by trusted code | Written | C04, C05 |
| Wrong revision, wrong old or new cost, stale history | Refused | C04, C05 |
| Direct history inserts by app roles | Refused | A01, C05 |
| Idempotency and trigger security | Unchanged | S02, S03, C02, C03 |
| 013 and 014 work in PostgreSQL | **Pending** | Needs a database |

## 4. Stage 3B acceptance checklist

| Requirement | State | Test |
|---|---|---|
| Full, partial and several partial receipts | Written | G01 |
| Over-receipt refused | Written | G01, G04 |
| Repeated request adds nothing; key reuse refused | Written | G01, G02 |
| Two receipts at the same time | Written | Two-session cases |
| Receipt and movement match | Written | G01, G02, G03, G05 |
| Cost and cost revision copied | Written | G01, two-session |
| COMMIT check of the link | Written; a real COMMIT is pending | G05 |
| Failed receipt saves nothing | Written | G04, G05 |
| Other shops, investors, anon and service_role refused | Written | G03 |
| Append-only receipts and account deletion | Written | S04, G03, D01 |
| Each migration refuses a second run; 015 needs 014 | Written | R04, R05 |
| Reorder screen can receive in parts | Written; not opened in a browser | Unit tests (service only) |
| No manufacturing or BOM features | Confirmed | - |

## 5. Offline results

| Check | Result |
|---|---|
| Unit tests | 1066 of 1066 |
| TypeScript (app and Stage 3 tests) | Pass |
| Build | Pass (existing warning about bundle size) |
| Lint | 2 errors, both old: `src/pages/AiCopilotPage.tsx` line 85 |
| Stage 3 static check | 19 test files accepted; 3 of them by checksum only |
| Stage 3 runner self-tests | 34 of 34 (with a stand-in for `psql`) |
| Stage 9 static check | 38 test files accepted |
| Stage 10 static check and self-tests | 45 test files accepted; 105 of 105 |

Static checks look for unsafe statements. They do not prove that the SQL is valid.

## 6. Known limitations

- **The app needs 013, 014 and 015 before release.** The new code reads
  `received_quantity` and calls `receive_reorder_item_v2`. Without 015 the reorder list fails.
- **Dashboard label:** `DashboardLiveInventorySection` was off limits. After a partial
  delivery it still shows the full ordered quantity, not the rest.
- `record_stock_receipt` has no screen yet.
- Reorders received before 015 show a received quantity of 0, because it was never stored.
- The question whether `service_role` holds TRIGGER on `products` is still open. See
  `supabase/tests/stage3a/README.md`.

**Only a real database can show:** that 013 to 015 apply; that all SQL tests pass; that
COMMIT refuses a receipt without its movement; how two simultaneous receipts behave; the
real permissions; and how long the migrations lock the tables with real data. The
two-session script leaves test rows behind for good, so it needs separate approval.

## 7. Files changed in this request

- **Migrations:** 013, 014, and new `015_stage3b_stock_receipts.sql`.
- **App:** `ReorderQueueModal.tsx`, `useBusinessInventory.ts`, `InventoryManagementPage.tsx`,
  `inventoryService.ts`, `reorderService.ts`, `types/inventory.ts`, `inventoryAnalytics.ts`.
- **Stage 3 SQL tests** (`supabase/tests/stage3a/`): new G01 to G05; changed C01 to C05,
  D01, M01, S04, T00, `run_tests.sh`, `support/state.sql`, the self-tests, both
  two-session files and the README.
- **Stage 9 test F11, one line:** `TRUNCATE` became `TRUNCATE ... CASCADE`, because
  receipts now refer to movements. It still expects a refusal. No Stage 9 function,
  migration or runner changed.
- **Unit tests:** new `reorderReceipts.test.ts`; changed `inventoryPaging.test.ts` and
  `stage3aTwoSession.test.ts`.
- **Stage 10:** nothing changed in this request. The two Stage 10 test files in the Git
  status below are from an earlier approved step.

## 8. Git status

Branch `feature/stage-3a-hardening`, last commit `bcbd76e`, nothing staged. This list
also contains the uncommitted work of the earlier Stage 3A steps.

```
 M src/components/inventory/InventoryImportModal.tsx
 M src/components/inventory/ProductFormModal.tsx
 M src/components/inventory/ReorderQueueModal.tsx
 M src/components/inventory/StockAdjustmentModal.tsx
 M src/hooks/useBusinessInventory.ts
 M src/pages/InventoryManagementPage.tsx
 M src/services/inventoryService.ts
 M src/services/reorderService.ts
 M src/types/inventory.ts
 M src/utils/inventoryAnalytics.ts
 M src/utils/productValidation.ts
 M supabase/migrations/013_stage3a_inventory_hardening.sql
 M supabase/migrations/014_stage3a_import_batches_cost_rpcs.sql
 M supabase/tests/stage10/README.md
 M supabase/tests/stage10/tests/J04_account_deletion.sql
 M supabase/tests/stage9/tests/F11_append_only_triggers.sql
 M tests/unit/inventoryPaging.test.ts
?? "Employees and payroll dashboard.png"
?? docs/handover/stage3a-review/
?? src/utils/costChangeReason.ts
?? src/utils/productSaveOutcome.ts
?? src/utils/requestKey.ts
?? stage3a_readonly_catalog_inspect_s09_s17_v5.sql
?? stage3a_readonly_catalog_inspect_s09_s17_v6.sql
?? supabase/migrations/015_stage3b_stock_receipts.sql
?? supabase/tests/stage3a/
?? tests/unit/inventoryRpcV2.test.ts
?? tests/unit/productCostUpdate.test.ts
?? tests/unit/productSaveOutcome.test.ts
?? tests/unit/reorderReceipts.test.ts
?? tests/unit/requestKey.test.ts
?? tests/unit/stage3aTwoSession.test.ts
```
