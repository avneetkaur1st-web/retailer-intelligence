---
name: Retailer Intelligence
description: Balanced Daylight. Peach ground, cream cards, chocolate text and bold wide headings for Indian shop owners.
colors:
  peach: "#FFE3D1"
  cream: "#FFF4EC"
  chocolate: "#3A1A16"
  apricot: "#F9B98A"
  orange: "#EE9557"
  golden: "#FFC95C"
  pink: "#E2A5A2"
  burnt-orange: "#8C4322"
  success: "#35622F"
  success-container: "#D3E3BF"
  ink-muted: "#74463A"
  hairline: "#EBC7B3"
  error: "#A52A1A"
typography:
  headline: "Anek Latin, width 112, weight 800"
  title: "Anek Latin, width 108, weight 700"
  body: "Anek Latin, weight 400"
  label: "Anek Latin, weight 600"
  hindi: "Anek Devanagari"
  mono: "Roboto Mono"
rounded:
  sm: "4px"
  base: "10px"
  md: "14px"
  lg: "18px"
  xl: "22px"
---

# Design System: Balanced Daylight

The approved source is `design:daylight.pdf`. All values live in `src/index.css`; use the token names there, never raw colour codes in components.

**Status:** Phase 1 (colours, type, buttons, sidebar, header, logo, phone menu), Phase 2 (landing page, log in, sign up, password reset, shop setup), Phase 3 (dashboard, POS, sales and bills), Phase 4 (inventory, suggestions, import and production), Phase 5 (staff people, attendance, payroll, expenses and reports) and Phase 6 (AI Co-Pilot, government schemes, investor approvals, marketplace and submitted interests) are done.

**Phase 3 rules:** every figure comes from saved sales or stock, and totals for a partly loaded list say so. The open bill sits on a chocolate panel, and the chosen product or bill is golden. In charts, UPI is orange, cash golden, khata red and card pink.

**Phase 4 rules:** the notch on a stock bar or dial is always the reorder level. Running low is orange-peach, not selling is golden, healthy is pink, and each has its name written on it. The chosen product sits on an orange-peach panel beside the list from 1280px, and in a dialog below that. Suggestions come from fixed rules on saved records and say so.

**Phase 5 rules:** people show as initials in a coloured circle, never photos. The attendance line is the time of day; the marked line on it is now. On a finalized payroll, green is paid and golden is still owed. Before that, orange is the salary and red is the cut for absence. Expenses sit in three columns: golden needs a decision, orange-peach is to pay back, pink was paid by the business this month. Every total comes from saved records.

**Phase 6 rules:** the Co-Pilot, investor and approval pages run on labelled demo data; keep every demo notice and disclaimer. Investor pages have a chocolate bar across the top instead of the shop's side menu. A profile keeps one block colour on every investor page, and the colour has no meaning. A shop's name, owner and tax reference appear only after the owner's consent.

**Optional manufacturing:** Production, raw materials, finished goods and production costs are shown only when the shop has manufacturing turned on. Never use the business category for this. Words for trading shops say it is optional.

## Colour

- **Peach** is the page ground. **Cream** is for cards, and near-white is for form fields. Information-heavy pages stay mostly peach and cream.
- **Chocolate** is for text, selected filters and the occasional strong panel.
- **Orange** is the main button fill, always with chocolate text. It is too pale to be text or to carry white text.
- **Apricot** marks the current menu item.
- **Burnt orange** is for links and accent text.
- **Pink** is an accent for panels. It is never a status.
- **Status:** green is good, golden needs attention, red is a problem. Green is used for status only. Always add words; never rely on colour alone.
- Small text needs at least 4.5:1 contrast with its background.

## Type

- Anek Latin for everything, with Anek Devanagari for Hindi. Both are stored in `public/fonts` under the SIL Open Font License 1.1.
- Headings are bold, wide and in sentence case. Numbers are the largest thing on a card and use tabular figures.
- Roboto Mono is for IDs, SKU codes and receipts only.

## Navigation

- Text only: no icons, emojis or pictures beside menu labels.
- Staff is one item that opens People, Attendance, Payroll, Expenses and Staff Reports. It opens by itself on staff pages.
- The sidebar shows from 1024px. Below that, the same menu opens as a drawer.

## Layout and shape

- Flat colour blocks with rounded corners. No shadows, gradients or glass.
- Hairline borders on cards; outlined secondary buttons; one main action per view.
- Icons only for working controls such as search, close, refresh and expand.
- No food pictures, product drawings or decorative graphics.

## Public and account pages

- Split screens: apricot panel for log in and sign up, pink for password reset, chocolate for shop setup. On phones the message panels are hidden and the form comes first.
- The large tick appears only when something has really succeeded.
- The round chart draws the app's own sample sales, with bars growing from zero, and always says it is a sample shop.
- Long pages use rows with hairlines before they use cards.

## Keep

- Visible focus rings, reduced-motion support and receipt printing.
- "Demo", "sample" and "simulated" labels beside every made-up figure.
- No invented customers, savings or live-integration claims.
