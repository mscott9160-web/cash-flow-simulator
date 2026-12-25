# PostgreSQL Backup and Restore Rehearsal

This runbook rehearses a logical backup and restore of the Render PostgreSQL database. Perform it against a disposable restore database first. Do not paste connection strings or secrets into the repository, chat, or shell history.

## Prerequisites

- `pg_dump`, `pg_restore`, and `psql` from a PostgreSQL client matching the database major version.
- A database connection string copied from the Render dashboard and a separate empty restore database.
- A maintenance window or a quiet application period. Logical dumps are consistent, but restoring over a live target is not safe.

## Backup

This repository includes `scripts/rehearse_postgres_backup.ps1` for environments without native PostgreSQL client tools. It uses the PostgreSQL 18 Docker client image, matching the current Render database major version, and requires both `PGSOURCE` and `PGTARGET` to be supplied in the local shell. The target must be a disposable database; the script asks for an explicit `RESTORE` confirmation before dropping its public schema. Use `-Image` to select another client image if the database major version changes.

```powershell
$env:PGSOURCE = Read-Host 'Paste staging PostgreSQL URL'
$env:PGTARGET = Read-Host 'Paste disposable restore PostgreSQL URL'
.\scripts\rehearse_postgres_backup.ps1
```

The script creates an ignored `backups/` directory, prints a checksum, restores the custom-format dump, and compares restored row counts. Continue with the API projection/export checks below before deleting the disposable database.

PowerShell:

```powershell
$env:PGSOURCE = 'postgresql://<source-connection-string>'
$backup = Join-Path $PWD "backups\cashflow-$(Get-Date -Format yyyyMMdd-HHmmss).dump"
New-Item -ItemType Directory -Force (Split-Path $backup) | Out-Null
pg_dump --format=custom --no-owner --file=$backup $env:PGSOURCE
pg_restore --list $backup | Select-Object -First 10
```

Record the dump file size and SHA-256 checksum in the incident or change record:

```powershell
Get-FileHash $backup -Algorithm SHA256
```

## Restore rehearsal

Restore into an empty disposable database, not the source database:

```powershell
$env:PGTARGET = 'postgresql://<disposable-restore-connection-string>'
psql $env:PGTARGET -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
pg_restore --exit-on-error --no-owner --dbname=$env:PGTARGET $backup
python -m alembic upgrade head
```

Validate the restored database through the API using a temporary `DATABASE_URL`, then remove that environment variable when finished:

```powershell
$env:DATABASE_URL = $env:PGTARGET
python -c "from backend.storage import ScenarioStore; ScenarioStore().check_ready(); print('database ready')"
Remove-Item Env:DATABASE_URL
```

Confirm `/ready`, registration/login, account export, and a representative projection. Compare row counts for `users`, `accounts`, `items`, and `overrides` with the source. Delete the disposable database after the rehearsal.

To put a backup file into real use, follow steps 1, 2, and 4 to 10 below, with the restored database as the copy.

## Render point-in-time recovery

**Status:** Approved by the owner on 2026-12-14. Making and checking a copy (steps 3 and 5) was rehearsed that day. The steps for closing the site, deleting accounts again, and setting a new secret were added on 2026-12-16 and extended on 2026-12-17. They were tried on a local PostgreSQL 18 database, not on Render. Results of the rehearsal are in [OPERATIONS-DECISION.md](OPERATIONS-DECISION.md).

The service owner approves every restore, service switch, and database deletion. Keep the site closed until step 7.

1. **Close the site.** On the API's **Settings** page in Render, turn on [Maintenance Mode](https://render.com/docs/maintenance-mode). It needs a paid web service; on any other plan, suspend the API instead. Record the time in UTC. The health alert will fire while the site is closed.
2. **Save the list of deleted accounts now.** Render keeps logs for only 7 days on the current plan. Follow [Find the deleted accounts](#find-the-deleted-accounts).
3. **Restore.** Choose a restore point before the incident. Render requires it to be at least 10 minutes old and within the recovery window. On the database's **Recovery** page, choose **Restore database**, give the copy a new name, and copy the existing settings. This creates a separate, paid database and leaves the original in place.
4. **Delete those accounts again, in the copy.** The copy inherits the original's network rules, which block outside access, so temporarily allow only your own IP address on the copy. From the repository root, with the numbers from step 2 in place of `12, 34`:

   ```powershell
   $env:DATABASE_URL = Read-Host 'Paste the external URL of the copy'
   python -c "from backend.storage import ScenarioStore; store = ScenarioStore(); numbers = [12, 34]; [store.delete_user(number) for number in numbers]; print('still there:', [number for number in numbers if store.user_exists(number)])"
   ```

   Continue only when it prints `still there: []`. Numbers that are not in the copy are skipped.

   Then move the copy's account numbers ahead, so that new accounts never get a number used before:

   ```powershell
   python -c "from sqlalchemy import text; from backend.storage import ScenarioStore
   with ScenarioStore()._connect() as database:
       print(database.execute(text('''SELECT setval(pg_get_serial_sequence('users', 'id'), (SELECT last_value FROM users_id_seq) + 1000000)''')).scalar_one())"
   ```

   Write down the number it prints and keep it for the next restore. If an earlier restore printed a number, the new one must be at least 1,000,000 higher. If it is not, run the command again until it is.
5. **Check the copy.** Use the same version of the code as the live API, and the same `DATABASE_URL`. First run `python -m alembic upgrade head`, because the copy may be from before the latest database change. Then run the API locally and check `/ready`, login, an export, and a projection with a test account.

   **After a break-in, make everyone choose a new password.** The app has no button for this, so run:

   ```powershell
   python scripts/end_all_sessions.py --cancel-passwords --confirm
   ```

   It first prints `Target:` and the database it changes, without the user name or password. Check that it names the copy; if it does not, tell the owner at once. After the changes are saved, it prints how many passwords it cancelled and how many users it signed out. Every user gets a new random session key, so every sign-in and reset link made before this stops working. Old passwords stop working, and plans stay. Each person gets back in with **Forgot your password?**, so check first that the hosted API can send email. It sends at most 90 emails a day, so with more accounts than that, some people have to wait a day or more.

   Finally, run `Remove-Item Env:DATABASE_URL` and remove your IP address from the copy.
6. **Switch the API to the copy, with a new secret.** A new `AUTH_SECRET` is required after every restore, not only after a break-in: the copy holds older session keys, so without a new secret, sign-ins and reset links that had ended since the restore point would work again. Before you change it, find the line `auth secret fingerprint=` in the API's logs from its last start, and write down the 8 characters after it. If the logs no longer have that line, work out the new secret's fingerprint yourself instead, from the repository root. The secret goes in through an environment variable, so it stays out of the shell history:

   ```powershell
   $env:NEW_AUTH_SECRET = Read-Host 'Paste the new secret'
   python -c "import os; from backend.auth import secret_fingerprint; print(secret_fingerprint(os.environ['NEW_AUTH_SECRET']))"
   Remove-Item Env:NEW_AUTH_SECRET
   ```

   Write down the 8 characters it prints. In Render, set `DATABASE_URL` to the copy's internal URL and `AUTH_SECRET` to the new random value of at least 32 characters, then save and deploy both together. If the API is suspended, choose **Save only** and continue. Everyone has to sign in again, and links in emails that were already sent stop working. Do not reuse the old secret. After a break-in, also replace the database password and the email service's key, update them in Render, and cancel the old ones.
7. **Open the site.** Turn off Maintenance Mode, or resume the API and make sure it deployed with the new values. Check the `auth secret fingerprint=` line from this start. It must differ from the old fingerprint you wrote down in step 6, or, if you worked out the new secret's fingerprint there, show exactly that value. If it does not, the new secret is not in use: close the site again and repeat step 6. Verify `/health`, `/ready`, and the hosted E2E.
8. **Tell people what to check.** Anything saved after the restore point is not in the copy. That includes new accounts, plan changes, and password changes, so ask anyone who changed or reset their password after the restore point to reset it again. If you cancelled every password in step 5, tell everyone to choose a new one with **Forgot your password?**.
9. **Keep the original for up to 7 days.** Within 7 days of the restore, and once the owner confirms the result, delete the original database and the private list of account numbers. This matches [Data Retention](DATA-RETENTION.md). Keep the number printed in step 4.

   To go back to the original before step 7, set `DATABASE_URL` to its internal URL and deploy. To go back after step 7:

   1. Close the site, and save the `deleted user` lines since step 7.
   2. Delete those accounts again in the original, with the first command in step 4. Do not move its account numbers.
   3. After a break-in, also cancel every password in the original, as in step 5.
   4. Set `DATABASE_URL` to the original's internal URL and `AUTH_SECRET` to another new value, and deploy. Then open the site.
   5. Repeat step 8. Everything saved in the copy is lost too, including new accounts, plan changes, and password changes.

   Then delete the copy and the new list within 7 days.
10. **Update `render.yaml`** to match the database in use before the next Blueprint sync, because a sync sets `DATABASE_URL` from that file.

### Find the deleted accounts

1. Open the API's **Logs** page in Render and set the time range from 10 minutes before the restore point until the site was closed. Check which time zone the page uses.
2. Search for `deleted user`. Each matching line ends with one number, such as `INFO cashflow.storage deleted user 12`. Skip the summary lines that end with `inactive users`.
3. Copy every number to a private note, not to this repository or a GitHub issue. Sample plans are in the list too, and deleting them again is harmless.

Follow these rules:

- Use only lines from that time range.
- Logs are kept for only 7 days. When restoring from a backup file instead of Render's recovery, save the lines since the file was made before they expire.
- The log has no line for an account deleted before this version was deployed, or if the server stopped at that moment. If someone says their account is back, delete it from the app or by its number.
- If part of the time range is missing from the log, tell the owner before opening the site.

## Render dashboard follow-up

Render dashboard access is required to confirm automated backup retention, point-in-time recovery availability, alerting, database access permissions, and the actual production/staging connection string. These settings cannot be verified from this repository.

## Auth deployment note

Registration and login use a process-local per-IP limiter configured by `AUTH_RATE_LIMIT_MAX_ATTEMPTS` and `AUTH_RATE_LIMIT_WINDOW_SECONDS`. Limits for each email address and on emails sent are process-local too. This is useful for a single API instance and is intentionally dependency-free. For multiple API instances, configure an edge/WAF or shared rate-limit store before treating this as a distributed control.