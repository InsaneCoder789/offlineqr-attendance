"""Network presence: Wi-Fi events, access points, room beacons (network agent)."""
from __future__ import annotations

import hmac
from datetime import UTC, datetime
import json
import os
import re
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from . import presence_network as pn
from .auth_deps import ict_admin
from .db import connect
from .errors import ApiError
from .redis_service import consume_rate_limit
from .security import RedisRateLimitMiddleware

router = APIRouter()

MIN_INGEST_TOKEN_LENGTH = 24


# ------------------------------------------------------------------------------------------------
# Wi-Fi ingest (called by the wireless controller or a RADIUS-to-HTTP bridge)
# ------------------------------------------------------------------------------------------------

async def _read_capped_body(request: Request) -> bytes:
    """Read the body with a hard cap, before any JSON parsing."""
    declared = request.headers.get("content-length")
    try:
        if declared is not None and int(declared) > pn.MAX_WIFI_BODY_BYTES:
            raise ApiError("PAYLOAD_TOO_LARGE", "Request body is too large.", 413)
    except ValueError as exc:
        raise ApiError("INVALID_BODY", "Content-Length is not a number.", 400) from exc
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > pn.MAX_WIFI_BODY_BYTES:
            raise ApiError("PAYLOAD_TOO_LARGE", "Request body is too large.", 413)
        chunks.append(chunk)
    return b"".join(chunks)


def _check_ingest_token(request: Request) -> None:
    configured = os.environ.get("WIFI_INGEST_TOKEN", "")
    if len(configured) < MIN_INGEST_TOKEN_LENGTH:
        raise ApiError("WIFI_INGEST_DISABLED", "Wi-Fi ingest is not configured on this server.", 503)
    supplied = request.headers.get("x-ingest-token", "")[:512]
    if hmac.compare_digest(supplied.encode("utf-8"), configured.encode("utf-8")):
        return
    # Failed attempts only: a valid controller is never throttled by this bucket.
    allowed = consume_rate_limit("wifi-ingest-auth", f"ip:{RedisRateLimitMiddleware._client_ip(request)}",
                                 limit=30, window_seconds=60)
    if not allowed.allowed:
        raise ApiError("RATE_LIMITED", "Too many requests. Try again shortly.", 429)
    raise ApiError("INGEST_TOKEN_INVALID", "The ingest token is missing or wrong.", 401)


@router.post("/api/v1/presence/wifi-events")
def post_wifi_events(request: Request, body: bytes = Depends(_read_capped_body)) -> dict:
    _check_ingest_token(request)
    try:
        payload = json.loads(body)
    except (ValueError, UnicodeDecodeError) as exc:
        raise ApiError("INVALID_BODY", "Body must be JSON.", 422) from exc
    events = payload.get("events") if isinstance(payload, dict) else None
    if not isinstance(events, list):
        raise ApiError("INVALID_BODY", "Body must be an object with an events list.", 422)
    if len(events) > pn.MAX_WIFI_BATCH:
        raise ApiError("BATCH_TOO_LARGE", f"At most {pn.MAX_WIFI_BATCH} events per request.", 413)
    with connect() as conn:
        summary = pn.ingest_wifi_events(conn, events, source="http")
    summary["rejected"] = summary["rejected"][:50]
    return summary


# ------------------------------------------------------------------------------------------------
# Admin: access point map and room beacon keys
# ------------------------------------------------------------------------------------------------

class AccessPointIn(BaseModel):
    room: str = Field(min_length=1, max_length=80)
    building: str | None = Field(default=None, max_length=80)
    label: str | None = Field(default=None, max_length=80)


def _ap_mac_or_422(value: str) -> str:
    mac = pn.normalise_mac(value)
    if mac is None:
        raise ApiError("INVALID_AP_MAC", "Access point address must look like aa:bb:cc:dd:ee:ff.", 422)
    return mac


def _clean_room(value: str) -> str:
    room = pn.normalise_room(value)
    if not room or "\x00" in room:
        raise ApiError("INVALID_ROOM", "Room is required.", 422)
    return room


def _audit(conn, admin_id, event_type: str, entity: str, metadata: dict[str, Any]) -> None:
    conn.execute(
        "INSERT INTO audit_logs (actor_type, actor_id, event_type, entity_type, metadata) VALUES ('FACULTY', %s, %s, %s, %s)",
        [admin_id, event_type, entity, json.dumps(metadata)],
    )


@router.get("/api/v1/admin/presence/access-points")
def list_access_points(admin=Depends(ict_admin)) -> list[dict]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT ap_mac, room, building, label, last_seen_at FROM access_points ORDER BY room, ap_mac"
        ).fetchall()
    return [dict(row) for row in rows]


@router.put("/api/v1/admin/presence/access-points/{ap_mac}")
def put_access_point(ap_mac: str, body: AccessPointIn, admin=Depends(ict_admin)) -> dict:
    mac = _ap_mac_or_422(ap_mac)
    room = _clean_room(body.room)
    with connect() as conn:
        row = conn.execute(
            """
            INSERT INTO access_points (ap_mac, room, building, label)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (ap_mac) DO UPDATE
              SET room = EXCLUDED.room, building = EXCLUDED.building, label = EXCLUDED.label, updated_at = now()
            RETURNING ap_mac, room, building, label, last_seen_at
            """,
            [mac, room, body.building, body.label],
        ).fetchone()
        _audit(conn, admin[0], "ACCESS_POINT_MAPPED", "access_point", {"ap_mac": mac, "room": room})
    return dict(row)


@router.delete("/api/v1/admin/presence/access-points/{ap_mac}")
def delete_access_point(ap_mac: str, admin=Depends(ict_admin)) -> dict:
    mac = _ap_mac_or_422(ap_mac)
    with connect() as conn:
        deleted = conn.execute("DELETE FROM access_points WHERE ap_mac = %s", [mac]).rowcount
        if not deleted:
            raise ApiError("ACCESS_POINT_NOT_FOUND", "That access point is not mapped.", 404)
        _audit(conn, admin[0], "ACCESS_POINT_UNMAPPED", "access_point", {"ap_mac": mac})
    return {"deleted": True}


@router.get("/api/v1/admin/presence/rooms")
def list_rooms(admin=Depends(ict_admin)) -> list[dict]:
    with connect() as conn:
        beacons = conn.execute("SELECT room, key_id, last_seen_at FROM room_beacons").fetchall()
        aps = conn.execute(
            "SELECT lower(btrim(room)) AS k, min(btrim(room)) AS room, count(*)::int AS n FROM access_points GROUP BY 1"
        ).fetchall()
    rooms: dict[str, dict] = {}
    for ap in aps:
        rooms[ap["k"]] = {"room": ap["room"], "beacon_key_id": None, "beacon_last_seen_at": None, "ap_count": ap["n"]}
    for beacon in beacons:
        entry = rooms.setdefault(pn.room_key(beacon["room"]),
                                 {"room": beacon["room"], "ap_count": 0})
        entry.update(room=beacon["room"], beacon_key_id=beacon["key_id"], beacon_last_seen_at=beacon["last_seen_at"])
    return sorted(rooms.values(), key=lambda item: item["room"].casefold())


@router.post("/api/v1/admin/presence/rooms/{room}/beacon-key")
def rotate_beacon_key(room: str, admin=Depends(ict_admin)) -> dict:
    """Create or rotate the room's beacon key. The key is returned this once and cannot be read back."""
    name = _clean_room(room)
    if len(name) > 80 or not re.fullmatch(r"[^\x00-\x1f]+", name):
        raise ApiError("INVALID_ROOM", "Room name is not valid.", 422)
    key_id = pn.new_key_id()
    with connect() as conn:
        existing = conn.execute("SELECT room FROM room_beacons WHERE lower(btrim(room)) = %s", [pn.room_key(name)]).fetchone()
        stored_room = existing["room"] if existing else name
        key = pn.derive_room_key(stored_room, key_id)
        if existing:
            conn.execute(
                "UPDATE room_beacons SET key_id = %s, key_hash = %s, rotated_at = now(), last_seen_at = NULL WHERE room = %s",
                [key_id, pn.key_fingerprint(key), stored_room],
            )
        else:
            conn.execute(
                "INSERT INTO room_beacons (room, key_id, key_hash) VALUES (%s, %s, %s)",
                [stored_room, key_id, pn.key_fingerprint(key)],
            )
        _audit(conn, admin[0], "BEACON_KEY_ROTATED" if existing else "BEACON_KEY_CREATED", "room_beacon",
               {"room": stored_room, "key_id": key_id})
    return {"room": stored_room, "beacon_key_id": key_id, "beacon_key_b64url": pn.b64url(key)}


# ------------------------------------------------------------------------------------------------
# Wi-Fi signal: controller readings, room fingerprints and seat tags
# ------------------------------------------------------------------------------------------------

from . import signal_service as sig  # noqa: E402


@router.post("/api/v1/presence/signal-readings")
def post_signal_readings(request: Request, body: bytes = Depends(_read_capped_body)) -> dict:
    """The wireless controller reports what each access point heard from each phone. Same token as wifi-events."""
    _check_ingest_token(request)
    try:
        payload = json.loads(body)
    except (ValueError, UnicodeDecodeError) as exc:
        raise ApiError("INVALID_BODY", "Body must be JSON.", 422) from exc
    events = payload.get("events") if isinstance(payload, dict) else None
    if not isinstance(events, list):
        raise ApiError("INVALID_BODY", "Body must be an object with an events list.", 422)
    if len(events) > sig.MAX_EVENTS_PER_CALL:
        raise ApiError("BATCH_TOO_LARGE", f"At most {sig.MAX_EVENTS_PER_CALL} events per request.", 413)
    with connect() as conn:
        summary = sig.ingest_readings(conn, events)
    summary["rejected"] = summary["rejected"][:50]
    return summary


class SurveySpot(BaseModel):
    x: float
    z: float
    samples: list[dict[str, float]] = Field(min_length=3, max_length=60)


class FingerprintIn(BaseModel):
    ap_macs: list[str] = Field(min_length=3, max_length=32)
    room_ap_mac: str
    profile: str = "strict"
    spots: dict[str, SurveySpot] = Field(min_length=4, max_length=200)


@router.put("/api/v1/admin/presence/rooms/{room}/fingerprint")
def put_room_fingerprint(room: str, body: FingerprintIn, admin=Depends(ict_admin)) -> dict:
    """Save the survey-walk fingerprint for a room. Replaces the old one."""
    name = _clean_room(room)
    if body.profile not in sig.ws.PROFILES:
        raise ApiError("INVALID_PROFILE", "Profile must be lenient, balanced or strict.", 422)
    try:
        fp = sig.build_from_survey(name, body.ap_macs, body.room_ap_mac,
                                   {seat: spot.model_dump() for seat, spot in body.spots.items()})
    except ValueError as exc:
        raise ApiError("INVALID_SURVEY", str(exc), 422) from exc
    with connect() as conn:
        sig.save_fingerprint(conn, name, fp, profile=body.profile, admin_id=admin[0])
        _audit(conn, admin[0], "ROOM_FINGERPRINT_SAVED", "room_fingerprint",
               {"room": name, "seats": len(fp.seat_means), "aps": len(fp.ap_ids), "profile": body.profile})
    return {"room": name, "seats": len(fp.seat_means), "aps": len(fp.ap_ids), "profile": body.profile}


@router.get("/api/v1/admin/presence/rooms/{room}/seat-tags")
def get_seat_tags(room: str, seats: str, mode: str = "nfc", admin=Depends(ict_admin)) -> dict:
    """Seat tag tokens for printing NFC stickers (mode=nfc) or for a rotating seat QR display (mode=qr)."""
    name = _clean_room(room)
    if mode not in ("nfc", "qr"):
        raise ApiError("INVALID_MODE", "Mode must be nfc or qr.", 422)
    seat_ids = [s.strip() for s in seats.split(",") if s.strip()][:200]
    if not seat_ids or any(len(s) > 40 for s in seat_ids):
        raise ApiError("INVALID_SEATS", "Give 1 to 200 seat ids, up to 40 characters each.", 422)
    with connect() as conn:
        row = pn._beacon_row(conn, name)  # noqa: SLF001
        if row is None:
            raise ApiError("ROOM_HAS_NO_KEY", "Create the room's key first.", 409)
        key = pn.derive_room_key(row["room"], row["key_id"])
        now = datetime.now(UTC)
        tags = {s: sig.seat_token(key, row["room"], s, mode, now) for s in seat_ids}
    return {"room": row["room"], "mode": mode, "tags": tags,
            "valid_seconds": None if mode == "nfc" else sig.QR_SEAT_WINDOW_SECONDS}
