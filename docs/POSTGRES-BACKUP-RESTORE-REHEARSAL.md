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

## Render point-in-time recovery

**Status:** Approved by the owner on 2026-12-14. Steps 1 to 3 were rehearsed on 2026-12-14; steps 4 to 6 were not. Results are in [OPERATIONS-DECISION.md](OPERATIONS-DECISION.md).

The service owner approves every restore, service switch, and database deletion.

1. Record the incident time in UTC and choose a restore point before it. Render requires it to be at least 10 minutes old and within the recovery window.
2. On the database's **Recovery** page, choose **Restore database**, give the copy a new name, and copy the existing settings. This creates a separate, paid database and leaves the original in place.
3. Verify the copy before using it: run the API locally against its external URL, entered privately, then check `/ready`, login, an export, and a projection. The copy inherits the original's network rules, which block external access, so temporarily allow only your own IP address on the copy.
4. Set the API's `DATABASE_URL` to the copy's internal URL in Render and deploy. Writes made to the original after the restore point will not be in the copy.
5. Verify `/health`, `/ready`, and the hosted E2E. To roll back, set `DATABASE_URL` to the original database's internal URL and deploy again. Writes made to the copy will not be in the original.
6. Keep the original until the owner confirms the result. Update `render.yaml` to match the database in use before the next Blueprint sync, because a sync sets `DATABASE_URL` from that file.

## Render dashboard follow-up

Render dashboard access is required to confirm automated backup retention, point-in-time recovery availability, alerting, database access permissions, and the actual production/staging connection string. These settings cannot be verified from this repository.

## Auth deployment note

Registration and login use a process-local per-IP limiter configured by `AUTH_RATE_LIMIT_MAX_ATTEMPTS` and `AUTH_RATE_LIMIT_WINDOW_SECONDS`. Limits for each email address and on emails sent are process-local too. This is useful for a single API instance and is intentionally dependency-free. For multiple API instances, configure an edge/WAF or shared rate-limit store before treating this as a distributed control.