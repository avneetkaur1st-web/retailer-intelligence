# 2. Database

PostgreSQL on Supabase. The owner of a business is the only person who can read or change its records.

## Migration order

| File | Adds | Needs | Permanently installed |
|---|---|---|---|
| Stage 0 (**not in this project**) | `profiles`, 4 functions, sign-up triggers on `auth.users` | Supabase Auth | Live, test |
| `002_stage7b_business_inventory.sql` | Businesses, products, stock movements, reorder queue | Stage 0 | Live (last recorded), test |
| `003_stage8b_receive_reorder_rpc.sql` | Receive a reorder | 002 | Live (last recorded), test |
| `004_stage9_sales_pos.sql` | Sales, sale lines, checkout | 002, 003 | Test only (last recorded) |
| `005_stage10_employees_payroll.sql` | 15 staff tables, 4 views, read rules, guard triggers, `btree_gist` | 002, 003, 004 | Nowhere |
| `006_stage10_employee_functions.sql` | Employee and salary functions | 005 | Nowhere |
| `007_stage10_attendance_functions.sql` | Attendance functions, `half_day` mark, shift label | 005, 006 | Nowhere |
| `008_stage10_payroll_functions.sql` | Payroll functions | 005, 006, 007 | Nowhere |
| `009_stage10_salary_payments.sql` | Salary payments | 005, 007, 008 | Nowhere |
| `010_stage10_staff_expenses.sql` | Expenses and claims, receipt number | 005, 007 | Nowhere |
| `011_stage10_anonymization.sql` | Anonymization | 002, 005, 006 | Nowhere |
| `012_stage10_report_watermark.sql` | Report watermark | 002, 004, 005 | Nowhere |

The "Needs" column lists what each file uses. Always install all of them in number order.
There is no file numbered 001. The notes at the top of 006 to 011 still say "not yet run against PostgreSQL".
That is out of date (see [test results](4-audit-and-evidence.md#database-tests)), but the files are checksummed, so they were left alone.

<details><summary>SHA-256 checksums</summary>

| File | SHA-256 |
|---|---|
| `002_stage7b_business_inventory.sql` | `eb62f163f57c2115d4a5d0714e61373d69398735d60b28ba72b909543be2620b` |
| `003_stage8b_receive_reorder_rpc.sql` | `d639c3e9ee37f1db3c47a6b40662c76524c6f8ab4238b422eb390a5aac5b0efb` |
| `004_stage9_sales_pos.sql` | `d7f0af09b6e27a1bead018959ae79021719e2835bc1f72f4d40bb1dfa67b00ea` |
| `005_stage10_employees_payroll.sql` | `f5153eb9d421ef66bae4f3f6b4eaddcec755bd18b2c2d3abadb46b797796a53e` |
| `006_stage10_employee_functions.sql` | `9c6bfa7913f98561e3357ec37904d087ff23497ced5b0e85394ce4791a273254` |
| `007_stage10_attendance_functions.sql` | `c715225a7ce238a7cb1aea3a98e6458c289cc9a3b2eac3dbb9419ec196a1d290` |
| `008_stage10_payroll_functions.sql` | `bd3336c8be0673d20c3a8727bdd15b9af5c3ab9e7a17c8ba14ea6f32aae3303c` |
| `009_stage10_salary_payments.sql` | `7f675d2f5c2da8fabc3d5197f19de846be6948fdf3ae75ca3a7d05e64af972a5` |
| `010_stage10_staff_expenses.sql` | `f3ac28c7ab056e92cec7cb8d34931dea1403e249bec0fb50ff5308f718770667` |
| `011_stage10_anonymization.sql` | `40b2a99559fbae7910c6f8536c1dcf0258716f3b03fa766d4a977573aa5e203c` |
| `012_stage10_report_watermark.sql` | `b1d737e3c304c69fc1d422cf74d92df656dc6855cf71e84e955852e192b132a3` |

</details>

## Tables

Every table except `profiles` has a `business_id` (or is the business itself).

| Table | Holds | Can rows change? |
|---|---|---|
| `profiles` | User role, name, contact | Role never |
| `businesses` | Shop details and settings | Yes; archived, not deleted |
| `products` | Catalogue, price, cost, stock | Yes; stock only through functions |
| `inventory_movements` | Every stock change | Never |
| `reorder_queue_items` | Reorder list | Status steps only |
| `business_invoice_counters` | Last invoice number | Hidden from the app |
| `sales`, `sale_items` | Invoices and lines, with price and cost at the time | Never |
| `business_staff_counters` | Last staff numbers; also the lock that makes staff changes take turns | Hidden; only goes up |
| `employees` | Staff (`EMP-`) | Details; deactivated once; anonymized once |
| `employee_compensation` | Dated salary records | Never; a new revision replaces an old one |
| `attendance_entries` | Shifts | Closed once, voided once |
| `attendance_day_marks` | Day marks | Never; a new revision replaces an old one |
| `payroll_runs`, `payroll_lines`, `payroll_line_segments` | Payroll per month, employee and salary period | Drafts only; finalized is locked |
| `payroll_adjustments` | Corrections to a finalized month | Never |
| `salary_payments` (`PAY-`), `salary_payment_reversals` (`REV-`) | Salary paid and taken back | Never |
| `staff_expenses` (`EXP-`) | Business expenses and employee claims | Decided once, voided once |
| `business_expense_refunds` (`ERF-`) | Money returned | Voided once |
| `reimbursement_payments` (`RMB-`), `reimbursement_payment_reversals` (`RRV-`) | Claims paid and taken back | Never |

"Never" has two exceptions: clearing the reference to a deleted user (not on `inventory_movements`, see issue L2),
and replacing an anonymized employee's name on payroll lines.

| View | Shows |
|---|---|
| `v_products_with_aging` | Products with days unsold |
| `v_employee_compensation_effective` | Which salary applies from when |
| `v_payroll_employee_balances` | Salary owed, paid and outstanding per month |
| `v_staff_expense_balances` | Refunded, reimbursed and outstanding per expense |
| `v_attendance_day_conflicts` | Worked time on an unpaid-absence day |

Balances are always calculated, never stored.

## Functions the app calls

Only signed-in users can run these, and each checks that the caller owns the business.
Parameters in *italics* are optional. **Key** means the function takes an idempotency key: repeating the same
request returns the first result. **State** means repeating it is recognized from the record itself.

| Function | Purpose | Parameters (without `p_`) | Repeat |
|---|---|---|---|
| `import_inventory_batch` | Import products | business_id, items, *existing_policy*, *is_sample_data* | None |
| `adjust_inventory_stock` | Change stock | product_id, quantity_delta, movement_type, *note* | None |
| `receive_reorder_item` | Receive ordered stock | reorder_id, received_quantity, *note* | Refused |
| `record_sale` | Checkout | business_id, key, payment_method, items, *customer_name*, *customer_phone*, *note* | Key |
| `create_employee` | Add an employee and first salary | business_id, key, full_name, phone, designation, joined_on, monthly_salary, *attendance_deductions_enabled* | Key |
| `update_employee_details` | Edit name, phone, designation; refuses stale edits | employee_id, full_name, phone, designation, expected_updated_at | State |
| `deactivate_employee` | Record the last working day | employee_id, deactivated_on, *reason* | State |
| `set_employee_compensation` | Set a salary from a date | employee_id, key, effective_from, monthly_salary, *attendance_deductions_enabled*, *reason* | Key |
| `withdraw_employee_compensation` | Cancel a salary change | employee_id, key, effective_from, *reason* | Key |
| `clock_in` | Start a shift | employee_id, key, *started_at*, *shift_label* | Key |
| `clock_out` | End a shift | entry_id, *ended_at* | State |
| `record_attendance_interval` | Add a finished shift | employee_id, key, started_at, ended_at, *note*, *shift_label* | Key |
| `correct_attendance_entry` | Void a shift and add its replacement | entry_id, key, started_at, ended_at, reason, *note*, *shift_label* | Key |
| `void_attendance_entry` | Remove a shift | entry_id, reason | State |
| `set_attendance_day_mark` | Mark a day, or clear the mark | employee_id, key, work_date, mark, *reason* | Key |
| `compute_payroll_draft` | Create or recalculate the draft | business_id, period_month | Recalculates |
| `discard_payroll_draft` | Delete the draft | run_id | Refused |
| `finalize_payroll_run` | Lock the month, if nothing changed since review | run_id, expected_fingerprint | State |
| `add_payroll_adjustment` | Correct a finalized month | run_id, employee_id, key, amount, reason | Key |
| `record_salary_payment` | Pay salary, up to what is owed | run_id, employee_id, key, amount, paid_at, method, *transaction_ref* | Key |
| `reverse_salary_payment` | Take back all or part of a payment | payment_id, key, amount, reason, *reversed_at* | Key |
| `record_staff_expense` | Record an expense or claim | business_id, key, employee_id, category, description, amount, recognition_date, funding, *business_paid_at*, *business_payment_method*, *receipt_ref* | Key |
| `decide_reimbursement_claim` | Approve or reject, once | expense_id, decision, *approved_amount*, *note* | State |
| `withdraw_reimbursement_claim` | Withdraw a pending claim | expense_id, reason | State |
| `void_staff_expense` | Cancel a mistaken entry | expense_id, reason | State |
| `record_business_expense_refund` | Record money returned | expense_id, key, amount, refunded_at, method, reason, *transaction_ref* | Key |
| `void_business_expense_refund` | Cancel a mistaken refund | refund_id, reason | State |
| `record_reimbursement_payment` | Pay a claim, up to what is owed | expense_id, key, amount, paid_at, method, *transaction_ref* | Key |
| `reverse_reimbursement_payment` | Take back all or part | payment_id, key, amount, reason, *reversed_at* | Key |
| `anonymize_former_employee` | Remove name and phone | employee_id | State |
| `get_report_watermark` | Numbers a report is based on (read only) | business_id | Read only |

Functions starting with `_stage10_` are internal. Nobody can call them from outside.

**Automatic:** archiving a business anonymizes all its staff (trigger from 011). Deleting a user account archives the business.

## Rules every staff function follows

1. Lock the caller's profile, then the business, then the business's counter row (waiting at most 5 seconds).
   Staff changes in one business therefore run one after another.
2. Check the caller is the retailer who owns an active business. Another owner's record and a missing record give the same error.
3. Read balances only after the lock is held.
4. Write, and take the next staff-change number in the same transaction. `anonymize_former_employee` is the exception:
   it changes no figure and takes no number.

New staff functions must do the same. The full locking contract is in the
[Stage 10 test guide](../../supabase/tests/stage10/README.md).

**Access:** owners can only read Stage 10 tables. RLS is on for all 22 tables in migrations 002 to 005, and views respect it.
`service_role` can read 14 of the 15 Stage 10 tables but has no write permission on them.

**Finalized months:** attendance, salary dates and joining dates on or before the last finalized day are refused.
Expenses are **not** locked by payroll month: a late expense can change a past month's profit, as intended.

**Errors:** a refusal carries a short code in `HINT`, such as `access_denied`, `state_conflict`, `period_finalized`,
`exceeds_outstanding`, `stale_draft`, `overlap`, `pending_claims` or `idempotency_key_conflict`.
`src/utils/staffErrors.ts` turns these into messages.

## Anonymization

Replaces the name with "Former employee" on the employee and all payroll lines, and clears the phone number and leaving reason.
It can't be undone. It is refused until the employee has left, payroll is finalized through their last day, claims are decided and
everything owed is settled. Archiving a business skips those conditions.

It does **not** remove the employee code, designation, dates, amounts or names typed into notes and reasons,
and it can't change files that were already exported.
