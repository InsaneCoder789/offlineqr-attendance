"""Network presence evidence: campus egress address, Wi-Fi association log and room beacon tokens.

Every function here is privacy-minimal on purpose. Raw client addresses and MAC addresses are never
stored: addresses become a keyed hash plus a coarse prefix label, MACs become a keyed hash, and the
signal JSON kept with evidence holds only facts such as the matched room, the access point label and
the time window.

Configuration is read from the environment at call time (so tests and operators can change it
without a restart of this module):

    CAMPUS_EGRESS_CIDRS           comma separated public/NAT ranges students egress from on campus
    VPN_EGRESS_CIDRS              ranges used by VPN pools; they win over the campus ranges
    WIFI_ASSOCIATION_GRACE_SECONDS  silence tolerated after the last interim update (default 600)
    BEACON_MASTER_SECRET          secret that room beacon keys and privacy hashes derive from
                                  (falls back to INSTITUTION_SIGNING_SEED_B64URL)
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import logging
import os
import re
import secrets
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Any, Iterable
from uuid import UUID

from .config import get_settings
from .institution_identity import institution_email_allowed

logger = logging.getLogger("offlineqr.presence_network")

# Evidence weights from docs/web-presence/CONTRACT.md.
POINTS_WIFI_ASSOCIATION = 30
POINTS_ROOM_BEACON = 25
POINTS_NETWORK_EGRESS = 10

BEACON_WINDOW_SECONDS = 10
BEACON_SKEW_WINDOWS = 1
BEACON_TOKEN_BYTES = 16
_BEACON_DOMAIN = b"OFFLINEQR_BEACON_V1\x00"

DEFAULT_WIFI_GRACE_SECONDS = 600
# A scan that lands a moment before the controller logged START (clock skew), or a moment after a
# STOP on one access point while the phone roams to the next one, still counts.
WIFI_START_SKEW = timedelta(seconds=5)
WIFI_ROAM_SLACK = timedelta(seconds=30)

# Wi-Fi ingest limits.
MAX_WIFI_BATCH = 500
MAX_WIFI_BODY_BYTES = 256 * 1024
WIFI_FUTURE_TOLERANCE = timedelta(minutes=5)
WIFI_MAX_AGE = timedelta(days=30)

_MAC_RE = re.compile(r"^[0-9a-f]{12}$")


# --------------------------------------------------------------------------------------------------
# Keys, hashes and small helpers
# --------------------------------------------------------------------------------------------------

def _master_secret() -> bytes:
    configured = os.environ.get("BEACON_MASTER_SECRET", "").strip()
    if configured:
        return configured.encode("utf-8")
    return get_settings().institution_signing_seed_b64url.encode("utf-8")


def _derived(label: bytes) -> bytes:
    return hmac.new(_master_secret(), label, hashlib.sha256).digest()


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def normalise_room(room: str) -> str:
    """Trim and collapse whitespace. Case is kept for display; comparisons use ``room_key``."""
    return " ".join((room or "").split())


def room_key(room: str) -> str:
    return normalise_room(room).casefold()


def normalise_mac(value: str | None) -> str | None:
    """Return aa:bb:cc:dd:ee:ff, or None when the value is not a MAC address."""
    if not value:
        return None
    compact = re.sub(r"[^0-9a-fA-F]", "", value).lower()
    if not _MAC_RE.match(compact) or len(re.sub(r"[0-9a-fA-F:.\-]", "", value)) != 0:
        return None
    return ":".join(compact[i:i + 2] for i in range(0, 12, 2))


def hash_client_mac(mac: str | None) -> str | None:
    normal = normalise_mac(mac)
    if normal is None:
        return None
    return hmac.new(_derived(b"client-mac-hash-v1"), normal.encode("ascii"), hashlib.sha256).hexdigest()[:32]


def hash_ip(address: str) -> str:
    return hmac.new(_derived(b"client-ip-hash-v1"), address.encode("ascii"), hashlib.sha256).hexdigest()[:32]


def derive_room_key(room: str, key_id: str) -> bytes:
    """The 32 byte beacon key for a room and key id. Never stored; see migration 012."""
    message = b"beacon-key-v1\x00" + room_key(room).encode("utf-8") + b"\x00" + key_id.encode("ascii")
    return hmac.new(_master_secret(), message, hashlib.sha256).digest()


def key_fingerprint(key: bytes) -> str:
    return hashlib.sha256(key).hexdigest()


def new_key_id() -> str:
    return "k" + secrets.token_hex(4)


def _as_utc(value: datetime) -> datetime:
    return value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)


# --------------------------------------------------------------------------------------------------
# Client address: campus egress range check
# --------------------------------------------------------------------------------------------------

def parse_client_ip(value: str | None) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    """Parse an address, unwrapping IPv4-mapped IPv6 and dropping brackets, ports on IPv4 and zone ids."""
    if not value:
        return None
    text = value.strip()
    if text.startswith("[") and "]" in text:
        text = text[1:text.index("]")]
    elif text.count(":") == 1 and "." in text:  # 192.0.2.1:5555
        text = text.split(":", 1)[0]
    text = text.split("%", 1)[0]
    try:
        address = ipaddress.ip_address(text)
    except ValueError:
        return None
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
        return address.ipv4_mapped
    return address


@lru_cache(maxsize=32)
def _parse_networks(raw: str) -> tuple[tuple[Any, ...], tuple[str, ...]]:
    networks: list[Any] = []
    bad: list[str] = []
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            network = ipaddress.ip_network(part, strict=False)
        except ValueError:
            bad.append(part)
            continue
        if isinstance(network, ipaddress.IPv6Network) and network.network_address.ipv4_mapped is not None:
            # ::ffff:10.0.0.0/104 style entries: express them as the IPv4 network they mean.
            mapped = network.network_address.ipv4_mapped
            network = ipaddress.ip_network(f"{mapped}/{max(network.prefixlen - 96, 0)}", strict=False)
        networks.append(network)
    return tuple(networks), tuple(bad)


def _networks_from_env(name: str) -> tuple[Any, ...]:
    networks, bad = _parse_networks(os.environ.get(name, ""))
    for entry in bad:
        logger.warning("ignoring invalid CIDR in %s", name, extra={"entry_length": len(entry)})
    return networks


def _in_any(address: Any, networks: Iterable[Any]) -> bool:
    return any(address.version == network.version and address in network for network in networks)


def prefix_label(address: Any) -> str:
    """Coarse label: the /24 of an IPv4 address or the /48 of an IPv6 address."""
    length = 24 if address.version == 4 else 48
    return str(ipaddress.ip_network(f"{address}/{length}", strict=False))


def egress_evidence(client_ip: str | None) -> dict:
    campus = _networks_from_env("CAMPUS_EGRESS_CIDRS")
    vpn = _networks_from_env("VPN_EGRESS_CIDRS")
    signal: dict[str, Any] = {}
    address = parse_client_ip(client_ip)
    if address is not None:
        signal["prefix"] = prefix_label(address)
        signal["ip_hash"] = hash_ip(str(address))
    if not campus:
        signal["reason"] = "not_configured"
        verified = False
    elif address is None:
        signal["reason"] = "no_client_address"
        verified = False
    elif _in_any(address, vpn):
        signal["reason"] = "vpn_range"
        verified = False
    elif _in_any(address, campus):
        signal["reason"] = "campus_range"
        verified = True
    else:
        signal["reason"] = "outside_campus"
        verified = False
    return {"kind": "NETWORK_EGRESS", "verified": verified,
            "points": POINTS_NETWORK_EGRESS if verified else 0, "signal": signal}


# --------------------------------------------------------------------------------------------------
# Wi-Fi association evidence
# --------------------------------------------------------------------------------------------------

def wifi_grace() -> timedelta:
    try:
        seconds = int(os.environ.get("WIFI_ASSOCIATION_GRACE_SECONDS", DEFAULT_WIFI_GRACE_SECONDS))
    except ValueError:
        seconds = DEFAULT_WIFI_GRACE_SECONDS
    return timedelta(seconds=max(seconds, 0))


def association_window(started_at: datetime, ended_at: datetime | None, last_seen_at: datetime | None,
                       grace: timedelta | None = None) -> tuple[datetime, datetime]:
    """(earliest, latest) scan times this association vouches for.

    A stopped association vouches until its STOP (plus a short roaming slack); an association
    still open vouches until its last interim update plus the silence grace.
    """
    grace = wifi_grace() if grace is None else grace
    start = _as_utc(started_at) - WIFI_START_SKEW
    if ended_at is not None:
        return start, _as_utc(ended_at) + WIFI_ROAM_SLACK
    heard = _as_utc(last_seen_at or started_at)
    return start, heard + grace


def association_covers(at: datetime, started_at: datetime, ended_at: datetime | None,
                       last_seen_at: datetime | None, grace: timedelta | None = None) -> str | None:
    """Return "stopped", "open" or "grace" when the association covers ``at``, else None."""
    earliest, latest = association_window(started_at, ended_at, last_seen_at, grace)
    moment = _as_utc(at)
    if not (earliest <= moment <= latest):
        return None
    if ended_at is not None:
        return "stopped"
    heard = _as_utc(last_seen_at or started_at)
    return "open" if moment <= heard else "grace"


def session_room(conn, session_id: UUID) -> str | None:
    row = conn.execute(
        """
        SELECT te.room
        FROM attendance_sessions sess
        LEFT JOIN timetable_entries te
          ON te.course_offering_id = sess.course_offering_id
         AND te.day_of_week = EXTRACT(ISODOW FROM sess.scheduled_start AT TIME ZONE %s)::int
         AND te.start_time = (sess.scheduled_start AT TIME ZONE %s)::time
         AND te.active = true
        WHERE sess.id = %s
        """,
        [get_settings().institution_timezone, get_settings().institution_timezone, session_id],
    ).fetchone()
    room = row["room"] if row else None
    return normalise_room(room) if room else None


def wifi_evidence(conn, *, student_id: UUID, room: str | None, at: datetime) -> dict:
    base = {"kind": "WIFI_ASSOCIATION", "verified": False, "points": 0}
    if not room:
        return {**base, "signal": {"reason": "session_room_unknown"}}
    rows = conn.execute(
        """
        SELECT a.started_at, a.ended_at, a.last_seen_at, ap.label
        FROM wifi_associations a
        JOIN access_points ap ON ap.ap_mac = a.ap_mac
        WHERE a.student_id = %s
          AND lower(btrim(ap.room)) = %s
          AND a.started_at <= %s
        ORDER BY a.started_at DESC
        LIMIT 50
        """,
        [student_id, room_key(room), _as_utc(at) + WIFI_START_SKEW],
    ).fetchall()
    for row in rows:
        window = association_covers(at, row["started_at"], row["ended_at"], row["last_seen_at"])
        if window is not None:
            return {**base, "verified": True, "points": POINTS_WIFI_ASSOCIATION,
                    "signal": {"room": normalise_room(room), "ap_label": row["label"], "window": window}}
    has_any = conn.execute(
        "SELECT 1 FROM wifi_associations WHERE student_id = %s AND last_seen_at > %s LIMIT 1",
        [student_id, _as_utc(at) - timedelta(hours=12)],
    ).fetchone()
    reason = "association_elsewhere_or_stale" if has_any else "no_association_on_record"
    return {**base, "signal": {"room": normalise_room(room), "reason": reason}}


# --------------------------------------------------------------------------------------------------
# Room beacon tokens
# --------------------------------------------------------------------------------------------------

def _window_index(at: datetime) -> int:
    return int(_as_utc(at).timestamp()) // BEACON_WINDOW_SECONDS


def _token_for_window(room_secret: bytes, room: str, window: int) -> str:
    message = _BEACON_DOMAIN + room_key(room).encode("utf-8") + b"\x00" + str(window).encode("ascii")
    return b64url(hmac.new(room_secret, message, hashlib.sha256).digest()[:BEACON_TOKEN_BYTES])


def beacon_token(room_key_bytes: bytes, room: str, at: datetime) -> str:
    """HMAC(room_key, room || window) with a 10 second window; the token is 22 URL-safe characters."""
    return _token_for_window(room_key_bytes, room, _window_index(at))


def token_valid_until(at: datetime) -> datetime:
    return datetime.fromtimestamp((_window_index(at) + 1) * BEACON_WINDOW_SECONDS, UTC)


def check_beacon_token(room_key_bytes: bytes, room: str, token: str, at: datetime) -> bool:
    """Constant-time check of every window in the skew range; no early exit on a match."""
    if not isinstance(token, str) or not token or len(token) > 64:
        return False
    current = _window_index(at)
    ok = False
    for window in range(current - BEACON_SKEW_WINDOWS, current + BEACON_SKEW_WINDOWS + 1):
        expected = _token_for_window(room_key_bytes, room, window)
        ok |= hmac.compare_digest(expected.encode("ascii"), token.encode("utf-8", "ignore"))
    return ok


def _beacon_row(conn, room: str) -> dict | None:
    return conn.execute(
        "SELECT room, key_id, key_hash FROM room_beacons WHERE lower(btrim(room)) = %s", [room_key(room)]
    ).fetchone()


def verify_beacon_token(conn, room: str, token: str, at: datetime) -> bool:
    """True when the token is valid for the room at ``at`` (one 10 second window of skew either side)."""
    row = _beacon_row(conn, room) if room else None
    if row is None:
        return False
    key = derive_room_key(row["room"], row["key_id"])
    if not hmac.compare_digest(key_fingerprint(key), row["key_hash"]):
        logger.error("beacon key fingerprint mismatch; BEACON_MASTER_SECRET changed? rotate the room key")
        return False
    if not check_beacon_token(key, row["room"], token, at):
        return False
    # Mark the beacon as alive at most once a minute so an admin can see dead beacons.
    conn.execute(
        "UPDATE room_beacons SET last_seen_at = now() "
        "WHERE room = %s AND (last_seen_at IS NULL OR last_seen_at < now() - interval '60 seconds')",
        [row["room"]],
    )
    return True


def beacon_evidence(conn, *, room: str | None, token: str | None, at: datetime) -> dict:
    base = {"kind": "ROOM_BEACON", "verified": False, "points": 0}
    if not room:
        return {**base, "signal": {"reason": "session_room_unknown"}}
    if not token:
        return {**base, "signal": {"room": room, "reason": "no_token"}}
    if verify_beacon_token(conn, room, token, at):
        return {**base, "verified": True, "points": POINTS_ROOM_BEACON,
                "signal": {"room": room, "window": _window_index(at)}}
    return {**base, "signal": {"room": room, "reason": "token_invalid_or_expired"}}


# --------------------------------------------------------------------------------------------------
# Public entry point used by the proof endpoints
# --------------------------------------------------------------------------------------------------

def network_evidence(conn, *, session_id: UUID, student_id: UUID, client_ip: str | None,
                     beacon_token: str | None, at: datetime) -> list[dict]:  # noqa: A002 - contract name
    """Evidence dicts for NETWORK_EGRESS, WIFI_ASSOCIATION and ROOM_BEACON. Never raises."""
    results: list[dict] = []
    try:
        results.append(egress_evidence(client_ip))
    except Exception:  # noqa: BLE001 - evidence must never break a scan
        logger.exception("egress evidence failed")
        results.append({"kind": "NETWORK_EGRESS", "verified": False, "points": 0, "signal": {"reason": "error"}})
    try:
        room = session_room(conn, session_id)
    except Exception:  # noqa: BLE001
        logger.exception("session room lookup failed")
        room = None
    for kind, builder in (
        ("WIFI_ASSOCIATION", lambda: wifi_evidence(conn, student_id=student_id, room=room, at=at)),
        ("ROOM_BEACON", lambda: beacon_evidence(conn, room=room, token=beacon_token, at=at)),
    ):
        try:
            # A savepoint keeps one failed query from aborting the caller's transaction.
            with conn.transaction():
                results.append(builder())
        except Exception:  # noqa: BLE001
            logger.exception("%s evidence failed", kind)
            results.append({"kind": kind, "verified": False, "points": 0, "signal": {"reason": "error"}})
    return results


# --------------------------------------------------------------------------------------------------
# Wi-Fi event ingest (shared by the HTTP endpoint and scripts/radius_ingest.py)
# --------------------------------------------------------------------------------------------------

def resolve_student_id(conn, identity: str, cache: dict[str, UUID | None] | None = None) -> UUID | None:
    """Match a controller identity to exactly one active student by institutional email or roll number."""
    key = identity.strip().lower()
    if cache is not None and key in cache:
        return cache[key]
    name = key.rsplit("\\", 1)[-1]  # DOMAIN\user
    emails: list[str] = []
    rolls = [name]
    if "@" in name:
        emails.append(name)
        if institution_email_allowed(name):
            rolls.append(name.split("@", 1)[0])
    rows = conn.execute(
        "SELECT id FROM students WHERE active AND (lower(institutional_email) = ANY(%s) OR lower(roll_number) = ANY(%s)) LIMIT 2",
        [emails, rolls],
    ).fetchall()
    student = rows[0]["id"] if len(rows) == 1 else None
    if cache is not None:
        cache[key] = student
    return student


def _parse_at(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        except ValueError:
            return None
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        try:
            return datetime.fromtimestamp(value, UTC)
        except (OverflowError, OSError, ValueError):
            return None
    else:
        return None
    return parsed.astimezone(UTC) if parsed.tzinfo else None


def ingest_wifi_events(conn, events: list[dict], *, source: str = "http", now: datetime | None = None) -> dict:
    """Apply controller events. Idempotent: replaying the same event changes nothing.

    Returns {"accepted": n, "duplicates": n, "ignored": n, "rejected": [{"index", "reason"}]}.
    The caller owns the transaction. Invalid events are reported, never raised.
    """
    now = _as_utc(now or datetime.now(UTC))
    summary: dict[str, Any] = {"accepted": 0, "duplicates": 0, "ignored": 0, "rejected": []}
    prepared: list[tuple[int, dict]] = []
    for index, raw in enumerate(events):
        reason = None
        event: dict[str, Any] = {}
        if not isinstance(raw, dict):
            reason = "not_an_object"
        else:
            identity = raw.get("identity")
            kind = str(raw.get("event", "")).upper()
            at = _parse_at(raw.get("at"))
            ap_mac = normalise_mac(raw.get("ap_mac"))
            if not isinstance(identity, str) or not identity.strip() or len(identity) > 254 or "\x00" in identity:
                reason = "invalid_identity"
            elif ap_mac is None:
                reason = "invalid_ap_mac"
            elif kind not in {"START", "INTERIM", "STOP"}:
                reason = "invalid_event"
            elif at is None:
                reason = "invalid_timestamp"
            elif at > now + WIFI_FUTURE_TOLERANCE:
                reason = "timestamp_in_future"
            elif at < now - WIFI_MAX_AGE:
                reason = "timestamp_too_old"
            else:
                ssid = raw.get("ssid")
                event = {"identity": identity.strip(), "ap_mac": ap_mac, "event": kind, "at": at,
                         "ssid": ssid[:64] if isinstance(ssid, str) and "\x00" not in ssid else None,
                         "client_mac_hash": hash_client_mac(raw.get("client_mac"))}
        if reason:
            summary["rejected"].append({"index": index, "reason": reason})
        else:
            prepared.append((index, event))
    prepared.sort(key=lambda item: (item[1]["at"], {"START": 0, "INTERIM": 1, "STOP": 2}[item[1]["event"]]))
    cache: dict[str, UUID | None] = {}
    newest_by_ap: dict[str, datetime] = {}
    for _index, event in prepared:
        outcome = _apply_event(conn, event, resolve_student_id(conn, event["identity"], cache), source)
        summary[outcome] += 1
        if event["at"] > newest_by_ap.get(event["ap_mac"], datetime.min.replace(tzinfo=UTC)):
            newest_by_ap[event["ap_mac"]] = event["at"]
    for ap_mac, seen in newest_by_ap.items():
        conn.execute(
            "UPDATE access_points SET last_seen_at = %s WHERE ap_mac = %s AND (last_seen_at IS NULL OR last_seen_at < %s)",
            [min(seen, now), ap_mac, min(seen, now)],
        )
    return summary


def _apply_event(conn, event: dict, student_id: UUID | None, source: str) -> str:
    identity, ap_mac, at = event["identity"], event["ap_mac"], event["at"]
    insert = """
        INSERT INTO wifi_associations
            (identity, student_id, ap_mac, ssid, client_mac_hash, event, started_at, ended_at, last_seen_at, source)
        VALUES (%s, %s, %s, %s, %s, %s, %s, NULL, %s, %s)
        ON CONFLICT (identity, ap_mac, started_at) DO NOTHING
    """
    insert_args = [identity, student_id, ap_mac, event["ssid"], event["client_mac_hash"], event["event"], at, at, source]
    if event["event"] == "START":
        created = conn.execute(insert, insert_args).rowcount
        return "accepted" if created else "duplicates"
    if event["event"] == "INTERIM":
        row = conn.execute(
            """
            SELECT id FROM wifi_associations
            WHERE identity = %s AND ap_mac = %s AND started_at <= %s AND (ended_at IS NULL OR ended_at >= %s)
            ORDER BY started_at DESC LIMIT 1
            """,
            [identity, ap_mac, at, at],
        ).fetchone()
        if row is None:  # the START was never heard (controller restart, lost packet): infer one
            created = conn.execute(insert, insert_args).rowcount
            return "accepted" if created else "duplicates"
        changed = conn.execute(
            "UPDATE wifi_associations SET last_seen_at = %s, event = 'INTERIM', "
            "student_id = COALESCE(student_id, %s) WHERE id = %s AND last_seen_at < %s",
            [at, student_id, row["id"], at],
        ).rowcount
        return "accepted" if changed else "duplicates"
    row = conn.execute(
        """
        SELECT id FROM wifi_associations
        WHERE identity = %s AND ap_mac = %s AND started_at <= %s AND ended_at IS NULL
        ORDER BY started_at DESC LIMIT 1
        """,
        [identity, ap_mac, at],
    ).fetchone()
    if row is None:
        seen = conn.execute(
            "SELECT 1 FROM wifi_associations WHERE identity = %s AND ap_mac = %s AND ended_at = %s LIMIT 1",
            [identity, ap_mac, at],
        ).fetchone()
        return "duplicates" if seen else "ignored"
    conn.execute(
        "UPDATE wifi_associations SET ended_at = %s, last_seen_at = GREATEST(last_seen_at, %s), event = 'STOP', "
        "student_id = COALESCE(student_id, %s) WHERE id = %s",
        [at, at, student_id, row["id"]],
    )
    return "accepted"
