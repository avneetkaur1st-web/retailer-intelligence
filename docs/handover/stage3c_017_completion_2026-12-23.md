# Stage 3C — Completion and Handover (migration 017)

**Date:** 22 and 23 December 2026  
**Target:** isolated test project `ri-stage9-test` (`wpqhaudrhvbulfejmvkk`), system identifier `7719508020808222182`  
**Status:** **MIGRATION 017 INSTALLED AND VALIDATED** in the test project  
**Migration state:** `installed017` — 013 to 017 are installed  
**Final definitions fingerprint:** `a148b39e886a3866dd83b0479eafd089`

**Later update:** migration 018 was installed on top of 017 on 23 December 2026. The state and fingerprint above are those after 017. See the [completion record of 018](stage3c_018_completion_2026-12-23.md) for the current ones.

This closes the database work for migration 017 only. It does not authorize migrations 018 or 019 or any production installation. Each needs separate explicit approval.

## 1. What was installed

Migration 017 adds materials wasted during production:

- wastage is recorded together with its production, with a quantity and a reason for each material;
- expected use, actual use and wastage stay three separate quantities;
- the wastage cost is part of the cost of the finished good, counted once;
- a full reversal also returns the wasted materials.

It contains no app screens. **The recipe and production screens remain for Stage 4.**

| Item | Value |
| --- | --- |
| File | `supabase/migrations/017_stage3c_production_wastage.sql` |
| SHA-256 | `5e3360080913d137fe1fca93f458411fca6b50b1d762555b53f372e53213b447` |
| Installed | 22 December 2026, 23:29 IST, in one attempt |

Before the commit, the installed definitions were compared with migrations 013 to 017 and matched (`PASS FILE T04_attestation_017`). A separate read-only session then confirmed the project identity and the state `installed017`.

## 2. Validation results

Logs are in `~/retailer-intelligence-test-logs/`.

| Validation | Result | Log folder |
| --- | --- | --- |
| Before installation: tests of 017, rolled back | 7 of 7 passed | `run-017-20261222-224749` |
| Before installation: regression tests, rolled back | 67 passed, 1 documented skip, of 68 | `regress-017-20261222-225228` |
| Before installation: rehearsal, rolled back | Passed; fingerprint unchanged | `rehearse-017-20261222-232139` |
| Installation | Installed; definitions match 013 to 017 | `install-017-20261222-232733` |
| Status check after installation | Identity confirmed, state `installed017` | `status-017-20261222-232944` |
| Tests of 017 on the installed schema | **7 of 7 passed**, zero residue | `installed-run-017-20261222-233105` |
| Regression tests on the installed schema | **67 passed**, 1 documented skip, of 68, zero residue | `installed-regress-017-20261222-233338` |
| Two-session concurrency | **22 of 22 passed** | `two-session-017-20261223-000135` |

- The skipped test is `M01_movement_backfill`, which needs a database without migration 013.
- The regression tests are 22 from Stages 3A and 3B, 37 from Stage 9 and the 8 of migration 016.
- The fingerprint was `2c14d90a69067b0d0fdfe5ca291dbbec` before the installation. After it, every reading was `a148b39e886a3866dd83b0479eafd089`, including the one after the concurrency run.
- The fingerprint covers the definitions in the schema `public` and the list of schemas. It does not cover other schemas, roles, project settings or table rows.
- A read-only comparison before and after the concurrency run covered 21 tables. Every row outside that run was unchanged. The number of shops went from 147 to 169. No test user and no link between two shops was left. Stock, production runs and wastage costs were as expected in all 22 shops.

## 3. Archived test shops, kept on purpose

The concurrency tests must save their rows, so they cannot be rolled back. Each case leaves one archived shop with its products and history. Its test user is deleted. **These 22 shops are kept intentionally. Do not delete or modify them.** They are in addition to the archived shops of Stages 3A and 3B and the 19 of [migration 016](stage3c_completion_2026-12-22.md#3-archived-test-shops-kept-on-purpose).

| # | Case | Archived shop ID |
| --- | --- | --- |
| 1 | Production with wastage first, second production finds too little | `9a1e3a02-04ea-44bf-8d72-a53fcf001002` |
| 2 | Production first, wastage of the second does not fit | `9a1e3a02-04ea-44bf-8d72-a53fcf002002` |
| 3 | Same finished good twice, wastage in the first, material for both | `9a1e3a02-04ea-44bf-8d72-a53fcf003002` |
| 4 | Two finished goods, wastage listed in opposite order | `9a1e3a02-04ea-44bf-8d72-a53fcf004002` |
| 5 | Reversal and another production with wastage meet | `9a1e3a02-04ea-44bf-8d72-a53fcf005002` |
| 6 | Another production with wastage and a reversal meet | `9a1e3a02-04ea-44bf-8d72-a53fcf006002` |
| 7 | Same request with wastage twice | `9a1e3a02-04ea-44bf-8d72-a53fcf007002` |
| 8 | Same key, other wastage | `9a1e3a02-04ea-44bf-8d72-a53fcf008002` |
| 9 | Same key, second request without the wastage | `9a1e3a02-04ea-44bf-8d72-a53fcf009002` |
| 10 | Same request without wastage through both functions | `9a1e3a02-04ea-44bf-8d72-a53fcf00a002` |
| 11 | Production with wastage first, too much material lost second | `9a1e3a02-04ea-44bf-8d72-a53fcf00b002` |
| 12 | Production with wastage first, material lost second | `9a1e3a02-04ea-44bf-8d72-a53fcf00c002` |
| 13 | Material lost first, production with wastage second | `9a1e3a02-04ea-44bf-8d72-a53fcf00d002` |
| 14 | Material cost edit first, production with wastage second | `9a1e3a02-04ea-44bf-8d72-a53fcf00e002` |
| 15 | Production with wastage first, sale of the finished good second | `9a1e3a02-04ea-44bf-8d72-a53fcf00f002` |
| 16 | Two reversals of one production with wastage | `9a1e3a02-04ea-44bf-8d72-a53fcf010002` |
| 17 | Same reversal request twice | `9a1e3a02-04ea-44bf-8d72-a53fcf011002` |
| 18 | Material lost first, reversal of a production with wastage second | `9a1e3a02-04ea-44bf-8d72-a53fcf012002` |
| 19 | Sale of the finished good first, reversal second | `9a1e3a02-04ea-44bf-8d72-a53fcf013002` |
| 20 | Account deletion first, production with wastage second | `9a1e3a02-04ea-44bf-8d72-a53fcf014002` |
| 21 | Production with wastage first, account deletion second | `9a1e3a02-04ea-44bf-8d72-a53fcf015002` |
| 22 | Production with wastage gives up after 5 seconds | `9a1e3a02-04ea-44bf-8d72-a53fcf016002` |

## 4. Pre-installation backup

- **Started:** 22 December 2026, 23:25 IST (17:55:07 UTC), directly before the installation
- **Folder:** `~/retailer-intelligence-backups/ri-stage9-test-pre-stage017-20261222T175507Z/`
- **File:** `ri-stage9-test-before-017.dump`, 829,287 bytes
- **SHA-256:** `8d16e222abb15ef18ba49081302c7c4af8aecaf144db4aa74a474c7b93d84475`
- **Verified:** the whole archive can be read, the state and fingerprint were the same before and after the dump, and the archive contains the objects of 016 and nothing from 017.
- **Private:** it is on one Mac, outside every Git repository, and only the owner's account can open it.
- **Restore testing remains outstanding.** No restore has been attempted, so recovery is unproven.

The file contains login records, including password hashes. Do not copy it into the repository, upload it or share it. It holds the data as it was before 017, so it does not contain the 22 shops above.

## 5. Procedure and tests

- [Installation procedure](stage3c_017_install_procedure.md), completed. Do not run `install-017` again. Keep `~/retailer-intelligence-backups/attempt-017.txt`: it makes the runner refuse a second installation.
- Tests: `supabase/tests/stage3c/tests_017/`. Commands: `supabase/tests/stage3a/README.md`.

## 6. Remaining limitations

1. **Restore untested, and no undo script.** Reversing 017 would mean restoring the backup.
2. **One backup copy**, on one Mac. It leaves out database-wide roles, uploaded Storage files and Supabase project settings.
3. **Test project only.** These results say nothing about the production project.
4. **App labels must be released first.** The labels for "Wasted in Production" are only in the uncommitted app code. They must be live before anyone records wastage.
5. **No app screens yet.** Production and wastage cannot be recorded from the app until Stage 4.
6. **Later update:** Migrations 013 to 018 and their tests were committed locally on 23 December 2026 (`4ae823a`, not pushed).

## 7. Next steps, each needing separate approval

- Commit the Stage 3 work.
- Test a restore of a backup in a separate project.
- Review migration 018 (production corrections), which was prepared offline only when this record was written. It has been installed since: see the later update above.
- The Stage 4 screens have not been started. Migration 019 has been installed since: see the [completion record of 019](stage3c_019_completion_2026-12-23.md).
