#!/usr/bin/env bash
# Runs the whole end-to-end suite from a clean slate: fresh local database, mocks, page server, Worker.
# Usage: bash tests/e2e/run.sh   (set PDFJS_DIR to a local pdfjs-dist/build folder if cdnjs is unreachable)
set -e
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
cleanup() { kill $MOCKS $WEB $WORKER 2>/dev/null || true; }
trap cleanup EXIT
cp tests/e2e/dev.vars.example worker/.dev.vars
[ -f tests/e2e/node_modules/axe-core/axe.min.js ] || npm i --no-save --prefix tests/e2e axe-core@4 >/dev/null 2>&1 || echo "axe-core not installed; skipping accessibility rules"
rm -rf worker/.wrangler/state tests/e2e/calls.log
(cd worker && npx wrangler d1 migrations apply resume-tailor --local >/dev/null 2>&1)
node tests/e2e/mocks.mjs > /tmp/rt-mocks.log 2>&1 & MOCKS=$!
(cd docs && exec python3 -m http.server 8000) > /tmp/rt-web.log 2>&1 & WEB=$!
(cd worker && exec npx wrangler dev --port 8787) > /tmp/rt-worker.log 2>&1 & WORKER=$!
for i in $(seq 1 60); do curl -s localhost:8787/api/health >/dev/null 2>&1 && curl -s localhost:8000/ >/dev/null 2>&1 && break; sleep 1; done
# ONLY=e2e or ONLY=nav runs one of the two scripts.
[ "$ONLY" = nav ] || python3 tests/e2e/e2e.py || E2E_FAILED=1
# nav.py signs in as the same test user, so let the per-minute rate limit window from e2e.py pass first.
[ -n "$ONLY" ] || sleep 61
[ "$ONLY" = e2e ] || python3 tests/e2e/nav.py
[ -z "$E2E_FAILED" ]
