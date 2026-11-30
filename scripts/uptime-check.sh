#!/usr/bin/env bash
# Checks that the dashboard and the marketing site answer, and keeps one GitHub issue in step with the result:
# opened (labelled "uptime") when a check fails three times in a row, commented and closed when everything answers again.
# Run by .github/workflows/uptime.yml every 5 minutes. Needs GH_TOKEN and GITHUB_REPOSITORY; DRY_RUN=1 prints instead of writing.
# A failing check is retried twice, 20 seconds apart, so a deploy's few seconds of restart do not open an issue.
set -uo pipefail

# UPTIME_URLS (space-separated) replaces the list, for a dry run against an address that is down.
read -r -a CHECKS <<< "${UPTIME_URLS:-https://app.seoconsole.app/login https://seoconsole.app/}"
TRIES="${TRIES:-3}"
PAUSE="${PAUSE:-20}"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
LABEL="uptime"
TITLE="Site down: SEOConsole is not answering"

probe() { # prints "status seconds" for one URL
	curl -sS -o /dev/null -L --max-redirs 3 --max-time 15 -A "SEOConsole-uptime/1 (+https://github.com/$REPO)" -w '%{http_code} %{time_total}' "$1" 2>/dev/null || echo "000 15"
}

down=()
report=""
for url in "${CHECKS[@]}"; do
	ok=0
	for ((i = 1; i <= TRIES; i++)); do
		read -r code secs < <(probe "$url")
		if [[ "$code" =~ ^(2|3)[0-9][0-9]$ ]]; then ok=1; break; fi
		last="$code"
		[[ $i -lt $TRIES ]] && sleep "$PAUSE"
	done
	if [[ $ok -eq 1 ]]; then
		report+="- ✅ $url answered $code in ${secs}s"$'\n'
	else
		down+=("$url")
		report+="- ❌ $url failed $TRIES times (last answer: ${last:-none}; 000 means no answer within 15 s)"$'\n'
	fi
done
now="$(date -u +'%Y-%m-%d %H:%M UTC')"
echo "$report"

gh_api() { if [[ "${DRY_RUN:-0}" == 1 ]]; then echo "DRY_RUN gh api $*" >&2; else gh api "$@"; fi; }
open_issue="$(gh api "repos/$REPO/issues?state=open&labels=$LABEL&per_page=1" --jq '.[0].number // empty' 2>/dev/null || true)"

if [[ ${#down[@]} -gt 0 ]]; then
	if [[ -z "$open_issue" ]]; then
		body="SEOConsole stopped answering at about **$now** (checked from GitHub Actions every 5 minutes, three tries 20 seconds apart)."$'\n\n'"$report"$'\n'"Likely causes seen before: a deploy building on the same server, or the container stopped. Openship shows the deployments and logs. This issue closes by itself when every check answers again."$'\n\n'"---"$'\n'"_Opened by the uptime workflow (.github/workflows/uptime.yml)._"
		gh_api -X POST "repos/$REPO/labels" -f name="$LABEL" -f color="d73a4a" -f description="Opened and closed by the uptime workflow" >/dev/null 2>&1 || true
		gh_api -X POST "repos/$REPO/issues" -f title="$TITLE" -f body="$body" -f "labels[]=$LABEL" --jq '.html_url'
	else
		echo "Still down; issue #$open_issue is already open."
	fi
	exit 1
fi

if [[ -n "$open_issue" ]]; then
	gh_api -X POST "repos/$REPO/issues/$open_issue/comments" -f body="Back up at about **$now**."$'\n\n'"$report" >/dev/null
	gh_api -X PATCH "repos/$REPO/issues/$open_issue" -f state=closed -f state_reason=completed >/dev/null
	echo "Closed issue #$open_issue: everything answers again."
fi
