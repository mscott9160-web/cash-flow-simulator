# Operations Decision Record

## Update 2026-12-14: Paid Staging Database

**Decision owner:** MScott
**Status:** Selected; not yet provisioned or verified
**Supersedes:** the Free-plan database choice, and the deferral of paid recovery costs, in the 2026-09-13 decision below. The rest of that decision, including synthetic-only data, still applies.

Replace the Free staging database with the smallest paid Render PostgreSQL plan (`0.1c-256mb`, 1 GB storage, PostgreSQL 18).

**Why**

- The staging database is unavailable. The scheduled health check last passed on 2026-09-24 at 01:33 UTC and first failed at [06:59 UTC](https://github.com/mscott9160-web/cash-flow-simulator/actions/runs/35967202211).
- On 2026-12-14, `/health` returned 200, `/ready` returned 503, registration returned 500, and the hosted E2E failed at registration.
- The likely cause is Render's 30-day Free database expiry. The staging Blueprint was committed on 2026-08-24. This has not been confirmed in the Render dashboard.
- Render deletes expired Free databases after a 14-day grace period, so the previous synthetic data is presumed lost.

**Published Render terms, checked 2026-12-14**

- Price: $6/month plus $0.30/GB-month of storage ([pricing](https://render.com/pricing)).
- Point-in-time recovery window: 3 days on a Hobby workspace, 7 days on Pro or higher ([backups](https://render.com/docs/postgresql-backups)).
- Logical backups are kept for 7 days after creation.

**To record after provisioning**

- Workspace plan and actual recovery window.
- Region, database version, and access owners.
- RPO and RTO, measured by a recovery rehearsal rather than taken from published terms.

## Original Decision (2026-09-13)

**Decision date:** 2026-09-13
**Decision owner:** MScott
**Applies to:** Stable portfolio release and synthetic Render staging

## Decision

Keep the current Render PostgreSQL staging environment synthetic-only until a paid or otherwise approved Render plan with managed backup retention and point-in-time recovery is selected and verified.

Do not accept real financial data in the current environment.

## Evidence

- A PostgreSQL 18 logical backup was created from the Render staging database.
- The backup restored successfully into a disposable local PostgreSQL 18 target.
- Restored counts matched the rehearsal dataset: 10 users, 8 accounts, 12 items, and 2 overrides.
- Alembic reported revision `20260816_0001 (head)` and `upgrade head` was a no-op.
- The restored application returned `/health` and `/ready` with HTTP 200.
- Render exposed a Free-plan limitation: a second active free database could not be created, and managed recovery capability was not verifiable from the Recovery page.

## Recovery Targets

The local rehearsal demonstrates logical backup and restore, but it does not establish Render-managed recovery guarantees.

Before real-data use, record:

- Backup retention period.
- Point-in-time recovery availability.
- Recovery point objective (RPO).
- Recovery time objective (RTO).
- Backup access owner.
- Restore approval and rollback procedure.

## Consequences

- Portfolio demonstrations and synthetic staging remain approved.
- Internal iOS testing remains approved with fictional data.
- Real financial data and broad public production remain blocked.
- The team can defer paid Render recovery costs until there is a clear need for real-data testing or public production.

## Monitoring Decisions

- Provider: Render health checks plus the repository's scheduled GitHub Actions staging health workflow.
- Alert destination: the owner's private email configured in the provider account; the address is not stored in Git.
- Retention: 7 days for logs, error events, and alert history.
- Capture policy: no request-body capture; do not retain passwords, bearer tokens, database URLs, email addresses, financial amounts, or export payloads.
- API scale: one instance. The current process-local auth limiter is not approved for horizontal scaling.

Render notification toggles, email routing, retention controls, and the staging failure drill remain manual dashboard actions.
