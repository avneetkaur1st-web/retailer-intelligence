# 5. Roadmap

The original developer's work ends with Stage 10. Everything here is for the team. Names are for you to fill in.

## Do first: make it safe to work on

| # | Task | Owner | Done when |
|---|---|---|---|
| 1 | Git repository: exists, and `.gitignore` covers `.env`. Confirm that it is private | | Everyone works from it |
| 2 | Get the Stage 0 script from the project owner, review it and add it to the project | | A new database can be built from the project |
| 3 | Agree who may approve database changes | | One named person |

## Then: launch Stage 10

| # | Task | Owner | Done when |
|---|---|---|---|
| 4 | Run proposed test 3 (K03) | | Passed and recorded |
| 5 | Run the rest of proposed tests 1 and 2 on the test project. 005 to 012 are installed there since 23 December 2026. Adapt the Stage 10 runner first, and repeat the Stage 10 tests | | All "before launch" items in [document 4](4-audit-and-evidence.md#not-tested) pass |
| 6 | L2 and L1: fixed by migration 013, installed in the test project only. Install it on the live project | | An owner with stock history can delete their account |
| 7 | Release the inventory list that loads in pages (issue 4). The code is written | | More than 1,000 products show correctly |
| 8 | Go live with 004 to 012 and the new app | | [Deployment steps](3-setup-and-deployment.md#going-live) complete |

## Separate pieces of work

These don't depend on each other, so different people can take them.

| Work | Owner | Notes |
|---|---|---|
| **AI Co-Pilot with Google Gemini** | | Replace the scripted `src/utils/copilotEngine.ts`. Keep the key on the server, for example in a Supabase Edge Function, never in a `VITE_` value. Check the user's sign-in there, send only that owner's data, and leave out staff names and phones. Handle loading, errors and limits. Also clears issue 8 |
| **Inventory 2.0** (Stages 3 and 4) | | **Built and verified in the test project, not released.** Stage 3 is the database part (013 to 019). Stage 4 is the app screens: see [Stage 4](#stage-4-production-page-and-profit-report-v2). Keep `inventory_movements` as the only stock record, and don't change how sales record cost |
| **GHCI demo and presentation** | | Say clearly which modules are demos |
| **Marketplace and approvals** | | Currently nothing is saved. Needs tables, access rules and a privacy review before real use |
| **Government schemes** | | Check the facts and show a "last checked" date |
| **Smaller items** | | Load pages on demand (issue 9), clearer refusal messages (7), a key for stock adjustments (5), a check on the first payroll month (6) |

## Stage 4: Production page and Profit Report V2

**Implementation and verification completed on 23 December 2026, in the test project only.**

| Part | What it does |
|---|---|
| Production page (`/production`) | Recipes, where each change is saved as a new version. Recording production, with actual material use, wastage with a reason, an extra cost and a note. A history where each production can be opened, its material use corrected, or the whole production reversed. Trading shops see a note on enabling manufacturing |
| Profit Report V2 | "Net operating profit" also shows production materials, wastage, extra cost and total production cost, **for information only**. The profit formula has not changed, so production cost is not deducted twice. The other seven reports and the "Past date" view stay on version 1, and older exports can still be repeated |

**Verification**

- Offline: 1,129 unit tests, the type checks and the build passed. Lint shows 2 older errors in `src/pages/AiCopilotPage.tsx` and none in the new code.
- End to end: passed in the running app on the isolated test project `wpqhaudrhvbulfejmvkk`, in the test shop "delights". Two recipe versions, one production with wastage and extra cost, one correction and one reversal gave the expected stock, costs and report figures at every step. These test records are permanent.
- Checked by unit tests only, not in the running app: exporting and repeating a version 2 report, and refusals such as not enough material.

**This does not mean the app is ready for production.** Migrations 005 to 019 still need to be deployed to the live database and verified there before release. Migration 004 was also not installed there when last recorded, so confirm the live state first: see [going live](3-setup-and-deployment.md#going-live). Without 019 the live "Net operating profit" report shows an error.

**Deferred follow-up issues** (Inventory page; neither blocks Stage 4)

| Issue | Seen |
|---|---|
| Raw materials look like a loss | "Category Valuation & Health" counts their cost with no selling price. ₹800 of flour showed as an unrealized profit of ₹-800. The page's overall figure leaves raw materials out |
| Manufactured products are suggested for reordering | A finished good with no stock got a suggestion to order 60, although the shop makes it itself |

Stage 11 has not been defined in this project. Agree on its scope before starting.

## How to change the database

1. Write a new numbered migration, starting at 020. Never edit an installed one.
2. Follow the [rules every staff function follows](2-database.md#rules-every-staff-function-follows).
3. Add tests and run the offline checks.
4. Ask for approval, then run rollback-only tests on the test project.
5. Record the result in the test guide. Only then ask about installing it.
