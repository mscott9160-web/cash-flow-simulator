# Production Plan

**Goal:** a public web and mobile app that people can trust with their own income and bill details.
**Hosting:** Render (owner decision, 2026-12-15)
**Status:** Direction approved. Password reset and email verification (Step 2) are built but cannot send email until Step 1 is done. Invite-only sign-up for Step 3 is built. Nothing has been bought yet.

Until the real-data gate in Step 4 is passed, every environment stays synthetic-only. Staging and the public demo stay that way permanently.

## Why Render

- The app already runs there, and recovery to a point in time has been rehearsed.
- A small production copy costs about $13 a month. The temporary AWS copy costs an estimated $42 to $48, before a firewall or stronger backups.
- One person operates the app, and Render handles more of the servers, networking, and certificates.

The app uses standard containers and PostgreSQL, so it can move later. Reconsider AWS if traffic outgrows one region, a customer requires it, or there is a team to run it.

## What Is Missing

| Gap | Why it matters |
| --- | --- |
| Password reset cannot send email yet | Until it can, someone who forgets their password loses access. |
| Email verification is switched off | Until email can be sent, people can register an address they do not own, or mistype their own. |
| No production environment | The public demo and staging share a database. Real data needs its own. |
| No backup outside Render | Render's recovery does not survive deletion of the database. |
| No alerts for errors or sign-in abuse | Current alerts cover outages, failed deploys, and failed E2E tests. |
| No support address | The policies cannot take effect, and the app stores require a contact. |
| Mobile production build has no API address | It would try to reach the phone itself instead of the server. |
| Android untested on a real phone | Only the iPhone app has been tested on a device. |

## Steps

Each step is one or more pull requests, verified by Sage and the full local gate. The owner approves every merge, purchase, and provider change.

### Step 1: Domain and email

1. Owner buys a domain and creates a support address on it.
2. Owner creates an account with an email-sending service. Recommended: Resend.
3. Connect the domain to the email service.

**Done when:** a test message from the domain reaches a normal inbox, not spam, and the support address receives mail.

### Step 2: Account recovery

1. **Password reset** on web and mobile. Links work once and expire. The response is the same whether or not the address has an account. A reset signs out every device.
2. **Email verification** for new accounts, with a way to resend the message. The account is created only when the emailed link is opened, and sign-up does not reveal whether an address is registered.
3. **Limits** on how many emails one visitor or address can trigger.
4. Keep the hosted tests working, with a test inbox or a pre-approved synthetic account.
5. Update the privacy notice to name the email service, and the support page to describe the new reset.

Development can start before Step 1 by using a local test inbox. Sending real email needs the domain.

**Done when:** reset and verification pass on web and on a real iPhone. Tests cover expired, reused, and guessed links, and confirm old sign-ins stop working.

### Step 3: Production environment

1. Create a separate Render API, website, and database with their own secrets. Set `VERIFY_EMAIL=true`. Set `ENVIRONMENT=production`, so the API refuses to start without its own sign-in secret. A misspelled value also stops it from starting, as do a short or published `AUTH_SECRET`, a missing `DATABASE_URL`, a missing `CLIENT_IP_HEADER`, or `VERIFY_EMAIL` left off. Also set `SIGN_UP=invited` and `SAMPLE_DATA=false` explicitly, so the site stays closed even if `ENVIRONMENT` is copied from staging. After every production release, check that `/api/v1/auth/options` returns `"invite_only":true` and `"sample_data":false`.
2. Put the invited addresses in `INVITED_EMAILS`. `ENVIRONMENT=production` already limits sign-up to that list and turns off the sample-data demo, which stays on staging. This lasts until Step 5.
3. Put the website and API on the domain.
4. Deploy to production only after staging passes, with a written rollback.
5. Add encrypted daily backups stored outside Render, with a set deletion date, and rehearse a restore from one.
6. Add production uptime checks and daily E2E tests, plus alerts for server errors, sign-in abuse, and failed backups.
7. Run a load test, then choose the database size.
8. Point the mobile production build at the production API, add the policy links to the app, and install it through TestFlight. Use made-up data.

The API stays at one instance because sign-in limits are kept in memory. A shared limiter is needed before adding more.

**Done when:** production passes the hosted tests with synthetic data, an address without an invitation cannot register, a restored backup matches, a test of each alert reaches the owner, and the TestFlight app passes the critical workflow.

### Step 4: Security, legal, and the real-data gate

1. Run a security and privacy review of the whole app, and fix every high-severity finding.
2. Update the privacy notice and data retention page for every new provider and for how long outside backups are kept.
3. Have a lawyer review the privacy notice and terms.
4. Set the policies' effective date.
5. **Real-data gate:** once Steps 1 to 3 and the items above are done, the owner approves real financial data in writing.
6. After that approval, invited people use the website and the TestFlight app for at least two weeks.

The gate covers the website and the iPhone app. Android stays on made-up data until it passes testing on a real phone.

**Done when:** the trial ends with no unresolved high-severity problem, and the owner approves opening sign-up to everyone.

### Step 5: Public launch and app stores

**Website**

- Open sign-up to everyone: set `SIGN_UP=open` and delete `INVITED_EMAILS`.

**iPhone**

- Prepare the listing, screenshots, privacy answers, support link, and a review account.
- Submit the tested production build. Account deletion in the app already exists, which Apple requires.

**Android**

- Test on a real phone first (Story 5).
- New personal Google Play accounts need at least 12 testers opted in for 14 days in a row before a public release.
- Add a web page where people can request account deletion, and complete Google's financial features declaration.

**Done when:** sign-up is open, both apps are approved, and the critical workflow passes on the store versions.

## Cost

Published prices, checked 2026-12-15. Taxes are not included.

| Item | Cost | When |
| --- | --- | --- |
| Render API, 0.5 CPU and 512 MB | $7 a month | Step 3 |
| Render database, 0.1 CPU and 256 MB, plus 1 GB storage | $6.30 a month | Step 3 |
| Resend, up to 100 emails a day and 3,000 a month | Free, then $20 a month | Step 1 |
| Domain | Varies by name. Check the renewal price. | Step 1 |
| Apple Developer Program | $99 a year, already held for the current iPhone builds | Step 3 |
| Google Play registration | $25 once | Step 5 |
| Mobile builds | Free, up to 15 iOS and 15 Android a month | Step 3 |
| Support inbox, off-Render backup storage, and alerts | Depends on the service chosen | Steps 1 and 3 |
| Lawyer's review | Needs a quote | Step 4 |

**Production hosting starts at about $13.30 a month**, on top of staging. Optional upgrades are the 0.5 CPU, 1 GB database at $19 instead of $6 a month, and Render Pro at $25 a month, which extends recovery from 3 to 7 days.

Sources: [Render](https://render.com/pricing), [Resend](https://resend.com/pricing), [Apple](https://developer.apple.com/programs/), [Google Play fee](https://support.google.com/googleplay/android-developer/answer/6112435), [Google testing rule](https://support.google.com/googleplay/android-developer/answer/14151465), [Google account deletion](https://support.google.com/googleplay/android-developer/answer/13327111), [Google financial declaration](https://support.google.com/googleplay/android-developer/answer/13849271), [Expo](https://expo.dev/pricing).

## What The Owner Needs To Provide

| Needed | For |
| --- | --- |
| A domain name | Step 1 |
| A support email address | Step 1 |
| An account with the email service | Step 1 |
| Approval of the monthly Render cost | Step 3 |
| Accounts for outside backup storage and alerts | Step 3 |
| A lawyer for the policy review | Step 4 |
| People willing to test | Step 4, and at least 12 for Android |
| An Android phone and a Google Play account | Step 5 |

## Risks

- **Store review:** Apple says apps in highly regulated fields such as banking should come from a company, not an individual. This app does not connect to banks or move money, so that may not apply, but Apple decides. Read the [current guidelines](https://developer.apple.com/app-store/review/guidelines/) before submitting.
- **One operator:** there is no one else to respond to an outage. Before the real-data gate, the owner either names a second technical contact or accepts this risk in writing. The support page promises a reply within 5 business days, not round-the-clock help.
- **Email delivery:** reset messages that land in spam leave people locked out, so delivery is tested before launch.

## Still Out Of Scope

Bank connections, payments, subscriptions, AI features, budgeting, notifications other than account emails, and shared household plans.
