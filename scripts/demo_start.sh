#!/usr/bin/env bash
# One command to bring the demo up for people outside this Mac.
#   scripts/demo_start.sh          check everything, start the tunnel and all servers, verify, print the address
#   scripts/demo_start.sh check    only check that everything is ready (starts nothing)
#   scripts/demo_start.sh stop     stop the tunnel and the servers
set -uo pipefail
cd "$(dirname "$0")/.."
RUN=deploy/demo/run
mkdir -p "$RUN"
ok()   { printf '  ok    %s\n' "$1"; }
warn() { printf '  WARN  %s\n' "$1"; WARNED=1; }
bad()  { printf '  FAIL  %s\n' "$1"; FAILED=1; }
WARNED=0; FAILED=0

preflight() {
  echo "Checking the demo is ready..."
  command -v cloudflared >/dev/null && ok "tunnel program installed ($(cloudflared --version 2>/dev/null | head -1 | cut -c1-40))" || bad "cloudflared is not installed (brew install cloudflared)"
  [ -x "$HOME/.offlineqr/venv/bin/python" ] && ok "Python environment for the API" || bad "missing ~/.offlineqr/venv (the API cannot start)"
  [ -f "$HOME/.offlineqr/builds/next-demo/BUILD_ID" ] && ok "web app is built (build $(cat "$HOME/.offlineqr/builds/next-demo/BUILD_ID" | cut -c1-12))" || bad "web app is not built: run scripts/demo_up.sh web"
  [ -f deploy/demo/signing-seed ] && ok "signing key present" || warn "no signing key yet (a new one is made on first start)"
  [ -L "$HOME/.offlineqr/node_modules" ] && ok "packages linked for the build folder" || warn "~/.offlineqr/node_modules link missing (scripts/demo_up.sh web recreates it)"
  psql -d offlineqr_demo -Atc "select 1" >/dev/null 2>&1 && ok "demo database reachable" || bad "database offlineqr_demo is not reachable (is PostgreSQL running?)"
  [ "$(redis-cli ping 2>/dev/null)" = "PONG" ] && ok "Redis answering" || warn "Redis is not answering (sessions fall back to memory)"
  local free; free=$(df -g . | awk 'NR==2{print $4}')
  [ "${free:-0}" -ge 5 ] && ok "disk space: ${free} GB free" || warn "only ${free} GB of disk free; builds and restarts will be slow"
  local passkeys; passkeys=$(psql -d offlineqr_demo -Atc "select count(*) from webauthn_credentials where status='ACTIVE'" 2>/dev/null || echo "?")
  [ "$passkeys" = "0" ] && ok "no active passkeys: every account starts fresh" || warn "$passkeys active passkey(s) already exist"
  [ -f docs/DEMO-CREDENTIALS.md ] && [ -f docs/DEMO-TESTERS.md ] && ok "account sheets present (docs/DEMO-CREDENTIALS.md, docs/DEMO-TESTERS.md)" || warn "account sheets missing"
  local load; load=$(uptime | sed 's/.*load averages*: *//' | awk '{print $1}')
  awk "BEGIN{exit !($load > 12)}" && warn "this Mac is busy (load $load); startup may take a few minutes" || ok "Mac load is fine ($load)"
}

case "${1:-start}" in
  check) preflight; [ "$FAILED" = 1 ] && { echo "Not ready."; exit 1; } || { echo "Ready. Run scripts/demo_start.sh to go live."; exit 0; } ;;
  stop)  scripts/demo_up.sh stop; pkill -f "cloudflared tunnel" 2>/dev/null || true; pkill -f "caffeinate -i -s -w" 2>/dev/null || true; echo "Tunnel and servers stopped."; exit 0 ;;
esac

preflight
[ "$FAILED" = 1 ] && { echo; echo "Fix the FAIL items above first."; exit 1; }
echo; echo "Starting (about a minute)..."
rm -f "$RUN/url.txt"
scripts/demo_up.sh >"$RUN/up.log" 2>&1 </dev/null
URL=$(cat "$RUN/url.txt" 2>/dev/null || true)
[ -n "$URL" ] || { echo "The tunnel did not start. See $RUN/up.log and $RUN/tunnel.log"; exit 1; }

echo "Verifying every portal at $URL ..."
sleep 15
ALL=1
for p in /student /student/sign-in /login /admin /admin/students /admin/devices /admin/faculty /admin/assurance /dashboard /classes /api/v1/health /api/student-version; do
  code=000
  for try in 1 2 3 4 5 6; do code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$URL$p"); [ "$code" = 200 ] && break; sleep 5; done
  [ "$code" = 200 ] || ALL=0
  printf '  %-18s %s\n' "$p" "$code"
done
echo
if [ "$ALL" = 1 ]; then
  echo "LIVE. Send this address to the testers:"; echo "  $URL"
  echo "  Student app: $URL/student      Faculty and ICT sign-in: $URL/login      ICT portal: $URL/admin"
else
  echo "Started, but some pages did not answer. Address: $URL  (try again in a minute, or run scripts/demo_up.sh)"; exit 1
fi
