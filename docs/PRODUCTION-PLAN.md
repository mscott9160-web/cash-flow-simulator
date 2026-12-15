# Production Plan

**Goal:** a public web and mobile app that people can trust with their own income and bill details.
**Hosting:** Render (owner decision, 2026-12-15)
**Status:** Direction approved. Nothing here has been built or bought yet.

Until the real-data gate in Step 4 is passed, every environment stays synthetic-only.

## Why Render

- The app already runs there, and recovery to a point in time has been rehearsed.
- A small production copy costs about $13 a month. The temporary AWS copy costs an estimated $42 to $48, before a firewall or stronger backups.
- One person operates the app, and Render handles more of the servers, networking, and certificates.

The app uses standard containers and PostgreSQL, so it can move later. Reconsider AWS if traffic outgrows one region, a customer requires it, or there is a team to run it.

## What Is Missing

| Gap | Why it matters |
| --- | --- |
| No password reset | Someone who forgets their password loses access for good. |
| No email verification | People can register an address they do not own, or mistype their own. |
| Sign-ins cannot be cancelled early | Each one lasts 24 hours. A password reset must end any that already exist. |
| No production environment | The public demo and staging share a database. Real data needs its own. |
| No backup outside Render | Render's recovery does not survive deletion of the database. |
| No alerts for errors or sign-in abuse | Current alerts cover outages and failed E2E tests only. |
| No support address | The policies cannot take effect, and the app stores require a contact. |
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
2. **Email verification** for new accounts, with a way to resend the message.
3. **Limits** on how many emails one visitor or address can trigger.
4. Update the privacy notice to name the email service.

Development can start before Step 1 by using a local test inbox. Sending real email needs the domain.

**Done when:** reset and verification pass on web and on a real iPhone. Tests cover expired, reused, and guessed links, and confirm old sign-ins stop working.

### Step 3: Production environment

1. Create a separate Render API, website, and database with their own secrets. The public demo stays on staging.
2. Put the website and API on the domain.
3. Deploy to production only after staging passes, with a written rollback.
4. Add encrypted daily backups stored outside Render, and rehearse a restore from one.
5. Add alerts for server errors, sign-in abuse, and failed backups.
6. Run a load test, then choose the database size.

The API stays at one instance because sign-in limits are kept in memory. A shared limiter is needed before adding more.

**Done when:** production passes the hosted tests with synthetic data, a restored backup matches, and a test of each alert reaches the owner.

### Step 4: Security, legal, and the real-data gate

1. Run a security and privacy review of the whole app, and fix every high-severity finding.
2. Have a lawyer review the privacy notice and terms.
3. Set the policies' effective date.
4. Invite a small group to use production for at least two weeks, through the website and TestFlight.

**Real-data gate:** the owner approves real financial data in writing after items 1 to 3 and Steps 1 to 3 are done. Item 4 starts only after that approval.

### Step 5: App stores

**iPhone**

- Prepare the listing, screenshots, privacy answers, support link, and a review account.
- Submit a production build, and confirm it uses the production API.
- Account deletion in the app already exists, which Apple requires.

**Android**

- Test on a real phone first (Story 5).
- New personal Google Play accounts need at least 12 testers opted in for 14 days in a row before a public release.
- Add a web page where people can request account deletion, and complete Google's financial features declaration.

**Done when:** both apps are approved, and the critical workflow passes on the store versions.

## Cost

Published prices, checked 2026-12-15. Taxes are not included.

| Item | Cost | When |
| --- | --- | --- |
| Render API, 0.5 CPU and 512 MB | $7 a month | Step 3 |
| Render database, 0.1 CPU and 256 MB, plus 1 GB storage | $6.30 a month | Step 3 |
| Resend, up to 100 emails a day and 3,000 a month | Free, then $20 a month | Step 1 |
| Domain | Varies by name. Check the renewal price. | Step 1 |
| Apple Developer Program | $99 a year, already held for the current iPhone builds | Step 5 |
| Google Play registration | $25 once | Step 5 |
| Mobile builds | Free, up to 15 iOS and 15 Android a month | Step 5 |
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
| A lawyer for the policy review | Step 4 |
| People willing to test | Step 4, and at least 12 for Android |
| An Android phone and a Google Play account | Step 5 |

## Risks

- **Store review:** Apple says apps in highly regulated fields such as banking should come from a company, not an individual. This app does not connect to banks or move money, so that may not apply, but Apple decides. Read the [current guidelines](https://developer.apple.com/app-store/review/guidelines/) before submitting.
- **One operator:** there is no one else to respond to an outage. The support page promises a reply within 5 business days, not round-the-clock help.
- **Email delivery:** reset messages that land in spam leave people locked out, so delivery is tested before launch.

## Still Out Of Scope

Bank connections, payments, subscriptions, AI features, budgeting, notifications other than account emails, and shared household plans.
