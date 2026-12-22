# Observability and Alerting Runbook

**Status:** Repository configuration complete for synthetic staging; GitHub alerts tested on 2026-12-14; failure drill passed the same day.
**Last updated:** 2026-12-19

## Service Checks

Monitor both public API endpoints from outside the Render network:

- `GET /health` confirms the process is responding.
- `GET /ready` confirms the database connection is usable.

Expected response: HTTP `200` with `{"status":"ok"}` or `{"status":"ready"}`. Each check is retried for about two minutes before it alerts. Keep the two checks separate so a live process with an unavailable database is visible.

## Alert Coverage

Every alert below is owned by MScott and is meant to reach the owner's private email. On 2026-12-14 a test alert created [issue #8](https://github.com/mscott9160-web/cash-flow-simulator/issues/8) at 18:28 UTC, and it closed at 18:34 UTC. The owner confirmed receiving both the alert and recovery emails. Render emails have not been tested.

| Problem | Detected by | Alert |
| --- | --- | --- |
| API down, database unavailable, or web origin down | Staging Health workflow, set for every 30 minutes (see the note below) | GitHub issue `staging-health` |
| Registration, sign-in, projection, optimizer, export, or deletion broken | Staging E2E workflow, daily | GitHub issue `staging-e2e` |
| Failed deploy, including a failed migration or container startup | Render | Render failure email |
| API process unhealthy | Render, using `/health` | Render failure email |

Each workflow keeps one open issue per problem. It opens and assigns the issue on the first failure, comments when the list of failing checks changes or the problem has lasted another day, and closes the issue with a comment on recovery. A workflow run can be green while staging is down, so check for an open issue, not the run color. A red run means the check or the alert itself broke. During the September to December 2026 outage the owner received an email for every failed run, and the volume hid the problem. The repository is public, so issues must never contain secrets or user data.

**The health check does not run every 30 minutes.** It ran about 48 times a day from October 17 to December 16, 2026. Before October 16, and again since December 17, it ran only about five times a day, with gaps of up to just over 7 hours in December. The workflow had not changed when the December drop began. GitHub says it can [delay or drop scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) when it is busy. Until a separate monitor is added, an outage can go unnoticed for hours.

**Not covered on the current plan**

- **Elevated 5xx rate and authentication abuse.** Render documents no alert on error rate or log patterns. The daily E2E catches broken workflows, and the API limits repeated sign-in attempts, but neither raises an alert about unusual traffic.
- **Database and backup events.** Render documents no notification for these. The health workflow detects an unavailable database, not a failed backup.

On 2026-12-14 the owner accepted these gaps while staging holds only synthetic data. They need a new decision before real data is accepted.

**If the checks stop running, nothing alerts.** GitHub can delay scheduled runs, and it [disables schedules in public repositories](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows) after 60 days without repository activity. Once a month, confirm that Staging Health has run in the past day. Re-enable it with `gh workflow enable "Staging Health"` if needed.

## Responding to a Staging Alert

1. Open the workflow run linked in the issue to see which check failed.
2. If `/ready` fails but `/health` passes, the database is the problem. Check its status in Render. If data is lost or damaged, follow [Render point-in-time recovery](POSTGRES-BACKUP-RESTORE-REHEARSAL.md#render-point-in-time-recovery). **Recovery reaches back only 3 days.**
3. If `/health` fails, check the API's latest deploy and logs in Render. Roll back the deploy if it caused the failure, unless it added a file in `alembic/versions`: the previous version cannot start against a newer database. In that case, revert the faulty code in a new PR and keep the migration file.
4. If only the web origin fails, check the static site's latest deploy.
5. If only the E2E fails, download the `staging-e2e-failure-1` artifact from the bottom of the run's summary page (the number is the run attempt). It is kept for 7 days. For each failed attempt of a test it holds a screenshot and `error-context.md` with the error and the page's contents. The retry's folder also has `failed-requests.txt` with the time, method, address, and HTTP status of each failed request. It also lists failures that some tests cause on purpose, such as a blocked request or a made-up 503. The full trace stays on the runner, because it holds the test users' sign-in tokens and anyone signed in to GitHub can download artifacts from this public repository. If that is not enough, run `npm run e2e:staging` locally to find the failing step.
6. Run the workflow by hand from the Actions tab after fixing it. A pass closes the issue. If sign-in reports too many attempts, wait 15 minutes first.

## Request Correlation and Redaction

The API sends an `X-Request-ID` response header and writes one log line for each request: method, route, status, duration, and request ID. For example:

```
INFO cashflow.api request method=GET path=/api/v1/accounts/{account_id}/projection status=200 duration_ms=12.20 request_id=2bbc7055-37a3-4a8c-8622-fdbf18ebfef6
```

- **Route, not address:** the line names the route, without the real ids or anything after a `?`. An address the API does not have is logged as `unknown`.
- **Request ID:** an ID sent by the client is kept only if it is up to 36 letters, digits, and dashes. Otherwise the API makes a new one.
- **Health checks:** successful `/health` requests are not logged, because Render asks every few seconds.
- **Startup:** the log also has Alembic's and Uvicorn's startup messages.

The API also logs these events:

| Starts with | Meaning |
| --- | --- |
| `WARNING` ... `limit reached:` | One person, address, or network reached a limit. The line does not say who. |
| `WARNING` ... `service limit reached:` | A limit that everyone shares was reached, such as the daily email limit. |
| `INFO` ... `deleted user` | A login and its plans were deleted, by the person or automatically. Only the user number is logged. A `WARNING` also counts logins deleted for inactivity. |
| `ERROR` | Something failed. Unexpected errors show only the kind of error, where in our code it happened, and the request ID. |

### Words To Match

Search for these in Render's log explorer, or match them in an alert if log alerts are added later. Match them exactly, with the colon.

| Words | What happened | Do |
| --- | --- | --- |
| `service limit reached:` | Everyone is affected. The rest of the line is one of: `sign-up email not sent: daily limit for the whole service`, `reset email not sent: daily limit for the whole service`, `calculation queue is full`, `calculation waited too long`, `the oldest sample plan was deleted early`. | Alert |
| `database check failed:` | `/ready` could not use the database. | Alert |
| `unhandled error:` | A request failed unexpectedly. | Alert |
| `data cleanup failed:` | The hourly deletion of expired data did not finish. It tries again in an hour. | Alert |
| `account email failed:` | An email could not be sent. | Alert |
| `WARNING cashflow.auth limit reached:` | One person, address, or network reached a limit. | Look only if there are many |
| `deleted user` | An account or sample plan was deleted. | Needed after a [restore](POSTGRES-BACKUP-RESTORE-REHEARSAL.md#render-point-in-time-recovery) |

Monitoring must retain these fields so a user-visible error can be traced without storing account payloads.

Checked 2026-12-16: the API's log has no visitor IP addresses, email addresses, sign-in tokens, request bodies, or amounts. Backend tests check the exact request line and that made-up personal details stay out. Uvicorn's access log, which adds the IP address and the full path, is turned off in the container and in the README's start command, and so are WebSockets, which the API does not use. Keep `--no-access-log --ws none` when starting the server any other way. Render may keep its own records of requests.

Never forward passwords, bearer tokens, database URLs, request bodies, financial amounts, email addresses, or exported account data to an observability provider. Review provider default request logging and disable body capture.

## Retention and Access

Render keeps logs and metrics for [7 days on the Hobby plan](https://render.com/docs/logging), which matches the selected retention. The 7-day retention applies to logs and metrics. Alert history is an exception: GitHub issues stay until deleted, so they must contain no user data. Restrict access to operators who need it, enable MFA on the provider account, and document who receives alerts.

## Staging Failure Drill

Use synthetic staging data only:

1. Confirm `/health` and `/ready` are green.
2. Temporarily make a disposable staging check fail or pause the API service through the provider dashboard.
3. Verify the uptime alert fires and reaches the named owner.
4. Restore the service and verify recovery notification.
5. Record timestamps, alert delivery, response time, and any false positives.
6. Remove temporary monitors or test routing after the drill.

Do not induce failures in a production database or expose credentials in monitor definitions.

### Drill Record: 2026-12-14

Passed. The owner suspended the staging API in Render. No check was started by hand, and the database was not touched.

| Time (UTC) | Event | Source |
| --- | --- | --- |
| 18:37:36 | [Last scheduled check](https://github.com/mscott9160-web/cash-flow-simulator/actions/runs/49362477256) before the drill passed, including `/health` and `/ready` | GitHub |
| 18:58:08 | `/ready` healthy | Direct check |
| 19:01:32 | `/health` and `/ready` confirmed at 503; web origin at 200 | Direct check |
| 19:03:39 | [Scheduled check](https://github.com/mscott9160-web/cash-flow-simulator/actions/runs/49367808554) started | GitHub |
| 19:07:50 | [Issue #9](https://github.com/mscott9160-web/cash-flow-simulator/issues/9) opened, naming both API checks | GitHub |
| 19:08 | Alert email received | Owner |
| 19:13:31 | `/health` and `/ready` first seen healthy after the owner resumed the API | Direct check |
| 19:13:55 | Hosted E2E passed | Direct check |
| 19:32:35 | Issue closed by the next [scheduled check](https://github.com/mscott9160-web/cash-flow-simulator/actions/runs/49373784406) | GitHub |
| 19:32 | Recovery email received, including the comment text | Owner |

- **Outage:** about 12 minutes from the first confirmed failure. The exact suspend time was not recorded.
- **Time to alert:** about 6 minutes. This was lucky timing, because a check started 2 minutes into the outage. Over the latest 100 scheduled runs, the usual gap was 30 minutes and the longest was 48. Retries add about 4 minutes, so allow up to an hour. Since December 17 it can take much longer: see [Alert Coverage](#alert-coverage).
- **Time to recover:** under 6 minutes from the alert, including the owner's response. Within the 1-hour RTO, which does not count time to notice.
- **RPO:** not tested here, because the database kept running. See the [recovery rehearsal](OPERATIONS-DECISION.md).
- **False positives:** none. No temporary monitors or routing were added.
- **Found and changed:** the alert email said only that the owner was assigned. The alert now also posts a comment with what failed and a link to the response steps, because GitHub includes comment text in its emails, as the recovery email showed.

## Render Configuration Inputs

Render dashboard access is required to configure log retention, service notifications, database backup alerts, uptime monitoring, and team access. These settings are intentionally not encoded in `render.yaml` because provider credentials, recipients, and retention choices are owner-controlled inputs.

## Selected Current Posture

- Render plus GitHub Actions scheduled health checks.
- One API instance.
- Owner private email as the alert destination.
- Seven-day retention.
- No request-body capture.

This posture is sufficient for the approved portfolio and synthetic-staging audience. It is not a substitute for public-production monitoring ownership.
