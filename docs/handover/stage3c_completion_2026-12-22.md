# Stage 3C — Completion and Handover (migration 016)

**Date:** 22 December 2026  
**Target:** isolated test project `ri-stage9-test` (`wpqhaudrhvbulfejmvkk`), system identifier `7719508020808222182`  
**Status:** **MIGRATION 016 INSTALLED AND VALIDATED** in the test project  
**Migration state:** `installed3c` — 013, 014, 015 and 016 are installed  
**Final definitions fingerprint:** `2c14d90a69067b0d0fdfe5ca291dbbec`

**Later update:** migration 017 was installed on top of 016 on 22 December 2026. The state and fingerprint above are those of 016 alone. See the [completion record of 017](stage3c_017_completion_2026-12-23.md). Migration 018 followed on 23 December 2026: see the [completion record of 018](stage3c_018_completion_2026-12-23.md) for the current ones.

This closes the database work for migration 016 only. It does not authorize migrations 017 to 019 or any production installation. Each needs separate explicit approval.

## 1. What was installed

Migration 016 adds:

- recipes for finished goods;
- one-step production, which uses up materials and adds finished goods;
- cost snapshots for each production run;
- full reversal of a production run, allowed only if no finished-product stock has gone out since that run.

It contains no app screens. **The recipe and production screens remain for Stage 4.**

| Item | Value |
| --- | --- |
| File | `supabase/migrations/016_stage3c_recipes_production.sql` |
| SHA-256 | `31dafef50edc9662e7f9a00c9e17b0a1d23e224d2173c6283539e9f6681c0146` |
| Installed | 22 December 2026, 21:16 IST, in one attempt |
| Installation log | `20261222-211420-85183` |

Before the commit, the installed definitions were compared with migrations 013 to 016 and matched (`PASS FILE T03_attestation_3c`). Separate read-only sessions then confirmed the project identity and the state `installed3c`.

## 2. Validation results

| Validation | Result | Log |
| --- | --- | --- |
| Rollback-only rehearsal, before installation | Passed; rolled back; fingerprint unchanged | `20261222-210427-83693` |
| Status check after installation | Identity confirmed, state `installed3c` | `20261222-211629-85772` |
| Stage 3C tests on the installed 016 | **8 of 8 passed**, zero residue | `20261222-211746-86177` |
| Regression tests on the installed 016 | **59 of 59 passed**, 1 documented skip, zero residue | `20261222-212122-87045` |
| Two-session concurrency | **19 of 19 passed** | No log file; see section 6 |

- The skipped test is `M01_movement_backfill`, which needs a database without migration 013.
- The regression tests are 22 from Stages 3A and 3B and 37 from Stage 9.
- The fingerprint was `cacc690d06d1749a18939ae35cdab3f2` before the installation. After it, every reading was `2c14d90a69067b0d0fdfe5ca291dbbec`, including the one after the concurrency run.
- The fingerprint covers the definitions in the schema `public` and the list of schemas. It does not cover other schemas, roles, project settings or table rows.
- After the concurrency run, a read-only comparison of the 18 `public` tables, the login users and the login identities found every row outside that run unchanged. In the 19 shops, no stock was negative, and each product's stock equalled the sum of its movements.

## 3. Archived test shops, kept on purpose

The concurrency tests must save their rows, so they cannot be rolled back. Each case leaves one archived shop with its products and history. Its test user is deleted. **These 19 shops are kept intentionally. Do not delete or modify them.** They are in addition to the archived shops of Stages 3A and 3B.

| # | Case | Archived shop ID |
| --- | --- | --- |
| 1 | Same finished good twice, material for one | `9a1e3a02-b18f-4554-8c15-aee7e9001002` |
| 2 | Two finished goods, material for one | `9a1e3a02-b18f-4554-8c15-aee7e9002002` |
| 3 | Same finished good twice, material for both | `9a1e3a02-b18f-4554-8c15-aee7e9003002` |
| 4 | Two finished goods, material for both | `9a1e3a02-b18f-4554-8c15-aee7e9004002` |
| 5 | Two finished goods, materials listed in opposite order | `9a1e3a02-b18f-4554-8c15-aee7e9005002` |
| 6 | Same production request twice | `9a1e3a02-b18f-4554-8c15-aee7e9006002` |
| 7 | Same key, different production | `9a1e3a02-b18f-4554-8c15-aee7e9007002` |
| 8 | Production first, sale of the material second | `9a1e3a02-b18f-4554-8c15-aee7e9008002` |
| 9 | Production first, too much material lost second | `9a1e3a02-b18f-4554-8c15-aee7e9009002` |
| 10 | Production first, material lost second | `9a1e3a02-b18f-4554-8c15-aee7e900a002` |
| 11 | Material lost first, production second | `9a1e3a02-b18f-4554-8c15-aee7e900b002` |
| 12 | Production first, sale of the finished good second | `9a1e3a02-b18f-4554-8c15-aee7e900c002` |
| 13 | Sale of the finished good first, production second | `9a1e3a02-b18f-4554-8c15-aee7e900d002` |
| 14 | Material cost edit first, production second | `9a1e3a02-b18f-4554-8c15-aee7e900e002` |
| 15 | Two reversals of one production | `9a1e3a02-b18f-4554-8c15-aee7e900f002` |
| 16 | Sale of the finished good first, reversal second | `9a1e3a02-b18f-4554-8c15-aee7e9010002` |
| 17 | Account deletion first, production second | `9a1e3a02-b18f-4554-8c15-aee7e9011002` |
| 18 | Production first, account deletion second | `9a1e3a02-b18f-4554-8c15-aee7e9012002` |
| 19 | Production gives up after 5 seconds | `9a1e3a02-b18f-4554-8c15-aee7e9013002` |

`K07_production_account_deletion` checks only its own test shops, so these 19 do not affect it. It passed after that correction, before the 19 shops existed. It passed again with them present, in both regression runs of migration 017.

## 4. Pre-installation backup

- **Taken:** 22 December 2026, 21:11–21:14 IST, directly before the installation
- **Folder:** `~/retailer-intelligence-backups/ri-stage9-test-pre-stage3c-20261222T154139Z/`
- **File:** `ri-stage9-test-before-016.dump`, 737,965 bytes
- **SHA-256:** `13cfa180a8152b71886911ff5f458d3f494a7492d0a9327872071ae1d3d53e3b`
- **Verified:** the checksum matches, the whole archive can be read, the state and fingerprint were the same before and after the dump, and the archive contains nothing from 016.
- **Private:** it is on one Mac, outside every Git repository, and only the owner's account can open it. FileVault was on when it was taken.
- **Restore testing remains outstanding.** No restore has been attempted, so recovery is unproven.

The file contains login records, including password hashes. Do not copy it into the repository, upload it or share it. It holds the data as it was before 016, so it does not contain the 19 shops above.

## 5. Procedure and tests

- [Installation procedure](stage3c_install_procedure.md), completed. Do not run `install-3c` again.
- Tests: `supabase/tests/stage3c/`. Commands: `supabase/tests/stage3a/README.md`.

## 6. Remaining limitations

1. **Restore untested, and no undo script.** Reversing 016 would mean restoring the backup.
2. **One backup copy**, on one Mac. It leaves out database-wide roles, uploaded Storage files and Supabase project settings.
3. **Test project only.** These results say nothing about the production project.
4. **No app screens yet.** Recipes and production cannot be used from the app until Stage 4.
5. **Logs are in a temporary macOS folder** (`$TMPDIR/ri-stage3a-run-…`) and may be deleted by the system. They have not been copied into the project.
6. **The concurrency runner writes no log file.** Its results are recorded only here.
7. **Older wording in the migration.** The header of `016_stage3c_recipes_production.sql` still says "LOCAL DRAFT. Not installed anywhere". It was left unchanged because the file is protected by its checksum. This document is the current status.
8. **Later update:** Migrations 013 to 018 and their tests were committed locally on 23 December 2026 (`4ae823a`, not pushed).

## 7. Next steps, each needing separate approval

- Preserve the logs and commit the Stage 3 work.
- Test a restore of the backup in a separate project.
- Decide whether and when to start the remaining planned work: migration 019 and the Stage 4 screens. Migrations 018 and 019 have been installed since this record was written: see the [completion record of 019](stage3c_019_completion_2026-12-23.md).
