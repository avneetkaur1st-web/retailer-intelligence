# 1. Architecture

## Overview

A React single-page app talks directly to Supabase. There is no custom server.

```
Browser: page -> hook -> service -> supabase-js
Supabase: Auth (sign-in) + PostgreSQL (tables, RLS, database functions)
```

- **Reads** are `SELECT`s on tables and views. RLS limits them to the signed-in owner's business.
- **Writes** for sales, stock counts and all staff records go through database functions.
  Stage 10 tables accept no direct writes at all.
- Stack: React 19, TypeScript 6, Vite 8, Tailwind 4, supabase-js 2, React Router 7, Recharts, SheetJS.

## Modules

"Real" means the module uses Supabase. "Demo" means fixed sample data in the code.

| Module | Stage | State |
|---|---|---|
| Sign-up, sign-in, password reset, two roles (retailer, investor) | 0 | Real |
| Business setup (one active business per retailer) | 7B | Real |
| Inventory, Excel/CSV import, stock adjustments, movement history | 7B | Real |
| Reorder queue, receiving stock, inventory insights | 8 | Real |
| POS checkout, receipts, sales history, sales dashboard | 9 | Real |
| Employees, salaries, attendance, payroll, payments, expenses, reports | 10 | Real code, **migrations not installed** |
| AI Co-Pilot | demo | Scripted answers in `src/utils/copilotEngine.ts`, not the shop's data |
| Investor marketplace, approvals, submitted interests | demo | Held in memory; nothing is saved |
| Government schemes | demo | A fixed list in `src/data/schemesData.ts`; check facts before relying on it |

## Stage 10 features

- **Employees:** add, edit, deactivate, anonymize former employees. Salary changes are dated and can be withdrawn.
- **Attendance:** clock in and out, add, correct or remove shifts. Day marks: present, half day, paid leave,
  unpaid absence, weekly off, holiday. A half day is a record only and never changes pay.
- **Payroll:** one draft at a time, months in order, finalized after month end. Pay is by calendar days;
  only unpaid absences reduce it, and only where deductions are turned on for that salary.
  A finalized month is locked; later corrections are separate adjustments.
- **Payments:** full or part salary payments and reversals.
- **Expenses:** business-paid expenses, employee claims (approve, reject, withdraw), refunds, reimbursements, reversals.
- **Reports:** eight reports, whole months (up to 12), with CSV and Excel export. Each report has a
  reference that lets the app rebuild it later and confirm the figures match.

Not included: PF, ESI, TDS, payslips, staff logins, sales returns or refunds, tax and discounts.

### Report formulas

| Figure | Formula |
|---|---|
| Gross profit | sales - cost of goods sold |
| Payroll cost | finalized net pay + adjustments |
| Staff expenses | business-paid - refunds + approved claims |
| Net operating profit | gross profit - payroll cost - staff expenses |

Paying a salary or a claim settles a cost that was already counted, so payments appear in
"Staff cash paid" and "Balances owed", never in profit. Rent, electricity and other costs
are not recorded in the app, so they are not in net operating profit either. Credit sales count as sales when made.

## Routes

| Route | Page (`src/pages/`) | Who |
|---|---|---|
| `/` | `LandingPage` | Everyone |
| `/auth`, `/auth/callback`, `/auth/reset-password` | `AuthPage`, `AuthCallbackPage`, `ResetPasswordPage` | Everyone |
| `/business-setup` | `BusinessSetupPage` | Retailer |
| `/dashboard` | `RetailerDashboardPage` | Retailer with a business |
| `/pos`, `/sales` | `PosCheckoutPage`, `SalesHistoryPage` | same |
| `/inventory` | `InventoryManagementPage` | same |
| `/production` | `ProductionPage` | same; trading shops see a note on enabling manufacturing |
| `/staff` | `StaffPage` | same |
| `/staff/attendance` | `StaffAttendancePage` | same |
| `/staff/payroll` | `StaffPayrollPage` | same |
| `/staff/expenses` | `StaffExpensesPage` | same |
| `/staff/reports` | `StaffReportsPage` | same |
| `/copilot`, `/schemes`, `/approvals` | demo pages | same |
| `/marketplace`, `/marketplace/interests` | demo pages | Investor |

Routes are in `src/App.tsx`, menus in `src/data/navigation.ts`. `ProtectedRoute` checks the role and
`RequireBusinessSetup` checks the business. These are for convenience; the database does the real protection.

## Code layout

| Folder | Holds |
|---|---|
| `src/pages` | One file per screen |
| `src/components` | Screen parts by module; shared ones in `ui` and `shared` |
| `src/hooks` | Loading, forms and page state |
| `src/services` | Every Supabase call, with checks on the rows that come back |
| `src/utils` | Pure logic: money, validation, report formulas, error messages |
| `src/context` | Signed-in user, active business |
| `src/types` | Shared types |
| `tests/unit` | Offline tests |
| `supabase/migrations`, `supabase/tests` | Database scripts and their tests |

### Services

| Service | Does |
|---|---|
| `inventoryService`, `movementService`, `reorderService` | Products, stock history, reorder queue |
| `salesService`, `salesAnalyticsService` | Checkout, sales, dashboard figures |
| `staffService` | Employees and salaries; `callStaffFunction` is the single path for all staff writes |
| `staffAttendanceService`, `staffPayrollService`, `staffExpenseService` | Their pages |
| `staffReportService` | Loads report rows up to a watermark and runs the formulas |
| `staffRows` | Paged reading and strict row checks, shared by the staff services |

Report logic is split in three: formulas in `staffReportCalc.ts`, references in
`reportReference.ts`, files in `staffReportExport.ts` (all in `src/utils`).

### Conventions to keep

- Money is whole paise as `bigint`, never a decimal number. Use `src/utils/money.ts`.
- Dates and months are India time (`Asia/Kolkata`).
- A form keeps one idempotency key for as long as it is open (`useStaffSubmit`).
- Database errors are turned into fixed messages in `staffErrors.ts`. Raw errors are never shown.
- Once reports have really been exported, never edit calculation version 1. Add version 2 beside it.
  Tests fail if version 1's results change.
