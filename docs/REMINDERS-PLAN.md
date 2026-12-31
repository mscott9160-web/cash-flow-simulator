# Phone Reminders and Calendar File: Plan

Status: planned, not built. The owner approved the plan on 2026-12-30, as an exception to the release-readiness freeze ("Notifications, other than account emails" in [RELEASE-READINESS-BACKLOG.md](RELEASE-READINESS-BACKLOG.md)). Building waits for the owner's go-ahead.

Planned by Riley (requirements), Maya (design), Devon (technical plan) and Priya (privacy).

## Order

1. **Phone reminders.** Medium to large, about 1.5 to 2 weeks including tests on both phones.
2. **"Add to calendar" file.** Small to medium, about 3 to 5 days.
3. **Later, only if asked for:** live sync into the phone's calendar or Apple Reminders. It needs its own privacy review, because it needs calendar permission and synced events must be removed when an account is deleted.

Target: build both with synthetic data before the June 4 gate, so invited testers can use them during the trial. Both ship in the iPhone build sent for review before the Aug 24 launch. Reminders are tested on a real Android phone before Nov 9.

## Phone reminders

**What the person gets**

- A "Reminders" section in phone Settings, off by default. The website has no reminders.
- Kinds: bills due (same day, 1, 3 or 7 days before; default 1), paydays, and one warning when the balance will go below zero, or under the cushion if one is set.
- Delivered at 9 am local time, never overnight.
- Private by default: "A bill is due tomorrow." Names and amounts appear only after the person turns on "Show details", which warns that they can appear on the lock screen.
- One gentle prompt, a card on the Plan tab after the first bill is saved, with "Turn on" and "Not now". Once dismissed it never comes back.

**Permission**

1. Turning the switch on first shows the app's own explanation.
2. Then the phone's permission prompt.
3. If denied, the switch goes back off and a note offers "Open phone settings". The app never asks again by itself.
4. If permission is removed later, Settings shows the same note instead of a switch that does nothing.

**How it works**

- Local notifications from `expo-notifications`, scheduled on the phone. No push service, no push token, nothing sent to the API or to anyone else.
- A new endpoint returns the reminder list (date, kind, item id, text) from the projection, so the rules live in one place and are tested with pytest. The phone only schedules them.
- Schedule about 14 days ahead, at most about 50 at a time (iPhone holds 64).
- Cancel and rebuild on app open, on return to the foreground, after any plan change, and after a settings change. No background refresh.
- Settings are stored on each phone.
- Android: three channels (Bills due, Payday, Low balance), the Android 13 notification permission asked only on opt-in, private lock-screen visibility, and no exact-alarm permission.
- Sign-out, "Sign out everywhere", account deletion, an ended sign-in (401 on open or return) and demo accounts all cancel every scheduled reminder. After sign-out, reminders are off until the person turns them on again.
- Needs a new phone build. An over-the-air update cannot add it.

**Acceptance**

- Given a new install, when Settings opens, then reminders are off and no permission was asked.
- Given reminders are turned on and allowed, then reminders are scheduled for the chosen kinds and days.
- Given permission is denied, then Settings says reminders are blocked and how to allow them, and nothing breaks.
- Given a bill due tomorrow and "1 day before", when 9 am comes, then "A bill is due tomorrow" arrives with no name or amount.
- Given "Show details" is on, then the reminder includes the name and amount.
- Given the projection goes below zero, then one warning arrives, not one per item.
- Given an item or the balance changes, then the old reminders are replaced to match.
- Given sign-out or account deletion, then every scheduled reminder is removed.

## "Add to calendar" file

**What the person gets**

- An "Add to calendar" button in Settings on the website and the phone.
- A calendar file (`.ics`) of bills and paydays for the next 90 days, one all-day event per payment, titled "Bill: Rent" or "Payday: Paycheck".
- Bills get a reminder the day before. Paydays get none.
- No amounts unless "Include amounts" is ticked.
- Before downloading, the app says plainly that calendar apps may copy the file to an online service, and that this is a one-time copy to download again after changes.
- The website downloads `cashflow-calendar.ics`. The phone opens the share sheet, using the existing file-sharing path from the spreadsheet export.

**How it works**

- Built on the server, like the spreadsheet export, with the same sign-in check, `Cache-Control: no-store`, and a per-person download limit.
- Uses a pinned calendar library that handles escaping and line folding. Line breaks and control characters are stripped from names, and no field is built from free text except the title and description.
- Each event has a stable ID from the item and date that contains no user id or email, so importing again updates events where the calendar app supports it.
- One-off events, not repeat rules, so moved and paid-early bills and business-day shifts come out right.
- Nothing is kept on the server after the download.

**Acceptance**

- Given bills and paydays, when "Add to calendar" is chosen, then Apple, Google and Outlook calendars can import the file.
- Given the file, then each bill and payday in the window is an event, and bills have a reminder.
- Given the defaults, then no amounts appear.
- Given the phone, then the share sheet opens with the file.

## Privacy notice updates

Before release, update [PRIVACY.md](PRIVACY.md) and [DATA-RETENTION.md](DATA-RETENTION.md). They should say:
- reminders are scheduled on the phone, nothing is sent out, and they are cancelled on sign-out or deletion
- the calendar file leaves the app, and the calendar provider's policy then applies
- the calendar file is not kept on the server

Update the app store privacy answers and permission wording to match.

## Owner decisions

The owner chose the suggested answer for each question on 2026-12-31.

| Question | Decision |
| --- | --- |
| Where reminder settings live | On each phone |
| Delivery time | 9 am for everyone at first |
| Low-balance warning | Once per low point, no repeats |
| Calendar file window | 90 days |

## Known limits

- If the app is not opened for about two weeks, reminders run out. Settings says "Open the app at least every two weeks to keep reminders current."
- Some Android brands delay notifications to save battery.
- Importing the calendar file again can duplicate events in some calendar apps.
- Notifications cannot be checked automatically in Maestro. Manual checks on a real iPhone and Android phone are part of the test plan.
