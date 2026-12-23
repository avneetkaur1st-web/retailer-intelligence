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
| **Inventory 2.0** (Stages 3 and 4) | | The database part (013 to 019) is complete in the test project: raw materials, finished goods, recipes, production, manufacturing cost, wastage, corrections and Profit Report V2. The screens (Stage 4) are not started. Keep `inventory_movements` as the only stock record, and don't change how sales record cost |
| **GHCI demo and presentation** | | Say clearly which modules are demos |
| **Marketplace and approvals** | | Currently nothing is saved. Needs tables, access rules and a privacy review before real use |
| **Government schemes** | | Check the facts and show a "last checked" date |
| **Smaller items** | | Load pages on demand (issue 9), clearer refusal messages (7), a key for stock adjustments (5), a check on the first payroll month (6) |

Stage 11 has not been defined in this project. Agree on its scope before starting.

## How to change the database

1. Write a new numbered migration, starting at 020. Never edit an installed one.
2. Follow the [rules every staff function follows](2-database.md#rules-every-staff-function-follows).
3. Add tests and run the offline checks.
4. Ask for approval, then run rollback-only tests on the test project.
5. Record the result in the test guide. Only then ask about installing it.
