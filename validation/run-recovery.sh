#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export NEXT_TELEMETRY_DISABLED=1 NEXT_IGNORE_INCORRECT_LOCKFILE=1 npm_config_offline=true
export AUTH_RECOVERY_ORIGIN=http://127.0.0.1:3147 AUTH_RECOVERY_STATE_KEY="$(printf '12%.0s' {1..32})"
export NEXT_PUBLIC_SUPABASE_URL=https://fake-auth.example.test NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=fixture
export E06_FIXTURE_CODE="$(mktemp /tmp/e06-fixture.XXXXXX)"
export E06_EVIDENCE_DIR="$(mktemp -d /tmp/e06-evidence.XXXXXX)"
NODE_OPTIONS="--require=$PWD/validation/provider-fixture.cjs" ./node_modules/.bin/next dev --webpack --hostname 127.0.0.1 --port 3147 >"$E06_EVIDENCE_DIR/next.log" 2>&1 &
pid=$!
trap 'cp -f "$E06_EVIDENCE_DIR"/* validation/ 2>/dev/null || true; rm -rf "$E06_EVIDENCE_DIR"; kill "$pid" 2>/dev/null || true; rm -f "$E06_FIXTURE_CODE"' EXIT
for i in $(seq 1 30); do curl -fsS http://127.0.0.1:3147/auth/recovery >/dev/null 2>&1 && break; kill -0 "$pid"; sleep 1; done
curl -fsS http://127.0.0.1:3147/auth/recovery >/dev/null
node --test validation/recovery-state.test.mjs validation/recovery-browser.cjs | tee "$E06_EVIDENCE_DIR/test.log"
