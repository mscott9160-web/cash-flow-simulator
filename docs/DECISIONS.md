# Product And Release Decisions

**Recorded:** 2026-08-24  
**Decision owners:** MScott with Riley, Devon, and Casey review

## Locked Decisions

### Hosting

Use **Render** for staging and the first production deployment:

- Render Web Service for FastAPI
- Render Static Site for the React/Vite website
- Render PostgreSQL for hosted persistence
- Separate staging and production environments
- Separate database and `AUTH_SECRET` per environment

### First Release Audience

The first release is a **portfolio demo for recruiters and managers**, not an unmoderated consumer beta.

The demo should use fictional data, synthetic accounts, and a resettable environment. No real financial information should be entered into the shareable demo.

### Demo And Staging Separation

The portfolio demo runs on staging (owner decision, 2026-12-14, replacing the earlier rule that they must not share a database):

- **Portfolio demo:** each visitor gets a private copy of a synthetic plan, clearly labeled, resettable, and deleted after 24 hours.
- **Staging:** empty or disposable test data for invited technical testers and deployment verification.

This is acceptable only while staging holds synthetic data. Before any real financial data is stored, the demo must move to its own service, database, credentials, and backups.

### Product Contract

V1 supports:

- US users
- USD currency
- Cents precision
- US federal holiday calendar, as observed: a holiday on a Saturday is observed on the Friday before and one on a Sunday on the Monday after, even across the new year (New Year's Day on Saturday, January 1, 2028 is observed on Friday, December 31, 2027)
- Saturday/Sunday non-business days
- America/New_York as the initial timezone
- Manual data entry only
- One user-owned cash account
- 90-day default projection horizon
- Hypothetical, advisory bill-date recommendations
- Explicit Apply/Undo scenario changes
- No bank connection, payment execution, or financial advice

### Recommendation Semantics

The optimizer is advisory. It must show the affected bill, original date, proposed date, constraints, and before/after impact. Apply changes the simulator scenario only. It does not contact a biller, move money, or guarantee a bank posting date.

The user-facing launch experience presents one best explainable move. Multi-step optimization may remain an internal engine capability until the UI intentionally supports it.

Moves follow the bill as it is now (owner-approved fix, 2027-01-02). A move is saved only where the bill's own answer to "Can this bill be paid on another day?" allows it: never for a bill paid only on its date, and for a bill with a window, only to a day between its earliest and latest day in the same month. The server refuses any other move with a plain message. When a bill is changed so it can no longer make a saved move, that move is removed, and the bill goes back to its own date: a bill that cannot move is counted there after the weekend and holiday rule, and a bill with a window on its due date as it is. Moves saved before this rule that a bill can no longer make were removed once when the fix was deployed (migration `20270102_0010`); the projection also leaves out any such move. Paid-early marks are not moves and always stay. Income is never moved.

## Acceptance Criteria For Portfolio Demo

- A reviewer understands the product promise within one minute.
- A reviewer can use synthetic data to find a negative day.
- A reviewer can see which events cause the shortfall.
- A reviewer can inspect one hypothetical bill-date recommendation.
- Apply and Undo clearly change only the simulator scenario.
- Demo data is labeled and resettable.
- No real credentials, financial records, database URLs, or secrets are exposed.
- Web and mobile use the same API behavior.
- CI remains green.

## Release Blockers Before Invited Real-Data Testers

- Publish privacy, terms, support, retention, export, and account deletion behavior.
- Remove unlabeled/stale sample data from authenticated user workspaces.
- Provision hosted PostgreSQL and rehearse Alembic migrations.
- Enable automated backups and test restoration against the hosted database.
- Deploy HTTPS API and web services.
- Add hosted error tracking, logs, uptime checks, and alert ownership.
- Add login abuse protection and rate limiting.
- Complete dependency audit review.
- Test mobile distribution outside the developer LAN, preferably through TestFlight/internal testing.

The [production plan](PRODUCTION-PLAN.md) sets the order of this work and is the current real-data gate.

## Public Production Release

Owner decision, 2026-12-15:

- The goal is now a public web and mobile app, not only a portfolio demo.
- Production runs on **Render**. The AWS copy was a temporary demonstration.
- Password reset, email verification, and App Store and Google Play releases are added to the approved scope. The rest of the product scope stays frozen.
- Real financial data stays blocked until the real-data gate in the [production plan](PRODUCTION-PLAN.md) is passed. The gate covers the website and iPhone app. Android follows after testing on a real phone, so Android testing and store listings no longer block real data on the other two.

## Approved Product Additions

Owner decision, 2026-12-16. Build these before the production launch, in this order. The rest of the product scope stays frozen.

1. **Update my balance:** enter a new balance and date. The projection starts again from there, and incomes, bills, and moved dates stay.
2. **Automated iPhone and Android tests** that run the real app in a simulator and an emulator.
3. **Safe to spend:** what can be spent today without going below a cushion later. The person chooses the cushion.
4. **Themes:** Light, Dark, match the device, and a few color themes.
5. **What if I buy this?** Try a purchase before making it. It never changes the saved plan. The first version has no "Add to my plan" button, because a purchase that was already paid would be counted twice (2026-12-16).

Added by the owner on 2026-12-16, after reviews by Riley and Casey:

6. **Four accuracy fixes:** ask for both days when pay or a bill comes twice a month; show only the result of the move that is offered; never say "No schedule change needed" while the plan goes below $0; start new website bills as "Fixed date".
7. **Guided setup:** a new account starts with the person's own balance, pay, bills, and everyday spending, and never shows sample numbers as if they were theirs.
8. **Clearer first screen:** "See when your balance could run low, up to 90 days ahead.", the same on web and phone.

The remaining security fixes come next, then a private trial with no other new features until it ends.

Every balance says whether its date is complete (approved 2026-12-16):

- **Complete:** that day's bills and pay have already gone through, so the projection starts counting the next day. No suggestion uses the balance date, and a bill cannot be moved onto it.
- **Not complete:** the balance is from before that day's bills and pay, so the projection counts everything paid on that date. This is the default, and it applies to balances saved earlier and to apps that do not ask.

An item belongs to the day it is paid, after any weekend, holiday, or move. A bill moved onto the balance date before the day was marked complete counts as paid. A payment the balance already includes cannot be moved, unless it already had a saved move.

Spreadsheet export (owner decision, 2026-12-21, an exception to the 2026-12-16 freeze):

- **Excel (XLSX) export** beside the JSON copy. The JSON copy's content is unchanged; on the phone it is now shared as a file instead of as text. The workbook has the account, income, bills, moved bills, and the next 90 days from the same projection, with real dates and numbers.
- Everything a person typed is stored as text, never as a formula. The file name is fixed, `cash-flow-plan-YYYY-MM-DD.xlsx`, with no personal details. Because it runs the projection, it waits in the same queue and counts toward the same per-network limit as projections.

Projection calendar (owner decision, 2026-12-23, an exception to the 2026-12-16 freeze). Riley advised waiting until the private trial ends; the owner chose to build it now.

- **A second view, not a replacement.** A "List | Calendar" switch sits beside the projected days on the website and the phone. The list stays the default and does not change. The calendar shows the same projection; it never works out its own numbers. There is no backend change.
- **Three day states:** below zero (the day ends under $0), under the cushion (the day ends at or above $0 but below the person's cushion, only when a cushion is set), and OK. Days outside the 90-day plan are grayed out and cannot be opened.
- **Color is never the only signal.** Each day also has a mark, and the website shows a short amount where there is room. Every day has a full spoken label, a one-line month summary explains how many days are short, and a legend names the states. It uses the existing themes, including high contrast and large text.
- **Any day opens its details:** opening balance, each income and bill, closing balance, and its state, not only the days below zero.
- **Update 2026-12-30 (owner decision):** the switch is now "List | Week | Month". Week shows seven rows, Sunday to Saturday, with each item by name and the day's ending balance. Week and Month have a Today button. The last choice is remembered on each device. There is no Day view, because opening a day already shows its details.

Mark a bill paid early (owner decision, 2026-12-30, an exception to the 2026-12-16 freeze):

- **One payment at a time.** The person picks one payment of a bill, by its due date, and the day they paid it: on or before the due date, and at most 31 days early. A later date stays a move, which only a suggestion makes.
- **Paid means paid.** If the paid day is before the balance date, or is the balance date and that day is complete, the balance already includes the payment, so it leaves the projection. Otherwise it is counted on the paid day and tagged "paid early". Unlike a move, a mark is accepted on a completed day. Suggestions never move a payment marked paid early, and a move cannot replace a mark until it is undone.
- **Stored as a moved payment with a flag**, so Undo, the 500 limit, and deleting the bill work as they do for moves. A database change (`overrides.paid_early`) tells the two apart; moves saved earlier stay moves.
- **Update 2026-12-31 (owner decision): paid on the balance date.** When the paid day is the balance date and that day is not marked complete, the form asks "Is this payment already in your balance of $X?" Yes saves the mark with `in_balance`, and the projection leaves the payment out. No counts it on that day, as before. The answer is kept only for a mark on the balance date, and a new balance amount or date clears it, because the answer was about the balance it replaces. Saving the same amount and date again, or only changing whether the day is complete, keeps it. The balance date is checked again as the mark is saved, so a balance changed meanwhile is not missed. Setup still starts each plan with its day not complete; its steps already ask for the next date of anything that came out today.

UI and UX polish before launch (owner decision, 2026-12-31). The whole team reviewed the website from screenshots. Polish and fixes are inside the freeze; the phone chart below is an exception.

- **Order:** first a safety net (screenshot baselines, automatic accessibility checks, a large-text check on web and phone), then one change per pull request: base style fixes and the logo, shared sizes and spacing for web and phone, text that grows with the person's text size with nothing under 12px, clearer headers and wording, tidier item rows and Settings, grouped quiet days in the list, a calendar that matches the rest of the app, and an easier phone-width dashboard.
- **Logo:** "$" on the website and the phone.
- **"Assumptions" becomes "How it works".** Decided as "Spending" on 2026-12-31; the owner changed it to "How it works" on 2027-01-01, because the page holds the rules the plan follows, not spending.
- **Text size:** the full change to sizes that follow the person's setting, done now, not only a 12px minimum.
- **A small 90-day chart on the phone app** (exception to the freeze).
- **"An estimate from your plan, not financial advice"** also appears on the what-if result and the suggestion card.
- **Paid early on the balance date:** when the paid day is the balance date and that day is not complete, the form asks whether the payment is already in the balance, so it is never counted twice.
- **Button font (owner decision, 2027-01-01):** Maya's recommendation. Website buttons switch to the sans font (`--sans`), like the phone app, in the text size step; headings and money amounts stay in Georgia. Button text sizes are set in rem, so they grow with the person's text size and are never under 12px (done in the text size step).

## Open Infrastructure Inputs

These require owner credentials or account decisions before implementation:

- Render account and service ownership
- Domain name, if a custom URL is desired
- Production and staging database plans
- Secret storage and rotation process
- Error tracking provider
- Uptime monitoring provider
- Apple/Google mobile distribution decision

## Review History

- Business review: Riley approved the focused portfolio-demo scope and deferred consumer-beta complexity.
- Technical review: Devon recommended Render and separate staging/production environments.
- Customer review: Casey required synthetic demo isolation, visible assumptions, and clear hypothetical recommendation language.
