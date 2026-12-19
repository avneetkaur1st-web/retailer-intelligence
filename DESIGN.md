# Retailer Intelligence — Frontend Design System & Screen Specification

> **Source of Truth:** Google Stitch Project `Retailer Intelligence` (`projects/7686875119343074104`, `DESIGN_V2`) and attached Design System `Retailer Intelligence - Design System` (`assets/canvas_node_node_486238350812644110`).
> **Target Stack:** React + TypeScript + Vite (preserve existing setup).

---

## 1. Design Philosophy & Voice

Retailer Intelligence uses a **dark-mode fintech-meets-enterprise SaaS** visual language built for Indian shop owners, multi-store retailers, and institutional investors.

- **Visual Character:** Deep Midnight Navy grounds (`#0B1220`), Dark Indigo tonal cards (`#151F35`), Electric Blue primary CTAs (`#2E70EE` / `#3978F6`), and Cyan data accents (`#35D5E8`). Hierarchy relies on tonal elevation and subtle `1px` borders rather than heavy drop shadows.
- **Voice & Copy:** Direct, data-backed, practical; sentence case for headings, labels, and navigation; Title Case for product/brand names (`Retailer Intelligence`). Verb-first CTAs (`Get Started`, `Upload Excel / CSV`, `Express Investor Interest`, `Accept & Reveal Identity`).
- **Indian Financial Formatting:** Currency in INR (`₹`) with Indian comma grouping or lakhs/crores (`₹14,82,400`, `₹42.5L`, `₹1.8Cr – ₹2.4Cr`), explicit signed deltas (`+18.4%`), and `tabular-nums` on all numeric figures, KPIs, and table metrics.

---

## 2. Design Tokens (Stitch `tailwind.config.js` & Design System)

### 2.1 Color Palette

#### Brand & Core Surface Ladder
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `deep-midnight-navy` / `surface` | `#0B1220` | Primary page background |
| `surface-container-low` | `#101829` | Persistent sidebar, recessed chart wells, nested stat boxes, table header row |
| `dark-indigo` / `surface-container` | `#151F35` | Primary cards, filter bars, modals, table container |
| `surface-container-high` | `#1D2A44` | Secondary buttons, hover surface for interactive cards/rows |
| `surface-container-highest` | `#2A3040` | Secondary button hover, disabled button fill |
| `soft-white` / `on-surface` | `#F8FAFC` | Primary headings, KPI values, active body text |
| `on-surface-variant` | `#A4ABBE` | Subtitles, metadata, inactive nav links, table headers |
| `outline` | `#585E6F` | High-emphasis borders |
| `outline-variant` | `#2A3040` | Default `1px` card borders, table dividers, header/sidebar hairlines |

#### Interactive & Accent Roles
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `primary` | `#2E70EE` | Primary buttons, active filter pills, active chart range toggle |
| `on-primary` | `#060606` | Text/icon on `primary` surfaces |
| `electric-blue` | `#3978F6` | Primary button hover state, AI forecast dashed chart line, highlighted card border tint (`border-electric-blue/35` or `/40`) |
| `primary-container` | `#002C71` | Active sidebar nav item background, user chat bubble, brand logo box, avatar circle |
| `on-primary-container` | `#DAE2FF` | Text/icon on `primary-container` |
| `accent` / `cyan-accent` | `#35D5E8` | Active data line, focus rings, AI indicators, mono profile IDs, action links |
| `on-accent` | `#0B1220` | Foreground on solid `accent` |
| `accent-container` | `#00363C` | Status badge fills (`POS Live`, `NDA Protected`, `AI Verified`, `Top 5% Velocity`) |
| `on-accent-container` | `#93F1FF` | Text/icon inside `accent-container` |

#### Semantic Status Tokens
| Token | Hex | Container | On-Container | Usage |
| :--- | :--- | :--- | :--- | :--- |
| `success` | `#10B981` | `#064E3B` (`success-container`) | `#A7F3D0` (`on-success-container`) | Positive growth deltas, `Healthy Stock`, `GST Verified`, `Approved • Identity Shared`, verified checklist icons |
| `warning` | `#F59E0B` | `#451A03` (`warning-container`) | `#FDE68A` (`on-warning-container`) | `Low Stock`, `Pending Approval`, `Verify FSSAI`, pending checklist icons |
| `error` | `#FF5449` | `#690005` (`error-container`) | `#FFDAD6` (`on-error-container`) | `Dead Stock • 92d` / `Dead Stock • 74d`, `Rejected`, critical alerts, reject hover |

> Note: Tailwind `darkMode: 'class'` is set in Stitch config, and all tokens render as a unified dark-mode palette.

### 2.2 Typography

- **Font Families:**
  - `display`, `headline`, `title`, `body`, `label`: `"Inter", sans-serif` (weights `400`, `500`, `600`, `700`)
  - `mono`: `"Red Hat Mono", monospace` (weights `400`, `500`, `600`)
- **Icon Font:** `Material Symbols Outlined` (`wght,FILL@100..700,0..1`), rendered inline at `1em × 1em` with `line-height: 1` and `vertical-align: middle`.

| Token | Family | Size | Line Height | Weight | Letter Spacing | Usage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `display-lg` | Inter | `52px` | `60px` | `700` | `-1.25px` | Landing hero `<h1>` (desktop `lg:`) |
| `display-lg-mobile` | Inter | `32px` | `40px` | `700` | `-0.5px` | Landing hero `<h1>` (mobile) |
| `headline-lg` | Inter | `36px` | `44px` | `700` | `-0.75px` | Landing section `<h2>` (desktop `lg:`) |
| `headline-lg-mobile` | Inter | `28px` | `34px` | `700` | `-0.5px` | Landing section `<h2>` (mobile) |
| `headline-md` | Inter | `24px` | `32px` | `600` | `-0.25px` | KPI numeric values, marketplace section heading |
| `title-lg` | Inter | `20px` | `28px` | `600` | `-0.15px` | Top header page `<h1>`, section card titles, modal titles |
| `title-md` | Inter | `16px` | `24px` | `600` | `0px` | Brand title, card headers, sub-metrics, store name |
| `body-lg` | Inter | `16px` | `26px` | `400` | `0px` | Landing hero & feature section lead copy |
| `body-md` | Inter | `14px` | `22px` | `400` | `0px` | Card descriptions, table cells, chat messages, checklists |
| `label-lg` | Inter | `14px` | `20px` | `500` | `0.1px` | Sidebar nav items, button labels, card KPI labels |
| `label-sm` | Inter | `12px` | `16px` | `500` | `0.2px` | Badges, filter chips, table headers, micro-labels |
| `mono-md` | Red Hat Mono | `13px` | `20px` | `500` | `0px` | SKU IDs (`SKU-FMCG-104`), `PROFILE #RI-4821`, scheme agencies, GSTIN |

### 2.3 Spacing, Radii, Elevation & Motion

- **Spacing Scale (`8px` base grid with `4px` half-step):**
  - `gutter-xs`: `4px` | `gutter-sm`: `8px` | `gutter-md`: `16px` | `gutter-lg`: `24px` | `gutter-xl`: `32px`
  - `page-margin`: `24px` | `section`: `48px` | `section-lg`: `80px`
- **Border Radius:**
  - `sm`: `4px` | `DEFAULT`: `8px` (buttons, inputs, nav items, nested stat tiles) | `md`: `12px` (cards, tables, sections) | `lg`: `16px` (modals, hero preview container, AI chat thread container) | `xl`: `24px` | `full`: `9999px` (pills, status badges, avatars, dots)
- **Elevation & Depth:**
  - Cards: `bg-surface-container` (or `bg-surface-container/90 backdrop-blur-md`) + `border border-outline-variant` (`1px` `#2A3040`). Highlighted AI/Match/Privacy cards use `border-electric-blue/35` or `border-electric-blue/40`.
  - Sticky Headers: `bg-surface/85 backdrop-blur-md border-b border-outline-variant` (`h-16` / `64px`).
  - Modal & Drawer Backdrops: `fixed inset-0 z-50 bg-surface/80 backdrop-blur-sm`.
- **Motion Tokens:**
  - `state-change`: `120ms ease-out` (button hover, nav item hover, filter chip toggle, table row hover)
  - `surface-enter`: `240ms cubic-bezier(0.2, 0, 0, 1)` (drawers, modals, insight panels)
  - `surface-exit`: `160ms cubic-bezier(0.3, 0, 1, 1)` (closing overlays)
  - Animate only `transform`, `opacity`, and colors; respect `prefers-reduced-motion`.

---

## 3. Shared Layout Shells & Reusable Components

### 3.1 Application Shells

1. **Marketing Shell (Landing Page only):**
   - Sticky top navbar (`h-16`, `max-w-7xl mx-auto px-gutter-lg`): brand mark + `Retailer Intelligence` wordmark on left; centered anchor links (`Platform`, `AI Co-Pilot`, `Investor Marketplace`); right CTAs (`Live Demo`, `Get Started`).
   - Centered `max-w-7xl` `<main>` and compact footer (`Retailer Intelligence • Made for Indian Retail` + quick links).
2. **Retailer App Shell (Screens 2, 3, 4, 6, 7):**
   - **Desktop Sidebar (`w-64` / `256px`, `hidden lg:flex`, `bg-surface-container-low border-r border-outline-variant p-gutter-md`):**
     - Top: Brand logo link (`w-8 h-8 rounded bg-primary-container border border-electric-blue/40 text-accent` + upward-trend SVG) + `Retailer Intelligence`.
     - Nav (`flex-col gap-gutter-xs`):
       1. `Retailer Dashboard` (`dashboard`)
       2. `AI Co-Pilot` (`smart_toy`)
       3. `Inventory Management` (`inventory_2`)
       4. `Government Schemes` (`account_balance`)
       5. `Investor Approvals` (`verified_user`)
       6. Divider (`my-gutter-xs border-t border-outline-variant`)
       7. `Blind Pitch Marketplace` (`handshake`)
     - Active item styling: `bg-primary-container text-on-primary-container`; inactive: `text-on-surface-variant hover:bg-surface-container hover:text-on-surface`.
     - Bottom Context Card: `Active Store` + green dot (`w-2 h-2 rounded-full bg-success`), `Shree Ganesh Supermart`, `Pune, MH • GST Verified`.
   - **Sticky Top Header (`h-16`):**
     - Left: Mobile hamburger button (`lg:hidden w-10 h-10`, `menu` icon) + page `<h1>` (`title-lg`).
     - Right: Fiscal period pill (`calendar_today` + `FY 2026–27 • Dec`), status pill (`POS Live` in `accent-container`), vertical divider, user avatar (`RK`, `w-8 h-8 rounded-full bg-primary-container`) + `Rajesh Kulkarni`.
   - **Mobile Navigation Drawer (`#mobile-drawer`, `lg:hidden`):**
     - Slide-over `w-64` sidebar over `bg-surface/80 backdrop-blur-sm`. Note: In Stitch static exports, Screens 3 and 4 omitted the `#mobile-drawer` markup; in React implementation, share one unified `RetailerAppShell` so the mobile drawer works consistently across all 5 Retailer pages.
3. **Investor App Shell (Screen 5 — Blind Pitch Marketplace):**
   - Same `w-64` sidebar + `h-16` sticky header + mobile drawer architecture, tailored to the investor persona:
     - Nav: `Deal Discovery` (`handshake`), `Approval Workflow` (`verified_user`), divider, `Retailer Portal` (`storefront`).
     - Bottom Card: `Investor Account` + green dot, `Bharat Kirana Ventures`, `Mumbai • SEBI Cat-I Verified`.
     - Header Right: `FY 2026–27 • Dec`, `NDA Protected` pill, avatar `AM` + `Arjun Mehta`.

### 3.2 Reusable Component Inventory (from Stitch Sticker Sheets & Screens)

| Component | Variants / Subcomponents | Used On Screens | Key Props / Specs |
| :--- | :--- | :--- | :--- |
| **Button** | `button-primary`, `button-secondary`, `button-primary-disabled`, `button-icon`, `button-with-icon` | All (1–7) | `rounded` (`8px`), `min-h-[42px]` (or `h-10` compact / `min-h-12` hero), `font-label text-label-lg`, `focus-visible:ring-2 focus-visible:ring-accent`, `duration-state-change` |
| **Badge** | `badge-numeric`, `badge-success`, `badge-warning`, `badge-error`, `badge-accent`, `badge-dot` | All (1–7) | `rounded-full px-gutter-sm py-gutter-xs text-label-sm shrink-0 min-w-max`; `badge-dot` is `w-2 h-2` or `w-2.5 h-2.5 rounded-full` |
| **Card — Elevated / KPI** | `card-elevated` | 1, 2, 4, 7 | `rounded-md bg-surface-container border border-outline-variant p-gutter-lg` (or `p-gutter-md` compact strip); header label + icon, `headline-md tabular-nums` value + delta |
| **Card — Action** | `card-action` | 1, 5, 6, 7 | Header (mono ID/agency, title, status badge) + body + recessed `bg-surface-container-low` 2-col or 3-col metrics grid + `border-t border-outline-variant` footer with primary/secondary CTA |
| **Card — Interactive** | `card-interactive-2` | 3 (and clickable scheme cards on 6) | `cursor-pointer hover:border-accent/60 hover:bg-surface-container-high focus-visible:ring-2 focus-visible:ring-accent` |
| **Table — Interactive** | `table-interactive` | 4 | `overflow-x-auto rounded-md bg-surface-container border border-outline-variant`; `thead` on `bg-surface-container-low`, `tbody` with `divide-y divide-outline-variant` and `hover:bg-surface-container-high/60` |
| **Filter Pill Group** | Category / Sector filter chips & Segmented toggle | 2, 3, 4, 5, 6 | Rounded-full chips (`Inventory`, `Marketplace`, `Schemes`) or segmented bar (`bg-surface-container-low p-gutter-xs rounded border`, used for `6M/30D/7D` and `English/हिन्दी`) |
| **Search & Select Inputs** | Text/search input with leading icon, `<select>`, chat input | 3, 4, 6 | `h-10 rounded bg-surface-container(-low) border border-outline-variant text-body-md focus:border-accent focus:ring-1 focus:ring-accent` |
| **Modal / Dialog** | Centered overlay dialog (`role="dialog" aria-modal="true"`) | 4, 6, 7 | `fixed inset-0 z-50 bg-surface/80 backdrop-blur-sm` backdrop + `w-full max-w-md/lg rounded-lg bg-surface-container border p-gutter-lg/xl` |
| **Brand Logo Mark** | Inline SVG chart trend icon + wordmark | All (1–7) | `24×24` SVG stroke `2.2` polyline + endpoint circle inside `primary-container` rounded square |

---

## 4. Screen-by-Screen Specifications (Source of Truth)

### Screen 1: Landing Page (`node_7246498596757941663`, `1280×1902`)
- **Purpose:** Public marketing & entry page showcasing the Retail OS, Hinglish AI Co-Pilot, and Blind Pitch Marketplace.
- **Layout:** Marketing Shell (`max-w-7xl mx-auto px-gutter-lg`).
  1. **Sticky Navbar (`h-16`):** Brand mark, 3 anchor links (`Platform` `#features`, `AI Co-Pilot` `#copilot`, `Investor Marketplace` `#marketplace`), `Live Demo` (`button-secondary`, hidden on `<sm`) & `Get Started` (`button-primary`) linking to Retailer Dashboard.
  2. **Hero Section (`pt-section pb-section-lg`, 12-col grid `gap-gutter-xl`):**
     - *Left (`lg:col-span-6`):* Pill badge (`Built for 12M+ Indian Retailers & Growth Investors`), `<h1>` (`display-lg`), body lead (`body-lg`), dual CTAs (`Get Started →`, `Explore Features`), and 3-column proof bar (`₹480Cr+` Retail GMV Analyzed, `22.4%` Avg. Margin Lift, `14 Days` Dead-Stock Recovery).
     - *Right (`lg:col-span-6`):* Glass product preview window (`rounded-lg bg-surface-container/90 backdrop-blur-md border p-gutter-lg`) showing store header (`Shree Ganesh Supermart • Pune` + `POS Synced` badge), 2 mini KPI cards (`Monthly Revenue ₹14,82,400 +18.4%`, `Dead Stock Capital ₹1,42,800 18 SKUs`), SVG Revenue vs. AI Forecast area/line chart (`Jul – Dec 2026`), and Hinglish AI Co-Pilot insight callout (`bg-primary-container/50 border-electric-blue/30`).
  3. **Feature Showcase 1 (`#features`, `bg-surface-container-low/60 py-section-lg`):**
     - Section intro (`Enterprise Retail OS`, `headline-lg`).
     - 12-col split: `lg:col-span-7` **Dead-Stock & Reorder Radar** card (`3 Critical Alerts` error badge + 2 nested alert rows with `Reorder 60 Units` warning & `Dead Stock • ₹48,600` error badges) + `lg:col-span-5` **Hindi & English AI Co-Pilot** card (`mic` icon, 2-bubble Hinglish/English sample chat, `Open AI Co-Pilot →` link).
  4. **Feature Showcase 2 (`#marketplace`):** Full-width `card-action` (`lg:col-span-7` copy + `Explore Blind Pitch Marketplace` primary CTA; `lg:col-span-5` anonymized preview card `PROFILE #RI-4821` with `GST Verified` badge, revenue/EBITDA, `6 Investors Interested`).
  5. **Footer:** Brand tagline + links to Dashboard, Inventory, Marketplace.
- **Interactions:** Smooth anchor scrolling (`#features`, `#copilot`, `#marketplace`) and route transitions to `/dashboard`, `/copilot`, `/inventory`, `/marketplace`.

### Screen 2: Retailer Dashboard (`node_12084798867848989906`, `1280×1167`)
- **Purpose:** Daily executive command center for store revenue, margins, sales trajectory, dead stock, AI insights, and low-stock reorders.
- **Layout:** Retailer App Shell (`max-w-[1440px]`, `p-gutter-lg`, `gap-gutter-lg`).
  1. **KPI Strip (`grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md`):**
     - `Monthly Revenue`: `₹14,82,400` (`+18.4%` success) — `payments` icon (`text-accent`)
     - `Net Profit`: `₹3,18,720` (`21.5% margin` success) — `trending_up` icon (`text-success`)
     - `Total Orders`: `4,290` (`+11.2%` success) — `receipt_long` icon (`text-electric-blue`)
     - `Inventory Value`: `₹28,45,000` (`1,420 SKUs` muted) — `inventory` icon (`text-warning`)
  2. **Main Analytics Grid (`grid-cols-1 xl:grid-cols-12 gap-gutter-lg`):**
     - *Left (`xl:col-span-8`):*
       - **Sales Performance Card:** Header with title, subtitle (`Actual POS revenue vs. AI seasonal forecast (₹ Lakhs)`), segmented range switcher (`6M`, `30D`, `7D`), SVG area+line chart (`Jul–Dec`, `₹4L–₹16L` Y-axis, solid cyan actual line + dashed electric-blue forecast line), and bottom legend.
       - **Dead-Stock Detection Card:** Header (`₹1,42,800 capital locked in 18 SKUs...`) + `View All Inventory →` link, plus 2-col (`md:grid-cols-2`) cards for `Haldiram's Royal Mithai 1kg` (`64 units • Unsold 92 days`, `₹48,600` error pill, AI recovery tip) and `Patanjali Honey Twin Pack 500g` (`82 units • Unsold 74 days`, `₹34,440` error pill, AI recovery tip).
     - *Right (`xl:col-span-4`):*
       - **AI Business Insights Panel (`border-electric-blue/35`):** `auto_awesome` icon + `Ask Co-Pilot` link + 3 stacked insight cards (`Margin Opportunity` in `text-accent`, `Cashflow Signal` in `text-success`, `Supplier Alert` in `text-warning`).
       - **Low-Stock Alerts Panel:** Header + `54 SKUs` warning badge + 4 divided rows (`Fortune Sunlite Oil 1L`, `Amul Pasteurised Butter 500g`, `Aashirvaad Shudh Atta 10kg`, `Surf Excel Matic Top Load 2kg`) each with `Reorder` button.
- **Interactions:**
  - Chart timeframe buttons (`6M` / `30D` / `7D`) toggle active `bg-primary text-on-primary` state and update chart series.
  - Clicking `Reorder` transitions button to `Queued ✓` (`border-success text-success`, disabled).
  - Mobile drawer open/close via `#mobile-menu-btn`, `#mobile-close-btn`, and backdrop click.

### Screen 3: AI Co-Pilot (`node_16021444790929396931`, `1280×1024`)
- **Purpose:** Bilingual (English / Hindi / Hinglish) conversational business intelligence assistant grounded in store SKUs and POS ledger.
- **Layout:** Retailer App Shell (`max-w-6xl`, `p-gutter-lg`, `gap-gutter-lg`).
  1. **Control Bar:** Left: `smart_toy` avatar (`bg-accent-container`) + `Retailer AI Co-Pilot` + `Connected to 1,420 SKUs & 90-day POS ledger`. Right: Language selector segmented toggle (`English` | `हिन्दी (Hindi)`).
  2. **Suggested Business Questions (`grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-gutter-sm`):** 4 `card-interactive-2` prompt chips:
     - `Which SKUs have dead stock?` (`60+ days unsold`)
     - `Top margin categories this week` (`Profit breakdown`)
     - `मेरी दुकान का आज का मुनाफा?` (`Hindi • Daily P&L`)
     - `Weekend reorder list` (`Supplier draft`)
  3. **Conversational Thread Card (`flex-1 rounded-lg bg-surface-container/90 backdrop-blur-md p-gutter-lg min-h-[420px]`):**
     - User turn: right-aligned (`self-end max-w-xl bg-primary-container border-electric-blue/30 text-on-primary-container`).
     - AI turn: left-aligned (`self-start max-w-2xl bg-surface-container-low border-outline-variant`), `auto_awesome` header, prose summary, 2-col inline metric cards (`Dairy & Beverages: 24.8% margin • ₹94,200`, `Dead Stock Capital (60d+): ₹1,42,800 (18 SKUs)`), and actionable recommendation.
     - Bottom Input Bar (`pt-gutter-md border-t border-outline-variant`): `button-icon` (`mic` voice toggle), flex-1 text input, `button-with-icon` (`Ask AI` + `send`).
- **Interactions:**
  - Language toggle updates active pill and switches input placeholder between English and Hindi/Hinglish.
  - Voice button toggles active highlight (`bg-accent-container`) and populates voice query transcript into input.
  - Clicking a prompt chip fills the input and focuses it.
  - Form submit appends a user message bubble and clears input (ready for AI response streaming in implementation).

### Screen 4: Inventory Management (`node_1488705715097555446`, `1280×1024`)
- **Purpose:** Searchable, filterable SKU inventory ledger with stock health bars, margins, dead-stock aging badges, and spreadsheet upload modal.
- **Layout:** Retailer App Shell (`max-w-[1440px]`, `p-gutter-lg`, `gap-gutter-lg`).
  1. **Action & Filter Toolbar:**
     - Left: Search input (`#sku-search` with leading `search` icon) + 5 category filter pills (`All Categories`, `Staples & Oils`, `Dairy & Beverages`, `Packaged Foods`, `Home Care`).
     - Right: `Upload Excel / CSV` primary button (`upload_file` icon).
  2. **Inventory Summary Strip (`grid-cols-2 lg:grid-cols-4 gap-gutter-md`):**
     - `Total Active SKUs`: `1,420` (`text-on-surface`)
     - `Healthy Stock`: `1,348` (`text-success`)
     - `Low-Stock Alerts`: `54` (`text-warning`)
     - `Dead Stock (60d+)`: `18` (`text-error`)
  3. **Interactive Product Table (`table-interactive`):**
     - Columns: `SKU & Product` (name + `mono-md` SKU code), `Category`, `Stock Level` (mini `w-24 h-2` progress bar colored by status + unit count), `Unit Price` (right-aligned `₹`), `Margin` (right-aligned `%`), `Status` (`badge-warning` `Low Stock`, `badge-error` `Dead Stock • 92d` / `74d`, `badge-success` `Healthy Stock`).
     - 6 initial sample rows covering all 4 categories and 3 status tiers.
  4. **Upload Inventory Sheet Modal (`#upload-modal`, hidden by default):** `max-w-md rounded-lg`, dashed cyan dropzone (`border-dashed border-accent/60`), `cloud_upload` icon, supports `.xlsx, .xls, .csv` (Tally / Marg ERP, max 25MB).
- **Interactions:**
  - Live search (`#sku-search`) + category pill filters combine (`AND` logic) to filter table rows in real time.
  - `Upload Excel / CSV` opens `#upload-modal`; close icon dismisses it.

### Screen 5: Blind Pitch Marketplace (`node_13434916822944693359`, `1280×1024`)
- **Purpose:** Investor-facing deal discovery marketplace displaying anonymized, POS/GST-verified retail businesses prior to mutual NDA.
- **Layout:** Investor App Shell (`max-w-[1440px]`, `p-gutter-lg`, `gap-gutter-lg`).
  1. **Intro & Sector Filters:** Left heading (`Verified Retail Investment Opportunities`) + privacy/audit subtext; Right sector filter pills (`All Categories`, `FMCG & Kirana`, `Pharmacy & Wellness`, `Electronics`, `Apparel`).
  2. **Anonymized Business Profile Grid (`grid-cols-1 md:grid-cols-2 gap-gutter-lg`):** 4 `card-action` cards:
     - `PROFILE #RI-4821` — *FMCG & Kirana Supermart* (`Tier-1 West (Pune Metro) • 2 Outlets`, `GST Verified`, `₹1.8Cr – ₹2.4Cr`, `21.5% (+4.2% YoY)`, `Raising ₹35L • Working Cap / Equity`)
     - `PROFILE #RI-3194` — *Pharmacy & Wellness Chain* (`Ahmedabad • 3 High-Street Stores`, `GST Verified`, `₹3.2Cr – ₹4.0Cr`, `24.0% (+6.1% YoY)`, `Raising ₹60L • Revenue Share`)
     - `PROFILE #RI-7052` — *Consumer Electronics & Audio* (`Bengaluru • Flagship Showroom`, `Top 5% Velocity` accent badge, `₹4.5Cr – ₹6.0Cr`, `16.8% (+2.9% YoY)`, `Raising ₹1.1Cr • Inventory Line`)
     - `PROFILE #RI-2289` — *Ethnic & Everyday Apparel* (`Jaipur • Heritage Market`, `GST Verified`, `₹95L – ₹1.4Cr`, `28.2% (+5.4% YoY)`, `Raising ₹25L • Seed Equity`)
     - Each card embeds a 2-column recessed metrics box (`Annual Revenue`, `EBITDA Margin`), `GROWTH OPPORTUNITY` narrative, and footer with raise terms + `Express Investor Interest` CTA.
- **Interactions:**
  - Sector filter pills show/hide matching pitch cards.
  - Clicking `Express Investor Interest` transitions button to `Sent • View Approval Workflow →` (`bg-success-container text-on-success-container`); a second click navigates to Investor Interest & Owner Approval.

### Screen 6: Government Scheme Matcher (`node_1418817014764185199`, `1280×1432`)
- **Purpose:** Matches the retailer's Udyam/GST/location profile to eligible Central & State MSME credit and subsidy schemes with document readiness checklists.
- **Layout:** Retailer App Shell (`max-w-[1440px]`, `p-gutter-lg`, `gap-gutter-lg`).
  1. **Personalized Match Summary Banner (`border-electric-blue/35`):** Left: `account_balance` icon + store match profile (`Shree Ganesh Supermart`, Pune, Maharashtra, ₹1.8Cr–₹2.4Cr). Right: 2 recessed stat tiles (`4 Matched`, `Up to ₹50L`).
  2. **Filters Bar:** Category pills (`All Categories`, `FMCG & Kirana`, `Cold Chain & Food`, `Digital Modernization`) + Location `<select>` (`All (Central & Maharashtra)`, `Central Govt (Pan-India)`, `Maharashtra State`).
  3. **Scheme Cards Grid (`grid-cols-1 xl:grid-cols-2 gap-gutter-lg`):** 4 `card-action` cards:
     - *PM Mudra Yojana — Tarun Plus* (`CENTRAL GOVT • PAN-INDIA`, `Eligible • 96% Match`, `₹20,00,000` / `8.5% – 10.2%` / `Zero Required`, 3 of 4 docs synced, `Apply on Jansamarth`)
     - *CGTMSE Credit Guarantee Cover* (`CENTRAL GOVT • SIDBI / MSME`, `Eligible • 92% Match`, `₹50,00,000` / `85% Coverage` / `1.0% p.a.`, 4 of 4 docs ready, `Apply on CGTMSE Portal`)
     - *PMFME Cold-Chain Upgrade Subsidy* (`CENTRAL + STATE • FOOD RETAIL`, `Verify FSSAI • 84%` warning badge, `35% (Max ₹10L)` / `4.0% Interest` / `10% Min`, 2 of 4 docs synced, `Apply on PMFME Portal`)
     - *Maharashtra CMEGP Retail Modernization* (`MAHARASHTRA STATE • PUNE REGION`, `Eligible • 88% Match`, `₹50,00,000` / `15% – 25%` / `5% – 10%`, 4 of 4 docs ready, `Apply on Maha-CMEGP`)
     - Each card features a 3-col financial assistance box, a 2-col `REQUIRED DOCUMENT CHECKLIST` (`check_circle` in `text-success` vs. `pending` in `text-warning`), and an external portal CTA (`open_in_new`).
  4. **Scheme Details Modal (`#scheme-detail-modal`, hidden by default):** Displays agency, title, description, `STORE MATCH RATIONALE` box, `Close`, and `Proceed to Official Portal`.
- **Interactions:**
  - Category pills and Location `<select>` filter cards jointly (`AND` logic).
  - Clicking a card (outside its footer `<a>` link) opens `#scheme-detail-modal` populated with that scheme's details and official portal link.

### Screen 7: Investor Interest & Owner Approval (`node_4650214184105096402`, `1280×1205`)
- **Purpose:** Retailer owner's consent gate to review incoming investor inquiries, reject them silently, or explicitly approve identity reveal under mutual NDA.
- **Layout:** Retailer App Shell (`max-w-[1440px]`, `p-gutter-lg`, `gap-gutter-lg`).
  1. **Privacy Notification Banner (`role="status"`, `bg-primary-container/50 border-electric-blue/40`):** `verified_user` icon, confidentiality guarantee copy, and `NDA Enforced` accent badge.
  2. **Summary KPI Strip (`grid-cols-1 sm:grid-cols-3 gap-gutter-md`):**
     - `Pending Owner Review`: `2 Requests` (`text-warning`, `Identity Hidden`)
     - `Approved & NDA Active`: `1 Investor` (`text-success`, `Deal Room Open`)
     - `Total Capital Offered`: `₹1.10 Cr` (`Across 3 Firms` accent)
  3. **Investor Interest Requests List (`flex-col gap-gutter-md`):** 3 `card-action` request cards:
     - `REQ-101` (*Arjun Mehta • Managing Partner*, `Bharat Kirana Ventures`, `Pending Approval` warning badge, 2-col split: 5-col `Interested Anonymized Pitch` `PROFILE #RI-4821` + 7-col `Investor Thesis & Proposed Terms`, footer with `Reject` + `Accept & Reveal Identity`).
     - `REQ-102` (*Neha Deshmukh • VP, Retail Credit*, `Sahyadri Growth NBFC`, `Pending Approval`, ₹40L inventory credit line thesis, `Reject` + `Accept & Reveal Identity`).
     - `REQ-098` (*Vikramaditya Rao • Principal*, `Deccan Consumer Partners`, `Approved • Identity Shared` success badge, `Mutual NDA signed 12 Dec 2026`, `View NDA & Messages` secondary CTA).
  4. **Identity Reveal Consent Confirmation Dialog (`#consent-dialog`):**
     - Header: `shield_lock` icon + `Confirm Identity Reveal Consent` + dynamic investor/org subtitle.
     - Summary of confidential details to be disclosed: Legal Store Name (`Shree Ganesh Supermart`), Owner & Location (`Rajesh Kulkarni • Kothrud, Pune`), Verified GSTIN (`27AABCS1429B1Z5` in `mono-md`).
     - Mandatory consent checkbox (`#consent-checkbox`) gating `Confirm & Share Identity` (`disabled` until checked).
     - *Implementation Note:* In the static Stitch canvas export, `#consent-dialog` is rendered visible for inspection; in the React app, default it to closed (`isOpen = false`) and open it on clicking `Accept & Reveal Identity`.
- **Interactions:**
  - `Reject` immediately updates card badge to `Rejected` (`error-container`) and replaces action buttons with `Identity kept confidential`.
  - `Accept & Reveal Identity` resets checkbox, populates investor/pitch labels, and opens `#consent-dialog`.
  - Checking `#consent-checkbox` enables `Confirm & Share Identity`; confirming updates the card badge to `Approved • Identity Shared` (`success-container`), replaces actions with `Identity shared under NDA`, and closes the dialog.
