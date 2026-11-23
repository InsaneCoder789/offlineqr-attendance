"""Read-only ICT admin overview: system health, student directory and faculty directory."""
from __future__ import annotations

import logging
import os
import socket
import threading
from datetime import UTC, datetime, time, timedelta
from time import perf_counter
from typing import Any

from .config import get_settings
from .db import connect
from .errors import ApiError
from .ttl_cache import cached
from .institution_clock import institution_local_to_utc, institution_today
from .security import recent_server_errors

logger = logging.getLogger("offlineqr_attendance.admin_overview")

STARTED_AT = datetime.now(UTC)
_FINALIZED_STATES = "('SYNCING', 'RECONCILED')"
_DEVICE_STATUSES = {"ACTIVE", "PENDING", "REVOKED", "NONE"}
_SORTS = {
    "roll": "s.roll_number ASC",
    "name": "lower(s.display_name) ASC, s.roll_number ASC",
    "attendance": "attendance_percentage ASC NULLS LAST, s.roll_number ASC",
}


# --- system -----------------------------------------------------------------


def admin_system_overview(app_version: str) -> dict[str, Any]:
    now = datetime.now(UTC)
    return {
        "generated_at": now,
        "app": _app_info(app_version, now),
        "database": _database_info(),
        "redis": _redis_info(),
        "counts": _counts(),
        "recent_errors": _safe(recent_server_errors, []),
    }


def _safe(fn, default):
    try:
        return fn()
    except Exception as exc:  # every probe is defensive by contract
        logger.warning("admin_overview_probe_failed", exc_info=exc)
        return default


def _app_info(version: str, now: datetime) -> dict[str, Any]:
    workers_env = os.environ.get("WEB_CONCURRENCY") or os.environ.get("UVICORN_WORKERS")
    try:
        workers = int(workers_env) if workers_env else None
    except ValueError:
        workers = None
    return {
        "version": version,
        "environment": get_settings().app_env,
        "started_at": STARTED_AT,
        "uptime_seconds": round((now - STARTED_AT).total_seconds(), 1),
        "hostname": _safe(socket.gethostname, "unknown"),
        "pid": os.getpid(),
        "workers": workers,
    }


def _pool_info() -> dict[str, Any] | None:
    from . import db

    if get_settings().db_pool_max <= 0:
        return None
    pool = db._pool
    if pool is None:
        return {"enabled": True, "size": None, "available": None}
    stats = pool.get_stats()
    return {"enabled": True, "size": stats.get("pool_size"), "available": stats.get("pool_available")}


def _database_info() -> dict[str, Any]:
    result: dict[str, Any] = {
        "ok": False,
        "latency_ms": None,
        "server_version": None,
        "size_bytes": None,
        "connections_active": None,
        "connections_max": None,
        "pool": _safe(_pool_info, None),
    }
    try:
        with connect() as conn:
            started = perf_counter()
            conn.execute("SELECT 1").fetchone()
            result["latency_ms"] = round((perf_counter() - started) * 1000, 2)
            result["ok"] = True
            row = conn.execute(
                """
                SELECT current_setting('server_version') AS server_version,
                       pg_database_size(current_database())::bigint AS size_bytes,
                       (SELECT COUNT(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS connections_active,
                       current_setting('max_connections')::int AS connections_max
                """
            ).fetchone()
            result.update(dict(row))
    except Exception as exc:
        logger.warning("admin_overview_database_probe_failed", exc_info=exc)
    return result


def _redis_probe_client():
    from . import redis_service

    return redis_service._client()


def _redis_info() -> dict[str, Any] | None:
    settings = get_settings()
    result: dict[str, Any] = {
        "ok": False,
        "required": settings.redis_required,
        "latency_ms": None,
        "used_memory_bytes": None,
        "connected_clients": None,
        "version": None,
    }
    try:
        client = _redis_probe_client()
        started = perf_counter()
        client.ping()
        result["latency_ms"] = round((perf_counter() - started) * 1000, 2)
        result["ok"] = True
        info = client.info()
        result["used_memory_bytes"] = _int_or_none(info.get("used_memory"))
        result["connected_clients"] = _int_or_none(info.get("connected_clients"))
        version = info.get("redis_version")
        result["version"] = str(version) if version is not None else None
    except Exception as exc:
        logger.warning("admin_overview_redis_probe_failed", exc_info=exc)
    return result


def _int_or_none(value: Any) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _today_window() -> tuple[datetime, datetime]:
    today = institution_today()
    start = institution_local_to_utc(today, time(0, 0))
    end = institution_local_to_utc(today + timedelta(days=1), time(0, 0))
    return start, end


_COUNT_KEYS = (
    "students", "faculty", "admins", "courses", "sections", "course_offerings", "active_sessions",
    "sessions_today", "proofs_today", "records_today", "pending_replacements", "active_devices",
    "pending_devices", "revoked_devices",
)


def _counts() -> dict[str, Any]:
    return cached("admin_counts", 10.0, _counts_uncached)


def _counts_uncached() -> dict[str, Any]:
    try:
        start, end = _today_window()
        with connect() as conn:
            row = conn.execute(
                """
                SELECT
                  (SELECT COUNT(*)::int FROM students WHERE active) AS students,
                  (SELECT COUNT(*)::int FROM faculty WHERE active) AS faculty,
                  (SELECT COUNT(*)::int FROM faculty WHERE active AND access_role = 'ICT_ADMIN') AS admins,
                  (SELECT COUNT(*)::int FROM courses WHERE active) AS courses,
                  (SELECT COUNT(*)::int FROM sections WHERE active) AS sections,
                  (SELECT COUNT(*)::int FROM course_offerings WHERE active) AS course_offerings,
                  (SELECT COUNT(*)::int FROM attendance_sessions WHERE state = 'ACTIVE') AS active_sessions,
                  (SELECT COUNT(*)::int FROM attendance_sessions WHERE scheduled_start >= %(start)s AND scheduled_start < %(end)s) AS sessions_today,
                  (SELECT COUNT(*)::int FROM attendance_proofs WHERE created_at >= %(start)s AND created_at < %(end)s) AS proofs_today,
                  (SELECT COUNT(*)::int FROM attendance_records WHERE recorded_at >= %(start)s AND recorded_at < %(end)s) AS records_today,
                  (SELECT COUNT(*)::int FROM device_replacement_requests WHERE status IN ('PENDING', 'APPROVED')) AS pending_replacements,
                  (SELECT COUNT(*)::int FROM device_registrations WHERE status = 'ACTIVE') AS active_devices,
                  (SELECT COUNT(*)::int FROM device_registrations WHERE status = 'PENDING') AS pending_devices,
                  (SELECT COUNT(*)::int FROM device_registrations WHERE status = 'REVOKED') AS revoked_devices
                """,
                {"start": start, "end": end},
            ).fetchone()
            return dict(row)
    except Exception as exc:
        logger.warning("admin_overview_counts_failed", exc_info=exc)
        return {key: None for key in _COUNT_KEYS}


# --- students ---------------------------------------------------------------

def _student_select(scoped: bool) -> str:
    """Student rows with attendance, enrolment and device details.

    scoped=True expects the caller to have defined a CTE named `page` (student ids) and computes the aggregates for
    those students only; scoped=False aggregates every student (needed only to sort by attendance).
    """
    sa = "AND ar.student_id IN (SELECT id FROM page)" if scoped else ""
    se = "AND e.student_id IN (SELECT id FROM page)" if scoped else ""
    sd = "WHERE d.student_id IN (SELECT id FROM page)" if scoped else ""
    sb = "WHERE s.id IN (SELECT id FROM page)" if scoped else ""
    return f"""
stats AS (
    SELECT ar.student_id,
           COUNT(*) FILTER (WHERE ar.status = 'PRESENT') AS present,
           COUNT(*) FILTER (WHERE ar.status = 'ABSENT') AS absent
    FROM attendance_records ar
    JOIN attendance_sessions sess ON sess.id = ar.attendance_session_id
    WHERE sess.state IN {_FINALIZED_STATES} {sa}
    GROUP BY ar.student_id
),
enrolled AS (
    SELECT e.student_id, COUNT(*)::int AS enrolled_courses,
           array_agg(DISTINCT sec.code) AS section_codes,
           (array_agg(sec.code ORDER BY e.created_at, e.id))[1] AS section_code
    FROM enrollments e
    JOIN course_offerings co ON co.id = e.course_offering_id
    JOIN sections sec ON sec.id = co.section_id
    WHERE e.active = true {se}
    GROUP BY e.student_id
),
device AS (
    SELECT DISTINCT ON (d.student_id)
           d.student_id, d.id, d.status::text AS status, d.platform, d.display_label,
           d.key_fingerprint, d.registered_at, d.last_seen_at
    FROM device_registrations d
    {sd}
    ORDER BY d.student_id,
             CASE d.status WHEN 'ACTIVE' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END,
             d.created_at DESC
),
base AS (
    SELECT s.id, s.roll_number, s.display_name, s.institutional_email,
           en.section_code, COALESCE(en.section_codes, ARRAY[]::text[]) AS section_codes,
           COALESCE(en.enrolled_courses, 0) AS enrolled_courses,
           CASE WHEN COALESCE(st.present, 0) + COALESCE(st.absent, 0) = 0 THEN NULL
                ELSE round(100.0 * st.present / (st.present + st.absent), 1)::float END AS attendance_percentage,
           dv.id AS device_id, dv.status AS device_status, dv.platform AS device_platform,
           dv.display_label AS device_display_label, dv.key_fingerprint AS device_key_fingerprint,
           dv.registered_at AS device_registered_at, dv.last_seen_at AS device_last_seen_at,
           NULLIF(GREATEST(COALESCE(cred.last_login_at, '-infinity'), COALESCE(dv.last_seen_at, '-infinity')), '-infinity') AS last_seen_at,
           COALESCE(cred.must_change_password, false) AS must_change_password,
           CASE WHEN cred.locked_until > now() THEN cred.locked_until END AS locked_until
    FROM students s
    LEFT JOIN enrolled en ON en.student_id = s.id
    LEFT JOIN stats st ON st.student_id = s.id
    LEFT JOIN device dv ON dv.student_id = s.id
    LEFT JOIN student_credentials cred ON cred.student_id = s.id
    {sb}
)
"""


_SUMMARY_TTL_SECONDS = 120.0
_summary_refreshing = threading.Lock()


def _refresh_attendance_summary() -> None:
    try:
        with connect() as conn:
            if not conn.execute("SELECT pg_try_advisory_xact_lock(7301)").fetchone()["pg_try_advisory_xact_lock"]:
                return
            conn.execute(
                f"""
                INSERT INTO student_attendance_summary (student_id, roll_number, present, absent, percentage)
                SELECT st.student_id, s.roll_number, st.present, st.absent, round(100.0 * st.present / (st.present + st.absent), 1)
                FROM (SELECT ar.student_id,
                             COUNT(*) FILTER (WHERE ar.status = 'PRESENT') AS present,
                             COUNT(*) FILTER (WHERE ar.status = 'ABSENT') AS absent
                      FROM attendance_records ar JOIN attendance_sessions sess ON sess.id = ar.attendance_session_id
                      WHERE sess.state IN {_FINALIZED_STATES} GROUP BY ar.student_id) st
                JOIN students s ON s.id = st.student_id
                WHERE st.present + st.absent > 0
                ON CONFLICT (student_id) DO UPDATE
                SET roll_number = EXCLUDED.roll_number, present = EXCLUDED.present, absent = EXCLUDED.absent, percentage = EXCLUDED.percentage
                """)  # upsert, not TRUNCATE: readers keep using the previous summary while it rebuilds
            conn.execute(
                "INSERT INTO student_attendance_summary_meta (id, refreshed_at, row_count) "
                "VALUES (1, now(), (SELECT count(*) FROM student_attendance_summary)) "
                "ON CONFLICT (id) DO UPDATE SET refreshed_at = EXCLUDED.refreshed_at, row_count = EXCLUDED.row_count")
    finally:
        _summary_refreshing.release()


def _summary_state(conn) -> tuple[bool, int]:
    """(ever refreshed, rows). A stale summary is served immediately while a background thread rebuilds it."""
    row = conn.execute(
        "SELECT refreshed_at IS NOT NULL AS ever, row_count, COALESCE(EXTRACT(EPOCH FROM now() - refreshed_at), 1e9) AS age FROM student_attendance_summary_meta WHERE id = 1").fetchone()
    if row is None:  # meta row missing (fresh or truncated database): same as never refreshed
        row = {"ever": False, "row_count": 0, "age": 1e9}
    stale = row["age"] > _SUMMARY_TTL_SECONDS
    if stale and _summary_refreshing.acquire(blocking=False):
        if not row["ever"]:
            _refresh_attendance_summary()  # first use: wait for it once
            row = conn.execute("SELECT row_count FROM student_attendance_summary_meta WHERE id = 1").fetchone()
            return True, (row["row_count"] if row else 0)
        threading.Thread(target=_refresh_attendance_summary, daemon=True).start()
    return bool(row["ever"]), row["row_count"]


_TOTAL_CACHE: dict[tuple, tuple[float, int]] = {}
_TOTAL_TTL_SECONDS = 30.0


def _candidate_filter(query: str, section_code: str, status: str) -> str:
    """WHERE clause over `students s` that picks candidate students without aggregating anything."""
    parts = ["TRUE"]
    if query:
        parts.append("(s.roll_number ILIKE %(pattern)s OR s.display_name ILIKE %(pattern)s OR s.institutional_email ILIKE %(pattern)s)")
    if section_code:
        parts.append(
            """EXISTS (SELECT 1 FROM enrollments e JOIN course_offerings co ON co.id = e.course_offering_id
                        JOIN sections sec ON sec.id = co.section_id
                        WHERE e.student_id = s.id AND e.active = true AND upper(sec.code) = upper(%(section)s))""")
    if status == "NONE":
        parts.append("NOT EXISTS (SELECT 1 FROM device_registrations d WHERE d.student_id = s.id)")
    elif status:
        # A student's device is the best one: ACTIVE, else PENDING, else anything else.
        higher = {"ACTIVE": [], "PENDING": ["ACTIVE"], "REVOKED": ["ACTIVE", "PENDING"]}[status]
        own = "EXISTS (SELECT 1 FROM device_registrations d WHERE d.student_id = s.id AND d.status::text = %(status)s)"
        parts.append(own + "".join(
            f" AND NOT EXISTS (SELECT 1 FROM device_registrations d WHERE d.student_id = s.id AND d.status::text = '{h}')" for h in higher))
    return " AND ".join(parts)


def _filtered_total(conn, key: tuple, where: str, params: dict[str, Any]) -> int:
    """Counting millions of students on every page turn is wasted work: totals are cached briefly per filter."""
    now = perf_counter()
    hit = _TOTAL_CACHE.get(key)
    if hit and now - hit[0] < _TOTAL_TTL_SECONDS:
        return hit[1]
    if key == ("", "", "ACTIVE"):  # unique active device per student: an index-only count
        total = conn.execute("SELECT COUNT(*)::int AS total FROM device_registrations WHERE status = 'ACTIVE'").fetchone()["total"]
    elif key == ("", "", ""):
        total = conn.execute("SELECT COUNT(*)::int AS total FROM students").fetchone()["total"]
    else:
        total = conn.execute(f"SELECT COUNT(*)::int AS total FROM students s WHERE {where}", params).fetchone()["total"]
    if len(_TOTAL_CACHE) > 256:
        _TOTAL_CACHE.clear()
    _TOTAL_CACHE[key] = (now, total)
    return total


def admin_students(
    *, q: str | None, section: str | None, device_status: str | None, sort: str | None, limit: int, offset: int
) -> dict[str, Any]:
    query = (q or "").strip()
    section_code = (section or "").strip()
    status = (device_status or "").strip().upper()
    if status and status not in _DEVICE_STATUSES:
        raise ApiError("INVALID_DEVICE_STATUS", "Use ACTIVE, PENDING, REVOKED, or NONE.", 400)
    sort_key = (sort or "roll").strip().lower()
    if sort_key not in _SORTS:
        raise ApiError("INVALID_SORT", "Use roll, name, or attendance.", 400)
    bounded_limit = max(1, min(int(limit), 200))
    bounded_offset = max(0, int(offset))
    params = {"pattern": f"%{query}%", "section": section_code, "status": status, "limit": bounded_limit, "offset": bounded_offset}
    where = _candidate_filter(query, section_code, status)
    for unused in [k for k in ("pattern", "section", "status") if f"%({k})s" not in where]:
        params.pop(unused)
    with connect() as conn:
        if sort_key == "attendance":
            _ever, _rows = _summary_state(conn)
            ranked = [r["student_id"] for r in conn.execute(
                f"SELECT sm.student_id FROM student_attendance_summary sm JOIN students s ON s.id = sm.student_id WHERE {where} "
                "ORDER BY sm.percentage ASC, sm.roll_number ASC LIMIT %(limit)s OFFSET %(offset)s", params).fetchall()]
            if len(ranked) < bounded_limit:
                ranked_total = conn.execute(
                    f"SELECT COUNT(*)::int AS n FROM student_attendance_summary sm JOIN students s ON s.id = sm.student_id WHERE {where}", params).fetchone()["n"]
                rest = conn.execute(
                    f"SELECT s.id FROM students s WHERE {where} AND NOT EXISTS (SELECT 1 FROM student_attendance_summary sm WHERE sm.student_id = s.id) "
                    "ORDER BY s.roll_number ASC LIMIT %(rest_limit)s OFFSET %(rest_offset)s",
                    {**params, "rest_limit": bounded_limit - len(ranked), "rest_offset": max(0, bounded_offset - ranked_total)}).fetchall()
                ranked += [r["id"] for r in rest]
            by_id = {r["id"]: r for r in conn.execute(
                "WITH page AS (SELECT unnest(%(ids)s::uuid[]) AS id), " + _student_select(True).strip() + " SELECT s.* FROM base s", {"ids": ranked}).fetchall()}
            rows = [by_id[i] for i in ranked if i in by_id]
        else:
            order = "s.roll_number ASC" if sort_key == "roll" else "lower(s.display_name) ASC, s.roll_number ASC"
            rows = conn.execute(
                f"WITH page AS (SELECT s.id FROM students s WHERE {where} ORDER BY {order} LIMIT %(limit)s OFFSET %(offset)s), "
                + _student_select(True).strip()
                + f" SELECT s.* FROM base s ORDER BY {_SORTS[sort_key]}", params).fetchall()
        total = _filtered_total(conn, (query, section_code, status), where, params)
    return {"total": total, "items": [_student_summary(row) for row in rows]}


def _student_summary(row: dict[str, Any]) -> dict[str, Any]:
    device = None
    if row["device_id"] is not None:
        device = {
            "id": row["device_id"],
            "status": row["device_status"],
            "platform": row["device_platform"],
            "display_label": row["device_display_label"],
            "key_fingerprint": row["device_key_fingerprint"],
            "registered_at": row["device_registered_at"],
            "last_verified_at": row["device_last_seen_at"],
        }
    return {
        "id": row["id"],
        "roll_number": row["roll_number"],
        "display_name": row["display_name"],
        "institutional_email": row["institutional_email"],
        "section_code": row["section_code"],
        "enrolled_courses": row["enrolled_courses"],
        "attendance_percentage": row["attendance_percentage"],
        "device": device,
        "last_seen_at": row["last_seen_at"],
        "must_change_password": row["must_change_password"],
        "locked_until": row["locked_until"],
    }


def admin_student_detail(roll_number: str) -> dict[str, Any]:
    with connect() as conn:
        row = conn.execute(
            "WITH page AS (SELECT s.id FROM students s WHERE s.roll_number = %(roll)s "
            "UNION ALL SELECT s.id FROM students s WHERE upper(s.roll_number) = upper(%(roll)s) AND NOT EXISTS (SELECT 1 FROM students x WHERE x.roll_number = %(roll)s) LIMIT 1), "
            + _student_select(True).strip() + " SELECT s.* FROM base s",
            {"roll": roll_number.strip()},
        ).fetchone()
        if row is None:
            raise ApiError("STUDENT_NOT_FOUND", "Student was not found.", 404)
        student_id = row["id"]
        enrollments = conn.execute(
            f"""
            SELECT c.code AS course_code, c.name AS course_name, sec.code AS section_code,
                   COUNT(ar.id) FILTER (WHERE ar.status = 'PRESENT')::int AS present,
                   COUNT(ar.id) FILTER (WHERE ar.status = 'ABSENT')::int AS absent
            FROM enrollments e
            JOIN course_offerings co ON co.id = e.course_offering_id
            JOIN courses c ON c.id = co.course_id
            JOIN sections sec ON sec.id = co.section_id
            LEFT JOIN attendance_sessions sess
              ON sess.course_offering_id = co.id AND sess.state IN {_FINALIZED_STATES}
            LEFT JOIN attendance_records ar
              ON ar.attendance_session_id = sess.id AND ar.student_id = e.student_id
            WHERE e.student_id = %s AND e.active = true
            GROUP BY c.code, c.name, sec.code, e.created_at
            ORDER BY e.created_at, c.code
            """,
            [student_id],
        ).fetchall()
        history = conn.execute(
            """
            SELECT occurred_at AS at, event_type AS event, actor_type AS actor, metadata AS detail
            FROM audit_logs
            WHERE (entity_type = 'device_registration' AND entity_id IN (
                     SELECT id FROM device_registrations WHERE student_id = %s))
               OR (entity_type = 'device_replacement_request' AND entity_id IN (
                     SELECT id FROM device_replacement_requests WHERE student_id = %s))
            ORDER BY occurred_at DESC
            LIMIT 100
            """,
            [student_id, student_id],
        ).fetchall()
        recent = conn.execute(
            """
            SELECT ar.attendance_session_id AS session_id, c.code AS course_code, sess.scheduled_start,
                   ar.status::text AS status, ar.method::text AS method
            FROM attendance_records ar
            JOIN attendance_sessions sess ON sess.id = ar.attendance_session_id
            JOIN course_offerings co ON co.id = sess.course_offering_id
            JOIN courses c ON c.id = co.course_id
            WHERE ar.student_id = %s
            ORDER BY sess.scheduled_start DESC, ar.recorded_at DESC
            LIMIT 20
            """,
            [student_id],
        ).fetchall()
    result = _student_summary(row)
    result["enrollments"] = [
        {
            **dict(item),
            "percentage": (
                round(100.0 * item["present"] / (item["present"] + item["absent"]), 1)
                if item["present"] + item["absent"] else None
            ),
        }
        for item in enrollments
    ]
    result["device_history"] = [{**dict(item), "detail": item["detail"] or {}} for item in history]
    result["recent_attendance"] = [dict(item) for item in recent]
    return result


# --- faculty ----------------------------------------------------------------


def admin_faculty(q: str | None = None, limit: int = 100, offset: int = 0) -> list[dict[str, Any]]:
    """One page of the faculty directory (accounts, courses, live sessions). Search matches name, email or employee code."""
    query = (q or "").strip()
    bounded_limit = max(1, min(int(limit), 500))
    bounded_offset = max(0, int(offset))
    return cached(f"admin_faculty:{query}:{bounded_limit}:{bounded_offset}", 10.0, lambda: _admin_faculty_uncached(query, bounded_limit, bounded_offset))


def _admin_faculty_uncached(query: str, limit: int, offset: int) -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            """
            WITH page AS (
                SELECT f.id FROM faculty f
                WHERE f.active = true
                  AND (%(q)s = '' OR f.display_name ILIKE %(pattern)s OR f.institutional_email ILIKE %(pattern)s OR f.employee_code ILIKE %(pattern)s)
                ORDER BY f.employee_code NULLS LAST, f.display_name
                LIMIT %(limit)s OFFSET %(offset)s
            )
            SELECT f.id, f.employee_code, f.display_name, f.institutional_email, f.access_role,
                   (SELECT COUNT(DISTINCT fa.course_offering_id)::int FROM faculty_assignments fa
                     WHERE fa.faculty_id = f.id AND fa.active = true) AS courses,
                   (SELECT COUNT(*)::int FROM attendance_sessions s
                     WHERE s.created_by_faculty_id = f.id AND s.state = 'ACTIVE') AS active_sessions,
                   cred.last_login_at,
                   CASE WHEN cred.locked_until > now() THEN cred.locked_until END AS locked_until
            FROM page JOIN faculty f ON f.id = page.id
            LEFT JOIN faculty_credentials cred ON cred.faculty_id = f.id
            ORDER BY f.employee_code NULLS LAST, f.display_name
            """,
            {"q": query, "pattern": f"%{query}%", "limit": limit, "offset": offset},
        ).fetchall()
        return [dict(row) for row in rows]
