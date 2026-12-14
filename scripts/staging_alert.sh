#!/usr/bin/env bash
# Keeps one GitHub issue per staging problem: opened and assigned on failure, closed on recovery.
# Usage: staging_alert.sh <label> <title> <ok|failed> <details>
# This repository is public, so details must never include secrets, tokens, or user data.
set -euo pipefail

label=$1 title=$2 status=$3 details=$4
now=$(date -u +'%Y-%m-%d %H:%M UTC')
run_url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
runbook="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/master/docs/OBSERVABILITY.md#responding-to-a-staging-alert"
open_issue=$(gh issue list --state open --label "$label" --limit 1 --json number --jq '.[0].number // empty')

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
fi
