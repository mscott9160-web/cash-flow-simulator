# Project Progress

**Project:** Cashflow Simulator  
**Owner:** MScott  
**Repository:** [github.com/mscott9160-web/cash-flow-simulator](https://github.com/mscott9160-web/cash-flow-simulator)  
**Development branch:** `test-com/development`  
**Stable branch:** `master`

## One-Line Summary

A daily cash-flow simulator that identifies negative-balance days and searches for one constrained bill-scheduling change that could improve them.

## Current Status

**Overall:** Core product complete; stable portfolio release published, public production planned on Render
**Last verified:** 2026-12-22
**Latest commit deployed to staging:** `ca6e153`
**Stable portfolio commit:** `e0b59db`

**Spreadsheet export (2026-12-21):** Owner-approved exception to the freeze. The API's XLSX export (`GET /api/v1/accounts/{id}/export.xlsx`) is built and tested. The website has "Export a spreadsheet" next to "Export a full copy (JSON)" in Settings, with browser tests in `tests/e2e/export.spec.ts`. The phone app's Settings has the same two options; each makes a real file (`cash-flow-plan-YYYY-MM-DD.xlsx` or the JSON copy) and opens the share sheet, or downloads it in a browser. It was merged in #62 on 2026-12-22 and is live on staging, where a real spreadsheet downloaded from the API. It is still not tried on a real phone.

**Projection calendar (2026-12-23):** Merged in #72 (2026-12-24). Owner-approved exception to the freeze. A "List | Calendar" switch beside the projected days on the website and phone; the list stays the default. Each day shows below zero, under the cushion, or OK, and any day opens its details. No backend change; see [DECISIONS.md](DECISIONS.md#approved-product-additions). Checked by the website and phone tests, a test that the two give the same answers, and the Android and iPhone tests in CI; the owner tried it on an iPhone.

**Owner feedback (2026-12-30):** On the phone, adding an item now starts on Bill, or on Income when added from the Income tab, matching the website (#85, merged 2026-12-31). "Pay a bill early" and the calendar options were approved; the calendar options merged in #86.

**Calendar options (2026-12-30):** Merged in #86 (2026-12-31). Owner-approved after trying the app. The switch beside the projected days becomes List · Week · Month on the website and phone (Month is the earlier Calendar; no Day view). Week shows seven rows from Sunday with each day's balance, status mark and every bill and pay by name; Week and Month have a Today button; each device remembers the last choice (`cashflow-days-view`) and a new device opens on List. No backend change.

**Paid early (2026-12-30):** Merged in #87 (2026-12-31). Owner-approved exception to the freeze. Week view rows also show the paid tag. In a day's details on the website and phone, each bill has an "I paid this early" button. It asks for the day it was paid, from today by default, no later than the day the payment is counted (its due date, the next working day for a fixed bill due on a weekend, or where a suggestion moved it) and at most 31 days early, and shows the server's reason when a date is refused. A marked payment moves to the day it was paid, or leaves the projection when the balance already includes it, and is tagged "Paid early (due Dec 28)", or "Paid" when paid on the due date. Marks are listed apart from suggested moves, as "Paid early, was due Dec 28", each with Undo. The spreadsheet's "Moved bills" sheet has a Type column, "Moved" or "Paid early". Projection events now carry their bill's id, so two bills with the same name are told apart. Every day in the list now opens its details, as in the calendar. New dates for a bill remove its paid-early marks that no longer match a payment, and the edit form warns about that before saving; suggested moves are kept as before. Checked by website tests in `tests/e2e/paid-early.spec.ts` and a test that the website and phone copies give the same answers (`tests/e2e/paid-early-table.spec.ts`). Not yet tried on a real phone.

**Paid early on the balance date (2026-12-31):** Owner-approved fix. A payment marked paid on the balance date, when that day is not marked complete, was taken off the balance even if the balance already included it. The website and phone form now ask "Is this payment already in your balance of $X?" with Yes or No. Yes leaves it out; No counts it on that day, as before. A new balance amount or date clears the answer; saving the same balance again, or only marking the day complete, keeps it. The JSON export and the spreadsheet's Type column say which marks are already in the balance. Database change: `overrides.in_balance`. Checked by backend tests in `backend/tests/test_paid_early.py` and website tests in `tests/e2e/paid-early.spec.ts` and `tests/e2e/paid-early-table.spec.ts`. Not yet tried on a real phone.

**Calendar fixes (2026-12-31):** From the team's UI review, on the website and phone. The Week and Month summaries now start "In the week shown:" or "In the month shown:", so "no days below zero" there no longer seems to argue with the first shortfall above. A first month with fewer than 7 projected days, or a first week with fewer than 4, opens on the next one, but only when the next has more days and the first has no day below zero or under the cushion; Today and the arrows still reach it. The blue and orange day numbers in a review screenshot were the screen's text smoothing, not the app; a test now checks that every date outside the plan has one color. No backend change.

**Reminders plan (2026-12-30):** Planning only, owner-approved. Phone reminders come first, then an "Add to calendar" file; deeper calendar sync is left for later. The owner chose the suggested answers to its four questions on 2026-12-31. Nothing is built yet. See [REMINDERS-PLAN.md](REMINDERS-PLAN.md).

**UI and UX polish (2026-12-31):** Owner-approved after a whole-team review. A safety net of screenshot and accessibility checks comes first, then one polish change per pull request; see [DECISIONS.md](DECISIONS.md). A small 90-day chart on the phone app was approved as an exception.

**UI safety net (2026-12-31):** Tests added before the approved UI polish, with no app change. Screenshot baselines (`tests/e2e/visual.spec.ts`) cover Projection, Bills and Settings at 1440, 390 and 320px wide, and Projection in the dark theme and in high contrast. axe checks every main tab in the light and dark themes against WCAG 2.2 AA (`tests/e2e/accessibility.spec.ts`). `tests/e2e/large-text.spec.ts` checks a 32px text size at 320px wide. The Android phone test also opens the plan with the phone's text at twice its size and keeps the pictures. Known issues are listed in each test with the polish item that fixes them. See [Screenshot baselines](#screenshot-baselines).

**Polish step 1, base styles and logo (2027-01-01):** The website's base style rules are no longer nested and `--sans` is set once, with no change to how the page looks. The website header and sign-in page now use the "$" mark, like the phone, and the website has a "$" favicon. Screen readers hear the app name, not the symbol.

**Polish step 2, shared sizes and spacing (2027-01-01):** Text sizes, spaces and corners now have names, set once for the website in `src/index.css` and for the phone in `mobile/theme.ts`, with the same names and values on both. The website names both fonts, `--sans` and `--serif`; the phone names only `fonts.serif`, because its other text uses the phone's own font; a test in `tests/e2e/themes.spec.ts` compares them. Nothing looks different: a size that is not on the new scales is still written out, for the step that redoes that part. Button font rules that did not apply yet were marked in `src/App.css`; step 3 turned them on and removed the marks.

**Polish step 3, text that follows the person's text size (2027-01-01):** Website text sizes are now in rem, so they grow with the browser or system text size, and nothing is under 12px, on the website or the phone; the 10px and 11px sizes are gone from both. Website buttons use the sans font, as the owner chose, with headings and amounts still in Georgia. The top tabs and main actions are 14px on the website, and the main buttons are 14 on the phone; smaller controls are 12. Spaces stay in px so large text keeps its room. At a 32px text size no tab scrolls sideways at 320px, 760px or 1024px wide, nor at 700px with a 24px text size, and `tests/e2e/large-text.spec.ts` guards these along with the 12px minimum. On the phone, a long tab name shrinks to fit its tab at a large text size, never below 12 points. The screenshot baselines were remade for this change.

**Polish step 4, clearer headers and wording (2027-01-01):** The Assumptions tab is now "How it works" on the website and the phone, as the owner chose on 2027-01-01 (first decided as "Spending"), because it shows the rules the plan follows. Each page has its own small label and a plain line under its title, setup is titled "Set up your plan", and Add item shows only on Projection, because the Income and Bills lists have their own add button. The suggestion card now ends with "An estimate from your plan, not financial advice.", like Safe to spend and the what-if result. "Synced from your account" is gone, since balances are typed in, and a confirmation message no longer follows the person to other tabs. Developer words such as "projection engine" and "deterministic stress amount" were replaced. The text-size check in `tests/e2e/themes.spec.ts` now compares numbers, so the minified production CSS (".875rem") passes, and it also runs against the production build. `tests/e2e/page-words.spec.ts` guards the new words; the screenshot baselines were remade and now include How it works.

**Polish step 5, item rows, Settings and moved dates (2027-01-01):** Income and Bills rows now read name, how often and date, then the amount, with Edit, Pause and Delete beside them, or under them on a narrow screen, on the website and the phone. "Can move" shows only on a bill that can move; "Date cannot move" and "Active" are gone from every row, and a paused item still says "Paused" in words. The "↗" mark is gone from Sign out. Settings has one Sign out, in the top bar; the page is split into Appearance, Your data, Sign out everywhere and Delete account, with the policy links last, and it no longer shows "Apply this change", which changes the plan, not the account. A payment that the weekend and holiday rule moved is tagged "Moved from Dec 26" in the list of days, its day's details say why ("Rent is due Dec 26, a weekend or holiday, so it is paid on the next business day."), and a line under the list gives the rule, matching `backend/core/projection.py`: a bill that cannot move is paid on the next business day, and money coming in arrives on the business day before. A payment is tagged only when it lands on exactly the business day the rule gives (the website and phone work it out the same way as `backend/core/business_days.py`) and is not marked paid early; a bill moved by a suggestion is not tagged, because it can move. (Until 2027-01-02 it also had to have no saved move from a suggestion, because such a move still counted after the bill was changed to "cannot move"; see Date rules above.) The How it works label is now "Good to know", so "rules" is not said twice, and the phone's heading is "When money comes in and bills are paid". `tests/e2e/page-words.spec.ts` and `tests/e2e/paid-early-table.spec.ts` guard these; the test plan's Rent is now due on a Saturday, and the screenshot baselines were remade.

**Date rules (2027-01-02):** Owner-approved fix. Money due on an observed New Year's Day that falls on December 31 (for example Friday, December 31, 2027, because January 1, 2028 is a Saturday) now comes in on the business day before, Thursday the 30th, and suggestions no longer pick that day; before, only that year's and the year before's holidays were checked. `backend/core/business_days.py` and the website and phone copies in `src/paidEarly.ts` and `mobile/paidEarly.ts` check the same way, and a one-off comparison of every day from 2020 to 2040 in both directions found no difference. A bill changed to "cannot move" is now counted on its own date even if a suggestion had moved it: the projection leaves out saved moves a bill can no longer make, changing a bill removes them, a one-time migration (`20270102_0010`) removes those saved before the fix, and the server refuses a move for a bill that cannot move, or outside a bill's window. Paid-early marks are kept. Because of this, a fixed bill on the rule's day is now always tagged "Moved from", unless it is marked paid early, which is never tagged that way, and the website and phone no longer look at saved moves to decide that. Known quirk, for past dates only: Juneteenth is counted as a holiday every year, including 2020, before it became a federal holiday in 2021, so a payment due on Friday, June 19, 2020 is treated as on a holiday. Checked by `backend/tests/test_date_rules.py` and `tests/e2e/paid-early-table.spec.ts`. See [DECISIONS.md](DECISIONS.md#recommendation-semantics).

**Polish step 6, quiet days grouped in the list (2027-01-02):** In the list of days on the website and the phone, two or more days in a row with no money in or out are one row, such as "Dec 19 to Dec 27 · No payments for 9 days · $940", which opens to show those days under it and closes again. A day is never put in a group when it has a payment (so every "Moved from" and "Paid early" tag stays in view), ends below zero or under the cushion, is today, or is the lowest day, of the whole plan or from today on. The balance on a group is the balance of every day in it: the server adds nothing to a day with no payment, and a group ends wherever the balance differs. On the website the row is a button that says whether it is open (`aria-expanded`). The website's list now writes a day month first, "Dec 19", as the rest of the app does, with no leading zero. Each row's name holds the words it shows in the same order, so a voice-control user can say what they see, with only the weekday added in front: "Saturday, Dec 19: No payments. $940", "Wednesday, Dec 30: Card payment -$400. -$160, below zero" and "Dec 19 to Dec 27: No payments for 9 days. $940". This fixes the known Label in Name issue the accessibility check had set aside for this step, and axe now also checks the list with every day shown and a group open. On the phone the group is a button with an expanded state, named "Saturday, December 19 to Sunday, December 27: No payments for 9 days. Balance $940.00". A day with nothing due says "No payments" everywhere, on the website and the phone: in the list, in a day's details, in the calendar's day names and in the week and month summaries, instead of "No scheduled events" or "no scheduled items". "View all days", the Week and Month views and opening any day work as before. The rules are in `src/quietDays.ts` and `mobile/quietDays.ts`, kept identical, and checked by `tests/e2e/quiet-days-table.spec.ts`; `tests/e2e/quiet-days.spec.ts` checks the website, including the keyboard, a 32px text size at 320px wide, the Week view and axe with a group open, and the Android and iPhone test opens and closes a group. The screenshot baselines were remade.

**Polish step 7, a calendar that matches the rest of the app (2027-01-02):** The Week and Month views now look like the list of days, on the website and the phone. On both, the calendar is part of the Upcoming days (phone: Projection days) section, under the same line as the list, instead of a rounded card of its own, and its Today button has square corners, like the other buttons. On the website the heading, the day names in a week and the balances are in Georgia, like the list's heading and balances; the Today button uses the sans font at 14px; the arrows are icons at 18px (main controls are 14px, and icons may be larger); the line under the heading is in the muted color, like the list's; and nothing is under 12px. A payment moved by the weekend and holiday rule has the list's "Moved from Dec 26" tag in a week row, and a month day with one shows "Moved"; both use the same rule as the list (`movedByRule`). Screen-reader names now start with what is on the screen, in the same order (WCAG Label in Name): a week row is "Mon, Dec 28: $240. Rent −$700, Moved from Dec 26. OK, 1 bill", and a month day says the amount as its cell shows it, then the exact amount when the cell rounds, then "Moved" if a payment moved: "Monday, December 28: $240, Moved, OK, 1 bill. Rent, Moved from Dec 26", "Monday, January 18: $1.6k ($1,640), OK, 1 income". At a 32px text size on a 320px screen the month's cells have less padding and the day numbers fit the cell (never under 12px), so none is cut off. On the phone the month title, the week's dates and balances and the month's amounts are in Georgia; the amounts and "Moved" never shrink below 12 points or get cut short with "…": a cell leaves them out when they would not fit its width at the phone's text size (they were allowed to shrink to half size), and the day numbers shrink to fit their cells down to 12 points, never below, at every text size up to iOS's largest. The quiet-days triangle on the website also shows in Safari before 17.4. No behavior or wording changed otherwise. `tests/e2e/calendar-style.spec.ts` checks the fonts, sizes, moved tag, large text, that no day number is cut off at 320px with 32px text, and runs axe (with Label in Name) on the Week and Month views in both themes; `tests/e2e/calendar-parity.spec.ts` checks that the website and phone name days the same way; `tests/e2e/phone-calendar-table.spec.ts` checks which amounts fit a cell on phones 360 to 411 points wide; and a new Android phone test (`mobile/e2e/big-amounts.yaml`) opens a month with $10.5k and −$1.6k on a phone 360 points wide at 1.15 times the text size. A new iPhone phone test (`mobile/e2e/largest-text-calendar.yaml`) opens a month at Accessibility Extra Extra Large text, where the day numbers shrink to fit down to 12 points at any text size instead of being cut short. The screenshot baselines did not change, since those pictures show the list.

**Sign-in safety (2026-12-25):** Each account now has a random sign-in key, so signing in again is required after a database restore (#76). Settings on the website and phone has a "Sign out everywhere" button that ends every sign-in to the account (#79). Release phone builds need a secure server address (#74). The website's security headers are set in `render.yaml` (#75).

**Hosted staging (2026-12-14):** Restored on a paid Render PostgreSQL database after an outage that began on 2026-09-24. `/health`, `/ready`, and the hosted E2E pass. Staging remains synthetic-only until every real-data gate is complete; see [OPERATIONS-DECISION.md](OPERATIONS-DECISION.md).

## Delivery Board

| Phase | Status | Evidence |
| --- | --- | --- |
| 1. Projection engine | Complete | Recurrence, holidays, settlement shifts, decimal balances, 407 backend tests |
| 2. FastAPI and persistence | Complete | Auth, ownership, CRUD, SQLite, Alembic, SQLAlchemy, PostgreSQL URL support |
| 3. Web product workflow | Complete | Login, setup, projection, item CRUD, pause/resume, optimizer, Apply/Undo |
| 4. Mobile product workflow | Complete | Expo SDK 57 development client, projection, item management, optimizer Apply/Undo |
| 5. Automated quality gates | Complete | Backend tests, Playwright E2E, web lint/build, mobile typecheck/Expo Doctor/export, and the real app on an iPhone simulator and an Android emulator |
| 6. Production persistence | Decided for current audience | PostgreSQL 18 backup/restore rehearsal passed locally; staging moved to paid Render PostgreSQL on 2026-12-14 and remains synthetic-only until every real-data gate is complete |
| 7. Production operations | Complete for current audience | Render + GitHub Actions monitoring, one API instance, 7-day log retention, one owner-assigned alert per problem with email delivery confirmed, daily hosted E2E, and a passed staging failure drill |
| 8. Public release | Planned | Render chosen for production; see the [production plan](PRODUCTION-PLAN.md) |

## Approved Release Audience

The current release is ready for:

- Portfolio demonstration.
- Recruiter and manager review.
- Synthetic staging users.
- Internal iOS testing.
- Stable `master` deployment.

The current release is not approved for real financial data or broad public production until the real-data gate in the [production plan](PRODUCTION-PLAN.md) is passed. The main items still open:

- Password reset and email verification.
- A separate production environment, closed to the public until it is reviewed. Invite-only sign-up is built and is the production default.
- Off-Render database backups. Point-in-time recovery is in place and rehearsed, but it does not survive deletion of the database.
- Alerts for elevated 5xx responses, authentication abuse, and failed backups, which the current Render plan does not offer.
- Final owner details for privacy, terms, support, and retention.
- Security and legal review.

Android real-phone testing and the store listings are needed before those apps are released, but do not block real data on the website and iPhone.

The executable team stories for these gates are tracked in [RELEASE-READINESS-BACKLOG.md](RELEASE-READINESS-BACKLOG.md). Product scope is otherwise frozen while this work is completed.

## Locked Release Decisions

- Hosting: Render Web Service, Static Site, and PostgreSQL.
- Audience: portfolio demo for recruiters and managers first.
- Data: the synthetic demo runs on staging until real data is stored, then moves to its own environment.
- Contract: US/USD, cents, US federal holidays, America/New_York, 90-day horizon.
- Recommendations: advisory hypothetical bill-date changes with explicit Apply/Undo.

See [docs/DECISIONS.md](DECISIONS.md) for the rationale, acceptance criteria, and remaining release blockers.

## Verified Quality Gates

- Backend: `407` tests passing, including auth abuse-limit coverage.
- Web: ESLint passing.
- Web: production build passing.
- Browser: Playwright critical workflow passing locally and enforced in GitHub Actions; separate staging mode targets the Render URLs with synthetic accounts and no local servers.
- Mobile: TypeScript passing.
- Mobile: Expo Doctor `21/21` checks passing.
- Mobile: web, iOS, and Android exports passing.
- Mobile: dates are chosen on a calendar, with typing still possible (merged in #61). The Android and iPhone tests pass in CI; it is not yet tried on a real phone.
- Mobile: EAS iOS staging build finished and physical-device acceptance passed on 2026-09-12, including authentication, projection, bill flexibility, optimizer Apply/Undo, Settings/export/delete, retry, and session persistence.
- Mobile: Android staging APK build finished on 2026-09-12; physical Android validation is deferred because no Android device/account is currently available.
- Database: fresh Alembic baseline migration passing.
- Operations: SQLite backup/restore smoke test passing; PostgreSQL backup/restore rehearsal runbook published.
- Dependencies: web, mobile, and Python audits report no known vulnerabilities as of 2026-12-14, with mobile still on Expo SDK 57.

## What Is Working

- Daily balance projection over 90 days.
- Updating the balance and its date later, without losing the plan.
- Web projection chart derived from the returned daily balances, including negative-day markers.
- Correct distinction between biweekly and semi-monthly recurrence.
- US weekend and federal holiday settlement rules.
- `FIXED`, `WINDOW`, and `FLEXIBLE` bill constraints.
- Variable bill high-end variance projection.
- Negative-day detection with event-level detail.
- Greedy constrained optimizer with explainable recommendations.
- Reversible hypothetical schedule overrides.
- Authenticated user ownership isolation.
- Web and iPhone development-client workflows using the same API.
- Web Assumptions view and mobile tab navigation expose the locked product contract in-product.

## Next Three Deliverables

1. Keep the stable portfolio deployment available for review and synthetic staging use.
2. Finalize privacy, terms, support, and retention details (Story 4). Stories 2 and 3 are complete.
3. Follow the [production plan](PRODUCTION-PLAN.md), starting with the domain, email, and account recovery.

## Staging Preparation Checkpoint

- Added `render.yaml` for separate `cash-flow-simulator-staging-api`, `cash-flow-simulator-staging-web`, and `cash-flow-simulator-staging-db` resources.
- The API is built from the existing Dockerfile; its Blueprint binds PostgreSQL `connectionString`, generates `AUTH_SECRET`, and sets `ENVIRONMENT=staging`.
- The static site runs `npm ci && npm run build`, publishes `dist`, and receives the staging API HTTPS origin through `VITE_API_URL`.
- `CORS_ORIGINS` is set to the default staging static-site origin. Service renames and custom domains require manually updating both URL values in Render.
- No Render credentials, database URLs, or secrets were added to the repository. The current deployed staging URLs were verified with the staging E2E workflow after commit `b648f46`.

## Staging E2E Verification

The local and staging browser workflows are intentionally separate:

```powershell
# Local: starts temporary API and Vite servers on alternate ports.
$env:E2E_BACKEND_PORT = '8100'
$env:E2E_FRONTEND_PORT = '5174'
npm run e2e

# Staging: does not start local servers and uses only synthetic data.
$env:STAGING_WEB_URL = 'https://cash-flow-simulator-staging-web.onrender.com'
$env:STAGING_API_URL = 'https://cash-flow-simulator-staging-api.onrender.com'
npm run e2e:staging
```

The staging run skips the tests that call `localOnly()` from `tests/e2e/start.ts`, which sign up only to check a feature, so it creates 6 accounts instead of 12; local and CI runs still run them (2026-12-31).

`STAGING_WEB_URL` is required. `STAGING_API_URL` is optional; when supplied, the staging config checks its public `/health` endpoint before running the browser workflow. Current Render URLs are the web origin `https://cash-flow-simulator-staging-web.onrender.com` and API origin `https://cash-flow-simulator-staging-api.onrender.com`.

## Screenshot Baselines

Fonts draw differently on Windows, macOS and Linux, so the screenshots in `tests/e2e/visual.spec.ts-snapshots/` are made and compared only on Linux in CI. On other computers those tests are skipped, so a local `npm run e2e` never fails because of them. CI never writes a missing baseline. The comparison is strict: a pixel counts as changed when its color moves by 2% or more, and at most 25 changed pixels pass. That catches one changed digit in an amount (about 70 pixels), a new accent color, darker muted text, a new border color, rounder buttons and a bolder heading. It does not catch a change that touches fewer than 25 pixels.

When a change is meant to look different:

1. Push the change. The CI run fails on the screens that changed, and its **screenshot-differences** artifact has the expected, actual and diff pictures. Check that only the intended screens changed.
2. In GitHub, open **Actions**, choose **CI**, then **Run workflow** on the branch with **update-baselines** ticked. Or run `gh workflow run ci.yml --ref <branch> -f update-baselines=true`.
3. Download the run's **screenshot-baselines** artifact, put its files in `tests/e2e/visual.spec.ts-snapshots/`, and commit them with the change, so the review shows the before and after.

On a Linux computer, `VISUAL_BASELINES=1 npx playwright test tests/e2e/visual.spec.ts` runs them locally; add `--update-snapshots` to make new ones, but commit only baselines made by CI.

The tests use made-up answers from `tests/e2e/uiPlan.ts` and a clock fixed on December 16, 2026, in UTC and US English, so the pictures do not change from day to day.

## Production Readiness Gaps

- Hosted PostgreSQL backup/restore rehearsal passed against a local PostgreSQL 18 restore target; Render point-in-time recovery was rehearsed on 2026-12-14.
- Operations decision: staging uses a paid Render database and remains synthetic-only; see [OPERATIONS-DECISION.md](OPERATIONS-DECISION.md).
- Monitoring decision: Render + GitHub Actions, one API instance, 7-day retention, no request bodies, owner-private-email alerts; see [OPERATIONS-INPUTS.md](OPERATIONS-INPUTS.md).
- The API is limited to one instance in `render.yaml`, because sign-in limits are kept in memory. Adding instances needs a shared limiter first.
- Simulators do not replace a real phone: real-device regression testing beyond the completed iOS staging acceptance pass.
- Account-level export and deletion workflow is implemented and covered by local and hosted E2E.
- Privacy, terms, retention, and support pages are written. They need the support email and effective date.
- Repository visibility decision.

## AWS Portfolio Deployment

A temporary copy of the app has been running on AWS since 2026-12-15, separate from Render staging, with synthetic data only. It passed the hosted E2E and will be deleted once the evidence is complete. See [the architecture, cost, results, and teardown steps](../infra/aws/README.md).

## Scope Guardrails

Intentionally excluded from v1: Plaid/bank sync, transaction categorization, net worth, debt payoff, investment forecasting, household collaboration, and AI-generated financial advice.

Recommendations are planning scenarios, not payment actions. Projections are estimates, not financial advice.

## How To Contribute Or Review

- `master` is the stable portfolio branch.
- `test-com/development` is the active implementation branch.
- Every development change should include focused validation and update this progress document when a phase changes.
- Use the GitHub issue templates for progress updates and blockers.
