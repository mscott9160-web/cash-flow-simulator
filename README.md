# Cashflow Simulator

Daily cash-flow projection for people who have enough money across the month but still risk going negative on a specific day.

[![CI](https://github.com/mscott9160-web/cash-flow-simulator/actions/workflows/ci.yml/badge.svg)](https://github.com/mscott9160-web/cash-flow-simulator/actions/workflows/ci.yml) [![Development](https://img.shields.io/badge/development-test--com%2Fdevelopment-38654C)](https://github.com/mscott9160-web/cash-flow-simulator/tree/test-com/development) [![Stable](https://img.shields.io/badge/stable-master-20251F)](https://github.com/mscott9160-web/cash-flow-simulator/tree/master)

**Progress:** [View the portfolio progress board](docs/PROGRESS.md) · [Read the release decisions](docs/DECISIONS.md) · [Read the issue log](docs/ISSUE-LOG.md)

> Given what you make and what you owe, show which days go negative and what single scheduling change could improve them.

![Opening the sample plan, seeing three negative days, then applying and undoing the recommended bill move](docs/images/demo.gif)

**Try it:** open the [live demo](https://cash-flow-simulator-staging-web.onrender.com) and choose **Try with sample data**. No sign-up is needed, and the income and bills are made up.

| A shortfall before payday | After moving one bill |
| --- | --- |
| ![Projection with a low point of -$475 and three negative days](docs/images/projection.png) | ![The same plan with a low point of $85 and no negative days](docs/images/after-apply.png) |

## Why This Project

Monthly budgets hide timing risk. Cashflow models the account balance day by day, applies real settlement behavior, and searches only the obligations that are actually movable. A mortgage should never appear as an optimizer suggestion just because moving it would improve a chart.

## What It Does

- Projects daily balances over a 90-day horizon.
- Distinguishes biweekly pay from semi-monthly pay.
- Shifts income and bill posting dates around weekends and US federal holidays.
- Models bills as `FIXED`, `WINDOW`, or `FLEXIBLE`.
- Projects variable bills at a clearly labeled high-end variance.
- Finds negative days and the events behind them.
- Searches valid business-day candidates and returns an explainable single-change recommendation.
- Lets people apply a suggested bill move to their plan and undo it.
- Works through both a React web client and an Expo mobile client.

## Stack

| Layer | Technology |
| --- | --- |
| Web | React 19, Vite, TypeScript |
| Mobile | Expo SDK 57, React Native 0.86 |
| API | Python, FastAPI, Pydantic |
| Domain | Pure Python projection and optimizer engine |
| Storage | SQLite locally, Alembic migrations, PostgreSQL-ready architecture |
| Quality | Pytest, Playwright, ESLint, TypeScript, Expo Doctor |

## Architecture

```text
web (React/Vite) -------\
                         +-- FastAPI /api/v1 -- SQLite/PostgreSQL
mobile (Expo) ----------/          |
                                    +-- backend/core
                                        recurrence
                                        business-day policy
                                        projection fold
                                        constrained optimizer
```

The projection engine has no FastAPI imports or database dependencies. Both clients consume the same API contract; projection rules are not duplicated in JavaScript. Safe to spend and What if I buy this? are worked out in each app from the projection it already loaded, in `safeToSpend.ts` and `whatIf.ts`. One test checks that both copies are the same.

## Run The Web App

From the repository root, install the backend dependencies once:

```powershell
python -m pip install -r backend/requirements.txt
```

`requirements.txt` has the exact version and hashes of every package, for CI and the container too. To change one, edit `backend/requirements.in`, then run this in `backend` with [uv](https://docs.astral.sh/uv/) and commit both files. `requirements-audit.txt`, for the CI audit, works the same way.

```powershell
uv pip compile --universal --generate-hashes --python-version 3.12 --output-file requirements.txt requirements.in
```

Start the API in one terminal:

```powershell
$env:AUTH_SECRET = 'local-development-auth-secret-32-bytes'
$env:DATABASE_PATH = Join-Path $PWD 'cashflow-local.sqlite'
$env:CORS_ORIGINS = 'http://localhost:5173'
$env:ENVIRONMENT = 'development'
python -m uvicorn backend.api:app --host localhost --port 8000 --no-access-log --ws none
```

Start the web client in another:

```powershell
$env:VITE_API_URL = 'http://localhost:8000'
npm install
npm run dev -- --host localhost --port 5173
```

Open `http://localhost:5173`.

## Run The Mobile App

The mobile app uses an Expo development build, matching the working Fade Society setup. It is not intended to run in an older public Expo Go binary.

```powershell
cd mobile
npm install
$env:EXPO_PUBLIC_API_URL = 'http://192.168.1.183:8000'
npx expo start --dev-client --lan
```

For a physical device, use the computer's LAN address and keep the phone and computer on the same Wi-Fi network. See [mobile/README.md](mobile/README.md) for EAS development-build setup.

## Verification

```powershell
# Web
npm run lint
npm run build

# Backend
python -m pytest backend/tests

# Browser workflow
npx playwright install chromium
npm run e2e

# External staging browser workflow (does not start local servers)
$env:STAGING_WEB_URL = 'https://cash-flow-simulator-staging-web.onrender.com'
$env:STAGING_API_URL = 'https://cash-flow-simulator-staging-api.onrender.com'
npm run e2e:staging

# Mobile
cd mobile
npm run typecheck
npx expo-doctor
npm run export
```

Screenshot baselines are compared on Linux in CI only, and are skipped elsewhere. The check is strict, so any visible change to color, size, shape or text on those screens fails it. To update them after an intended visual change, see [Screenshot baselines](docs/PROGRESS.md#screenshot-baselines).

CI runs these checks on every pull request, except the hosted staging check, which is scheduled daily. [docs/PROGRESS.md](docs/PROGRESS.md) has the latest results.

Staging E2E requires `STAGING_WEB_URL` and optionally accepts `STAGING_API_URL` for a public `/health` check. Each run registers and logs in with a unique synthetic `example.com` account, then uses fictional bill and income values. Never enter real credentials or financial data. The current Render staging URLs are `https://cash-flow-simulator-staging-web.onrender.com` (web) and `https://cash-flow-simulator-staging-api.onrender.com` (API).

## API Surface

- `POST /api/v1/auth/register`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/demo` (creates a private sample plan, deleted after 24 hours)
- Auth registration, login, and sample-plan creation apply configurable per-IP rate limits through `AUTH_RATE_LIMIT_MAX_ATTEMPTS` and `AUTH_RATE_LIMIT_WINDOW_SECONDS`. Behind a proxy, set `CLIENT_IP_HEADER` to the header that carries the visitor's address, or every visitor shares one limit. Only use a header that the proxy sets itself and clients cannot forge.
- Sign-in is also limited to 50 wrong passwords an hour for each email address, from all networks together, and 40 from one home connection (an IPv4 address or an IPv6 /56). Past that, the right password still works on a network where the person has signed up, signed in, or reset their password since the last restart. A password reset makes the current network the only one of those. Someone who controls several connections can still use up the 50.
- New passwords are checked against a list of common ones in `backend/common-passwords.txt.gz` ([source and license](backend/THIRD-PARTY-NOTICES.txt)). Existing passwords keep working.
- All of these limits are kept in memory, so a restart clears them.
- Account, income, and bill CRUD under `/api/v1/accounts`
- `GET /api/v1/users/me` (the number of the person's newest plan, or null)
- `GET /api/v1/accounts/{account_id}` (balance, balance date, `day_complete`, and cushion)
- `PUT /api/v1/accounts/{account_id}` (new balance and balance date; the cushion stays). Optional `day_complete`, also accepted when creating an account, says the balance already includes everything paid on its date. It is false when left out.
- `PUT /api/v1/accounts/{account_id}/cushion` (the least the person wants left in the account, $0 or more)
- `GET /api/v1/accounts/{account_id}/export` (the login email, which is null for a sample plan, and one plan)
- `DELETE /api/v1/accounts/{account_id}` (authenticated account-level cascade delete)
- `GET /api/v1/accounts/{account_id}/projection`
- `GET /api/v1/accounts/{account_id}/optimization`
- Reversible override create/list/delete endpoints. A bill cannot be moved onto a balance date that is complete, or moved at all if the balance already includes it.
- Limits: 64 KB per request, 20 plans per person, 100 incomes and bills and 500 moved bills per plan, dates from 1900 to 2100, amounts in cents, 90 days per projection, 30 optimizations a minute per person, and 240 calculations a minute per network, which run one at a time
- Public `GET /health` and `GET /ready`

## Persistence And Operations

The API reads `DATABASE_URL`, `DATABASE_PATH`, `CORS_ORIGINS`, `AUTH_SECRET`, and `ENVIRONMENT`. `DATABASE_URL` takes precedence and accepts SQLAlchemy URLs such as `postgresql+psycopg://user:password@host/database`; when it is unset, local SQLite uses `DATABASE_PATH` or `cashflow.db`. `ENVIRONMENT` must be `development` (the default), `staging`, `aws-demo`, `production`, or `prod`; any other value stops startup. Everything except `development` requires a private `AUTH_SECRET` of at least 32 characters, and `RESEND_API_KEY` is refused in `development`. Requests receive an `X-Request-ID`; logs contain request metadata only, not credentials or financial payloads.

The default compose setup remains SQLite. To start the optional local PostgreSQL service, run `docker compose --profile postgres up postgres`, then point the backend at its URL, for example `DATABASE_URL=postgresql+psycopg://cashflow:cashflow-local-only@localhost:5432/cashflow`. Run `alembic upgrade head` against the selected database before starting a production deployment. Alembic uses the same `DATABASE_URL` precedence as the API.

The container runs as a normal user named `app`. If its data volume was created by an earlier version, give that user the files once, then start as usual:

```powershell
docker compose build backend
docker compose run --rm --user root backend chown -R app /data
```

SQLite backup and restore utilities are in `scripts/backup_sqlite.py` and `scripts/restore_sqlite.py`. Stop the API before restoring a live database.

For PostgreSQL backup and restore practice, follow [docs/POSTGRES-BACKUP-RESTORE-REHEARSAL.md](docs/POSTGRES-BACKUP-RESTORE-REHEARSAL.md). It uses a disposable restore database and identifies the Render dashboard checks that cannot be automated from this repository.

Policy and support drafts are collected in [docs/PRIVACY.md](docs/PRIVACY.md), [docs/TERMS.md](docs/TERMS.md), [docs/DATA-RETENTION.md](docs/DATA-RETENTION.md), and [docs/SUPPORT.md](docs/SUPPORT.md). They require owner review and real contact/provider details before invited real-data testing.

The monitoring and alerting requirements are documented in [docs/OBSERVABILITY.md](docs/OBSERVABILITY.md). Alert delivery and a staging failure drill were verified on 2026-12-14.

The current backup/PITR posture is documented in [docs/OPERATIONS-DECISION.md](docs/OPERATIONS-DECISION.md): staging remains synthetic-only until managed recovery is approved and verified.

The remaining provider and owner choices are listed with recommended defaults in [docs/OPERATIONS-INPUTS.md](docs/OPERATIONS-INPUTS.md).

Step-by-step actions for Render notifications, the synthetic failure drill, policy completion, deferred Android validation, and future TestFlight work are in [docs/PROVIDER-EXECUTION-CHECKLIST.md](docs/PROVIDER-EXECUTION-CHECKLIST.md).

GitHub Actions also runs a scheduled staging smoke check for the API liveness/readiness endpoints and web origin. It is set for every 30 minutes, but GitHub can delay or skip scheduled runs. Since December 17, 2026 it has run only about five times a day. It can be started manually from the Actions tab with the `Staging Health` workflow.

## Account Email

Password reset and sign-up emails are sent through [Resend](https://resend.com). Set `RESEND_API_KEY`, `EMAIL_FROM`, and `WEB_URL` on the API. Without them, asking for a reset returns a "not available yet" message.

Links in these emails work for 6 hours. In any 6 hours, the API sends each address at most 2 password reset emails and 2 sign-up emails, so someone who is held back still has a link that works. All `name+tag@` versions of an address share another 2 of each kind, so they can hold back each other but never `name@`. Up to 3 times a day, an address can ask again early after completing a reset, and after a send that may have failed. In any 24 hours it sends at most 90 emails in total, of which 60 can be for sign-up, to stay within the provider's free plan. The response is the same when an email is held back. The log says `limit for one address` or, for the totals, `daily limit for the whole service`. If you change email plans, change the numbers in `backend/api.py`.

Set `VERIFY_EMAIL` to `true` to require a working address for new accounts. People then enter only their email, and the link they receive lets them choose a password. The account is created at that point. Accounts that already exist are not affected. It is off by default, and needs an email service.

### Who Can Sign Up

| Setting | Values | Default |
| --- | --- | --- |
| `SIGN_UP` | `open`, or `invited` to accept only the addresses in `INVITED_EMAILS` | `invited` when `ENVIRONMENT=production`, otherwise `open` |
| `INVITED_EMAILS` | Addresses separated by commas or line breaks | Empty, so nobody new can join |
| `SAMPLE_DATA` | `true` or `false`: whether visitors can open the sample plan | `false` when `ENVIRONMENT=production`, otherwise `true` |

`SIGN_UP=invited` needs `VERIFY_EMAIL=true`, so that only the person who reads an invited address can use it. Someone who was not invited sees the same message as everyone else, and no email is sent. Taking an address off the list stops a new account, including from a link already sent, but does not affect an account that already exists.

Invited addresses are personal data. Keep the list in the hosting provider's settings, never in the repository.

### Local Development

Set `EMAIL_OUTBOX` to a file path instead of the Resend settings. Emails are added to that file, including working links, so the API refuses this setting outside development.

## Deploy Staging To Render

The locked hosting decision is represented by [render.yaml](render.yaml). It defines separate staging services for the Dockerized FastAPI API, a Render static web service for the Vite site, and PostgreSQL. It contains no credentials or committed secrets.

1. Create or select the Render team that owns staging, then choose **New > Blueprint** and connect this repository on the `master` branch. Applying it starts billing: the staging database uses a paid plan, and the API service sets no `plan`, so Render creates a new one on its paid default and leaves an existing one on its current plan. By default, Render also applies later `render.yaml` changes automatically when they reach the linked branch.
2. Review the services from `render.yaml` and apply the Blueprint. Render supplies the API `DATABASE_URL` from the staging database and generates `AUTH_SECRET`.
3. Before inviting testers, confirm the API service has `ENVIRONMENT=staging` and that its health check is `GET /health`.
4. The API container runs `alembic upgrade head` each time it starts, so a new database is migrated by the first API deploy that uses it. To run a migration by hand instead, use a trusted local shell and the connection string copied from Render:

    ```powershell
    $env:DATABASE_URL = 'postgresql+psycopg://<user>:<password>@<host>/<database>'
    python -m alembic upgrade head
    ```

5. Verify the static site's `VITE_API_URL` points to the API's HTTPS origin and the API's `CORS_ORIGINS` contains the static site's HTTPS origin. These values are set to the default staging `onrender.com` URLs in `render.yaml`.

Render-specific manual configuration: replace both URL values if a service is renamed or a custom domain is added. Keep `CORS_ORIGINS` as a comma-separated list of complete origins, with no trailing path. Configure Render-managed backups, log retention, alerting, and access permissions in the dashboard; those operational settings are intentionally not encoded here. Do not paste database URLs or generated secrets into the repository.

## Scope Boundary

This is a focused cash-flow planning tool. Bank syncing, Plaid, categorization, net worth, debt payoff, investment forecasting, and AI-generated financial advice are intentionally outside v1.

Projections are estimates, not financial advice. Users should verify actual posting dates and account balances with their financial institution.

## Project Status

The stable `master` release is ready for portfolio demonstration, recruiter/manager review, synthetic staging users, internal iOS testing, and stable deployment. It is not approved for real financial data or broad public production until the gates in the [production plan](docs/PRODUCTION-PLAN.md) are passed.

The broader-production work is tracked as executable stories in [docs/RELEASE-READINESS-BACKLOG.md](docs/RELEASE-READINESS-BACKLOG.md). Password reset, email verification, and app store releases are approved. The rest of the product scope is frozen; do not add new financial-product features.
