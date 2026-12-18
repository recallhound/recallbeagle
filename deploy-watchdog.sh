#!/bin/bash
# Publishes the morning email Worker (worker/watchdog.js) to Cloudflare as "rb-watchdog".
#
#   ./deploy-watchdog.sh          daily email at 14:00 UTC (9 am Eastern in winter, 10 am in summer)
#   TEST=1 ./deploy-watchdog.sh   prints a private link that sends one "TEST:" email
#                                 (run the plain command afterwards to close the link)
#
# Keys live only in this Mac's Keychain and in Cloudflare, never in this folder or git:
#   recallbeagle-cloudflare-deploy     can publish Workers (asked for the first time, if missing)
#   recallbeagle-cloudflare-analytics  read-only traffic key, copied into the Worker for visit counts
# The alert address is in .alert-to (not in git; the repository is public).
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
ACCOUNT="4b6c72b30e550710fc54ff17bee283fa"
key() { security find-generic-password -a "$USER" -s "$1" -w 2>/dev/null; }

if ! key recallbeagle-cloudflare-deploy >/dev/null; then
  echo "First time: paste the Cloudflare key that can publish Workers, then press Return."
  echo "(It won't show on screen. You'll be asked twice. It is saved in this Mac's Keychain.)"
  security add-generic-password -a "$USER" -s recallbeagle-cloudflare-deploy -w
fi
export CLOUDFLARE_API_TOKEN="$(key recallbeagle-cloudflare-deploy)"
export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT"
TO="$(cat .alert-to)"

# TEST=1 also opens a private one-time test link (on workers.dev) that sends the
# email right away and shows the result; the plain command closes it again.
CRON="0 14 * * *"   # 14:00 UTC = 9 am Eastern in winter, 10 am in summer
if [ "${TEST:-}" = "1" ]; then FORCE=1; DEV=true; KEY="$(openssl rand -hex 16)"; else FORCE=0; DEV=false; KEY=""; fi

mkdir -p .wrangler
cat > .wrangler/watchdog.jsonc <<CFG
{
  "name": "rb-watchdog",
  "main": "../worker/watchdog.js",
  "compatibility_date": "2026-11-01",
  "account_id": "$ACCOUNT",
  "workers_dev": $DEV,
  "preview_urls": false,
  "triggers": { "crons": ["$CRON"] },
  "vars": { "ALERT_TO": "$TO", "FORCE_TEST": "$FORCE", "TEST_KEY": "$KEY" },
  "send_email": [{ "name": "ALERT", "destination_address": "$TO" }]
}
CFG
npx --yes wrangler@4 deploy -c .wrangler/watchdog.jsonc

if key recallbeagle-cloudflare-analytics >/dev/null; then
  key recallbeagle-cloudflare-analytics | npx --yes wrangler@4 secret put CF_ANALYTICS_TOKEN -c .wrangler/watchdog.jsonc >/dev/null
  echo "Visit counts: connected."
fi

if [ "$FORCE" = "1" ]; then
  echo "TEST LINK (opening it sends one TEST email now): https://rb-watchdog.recallhound.workers.dev/$KEY"
else
  echo "Done. The morning email is set for every day at 14:00 UTC."
fi
