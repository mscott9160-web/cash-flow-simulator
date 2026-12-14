#!/usr/bin/env bash
# Keeps one GitHub issue per staging problem: opened and assigned on failure,
# reminded at most once a day while it continues, and closed on recovery.
# Usage: staging_alert.sh <label> <title> <ok|failed> <details>
# This repository is public, so details must never include secrets, tokens, or user data.
set -euo pipefail

label=$1 title=$2 status=$3 details=$4
now=$(date -u +'%Y-%m-%d %H:%M UTC')
run_url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
runbook="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/master/docs/OBSERVABILITY.md#responding-to-a-staging-alert"
# "<number> <last update, in seconds>", or empty when no issue is open.
current=$(gh issue list --state open --label "$label" --limit 1 \
  --json number,updatedAt --jq '.[] | "\(.number) \(.updatedAt | fromdate)"')
read -r open_issue updated <<< "$current"

if [[ $status == ok ]]; then
  if [[ -n $open_issue ]]; then
    gh issue close "$open_issue" --comment "Recovered. First passing check: $now. [Workflow run]($run_url)"
  fi
elif [[ -z $open_issue ]]; then
  gh label create "$label" --color B60205 --description "Opened and closed by staging monitoring" --force
  gh issue create --title "$title" --label "$label" --assignee "$GITHUB_REPOSITORY_OWNER" --body "$details

- First failing check: $now
- [Workflow run]($run_url)
- [What to do]($runbook)

This issue closes by itself when the check passes."
elif (( $(date +%s) - updated >= 86400 )); then
  gh issue comment "$open_issue" --body "Still failing at $now. $details [Workflow run]($run_url)"
fi
