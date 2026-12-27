# Browser QA report: integration branch, 27 December 2026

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

**The two failures are fixed.** Of the 26 audit bugs, 21 now pass, 5 are partial and 0 fail. This section replaces the assessment and release readiness below, which describe the build before these fixes (kept as a record). N1, N2 and N3 are fixed.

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

# Earlier run (before the fixes)

## Overall assessment

**Not ready to release.** Of the 26 audit bugs, 18 pass, 6 are partial and 2 fail.

1. **Blocker:** searching Sales History for walk-in customers now shows "Could Not Load Sales" (RI-019).
2. **Fix before release:** "1 units" still appears (RI-026), and the Market pages say the shop location is not sent anywhere when it is.
3. **Still unverified:** separation between businesses, checkout through to a sale, and behaviour on the real Vercel deployment.

## 1. Branch and commit tested

| Item | Value |
|---|---|
| Worktree | A separate deployment worktree (local path removed) |
| Branch | `integration/qa-fixes-2026-12-27` |
| Commit | `31db8c430c63485fd2c6e85cb02bb565cc539a44` plus 79 uncommitted changes |

**How it was run:** a production build written outside the worktree, served on `http://localhost:5180` by a small local server that applied the headers from `vercel.json` and ran `api/overpass.js`. The build used the Supabase URL and publishable key from the main checkout's `.env.local` (the hackathon project). No file or credential was changed. This is not Vercel.

## 2. Browser, operating system and viewport

- Claude desktop built-in browser (Chromium 156), macOS 26.6.2, time zone Asia/Calcutta.
- Phone: 390×844 (also 380×710, and 375×812 signed out). Desktop: 1280×800.

## 3. Account and business context

- The existing authorised demo account. The owner signed in; no password was seen or recorded.
- Business "ccd", Jaipur, Rajasthan, FMCG & Kirana, under ₹40 lakh, Udyam not registered.
- 8 products tagged Sample, 6 walk-in bills (₹5,050, 24–25 Dec), 2 staff, 3 demo operating expenses.

**Expected figures, worked out from the six bills:** today ₹0, yesterday ₹0, 24 Dec ₹4,660 (4 bills), 25 Dec ₹390 (2 bills), December ₹5,050, gross profit ₹1,112, November ₹0. Units: Biscuits 9, Tea 4, Rice 3, Ghee 3, Atta 2, Oil 2.

**No data was saved.** Forms were filled and cancelled, the cart was cleared, and no sale, expense, employee, product, order, pitch or profile change was submitted.

## 4. RI-001 to RI-026

"Behaviour" means seen in the running app. Evidence is the on-screen text; screenshots were viewed during the session but not saved as files.

| ID | Result | Test performed | Actual | Expected | Method |
|---|---|---|---|---|---|
| RI-001 Past dates | PASS | Co-Pilot: 24 Dec; 1–25 Dec; 24–25 Dec; first week of December; "1 and 24 December"; "Sales in 2025" | ₹4,660/4 bills; ₹5,050/6; ₹5,050/6; ₹0 for 1–7 Dec; last two refused | Same | Behaviour |
| RI-002 Low stock | PASS | "Which products are running low?", "What should I reorder this week?" | Groundnut Oil and Toor Dal, 6 units each | Same | Behaviour |
| RI-003 Yesterday, history | PASS | Yesterday; today and yesterday; last week; month against month; history link | Correct figures, note on 27 against 30 days, link opens filtered sales | Same | Behaviour |
| RI-004 Profit | PASS | "What is my profit this month?" | ₹1,112 on ₹5,050, margin 22.0% | Same | Behaviour |
| RI-005 Best sellers | PASS | "Show me my best-selling products." | Biscuits 9, Tea 4, Rice 3, Ghee 3, Atta 2 | Matches bills | Behaviour |
| RI-006 Quantity above stock | PASS | Tea (21 in stock): 50, 22, 21 | 50 and 22 warn and disable Complete Sale; 21 allowed | Same | Behaviour |
| RI-007 Fractions | PARTIAL | Tea quantity 1.5 | "Enter a whole number", button disabled. The demo has no weighed product | Counted refused, weighed accepted | Behaviour (counted only) |
| RI-008 Cart on refresh | PASS | Tea × 3, reload | Cart and quantity kept | Same. Clearing after a sale is blocked (section 9) | Behaviour |
| RI-009 Weekly history 404 | PARTIAL | Network log on Inventory | `get_ml_weekly_sales_history` returns 404 (two entries seen on one load); page still works | No 404 | Behaviour |
| RI-010 Reorder against dead-stock risk | PARTIAL | Inventory, "What to do" | Toor Dal: "buy 10" beside "High dead-stock risk (64%)", with a caution. Quantities disagree with the Dashboard (N3) | One consistent suggestion | Behaviour |
| RI-011 Capped count | PASS | Buyers, 20 km | "At least 382 businesses" and a capped-result notice from a real search | Same | Behaviour |
| RI-012 Source label | PASS | Insights and listing pages | "OpenStreetMap contributors (Overpass API)" | Same | Behaviour |
| RI-013 Sample products | PASS | Insights | "8 products tagged Sample are included"; figures match Dashboard | Same | Behaviour |
| RI-014 Every buyer "Good match" | PASS | Buyers, first page of results | Some show "Outside typical buyer categories", others "Good match" | Rating varies with category | Behaviour |
| RI-015 Panel ignored period | PASS | Dashboard Today, 7D, 30D, MTD, custom 25 Dec, reversed dates | Figures and "Sales by day" follow the period; reversed dates rejected | Same | Behaviour |
| RI-016 Udyam schemes | PASS | Schemes, Udyam unticked in profile | CGTMSE and MSME TEAM say "Needs Udyam registration" | Same | Behaviour |
| RI-017 Expense period | PARTIAL | Period and status filters | "December 2026" and tabs work. All data is December, so excluding another month was not shown | Other months excluded | Behaviour |
| RI-018 State and category | PASS | Schemes | "Matched for ccd", Rajasthan central schemes; 2 inapplicable hidden behind a toggle | Same | Behaviour |
| RI-019 Walk-in search | **FAIL** | Customer search "Walk-in" and "Walk-in customer" | "Could Not Load Sales. Sales could not be loaded reliably." | The 6 walk-in bills | Behaviour |
| RI-020 Inline validation | PARTIAL | Invalid values in Expense, Product, Staff and Profile forms | First three show field messages and block saving. Profile phone `12abc` and latitude `99` show nothing, and Save Personal Details stays enabled | Field messages in all four | Behaviour |
| RI-021 Chat on reload | PASS | Reload Co-Pilot with Hindi selected | Hindi and the last 40 messages kept | Same | Behaviour |
| RI-022 Extra customer data | PASS | Dashboard network log | One sales row query, without name, phone or note | Same | Behaviour |
| RI-023 One large file | PASS | Loaded scripts and build output | Pages load their own chunks (76 files; main 556 KB) | Lazy loading | Behaviour |
| RI-024 Cut-off labels | PASS | POS, payroll, stock list at 390 px | No clipped labels or sideways scroll | Same | Behaviour |
| RI-025 Times | PARTIAL | Sales, bills, movements, Dashboard, chat | Consistent, but this computer is on India time, so another time zone was not tried | IST everywhere | Behaviour; other zones by unit test only |
| RI-026 "1 products" | **FAIL** | Bill details; Dashboard stock movements | "1 units × ₹365.00" and "-1 units" | "1 unit" | Behaviour |

## 5. New bugs and regressions

| # | Severity | Finding |
|---|---|---|
| N1 | High | **Regression behind RI-019.** The new query returns bills with no customer name, then `matchesFilters` rejects any such row (`src/hooks/useSalesHistory.ts`, line 311), so the whole page errors. Supabase answered 200. The unit test returns an empty list, so it never reaches this check. Before the change the search found nothing; now it shows an error. |
| N2 | Medium | Buyers and Competitors say the location is "Kept on this page only. Not saved or sent anywhere." The Overpass request contains a box centred on those coordinates, sent through `/api/overpass`. The wording predates this branch. |
| N3 | Medium | Reorder advice disagrees: Dashboard says reorder 10 of Groundnut Oil, Inventory says buy 13 (₹2,145). Restock totals show ₹3,000 and ₹3,495. |
| N4 | Low | POS keeps Complete Sale enabled for quantities `0`, `-2` and `abc`, although a message is shown. The button was not pressed. |
| N5 | Low | Insights shows dates as `2026-11-28` and `12-24`, unlike the rest of the app. |
| N6 | Low | "Why are my profits decreasing?" lists margin factors without saying whether profit fell. |
| N7 | Info | The Dashboard requests the product view twice with identical columns. |

**Fix locations for RI-026:** `src/components/sales/SaleBill.tsx` line 110 and `src/components/dashboard/DashboardLiveInventorySection.tsx` line 625.

## 6. Console and network errors

- The only application errors were 404s from `rpc/get_ml_weekly_sales_history` (RI-009).
- One warning, `value "abc" cannot be parsed`, came from the invalid-input tests.
- No Content Security Policy violation was seen. Other Supabase, Overpass, Nominatim and map tile requests succeeded.

## 7. Security and data isolation

| Check | Result |
|---|---|
| Response headers (local server) | CSP, `nosniff`, `X-Frame-Options: DENY`, referrer policy, `Permissions-Policy: camera=(), microphone=(self), geolocation=(self)` |
| Signed out | `/dashboard` redirects to sign-in |
| Overpass proxy | No data 400, bad data 400, POST 405, cross-site 403 |
| Fonts, maps, Supabase | Not blocked by the headers |
| Exports (CSV, reports) | Not tested: they download files |
| Business scoping | Observed sales requests filter by this business |
| **Isolation between businesses** | **Unverified.** Only one account |
| Sample data from another business | None seen on Schemes, the pitch form or reports |
| Session storage | Chat and cart kept per tab; clearing on sign-out not tested |

**Voice input:** the browser supports speech recognition and the policy allows the microphone for this site. This browser pane blocks microphone access, so **no speech was tested**. The app said "Microphone permission was denied" and offered a demo question, which filled the box.

**Provider failures:** a failed search and a capped result were also simulated in the page by replacing the response to `/api/overpass`. The app showed "Results unavailable… Try again", and "At least 3 businesses" with the capped notice.

## 8. Mobile and desktop

- **Desktop (1280 px):** every retailer page listed in the menu, plus Profile, opened with no sideways scroll or off-screen content.
- **Phone (390 px):** Dashboard, POS, Sales, Co-Pilot, Inventory (all three views), staff pages, payroll, Operating Expenses, Market Intelligence, Schemes, Approvals and Profile had no page-level sideways scroll. The menu closes after choosing a page.
- **Co-Pilot:** all 7 English suggested questions answered; typed Hindi questions for today, best sellers and month comparison answered correctly. Unknown products, customer and payment filters, and off-topic questions were refused.
- **Maps:** the profile map loaded all 8 tiles seen and address search returned a result. The Market "Map" view is a distance plot without streets, and says so.
- `/marketplace` sends this retailer account to the Dashboard.

## 9. Blocked or untested

| Case | Why |
|---|---|
| Completing a sale; cart clearing after it | Writes data; no test sale was permitted |
| Voiding a sale; voided entries with data | Writes data; none exist |
| Saving any form, queuing a reorder, previewing or recording payroll payments | Writes data, or not needed for this test |
| Investor approval using the business identity | No pitch or request exists; creating one writes data. The draft form prefills this business's city and state |
| Investor-side marketplace | Needs an investor account |
| Two-account isolation; sign-out | Only one account; signing out would have ended the session |
| Speech capture | Microphone blocked by the browser pane |
| Exports and downloads | Not permitted to download files |
| Weighed products; other expense months; non-India time zone | No suitable data or setup |
| Vercel deployment, real phone, Safari, Firefox | Not available |
| Database migrations (024 and others) | Not allowed |

## 10. Release readiness

**Before release:** fix N1, then retest walk-in search; fix RI-026; correct the location wording (N2).

**Then:** test with two authorised accounts, complete one approved test sale, and repeat this check on a Vercel preview. Decide on migration 024 and the reorder disagreement (N3).
