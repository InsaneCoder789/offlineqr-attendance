#!/usr/bin/env python3
"""RADIUS accounting listener (RFC 2866) that feeds Wi-Fi association events into the attendance database.

Point the wireless controller's RADIUS accounting server at this host (UDP, default port 1813) with the
shared secret in RADIUS_SHARED_SECRET. Only the Python standard library is used for the protocol; the
database write goes through the same service function as POST /api/v1/presence/wifi-events.

Environment:
    RADIUS_SHARED_SECRET   required, shared with the controller
    DATABASE_URL           the attendance database
    RADIUS_BIND            address to listen on (default 0.0.0.0)
    RADIUS_PORT            UDP port (default 1813)
    RADIUS_ALLOWED_CLIENTS optional comma separated controller addresses; others are dropped

Run:  PYTHONPATH=. python scripts/radius_ingest.py
Packets with a bad Request Authenticator are dropped silently (RFC 2866 section 4.1).
A packet whose database write fails is not acknowledged, so the controller retransmits it.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import os
import re
import signal
import socket
import struct
import sys
from datetime import UTC, datetime

logger = logging.getLogger("radius_ingest")

ACCOUNTING_REQUEST = 4
ACCOUNTING_RESPONSE = 5

ATTR_USER_NAME = 1
ATTR_CALLED_STATION_ID = 30
ATTR_CALLING_STATION_ID = 31
ATTR_ACCT_STATUS_TYPE = 40
ATTR_EVENT_TIMESTAMP = 55

# "AA-BB-CC-DD-EE-FF:SSID", "aa:bb:cc:dd:ee:ff:SSID" or a bare MAC in any common notation
_CALLED_STATION = re.compile(r"^((?:[0-9A-Fa-f]{2}[-:]){5}[0-9A-Fa-f]{2}|[0-9A-Fa-f]{12}|(?:[0-9A-Fa-f]{4}\.){2}[0-9A-Fa-f]{4})(?::(.*))?$", re.S)

STATUS_NAMES = {1: "START", 2: "STOP", 3: "INTERIM"}  # Accounting-On/Off (7, 8) carry no client


class PacketError(ValueError):
    pass


def _md5(*parts: bytes) -> bytes:
    # MD5 is mandated by RFC 2865/2866 for authenticators; it is not used as a security hash elsewhere.
    return hashlib.md5(b"".join(parts), usedforsecurity=False).digest()  # nosec B324


def parse_packet(data: bytes) -> dict:
    """Split a RADIUS packet into code, identifier, authenticator and attribute list."""
    if len(data) < 20 or len(data) > 4096:
        raise PacketError("bad length")
    code, identifier, length = struct.unpack("!BBH", data[:4])
    if length < 20 or length > len(data):
        raise PacketError("length field does not match datagram")
    data = data[:length]
    attributes: list[tuple[int, bytes]] = []
    offset = 20
    while offset < length:
        if offset + 2 > length:
            raise PacketError("truncated attribute")
        kind, size = data[offset], data[offset + 1]
        if size < 2 or offset + size > length:
            raise PacketError("bad attribute length")
        attributes.append((kind, data[offset + 2:offset + size]))
        offset += size
    return {"code": code, "identifier": identifier, "authenticator": data[4:20], "attributes": attributes, "raw": data}


def request_authenticator_ok(packet: dict, secret: bytes) -> bool:
    """RFC 2866: Request Authenticator = MD5(Code+ID+Length+16 zero octets+Attributes+Secret)."""
    raw = packet["raw"]
    expected = _md5(raw[:4], b"\x00" * 16, raw[20:], secret)
    return hmac.compare_digest(expected, packet["authenticator"])


def build_response(packet: dict, secret: bytes) -> bytes:
    """Accounting-Response with no attributes. Response Authenticator = MD5(Code+ID+Length+ReqAuth+Attrs+Secret)."""
    header = struct.pack("!BBH", ACCOUNTING_RESPONSE, packet["identifier"], 20)
    return header + _md5(header, packet["authenticator"], secret)


def build_request(identifier: int, attributes: list[tuple[int, bytes]], secret: bytes) -> bytes:
    """Helper for tests and the controller simulator: a correctly authenticated Accounting-Request."""
    body = b"".join(struct.pack("!BB", kind, len(value) + 2) + value for kind, value in attributes)
    header = struct.pack("!BBH", ACCOUNTING_REQUEST, identifier, 20 + len(body))
    return header + _md5(header, b"\x00" * 16, body, secret) + body


def _text(value: bytes) -> str:
    return value.decode("utf-8", "replace")


def event_from_packet(packet: dict) -> dict | None:
    """Turn an Accounting-Request into an ingest event dict, or None when it carries no client event."""
    user = called = calling = None
    status = timestamp = None
    for kind, value in packet["attributes"]:
        if kind == ATTR_USER_NAME and user is None:
            user = _text(value)
        elif kind == ATTR_CALLED_STATION_ID and called is None:
            called = _text(value)
        elif kind == ATTR_CALLING_STATION_ID and calling is None:
            calling = _text(value)
        elif kind == ATTR_ACCT_STATUS_TYPE and len(value) == 4:
            status = struct.unpack("!I", value)[0]
        elif kind == ATTR_EVENT_TIMESTAMP and len(value) == 4:
            timestamp = struct.unpack("!I", value)[0]
    if status not in STATUS_NAMES or not user or not called:
        return None
    match = _CALLED_STATION.match(called.strip())
    if match is None:
        return None
    ap_mac, ssid = match.group(1), match.group(2) or ""
    at = datetime.fromtimestamp(timestamp, UTC) if timestamp else datetime.now(UTC)
    return {"identity": user, "ap_mac": ap_mac, "ssid": ssid or None, "client_mac": calling,
            "event": STATUS_NAMES[status], "at": at}


def handle_datagram(data: bytes, secret: bytes, store) -> bytes | None:
    """Return the reply datagram, or None to drop. ``store(event_or_none)`` writes to the database."""
    try:
        packet = parse_packet(data)
    except PacketError as exc:
        logger.warning("dropping malformed packet: %s", exc)
        return None
    if packet["code"] != ACCOUNTING_REQUEST:
        return None
    if not request_authenticator_ok(packet, secret):
        logger.warning("dropping packet with a bad request authenticator")
        return None
    event = event_from_packet(packet)
    if event is not None:
        store(event)  # may raise: then no reply, and the controller retransmits
    return build_response(packet, secret)


def _store_to_database(event: dict) -> None:
    from backend.app.db import connect
    from backend.app.presence_network import ingest_wifi_events

    with connect() as conn:
        summary = ingest_wifi_events(conn, [event], source="radius")
    if summary["rejected"]:
        logger.info("event rejected: %s", summary["rejected"][0]["reason"])


def serve(secret: bytes, bind: str, port: int, allowed: set[str], store=_store_to_database) -> None:
    sock = socket.socket(socket.AF_INET6 if ":" in bind else socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((bind, port))
    stop = False

    def _stop(*_args) -> None:
        nonlocal stop
        stop = True
        sock.close()

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    logger.info("listening for RADIUS accounting on %s:%s", bind, port)
    while not stop:
        try:
            data, peer = sock.recvfrom(4096)
        except OSError:
            break
        if allowed and peer[0] not in allowed:
            logger.warning("dropping packet from unlisted client %s", peer[0])
            continue
        try:
            reply = handle_datagram(data, secret, store)
        except Exception:  # noqa: BLE001 - keep serving; the controller will retransmit
            logger.exception("could not store event; not acknowledging")
            continue
        if reply is not None:
            sock.sendto(reply, peer)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    secret = os.environ.get("RADIUS_SHARED_SECRET", "")
    if len(secret) < 12:
        print("RADIUS_SHARED_SECRET is required (at least 12 characters).", file=sys.stderr)
        return 2
    allowed = {item.strip() for item in os.environ.get("RADIUS_ALLOWED_CLIENTS", "").split(",") if item.strip()}
    serve(secret.encode("utf-8"), os.environ.get("RADIUS_BIND", "0.0.0.0"), int(os.environ.get("RADIUS_PORT", "1813")), allowed)  # nosec B104
    return 0


if __name__ == "__main__":
    sys.exit(main())
