# Retailer Intelligence: handover (Stages 0 to 10)

Written 19 December 2026, at the end of Stage 10 (staff, attendance, payroll, expenses, reports).

**Status:** Stage 10 is finished and ready to hand over. It is **not deployed**: its database
migrations (005 to 012) are not on the live database. Since 23 December 2026 they are installed in the
test project, but the staff pages have not been tried against it yet.

| Read this | For |
|---|---|
| [1. Architecture](1-architecture.md) | Modules, features, routes, services, what is still demo data |
| [2. Database](2-database.md) | Tables, migration order, every database function, the rules behind them |
| [3. Setup, safety and deployment](3-setup-and-deployment.md) | Running the app, rules for databases, going live |
| [4. Audit and test evidence](4-audit-and-evidence.md) | What was checked, what was **not** tested, known issues |
| [5. Roadmap](5-roadmap.md) | Remaining work for the team, in order |

## Update, 23 December 2026: Stage 3 (inventory manufacturing)

The Stage 3 database work is complete in the isolated **test project only**. Migrations 005 to 019 are installed there, and none of them is on the live database. The app screens for recipes, production, wastage, corrections and Profit Report V2 (Stage 4) are complete and were verified end to end against the test project on 23 December 2026: see the [roadmap](5-roadmap.md#stage-4-production-page-and-profit-report-v2). They are not released. The Stage 10 tests have not been run since 005 to 012 were installed.

| Record | Migrations |
|---|---|
| [Stage 3A](stage3a-review/stage3a_rollback_validation_2026-12-22.md) | 013, 014 |
| [Stage 3B](stage3b_completion_2026-12-22.md) | 015 |
| [Stage 3C, recipes and production](stage3c_completion_2026-12-22.md) | 016 |
| [Stage 3C, production wastage](stage3c_017_completion_2026-12-23.md) | 017 |
| [Stage 3C, production corrections](stage3c_018_completion_2026-12-23.md) | 018 |
| [Stage 3C, Profit Report V2, with Stage 10](stage3c_019_completion_2026-12-23.md) | 005 to 012, 019 |

Current definitions fingerprint of the test project: `9d7b37d30994f4958168dc5f0f78e758`.

The numbered documents above describe Stages 0 to 10. For Stage 3, only document 2 was extended, and outdated statements in documents 4 and 5 were corrected.

Also useful: [DESIGN.md](../../DESIGN.md) (look and feel) and the
[Stage 10 database test guide](../../supabase/tests/stage10/README.md).

## Five things to know first

1. **The live database is off limits for testing.** See the [safety rules](3-setup-and-deployment.md#database-safety-rules).
2. **The project can't be rebuilt from this folder alone.** The first script (Stage 0: sign-up
   and `profiles`) is missing. The project owner holds a recovered copy outside the project.
3. **The project is in a git repository.** The Stage 3 work is on the branch `feature/stage-3a-hardening`, which has not been pushed.
4. **Migrations must be installed in order, before the new app version is released.**
5. **The AI Co-Pilot, marketplace and government schemes are demos.** They don't use real data.

## Words used here

| Word | Meaning |
|---|---|
| Migration | A numbered SQL file that changes the database. Each runs once, in order. |
| RPC / database function | The only way the app writes staff, sales and stock records. It checks everything first. |
| RLS (row-level security) | Database rules that show each owner only their own rows. |
| Idempotency key | A unique code per form. Sending the same form twice saves it once. |
| Watermark | The last sale and staff-change numbers included in a report. |
| Rollback-only test | A database test whose changes are always undone. |
