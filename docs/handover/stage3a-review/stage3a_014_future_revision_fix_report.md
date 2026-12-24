# Migration 014: future-revision history fix

Local only. **No database was contacted and no SQL was run or parsed by PostgreSQL.**
Focused diff: `stage3a_014_future_revision_fix.diff` (this fix only, on top of the
Prompt 2 state). The earlier report describes this problem as open in its section 5;
this report replaces that part.

## The problem

- `update_product_unit_cost` writes its history row first and changes the product
  second, in one transaction. So a row for "current revision + 1" is normal when it is
  inserted, and an insert-time check cannot tell it from a stray row.
- The audit trigger runs only when a cost changes, and looks only at the row for that
  change. No rule compared a history row with the revision its product reached.
- The unique constraint then kept the stray row's revision number occupied.

**Who could commit such a row, according to the migration:** only code running as
postgres (the table owner), or a superuser. 014 revokes everything from `anon`,
`authenticated` and `service_role`, then grants the last two SELECT only. Row-level
security has a read policy only. None of the functions in 014 does it. The real grants
in the database have not been checked.

## The fix

A new check in 014, `product_cost_changes_revision_reached`, runs at COMMIT for every
new history row. If the product has not reached that row's revision, the whole
transaction is refused with error 23514 (check violation) and nothing is saved.

- A plain CHECK constraint cannot do this, because it cannot look at another table.
- A check inside the RPC would not see rows written by other code.
- A session setting cannot switch it off. Asking for the check earlier only makes it stricter.
- Unchanged: RPC signature, trigger trust design, append-only rules, composite foreign
  key, unique revision, idempotency and grants. Nothing deletes or rewrites history.

## Tests (written, not run)

| Case | Expected |
|---|---|
| `authenticated`, `service_role` or `anon` inserts history | 42501, permission denied |
| postgres writes a row for revision 1, 2 or 5 without a cost change, with each source | Refused at the check, nothing kept |
| Future row plus a real cost change | Both undone |
| Later changes to the same revisions: RPC, direct edit, import, trusted function | All succeed, one correct row each |
| Row for a revision that already has one | 23505 at once |
| Check requested early, then the RPC | Refused, nothing kept; the same request works afterwards |

- These are in the new `pinned_tests/C05_future_revision.sql`. The safety checker forbids
  `SET CONSTRAINTS`, so C05 is protected by a checksum, as C02 is.
- C04 no longer records a known gap. Its other mismatch cases are unchanged.
- T00 and `support/state.sql` now also expect the new check.

**Your request was cut off** at section 5, item 1 ("A future-revision history row
attempted by an"). These cases come from your invariant. Please compare them with your
full list.

## Offline results

| Check | Result |
|---|---|
| Unit tests | 1060 of 1060 |
| TypeScript | Pass |
| Lint | 2 existing errors in `AiCopilotPage.tsx`, none new |
| Static SQL safety, Stage 9 / 10 / 3A | 38 / 45 / 14 files accepted (C02 and C05 pinned instead) |
| Self-tests, Stage 3A / Stage 10 (stand-in for psql) | 29 of 29 / 105 of 105 |

## Remaining limits

1. **Time between installing 013 and 014.** Cost changes made in between raise the
   revision but have no history row, because the history table does not exist yet. Code
   running as postgres could later add a wrong row for such a revision. Install both
   together, with no cost changes in between, and check that every `cost_revision` is 0.
2. The rolled-back tests run the check early. They do not prove what happens at a real
   COMMIT. That needs a separately approved test that commits.
3. A superuser who disables triggers can bypass this, as with every trigger.
4. 014 has a new checksum. Any copy pinned or reviewed elsewhere is out of date.

Nothing is staged, committed or pushed. Migration 013, the application and the Stage 9
and Stage 10 files were not touched in this pass.
