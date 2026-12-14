#!/usr/bin/env bash
# Keeps one GitHub issue per staging problem: opened and assigned on failure,
# commented on when the details change or a day has passed, and closed on recovery.
# Usage: staging_alert.sh <label> <title> <ok|failed> <details>
# This repository is public, so details must never include secrets, tokens, or user data.
set -euo pipefail

label=$1 title=$2 status=$3 details=$4
now=$(date -u +'%Y-%m-%d %H:%M UTC')
run_url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
runbook="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/master/docs/OBSERVABILITY.md#responding-to-a-staging-alert"

# The body's first line holds the current details and a hidden marker holds the last notice time.
# Only maintainers can edit the body, so other people's comments cannot delay a reminder.
body="$details

- Last notice: $now
- [Workflow run]($run_url)
- [What to do]($runbook)

This issue closes by itself when the check passes.
<!-- notified:$(date +%s) -->"

current=$(gh issue list --state open --label "$label" --limit 1 --json number,body --jq '
  .[] | [.number, ((.body | capture("notified:(?<t>[0-9]+)") | .t) // "0"), (.body | split("\n")[0] | rtrimstr("\r"))] | @tsv')
IFS=$'\t' read -r open_issue notified open_details <<< "$current"

if [[ $status == ok ]]; then
  if [[ -n $open_issue ]]; then
    gh issue close "$open_issue" --comment "Recovered. First passing check: $now. [Workflow run]($run_url)"
  fi
  exit
fi

if [[ -z $open_issue ]]; then
  gh label create "$label" --color B60205 --description "Opened and closed by staging monitoring" --force
  # Marked as not yet notified, so the next run retries if the comment below fails.
  open_issue=$(gh issue create --title "$title" --label "$label" --assignee "$GITHUB_REPOSITORY_OWNER" \
    --body "${body/notified:*/notified:0 -->}")
  notified=0
fi

# 22 hours rather than 24, so a daily check that starts slightly early still reminds.
if [[ $details != "$open_details" ]] || (( $(date +%s) - notified >= 79200 )); then
  # The assignment email says only "Assigned". Comment emails include their text.
  gh issue comment "$open_issue" --body "$details. Checked $now. [What to do]($runbook) | [Workflow run]($run_url)"
  gh issue edit "$open_issue" --body "$body"
fi
