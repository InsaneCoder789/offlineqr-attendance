"""Synthetic data builders for the anomaly tests. They write only to the test database."""
from __future__ import annotations

import hashlib
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import psycopg
from psycopg.rows import dict_row

from backend.app.config import get_settings

FACULTY_OWNER = UUID("40000000-0000-4000-8000-000000000001")  # also ICT admin in the dev seed
FACULTY_OTHER = UUID("40000000-0000-4000-8000-000000000002")
OFFERING = UUID("60000000-0000-4000-8000-000000000001")
_counter = [0]
T0 = datetime(2026, 3, 2, 9, 0, 0, tzinfo=UTC)


def connect():
    return psycopg.connect(get_settings().database_url, row_factory=dict_row)


def make_students(conn, n: int, prefix: str = "AN") -> list[UUID]:
    ids = []
    for i in range(n):
        sid = uuid4()
        conn.execute(
            "INSERT INTO students (id, roll_number, institutional_email, display_name) VALUES (%s, %s, %s, %s)",
            [sid, f"{prefix}{uuid4().hex[:8]}", f"{uuid4().hex}@example.edu", f"Synthetic student {i}"],
        )
        ids.append(sid)
    return ids


def make_session(conn, *, started: datetime = T0, minutes: int = 50, state: str = "CLOSED",
                 faculty: UUID = FACULTY_OWNER, offering: UUID = OFFERING) -> UUID:
    sid = uuid4()
    _counter[0] += 1
    closed = started + timedelta(minutes=minutes) if state == "CLOSED" else None
    conn.execute(
        """
        INSERT INTO attendance_sessions (id, course_offering_id, created_by_faculty_id, scheduled_start, scheduled_end,
                                         started_at, closed_at, state)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        """,
        [sid, offering, faculty, started + timedelta(milliseconds=_counter[0]), started + timedelta(minutes=minutes), started, closed, state],
    )
    return sid


def scan(conn, session: UUID, student: UUID, at: datetime) -> None:
    conn.execute(
        "INSERT INTO attendance_records (attendance_session_id, student_id, status, method, recorded_at) "
        "VALUES (%s, %s, 'PRESENT', 'DYNAMIC_QR', %s)",
        [session, student, at],
    )


def evidence(conn, session: UUID, student: UUID, kind: str, *, points: int = 0, verified: bool = True,
             signal: dict | None = None, at: datetime | None = None) -> None:
    from psycopg.types.json import Jsonb
    conn.execute(
        "INSERT INTO presence_evidence (session_id, student_id, kind, verified, points, signal, observed_at) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s)",
        [session, student, kind, verified, points, Jsonb(signal or {}), at or T0],
    )


def device(conn, student: UUID, when: datetime) -> None:
    fingerprint = hashlib.sha256(uuid4().bytes).hexdigest()
    conn.execute(
        "INSERT INTO device_registrations (student_id, public_key, public_key_algorithm, key_fingerprint, platform, status, created_at) "
        "VALUES (%s, 'k', 'Ed25519', %s, 'android', 'REVOKED', %s)",
        [student, fingerprint, when],
    )
