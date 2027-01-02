# Release Readiness Backlog

**Release target:** Broader production readiness after the stable portfolio release
**Scope rule:** Do not add new product functionality during this phase. The projection chart/list, account workflows, optimizer, web client, mobile client, and current US/USD planning contract are frozen. Exception approved on 2026-12-15: password reset, email verification, and app store releases, as ordered in the [production plan](PRODUCTION-PLAN.md). Exception approved on 2026-12-21: a spreadsheet (XLSX) export beside the JSON copy; see [DECISIONS.md](DECISIONS.md#approved-product-additions). Exception approved on 2026-12-23: a calendar view of the projection beside the list; see [DECISIONS.md](DECISIONS.md#approved-product-additions). Exception approved on 2026-12-30: marking a bill paid early, and Week view plus remembered choice for the projection calendar. Exception approved on 2026-12-31: a small 90-day chart on the phone app.
**Current stable branch:** `master`
**Current development branch:** `test-com/development`

The owner approved five more additions on 2026-12-16; see [Approved Product Additions](#approved-product-additions).

## Story 1: Decide Render Backup and PITR

**Owner:** Product owner + technical lead
**Priority:** Critical
**Status:** Done 2026-12-14: paid Render PostgreSQL, recovery rehearsed, RPO/RTO and procedure approved. Staging remains synthetic-only until every real-data gate is complete

**Story**

As the service owner, I need a documented Render database recovery decision so I know whether the service can recover from data loss before allowing real financial data.

**Acceptance criteria**

- Review the current Render PostgreSQL plan and confirm whether managed backups are enabled.
- Record backup retention, point-in-time recovery availability, region, database version, access owners, RPO, and RTO.
- Choose one path: upgrade Render for managed recovery, or keep the environment synthetic-only and document the limitation.
- Link the successful PostgreSQL 18 logical backup/restore rehearsal and checksum evidence.
- No real financial data is used during testing.

**Evidence**

- Render plan/recovery screenshots or dashboard notes.
- Completed [POSTGRES-BACKUP-RESTORE-REHEARSAL.md](POSTGRES-BACKUP-RESTORE-REHEARSAL.md).
- Recorded RPO/RTO decision.

**Definition of done**

The release decision is written down and a reviewer can identify exactly what happens after database loss.

**Decision record**

See [OPERATIONS-DECISION.md](OPERATIONS-DECISION.md). On 2026-12-14 the owner chose a paid Render PostgreSQL instance after the Free database became unavailable. Staging remains synthetic-only until every real-data gate is complete.

## Story 2: Configure Monitoring and Alert Ownership

**Owner:** Technical lead + operations owner
**Priority:** Critical
**Status:** Done 2026-12-14: alerts, owner, runbook, and log check complete. Alerts for 5xx rate, authentication abuse, and backup failures are unavailable on the current plan; the owner accepted this for synthetic data only

**Story**

As the service owner, I need health, error, authentication, and database alerts assigned to named people so failures are detected and acted on.

**Acceptance criteria**

- Monitor API `/health` and `/ready`.
- Monitor the staging web origin.
- Configure alerts for elevated 5xx responses, readiness failures, authentication abuse, export/delete failures, migration failures, and backup failures.
- Assign a named owner and notification destination for every alert.
- Configure log, error-event, and alert-history retention.
- Confirm sensitive data, passwords, bearer tokens, and financial payloads are not captured.
- Link each alert to [OBSERVABILITY.md](OBSERVABILITY.md).

**Evidence**

- Provider monitor configuration.
- Alert routing screenshot or exported settings.
- Named owner and retention record.

**Decision options:** See [OPERATIONS-INPUTS.md](OPERATIONS-INPUTS.md) for monitoring provider, alert destination, retention, and service-scale choices.

**Execution steps:** See [PROVIDER-EXECUTION-CHECKLIST.md](PROVIDER-EXECUTION-CHECKLIST.md) for the provider clicks, failure drill, policy handoff, and deferred-device procedures.

**Definition of done**

A service failure produces an actionable alert with an owner and a runbook link.

**Selected posture**

Render plus GitHub Actions, one API instance, seven-day retention, no request-body capture, and owner-private-email alerting. The notification settings and failure drill were completed on 2026-12-14.

## Story 3: Run the Synthetic Staging Failure Drill

**Owner:** Operations owner + QA
**Priority:** High
**Status:** Done 2026-12-14: outage detected, owner alerted, and service recovered; see the [drill record](OBSERVABILITY.md#drill-record-2026-12-14)

**Story**

As the service owner, I need to prove that a staging outage is detected and recovered without exposing real data.

**Acceptance criteria**

- Use synthetic staging data only.
- Record healthy `/health` and `/ready` responses before the drill.
- Cause a disposable staging failure using the provider dashboard.
- Verify the alert reaches the named owner.
- Restore the service and verify the recovery alert.
- Record outage start, alert time, recovery time, false positives, RPO, and RTO.
- Remove temporary monitors or test routing.

**Evidence**

- Drill timestamp record.
- Alert delivery evidence.
- Recovery result and follow-up actions.

**Definition of done**

The team can detect, communicate, and recover from a staging failure using a documented procedure.

## Story 4: Finalize Privacy, Terms, Support, and Retention Details

**Owner:** Product owner
**Priority:** Critical for real-data testing
**Status:** In progress. Retention periods, support reply time, and policy text are done. Operator name and governing state (Texas) were supplied on 2026-12-15. Still needs the support email and effective date.

**Story**

As a user, I need to understand who operates the service, what data is stored, how long it is retained, and how to request help or deletion.

**Acceptance criteria**

- Add legal operator identity and effective dates.
- Add support email or ticket URL and expected response window.
- Add jurisdiction and governing-law decisions where required.
- Set exact application, backup, log, and error-tracking retention periods.
- Document export and account deletion timing, including backup implications.
- Account deletion removes the login and all owned data (fixed 2026-12-14 in #4 and #5). State how long deleted data can remain in backups.
- Document hosting/subprocessors required for the intended audience.
- Publish or link the reviewed policies from the web Settings surface and release documentation.
- Do not permit real financial data until owner review is complete.

**Evidence**

- Approved [PRIVACY.md](PRIVACY.md), [TERMS.md](TERMS.md), [DATA-RETENTION.md](DATA-RETENTION.md), and [SUPPORT.md](SUPPORT.md).
- Published URLs or release-approved documents.

**Definition of done**

A real-data tester can identify the operator, support path, retention policy, export behavior, and deletion behavior before using the service.

## Story 5: Test Android on a Physical Device

**Owner:** Mobile owner + QA
**Priority:** High for broader mobile distribution
**Status:** Approved for production plan Step 5; waiting for an Android device and account

**Story**

As an Android tester, I need the internal build to work away from the developer LAN with the hosted HTTPS API.

**Acceptance criteria**

- Install an internal Android build on a physical device.
- Verify login/register, account setup, projection, negative-day detail, bill flexibility, optimizer Apply/Undo, Settings/export/delete, retry, sign out, and session persistence.
- Test cellular or a separate Wi-Fi network, not only the developer LAN.
- Record device model, Android version, build ID, API environment, and pass/fail results.
- Record and resolve Android-specific failures.

**Evidence**

- EAS build URL and build ID.
- Device test record.
- Screenshots or screen recording where useful.

**Definition of done**

A physical Android tester can complete the critical workflow against the hosted staging API.

**Deferral note**

The internal Android build is complete and available, but physical-device execution is deferred until an Android device and account are available. This does not block the approved portfolio, synthetic-staging, or internal-iOS audiences.

## Story 6: Prepare TestFlight and App Store Metadata

**Owner:** Product owner + mobile owner
**Priority:** Medium until public distribution is approved
**Status:** Approved for production plan Steps 3 to 5; not started

**Story**

As an internal iOS tester or future store reviewer, I need an installable build with accurate identity, privacy, support, and release metadata.

**Acceptance criteria**

- Confirm Apple bundle ID, app name, version, build number, and signing configuration.
- Create the intended EAS production or internal distribution profile.
- Prepare app description, screenshots, support URL, privacy URL, terms URL, and account-deletion disclosure.
- Verify the build points to the intended API environment.
- Upload an internal TestFlight build and complete the critical workflow.
- Do not submit publicly until the production gates and policy review are complete.

**Evidence**

- EAS build and submission IDs.
- TestFlight internal tester result.
- App Store Connect metadata checklist.

**Definition of done**

An internal tester can install the intended release build and the store metadata is complete enough for the approved distribution stage.

## Story 7: Rebuild and Distribute the Release Candidate

**Owner:** Release owner + QA
**Priority:** Final gate
**Status:** Blocked by Stories 1-6 as applicable

**Story**

As the release owner, I need a reproducible candidate built from the accepted commit so the distributed app matches the tested source and environment.

**Acceptance criteria**

- Identify the exact source commit and environment.
- Run backend, web, mobile, dependency, local E2E, hosted E2E, and device checks required for the audience.
- Build web, API, and mobile artifacts from the accepted source.
- Confirm release notes and known limitations.
- Confirm synthetic-only or real-data approval status.
- Distribute only through the approved channel: portfolio web, internal iOS, TestFlight, or public store.
- Record rollback and support contacts.

**Evidence**

- Commit SHA.
- CI run URL.
- Hosted E2E result.
- EAS build/submission IDs.
- Release checklist and known-limitations record.

**Definition of done**

The release candidate is traceable, tested for its intended audience, and distributed with no ambiguity about its data or operational limitations.

## Approved Product Additions

Items 1 to 8 were approved by the owner on 2026-12-16. Item 9 was approved on 2026-12-23 and items 10 and 11 on 2026-12-30, each as an exception to the freeze. Item 12 (polish) was approved on 2026-12-31 within the freeze, and item 13 on 2026-12-31 as an exception. See [DECISIONS.md](DECISIONS.md#approved-product-additions) for what each one means. Sage verifies each before it is marked done.

| Order | Feature | Status |
| --- | --- | --- |
| 1 | Update my balance | Done (PR #38) |
| 2 | Automated iPhone and Android tests | Done (PR #39) |
| 3 | Safe to spend, with a low-balance cushion | Done (PR #41) |
| 4 | Themes | Done (PR #43) |
| 5 | What if I buy this? | Done (PR #44) |
| 6 | Four accuracy fixes | Done (PR #45) |
| 7 | Guided setup | Done (PR #49, PR #51) |
| 8 | Clearer first screen | Done (PR #49) |
| 9 | Projection calendar, beside the list | Done (#72) |
| 10 | Mark a bill paid early | Done (#87) |
| 11 | Week view and remembered choice for the projection calendar | Done (#86) |
| 12 | UI and UX polish before launch (see DECISIONS.md) | In progress: safety net (#93), step 1 base styles and logo (#96), step 2 shared sizes and spacing (#97), step 3 text that follows the person's text size, nothing under 12px, sans buttons (#98), step 4 clearer headers and wording (Assumptions is now How it works, not-financial-advice note on the suggestion card, no "Synced" message) (#99), step 5 tidier item rows and Settings, and a note on dates moved by the weekend and holiday rule (#100), step 6 quiet days grouped in the list of days (#102), step 7 a calendar that matches the rest of the app |
| 13 | Small 90-day chart on the phone app | Not started |

## Explicitly Deferred Product Work

Do not add these during this release-readiness phase:

- Calendar replacement for the canonical chart/list projection. Update 2026-12-23: a calendar shipped in #72 as a second view beside the list, not a replacement (item 9 above). Replacing the chart or list stays deferred.
- Bank or Plaid connections.
- Budgeting, categorization, or transaction analysis.
- Net worth, debt payoff, or investment forecasting.
- Payment execution or biller integrations.
- Notifications, other than account emails. Update 2026-12-30: the owner approved planning phone reminders and an "Add to calendar" file as an exception; see [REMINDERS-PLAN.md](REMINDERS-PLAN.md). Live sync into the phone calendar or Apple Reminders stays deferred.
- Household collaboration.
- Multi-step optimization or scenario history.

Reopen product scope only after the stable release has been shown to reviewers and feedback has been collected.
