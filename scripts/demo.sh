#!/usr/bin/env bash
# Runs the full testnet demo and saves the output to reports/raw/demo.log (git-ignored).
set -o pipefail
cd "$(dirname "$0")/.." || exit 1
mkdir -p reports/raw
npx tsx src/cli.ts demo 2>&1 | tee reports/raw/demo.log
