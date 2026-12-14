# Observability and Alerting Runbook

**Status:** Repository configuration complete for synthetic staging; provider notification setup and failure drill remain.
**Last updated:** 2026-12-14

## Service Checks

Monitor both public API endpoints from outside the Render network:

- `GET /health` confirms the process is responding.
- `GET /ready` confirms the database connection is usable.

Expected response: HTTP `200` with `{"status":"ok"}` or `{"status":"ready"}`. Each check is retried for about two minutes before it alerts. Keep the two checks separate so a live process with an unavailable database is visible.

## Alert Coverage

Every alert below is owned by MScott and is meant to reach the owner's private email. Delivery has not been proven yet; see the failure drill.

| Problem | Detected by | Alert |
| --- | --- | --- |
| API down, database unavailable, or web origin down | Staging Health workflow, every 30 minutes | GitHub issue `staging-health` |
| Registration, sign-in, projection, optimizer, export, or deletion broken | Staging E2E workflow, daily | GitHub issue `staging-e2e` |
| Failed deploy, including a failed migration or container startup | Render | Render failure email |
| API process unhealthy | Render, using `/health` | Render failure email |

Each workflow keeps one open issue per problem. It opens and assigns the issue on the first failure, stays quiet while the problem continues, and closes the issue with a comment on recovery. The repository is public, so issues must never contain secrets or user data.

**Not covered on the current plan**

- **Elevated 5xx rate and authentication abuse.** Render documents no alert on error rate or log patterns. The daily E2E catches broken workflows, and the API limits repeated sign-in attempts, but neither raises an alert about unusual traffic.
- **Database and backup events.** Render documents no notification for these. The health workflow detects an unavailable database, not a failed backup.

These gaps need a decision before real data is accepted.

**If the checks stop running, nothing alerts.** GitHub can delay scheduled runs, and it [disables schedules in public repositories](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows) after 60 days without repository activity. Once a month, confirm that Staging Health has run in the past day. Re-enable it with `gh workflow enable "Staging Health"` if needed.

## Responding to a Staging Alert

1. Open the workflow run linked in the issue to see which check failed.
2. If `/ready` fails but `/health` passes, the database is the problem. Check its status in Render. If data is lost or damaged, follow [Render point-in-time recovery](POSTGRES-BACKUP-RESTORE-REHEARSAL.md#render-point-in-time-recovery). **Recovery reaches back only 3 days.**
3. If `/health` fails, check the API's latest deploy and logs in Render. Roll back the deploy if it caused the failure.
4. If only the web origin fails, check the static site's latest deploy.
5. If only the E2E fails, run `npm run e2e:staging` locally to find the failing step.
6. Run the workflow by hand from the Actions tab after fixing it. A pass closes the issue.

## Request Correlation and Redaction

The API emits an `X-Request-ID` response header and logs method, path, status, duration, and request ID. Monitoring must retain these fields so a user-visible error can be traced without storing account payloads.

Never forward passwords, bearer tokens, database URLs, request bodies, financial amounts, email addresses, or exported account data to an observability provider. Review provider default request logging and disable body capture.

## Retention and Access

Render keeps logs and metrics for [7 days on the Hobby plan](https://render.com/docs/logging), which matches the selected retention. GitHub issues stay until deleted, so they must contain no user data. Restrict access to operators who need it, enable MFA on the provider account, and document who receives alerts.

## Staging Failure Drill

Use synthetic staging data only:

1. Confirm `/health` and `/ready` are green.
2. Temporarily make a disposable staging check fail or pause the API service through the provider dashboard.
3. Verify the uptime alert fires and reaches the named owner.
4. Restore the service and verify recovery notification.
5. Record timestamps, alert delivery, response time, and any false positives.
6. Remove temporary monitors or test routing after the drill.

Do not induce failures in a production database or expose credentials in monitor definitions.

## Render Configuration Inputs

Render dashboard access is required to configure log retention, service notifications, database backup alerts, uptime monitoring, and team access. These settings are intentionally not encoded in `render.yaml` because provider credentials, recipients, and retention choices are owner-controlled inputs.

## Selected Current Posture

- Render plus GitHub Actions scheduled health checks.
- One API instance.
- Owner private email as the alert destination.
- Seven-day retention.
- No request-body capture.

This posture is sufficient for the approved portfolio and synthetic-staging audience. It is not a substitute for public-production monitoring ownership.
