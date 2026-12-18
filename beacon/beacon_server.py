#!/usr/bin/env python3
"""Room beacon: serves a short-lived token that proves a phone is on this room's network.

Standard library only. One instance per room, on a small always-on device (a Raspberry Pi, a mini PC
or a VM with a leg on the room VLAN). See README.md for the network setup.

Environment:
    BEACON_ROOM             room name exactly as in the timetable (case-insensitive), e.g. "LH-204"
    BEACON_KEY              the room key shown once by the admin console (base64url)
    BEACON_KEY_FILE         alternative to BEACON_KEY: path to a file holding the key
    BEACON_BIND             listen address (default 0.0.0.0)
    BEACON_PORT             listen port (default 8443 with TLS, 8080 without)
    BEACON_TLS_CERT         path to the certificate chain (PEM); with BEACON_TLS_KEY enables HTTPS
    BEACON_TLS_KEY          path to the private key (PEM)
    BEACON_ALLOWED_ORIGINS  comma separated web app origins allowed to read the token (default: any)
    BEACON_NTP_SERVER       SNTP server for the clock check (default pool.ntp.org, "off" to disable)

The token algorithm must stay identical to backend/app/presence_network.py (beacon_token).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import socket
import ssl
import struct
import sys
import threading
import time
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

WINDOW_SECONDS = 10
TOKEN_BYTES = 16
DOMAIN = b"OFFLINEQR_BEACON_V1\x00"
CLOCK_WARN_SECONDS = 2.0

log = logging.getLogger("beacon")


def room_key(room: str) -> str:
    return " ".join((room or "").split()).casefold()


def decode_key(text: str) -> bytes:
    text = text.strip()
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def make_token(key: bytes, room: str, now: float) -> tuple[str, int]:
    """Return (token, valid_until_epoch_seconds) for the window containing ``now``."""
    window = int(now) // WINDOW_SECONDS
    message = DOMAIN + room_key(room).encode("utf-8") + b"\x00" + str(window).encode("ascii")
    digest = hmac.new(key, message, hashlib.sha256).digest()[:TOKEN_BYTES]
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii"), (window + 1) * WINDOW_SECONDS


def sntp_offset(server: str, timeout: float = 2.0) -> float | None:
    """Seconds this clock is ahead of the NTP server (negative when behind), or None when unreachable."""
    packet = b"\x1b" + 47 * b"\0"
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.settimeout(timeout)
            sent = time.time()
            sock.sendto(packet, (server, 123))
            data, _ = sock.recvfrom(512)
            received = time.time()
    except OSError:
        return None
    if len(data) < 48:
        return None
    seconds, fraction = struct.unpack("!II", data[40:48])
    server_time = seconds - 2208988800 + fraction / 2**32
    return ((sent + received) / 2) - server_time


class State:
    def __init__(self, room: str, key: bytes, origins: list[str]) -> None:
        self.room, self.key, self.origins = room, key, origins
        self.clock_offset: float | None = None
        self.clock_checked_at: float | None = None


def make_handler(state: State):
    class Handler(BaseHTTPRequestHandler):
        server_version = "OfflineQRBeacon"
        sys_version = ""

        def log_message(self, fmt, *args):  # keep student addresses out of the logs
            return

        def _cors(self) -> None:
            origin = self.headers.get("Origin")
            if state.origins:
                if origin in state.origins:
                    self.send_header("Access-Control-Allow-Origin", origin)
                    self.send_header("Vary", "Origin")
            else:
                self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            # Chrome Private Network Access: a public HTTPS page may call this private address only if
            # the preflight answer opts in.
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "600")

        def _json(self, status: int, body: dict) -> None:
            data = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(204)
            self._cors()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            path = self.path.split("?", 1)[0]
            if path == "/token":
                token, valid_until = make_token(state.key, state.room, time.time())
                self._json(200, {"token": token,
                                 "valid_until": datetime.fromtimestamp(valid_until, UTC).isoformat().replace("+00:00", "Z")})
            elif path == "/health":
                offset = state.clock_offset
                self._json(200, {"ok": True, "clock_offset_seconds": None if offset is None else round(offset, 3),
                                 "clock_ok": offset is None or abs(offset) <= CLOCK_WARN_SECONDS})
            else:
                self._json(404, {"error": "not_found"})

    return Handler


def check_clock(state: State, server: str) -> None:
    offset = sntp_offset(server)
    state.clock_offset, state.clock_checked_at = offset, time.time()
    if offset is None:
        log.warning("could not reach %s to check the clock; tokens need a correct clock (within a few seconds)", server)
    elif abs(offset) > CLOCK_WARN_SECONDS:
        log.warning("system clock is %.1f seconds off %s; tokens will be rejected until it is fixed (enable NTP)", offset, server)
    else:
        log.info("clock is within %.2f seconds of %s", abs(offset), server)


def _clock_loop(state: State, server: str) -> None:
    while True:
        time.sleep(600)
        check_clock(state, server)


def load_key() -> bytes:
    path = os.environ.get("BEACON_KEY_FILE")
    raw = open(path, encoding="ascii").read() if path else os.environ.get("BEACON_KEY", "")
    if not raw.strip():
        raise SystemExit("Set BEACON_KEY or BEACON_KEY_FILE to the room key from the admin console.")
    key = decode_key(raw)
    if len(key) < 16:
        raise SystemExit("The beacon key is too short; copy the whole value shown by the admin console.")
    return key


def build_server(state: State, bind: str, port: int, cert: str | None, key_path: str | None) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer((bind, port), make_handler(state))
    if cert and key_path:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(cert, key_path)
        server.socket = context.wrap_socket(server.socket, server_side=True)
    return server


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    room = os.environ.get("BEACON_ROOM", "").strip()
    if not room:
        raise SystemExit("Set BEACON_ROOM to the room name used in the timetable.")
    cert, key_path = os.environ.get("BEACON_TLS_CERT"), os.environ.get("BEACON_TLS_KEY")
    if bool(cert) != bool(key_path):
        raise SystemExit("Set both BEACON_TLS_CERT and BEACON_TLS_KEY, or neither.")
    if not cert:
        log.warning("serving plain HTTP: browsers on https pages will block this. Use it for local testing only.")
    origins = [o.strip() for o in os.environ.get("BEACON_ALLOWED_ORIGINS", "").split(",") if o.strip()]
    if not origins:
        log.warning("BEACON_ALLOWED_ORIGINS is not set: any web page may read the token")
    state = State(room, load_key(), origins)
    ntp = os.environ.get("BEACON_NTP_SERVER", "pool.ntp.org")
    if ntp.lower() != "off":
        check_clock(state, ntp)
        threading.Thread(target=_clock_loop, args=(state, ntp), daemon=True).start()
    port = int(os.environ.get("BEACON_PORT", "8443" if cert else "8080"))
    server = build_server(state, os.environ.get("BEACON_BIND", "0.0.0.0"), port, cert, key_path)  # nosec B104
    log.info("beacon for room %r listening on port %s", room, port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
