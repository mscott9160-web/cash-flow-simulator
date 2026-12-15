# Operations Decision Record

## Update 2026-12-14: Paid Staging Database

**Decision owner:** MScott
**Status:** Provisioned; staging restored; recovery rehearsed; targets and procedure approved; Story 1 complete
**Supersedes:** the Free-plan database choice, and the deferral of paid recovery costs, in the 2026-09-13 decision below. The rest of that decision, including synthetic-only data, still applies.

Replace the Free staging database with the smallest paid Render PostgreSQL plan (`0.1c-256mb`, 1 GB storage, PostgreSQL 18).

**Why**

- The staging database was unavailable. The scheduled health check last passed on 2026-09-24 at 01:33 UTC and first failed at [06:59 UTC](https://github.com/mscott9160-web/cash-flow-simulator/actions/runs/35967202211).
- On 2026-12-14, `/health` returned 200, `/ready` returned 503, registration returned 500, and the hosted E2E failed at registration.
- The likely cause is Render's 30-day Free database expiry. The staging Blueprint was committed on 2026-08-24. The dashboard no longer listed the database on 2026-12-14, which is consistent with expiry but does not prove it.
- Render deletes expired Free databases after a 14-day grace period, so the previous synthetic data is presumed lost.

**Published Render terms, checked 2026-12-14**

- Price: $6/month plus $0.30/GB-month of storage ([pricing](https://render.com/pricing)).
- Point-in-time recovery window: 3 days on a Hobby workspace, 7 days on Pro or higher ([backups](https://render.com/docs/postgresql-backups)).
- Logical backups are kept for 7 days after creation. Downloaded copies follow the same limit.

**Provisioned configuration (Render dashboard, 2026-12-14)**

- Database: `cash-flow-simulator-staging-db`, plan `0.1c-256mb`, 1 GB, PostgreSQL 18.7, Oregon.
- Workspace: Hobby. Recovery window: 3 days. Recovery was still initializing right after creation and was used successfully at 16:55 UTC.
- API: Starter plan, one instance, Oregon.
- Blueprint: linked to `master`, Auto Sync off. `render.yaml` changes need a manual sync.

**Restoration (UTC, 2026-12-14)**

| Time | Event | Source |
| --- | --- | --- |
| About 16:23:23 | Blueprint sync approved | Dashboard operator |
| 16:23:57 | First API deploy failed before the database was available | GitHub deployment record |
| 16:24:11 | Database creation reported successful | GitHub deployment record |
| 16:24:38 | Second API deploy reported successful | GitHub deployment record |
| 16:24:47 | `/ready` first observed returning 200 | Dashboard operator |
| 16:28:27 | `/health` and `/ready` independently confirmed at 200 | Direct check |
| 16:28:44 | [Staging Health workflow](https://github.com/mscott9160-web/cash-flow-simulator/actions/runs/49335234591) started and passed | GitHub Actions |

The hosted E2E also passed, covering registration, projection, optimizer Apply/Undo, export, and account deletion.

At that point the dashboard showed both services on `6d7886e`, and the served web assets matched a local build of that commit. GitHub's deployment records label every staging deploy `682596c`. That label is stale: after the later deploy of `4631c1d`, the live API served an endpoint that exists only in that commit.

These times describe replacing a lost database with an empty one. They are not an RTO for recovering data.

**Recovery rehearsal (UTC, 2026-12-14)**

Passed. Render's point-in-time recovery created a separate database, `cash-flow-simulator-recovery-drill`, from synthetic staging data. The original database and services were not changed.

| Time | Event | Source |
| --- | --- | --- |
| 16:39:02 | Synthetic account saved with two bills; baseline export kept | Test script |
| 16:41:00 | Restore point | Render recovery form |
| 16:43:02 | One bill deleted and a different bill added | Test script |
| 16:55:33 | Recovery started | Dashboard operator |
| 16:57:49 to 17:00:15 | Copy became available within this range | Dashboard operator |
| 17:05:54 | Restored data verified through the API | Test script |

- The restored account's export matched the baseline exactly and contained neither later change.
- Staging still held the later changes afterward.
- A local copy of the API started against the restored database, and login and the 90-day projection worked.

**Measured recovery**

- Time to an available database: under 5 minutes.
- Time to verified data: 10 minutes 21 seconds, including manual steps.
- Recovery point: changes saved about two minutes before the restore point were kept, and changes made about two minutes after it were excluded. Render does not allow restoring to a time within the last 10 minutes.

**Limits of this result**

- The database was about 17 minutes old at the restore point and nearly empty. Larger databases may take longer.
- Pointing the hosted API at a restored database was not rehearsed, so the measured time excludes that step.
- Recovery is possible only for the last 3 days on the Hobby plan.

**Approved by the owner, 2026-12-14**

- **RPO: 15 minutes.** Render cannot restore to a time within the last 10 minutes.
- **RTO: 1 hour**, measured from starting recovery. Time to notice an outage is not included.
- **Recovery access:** the owner (MScott) only, with two-factor sign-in on the Render account. The owner reported enabling it on 2026-12-14.
- **Procedure:** [Render point-in-time recovery](POSTGRES-BACKUP-RESTORE-REHEARSAL.md#render-point-in-time-recovery).

**After data loss or corruption:** while the database instance still exists, the owner restores a copy from the last 3 days, verifies it, and points the API at it. Older data cannot be restored this way, so these targets depend on the Story 2 alerts reaching the owner in time.

**After the database instance is deleted:** point-in-time recovery is not available, because [Render keeps no backups of a deleted instance](https://render.com/docs/postgresql-creating-connecting#deleting-your-database). The only recovery is a logical backup downloaded beforehand. Without one, the data is lost and staging is rebuilt empty, as it was on 2026-12-14. The RPO and RTO above do not cover this case. Regular off-Render backups are needed before real data is accepted.

**Logical backup (2026-12-14)**

- The owner created an export in Render at 17:31 UTC and downloaded it. Size: 3,439 bytes.
- SHA-256: `EED2D5499160F0F78005F4F3F531969F17B493C070D525D985768AF32C6352AB`
- It restored without errors into a disposable local PostgreSQL 18 database at Alembic revision `20260816_0001`: 6 users, 0 accounts, 0 items, 0 overrides. Every email address was a synthetic `example.com` address.
- The file is kept privately by the owner, not in this repository, and is due for deletion by 2026-12-21. No checksum was recorded for the September rehearsal.

**Cleanup and access (2026-12-14)**

- The owner reported deleting the temporary recovery copy and removing the `0.0.0.0/0` rule from `cash-flow-simulator-staging-db`. `render.yaml` now sets an empty allow list so a rebuilt database also starts closed to outside connections.
- At 17:18 UTC, after that change, `/health`, `/ready`, and the hosted E2E passed.
- The synthetic drill account and its login were deleted at 18:02 UTC, after the account deletion fix (#4, #5) was deployed.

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
- Retention: 7 days for logs and error events. Alert history is kept as GitHub issues, which contain no user data (updated 2026-12-14).
- User-data retention, approved by the owner on 2026-12-14: accounts unused for 365 days are deleted, deleted data leaves automatic backups within 3 days, and support replies within 5 business days. Manual backup files follow the 7-day limit above. See [DATA-RETENTION.md](DATA-RETENTION.md).
- Capture policy: no request-body capture; do not retain passwords, bearer tokens, database URLs, email addresses, financial amounts, or export payloads.
- API scale: one instance, set in `render.yaml` (owner decision, 2026-12-14). The auth limiter is process-local and not approved for horizontal scaling. It identifies visitors by `CF-Connecting-IP`, because the API's direct connection comes from Render's proxy. On 2026-12-14, staging rejected a request that supplied its own value for that header with a 403.

On 2026-12-14 the owner reported setting Render notifications to email, failures only. Alert delivery and the staging failure drill are recorded in [OBSERVABILITY.md](OBSERVABILITY.md). Render's own failure emails have not been tested.
