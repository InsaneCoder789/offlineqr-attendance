#!/usr/bin/env bash
# Start the whole demo: database-backed API, the production portal build, one proxy and one public HTTPS tunnel.
# Usage: scripts/demo_up.sh        (start or restart everything)
#        scripts/demo_up.sh stop
set -euo pipefail
cd "$(dirname "$0")/.."
RUN=deploy/demo/run
mkdir -p "$RUN"
# Signing seed for this demo: created once, kept across restarts (it is a secret; Git ignores it).
SEED_FILE=deploy/demo/signing-seed
[ -f "$SEED_FILE" ] || { python3 -c "import os,base64;print(base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('='))" >"$SEED_FILE"; chmod 600 "$SEED_FILE"; }
DB="${DEMO_DB:-offlineqr_demo}"
# Run Python from an environment outside the iCloud-synced Documents folder: macOS can evict files there when the disk is nearly full.
PYBIN="${DEMO_PYTHON:-$HOME/.offlineqr/venv/bin/python}"
[ -x "$PYBIN" ] || PYBIN=.venv/bin/python
DIST=.next-demo
PLACEHOLDER_HOST="api-placeholder.offlineqr.test"

if [ "${1:-}" = "api" ]; then
  kill "$(cat "$RUN/api.pid")" 2>/dev/null || true
  # Wait for the old server to let go of the port (it waits for open connections to close).
  for _ in $(seq 1 10); do lsof -nP -iTCP:8010 -sTCP:LISTEN >/dev/null 2>&1 || break; sleep 1; done
  lsof -nP -tiTCP:8010 -sTCP:LISTEN 2>/dev/null | xargs kill -9 2>/dev/null || true
  URL=$(cat "$RUN/url.txt"); HOST=${URL#https://}
  APP_ENV=development DATABASE_URL="postgresql://localhost/$DB" REDIS_REQUIRED=false DEMO_NO_TIME_LIMITS=1 \
    CORS_ALLOWED_ORIGINS="$URL" WEBAUTHN_RP_ID="$HOST" WEBAUTHN_ORIGINS="$URL" \
    INSTITUTION_SIGNING_SEED_B64URL="$(cat "$SEED_FILE")" FACULTY_COOKIE_SECURE=true PYTHONPATH=. \
    nohup "$PYBIN" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8010 >"$RUN/api.log" 2>&1 </dev/null &
  echo $! >"$RUN/api.pid"; echo "API restarted on $URL"; exit 0
fi

# The phone keeps app files in its own offline cache, keyed by file name. A new address or a new build changes what is in
# those files, so the cache version changes too: old phones then drop their stale copies and reload by themselves.
bump_sw() { /usr/bin/sed -i '' "s#const VERSION = \"[^\"]*\";#const VERSION = \"$1\";#" faculty-portal/public/student-sw.js; }

# Build output lives outside the iCloud-synced Documents folder (macOS can evict or duplicate files there, which broke a
# build). faculty-portal/.next-demo is only a link to it.
LOCAL_BUILDS="$HOME/.offlineqr/builds"
# Node finds packages by walking up from a file, so the local builds need the project's packages one level up.
ln -sfn "$PWD/faculty-portal/node_modules" "$HOME/.offlineqr/node_modules"
link_dist() { mkdir -p "$LOCAL_BUILDS/$1"; if [ ! -L "faculty-portal/.$1" ]; then rm -rf "faculty-portal/.$1"; ln -s "$LOCAL_BUILDS/$1" "faculty-portal/.$1"; fi; }

if [ "${1:-}" = "web" ]; then
  # Rebuild the portal after a code change. The new build is made beside the running one and swapped in at the end, so the
  # site is only down for a few seconds. The public address stays the same.
  URL=$(cat "$RUN/url.txt"); HOST=${URL#https://}
  rm -rf "$LOCAL_BUILDS/next-demo-new"; link_dist next-demo-new; link_dist next-demo
  (cd faculty-portal && NEXT_DIST_DIR=.next-demo-new NEXT_PUBLIC_BUILD_ID="$(date +%s)" NEXT_PUBLIC_ATTENDANCE_API_BASE="https://$PLACEHOLDER_HOST" npx next build >"../$RUN/build.log" 2>&1) || { echo "Build failed; see $RUN/build.log"; exit 1; }
  git checkout faculty-portal/tsconfig.json faculty-portal/next-env.d.ts 2>/dev/null || true
  LC_ALL=C find "$LOCAL_BUILDS/next-demo-new/" -type f \( -name '*.js' -o -name '*.json' -o -name '*.html' -o -name '*.rsc' -o -name '*.body' -o -name '*.meta' -o -name '*.txt' \) -print0 \
    | xargs -0 /usr/bin/sed -i '' "s#$PLACEHOLDER_HOST#$HOST#g"
  kill "$(cat "$RUN/web.pid")" 2>/dev/null || true
  pkill -f "next start --hostname 127.0.0.1 --port 5191" 2>/dev/null || true
  rm -rf "$LOCAL_BUILDS/next-demo-old"; mv "$LOCAL_BUILDS/next-demo" "$LOCAL_BUILDS/next-demo-old" 2>/dev/null || true
  mv "$LOCAL_BUILDS/next-demo-new" "$LOCAL_BUILDS/next-demo"
  echo "$HOST" >"$RUN/api-host"
  bump_sw "b$(date +%s)"
  (
    cd faculty-portal
    NEXT_DIST_DIR=.next-demo nohup npx next start --hostname 127.0.0.1 --port 5191 >"../$RUN/web.log" 2>&1 </dev/null &
    echo $! >"../$RUN/web.pid"
  ) >/dev/null 2>&1
  rm -rf "$LOCAL_BUILDS/next-demo-old"
  echo "Web app rebuilt on $URL"; exit 0
fi

stop() {
  for f in "$RUN"/*.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null || true; rm -f "$f"; done
}
stop
[ "${1:-}" = "stop" ] && { echo "Demo stopped."; exit 0; }

# 1. Public HTTPS address for the proxy. Passkeys and the camera need HTTPS on a phone.
nohup cloudflared tunnel --no-autoupdate --protocol http2 --edge-ip-version 4 --url http://127.0.0.1:5190 >"$RUN/tunnel.log" 2>&1 &
echo $! >"$RUN/tunnel.pid"
URL=""
for _ in $(seq 1 60); do
  URL=$(grep -aEo 'https://[a-z0-9-]+\.trycloudflare\.com' "$RUN/tunnel.log" | head -1 || true)
  [ -n "$URL" ] && break; sleep 1
done
[ -n "$URL" ] || { echo "Tunnel did not start; see $RUN/tunnel.log"; exit 1; }
HOST=${URL#https://}

# 2. Point the built portal at this address. The build holds a placeholder host; swap just the host so that
#    https and wss addresses both follow.
CURRENT=$(cat "$RUN/api-host" 2>/dev/null || echo "$PLACEHOLDER_HOST")
if [ "$CURRENT" != "$HOST" ]; then
  link_dist next-demo; LC_ALL=C find "$LOCAL_BUILDS/next-demo/" -type f \( -name '*.js' -o -name '*.json' -o -name '*.html' -o -name '*.rsc' -o -name '*.body' -o -name '*.meta' -o -name '*.txt' \) -print0 \
    | xargs -0 /usr/bin/sed -i '' "s#$CURRENT#$HOST#g"
  echo "$HOST" >"$RUN/api-host"
  bump_sw "h$(echo "$HOST" | md5 | cut -c1-8)"
fi

# 3. API on the demo database.
APP_ENV=development DATABASE_URL="postgresql://localhost/$DB" REDIS_REQUIRED=false DEMO_NO_TIME_LIMITS=1 \
  CORS_ALLOWED_ORIGINS="$URL" WEBAUTHN_RP_ID="$HOST" WEBAUTHN_ORIGINS="$URL" \
  INSTITUTION_SIGNING_SEED_B64URL="$(cat "$SEED_FILE")" \
  FACULTY_COOKIE_SECURE=true PYTHONPATH=. \
  nohup "$PYBIN" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8010 >"$RUN/api.log" 2>&1 &
echo $! >"$RUN/api.pid"

# 4. Portal (production build) and the proxy in front of both.
(
  cd faculty-portal
  NEXT_DIST_DIR=$DIST nohup npx next start --hostname 127.0.0.1 --port 5191 >"../$RUN/web.log" 2>&1 </dev/null &
  echo $! >"../$RUN/web.pid"
) >/dev/null 2>&1
nohup node deploy/demo/proxy.mjs >"$RUN/proxy.log" 2>&1 &
echo $! >"$RUN/proxy.pid"

# Keep the Mac awake for as long as the demo runs.
nohup caffeinate -i -s -w "$(cat "$RUN/proxy.pid")" >/dev/null 2>&1 &
echo $! >"$RUN/caffeinate.pid"

echo "Demo address: $URL"
echo "$URL" >"$RUN/url.txt"
