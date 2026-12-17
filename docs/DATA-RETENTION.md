# Data Retention

**Status:** Draft. Periods approved by the owner on 2026-12-14, except for invited email addresses, which still need approval. Takes effect with the [Privacy Notice](PRIVACY.md).
**Last updated:** 2026-12-16

| Data | How long it is kept |
| --- | --- |
| Account and plan | Until you delete the account, or 12 months (365 days) after your last sign-in |
| Invited email addresses | Until sign-up opens to everyone, or sooner if the person asks |
| Sample-data copies | 24 hours |
| Deleted data in automatic database backups | Up to 3 days |
| Deleted data in a separate backup file, if one was made | Up to 7 days after the file was made |
| Service logs | 7 days |

## Unused Accounts

Each sign-in restarts the 12 months. When they run out, the login and all its plans are deleted and cannot be recovered. **We do not send a reminder first**, so sign in or export your data if you want to keep it. Accounts created before this rule was introduced get a full 12 months from the day it was turned on.

## How Deletion Works

Deleting an account immediately removes the login and all its plans from the live database. If the database ever has to be restored from a backup, an account deleted in the previous few days could reappear. We delete it again before the service reopens when our logs, which are kept for 7 days, still show the deletion.

The API removes expired sample copies and unused accounts when it starts and every hour. It also keeps at most 500 sample copies and removes the oldest first.

## For The Operator

- Automatic backups follow Render's point-in-time recovery window, which is 3 days on the current plan. Changing the plan can change it.
- Log retention follows Render's current plan. There is no separate error-tracking service.
- Manual backup files must be access-controlled and deleted within 7 days. Databases restored for a rehearsal must contain synthetic data only and be deleted afterward. See [POSTGRES-BACKUP-RESTORE-REHEARSAL.md](POSTGRES-BACKUP-RESTORE-REHEARSAL.md).
- Update this page, the Privacy Notice, and `INACTIVE_USER_RETENTION` in `backend/api.py` together.
- After any restore, delete again every account that was deleted since the backup, before opening the site. Follow the [recovery steps](POSTGRES-BACKUP-RESTORE-REHEARSAL.md#render-point-in-time-recovery).
- If the law requires keeping specific data, pause deletion for that data only and record why.
