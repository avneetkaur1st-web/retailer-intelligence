# Stage 3B — Completion and Handover

**Date:** 22 December 2026  
**Target:** isolated test project `ri-stage9-test` (`wpqhaudrhvbulfejmvkk`), system identifier `7719508020808222182`  
**Status:** **STAGE 3B CLOSED**  
**Migration state:** `installed` — 013, 014 and 015 are installed in the test project

**Stage 3C onward is not authorized.** Closing Stage 3B also does not authorize any production installation. Each needs separate explicit approval.

> **Update, later on 22 December 2026:** migration 016 (Stage 3C) was approved separately, and is now installed and validated in the test project. See the [Stage 3C completion record](stage3c_completion_2026-12-22.md). The rest of this document describes the situation when Stage 3B was closed.

## 1. What was installed

Migration 015 adds:

- stock receipts, and full or partial receiving of reorders;
- business models (trading or manufacturing) and product classifications;
- stock units and purchase-unit conversions;
- cost history driven by receipts.

Manufacturing execution and bills of materials are not included.

| Migration | SHA-256 | State in test project |
| --- | --- | --- |
| `013_stage3a_inventory_hardening.sql` | `9ff5c96391294187e805b4f08b31950ee78e3b37ade7c4926d8f577b93c51c09` | Installed |
| `014_stage3a_import_batches_cost_rpcs.sql` | `4be5a7a0487eec7c3825659c30d98a1e2e0eb0bbdf0322c9839fc333ee4de58f` | Installed |
| `015_stage3b_stock_receipts.sql` | `09dcfadb484fca60726673e2a6c25ef474454ade076b4c82d6f1d8e755c090bc` | Installed |

Installation run `20261222-170938-92551`, started 17:09 IST. Before the commit, the installed definitions were compared with migrations 013 to 015 and matched (`PASS FILE T02_attestation_3b`). A separate session then read the state `installed`.

This replaces the "015 is absent" status in the [Stage 3A closeout](stage3a-review/stage3a_rollback_validation_2026-12-22.md), which was correct when written.

## 2. Validation results

| Validation | Result | Source |
| --- | --- | --- |
| Rollback-only rehearsal, first run | Failed safely with `42601`; rolled back | Log `20261222-164146-39066` |
| Rollback-only rehearsal, second run | Passed; rolled back | Log `20261222-165706-91256` |
| Combined Stage 3A–3B, after installation | 26 passed, 0 failed, 1 expected skip, zero residue | Log `20261222-171220-92880` |
| Stage 9 regression, first run | 37 passed, 1 failed (`E07`), zero residue | Log `20261222-171843-93982` |
| Stage 9 regression, final run | 38 of 38 passed, zero residue | Log `20261222-172944-95793` |
| Stage 3B two-session concurrency | 56 of 56 passed | Reported by the operator; no log file |

- The skipped test is `M01_movement_backfill`, which needs a database without migration 013.
- The first rehearsal failed on a syntax error in the support file `install_check_3b.sql`, before migration 015 ran. Parentheses were added around one `CASE` expression, and that file's checksum was updated in `run_tests.sh`.

## 3. E07 test correction

Case E07i inserts a sale line for one shop that points to another shop's product. It expected foreign key `sale_items_product_business_fk` to refuse it with `23503`.

Migration 015 adds the trigger `trg_sale_product_classification`, which refuses the same row earlier, with `22023`. The row was still refused, so the test was out of date and the database was not at fault.

Only `supabase/tests/stage9/tests/E07_constraint_backstop.sql` was changed:

- E07i now expects `22023` with no constraint name.
- The new check E07j confirms that the foreign key still exists and is validated.
- The header comment explains the change.

Both checks passed in the final Stage 9 run. E07 now needs migration 015. It confirms that the foreign key is present but no longer triggers it.

## 4. Pre-installation backup

- **Folder:** `~/retailer-intelligence-backups/ri-stage9-test-pre-stage3b-20261222T113547Z/`
- **File:** `ri-stage9-test-only3a.dump`, 656,168 bytes, taken 17:06–17:08 IST
- **SHA-256:** `b5eaf117ae85e67db95b365f0b01f45f41d680aa21a6aba55f720311981c7ff7`
- **Verified:** the checksum matches, the state was `only3a` before and after the dump, and the archive lists the 013/014 tables but none of the 015 tables.
- **Not tested:** no restore has been attempted, so recovery is unproven.

The file contains login records, including password hashes. Do not upload or share it.

## 5. Test data kept on purpose

The concurrency tests commit rows and leave their shops archived. These shops remain intentionally. Do not delete or modify them.

There were 69 after the Stage 3A runs. The total after the Stage 3B run has not been counted. "Zero residue" above covers the rollback suites, not these shops.

## 6. Remaining limitations

1. **No undo script.** Reversing migration 015 would mean restoring the backup, which has not been tested.
2. **One backup copy**, on one Mac without disk encryption. It leaves out database-wide roles, uploaded Storage files and Supabase project settings.
3. **Test project only.** These runs say nothing about the production project.
4. **Stage 3A concurrency question still open.** Why the harness did not detect a wait in case 20 of the first Stage 3A run remains unknown.
5. **Concurrency evidence is the operator's report.** The harness writes no log file.
6. **Logs are in a temporary macOS folder** (`$TMPDIR/ri-stage3a-run-…` and `ri-stage9-run-…`) and may be deleted by the system. They have not been copied into the project.
7. **Misleading message.** For another shop's product, the new trigger says "Raw materials cannot be sold through POS". The refusal itself is correct.
8. **Older wording.** The header of migration 015 and `supabase/tests/stage3a/README.md` still describe 015 or its installer as not yet run on PostgreSQL. They were left unchanged.
9. **Later update:** Migrations 013 to 018 and their tests were committed locally on 23 December 2026 (`4ae823a`, not pushed).

## 7. Next steps, each needing separate approval

- Preserve the logs and commit the Stage 3A and 3B work.
- Test a restore of the backup in a separate project.
- Decide whether and when to start Stage 3C, and whether to plan a production installation.
