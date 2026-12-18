#!/usr/bin/env bash
# One command, every security check. Exit status 0 means nothing known is wrong.
#
#   scripts/security_gate.sh            # everything, on throwaway databases
#   scripts/security_gate.sh --quick    # static checks and audits only (no tests, no live attacks)
#   scripts/security_gate.sh --strict   # a missing scanner (gitleaks) counts as a failure, as in CI
#
# It never touches your development database: tests and live attacks run on a scratch database that is dropped at
# the end, on its own Redis number.
set -uo pipefail
cd "$(dirname "$0")/.."

QUICK=0; STRICT=0
for arg in "$@"; do case "$arg" in --quick) QUICK=1 ;; --strict) STRICT=1 ;; esac; done
[ -n "${CI:-}" ] && STRICT=1

PY="${PYTHON:-.venv/bin/python}"; [ -x "$PY" ] || PY=python3
SCRATCH="offlineqr_test_gate_$$"
API_PORT="${GATE_API_PORT:-8231}"
RESULTS=(); FAILED=0; API_PID=""
OUT="${GATE_OUT:-security/out}"; mkdir -p "$OUT"

cleanup() {
  [ -n "$API_PID" ] && kill "$API_PID" 2>/dev/null
  dropdb --if-exists "$SCRATCH" 2>/dev/null
}
trap cleanup EXIT

stage() {  # stage "name" command...
  local name="$1"; shift
  printf '\n== %s\n' "$name"
  if "$@"; then RESULTS+=("pass  $name"); else RESULTS+=("FAIL  $name"); FAILED=1; fi
}
skip() { RESULTS+=("skip  $1 ($2)"); [ "$STRICT" = 1 ] && { RESULTS[-1]="FAIL  $1 ($2)"; FAILED=1; }; }

stage "Crypto inventory and quantum-readiness policy" "$PY" scripts/crypto_inventory.py --report "$OUT"
if "$PY" -m bandit --version >/dev/null 2>&1; then
  stage "Python static analysis (bandit)" "$PY" -m bandit -q -r backend/app -b .bandit-baseline.json -ll
else skip "Python static analysis (bandit)" "bandit not installed"; fi
if "$PY" -m pip_audit --version >/dev/null 2>&1; then
  stage "Python dependency audit (pip-audit)" "$PY" -m pip_audit -r backend/requirements.txt --strict
else skip "Python dependency audit (pip-audit)" "pip-audit not installed"; fi
stage "Portal dependency audit (npm audit, all packages)" npm --prefix faculty-portal audit --audit-level=low
if command -v gitleaks >/dev/null 2>&1; then
  stage "Secret scan (gitleaks)" gitleaks detect --source . --redact --no-banner
elif docker info >/dev/null 2>&1; then
  stage "Secret scan (gitleaks)" docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:v8.21.2 detect --source /repo --redact --no-banner
else skip "Secret scan (gitleaks)" "neither gitleaks nor Docker is available"; fi

if [ "$QUICK" = 0 ]; then
  createdb "$SCRATCH" && DB_NAME="$SCRATCH" bash scripts/db_reset.sh >/dev/null 2>&1
  export DATABASE_URL="postgresql://localhost/$SCRATCH" REDIS_URL="redis://127.0.0.1:6379/8"
  MODULES=(); for f in backend/tests/test_*.py; do m="${f%.py}"; MODULES+=("${m//\//.}"); done
  stage "Backend tests (scratch database)" "$PY" -m unittest "${MODULES[@]}"
  stage "Portal tests" npm --prefix faculty-portal test
  stage "Portal type check" bash -c 'cd faculty-portal && npx tsc --noEmit -p . 2>&1 | grep -E "^src/" && exit 1 || exit 0'
  stage "Portal production build" npm --prefix faculty-portal run build

  # Live attacks against the API started the way staging starts it.
  DB_NAME="$SCRATCH" bash scripts/db_reset.sh >/dev/null 2>&1
  INGEST="$("$PY" -c 'import secrets; print(secrets.token_urlsafe(24))')"
  SEED="$("$PY" -c 'import secrets; print(secrets.token_urlsafe(32)[:43])')"
  APP_ENV=staging DATABASE_URL="$DATABASE_URL" REDIS_URL="$REDIS_URL" TRUSTED_PROXY_HOPS=0 CAMPUS_EGRESS_CIDRS=203.0.113.0/24 \
    INSTITUTION_SIGNING_KEY_ID=institution-root-2026-01 INSTITUTION_SIGNING_SEED_B64URL="$SEED" WIFI_INGEST_TOKEN="$INGEST" \
    WEBAUTHN_RP_ID=localhost WEBAUTHN_ORIGINS=https://localhost PASSWORD_AUTH_ENABLED=true FACULTY_COOKIE_SECURE=true \
    CORS_ALLOWED_ORIGINS=https://localhost "$PY" -m uvicorn backend.app.main:app --host 127.0.0.1 --port "$API_PORT" \
    --no-server-header >"$OUT/api.log" 2>&1 &
  API_PID=$!
  for _ in $(seq 1 40); do curl -sf "http://127.0.0.1:$API_PORT/api/v1/health/ready" >/dev/null && break; sleep 1; done
  stage "API penetration probe" "$PY" scripts/pentest_api.py --base "http://127.0.0.1:$API_PORT" --report "$OUT/pentest-report.json"
  stage "Web presence attack suite (14 scenarios)" "$PY" scripts/attack_suite.py --base "http://127.0.0.1:$API_PORT" \
    --ingest-token "$INGEST" --database-url "$DATABASE_URL" --report "$OUT/attack-report.json"
fi

printf '\n== Summary\n'; printf '%s\n' "${RESULTS[@]}"
[ "$FAILED" = 0 ] && echo "Security gate passed." || echo "Security gate FAILED."
exit "$FAILED"
