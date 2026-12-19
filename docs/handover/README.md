# Retailer Intelligence: handover (Stages 0 to 10)

Written 19 December 2026, at the end of Stage 10 (staff, attendance, payroll, expenses, reports).

**Status:** Stage 10 is finished and ready to hand over. It is **not deployed**: its database
migrations (005 to 012) are not permanently installed anywhere, so the staff pages don't work
against any real database yet.

| Read this | For |
|---|---|
| [1. Architecture](1-architecture.md) | Modules, features, routes, services, what is still demo data |
| [2. Database](2-database.md) | Tables, migration order, every database function, the rules behind them |
| [3. Setup, safety and deployment](3-setup-and-deployment.md) | Running the app, rules for databases, going live |
| [4. Audit and test evidence](4-audit-and-evidence.md) | What was checked, what was **not** tested, known issues |
| [5. Roadmap](5-roadmap.md) | Remaining work for the team, in order |

Also useful: [DESIGN.md](../../DESIGN.md) (look and feel) and the
[Stage 10 database test guide](../../supabase/tests/stage10/README.md).

## Five things to know first

1. **The live database is off limits for testing.** See the [safety rules](3-setup-and-deployment.md#database-safety-rules).
2. **The project can't be rebuilt from this folder alone.** The first script (Stage 0: sign-up
   and `profiles`) is missing. The project owner holds a recovered copy outside the project.
3. **There is no git repository.** Set one up before anyone else edits the code.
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
