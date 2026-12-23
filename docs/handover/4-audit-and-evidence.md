# 4. Audit and test evidence

Final audit on 19 December 2026, offline. No database was contacted.

> **Update, 23 December 2026:** migrations 005 to 019 are now installed in the test project. Items below that changed since are marked. The Stage 10 database tests have not been repeated on the installed database: their runner refuses to start while Stage 10 is installed and must be adapted first. See the [completion record](stage3c_019_completion_2026-12-23.md).

## Verdict

**Stage 10 passes the offline audit. It is ready for handover, but not for production.**
No defect that blocks handover was found. Before real use, the migrations must be installed on the
test project and the items under [Not tested](#not-tested) marked "before launch" must pass.

## What was audited

| Area | Result | How it was checked |
|---|---|---|
| App and database agree | Pass | Parameters of 30 functions matched the migrations (`record_sale` is covered by the Stage 9 tests). Every column the services request exists. Every error code has a message |
| Employee, attendance, payroll, expense workflows | Pass | Existing database tests E, F, G, H, I; unit tests; a browser walkthrough with made-up data in P3-11 |
| Report formulas and exports | Pass | Formulas re-read against the approved rules; K02; fixed expected results for all eight reports |
| Owner isolation | Pass | Each staff function checks the owner before it writes; 14 owner-only read rules; tests B02, E06, F05, G05, H05, I06, J05, K01 |
| Restricted access | Pass | Direct writes refused (B01); internal functions callable by nobody; only `SELECT` granted |
| Repeated requests | Pass, one after another | Same key saves once, different details refused (E05, F06, G02-G04, H and I tests) |
| Reversals and locked records | Pass | Guard triggers (B04, B05); the only deletes are for payroll drafts |
| Anonymization | Pass, with limits | J01-J05; limits are in [document 2](2-database.md#anonymization) |
| Migration order | Pass | Each file is one transaction and needs only earlier files; loaded in order in the K tests |

## Test results

### Offline checks, run on 19 December 2026

| Check | Result |
|---|---|
| Unit tests | 953 of 953 passed |
| TypeScript | Passed |
| Production build | Passed, with a file size warning |
| Lint | 2 errors, both older (issue 8) |
| Stage 10 SQL check | Passed: 45 test files and fixtures, all checksums match |
| Stage 10 runner guards | 105 of 105 passed, plus 13 of 13 redaction tests |
| Stage 10 concurrency models and runner | 212 of 212 passed. These are **simulations**, not a real database |
| Stage 9 SQL check | Passed: 38 test files and fixtures, all checksums match |

### Database tests

These were run earlier on the isolated test project and were not repeated. Every change was rolled back.

| Part | Tests | Result |
|---|---|---|
| Stage 9 sales and checkout | 38 files | 38 of 38 passed (recorded in the project history, not in a file here) |
| Security foundation | T00, B01-B06 | Passed |
| Employees | E01-E09 | Passed |
| Attendance | F01-F06 | Passed |
| Payroll | G01-G05 | Passed |
| Salary payments | H01-H05 | Passed |
| Expenses and claims | I01-I06 | Passed |
| Anonymization and archive | J01-J05 | Passed |
| Reports | K01-K02 | Passed |

Details and dates are in the [Stage 10 test guide](../../supabase/tests/stage10/README.md).

## Not tested

Nothing in this table is known to be broken. It simply has no test evidence.

| # | Scenario | Evidence so far | When |
|---|---|---|---|
| U1 | Migrations 005-012 installed permanently, in order | **Done in the test project** on 23 December 2026, together with 019. Not on the live project | Before launch |
| U2 | Staff pages through the real Supabase API with a real sign-in | Unit tests with a stand-in client | Before launch |
| U3 | Two people or tabs writing at once: payments, reversals, clock-ins, payroll finalizing | Locks present in the code; simulations | Before launch |
| U4 | A report started while a sale or staff change is being saved. It must not wait, and must not miss a change later | Tested on 23 December 2026 for unsaved productions, corrections and reversals (019). For sales and staff changes still reasoning only | Before launch |
| U5 | Lock waits of 5 seconds ending in "Another staff change is being saved" | Simulation | Before launch |
| U6 | Account deletion through Supabase Auth | Tested directly in PostgreSQL (J04) | Before launch |
| U7 | Archiving or deleting an account while another write is running | None | Before launch |
| U8 | Report cutoffs in SQL for later refunds, reimbursements, reversals, rejected or withdrawn claims and attendance corrections | App formulas partly covered by unit tests; not in K02 | Soon after |
| U9 | Rebuilding an old report after an employee is anonymized. Figures should match; the name will read "Former employee" | Code review: names are not part of the match check | Soon after |
| U10 | Real month end and midnight, India time | Fixed dates in tests | First real month |
| U11 | Anonymizing under other transaction isolation levels (it should refuse) | Simulation | Optional |
| U12 | Speed with large data | None | Before a large shop uses it |

### Proposed database tests (need the owner's approval)

Only the installation in step 1 has been done (23 December 2026). The rest has not been run or approved. All are for the **test project** only.

1. **Install and connect (U1, U2, U6).** Install 005 to 012 permanently. With two made-up owners and one investor, go
   through every staff page via the API. Check that each owner sees only their own data and direct writes are refused.
   Delete one owner account through Supabase Auth. *Leaves permanent changes and test users.*
2. **Two connections at once (U3, U4, U5, U7).** After step 1, run pairs of requests: the same payment key twice,
   two payments that together exceed the balance, two clock-ins, finalizing while attendance changes, a report during an
   unsaved sale, and a lock held past 5 seconds. *Leaves permanent test records: most can't be deleted, by design.*
3. **Report cutoffs (U8, U9).** A new rollback-only test, K03: record a watermark, then make each kind of later change, and
   check that the old figures stay the same. *Leaves nothing behind.* This one can run first, before any installation.

## Known issues

None was changed during this audit. **Later changes** are noted in bold.

| # | Issue | Effect | Severity |
|---|---|---|---|
| 1 | **The Stage 0 script is missing from the project** | A new database can't be built from this folder | High |
| 2 | **L2 (Stage 7B):** stock history refuses to clear the reference to a deleted user | An owner with any stock movement can't delete their account. Nothing is half-deleted. **Fixed by migration 013, in the test project only** | High before launch |
| 3 | **L1 (Stage 7B):** stock functions take locks in the opposite order to account deletion | The two could rarely block each other; the database then cancels one. **Fixed by migration 013, in the test project only** | Medium |
| 4 | The inventory page and dashboard load products in one request | Supabase usually returns at most 1,000 rows, so a bigger catalogue would be cut short **without a warning**. **Fixed in the code (commit `bcbd76e`), not released** | Medium |
| 5 | Stock adjustments and imports have no idempotency key | Retrying an adjustment after a lost connection can count it twice. **Migration 014 adds functions with a key, in the test project only** | Medium |
| 6 | The first payroll month can be any past month and can't be changed once finalized | A wrong first month is permanent | Medium |
| 7 | Nine refusals show a general message instead of the exact reason, such as skipped payroll months | Less helpful; nothing wrong is saved | Low |
| 8 | Lint: `src/pages/AiCopilotPage.tsx`, line 85, uses the clock and a random number (2 errors) | None seen. Goes away when the Co-Pilot is replaced | Low |
| 9 | Build warning: one script file of 2.1 MB (603 kB compressed) | Slower first load | Low |
| 10 | `.gitignore` covers `*.local` but not plain `.env` | A secret could be committed by mistake. **Fixed: `.gitignore` now covers `.env`** | Low |
| 11 | Notes inside migrations 006-011 and the Stage 9 test guides say "not yet run" | Out of date. Left alone because those files are frozen or checksummed | Low |
| 12 | The runner self-test leaves a temporary folder behind on macOS | Uses a little disk space | Low |

## Limits by design

- No PF, ESI, TDS, payslips, discounts, tax, sales returns or payment of credit sales.
- Expenses can be dated in past months, which changes those months' profit. Saved report references still rebuild the old figures.
- Reports "as recorded at" a past moment are approximate and say so.
- Anonymization leaves employee codes, designations, dates and free-text notes.
- Deactivation can't be undone: a returning employee needs a new record.
