# Stage 3C — Completion and Handover (migration 018)

**Date:** 23 December 2026  
**Target:** isolated test project `ri-stage9-test` (`wpqhaudrhvbulfejmvkk`), system identifier `7719508020808222182`  
**Status:** **MIGRATION 018 INSTALLED AND VALIDATED** in the test project. Not ready for shop owners: see [section 6](#6-what-is-done-and-what-is-not)  
**Migration state:** `installed018` — 013 to 018 are installed  
**Final definitions fingerprint:** `f8bf71e1733efa2c9d81211ef7c2aaa2`

**Later update:** migrations 005 to 012 and 019 were installed on top of 018 on 23 December 2026. The state and fingerprint above are those after 018. See the [completion record of 019](stage3c_019_completion_2026-12-23.md) for the current ones.

This closes the database work for migration 018 only. It does not authorize migration 019 or any production installation. Each needs separate explicit approval.

## 1. What was installed

Migration 018 adds corrections of a production:

- a shop owner can correct how much material a production actually used, with a reason;
- the original production is never changed; only the difference moves stock and cost;
- a production can be corrected several times, and a full reversal also undoes its corrections;
- a correction is refused once the production is reversed or any stock of the finished good has gone out since, so a saved sale never gets another cost.

The five design assumptions behind these rules were accepted on 23 December 2026, before the first test. They are listed in the [installation procedure](stage3c_018_install_procedure.md#what-018-does).

It contains no app screens. **The recipe, production and correction screens remain for Stage 4.**

| Item | Value |
| --- | --- |
| File | `supabase/migrations/018_stage3c_production_corrections.sql` |
| SHA-256 | `acb9098f41eb7cc88e5410008212784f978774d641819d040230fb38e7c2dda5` |
| Installed | 23 December 2026, 02:00 IST, in one attempt |

Before the commit, the installed definitions were compared with migrations 013 to 018 and matched (`PASS FILE T05_attestation_018`). A separate read-only session then confirmed the project identity and the state `installed018`.

## 2. Validation results

Logs are in `~/retailer-intelligence-test-logs/`. All runs were on 23 December 2026.

| Validation | Result | Log folder |
| --- | --- | --- |
| Before installation: tests of 018, first run, rolled back | **Stopped at the third test**: 2 passed, 1 error, 4 not run. See below | `run-018-20261223-005215` |
| Before installation: tests of 018, second run, rolled back | 7 of 7 passed | `run-018-20261223-010401` |
| Before installation: regression tests, rolled back | 74 passed, 1 documented skip, of 75 | `regress-018-20261223-011045` |
| Before installation: rehearsal, rolled back | Passed; fingerprint unchanged | `rehearse-018-20261223-015051` |
| Before installation: backup | Verified, see [section 4](#4-pre-installation-backup) | `backup-018-20261223-015422` |
| Installation | Installed; definitions match 013 to 018 | `install-018-20261223-015831` |
| Status check after installation | Identity confirmed, state `installed018` | `installed-status-018-20261223-020115` |
| Tests of 018 on the installed schema | **7 of 7 passed**, zero residue | `installed-run-018-20261223-020134` |
| Regression tests on the installed schema, first run | **Stopped after 6 of 75** by a connection timeout; no test failed. See below | `installed-regress-018-20261223-020435` |
| Status check before the second run | Identity, state and fingerprint as expected | `installed-status-018-20261223-020905` |
| Regression tests on the installed schema, second run | **74 passed**, 1 documented skip, 0 failed, of 75, zero residue | `installed-regress-018-20261223-020921` |
| Two-session concurrency | **20 of 20 passed** | `two-session-018-20261223-024515` |

- The skipped test is `M01_movement_backfill`, which needs a database without migration 013.
- The 74 regression tests are 22 from Stages 3A and 3B, 37 from Stage 9, 8 of migration 016 and 7 of migration 017.
- The fingerprint was `a148b39e886a3866dd83b0479eafd089` before the installation. After it, every reading was `f8bf71e1733efa2c9d81211ef7c2aaa2`, including the one after the concurrency run.
- The fingerprint covers the definitions in the schema `public` and the list of schemas. It does not cover other schemas, roles, project settings or table rows.

**The two runs that stopped.** Neither changed the database, and each was repeated only after separate approval.

1. **First run of the 018 tests.** `X02_correction_refusals` stopped with error `42702`, because the test used the name `r` for both a variable and a table. This was a mistake in the test, not in the migration. Only that name was changed in the test file, in two lines. Migration 018 was not changed.
2. **First regression run after the installation.** The sixth test, `C04_cost_history_mismatch`, passed. The read-only connection that reads the fingerprint afterwards then failed with `timeout expired`, so the runner stopped. The final checks of the same run connected again and found no residue and the expected state and fingerprint. The cause of the timeout is not known.

## 3. Archived test shops, kept on purpose

The concurrency tests must save their rows, so they cannot be rolled back. Each case leaves one archived shop with its products and history. Its test user is deleted. **These 20 shops are kept intentionally. Do not delete or modify them.** They are in addition to the archived shops of Stages 3A and 3B, the 19 of [migration 016](stage3c_completion_2026-12-22.md#3-archived-test-shops-kept-on-purpose) and the 22 of [migration 017](stage3c_017_completion_2026-12-23.md#3-archived-test-shops-kept-on-purpose).

| # | Case | Archived shop ID |
| --- | --- | --- |
| 1 | Two different corrections of one production | `9a1e3a02-632e-4d1e-8f24-5ed68b001002` |
| 2 | Two people enter the same correction | `9a1e3a02-632e-4d1e-8f24-5ed68b002002` |
| 3 | Same correction request twice | `9a1e3a02-632e-4d1e-8f24-5ed68b003002` |
| 4 | Same key, other quantity | `9a1e3a02-632e-4d1e-8f24-5ed68b004002` |
| 5 | Correction first, another production finds too little | `9a1e3a02-632e-4d1e-8f24-5ed68b005002` |
| 6 | Another production first, correction finds too little | `9a1e3a02-632e-4d1e-8f24-5ed68b006002` |
| 7 | Correction returns material first, another production uses it | `9a1e3a02-632e-4d1e-8f24-5ed68b007002` |
| 8 | Same finished good made again first, correction second | `9a1e3a02-632e-4d1e-8f24-5ed68b008002` |
| 9 | Correction and another production meet | `9a1e3a02-632e-4d1e-8f24-5ed68b009002` |
| 10 | Another production and a correction meet | `9a1e3a02-632e-4d1e-8f24-5ed68b00a002` |
| 11 | Correction first, reversal second | `9a1e3a02-632e-4d1e-8f24-5ed68b00b002` |
| 12 | Reversal first, correction second | `9a1e3a02-632e-4d1e-8f24-5ed68b00c002` |
| 13 | Material lost first, correction second | `9a1e3a02-632e-4d1e-8f24-5ed68b00d002` |
| 14 | Correction first, too much material lost second | `9a1e3a02-632e-4d1e-8f24-5ed68b00e002` |
| 15 | Material cost edit first, correction second | `9a1e3a02-632e-4d1e-8f24-5ed68b00f002` |
| 16 | Sale of the finished good first, correction second | `9a1e3a02-632e-4d1e-8f24-5ed68b010002` |
| 17 | Correction first, sale of the finished good second | `9a1e3a02-632e-4d1e-8f24-5ed68b011002` |
| 18 | Account deletion first, correction second | `9a1e3a02-632e-4d1e-8f24-5ed68b012002` |
| 19 | Correction first, account deletion second | `9a1e3a02-632e-4d1e-8f24-5ed68b013002` |
| 20 | Correction gives up after 5 seconds | `9a1e3a02-632e-4d1e-8f24-5ed68b014002` |

**Verified isolation.** Read-only checks before and after the run showed:

- all 20 shops are archived, inactive and without an owner, and no test user is left;
- none of the checked product, movement, production, wastage, correction and reversal links points to another shop;
- every row outside this run was unchanged in the 23 tables compared; the number of shops went from 169 to 189;
- no stock is negative, and stock equals the sum of the movements for every product;
- stock, productions, corrections, reversals, sales and movements were as expected in all 20 shops.

## 4. Pre-installation backup

- **Started:** 23 December 2026, 01:54 IST (22 December, 20:24:34 UTC), directly before the installation
- **Folder:** `~/retailer-intelligence-backups/ri-stage9-test-pre-stage018-20261222T202434Z/`
- **File:** `ri-stage9-test-before-018.dump`, 864,453 bytes
- **SHA-256:** `13cd51ebea3581ec44541f984ae97fdff298efe5627e6826e65acde0c17328d0`
- **Verified:** the whole archive can be read, the state and fingerprint were the same before and after the dump, and the archive contains the objects of 016 and 017 and nothing from 018.
- **Private:** it is on one Mac, outside every Git repository, and only the owner's account can open it.
- **Restore testing remains outstanding.** No restore has been attempted, so recovery is unproven.

The file contains login records, including password hashes. Do not copy it into the repository, upload it or share it. It holds the data as it was before 018, so it does not contain the 20 shops above.

## 5. Procedure and tests

- [Installation procedure](stage3c_018_install_procedure.md), completed. Do not run `install-018` again. Keep `~/retailer-intelligence-backups/attempt-018.txt`: it makes the runner refuse a second installation.
- The rehearsal passed at 01:53 IST for exactly the files that were installed. Its record is `~/retailer-intelligence-backups/rehearsal-018.txt`.
- Tests: `supabase/tests/stage3c/tests_018/`. Commands: `supabase/tests/stage3a/README.md`.

## 6. What is done and what is not

| Area | Status |
| --- | --- |
| Database validation in the test project | **Complete** for 018: tests, regression, rehearsal, installation and concurrency |
| App label for the new movement type | Written in the uncommitted app code. Not released, and not checked in a running app |
| App screens for recipes, production, wastage and corrections | **Pending.** Not started; planned for Stage 4. The app does not call these database functions yet |
| Production readiness | **Not established.** 018 is not installed in the production project, and nothing here was tested there |
| Backup restore | **Not tested** |

## 7. Remaining limitations

1. **Restore untested, and no undo script.** Reversing 018 would mean restoring the backup.
2. **One backup copy**, on one Mac. It leaves out database-wide roles, uploaded Storage files and Supabase project settings.
3. **Test project only.** These results say nothing about the production project.
4. **App label must be released first.** The label "Production Correction" must be live before anyone records a correction. An older app version does not know this movement type.
5. **Later update:** Migrations 013 to 018 and their tests were committed locally on 23 December 2026 (`4ae823a`, not pushed).

## 8. Next steps, each needing separate approval

- Commit the Stage 3 work.
- Test a restore of a backup in a separate project.
- Decide whether and when to start the Stage 4 screens. Migration 019 has been installed since: see the [completion record of 019](stage3c_019_completion_2026-12-23.md).
