# QA fix report: audit of 27 December 2026

## Final QA and release readiness, 27 December 2026

**Of the 26 audit bugs, 22 pass, 4 are partial and 0 fail. Not ready to call released:** business isolation and a completed sale are unverified (both BLOCKED), and migration 024 has never been run.

This section supersedes the sections below, which are kept as a record.

### The five partial issues

| Issue | Status |
|---|---|
| RI-007 Quantity validation | **PARTIAL** (no weighed or dozen product in the demo) |
| RI-009 Weekly history | **PARTIAL** (SQL not run; the 404 remains) |
| RI-017 Expense period | **PARTIAL** (demo data cannot show it in the browser) |
| RI-020 Profile validation | **PASS** |
| RI-025 India time | **PARTIAL** (no non-India browser was available) |

#### RI-007
- **Root cause:** only an exact unit word counted as a count unit, so "500 g pack" or "box of 12" accepted 1.5. Separately, 0, -2 or blank left Complete Sale enabled (N4).
- **Fix:** the first or last word decides (`src/utils/posCart.ts`). Dozens accept whole, half and quarter only; this is a judgement call, so change it if you sell dozens differently. Complete Sale is off for an unreadable quantity (`PosCartPanel.tsx`).
- **Tests:** units, dozen, 500 g packs, kg, litre and others; the button rule.
- **Browser:** "units" refused 1.5; 0 and "abc" turn the button off; 1 turns it on.
- **Limits:** a bare "500 g" label still accepts decimals, as it could mean a price per 500 g. The rule is in the POS screen only; the database accepts fractions.

#### RI-009
- **Root causes, from reading the draft of 024:** it returned one row per product per week, which the API cuts at 1,000 rows; returns were ignored; a week with no movement was never marked out of stock; and `ORDER BY ... week_offset` clashes with an output column of the same name, which PostgreSQL normally rejects as ambiguous.
- **Fix:** `024_ml_weekly_sales_history_rpc.sql` now returns one jsonb array, subtracts customer returns from that week (never below zero), marks weeks that began with no stock, and drops an older version first. It still checks the signed-in owner and filters every read by business. The caller needed no change. The fallback calculation in `src/ml/mlInference.ts` now subtracts returns too.
- **Tests:** returns in the fallback, 1,500 rows through the caller, and checks on the SQL text. **The SQL itself is untested.**
- **Limits:** weeks are rolling 7-day periods, not calendar weeks. A return is netted in the week it is recorded, not the week of the original sale.

#### RI-017
- **Root cause:** a month's total included bills voided in it, but the list showed only bills dated in it. A month holding only a void showed a total and an empty list.
- **Fix:** the list now includes bills voided in the month, and the card says so (`operatingExpenses.ts`, `OperatingExpensesPage.tsx`).
- **Tests:** other months excluded, a void-only month, and equal totals from the list and from all entries.
- **Browser:** the page loads and totals are unchanged. All demo bills are December and none is voided.

#### RI-020
- **Root cause:** phone and coordinates had no inline check, and Save stayed enabled.
- **Fix:** field messages and a disabled Save button (`profileValidation.ts`, `ProfileSettingsPage.tsx`, `ShopLocationCard.tsx`). A phone needs 6 to 15 digits. An existing number outside this rule must be corrected before personal details can be saved.
- **Tests:** empty, valid and malformed phones and coordinates; one existing source check updated.
- **Browser:** "12abc", "------", latitude 99, a missing longitude and "abc" all show a message and block Save. Valid values do not. Nothing was saved.

#### RI-025
- **Finding:** no formatting defect found; date formatting already names Asia/Kolkata (or UTC for plain calendar dates). No app code changed.
- **Tests:** the midnight boundary (18:30 UTC), Sales search day limits, and a check that date formatters name a zone. The whole suite passes under Asia/Kolkata, UTC, America/Los_Angeles and Pacific/Kiritimati.
- **Browser:** only on India time.

### Two-business isolation: BLOCKED

Only one authorised account was available, and none was created. **Isolation is not verified** for sales, inventory, customers, expenses, profile, Co-Pilot, switching businesses, investor approvals, schemes or Market Intelligence.

What reading the code shows, which is not a verification: all 45 tables created by the migrations enable row-level security; the POS cart and Co-Pilot chat are tagged with their owner and cleared on sign-out; the Overpass request carries location and category filters, not business records.

To close this: sign in as a second test business and compare each screen, and try the first business's record addresses.

### POS and exports: PARTIAL

| Check | Result |
|---|---|
| Checkout field validation | PASS for quantities (above); submitting was not tried |
| Stock warning | PASS: 7 of 6 shows "Only 6 units in stock" and blocks |
| Cart after reload, and Clear | PASS: quantity kept after reload; Clear empties it and it stays empty |
| Completed sale updating screens, receipt | **BLOCKED**: it writes to the database, which this run did not allow |
| Inventory CSV | PASS: 8 products match the screen; values add to ₹34,382 |
| Net operating profit CSV | PASS: -₹20,338, expenses ₹21,450, capital ₹32,000 match the screens |
| Excel export, the other 7 staff reports | Not checked |
| Sales export, operating expense export | The app has none |

Export contents were read in the page; no file was saved to this computer.

### Dashboard forecast download

The models stay a separate file (856 kB, 192 kB gzip) loaded on demand, so quantities match Inventory. A "Working out reorder quantities…" line now shows while the stock section waits. It was too quick to see in the browser.

### Final checks

| Check | Result |
|---|---|
| Focused: the two release test files | 30 pass, 0 fail |
| Full: `node --test tests/unit/*.test.ts` | 1,292 pass, 0 fail, 0 skipped |
| `tsc -b` | clean |
| `eslint .` | clean |
| `npm run build` | succeeds, with the over-500 kB chunk warning; index 556 kB |

### Migration 024: not applied, never run

The app works without it. The hackathon project answered 404 for the function when last checked; the live project is recorded as having no migrations from 004 on.

To apply it, only if you want full 26-week history:
1. Test the file on a disposable database first.
2. In the hackathon project's SQL editor, run `supabase/migrations/024_ml_weekly_sales_history_rpc.sql` (needs migration 013, installed there).
3. Reload Inventory: the 404 should be gone. Call the function with another account's business id: it should be refused.

Do not run it on the live project before the live migration plan reaches 013.

### Remaining release risks

- Isolation between businesses is unverified.
- No sale has been completed since these changes; no Vercel preview has been checked.
- Migration 024 is untested SQL.
- All work is uncommitted in one worktree (95 entries), so it has no history to recover from.
- N5 to N7 are open. N4 is fixed.

Nothing was committed, pushed, merged, deployed or migrated, and no record was saved. The original and QA worktrees are unchanged.

---

## Update: release-blocker fixes, 27 December 2026

This section supersedes the results below for RI-019, RI-026, RI-010 and the location wording.

### Root causes and fixes

**RI-019.** The query asked for bills with no customer name, then `matchesFilters` rejected every such row, so the page failed. Walk-in searches now accept them, the query also matches an empty name, and a blank name is read as no name. Named-customer search and the business filter are unchanged. A credit sale whose name is only spaces is now reported as malformed, like one with no name.

**RI-026.** Labels printed the stored unit beside the number. They now use `unitFor`, which treats 1 and -1 as singular. kg, g, litre and other measures are left as typed. The same fix covers the stock warning, POS picker, stock suggestions, rule insights and the Co-Pilot product lists.

**Location wording.** The text said the location was not sent anywhere, but it is sent through `/api/overpass` to public OpenStreetMap (Overpass) servers. The three texts now say so. Google is not mentioned.

**RI-010 (Dashboard 10, Inventory 13).** Inventory added a sales forecast (top-up 10 plus 3 forecast units); the Dashboard did not. Product details had a third formula. Both pages now read one forecast from `useReorderForecasts`, and insights and product details use the same quantity. The top-up that clears the reorder level is still the minimum.

### Files changed

| Issue | Source files |
|---|---|
| RI-019 | `src/hooks/useSalesHistory.ts`, `src/services/salesService.ts` |
| RI-026 | `src/utils/plural.ts`, `posCart.ts`, `copilotEngine.ts`, `inventoryAnalytics.ts`; `SaleBill.tsx`, `PosReceiptCard.tsx`, `PosProductPicker.tsx`, `DashboardLiveInventorySection.tsx`, `InventoryIntelligenceSection.tsx`, `StockMovementsPanel.tsx`, `StockSuggestions.tsx` |
| Location wording | `BuyersView.tsx`, `CompetitorsView.tsx`, `ShopLocationForm.tsx` |
| RI-010 | new `src/hooks/useReorderForecasts.ts`; `RetailerDashboardPage.tsx`, `InventoryManagementPage.tsx`, `ProductDetails.tsx`, `inventoryAnalytics.ts`, `DashboardLiveInventorySection.tsx` |

### Tests

- New: `tests/unit/releaseBlockers.test.ts`, 14 tests. The walk-in tests run the real filtering on null, empty, named and other-business rows.
- Updated: `competitors.test.ts` (new wording) and `phase3Regressions.test.ts` (stale-response guard now lives in the hook).

| Check | Result |
|---|---|
| Focused: `node --test tests/unit/releaseBlockers.test.ts` | 14 pass, 0 fail |
| Full: `node --test tests/unit/*.test.ts` (there is no `npm test` script) | 1,276 pass, 0 fail, 0 skipped |
| `tsc -b` | clean |
| `eslint .` | clean |
| `npm run build` | succeeds, with the over-500 kB chunk warning. index 556 kB; Inventory 107 kB (was 973 kB); forecast models now a separate 856 kB (192 kB gzip) file |

### Browser verification

Local production build of this worktree with the `vercel.json` headers and `api/overpass.js`, hackathon Supabase project, demo account. No sale, reorder or save button was pressed. Entering public Jaipur city-centre coordinates ran a normal Overpass search.

| Issue | Status | Seen in the browser | Not seen in the browser |
|---|---|---|---|
| RI-019 | **PASS** | "Walk-in", "Walk-in customer" and "walk" each list all 6 bills; "Ramesh" lists none | A matching named customer and an empty-string name (unit tests only) |
| RI-026 | **PASS** | Bill shows "2 units" and "1 unit"; Dashboard movements show "-1 unit" | Inventory movement panel, receipt, stock warning, weighed units (tests only) |
| Location wording | **PASS** | Location form on Buyers and Competitors; the line shown after entering a location on Competitors | The same line on Buyers after entering a location |
| RI-010 | **PASS** | Groundnut Oil is 13 on the Dashboard, in the suggestion list and in product details; both pages total ₹3,495 | A slow or failed forecast download |

### Remaining known issues

- The Dashboard now downloads the forecast models and requests weekly history. Its stock section and Inventory's "What to do" wait for them.
- Weekly history still returns 404 until migration 024 is applied (not applied). The console showed 404 errors in this run; their addresses were not re-checked.
- Toor Dal can still show a reorder beside a high dead-stock caution. This is kept to prevent stockouts.
- RI-007, RI-009, RI-017, RI-020 and RI-025 remain PARTIAL, and N4 to N7 are untouched.
- Separation between businesses, a completed sale and a real Vercel deployment are still unverified.
- Nothing was committed, pushed, merged, deployed or migrated. The original and QA worktrees are unchanged.

---

# Earlier report

**Summary:** all 26 bugs have a source-code change, now integrated as **79 files** (13 new, 66 modified) in `integration/qa-fixes-2026-12-27`, uncommitted. Automated checks pass. A signed-in browser test found **18 pass, 6 partial, 2 fail** (RI-019 and RI-026). Nothing is committed, deployed or applied to a database, so **the hosted app is unchanged by this work**.

Two separate kinds of evidence are kept apart below. Details of the browser test are in `QA_BROWSER_REPORT.md`.

**Automated tests** (how far a test proves each fix):

| Level | Meaning | Count | Bugs (RI-) |
|---|---|---|---|
| Logic tested | A test runs the code and checks the result | 10 | 001–005, 010, 016, 018, 019, 022 |
| Partly tested | A test covers only part of the fix | 11 | 006–009, 011, 012, 017, 020, 021, 025, 026 |
| Source check only | A test reads the source text; behaviour is unproven by tests | 5 | 013, 014, 015, 023, 024 |

**Browser** (local production build, signed in, one demo account):

| Result | Count | Bugs (RI-) |
|---|---|---|
| Pass | 18 | 001–006, 008, 011–016, 018, 021–024 |
| Partial | 6 | 007, 009, 010, 017, 020, 025 |
| Fail | 2 | 019, 026 |

**A passing test did not mean a working fix:** RI-019 passes its unit test and fails in the browser.

## A. Git state

| Where | Branch and commit | State |
|---|---|---|
| Main checkout | `feature/stage-3a-hardening` at `a2ed37d` | Its own uncommitted market-page work. Not touched. |
| `retailer-intelligence-deploy` | `integration/qa-fixes-2026-12-27` at `31db8c4` | **79 integrated files, uncommitted**, plus the two reports |
| `.claude/worktrees/qa-fixes` (detached) | `31db8c4` | The original QA work, uncommitted. Not touched. |
| `deploy/hackathon-demo` (local) | `67aa20a` (stale) | Not touched |

- The integration is based on the deployed branch, not the development branch. The two differ.
- It includes the Market Intelligence styling from the development checkout. `src/main.tsx` and `InsightsView.tsx` contain both sets of changes.
- 77 other files were byte-identical to their sources; no file was deleted; `supabase/` is unchanged (no migration 026).

## B. Regressions found by the audit, now corrected

| Question or item | Before the correction | Now |
|---|---|---|
| "Sales from 1 to 15 December", "1-15 December", "December 1 to 15" | One day only | 1–15 December |
| "Sales today and yesterday" | Yesterday only | Both days, the total and the difference |
| "Compare this month with last month" | Previous month only | Both, with a note that the lengths differ |
| "First week of December" | 1–27 December | 1–7 December |
| "Which products have low margin?" (caused by the RI-002 change) | Reorder list | Lowest-margin products |
| "How many Maggi did I sell yesterday?" | Whole-shop total | That product only |
| "What is the margin on Basmati Rice?" | Whole-shop profit | That product's margin |
| "How can I increase sales?" | Sales figures | Says it cannot answer |
| Microphone (caused by the S-1 headers) | Blocked for the site itself | Allowed for this site only |
| RI-022 test | Passed while matching no query at all | Fails with a duplicate query and with none | Pass |

## C. Bug by bug

Test names start with the bug number, in `tests/unit/qaAudit2026.test.ts` unless another file is named.

| ID and issue | Fix | Automated | Not covered by tests | Browser |
|---|---|---|---|---|
| RI-001 Past dates answered wrongly | Reads dates and ranges, refuses what it cannot read | Logic (also `copilotFollowUp`) | Page wiring; phrasings outside the rules | Pass |
| RI-002 Low-stock questions refused | Wider matching | Logic | | Pass |
| RI-003 Yesterday and history refused | Period answers, two-period comparisons, history link | Logic | Comparisons on screen | Pass |
| RI-004 Profit question gave advice | Gross profit, revenue and margin; product-only answers | Logic | | Pass |
| RI-005 Best sellers unsupported | Ranks units from sale lines | Logic | | Pass |
| RI-006 Quantity above stock | Warning, submit blocked | Partly | Submit blocking; stock is as last loaded | Pass |
| RI-007 Fractions of counted items | Whole numbers for counted units | Partly | "dozen", "plate", "500 g pack" still accept fractions | Partial: no weighed product |
| RI-008 Cart lost on refresh | Saved for the tab | Partly | Clearing after a sale | Pass |
| RI-009 Weekly history 404 | Treated as unsupported | Partly | **Half fixed:** one 404 per page load until migration 024 is applied | Partial: 404 remains |
| RI-010 Reorder contradicts dead-stock risk | Larger orders only with verified sales | Logic | Dashboard has no forecast and can differ | Partial: advice disagrees |
| RI-011 Capped count shown as total | "At least N" | Partly | Screen | Pass |
| RI-012 Wrong source label | Follows the source used | Partly | Screen | Pass |
| RI-013 Sample products excluded | Included, with a notice | Source only | Insights calls them "verified" though samples are included | Pass |
| RI-014 Every buyer "Good match" | Shown only when the category fits | Source only | Screen | Pass |
| RI-015 Panel ignored the period | Follows the period | Source only | The panel's rendered bars | Pass |
| RI-016 Udyam schemes shown as matches | "Needs Udyam registration" | Logic | Scheme IDs are hard-coded; Profile form | Pass |
| RI-017 No expense period filter | Month filter | Partly | A month with only voided entries can be chosen and lists nothing | Partial: one month of data |
| RI-018 Wrong state or category schemes | Hidden behind a toggle | Logic | Screen | Pass |
| RI-019 Walk-in bills not found | Label search works | Logic, fake database | Never run against Supabase | **Fail: search errors** |
| RI-020 No inline validation | Field messages, disabled submit | Partly | The four forms are not rendered | Partial: Profile phone, coordinates |
| RI-021 Chat lost on reload | Saved for the tab | Partly | Reload in a browser; sign-out | Pass |
| RI-022 Duplicate query, extra data | One read, no customer details | Logic (`dashboardSalesQueries`) | A real network trace | Pass |
| RI-023 One 2.77 MB file | Lazy loading; main file 556 KB (162 KB compressed) | Source only | Load behaviour; there is no error boundary for a failed load | Pass |
| RI-024 Labels cut off on phones | Visible text | Source only | Payroll and POS never seen on a phone | Pass |
| RI-025 Times disagree | India time | Partly | The scan covers inline formatter options | Partial: India time only |
| RI-026 "1 products" | Plural helper | Partly | Screens | **Fail: "1 units"** |

Only Maharashtra state schemes are in the data, so shops elsewhere see central schemes only.

## D. Security and other risks

- **S-1 Headers:** tried on a local server with the hackathon Supabase project: nothing was blocked. Not tried on Vercel. The CSP would block a custom Supabase domain and the Vercel preview toolbar. Speech capture was not tested: the browser used blocks the microphone.
- **S-2 Customer data:** totals no longer fetch it. Bill lists still do, because they show it. Totals also no longer check for a credit sale with no customer name.
- **S-3 Overpass proxy:** the limit is per server instance and shared per IP address, and a refused call shows as data unavailable. Scripts can still call it.
- Raw database errors are hidden for profile, business and address saves only.
- One automatic reload per tab follows a failed page load; a second failure can leave a blank screen.
- Reorder suggestions are much smaller than before, and the healthy-stock multiplier no longer affects them.
- **Isolation between businesses is not verified.** That needs two authorised accounts.

## E. Test results

**Automated**, run on the integrated branch (not rerun during the browser test):

| Check | Result |
|---|---|
| Unit tests | 1,262 passed, 0 failed, 0 skipped (29 in `qaAudit2026`, 16 in `copilotFollowUp`, 3 in `dashboardSalesQueries`) |
| Type check, lint | Clean |
| Production build | Succeeds; warns that files exceed 500 KB (Inventory page about 973 KB) |
| Integration tests | None run against a database |

**Browser:** see `QA_BROWSER_REPORT.md`. Not covered: completing a sale, saving any form, speech capture, two-account isolation, exports, and Vercel.

One existing test changed: in `phase3Regressions.test.ts` "products are" became "product is" (RI-026).

## F. Co-Pilot limitations

- It is still fixed rules, with no language model.
- A sales or profit question containing a word it does not recognise is refused rather than answered for the whole shop. Some harmless phrasings will be refused.
- Product names typed in Hindi script do not match names stored in English.
- Only today/yesterday, this/last week and this/last month can be compared.
- Week 1 of a month means days 1–7.
- Reorder and dead-stock questions about one product still answer for the whole shop.

## G. Database

- No SQL was run and no migration was applied.
- RI-009 needs the existing migration `024` on the hosted database, after approval. Notes show only 002–021 installed there.
- **Fix before applying 024:** it returns one row per product per week and the app does not page through results, so Supabase's default 1,000-row limit could silently drop history. It also does not subtract returns, and omits stock-out weeks with no movements.
- Profile phone and shop coordinates may similarly depend on 022 and 023.

## H. Before release

1. Fix the walk-in search error (RI-019) and add a test that returns a bill with no customer name.
2. Fix "1 units" (RI-026) and the Market pages' claim that the location is not sent anywhere.
3. Two-account isolation test and one approved test sale.
4. Commit and deploy a preview (both need approval), then repeat the browser check there.
5. Decide on migration 024.
