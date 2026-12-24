# Stage 3A, Phase 3A: implementation report

**State:** all Phase 3A files are written and pass the offline checks. No SQL has been run, parsed or applied by a database. Nothing is staged, committed or pushed.

**Your prompt was cut off** at "* The trigger" in section 3. I continued from sections 1 to 3 and the plan you accepted earlier. Any requirement after that point, most likely about the cost-history trigger, tests or reporting, was not seen. Please resend it.

## 1. What changed

### Migration 013 (existing draft, corrected)
- `products.cost_revision` and `cost_updated_at`, maintained by the database.
- `inventory_movements.movement_seq`: old rows are numbered by `(created_at, id)`; new rows are numbered by a `GENERATED ALWAYS AS IDENTITY` column. It orders movements; it is not a report cutoff.
- Only trusted functions can add movements. History cannot be edited, deleted or truncated. The one exception is clearing `created_by` when an account is deleted.
- `received` can only be set through `receive_reorder_item`.
- The three older stock functions lock profile, then shop, then product, and give up after 5 seconds. Imports keep `businesses FOR UPDATE`. `record_sale` is unchanged.
- Changed in this step: removed the unused `ri.cost_change_actor` setting, and switched `movement_seq` to a real identity column.

### Migration 014 (existing draft, corrected)
- `product_cost_changes`, `inventory_import_batches`, `adjust_inventory_stock_v2`, `import_inventory_batch_v2`, `update_product_unit_cost`.
- Changed in this step: one comment only.

### App
- Stock adjustments, imports and cost edits call the new functions with a request key. Retrying the same request reuses its key; changing any detail creates a new one.
- Editing a product's cost now asks for a reason (5 to 300 characters).
- Clear messages for: busy, key already used, connection lost before confirmation, and cost saved but other details not saved.

### Tests
- `supabase/tests/stage3a/`: runner, 12 rolled-back test files, 27 two-session cases, README.
- F11 and J04 updated for the new rules. The Stage 10 runner loads 013 for J04 only.
- Four new unit test files.

## 2. Offline checks

| Check | Result |
|---|---|
| Unit tests | 1031 of 1031 pass |
| TypeScript (`tsc -b`) and type check of the new tests | No errors |
| `npm run build` | Succeeds (existing large-bundle warning) |
| `npm run lint` | 2 errors, both already in `src/pages/AiCopilotPage.tsx:85`; none from this work |
| SQL safety checks, Stage 9 / 10 / 3A | All pass |
| Runner self-tests | Stage 10: 108 of 108. Stage 3A: 27 of 27 |
| Scope check by checksum | 15 existing files changed, all in scope; your three untracked files are identical; 002-012 and `DashboardLiveInventorySection` unchanged |

## 3. Pending: needs a database

None of this is proven yet:
1. That 013 and 014 are valid SQL and apply cleanly.
2. All 12 Stage 3A test files, and the "refuses to apply twice" checks.
3. All 27 two-session cases.
4. The new versions of F11 and J04. Their earlier passes do not count for the new versions.
5. The changed screens against a real database.

## 4. Things to know

- **Do not release the app changes yet.** The app calls functions that exist only after 013 and 014 are installed.
- **F11 will fail until 013 is installed** in the test project. It stops with a message that says so.
- **The two-session tests leave data behind** in the test project: 27 archived test shops with their products and history. The script refuses to run without an explicit flag.
- **C02 skips the SQL safety checker** because it has to try forbidden settings. A checksum protects it instead, so review it by eye.
- The two-session tests use the exact orders listed. They cannot rule out every possible deadlock.

## 5. Release order and rollback

1. Run the rolled-back tests on the test project.
2. Install 013, then 014, in the test project. Run F11, J04 and the two-session tests.
3. Install 013, then 014, in the live project.
4. Release the app.

- Before step 3 the live project is untouched.
- After step 3 the current app is expected to keep working, because the older functions remain. It never sets `received` directly, so the new rule does not affect it.
- If the app release goes wrong, go back to the previous app version and leave 013 and 014 in place. There is no script that removes them, and removing them would delete cost history.

## 6. Open question for later

`service_role` (the server's admin key) has full rights on `products` from migration 002, including creating triggers. Removing the trigger right would be safer. I did not change it, because you have not approved it.
