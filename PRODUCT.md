# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Independent Indian retail shop owners and managers working in a single store or a small chain. They use the app to keep stock, billing, sales history, staff and growth tasks in one workspace instead of separate ledgers or spreadsheets.

## Product Purpose

Retailer Intelligence brings inventory, point of sale, sales history, staff operations (attendance, payroll, expenses, reports), government scheme discovery, a bilingual business co-pilot and a blind-pitch investor marketplace into one web app. Success means an owner can see what is in stock, what sold, what staff cost and where money is locked, then act on it from the same place.

## Positioning

An India-specific retail operating workspace built around rupee figures, Indian MSME government schemes and a bilingual (English and Hindi) co-pilot, with a privacy-first investor marketplace where store identity stays anonymized until the owner consents.

## Operating Context

- Used in a browser at the shop counter or back office, on desktop and mobile widths.
- Primary confirmed audience: independent Indian shop owners.
- Inventory, sales, auth and staff flows are backed by Supabase PostgreSQL through RPCs and migrations (see `docs/handover/`).
- The AI Co-Pilot, government scheme summaries, blind-pitch marketplace and consent approvals are clearly simulated frontend demos using local sample data; they are not connected to live AI or investor services.
- The handover notes state the project is not deployed and that its database migrations are not installed in a live environment. The live database is off limits for testing.

## Capabilities and Constraints

Confirmed from the repository and handover documentation:

- Auth, business setup, dashboard, POS checkout, sales history, inventory management (with CSV/XLSX import, reorder queue, stock adjustments and dead-stock diagnostics), staff pages (staff, attendance, payroll, expenses, reports), AI Co-Pilot (simulated replies and browser speech input), government schemes, blind-pitch marketplace, owner approvals and submitted interests.
- Supabase row-level security and RPC write paths are the intended data layer for retail data; changes to those flows must respect the existing migration order and safety rules.
- Simulated demo features must stay honestly labelled: no real investor network, no binding NDA, no external AI API.
- All existing routes and workflows are part of the product surface.
- Testing uses Node's built-in test runner (`node --test tests/unit/`).

Note: the third init question (which constraints future design work must preserve) was left unanswered. The constraints above are taken from the handover docs and existing code rather than an explicit user selection.

## Brand Commitments

- Product name: Retailer Intelligence.
- Currency and locale: Indian rupees (INR), Indian retail terminology.
- Bilingual English and Hindi support in the AI Co-Pilot.

## Evidence on Hand

- `docs/handover/` architecture, database, setup, audit and roadmap notes.
- `tests/unit/` (1066 passing unit tests at the time of writing).
- `DESIGN.md` visual system documentation.
- Sample store data such as Shree Ganesh Supermart, Pune and demo SKUs in `src/data/`.
- No real customer testimonials, pricing, press or deployment claims are present; do not fabricate them.

## Product Principles

1. One workspace for the whole shop: stock, sales, staff and growth belong together.
2. Be honest about what is live and what is simulated; label demo behaviour plainly.
3. Keep money and stock numbers precise, in rupees, with clear states and safe write paths.
4. Let the owner stay in control, especially before any identity disclosure.

## Accessibility & Inclusion

- Bilingual English and Hindi support in the AI Co-Pilot.
- Semantic HTML and ARIA labels are used across interactive components. No formal accessibility standard or audit has been established in the repository; treat that as undecided.
