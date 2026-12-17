"""Assurance policies, review queue, anomalies, spot checks (assurance and anomaly agents)."""
from __future__ import annotations

import json
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from .assurance_service import KINDS, LEVELS, assess
from .attendance_service import _session_by_id
from .auth_deps import faculty_id, ict_admin
from .db import connect
from .errors import ApiError

router = APIRouter()


# ---------------------------------------------------------------------------------------------------------------------
# Section: assurance agent. Policy, summary and faculty review. The anomaly agent appends its own section at the end.
# ---------------------------------------------------------------------------------------------------------------------

class PolicyIn(BaseModel):
    course_offering_id: UUID | None = None
    min_ok: int = Field(ge=0, le=100)
    min_high: int = Field(ge=0, le=100)
    require_kinds: list[str] = Field(default_factory=list, max_length=len(KINDS))


class ReviewDecisionIn(BaseModel):
    decision: Literal["CONFIRM", "REJECT"]
    note: str = Field(default="", max_length=500)


def _policy_out(row: dict) -> dict:
    return {"min_ok": row["min_ok"], "min_high": row["min_high"], "require_kinds": list(row["require_kinds"] or [])}


def _audit(conn, event_type: str, actor_type: str, actor_id, entity_type: str, entity_id, metadata: dict) -> None:
    conn.execute(
        """
        INSERT INTO audit_logs (event_type, entity_type, entity_id, actor_type, actor_id, metadata)
        VALUES (%s, %s, %s, %s, %s, %s::jsonb)
        """,
        [event_type, entity_type, entity_id, actor_type, actor_id, json.dumps(metadata)],
    )


@router.get("/api/v1/admin/assurance/policy")
def get_policy(request: Request, q: str = "", limit: int = 200) -> dict:
    """The institution default plus course offerings (overrides first), so a first override can be created."""
    ict_admin(request)
    limit = max(1, min(limit, 500))
    with connect() as conn:
        default = conn.execute(
            "SELECT min_ok, min_high, require_kinds FROM assurance_policies WHERE course_offering_id IS NULL"
        ).fetchone()
        default_out = _policy_out(default) if default else {"min_ok": 50, "min_high": 70, "require_kinds": []}
        courses = conn.execute(
            """
            SELECT co.id AS course_offering_id, c.code AS course_code, p.course_offering_id IS NOT NULL AS is_override,
                   p.min_ok, p.min_high, p.require_kinds
            FROM course_offerings co
            JOIN courses c ON c.id = co.course_id
            LEFT JOIN assurance_policies p ON p.course_offering_id = co.id
            WHERE (%(q)s = '' OR c.code ILIKE %(like)s)
            ORDER BY (p.course_offering_id IS NULL), c.code, co.id
            LIMIT %(limit)s
            """,
            {"q": q.strip(), "like": f"%{q.strip()}%", "limit": limit},
        ).fetchall()
    return {
        "default": default_out,
        "courses": [
            {
                "course_offering_id": r["course_offering_id"], "course_code": r["course_code"],
                "is_override": r["is_override"],
                "policy": _policy_out(r) if r["is_override"] else default_out,
            }
            for r in courses
        ],
    }


@router.delete("/api/v1/admin/assurance/policy/{course_offering_id}")
def delete_policy_override(course_offering_id: UUID, request: Request) -> dict:
    admin_id, _profile = ict_admin(request)
    with connect() as conn:
        with conn.transaction():
            removed = conn.execute(
                "DELETE FROM assurance_policies WHERE course_offering_id = %s", [course_offering_id]
            ).rowcount
            if removed:
                _audit(conn, "ASSURANCE_POLICY_OVERRIDE_REMOVED", "ICT_ADMIN", admin_id, "course_offering",
                       course_offering_id, {})
    return {"course_offering_id": str(course_offering_id), "removed": bool(removed)}


@router.put("/api/v1/admin/assurance/policy")
def put_policy(payload: PolicyIn, request: Request) -> dict:
    admin_id, _profile = ict_admin(request)
    if payload.min_ok > payload.min_high:
        raise ApiError("POLICY_THRESHOLDS_INVALID", "The OK threshold cannot be higher than the High threshold.", 422)
    unknown = [k for k in payload.require_kinds if k not in KINDS or k == "ANOMALY"]
    if unknown:
        raise ApiError("POLICY_KIND_UNKNOWN", f"Unknown evidence kind: {unknown[0]}.", 422)
    kinds = sorted(set(payload.require_kinds))
    with connect() as conn:
        with conn.transaction():
            if payload.course_offering_id is not None:
                exists = conn.execute(
                    "SELECT 1 FROM course_offerings WHERE id = %s", [payload.course_offering_id]
                ).fetchone()
                if exists is None:
                    raise ApiError("COURSE_NOT_FOUND", "Course offering was not found.", 404)
                conn.execute(
                    """
                    INSERT INTO assurance_policies (course_offering_id, min_ok, min_high, require_kinds, updated_by, updated_at)
                    VALUES (%s, %s, %s, %s, %s, now())
                    ON CONFLICT (course_offering_id)
                    DO UPDATE SET min_ok = excluded.min_ok, min_high = excluded.min_high,
                                  require_kinds = excluded.require_kinds, updated_by = excluded.updated_by,
                                  updated_at = now()
                    """,
                    [payload.course_offering_id, payload.min_ok, payload.min_high, kinds, admin_id],
                )
            else:
                conn.execute(
                    """
                    UPDATE assurance_policies
                    SET min_ok = %s, min_high = %s, require_kinds = %s, updated_by = %s, updated_at = now()
                    WHERE course_offering_id IS NULL
                    """,
                    [payload.min_ok, payload.min_high, kinds, admin_id],
                )
                if conn.execute("SELECT 1 FROM assurance_policies WHERE course_offering_id IS NULL").fetchone() is None:
                    conn.execute(
                        """
                        INSERT INTO assurance_policies (course_offering_id, min_ok, min_high, require_kinds, updated_by)
                        VALUES (NULL, %s, %s, %s, %s)
                        """,
                        [payload.min_ok, payload.min_high, kinds, admin_id],
                    )
            _audit(conn, "ASSURANCE_POLICY_UPDATED", "ict_admin", admin_id, "assurance_policy",
                   payload.course_offering_id,
                   {"min_ok": payload.min_ok, "min_high": payload.min_high, "require_kinds": kinds})
    return {
        "course_offering_id": payload.course_offering_id,
        "policy": {"min_ok": payload.min_ok, "min_high": payload.min_high, "require_kinds": kinds},
    }


def _open_anomaly_count(conn) -> int:
    """Replaced by the anomaly agent once its table exists. Until then there are no open anomalies to count."""
    return 0


@router.get("/api/v1/admin/assurance/summary")
def assurance_summary(request: Request, days: int = 7) -> dict:
    ict_admin(request)
    days = max(1, min(days, 90))
    with connect() as conn:
        level_rows = conn.execute(
            """
            SELECT assurance_level, COUNT(*)::int AS n FROM attendance_records
            WHERE assurance_level IS NOT NULL AND updated_at >= now() - make_interval(days => %s)
            GROUP BY assurance_level
            """,
            [days],
        ).fetchall()
        kind_rows = conn.execute(
            """
            SELECT kind, COUNT(*) FILTER (WHERE verified)::int AS verified, COUNT(*) FILTER (WHERE NOT verified)::int AS failed
            FROM presence_evidence
            WHERE observed_at >= now() - make_interval(days => %s)
            GROUP BY kind ORDER BY kind
            """,
            [days],
        ).fetchall()
        daily_rows = conn.execute(
            """
            SELECT (updated_at AT TIME ZONE 'UTC')::date AS day, assurance_level, COUNT(*)::int AS n
            FROM attendance_records
            WHERE assurance_level IS NOT NULL AND updated_at >= now() - make_interval(days => %s)
            GROUP BY 1, 2 ORDER BY 1
            """,
            [days],
        ).fetchall()
        open_reviews = conn.execute(
            "SELECT COUNT(*)::int AS n FROM attendance_records WHERE needs_review AND review_state = 'PENDING'"
        ).fetchone()["n"]
        open_anomalies = _open_anomaly_count(conn)
    levels = {level: 0 for level in LEVELS}
    for row in level_rows:
        levels[row["assurance_level"]] = row["n"]
    daily: dict = {}
    for row in daily_rows:
        entry = daily.setdefault(str(row["day"]), {"date": str(row["day"]), **{level: 0 for level in LEVELS}})
        entry[row["assurance_level"]] = row["n"]
    return {
        "levels": levels,
        "by_kind": [{"kind": r["kind"], "verified": r["verified"], "failed": r["failed"]} for r in kind_rows],
        "daily": list(daily.values()),
        "open_reviews": open_reviews,
        "open_anomalies": open_anomalies,
    }


def _owned_session(conn, faculty: UUID, session_id: UUID) -> dict:
    session = _session_by_id(conn, session_id)
    if str(session["created_by_faculty_id"]) != str(faculty):
        raise ApiError("FACULTY_NOT_AUTHORIZED", "Faculty cannot review this session.", 403)
    return session


@router.get("/api/v1/faculty/attendance-sessions/{session_id}/review")
def review_list(session_id: UUID, faculty: UUID = Depends(faculty_id)) -> list[dict]:
    with connect() as conn:
        _owned_session(conn, faculty, session_id)
        rows = conn.execute(
            """
            SELECT ar.student_id, r.roll_number_snapshot AS roll_number, r.student_name_snapshot AS name,
                   ar.assurance_level, ar.review_state
            FROM attendance_records ar
            JOIN attendance_session_roster r
              ON r.attendance_session_id = ar.attendance_session_id AND r.student_id = ar.student_id
            WHERE ar.attendance_session_id = %s
              AND (ar.needs_review OR ar.review_state IN ('PENDING', 'CONFIRMED', 'REJECTED'))
            ORDER BY r.roll_number_snapshot
            """,
            [session_id],
        ).fetchall()
        out = []
        for row in rows:
            assessment = assess(conn, session_id, row["student_id"])
            out.append({
                "student_id": row["student_id"],
                "roll_number": row["roll_number"],
                "name": row["name"],
                "assurance_level": row["assurance_level"],
                "score": assessment["score"],
                "reasons": assessment["reasons"],
                "review_state": row["review_state"] or "NONE",
            })
    return out


@router.post("/api/v1/faculty/attendance-sessions/{session_id}/review/{student_id}")
def review_decide(session_id: UUID, student_id: UUID, payload: ReviewDecisionIn,
                  faculty: UUID = Depends(faculty_id)) -> dict:
    note = payload.note.strip()
    if payload.decision == "REJECT" and not note:
        raise ApiError("REVIEW_NOTE_REQUIRED", "Add a short note explaining why the attendance is rejected.", 422)
    with connect() as conn:
        with conn.transaction():
            session = _owned_session(conn, faculty, session_id)
            if session["state"] not in ("ACTIVE", "SYNCING"):
                raise ApiError("SESSION_RECONCILED", "This attendance session can no longer be amended.", 409)
            record = conn.execute(
                """
                SELECT id FROM attendance_records
                WHERE attendance_session_id = %s AND student_id = %s AND assurance_level IS NOT NULL
                FOR UPDATE
                """,
                [session_id, student_id],
            ).fetchone()
            if record is None:
                raise ApiError("REVIEW_RECORD_NOT_FOUND", "This student has no assessed attendance to review.", 404)
            if payload.decision == "CONFIRM":
                state = "CONFIRMED"
                conn.execute(
                    """
                    UPDATE attendance_records
                    SET review_state = 'CONFIRMED', needs_review = false, reviewed_by = %s,
                        reviewed_at = now(), review_note = %s, updated_at = now()
                    WHERE id = %s
                    """,
                    [faculty, note or None, record["id"]],
                )
            else:
                # Same mechanism the roster uses for an absent student: status ABSENT with no method.
                # The record is kept (never deleted) so the decision and the evidence stay auditable.
                state = "REJECTED"
                conn.execute(
                    """
                    UPDATE attendance_records
                    SET status = 'ABSENT', method = NULL, review_state = 'REJECTED', needs_review = false,
                        reviewed_by = %s, reviewed_at = now(), review_note = %s, updated_at = now()
                    WHERE id = %s
                    """,
                    [faculty, note, record["id"]],
                )
            _audit(conn, f"ATTENDANCE_REVIEW_{state}", "faculty", faculty, "attendance_record", record["id"],
                   {"session_id": str(session_id), "student_id": str(student_id), "decision": payload.decision,
                    "note": note})
            row = conn.execute(
                "SELECT status::text AS status, review_state, reviewed_at FROM attendance_records WHERE id = %s",
                [record["id"]],
            ).fetchone()
    return {"student_id": student_id, "session_id": session_id, "attendance_status": row["status"],
            "review_state": row["review_state"], "reviewed_at": row["reviewed_at"]}


# ---------------------------------------------------------------------------------------------------------------------
# Section: anomaly agent. Append anomaly, spot-check routes below this line.
# ---------------------------------------------------------------------------------------------------------------------

from typing import Any  # noqa: E402

from . import anomaly_service as _anomaly  # noqa: E402
from .auth_deps import student_id as _student_dep  # noqa: E402


class AnomalyResolveIn(BaseModel):
    note: str = Field(min_length=1, max_length=500)


class SpotCheckIn(BaseModel):
    percent: int = Field(ge=1, le=30)


@router.get("/api/v1/admin/assurance/anomalies")
def anomaly_list(request: Request, state: Literal["open", "resolved"] = "open") -> list[dict]:
    ict_admin(request)
    with connect() as conn:
        return _anomaly.list_anomalies(conn, state)


@router.post("/api/v1/admin/assurance/anomalies/{anomaly_id}/resolve")
def anomaly_resolve(anomaly_id: UUID, payload: AnomalyResolveIn, request: Request) -> dict:
    admin_id, _profile = ict_admin(request)
    with connect() as conn:
        result = _anomaly.resolve_anomaly(conn, anomaly_id, admin_id, payload.note.strip())
        conn.execute(
            "INSERT INTO audit_logs (event_type, entity_type, entity_id, actor_type, actor_id, metadata) "
            "VALUES ('ANOMALY_RESOLVED', 'anomaly', %s, 'faculty', %s, '{}'::jsonb)",
            [anomaly_id, admin_id],
        )
    return result


@router.post("/api/v1/faculty/attendance-sessions/{session_id}/spot-check")
def spot_check_create(session_id: UUID, payload: SpotCheckIn, faculty: UUID = Depends(faculty_id)) -> dict:
    with connect() as conn:
        return _anomaly.create_spot_check(conn, faculty, session_id, payload.percent)


@router.get("/api/v1/web/spot-checks/pending")
def spot_check_pending(student: UUID = Depends(_student_dep)) -> list[dict]:
    with connect() as conn:
        return _anomaly.pending_spot_checks(conn, student)


@router.post("/api/v1/web/spot-checks/{spot_check_id}/respond")
def spot_check_respond(spot_check_id: UUID, body: dict[str, Any], student: UUID = Depends(_student_dep)) -> dict:
    with connect() as conn:
        return _anomaly.respond_to_spot_check(conn, student, spot_check_id, body)
