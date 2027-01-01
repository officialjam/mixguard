#!/usr/bin/env bash
# One command to check MixGuard on this machine over the real Nym mixnet:
#   bash scripts/live-check.sh
#
# Runs: npm install, the offline tests, the day-1 spike, a read-only checkup of a
# sample address (no personal wallet), and the Routing Report.
# Everything printed is also saved to reports/raw/live-check.log (git-ignored).
# No wallet keys are needed and no transactions are sent.

set -u
cd "$(dirname "$0")/.." || exit 1
mkdir -p reports/raw
LOG=reports/raw/live-check.log
exec > >(tee "$LOG") 2>&1

echo "== MixGuard live check, $(date)"
echo "== macOS $(sw_vers -productVersion 2>/dev/null || uname -sr), node $(node -v 2>/dev/null || echo 'NOT INSTALLED'), npm $(npm -v 2>/dev/null || echo '-')"

if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit((a===22&&b>=17)||(a===24&&b>=2)||a>=25?0:1)' 2>/dev/null; then
  echo "Node.js 24.2 or newer is needed. Install it with:  brew install node@24   (or: nvm install 24)"
  exit 1
fi

step() {
  local name="$1"
  shift
  echo
  echo "== STEP: $name"
  local start=$SECONDS
  "$@"
  local code=$?
  echo "== RESULT: $name -> exit $code ($((SECONDS - start)) s)"
}

step "npm install" npm install --no-audit --no-fund
step "offline tests" npm test
step "day-1 spike (tunnel, source IP, BSC reads)" npm run spike
step "checkup of a sample address with approval discovery" \
  npm run mixguard -- checkup --address 0x000000000000000000000000000000000000dEaD --discover --blocks 5000
step "Routing Report" npm run report

echo
echo "== DONE. Full log: $LOG"
echo "== Report: reports/ROUTING_REPORT.md"
