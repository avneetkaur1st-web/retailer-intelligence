# Stage 3C — Completion and Handover (migrations 005 to 012 and 019)

**Date:** 23 December 2026  
**Target:** isolated test project `ri-stage9-test` (`wpqhaudrhvbulfejmvkk`), system identifier `7719508020808222182`  
**Status:** **MIGRATIONS 005 TO 012 AND 019 INSTALLED, AND 019 VALIDATED**, in the test project. Not ready for shop owners: see [section 7](#7-what-is-done-and-what-is-not)  
**Migration state:** `installed019` — 005 to 019 are installed  
**Final definitions fingerprint:** `9d7b37d30994f4958168dc5f0f78e758`

This completes the Stage 3 database work (013 to 019) in the test project. It does not authorize any production installation. Stage 10 (005 to 012) is installed because 019 needs it, but its own tests have not been run on the installed database.

## 1. What was installed

Migration 019 is the database part of Profit Report V2:

- every production gets the next production number of its shop; every correction and reversal gets the next correction number;
- a report can be tied to these numbers, so later changes never alter an older report;
- the production cost of a period can be shown as materials, wastage and extra cost. It is information only and is not deducted from the profit again;
- the 67 productions and 23 corrections and reversals that existed already were numbered during the installation, in the order of their stock movements.

It contains no app screens. **The production screens and the report screen remain for Stage 4.**

019 cannot work without migration 012, so 005 to 012 were installed with it, unchanged and in one transaction. Migrations 013 to 018 were not run again.

| Item | Value |
| --- | --- |
| File | `supabase/migrations/019_stage3c_profit_report_v2.sql` |
| SHA-256 | `da7210b55e05489f1d814ecdf3a9e8753ef60f3b1750a3e62c68ec6d953d2d82` |
| Files 005 to 012 | Checksums in [document 2](2-database.md#migration-order) |
| Installed | 23 December 2026, started 16:43 IST, in one attempt |

Before the commit, the new definitions were compared with migrations 005 to 012 and 019 and matched (`PASS FILE T06_attestation_019`). All older definitions and all older rows were the same before and after.

## 2. Validation results

All runs were on 23 December 2026. The logs are in [stage3c_019_evidence](stage3c_019_evidence/), with checksums in `SHA256SUMS.txt`. The user folder and the temporary folders are shortened in them; nothing else was changed.

| Validation | Result | File |
| --- | --- | --- |
| Before installation: tests of 019, rolled back | 10 of 10 passed: 8 tests and 2 refusal checks | `01` |
| Before installation: regression tests, rolled back | **Stopped after 67 passes and 1 skip** by a connection timeout; no test failed. See below | `02` |
| Before installation: remaining regression tests W00–W06 and X00–X06, rolled back | 14 of 14 passed, plus T00 twice | `03` |
| Offline self-tests of the runner | 1,648 passed, 0 failed | `04` |
| Status check | Identity, state `installed018` and fingerprint as expected | `05` |
| Rehearsal, rolled back | Passed; database unchanged | `06` |
| Backup | Verified, see [section 5](#5-pre-installation-backup) | `07` |
| Installation | Installed; definitions match 005 to 012 and 019 | `08` |
| Separate read-only verification | Passed, see [section 3](#3-verification-after-the-installation) | `09` |
| Two-session concurrency | **18 of 18 passed** | `10` |
| Tests of 019 on the installed schema | **8 of 8 passed**, zero residue | `11` |
| Regression tests on the installed schema | **81 passed**, 1 documented skip, 0 failed, of 82, zero residue | `12` |

- The skipped test is `M01_movement_backfill`, which needs a database without migration 013.
- The 81 regression tests are 22 from Stages 3A and 3B, 37 from Stage 9, 8 of migration 016, 7 of 017 and 7 of 018. **They do not include the Stage 10 tests.**
- The fingerprint was `f8bf71e1733efa2c9d81211ef7c2aaa2` before the installation. After it, every reading was `9d7b37d30994f4958168dc5f0f78e758`.
- The fingerprint covers the definitions in the schema `public` and the list of schemas. It does not cover other schemas, roles, project settings or table rows.
- The rolled-back tests only advanced the counter of movement numbers, as expected. PostgreSQL never rolls such counters back, so some numbers are skipped.

**The run that stopped.** In the first regression run before the installation, the test `W00_wastage_objects` had finished. One of the read-only connections that check the database afterwards then failed with `timeout expired`, so the runner stopped. The final check of the same run found no residue. The remaining tests were run only after separate approval. The cause of the timeout is not known.

## 3. Verification after the installation

A separate read-only session found:

- all 17 new tables with row-level security; the app can only read 14 of them, and the other 3 are closed to it;
- 62 new functions: signed-in users can call 29, anonymous visitors none;
- the 15 Stage 10 tables empty;
- 67 of 67 productions and 23 of 23 corrections and reversals numbered, with no gap, wrong shop or wrong order, and all 55 counters correct;
- every table that existed before with exactly the same rows.

## 4. Archived test shops, kept on purpose

The concurrency tests must save their rows, so they cannot be rolled back. Each case leaves one archived shop with its products and history. Its test user is deleted. **These 18 shops are kept intentionally. Do not delete or modify them.** They are in addition to the 186 archived shops of the earlier Stage 3 runs, which makes 204.

| # | Case | Archived shop ID |
| --- | --- | --- |
| 1 | First two productions of a shop, no shared product | `9a1e3a02-8f5f-40e7-8f24-1ea490001002` |
| 2 | Very first production is undone, the other one gets number 1 | `9a1e3a02-8f5f-40e7-8f24-1ea490002002` |
| 3 | Two more productions, no shared product | `9a1e3a02-8f5f-40e7-8f24-1ea490003002` |
| 4 | A production is undone, the waiting one gets its number | `9a1e3a02-8f5f-40e7-8f24-1ea490004002` |
| 5 | Correction first, reversal of another production second | `9a1e3a02-8f5f-40e7-8f24-1ea490005002` |
| 6 | Reversal first, correction of another production second | `9a1e3a02-8f5f-40e7-8f24-1ea490006002` |
| 7 | A correction is undone, the waiting reversal gets its number | `9a1e3a02-8f5f-40e7-8f24-1ea490007002` |
| 8 | Correction first, another production second | `9a1e3a02-8f5f-40e7-8f24-1ea490008002` |
| 9 | Same production request twice | `9a1e3a02-8f5f-40e7-8f24-1ea490009002` |
| 10 | Two productions meet at a shared material | `9a1e3a02-8f5f-40e7-8f24-1ea49000a002` |
| 11 | A correction and a production meet at a shared material | `9a1e3a02-8f5f-40e7-8f24-1ea49000b002` |
| 12 | Report during an unsaved production | `9a1e3a02-8f5f-40e7-8f24-1ea49000c002` |
| 13 | Report during an unsaved correction | `9a1e3a02-8f5f-40e7-8f24-1ea49000d002` |
| 14 | Report during an unsaved reversal | `9a1e3a02-8f5f-40e7-8f24-1ea49000e002` |
| 15 | Sale of another product during an unsaved production | `9a1e3a02-8f5f-40e7-8f24-1ea49000f002` |
| 16 | Production gives up after 5 seconds at the counter | `9a1e3a02-8f5f-40e7-8f24-1ea490010002` |
| 17 | Production first, account deletion second | `9a1e3a02-8f5f-40e7-8f24-1ea490011002` |
| 18 | Account deletion first, production second | `9a1e3a02-8f5f-40e7-8f24-1ea490012002` |

**Verified isolation.** Read-only checks before and after the run showed:

- all 18 shops are archived, inactive and without an owner, and no test user is left;
- none of the checked product, movement, production, wastage, correction and reversal links points to another shop;
- every row outside this run was unchanged in the 40 tables compared; the number of shops went from 189 to 207;
- no stock is negative, and stock equals the sum of the movements for every product;
- stock, productions, corrections, reversals, sales, movements and report numbers were as expected in all 18 shops. Together they hold 30 productions, 5 corrections and 4 reversals.

## 5. Pre-installation backup

- **Started:** 23 December 2026, 16:37 IST (11:07:24 UTC), directly before the installation
- **Folder:** `~/retailer-intelligence-backups/ri-stage9-test-pre-stage019-20261223T110724Z/`
- **File:** `ri-stage9-test-before-019.dump`, 929,609 bytes
- **SHA-256:** `24db7e7fa17a4f8997bc897e532fa12ab2acfe5e2ae58584af8699e587736754`
- **Verified:** the whole archive can be read, the state, fingerprint and rows were the same before and after the dump, and the archive contains the objects of 013 to 018 and nothing from 005 to 012 or 019.
- **Private:** it is on one Mac, outside every Git repository, and only the owner's account can open it.
- **Restore testing remains outstanding.** No restore has been attempted, so recovery is unproven.

The file contains login records, including password hashes. Do not copy it into the repository, upload it or share it. It does not contain the 18 shops above.

## 6. Procedure and tests

- Do not run `install-019` again. Keep `~/retailer-intelligence-backups/attempt-019.txt`: it makes the runner refuse a second installation.
- The order was `status-019`, `rehearse-019`, `backup-019`, `install-019`. Each step had its own approval. The help text at the top of `supabase/tests/stage3a/run_tests.sh` describes them.
- Tests: `supabase/tests/stage3c/tests_019/`. Concurrency cases: `supabase/tests/stage3c/two_session/cases_019.ts`.

## 7. What is done and what is not

| Area | Status |
| --- | --- |
| Stage 3 database, 013 to 019, in the test project | **Complete**: tests, regression, rehearsal, installation and concurrency |
| Stage 10 tests on the installed database | **Not run.** The Stage 10 runner refuses to start while Stage 10 is installed, so it must be adapted and reviewed first |
| App screens for production, corrections and Profit Report V2 | **Pending.** Not started; planned for Stage 4. The app does not call these functions yet |
| Production readiness | **Not established.** Nothing here was installed or tested in the production project |
| Backup restore | **Not tested** |

## 8. Older findings, inspected and left unchanged

Neither was caused by Stage 3 tests or by migration 019.

**Eight sales out of order.** One product (`P7-RICE-BULK`) of the made-up shop "Phase 7 Store A" has 13 movements from 18 December 2026, before Stage 3. In the order of `movement_seq`, 8 of them do not continue from the movement before.

- The sales came from simultaneous test checkouts. `created_at` holds the time at which each transaction started, not the order in which they were saved, and migration 013 numbered older movements by it. The file says that this does not prove the original order.
- Sorted by their stock values, the 13 movements form one unbroken chain from 0 to 87. The stock and the total are correct, and no production uses this product.
- Only movements from before 013 can be affected. The same can happen when 013 is installed on another database with simultaneous older sales.

**Three test accounts.** `phase7-retailer-a`, `phase7-retailer-b` and `phase7-investor`, all at `@ri-phase7.example.test`, are the made-up accounts of the Stage 9 tests (`supabase/tests/stage9-phase7/trackAFixtures.ts`). They were created on 18 December 2026 and last used that day. The two retailers each own one active test shop.

## 9. Remaining limitations

1. **Restore untested, and no undo script.** Reversing this installation would mean restoring the backup.
2. **One backup copy**, on one Mac. It leaves out database-wide roles, uploaded Storage files and Supabase project settings.
3. **Test project only.** These results say nothing about the production project.
4. **Productions of one shop wait for each other** for a moment, also when they share no product, because they take their numbers in turn. A request gives up after 5 seconds. Sales and reports do not wait.
5. **Older wording in the migration.** The header of 019 still says "Not yet run against PostgreSQL". It was left unchanged because the file is protected by its checksum. This document is the current status.

## 10. Next steps, each needing separate approval

- Adapt the Stage 10 runner and run the Stage 10 tests on the installed database.
- Test a restore of a backup in a separate project.
- Stage 4: the production and report screens.
