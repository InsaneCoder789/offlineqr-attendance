"""Class-time lock: while a student's class has attendance open, their account is pinned to their own phone.

Rules, checked at sign-in after the password is verified (so they never reveal anything to a wrong password):

1. A phone registered to one student cannot sign in as another student. The app remembers which passkey it
   holds and sends that credential id; if it belongs to a different student's active passkey, the sign-in is
   refused at any time. ICT releases the phone by revoking that passkey.
2. While the student's class is live, they can only sign in on the phone that holds their own active passkey.
   A sign-in from any other phone is refused until attendance closes.
3. One session per student. A successful sign-in ends every other session for that student.
4. While the class is live the server refuses sign-out, so the session cannot be handed over mid-class.

Every refusal is written to the audit log, and a refusal during a live class is raised as a CLASS_LOCK_SIGN_IN
anomaly so ICT and the teacher can see it. The credential id is an identifier, not proof of the phone: the
decisive check is still that every scan must be signed by the student's own passkey.
"""
from __future__ import annotations

import logging
from uuid import UUID

from psycopg.types.json import Jsonb

from .errors import ApiError

logger = logging.getLogger(__name__)

DEVICE_TAKEN = "DEVICE_REGISTERED_TO_ANOTHER_STUDENT"
CLASS_LOCKED = "CLASS_IN_PROGRESS_LOCKED"


def active_class(conn, student_id: UUID) -> dict | None:
    """The live attendance session this student is on the roster of, if any."""
    return conn.execute(
        """
        SELECT s.id AS session_id, s.scheduled_end, c.code AS course_code, c.name AS course_name
        FROM attendance_sessions s
        JOIN attendance_session_roster r ON r.attendance_session_id = s.id AND r.student_id = %s
        JOIN course_offerings o ON o.id = s.course_offering_id
        JOIN courses c ON c.id = o.course_id
        WHERE s.state = 'ACTIVE'
        ORDER BY s.started_at DESC NULLS LAST
        LIMIT 1
        """,
        [student_id],
    ).fetchone()


def lock_status(conn, student_id: UUID) -> dict:
    live = active_class(conn, student_id)
    if live is None:
        return {"locked": False}
    return {
        "locked": True,
        "session_id": str(live["session_id"]),
        "course": f"{live['course_code']} {live['course_name']}".strip(),
        "until": live["scheduled_end"].isoformat() if live["scheduled_end"] else None,
    }


def check_sign_in(conn, student_id: UUID, device_credential_id: str | None) -> ApiError | None:
    """Return the ApiError to raise when this sign-in breaks a lock rule, after recording the refusal.
    Call only after the password is verified, and raise the error after the transaction commits."""
    device = None
    if device_credential_id:
        device = conn.execute(
            "SELECT student_id FROM webauthn_credentials WHERE credential_id = %s AND status = 'ACTIVE'",
            [device_credential_id],
        ).fetchone()
    live = active_class(conn, student_id)

    if device is not None and device["student_id"] != student_id:
        _refuse(conn, student_id, live, DEVICE_TAKEN, {"phone_owner": str(device["student_id"])})
        return ApiError(
            DEVICE_TAKEN,
            "This phone is registered to another student. Each phone can be used by one student. Ask ICT to release it.",
            409,
        )

    if live is not None:
        own = conn.execute(
            "SELECT credential_id FROM webauthn_credentials WHERE student_id = %s AND status = 'ACTIVE'",
            [student_id],
        ).fetchone()
        if own is not None and own["credential_id"] != device_credential_id:
            _refuse(conn, student_id, live, CLASS_LOCKED, {"presented_device": bool(device_credential_id)})
            return ApiError(
                CLASS_LOCKED,
                f"Your class {live['course_code']} is in progress, so you can only sign in on your own registered phone until it ends.",
                423,
            )
    return None


def check_sign_out(conn, student_id: UUID) -> None:
    live = active_class(conn, student_id)
    if live is not None:
        raise ApiError(
            CLASS_LOCKED,
            f"You can sign out after {live['course_code']} ends. Attendance for this class is still open.",
            423,
        )


def _refuse(conn, student_id: UUID, live: dict | None, code: str, detail: dict) -> None:
    conn.execute(
        """
        INSERT INTO audit_logs (actor_type, actor_id, event_type, entity_type, entity_id, metadata)
        VALUES ('STUDENT', %s, 'SIGN_IN_REFUSED', 'student', %s, %s)
        """,
        [student_id, student_id, Jsonb({"reason": code, "during_class": live is not None, **detail})],
    )
    if live is None:
        return
    row = conn.execute(
        """
        INSERT INTO anomalies (kind, severity, session_id, detail, dedupe_key)
        VALUES ('CLASS_LOCK_SIGN_IN', 2, %s, %s, %s)
        ON CONFLICT (dedupe_key) DO NOTHING
        RETURNING id
        """,
        [live["session_id"], Jsonb({"reason": code, **detail}), f"class-lock:{live['session_id']}:{student_id}:{code}"],
    ).fetchone()
    if row is not None:
        conn.execute("INSERT INTO anomaly_students (anomaly_id, student_id, penalty) VALUES (%s, %s, 0)", [row["id"], student_id])
    logger.info("class lock refused sign-in reason=%s during_class=%s", code, live is not None)
