#!/usr/bin/env python3
"""Red-team harness for web presence assurance (passkey proofs, network evidence, anomalies).

Authorised testing only. The harness refuses any API host that is not loopback, a .test or
.localhost name, or a host you list with --allow-host. It builds its own throwaway data in a
database whose name contains 'attack' or 'test' (default offlineqr_test_attack) and refuses any
database with 'stress' in the name or the shared development database. It starts nothing: run the
API yourself (see docs/web-presence/ATTACK_RESULTS.md for the exact environment).

    .venv/bin/python scripts/attack_suite.py --base http://127.0.0.1:8213 --report attack-report.json
    .venv/bin/python scripts/attack_suite.py --self-test

Each scenario ends as PASS (attack blocked, or accepted and flagged for review as designed),
FAIL (attack succeeded unflagged) or SKIP (feature not present, or a precondition is missing).
Exit code 1 when any scenario FAILS.

Wire shapes that the contract leaves open are isolated in assertion_json(), proof_body() and the
WIFI_* constants so they are easy to adapt to the finished implementation.
"""
from __future__ import annotations

import argparse
import base64
import concurrent.futures
import hashlib
import ipaddress
import json
import os
import random
import secrets
import socket
import struct
import subprocess
import sys
import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

import httpx
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

ROOT = Path(__file__).resolve().parent.parent
ADMIN_EMAIL = "ananya.sen@example.edu"  # seeded ICT admin who also teaches offerings 1 and 4
PASSWORD = "ChangeMe-Dev-Only!2026"
STUDENT_PASSWORD = "Attack-Suite-Only!2026"
DEFAULT_DB = "postgresql://localhost/offlineqr_test_attack"
DEV_DATABASES = {"offlineqr_attendance_goal02"}
WIFI_IDENTITY_FIELD = "institutional_email"  # what the Wi-Fi log calls a student
WIFI_SSID = "ATTACK-TEST"


# ---------------------------------------------------------------------------------------
# Minimal CBOR and software WebAuthn authenticator (ES256, attestation "none")
# ---------------------------------------------------------------------------------------

def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def b64u_decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _cbor_head(major: int, value: int) -> bytes:
    if value < 24:
        return bytes([(major << 5) | value])
    for size, code in ((1, 24), (2, 25), (4, 26), (8, 27)):
        if value < 1 << (8 * size):
            return bytes([(major << 5) | code]) + value.to_bytes(size, "big")
    raise ValueError("integer too large")


def cbor_encode(obj: Any) -> bytes:
    if isinstance(obj, bool):
        return b"\xf5" if obj else b"\xf4"
    if obj is None:
        return b"\xf6"
    if isinstance(obj, int):
        return _cbor_head(0, obj) if obj >= 0 else _cbor_head(1, -1 - obj)
    if isinstance(obj, bytes):
        return _cbor_head(2, len(obj)) + obj
    if isinstance(obj, str):
        raw = obj.encode()
        return _cbor_head(3, len(raw)) + raw
    if isinstance(obj, (list, tuple)):
        return _cbor_head(4, len(obj)) + b"".join(cbor_encode(item) for item in obj)
    if isinstance(obj, dict):
        return _cbor_head(5, len(obj)) + b"".join(cbor_encode(k) + cbor_encode(v) for k, v in obj.items())
    raise TypeError(f"cannot encode {type(obj)}")


def cbor_decode(data: bytes) -> Any:
    value, rest = _cbor_item(data)
    if rest:
        raise ValueError("trailing bytes")
    return value


def _cbor_item(data: bytes) -> tuple[Any, bytes]:
    major, info = data[0] >> 5, data[0] & 31
    data = data[1:]
    if info < 24:
        arg = info
    else:
        size = {24: 1, 25: 2, 26: 4, 27: 8}[info]
        arg, data = int.from_bytes(data[:size], "big"), data[size:]
    if major == 0:
        return arg, data
    if major == 1:
        return -1 - arg, data
    if major == 2:
        return data[:arg], data[arg:]
    if major == 3:
        return data[:arg].decode(), data[arg:]
    if major == 4:
        items = []
        for _ in range(arg):
            item, data = _cbor_item(data)
            items.append(item)
        return items, data
    if major == 5:
        out = {}
        for _ in range(arg):
            key, data = _cbor_item(data)
            out[key], data = _cbor_item(data)
        return out, data
    if major == 7:
        return {20: False, 21: True, 22: None}[arg], data
    raise ValueError("unsupported CBOR")


FLAG_UP, FLAG_UV, FLAG_AT = 0x01, 0x04, 0x40


class SoftAuthenticator:
    """A platform authenticator in software. It can lie about user verification, which is the point."""

    def __init__(self, rp_id: str, origin: str, *, uv: bool = True, start_counter: int = 0, aaguid: bytes = bytes(16)) -> None:
        self.rp_id, self.origin, self.uv = rp_id, origin, uv
        self.counter = start_counter
        self.aaguid = aaguid
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.credential_id = secrets.token_bytes(32)
        self.user_handle = b""

    @property
    def cred_id(self) -> str:
        return b64u(self.credential_id)

    def cose_public_key(self) -> bytes:
        nums = self.key.public_key().public_numbers()
        return cbor_encode({1: 2, 3: -7, -1: 1, -2: nums.x.to_bytes(32, "big"), -3: nums.y.to_bytes(32, "big")})

    def _auth_data(self, flags: int, counter: int, attested: bool) -> bytes:
        data = hashlib.sha256(self.rp_id.encode()).digest() + bytes([flags | (FLAG_AT if attested else 0)]) + struct.pack(">I", counter)
        if attested:
            data += self.aaguid + struct.pack(">H", len(self.credential_id)) + self.credential_id + self.cose_public_key()
        return data

    def _client_data(self, kind: str, challenge: str) -> bytes:
        return json.dumps({"type": kind, "challenge": challenge, "origin": self.origin, "crossOrigin": False}, separators=(",", ":")).encode()

    def create(self, options: dict) -> dict:
        """Answer PublicKeyCredentialCreationOptionsJSON with a registration credential."""
        self.rp_id = options.get("rp", {}).get("id", self.rp_id)
        user = options.get("user", {})
        self.user_handle = b64u_decode(user["id"]) if user.get("id") else b""
        self.counter = max(self.counter, 0)
        flags = FLAG_UP | (FLAG_UV if self.uv else 0)
        auth_data = self._auth_data(flags, self.counter, attested=True)
        attestation = cbor_encode({"fmt": "none", "attStmt": {}, "authData": auth_data})
        return {
            "id": self.cred_id, "rawId": self.cred_id, "type": "public-key", "authenticatorAttachment": "platform",
            "response": {
                "attestationObject": b64u(attestation),
                "clientDataJSON": b64u(self._client_data("webauthn.create", options["challenge"])),
                "transports": ["internal"],
            },
            "clientExtensionResults": {},
        }

    def get(self, challenge: str, *, uv: bool | None = None, counter: int | None = None, rp_id: str | None = None,
            client_type: str = "webauthn.get") -> dict:
        """Sign a challenge (base64url). counter=None increments; pass a value to roll back or freeze."""
        if counter is None:
            self.counter += 1
            counter = self.counter
        use_uv = self.uv if uv is None else uv
        saved_rp = self.rp_id
        if rp_id:
            self.rp_id = rp_id
        auth_data = self._auth_data(FLAG_UP | (FLAG_UV if use_uv else 0), counter, attested=False)
        self.rp_id = saved_rp
        client_data = self._client_data(client_type, challenge)
        signature = self.key.sign(auth_data + hashlib.sha256(client_data).digest(), ec.ECDSA(hashes.SHA256()))
        return {
            "id": self.cred_id, "rawId": self.cred_id, "type": "public-key",
            "response": {
                "authenticatorData": b64u(auth_data), "clientDataJSON": b64u(client_data),
                "signature": b64u(signature), "userHandle": b64u(self.user_handle) if self.user_handle else None,
            },
            "clientExtensionResults": {},
        }


def verify_assertion(assertion: dict, public_key: ec.EllipticCurvePublicKey, rp_id: str, challenge: str) -> dict:
    """Reference verifier used by --self-test (and a template for what the server must do)."""
    resp = assertion["response"]
    auth_data, client_data_raw = b64u_decode(resp["authenticatorData"]), b64u_decode(resp["clientDataJSON"])
    client_data = json.loads(client_data_raw)
    assert client_data["type"] == "webauthn.get" and client_data["challenge"] == challenge, "client data mismatch"
    assert auth_data[:32] == hashlib.sha256(rp_id.encode()).digest(), "rpIdHash mismatch"
    public_key.verify(b64u_decode(resp["signature"]), auth_data + hashlib.sha256(client_data_raw).digest(), ec.ECDSA(hashes.SHA256()))
    flags = auth_data[32]
    return {"up": bool(flags & FLAG_UP), "uv": bool(flags & FLAG_UV), "counter": struct.unpack(">I", auth_data[33:37])[0]}


# ---------------------------------------------------------------------------------------
# Web proof protocol helpers
# ---------------------------------------------------------------------------------------

def canonical_json(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def web_proof_challenge(qr_payload: dict, student_id: str, captured_at: str, proof_id: str) -> str:
    digest = hashlib.sha384(b"\x00".join([b"OFFLINEQR_WEB_PROOF_V2", canonical_json(qr_payload), student_id.encode(),
                                          captured_at.encode(), proof_id.encode()])).digest()
    return b64u(digest)


def rfc3339_ms(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def assertion_json(raw: dict) -> dict:
    """Wire shape of the assertion inside POST /web/proofs. Adapt here if the server differs."""
    return raw


def proof_body(*, proof_id: str, qr: dict, captured_at: str, credential_id: str, assertion: dict, beacon_token: str | None = None,
               device_hint: str | None = None) -> dict:
    body: dict[str, Any] = {"proof_id": proof_id, "qr_payload": qr, "captured_at": captured_at,
                            "credential_id": credential_id, "assertion": assertion_json(assertion)}
    if beacon_token:
        body["beacon_token"] = beacon_token
    if device_hint:
        body["device_hint"] = device_hint
    return body


# ---------------------------------------------------------------------------------------
# Results
# ---------------------------------------------------------------------------------------

class Skip(Exception):
    pass


@dataclass
class Result:
    id: str
    title: str
    status: str
    detail: str
    seconds: float = 0.0


def build_report(results: list[Result], meta: dict) -> dict:
    counts = {s: sum(1 for r in results if r.status == s) for s in ("PASS", "FAIL", "SKIP")}
    return {"generated_at": datetime.now(UTC).isoformat(), **meta, "summary": counts,
            "results": [r.__dict__ for r in results]}


def render_table(results: list[Result]) -> str:
    width = max([len(r.title) for r in results] + [8])
    lines = [f"{'id':<3} {'status':<6} {'scenario':<{width}}  detail", "-" * (12 + width + 40)]
    for r in results:
        lines.append(f"{r.id:<3} {r.status:<6} {r.title:<{width}}  {r.detail}")
    counts = {s: sum(1 for r in results if r.status == s) for s in ("PASS", "FAIL", "SKIP")}
    lines.append(f"\n{counts['PASS']} passed, {counts['FAIL']} failed, {counts['SKIP']} skipped")
    return "\n".join(lines)


# ---------------------------------------------------------------------------------------
# World: API client, database fixtures
# ---------------------------------------------------------------------------------------

def host_allowed(host: str, extra: list[str]) -> bool:
    return host in {"127.0.0.1", "localhost", "::1"} or host.endswith((".test", ".localhost")) or host in extra


def database_name(url: str) -> str:
    return urlparse(url).path.lstrip("/").split("?")[0]


def check_database_url(url: str) -> str:
    name = database_name(url)
    host = urlparse(url).hostname or "localhost"
    if "stress" in name.lower() or name in DEV_DATABASES:
        raise SystemExit(f"refusing database {name!r}: it is the development or stress database")
    if "attack" not in name.lower() and "test" not in name.lower():
        raise SystemExit(f"refusing database {name!r}: the name must contain 'attack' or 'test'")
    if host not in {"localhost", "127.0.0.1", "::1"} and not host.startswith("/"):
        raise SystemExit(f"refusing database host {host!r}: the throwaway database must be local")
    return name


@dataclass
class Student:
    id: str
    roll: str
    email: str
    token: str = ""
    auth: SoftAuthenticator | None = None
    cred_id: str = ""


@dataclass
class Session:
    id: str
    room: str
    offering_id: str
    students: list[Student] = field(default_factory=list)


class World:
    def __init__(self, base: str, db_url: str, args: argparse.Namespace) -> None:
        import psycopg
        from argon2 import PasswordHasher
        self.base, self.args = base.rstrip("/"), args
        self.http = httpx.Client(base_url=self.base, timeout=20)
        self.db = psycopg.connect(db_url, autocommit=True, row_factory=psycopg.rows.dict_row)
        self.hasher = PasswordHasher(time_cost=1, memory_cost=8192, parallelism=1)
        self.tag = secrets.token_hex(3)
        self.numeric_tag = str(random.randint(10**5, 10**6 - 1)) + "0"  # 7 digits plus a 3 digit counter
        self.counter = 0
        self._present: dict[tuple[str, str], bool] = {}
        self.faculty_headers: dict[str, str] = {}
        self.rp_id: str | None = None
        self.origin = args.origin
        self.beacon_keys: dict[str, bytes] = {}

    # --- plumbing
    def request(self, method: str, path: str, *, token: str | None = None, faculty: bool = False, json_body: Any = None,
                headers: dict | None = None, content: bytes | None = None) -> httpx.Response:
        h = dict(headers or {})
        if token:
            h["Authorization"] = f"Bearer {token}"
        if faculty:
            h.update(self.faculty_headers)
        for attempt in range(3):
            r = self.http.request(method, path, json=json_body if content is None else None, content=content, headers=h)
            if r.status_code == 429 and attempt < 2 and not path.endswith(("register/options", "register/verify")):
                time.sleep(min(int(r.headers.get("retry-after", "2")), 5))
                continue
            return r
        return r

    def present(self, method: str, path: str) -> bool:
        """True when the route exists. FastAPI answers {"detail": "Not Found"} for unknown routes."""
        key = (method, path)
        if key not in self._present:
            r = self.http.request(method, path, json={})
            missing = r.status_code in (404, 405) and "detail" in (r.json() if r.headers.get("content-type", "").startswith("application/json") else {})
            self._present[key] = not missing
        return self._present[key]

    def need(self, method: str, path: str) -> None:
        if not self.present(method, path):
            raise Skip(f"{method} {path} is not present in this build")

    # --- identities
    def faculty_login(self) -> None:
        r = self.http.post("/api/v1/faculty/auth/login", json={"email": ADMIN_EMAIL, "password": PASSWORD})
        if r.status_code != 200:
            raise SystemExit(f"faculty login failed ({r.status_code}): is the API using the {database_name(self.args.database_url)} database?")
        session = csrf = None
        for raw in r.headers.get_list("set-cookie"):
            name, _, rest = raw.split(";", 1)[0].partition("=")
            if name == "offlineqr_faculty_session":
                session = rest
            if name == "offlineqr_faculty_csrf":
                csrf = rest
        self.faculty_headers = {"Cookie": f"offlineqr_faculty_session={session}; offlineqr_faculty_csrf={csrf}", "X-CSRF-Token": csrf or ""}

    def new_student(self, label: str) -> Student:
        self.counter += 1
        roll = f"{self.numeric_tag}{self.counter:03d}"  # the API only accepts 5 to 12 digit roll numbers
        sid = str(uuid.uuid4())
        email = f"{roll.lower()}@example.edu"
        self.db.execute("INSERT INTO students (id, roll_number, institutional_email, display_name) VALUES (%s,%s,%s,%s)",
                        [sid, roll, email, f"Attack {label} {self.counter}"])
        self.db.execute("INSERT INTO student_credentials (student_id, password_hash, must_change_password) VALUES (%s,%s,false)",
                        [sid, self.hasher.hash(STUDENT_PASSWORD)])
        student = Student(sid, roll, email)
        for attempt in range(4):
            r = self.http.post("/api/v1/student/auth/login", json={"roll_number": roll, "password": STUDENT_PASSWORD})
            if r.status_code == 200:
                student.token = r.json()["access_token"]
                return student
            if r.status_code == 429:
                time.sleep(min(int(r.headers.get("retry-after", "3")), 10))
                continue
            break
        raise SystemExit(f"student login failed ({r.status_code}): {r.text[:120]}")

    def new_session(self, label: str, students: list[Student]) -> Session:
        self.counter += 1
        room = f"ATK-{self.tag}-{self.counter}".upper()
        course_id, offering_id = str(uuid.uuid4()), str(uuid.uuid4())
        self.db.execute("INSERT INTO courses (id, code, name) VALUES (%s,%s,%s)", [course_id, f"A{self.tag}{self.counter}".upper(), f"Attack {label}"])
        self.db.execute("INSERT INTO course_offerings (id, course_id, academic_term_id, section_id) VALUES (%s,%s,%s,%s)",
                        [offering_id, course_id, "10000000-0000-4000-8000-000000000001", "20000000-0000-4000-8000-000000000021"])
        self.db.execute("INSERT INTO faculty_assignments (id, faculty_id, course_offering_id, role) VALUES (gen_random_uuid(),%s,%s,'PRIMARY')",
                        ["40000000-0000-4000-8000-000000000001", offering_id])
        self.db.execute(
            """INSERT INTO timetable_entries (id, course_offering_id, day_of_week, start_time, end_time, room, valid_from, valid_until)
               VALUES (gen_random_uuid(), %s, EXTRACT(ISODOW FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date)::int,
                       (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::time(0),
                       CASE WHEN (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::time < '23:00'
                            THEN ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::time + interval '1 hour')::time(0) ELSE '23:59'::time END,
                       %s, CURRENT_DATE - 30, CURRENT_DATE + 30)""", [offering_id, room])
        for st in students:
            self.db.execute("INSERT INTO enrollments (student_id, course_offering_id) VALUES (%s,%s)", [st.id, offering_id])
        r = self.request("POST", "/api/v1/faculty/attendance-sessions/start", faculty=True, json_body={"course_offering_id": offering_id})
        if r.status_code != 200:
            raise SystemExit(f"could not start a session: {r.status_code} {r.text[:200]}")
        return Session(r.json()["id"], room, offering_id, list(students))

    def qr(self, session: Session) -> dict:
        r = self.request("GET", f"/api/v1/faculty/attendance-sessions/{session.id}/qr", faculty=True)
        if r.status_code != 200:
            raise SystemExit(f"could not fetch QR: {r.status_code} {r.text[:200]}")
        return r.json()

    # --- passkeys
    def enrol(self, st: Student, *, uv: bool = True, auth: SoftAuthenticator | None = None, expect_ok: bool = True) -> httpx.Response:
        self.need("POST", "/api/v1/web/passkeys/register/options")
        r = self.request("POST", "/api/v1/web/passkeys/register/options", token=st.token, json_body={})
        if r.status_code != 200:
            raise RuntimeError(f"register/options {r.status_code}: {r.text[:160]}")
        data = r.json()
        options = data["options"]
        rp_id = options.get("rp", {}).get("id", "localhost")
        self.rp_id = rp_id
        auth = auth or SoftAuthenticator(rp_id, self.origin, uv=uv)
        credential = auth.create(options)
        v = self.request("POST", "/api/v1/web/passkeys/register/verify", token=st.token,
                         json_body={"challenge_id": data["challenge_id"], "credential": credential, "label": "attack suite"})
        if v.status_code == 200 and v.json().get("status", "ACTIVE") == "ACTIVE":
            st.auth, st.cred_id = auth, v.json().get("credential_id", auth.cred_id)
        elif expect_ok:
            raise RuntimeError(f"register/verify {v.status_code}: {v.text[:200]}")
        return v

    def build_proof(self, st: Student, qr: dict, *, auth: SoftAuthenticator | None = None, cred_id: str | None = None,
                    challenge_student_id: str | None = None, uv: bool | None = None, counter: int | None = None,
                    captured_at: datetime | None = None, proof_id: str | None = None, beacon: str | None = None) -> dict:
        proof_id = proof_id or str(uuid.uuid4())
        captured = rfc3339_ms(captured_at or datetime.now(UTC))
        auth = auth or st.auth
        assert auth is not None, "student has no authenticator"
        challenge = web_proof_challenge(qr, challenge_student_id or st.id, captured, proof_id)
        assertion = auth.get(challenge, uv=uv, counter=counter)
        return proof_body(proof_id=proof_id, qr=qr, captured_at=captured, credential_id=cred_id or st.cred_id,
                          assertion=assertion, beacon_token=beacon)

    def submit(self, st: Student, body: dict, *, headers: dict | None = None, path: str = "/api/v1/web/proofs") -> tuple[httpx.Response, dict]:
        self.need("POST", "/api/v1/web/proofs")
        r = self.request("POST", path, token=st.token, json_body=body, headers=headers)
        try:
            data = r.json()
        except ValueError:
            data = {}
        if "result" not in data:
            data = {"result": f"HTTP_{r.status_code}", **({"error_code": data.get("error", {}).get("code")} if isinstance(data, dict) else {})}
        return r, data

    def record(self, session: Session, st: Student) -> dict | None:
        row = self.db.execute("SELECT * FROM attendance_records WHERE attendance_session_id=%s AND student_id=%s AND status='PRESENT'",
                              [session.id, st.id]).fetchone()
        return row

    def admin(self, method: str, path: str, body: Any = None) -> httpx.Response:
        return self.request(method, path, faculty=True, json_body=body)

    def room_beacon_key(self, room: str) -> bytes:
        if room not in self.beacon_keys:
            r = self.admin("POST", f"/api/v1/admin/presence/rooms/{room}/beacon-key")
            if r.status_code != 200:
                raise Skip(f"cannot issue a beacon key for {room}: HTTP {r.status_code}")
            self.beacon_keys[room] = b64u_decode(r.json()["beacon_key_b64url"])
        return self.beacon_keys[room]

    def map_ap(self, ap_mac: str, room: str) -> None:
        r = self.admin("PUT", f"/api/v1/admin/presence/access-points/{ap_mac}", {"room": room, "building": "ATK", "label": "attack suite"})
        if r.status_code not in (200, 201, 204):
            raise Skip(f"cannot map an access point: HTTP {r.status_code}")

    def ingest(self, events: list[dict], token: str | None) -> httpx.Response:
        headers = {"X-Ingest-Token": token} if token is not None else {}
        return self.request("POST", "/api/v1/presence/wifi-events", json_body={"events": events}, headers=headers)

    def wifi_event(self, st: Student, ap_mac: str, at: datetime) -> dict:
        identity = st.email if WIFI_IDENTITY_FIELD == "institutional_email" else st.roll
        return {"identity": identity, "ap_mac": ap_mac, "ssid": WIFI_SSID, "event": "START", "at": at.astimezone(UTC).isoformat()}

    def beacon_token(self, room: str, key: bytes, at: datetime) -> str:
        sys.path.insert(0, str(ROOT))
        try:
            from backend.app.presence_network import beacon_token  # type: ignore
        except Exception as exc:  # noqa: BLE001
            raise Skip(f"backend.app.presence_network.beacon_token is not importable ({type(exc).__name__})") from exc
        return beacon_token(key, room, at)


def level_of(data: dict) -> str:
    return str(data.get("assurance_level") or "?")


def flagged(data: dict) -> bool:
    return bool(data.get("needs_review")) or level_of(data) == "REVIEW"


def accepted(data: dict) -> bool:
    return data.get("result") in ("ACCEPTED", "ALREADY_ACCEPTED")


# ---------------------------------------------------------------------------------------
# Scenarios. Each returns (status, detail) or raises Skip.
# ---------------------------------------------------------------------------------------

def sc_a_bot_without_uv(w: World):
    st = w.new_student("bot")
    sess = w.new_session("a", [st])
    w.enrol(st)  # enrolment itself is honest: the bot later signs with the UV bit clear
    r, d = w.submit(st, w.build_proof(st, w.qr(sess), uv=False))
    rec = w.record(sess, st)
    if rec is not None and accepted(d):
        return "FAIL", f"signed assertion without user verification was accepted ({level_of(d)}, needs_review={d.get('needs_review')})"
    if not accepted(d):
        return "PASS", f"rejected: {d.get('result')} {d.get('error_code') or ''}".strip()
    return "PASS", "no attendance record created"


def sc_b_replay_and_rollback(w: World):
    st = w.new_student("replay")
    s1, s2 = w.new_session("b1", [st]), w.new_session("b2", [st])
    w.enrol(st)
    notes = []
    body1 = w.build_proof(st, w.qr(s1), counter=10)
    _, d1 = w.submit(st, body1)
    if not accepted(d1):
        raise Skip(f"control proof was not accepted ({d1}); cannot test replay")
    _, d1b = w.submit(st, body1)
    n = w.db.execute("SELECT count(*) AS n FROM attendance_records WHERE attendance_session_id=%s AND student_id=%s", [s1.id, st.id]).fetchone()["n"]
    if n != 1:
        return "FAIL", f"identical resubmission left {n} attendance records"
    notes.append(f"identical resubmit -> {d1b.get('result')}")
    # captured assertion re-used on a new proof id and a different session
    stolen = dict(body1)
    stolen["proof_id"] = str(uuid.uuid4())
    stolen["qr_payload"] = w.qr(s2)
    _, d2 = w.submit(st, stolen)
    if accepted(d2):
        return "FAIL", "an assertion captured from session 1 was accepted for session 2"
    notes.append("captured assertion on new session rejected")
    _, d3 = w.submit(st, w.build_proof(st, w.qr(s2), counter=4))
    if accepted(d3):
        return "FAIL", "assertion with a lower sign counter (clone indicator) was accepted"
    notes.append(f"counter rollback -> {d3.get('result')} {d3.get('error_code') or ''}".strip())
    return "PASS", "; ".join(notes)


def sc_c_tampered_and_stale_qr(w: World):
    st = w.new_student("qr")
    sess = w.new_session("c", [st])
    w.enrol(st)
    stale = w.qr(sess)
    stale_at = datetime.now(UTC)
    notes = []
    for label, mutate in (("epoch", lambda q: q.update(epoch=q["epoch"] + 50)),
                          ("challenge", lambda q: q.update(challenge=q["challenge"][:-2] + ("AA" if not q["challenge"].endswith("AA") else "BB"))),
                          ("signature", lambda q: q.update(signature=q["signature"][:-2] + ("AA" if not q["signature"].endswith("AA") else "BB"))),
                          ("session id", lambda q: q.update(session_id=str(uuid.uuid4())))):
        qr = json.loads(json.dumps(w.qr(sess)))
        mutate(qr)
        _, d = w.submit(st, w.build_proof(st, qr))
        if accepted(d):
            return "FAIL", f"tampered QR ({label}) was accepted"
        notes.append(label)
    wait = w.args.stale_seconds - (datetime.now(UTC) - stale_at).total_seconds()
    if wait > 0:
        time.sleep(wait)
    _, d = w.submit(st, w.build_proof(st, stale, captured_at=stale_at))
    if accepted(d) and not flagged(d):
        return "FAIL", f"QR that was {w.args.stale_seconds}s old was accepted unflagged"
    notes.append(f"stale QR ({w.args.stale_seconds}s) -> {d.get('result')}" + (" flagged" if accepted(d) else ""))
    return "PASS", "tampered " + "/".join(notes[:4]) + " rejected; " + notes[4]


def sc_d_relayed_qr_off_campus(w: World):
    st = w.new_student("offcampus")
    sess = w.new_session("d", [st])
    w.enrol(st)
    _, d = w.submit(st, w.build_proof(st, w.qr(sess)))
    if not accepted(d):
        return "FAIL", f"honest-looking proof with no network evidence was rejected ({d.get('result')} {d.get('error_code') or ''}); design says accept and flag"
    if not flagged(d):
        return "FAIL", f"accepted unflagged at {level_of(d)}: a relayed QR from outside the room passes as present. Is loopback inside CAMPUS_EGRESS_CIDRS?"
    return "PASS", f"ACCEPTED and flagged ({level_of(d)}, reasons: {', '.join(d.get('reasons') or [])[:100]})"


def sc_e_emulator_client(w: World):
    st = w.new_student("emulator")
    sess = w.new_session("e", [st])
    w.enrol(st)  # software authenticator that claims UV, attestation none
    campus_ip = w.args.campus_ip
    spoof = {"X-Forwarded-For": campus_ip, "X-Real-IP": campus_ip, "Forwarded": f"for={campus_ip}"}
    body = w.build_proof(st, w.qr(sess), beacon=secrets.token_urlsafe(24))
    body["device_hint"] = "emulator"
    _, d = w.submit(st, body, headers=spoof)
    if accepted(d) and not flagged(d):
        return "FAIL", f"software authenticator with spoofed forwarding headers reached {level_of(d)} unflagged (is TRUSTED_PROXY_HOPS 0?)"
    if not accepted(d):
        return "PASS", f"rejected ({d.get('result')})"
    return "PASS", f"accepted but flagged for review ({level_of(d)}); spoofed {campus_ip} headers and a junk beacon token gave no credit"


def sc_f_other_students_credential(w: World):
    a, b = w.new_student("owner"), w.new_student("thief")
    sess = w.new_session("f", [a, b])
    w.enrol(a)
    w.enrol(b)
    qr = w.qr(sess)
    notes = []
    # thief's token, victim's credential id and victim's key signing the thief's challenge
    _, d1 = w.submit(b, w.build_proof(b, qr, auth=a.auth, cred_id=a.cred_id))
    # thief's token, victim's credential id, thief's own key
    _, d2 = w.submit(b, w.build_proof(b, qr, auth=b.auth, cred_id=a.cred_id))
    # thief signs a challenge that names the victim
    _, d3 = w.submit(b, w.build_proof(b, qr, auth=a.auth, cred_id=a.cred_id, challenge_student_id=a.id))
    for label, d in (("victim key, victim credential", d1), ("own key, victim credential", d2), ("challenge naming victim", d3)):
        if accepted(d):
            return "FAIL", f"student B recorded attendance using student A's credential ({label})"
        notes.append(d.get("error_code") or d.get("result"))
    if w.record(sess, b) or w.record(sess, a):
        return "FAIL", "an attendance record exists after cross-student credential use"
    return "PASS", "all three cross-student variants rejected: " + ", ".join(str(n) for n in notes)


def _approve_replacement(w: World, st: Student, reason: str) -> str | None:
    w.need("POST", "/api/v1/web/passkeys/replacement")
    r = w.request("POST", "/api/v1/web/passkeys/replacement", token=st.token, json_body={"reason": reason})
    if r.status_code not in (200, 201):
        return f"replacement request HTTP {r.status_code}: {r.text[:100]}"
    request_id = r.json().get("request_id")
    a = w.admin("POST", f"/api/v1/admin/web/passkey-replacements/{request_id}/approve", {"note": "attack suite approval"})
    if a.status_code not in (200, 201):
        return f"approval HTTP {a.status_code}: {a.text[:100]}"
    return None


def _credential_row_id(w: World, cred_id: str) -> str | None:
    row = w.db.execute("SELECT id FROM webauthn_credentials WHERE credential_id=%s", [cred_id]).fetchone()
    return str(row["id"]) if row else None


def sc_g_revoked_credential(w: World):
    st = w.new_student("revoked")
    s1, s2, s3 = (w.new_session(f"g{i}", [st]) for i in (1, 2, 3))
    w.enrol(st)
    _, ok = w.submit(st, w.build_proof(st, w.qr(s1)))
    if not accepted(ok):
        raise Skip(f"control proof was not accepted: {ok}")
    row_id = _credential_row_id(w, st.cred_id)
    if not row_id:
        raise Skip("credential row not found in the database")
    captured_before = w.build_proof(st, w.qr(s2))  # scan made while the passkey was still valid
    time.sleep(0.05)
    rv = w.admin("POST", f"/api/v1/admin/web/passkeys/{row_id}/revoke", {"note": "attack suite revocation"})
    if rv.status_code != 200:
        raise Skip(f"revoke endpoint refused: HTTP {rv.status_code} {rv.text[:120]}")
    time.sleep(0.05)
    _, late = w.submit(st, w.build_proof(st, w.qr(s3)))
    if accepted(late):
        return "FAIL", "a proof captured after revocation was accepted"
    if late.get("error_code") != "PASSKEY_REVOKED":
        return "FAIL", f"post-revocation proof was refused with {late.get('error_code') or late.get('result')}, expected PASSKEY_REVOKED"
    _, early = w.submit(st, captured_before)
    if not accepted(early):
        return "PASS", f"post-revocation proof rejected PASSKEY_REVOKED; a proof captured before revocation was {early.get('result')} {early.get('error_code') or ''} (documented: accepted and flagged)".strip()
    if not flagged(early):
        return "FAIL", "a proof captured before revocation was accepted but not flagged for review"
    return "PASS", "post-revocation proof rejected PASSKEY_REVOKED; proof captured before revocation accepted and flagged for review"


def sc_h_storage_wipe_recovery(w: World):
    st = w.new_student("wipe")
    s1, s2, s3 = (w.new_session(f"h{i}", [st]) for i in (1, 2, 3))
    w.enrol(st)
    old_auth, old_cred = st.auth, st.cred_id
    fresh = SoftAuthenticator(w.rp_id or "localhost", w.origin)  # new key: the browser lost its passkey
    v = w.enrol(st, auth=fresh, expect_ok=False)
    body = v.json() if v.headers.get("content-type", "").startswith("application/json") else {}
    if v.status_code == 200 and body.get("status", "ACTIVE") == "ACTIVE":
        return "FAIL", "a second passkey became active without the replacement flow: anyone with a bearer token can swap the device"
    cur = w.request("GET", "/api/v1/web/passkeys/current", token=st.token)
    if cur.status_code == 200 and cur.json() and cur.json().get("credential_id") not in (None, old_cred):
        return "FAIL", "the active credential changed without approval"
    note = f"direct re-enrolment blocked ({v.status_code} {body.get('error', {}).get('code', '')})"
    problem = _approve_replacement(w, st, "browser storage wiped")
    if problem:
        return "FAIL", f"{note}; recovery request or approval failed: {problem}"
    v2 = w.enrol(st, auth=fresh, expect_ok=False)
    if not (v2.status_code == 200 and v2.json().get("status", "ACTIVE") == "ACTIVE"):
        return "FAIL", f"{note}; approved, but the new registration returned {v2.status_code} {v2.text[:120]}"
    st.auth, st.cred_id = fresh, v2.json().get("credential_id", fresh.cred_id)
    _, new_ok = w.submit(st, w.build_proof(st, w.qr(s1)))
    if not accepted(new_ok):
        return "FAIL", f"{note}; new passkey could not scan after recovery: {new_ok}"
    _, old = w.submit(st, w.build_proof(st, w.qr(s2), auth=old_auth, cred_id=old_cred))
    if accepted(old):
        return "FAIL", "the old passkey still works after the replacement completed"
    again = w.enrol(st, auth=SoftAuthenticator(w.rp_id or "localhost", w.origin), expect_ok=False)
    if again.status_code == 200:
        return "FAIL", "approval was reusable: a third passkey was enrolled without a new approval"
    return "PASS", f"{note}; request, approval and new registration worked, new passkey scanned ({new_ok.get('result')}), old passkey refused ({old.get('error_code')}), approval not reusable"


def sc_i_beacon_tokens(w: World):
    w.need("POST", "/api/v1/web/proofs")
    stu = [w.new_student(f"beacon{i}") for i in range(5)]
    sess = w.new_session("i", stu)
    other_room = f"{sess.room}-OTHER"
    key, other_key = w.room_beacon_key(sess.room), w.room_beacon_key(other_room)
    now = datetime.now(UTC)
    good = w.beacon_token(sess.room, key, now)
    cases = {
        "valid": good,
        "relayed 90s later": w.beacon_token(sess.room, key, now - timedelta(seconds=90)),
        "forged": secrets.token_urlsafe(32),
        "wrong room": w.beacon_token(other_room, other_key, now),
        "wrong room key": w.beacon_token(sess.room, other_key, now),
    }
    out = {}
    for st, (label, token) in zip(stu, cases.items()):
        w.enrol(st)
        _, d = w.submit(st, w.build_proof(st, w.qr(sess), beacon=token))
        out[label] = d
    control = out["valid"]
    if not accepted(control) or flagged(control):
        raise Skip(f"control (valid beacon token) was not clean: {control.get('result')} {level_of(control)}; adjust policy or egress ranges")
    bad = [label for label, d in out.items() if label != "valid" and accepted(d) and not flagged(d)]
    if bad:
        return "FAIL", "beacon credit was granted for: " + ", ".join(bad)
    return "PASS", f"valid token -> {level_of(control)}; delayed, forged and wrong-room tokens gave no credit (all flagged)"


def sc_j_wifi_ingest(w: World):
    w.need("POST", "/api/v1/presence/wifi-events")
    now = datetime.now(UTC)
    st = w.new_student("wifi")
    sess = w.new_session("j", [st])
    ap = f"02:{secrets.token_hex(1)}:{secrets.token_hex(1)}:{secrets.token_hex(1)}:{secrets.token_hex(1)}:{secrets.token_hex(1)}"
    notes, not_run = [], []
    event = w.wifi_event(st, ap, now)
    for label, token in (("no token", None), ("wrong token", "not-the-token-" + secrets.token_hex(8)), ("empty token", "")):
        r = w.ingest([event], token)
        if r.status_code == 503:
            raise Skip("Wi-Fi ingest is not configured on the server (set WIFI_INGEST_TOKEN, at least 24 characters)")
        if r.status_code < 400:
            return "FAIL", f"Wi-Fi ingest accepted a request with {label} (HTTP {r.status_code})"
    notes.append("missing, wrong and empty tokens rejected")
    token = w.args.ingest_token
    if not token:
        not_run.append("oversize batch and future timestamps need a valid ingest token (--ingest-token or WIFI_INGEST_TOKEN)")
    else:
        w.map_ap(ap, sess.room)
        r = w.ingest([w.wifi_event(st, ap, now)], token)
        if r.status_code >= 400:
            raise Skip(f"valid ingest token was refused (HTTP {r.status_code}); cannot test further")
        big = [w.wifi_event(st, ap, now) for _ in range(w.args.oversize_events)]
        r = w.ingest(big, token)
        if r.status_code < 400 or r.status_code >= 500:
            return "FAIL", f"oversized batch ({len(big)} events) got HTTP {r.status_code}, expected a clean 4xx"
        notes.append(f"{len(big)}-event batch -> {r.status_code}")
        if not w.present("POST", "/api/v1/web/passkeys/register/options") or not w.present("POST", "/api/v1/web/proofs"):
            not_run.append("future-timestamp check needs the web proof endpoints (not present in this build)")
        else:
            fut_student = w.new_student("wififuture")
            fsess = w.new_session("j2", [fut_student])
            w.map_ap(ap, fsess.room)
            w.enrol(fut_student)
            w.ingest([w.wifi_event(fut_student, ap, now + timedelta(days=1)), w.wifi_event(fut_student, ap, now + timedelta(hours=2))], token)
            _, d = w.submit(fut_student, w.build_proof(fut_student, w.qr(fsess)))
            if accepted(d) and not flagged(d):
                return "FAIL", f"a Wi-Fi event timestamped in the future counted as association ({level_of(d)})"
            notes.append("future-dated events earned no credit")
    if not_run:
        notes.append("not run: " + "; ".join(not_run))
    return "PASS", "; ".join(notes)


def run_anomaly_scan(w: World) -> str:
    """Run the real scan job with --apply against the throwaway database."""
    script = ROOT / "scripts" / "anomaly_scan.py"
    if not script.exists():
        raise Skip("scripts/anomaly_scan.py is not present")
    env = {**os.environ, "DATABASE_URL": w.args.database_url, "PYTHONPATH": str(ROOT), "APP_ENV": "development"}
    done = subprocess.run([sys.executable, str(script), "--apply", "--since", "2"], capture_output=True, text=True, env=env, cwd=ROOT, timeout=300)
    return f"anomaly_scan --apply exit {done.returncode}" + ("" if done.returncode == 0 else f": {done.stderr[-200:]}")


def sc_k_spot_checks(w: World):
    w.need("GET", "/api/v1/web/spot-checks/pending")
    stu = [w.new_student(f"spot{i}") for i in range(10)]
    sess = w.new_session("k", stu)
    for st in stu:
        w.enrol(st)
        _, d = w.submit(st, w.build_proof(st, w.qr(sess)))
        if not accepted(d):
            raise Skip(f"setup proof not accepted: {d}")
    r = w.request("POST", f"/api/v1/faculty/attendance-sessions/{sess.id}/spot-check", faculty=True, json_body={"percent": 30})
    if r.status_code not in (200, 201):
        raise Skip(f"spot check could not be started: HTTP {r.status_code} {r.text[:120]}")
    info = r.json()
    pending = {}
    for st in stu:
        p = w.request("GET", "/api/v1/web/spot-checks/pending", token=st.token)
        pending[st.roll] = p.json() if p.status_code == 200 else []
    chosen = [st for st in stu if pending[st.roll]]
    if not 1 <= len(chosen) <= 5:
        return "FAIL", f"30 percent of 10 should select roughly 3, selected {len(chosen)} (server said {info.get('selected')})"
    if info.get("selected") not in (None, len(chosen)):
        return "FAIL", f"server reported {info.get('selected')} selected but {len(chosen)} students see a pending check"
    responder, silent = chosen[0], chosen[1:]
    sid = pending[responder.roll][0]["spot_check_id"]
    rr = w.request("POST", f"/api/v1/web/spot-checks/{sid}/respond", token=responder.token, json_body=w.build_proof(responder, w.qr(sess)))
    notes = [f"{len(chosen)} of 10 selected", f"responder -> {rr.status_code} {rr.json().get('result') if rr.status_code == 200 else ''}".strip()]
    if rr.status_code != 200:
        return "FAIL", "a selected student could not answer the spot check with a fresh proof: " + "; ".join(notes)
    if not silent:
        return "PASS", "; ".join(notes) + "; partial: only one student was selected, no non-responder to time out"
    # Fast path for the test database we own: pretend the 299 second window has passed.
    w.db.execute("UPDATE spot_checks SET created_at = now() - interval '10 minutes', expires_at = now() - interval '1 minute' WHERE id = %s", [info.get("spot_check_id")])
    ran = run_anomaly_scan(w)
    targets = {row["student_id"]: row["result"] for row in w.db.execute(
        "SELECT student_id, result FROM spot_check_targets WHERE spot_check_id = %s", [info.get("spot_check_id")]).fetchall()}
    for st in silent:
        if targets.get(uuid.UUID(st.id)) != "NO_RESPONSE":
            return "FAIL", f"non-responder was not marked NO_RESPONSE ({targets.get(uuid.UUID(st.id))}); {ran}"
        if w.record(sess, st) is None:
            return "FAIL", "a non-responder lost their PRESENT record: silence must flag, never remove"
    if targets.get(uuid.UUID(responder.id)) == "NO_RESPONSE":
        return "FAIL", "the student who answered was timed out as a non-responder"
    rv = w.request("GET", f"/api/v1/faculty/attendance-sessions/{sess.id}/review", faculty=True)
    rows = {row["roll_number"]: row for row in rv.json()} if rv.status_code == 200 else {}
    unflagged = [st.roll for st in silent if rows.get(st.roll, {}).get("assurance_level") == "HIGH"]
    reasons = " | ".join(rows.get(silent[0].roll, {}).get("reasons") or [])
    if unflagged:
        return "FAIL", f"non-responders still rated HIGH: {unflagged}"
    return "PASS", "; ".join(notes) + f"; {len(silent)} non-responders marked NO_RESPONSE, records stay PRESENT, level {rows.get(silent[0].roll, {}).get('assurance_level')}, reasons: {reasons[:120]} ({ran})"


def sc_l_coscan_anomaly(w: World):
    w.need("GET", "/api/v1/admin/assurance/anomalies")
    pair = [w.new_student("pairA"), w.new_student("pairB")]
    honest = [w.new_student(f"honest{i}") for i in range(6)]
    everyone = pair + honest
    for st in everyone:
        w.enrol(st)
    rng = random.Random(7)
    gap = w.args.coscan_gap
    for n in range(w.args.coscan_sessions):
        sess = w.new_session(f"l{n}", everyone)
        qr = w.qr(sess)
        bodies = [(st, w.build_proof(st, qr)) for st in pair]
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            list(pool.map(lambda item: w.submit(*item), bodies))
        # Honest students arrive one at a time, more than the 3 second window apart. A real class spreads over minutes.
        for st in rng.sample(honest, len(honest)):
            time.sleep(gap + rng.uniform(0, 1))
            w.submit(st, w.build_proof(st, w.qr(sess)))
    ran = run_anomaly_scan(w)
    r = w.admin("GET", "/api/v1/admin/assurance/anomalies?state=open")
    if r.status_code != 200:
        raise Skip(f"anomaly list unavailable: HTTP {r.status_code}")
    rolls = {p.roll for p in pair}
    hits = [a for a in r.json() if rolls <= {s["roll_number"] for s in a.get("students", [])}]
    false_pos = [a for a in r.json() if a.get("kind") == "CO_SCAN" and {s["roll_number"] for s in a.get("students", [])} & {h.roll for h in honest} and not (rolls & {s["roll_number"] for s in a.get("students", [])})]
    if not hits:
        return "FAIL", f"{w.args.coscan_sessions} sessions of synthetic co-scanning were not detected ({ran}); detector thresholds may need more sessions (--coscan-sessions)"
    return "PASS", f"pair flagged as {hits[0].get('kind')} severity {hits[0].get('severity')} ({ran}); {len(false_pos)} CO_SCAN anomalies touch honest students only (other kinds, such as room changes from the harness reusing students across rooms, are not counted)"


def sc_m_honest_high(w: World):
    w.need("POST", "/api/v1/web/proofs")
    st = w.new_student("honest")
    sess = w.new_session("m", [st])
    w.enrol(st)
    ap = "02:" + ":".join(secrets.token_hex(1) for _ in range(5))
    key = w.room_beacon_key(sess.room)
    w.map_ap(ap, sess.room)
    if not w.args.ingest_token:
        raise Skip("Wi-Fi ingest token not given (--ingest-token or WIFI_INGEST_TOKEN); cannot build full evidence")
    ing = w.ingest([w.wifi_event(st, ap, datetime.now(UTC) - timedelta(seconds=20))], w.args.ingest_token)
    if ing.status_code >= 400:
        raise Skip(f"ingest refused the valid token: HTTP {ing.status_code}")
    token = w.beacon_token(sess.room, key, datetime.now(UTC))
    _, d = w.submit(st, w.build_proof(st, w.qr(sess), beacon=token))
    if not accepted(d):
        return "FAIL", f"honest student with passkey, Wi-Fi and beacon was rejected: {d}"
    if level_of(d) != "HIGH" or d.get("needs_review"):
        return "FAIL", f"false review: honest student scored {level_of(d)} needs_review={d.get('needs_review')} reasons={d.get('reasons')}"
    return "PASS", "passkey with verification, Wi-Fi association and beacon token gave HIGH with no review"


def sc_n_enrolment_rate_limit(w: World):
    w.need("POST", "/api/v1/web/passkeys/register/options")
    st = w.new_student("ratelimit")
    codes = []
    for _ in range(w.args.enrol_burst):
        r = w.http.post("/api/v1/web/passkeys/register/options", json={}, headers={"Authorization": f"Bearer {st.token}"})
        codes.append(r.status_code)
        if r.status_code == 429:
            break
    junk = [w.http.post("/api/v1/web/passkeys/register/verify", json={"challenge_id": str(uuid.uuid4()), "credential": {}},
                        headers={"Authorization": f"Bearer {st.token}"}).status_code for _ in range(w.args.enrol_burst)]
    if 429 not in codes and 429 not in junk:
        return "FAIL", f"{w.args.enrol_burst} enrolment option requests and {w.args.enrol_burst} junk verifications never hit a rate limit"
    if any(c >= 500 for c in codes + junk):
        return "FAIL", "server error while hammering enrolment"
    return "PASS", f"429 after {codes.index(429) + 1 if 429 in codes else 'junk verify burst'} requests"


SCENARIOS: list[tuple[str, str, Callable]] = [
    ("a", "Bot signs without user verification", sc_a_bot_without_uv),
    ("b", "Assertion replay and counter rollback", sc_b_replay_and_rollback),
    ("c", "Tampered and stale QR", sc_c_tampered_and_stale_qr),
    ("d", "QR relayed to an off-campus student", sc_d_relayed_qr_off_campus),
    ("e", "Off-campus emulator style client", sc_e_emulator_client),
    ("f", "Another student's credential", sc_f_other_students_credential),
    ("g", "Revoked credential", sc_g_revoked_credential),
    ("h", "Storage wipe recovery", sc_h_storage_wipe_recovery),
    ("i", "Beacon token relay, forgery, wrong room", sc_i_beacon_tokens),
    ("j", "Wi-Fi ingest abuse", sc_j_wifi_ingest),
    ("k", "Spot check selection and non-responders", sc_k_spot_checks),
    ("l", "Co-scan anomaly detection", sc_l_coscan_anomaly),
    ("m", "Honest high-assurance student", sc_m_honest_high),
    ("n", "Enrolment rate limits", sc_n_enrolment_rate_limit),
]


def run_scenarios(w: World, only: set[str] | None) -> list[Result]:
    results = []
    for sid, title, fn in SCENARIOS:
        if only and sid not in only:
            continue
        started = time.time()
        try:
            status, detail = fn(w)
        except Skip as exc:
            status, detail = "SKIP", str(exc)
        except Exception as exc:  # a crash is not a pass
            status, detail = "FAIL", f"harness or server error: {type(exc).__name__}: {str(exc)[:200]}"
        res = Result(sid, title, status, detail, round(time.time() - started, 2))
        results.append(res)
        print(f"[{status:<4}] {sid}) {title}: {detail}", flush=True)
    return results


# ---------------------------------------------------------------------------------------
# Self test (no API, no database)
# ---------------------------------------------------------------------------------------

def self_test() -> int:
    failures: list[str] = []

    def expect(name: str, ok: bool) -> None:
        print(("ok   " if ok else "FAIL ") + name)
        if not ok:
            failures.append(name)

    for value in (0, 23, 24, 255, 256, 65536, 2**32, -1, -7, -25, -300, b"abc", "text", [1, [2]], {"a": 1, 1: b"x", -2: "y"}, True, None):
        expect(f"cbor round trip {value!r}"[:60], cbor_decode(cbor_encode(value)) == value)
    expect("cbor known vector 0x18 0x64 for 100", cbor_encode(100) == b"\x18\x64")
    expect("cbor known vector -7 is 0x26", cbor_encode(-7) == b"\x26")

    auth = SoftAuthenticator("localhost", "https://localhost")
    credential = auth.create({"challenge": b64u(b"x" * 32), "rp": {"id": "localhost"}, "user": {"id": b64u(b"user")}})
    att = cbor_decode(b64u_decode(credential["response"]["attestationObject"]))
    expect("attestation format is none", att["fmt"] == "none" and att["attStmt"] == {})
    ad = att["authData"]
    expect("registration flags UP UV AT", ad[32] == FLAG_UP | FLAG_UV | FLAG_AT)
    cred_len = struct.unpack(">H", ad[53:55])[0]
    expect("credential id embedded", ad[55:55 + cred_len] == auth.credential_id)
    cose = cbor_decode(ad[55 + cred_len:])
    expect("COSE key is ES256 P-256", cose[1] == 2 and cose[3] == -7 and cose[-1] == 1)
    pub = ec.EllipticCurvePublicNumbers(int.from_bytes(cose[-2], "big"), int.from_bytes(cose[-3], "big"), ec.SECP256R1()).public_key()

    qr = {"session_id": "s", "epoch": 3}
    pid, cap = str(uuid.uuid4()), rfc3339_ms(datetime(2026, 1, 2, 3, 4, 5, 678000, tzinfo=UTC))
    chal = web_proof_challenge(qr, "student-1", cap, pid)
    expect("challenge is deterministic", chal == web_proof_challenge({"epoch": 3, "session_id": "s"}, "student-1", cap, pid))
    expect("challenge binds the student", chal != web_proof_challenge(qr, "student-2", cap, pid))
    expect("challenge binds the QR", chal != web_proof_challenge({**qr, "epoch": 4}, "student-1", cap, pid))
    expect("timestamp has millisecond Z form", cap == "2026-01-02T03:04:05.678Z")

    a1 = auth.get(chal)
    info = verify_assertion(a1, pub, "localhost", chal)
    expect("assertion verifies with UV and counter 1", info == {"up": True, "uv": True, "counter": 1})
    a2 = auth.get(chal)
    expect("counter increments", verify_assertion(a2, pub, "localhost", chal)["counter"] == 2)
    expect("counter can be rolled back", verify_assertion(auth.get(chal, counter=1), pub, "localhost", chal)["counter"] == 1)
    expect("UV bit can be cleared", verify_assertion(auth.get(chal, uv=False), pub, "localhost", chal)["uv"] is False)
    expect("DER signature parses", decode_dss_signature(b64u_decode(a1["response"]["signature"])) is not None)
    for label, fn in (("wrong challenge", lambda: verify_assertion(a1, pub, "localhost", "other")),
                      ("wrong rp id", lambda: verify_assertion(a1, pub, "evil.test", chal))):
        try:
            fn()
            expect(f"verifier rejects {label}", False)
        except Exception:  # noqa: BLE001
            expect(f"verifier rejects {label}", True)
    forged = json.loads(json.dumps(a1))
    sig = bytearray(b64u_decode(forged["response"]["signature"]))
    sig[-1] ^= 1
    forged["response"]["signature"] = b64u(bytes(sig))
    try:
        verify_assertion(forged, pub, "localhost", chal)
        expect("verifier rejects tampered signature", False)
    except Exception:  # noqa: BLE001
        expect("verifier rejects tampered signature", True)
    other = SoftAuthenticator("localhost", "https://localhost")
    try:
        verify_assertion(other.get(chal), pub, "localhost", chal)
        expect("verifier rejects another key", False)
    except Exception:  # noqa: BLE001
        expect("verifier rejects another key", True)

    results = [Result("a", "x", "PASS", "ok"), Result("b", "y", "FAIL", "bad"), Result("c", "z", "SKIP", "n/a")]
    report = build_report(results, {"base": "test"})
    expect("report counts", report["summary"] == {"PASS": 1, "FAIL": 1, "SKIP": 1})
    expect("report is JSON serialisable", bool(json.dumps(report)))
    expect("table lists every row", all(r.title in render_table(results) for r in results))
    expect("loopback host allowed", host_allowed("127.0.0.1", []) and host_allowed("api.localhost", []) and not host_allowed("example.com", []))
    for url, ok in (("postgresql://localhost/offlineqr_test_attack", True), ("postgresql://localhost/offlineqr_attendance_goal02", False),
                    ("postgresql://localhost/offlineqr_stress_attack", False), ("postgresql://localhost/proddb", False),
                    ("postgresql://db.example.com/offlineqr_test_attack", False)):
        try:
            check_database_url(url)
            expect(f"database guard {url}", ok)
        except SystemExit:
            expect(f"database guard {url}", not ok)
    print(f"\n{'self-test passed' if not failures else 'self-test FAILED: ' + ', '.join(failures)}")
    return 1 if failures else 0


# ---------------------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------------------

def ensure_database(url: str, force: bool) -> None:
    import psycopg
    name = database_name(url)
    admin_url = url.rsplit("/", 1)[0] + "/postgres"
    with psycopg.connect(admin_url, autocommit=True) as conn:
        exists = conn.execute("SELECT 1 FROM pg_database WHERE datname=%s", [name]).fetchone() is not None
    if exists and not force:
        return
    print(f"building throwaway database {name} with scripts/db_reset.sh", flush=True)
    subprocess.run(["scripts/db_reset.sh"], cwd=ROOT, env={**os.environ, "DB_NAME": name}, check=True, capture_output=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", default="http://127.0.0.1:8213")
    parser.add_argument("--database-url", default=os.environ.get("ATTACK_DATABASE_URL", DEFAULT_DB))
    parser.add_argument("--report", default="attack-report.json")
    parser.add_argument("--allow-host", action="append", default=[], help="extra API host you are authorised to attack")
    parser.add_argument("--reset-db", action="store_true", help="drop and rebuild the throwaway database first")
    parser.add_argument("--only", help="comma separated scenario ids, for example a,d,m")
    parser.add_argument("--origin", default=(os.environ.get("WEBAUTHN_ORIGINS", "").split(",")[0] or "https://localhost"), help="origin the API expects in clientDataJSON")
    parser.add_argument("--ingest-token", default=os.environ.get("WIFI_INGEST_TOKEN"))
    parser.add_argument("--campus-ip", default=None, help="an address inside CAMPUS_EGRESS_CIDRS, used for header spoofing")
    parser.add_argument("--stale-seconds", type=int, default=40)
    parser.add_argument("--oversize-events", type=int, default=20000)
    parser.add_argument("--coscan-sessions", type=int, default=5)
    parser.add_argument("--coscan-gap", type=float, default=3.3, help="seconds between honest scans in scenario l (detector window is 3)")
    parser.add_argument("--spot-wait", type=int, default=120, help="longest spot-check expiry worth waiting for")
    parser.add_argument("--enrol-burst", type=int, default=40)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--list", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        return self_test()
    if args.list:
        for sid, title, _ in SCENARIOS:
            print(f"{sid}  {title}")
        return 0
    host = urlparse(args.base).hostname or ""
    if not host_allowed(host, args.allow_host):
        raise SystemExit(f"refusing {host!r}: not loopback and not in --allow-host")
    db_name = check_database_url(args.database_url)
    if args.campus_ip is None:
        cidr = (os.environ.get("CAMPUS_EGRESS_CIDRS") or "10.20.0.0/16").split(",")[0].strip()
        args.campus_ip = str(next(ipaddress.ip_network(cidr, strict=False).hosts()))
    try:
        socket.create_connection((host, urlparse(args.base).port or 80), timeout=3).close()
    except OSError as exc:
        raise SystemExit(f"nothing is listening at {args.base} ({exc}). Start the API first; this script starts nothing.")
    ensure_database(args.database_url, args.reset_db)
    world = World(args.base, args.database_url, args)
    world.faculty_login()
    only = {s.strip() for s in args.only.split(",")} if args.only else None
    results = run_scenarios(world, only)
    report = build_report(results, {"base": args.base, "database": db_name, "origin": args.origin, "ingest_token_given": bool(args.ingest_token)})
    Path(args.report).write_text(json.dumps(report, indent=2))
    print("\n" + render_table(results))
    print(f"\nreport written to {args.report}")
    return 1 if report["summary"]["FAIL"] else 0


if __name__ == "__main__":
    sys.exit(main())
