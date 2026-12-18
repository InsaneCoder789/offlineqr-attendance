"""Anomaly detectors and mid-class spot checks for web presence assurance.

Everything here exists to help a human reviewer. A detector never rejects a scan: it writes an
anomaly row for the review queue and a small, capped negative ANOMALY evidence row so the
student's assurance score reflects the suspicion. False positives are expected (friends do sit
together, campus Wi-Fi does share addresses), so penalties are modest and per-student capped.

Layout
- Pure detectors take plain data (lists of Scan and Observation) and return Finding objects.
  They are deterministic and have no database access, so they are easy to test.
- Loaders read the data from the database.
- persist() writes findings (dedupe by key, per-student penalty cap) and records evidence.
- run_scan() ties it together for the command line runner and for scheduled jobs.
- The spot check functions at the bottom serve the routes in assurance_routes.py.

Detector parameters live in ScanParams. Defaults are documented next to each detector.
"""
from __future__ import annotations

import logging
import math
import secrets
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from .errors import ApiError

log = logging.getLogger("offlineqr.anomaly")

# Score impact. Severity 1, 2, 3 cost this many points. The sum of open penalties for one
# student never exceeds MAX_STUDENT_PENALTY, whatever the number of findings.
PENALTY_BY_SEVERITY = {1: 5, 2: 15, 3: 25}
MAX_STUDENT_PENALTY = 40
SPOT_CHECK_NO_RESPONSE_PENALTY = 10
SPOT_CHECK_PASS_POINTS = 15
SPOT_CHECK_WINDOW_SECONDS = 300
SPOT_CHECK_CLOCK_SKEW_SECONDS = 30
KINDS = (
    "CO_SCAN",
    "SHARED_EGRESS_SPLIT",
    "IMPOSSIBLE_ROOM_CHANGE",
    "CREDENTIAL_CHURN",
    "LATE_BURST",
)


@dataclass(frozen=True)
class ScanParams:
    # CO_SCAN
    co_window_s: float = 3.0          # two scans this close count as a co-scan
    co_min_sessions: int = 4          # co-scans in at least this many shared sessions
    co_min_rate: float = 0.5          # and in at least this share of the sessions both attended
    co_alpha: float = 1e-3            # and a chance probability below this
    co_crowd_limit: int = 6           # ignore moments with more scans than this inside one window (rush at the door)
    # SHARED_EGRESS_SPLIT
    egress_window_s: float = 120.0
    egress_min_per_room: int = 2
    egress_ignore_labels: frozenset = frozenset({"", "unknown", "campus", "campus-wide", "campus-nat"})
    # IMPOSSIBLE_ROOM_CHANGE
    room_change_max_gap_s: float = 90.0
    # CREDENTIAL_CHURN
    churn_window_days: int = 120      # roughly one term
    churn_min_changes: int = 4        # device or passkey registrations in the window
    # LATE_BURST
    burst_gap_s: float = 300.0        # quiet period before the burst
    burst_window_s: float = 1.0
    burst_min_scans: int = 8
    burst_min_share: float = 0.25     # of all scans in the session


@dataclass(frozen=True)
class Scan:
    session_id: UUID
    student_id: UUID
    at: datetime


@dataclass(frozen=True)
class Observation:
    """A place the student was seen: a Wi-Fi association, a scan, or a network egress."""
    session_id: UUID
    student_id: UUID
    at: datetime
    room: str | None
    label: str | None = None
    source: str = "WIFI_ASSOCIATION"


@dataclass(frozen=True)
class SessionInfo:
    id: UUID
    started_at: datetime | None
    closed_at: datetime | None
    room: str | None = None


@dataclass
class Finding:
    kind: str
    severity: int
    dedupe_key: str
    student_ids: list[UUID]
    summary: str
    data: dict = field(default_factory=dict)
    session_id: UUID | None = None
    evidence_sessions: dict = field(default_factory=dict)  # student -> session that carries the penalty
    base_penalty: int | None = None

    def penalty(self) -> int:
        return self.base_penalty if self.base_penalty is not None else PENALTY_BY_SEVERITY[self.severity]


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _sid(value) -> str:
    return str(value)


# ---------------------------------------------------------------- detectors

def poisson_tail(k: int, lam: float) -> float:
    """P(X >= k) for X ~ Poisson(lam)."""
    if k <= 0:
        return 1.0
    if lam <= 0:
        return 0.0
    term = math.exp(-lam)
    below = 0.0
    for i in range(k):
        below += term
        term *= lam / (i + 1)
    return max(0.0, 1.0 - below)


def detect_co_scan(scans: list[Scan], sessions: dict, params: ScanParams, labels: dict) -> list[Finding]:
    """Pairs of students who keep scanning within a few seconds of each other.

    Sitting together produces some co-scans, so the count alone proves nothing. For each pair we
    compare the co-scans against what chance would produce:

    - shared = sessions in which both students scanned (their overall scan history, intersected).
    - In one session whose scans spread over D seconds, a given pair lands within w seconds of
      each other with probability about 2w/D (uniform arrival). Summed over the shared sessions
      this is the expected number of chance co-scans, lambda.
    - A pair is reported when co-scans >= co_min_sessions, co-scans / shared >= co_min_rate and the
      Poisson tail P(X >= observed | lambda) <= co_alpha.

    Moments with more than co_crowd_limit scans inside one window (a rush at the door) are
    ignored because they say nothing about a particular pair.
    """
    by_session: dict = defaultdict(list)
    attended: dict = defaultdict(set)
    for scan in scans:
        by_session[scan.session_id].append(scan)
        attended[scan.student_id].add(scan.session_id)

    window = timedelta(seconds=params.co_window_s)
    spread: dict = {}
    co_sessions: dict = defaultdict(dict)  # (a, b) -> {session: latest co-scan time}
    for session_id, items in by_session.items():
        items.sort(key=lambda s: (_aware(s.at), str(s.student_id)))
        first, last = _aware(items[0].at), _aware(items[-1].at)
        spread[session_id] = max((last - first).total_seconds(), 60.0)
        for i, anchor in enumerate(items):
            t0 = _aware(anchor.at)
            j = i + 1
            group = [anchor]
            while j < len(items) and _aware(items[j].at) - t0 <= window:
                group.append(items[j])
                j += 1
            if len(group) < 2 or len(group) > params.co_crowd_limit:
                continue
            for other in group[1:]:
                if other.student_id == anchor.student_id:
                    continue
                pair = tuple(sorted((anchor.student_id, other.student_id), key=str))
                co_sessions[pair][session_id] = max(_aware(other.at), co_sessions[pair].get(session_id, _aware(other.at)))

    findings = []
    for pair, hits in sorted(co_sessions.items(), key=lambda kv: (str(kv[0][0]), str(kv[0][1]))):
        a, b = pair
        shared = attended[a] & attended[b]
        co = len(hits)
        if co < params.co_min_sessions or not shared:
            continue
        rate = co / len(shared)
        lam = sum(min(1.0, 2 * params.co_window_s / spread[s]) for s in shared)
        p_value = poisson_tail(co, lam)
        if rate < params.co_min_rate or p_value > params.co_alpha:
            continue
        severity = 3 if co >= 2 * params.co_min_sessions else 2
        latest = max(hits, key=lambda s: hits[s])
        name_a, name_b = labels.get(a, str(a)), labels.get(b, str(b))
        summary = (
            f"{name_a} and {name_b} scanned within {params.co_window_s:g} seconds of each other in {co} of the "
            f"{len(shared)} classes they both attended. By chance we would expect about {lam:.1f}. "
            "This can happen when friends sit together, so please check before acting."
        )
        findings.append(Finding(
            kind="CO_SCAN", severity=severity, dedupe_key=f"CO_SCAN:{a}:{b}",
            student_ids=[a, b], summary=summary,
            data={"co_scan_sessions": sorted(_sid(s) for s in hits), "shared_sessions": len(shared),
                  "expected_by_chance": round(lam, 3), "p_value": p_value, "window_seconds": params.co_window_s},
            evidence_sessions={a: latest, b: latest},
        ))
    return findings


def detect_shared_egress_split(observations: list[Observation], params: ScanParams, labels: dict) -> list[Finding]:
    """One network label serving scans that belong to two different rooms at the same time.

    A label that maps to a single room (a room access point or a room-level gateway) should not
    carry scans for another room within the same couple of minutes: it suggests one person is
    relaying for people elsewhere. Campus-wide labels are listed in egress_ignore_labels because
    every room legitimately shares them. Each room needs egress_min_per_room scans so a single
    stray phone does not trigger it. Students in the smaller room are reported.
    """
    by_label: dict = defaultdict(list)
    for obs in observations:
        label = (obs.label or "").strip().lower()
        if label in params.egress_ignore_labels or not obs.room:
            continue
        by_label[label].append(obs)

    window = timedelta(seconds=params.egress_window_s)
    findings = []
    for label in sorted(by_label):
        items = sorted(by_label[label], key=lambda o: (_aware(o.at), str(o.student_id)))
        skip_until = None
        for i, anchor in enumerate(items):
            t0 = _aware(anchor.at)
            if skip_until is not None and t0 <= skip_until:
                continue
            group = [o for o in items[i:] if _aware(o.at) - t0 <= window]
            rooms: dict = defaultdict(list)
            for o in group:
                rooms[o.room].append(o)
            solid = {room: obs for room, obs in rooms.items() if len({o.student_id for o in obs}) >= params.egress_min_per_room}
            if len(solid) < 2:
                continue
            skip_until = t0 + window
            biggest = max(len(v) for v in solid.values())
            minority = [room for room, v in solid.items() if len(v) < biggest] or sorted(solid)
            students = sorted({o.student_id for room in minority for o in solid[room]}, key=str)
            room_names = sorted(solid)
            summary = (
                f"Scans from the network labelled {label} were attributed to {len(solid)} different rooms "
                f"({', '.join(room_names)}) within {params.egress_window_s:g} seconds. A shared network can cause "
                "this, but it can also mean someone is relaying scans from another room."
            )
            findings.append(Finding(
                kind="SHARED_EGRESS_SPLIT", severity=1,
                dedupe_key=f"SHARED_EGRESS_SPLIT:{label}:{'|'.join(room_names)}:{t0.strftime('%Y%m%dT%H%M%S')}",
                student_ids=students, summary=summary,
                data={"label": label, "rooms": room_names, "window_start": t0.isoformat()},
                evidence_sessions={o.student_id: o.session_id for room in minority for o in solid[room]},
            ))
    return findings


def detect_impossible_room_change(observations: list[Observation], sessions: dict, params: ScanParams,
                                  labels: dict) -> list[Finding]:
    """The same student seen in two different rooms within a few seconds.

    Observations are Wi-Fi associations (when present) and the scan itself, which counts as being
    in the session's room. Both observations must fall inside the running window of their own
    session, which keeps ordinary walking between back to back classes out of the results. The
    default gap is 90 seconds, shorter than any realistic change of building.
    """
    by_student: dict = defaultdict(list)
    for obs in observations:
        if obs.room:
            by_student[obs.student_id].append(obs)

    def in_session(obs: Observation) -> bool:
        info = sessions.get(obs.session_id)
        if info is None or info.started_at is None:
            return False
        at = _aware(obs.at)
        if at < _aware(info.started_at) - timedelta(seconds=1):
            return False
        return info.closed_at is None or at <= _aware(info.closed_at) + timedelta(seconds=1)

    findings = []
    for student in sorted(by_student, key=str):
        items = sorted(by_student[student], key=lambda o: (_aware(o.at), o.room))
        for first, second in zip(items, items[1:]):
            gap = (_aware(second.at) - _aware(first.at)).total_seconds()
            if first.room == second.room or gap > params.room_change_max_gap_s:
                continue
            if not (in_session(first) and in_session(second)):
                continue
            name = labels.get(student, str(student))
            summary = (
                f"{name} was seen in room {first.room} and then in room {second.room} only {gap:.0f} seconds later. "
                "That is too quick to walk, so one of the two signals may belong to another person or phone."
            )
            findings.append(Finding(
                kind="IMPOSSIBLE_ROOM_CHANGE", severity=3 if gap < 30 else 2,
                dedupe_key=f"IMPOSSIBLE_ROOM_CHANGE:{student}:{first.room}>{second.room}:{_aware(first.at).strftime('%Y%m%dT%H%M')}",
                student_ids=[student], summary=summary,
                data={"from_room": first.room, "to_room": second.room, "gap_seconds": round(gap, 1),
                      "first_at": _aware(first.at).isoformat(), "second_at": _aware(second.at).isoformat()},
                session_id=None, evidence_sessions={student: second.session_id},
            ))
    return findings


def detect_credential_churn(changes: dict, params: ScanParams, period: str, labels: dict) -> list[Finding]:
    """Many device or passkey registrations for one student inside one term.

    changes maps student id to the number of registrations in the window. Replacing a lost phone
    once or twice is normal; passing a credential around is not. One finding per student per
    period, where period names the term (or year) so a rerun does not duplicate it.
    """
    findings = []
    for student in sorted(changes, key=str):
        count = changes[student]
        if count < params.churn_min_changes:
            continue
        name = labels.get(student, str(student))
        summary = (
            f"{name} registered {count} devices or passkeys in the last {params.churn_window_days} days. "
            "Most students register one or two. The account may be shared or the phone changed hands."
        )
        findings.append(Finding(
            kind="CREDENTIAL_CHURN", severity=2 if count >= params.churn_min_changes + 2 else 1,
            dedupe_key=f"CREDENTIAL_CHURN:{student}:{period}",
            student_ids=[student], summary=summary,
            data={"registrations": count, "window_days": params.churn_window_days, "period": period},
        ))
    return findings


def detect_late_burst(scans: list[Scan], params: ScanParams) -> list[Finding]:
    """A big share of a session's scans landing inside one second after a long quiet gap.

    People scan a few at a time. A pile of scans in one second after minutes of silence looks like
    a relay or a script replaying captured proofs. Severity never exceeds 2 because an offline
    phone batch or a classroom stand-up can look similar.
    """
    by_session: dict = defaultdict(list)
    for scan in scans:
        by_session[scan.session_id].append(scan)

    findings = []
    for session_id in sorted(by_session, key=str):
        items = sorted(by_session[session_id], key=lambda s: (_aware(s.at), str(s.student_id)))
        total = len(items)
        window = timedelta(seconds=params.burst_window_s)
        skip_until = None
        for i, anchor in enumerate(items):
            t0 = _aware(anchor.at)
            if skip_until is not None and t0 <= skip_until:
                continue
            quiet = i == 0 or (t0 - _aware(items[i - 1].at)).total_seconds() >= params.burst_gap_s
            if i == 0 or not quiet:
                continue  # the first scans of a class are never a burst "after a gap"
            group = [s for s in items[i:] if _aware(s.at) - t0 <= window]
            share = len(group) / total
            if len(group) < params.burst_min_scans or share < params.burst_min_share:
                continue
            skip_until = t0 + window
            gap = (t0 - _aware(items[i - 1].at)).total_seconds()
            summary = (
                f"{len(group)} of the {total} scans in this class ({share:.0%}) arrived within "
                f"{params.burst_window_s:g} second after {gap / 60:.0f} quiet minutes. This can mean a relay or a "
                "script, or a group scanning together after a break."
            )
            students = sorted({s.student_id for s in group}, key=str)
            findings.append(Finding(
                kind="LATE_BURST", severity=2 if share >= 0.5 else 1,
                dedupe_key=f"LATE_BURST:{session_id}:{t0.strftime('%Y%m%dT%H%M%S.%f')}",
                student_ids=students, summary=summary, session_id=session_id,
                data={"burst_scans": len(group), "session_scans": total, "share": round(share, 3),
                      "gap_seconds": round(gap, 1), "burst_at": t0.isoformat()},
                evidence_sessions={s: session_id for s in students},
            ))
    return findings


# ---------------------------------------------------------------- loaders

def _load_sessions(conn, since: datetime, session_ids: list[UUID] | None) -> dict:
    from .config import get_settings
    tz = get_settings().institution_timezone
    query = """
        SELECT s.id, s.started_at, s.closed_at,
               (SELECT te.room FROM timetable_entries te
                 WHERE te.course_offering_id = s.course_offering_id AND te.active
                   AND te.day_of_week = EXTRACT(isodow FROM s.started_at AT TIME ZONE %s)::int
                 ORDER BY te.start_time LIMIT 1) AS room
        FROM attendance_sessions s
        WHERE s.state IN ('ACTIVE', 'CLOSED', 'SYNCING', 'RECONCILED') AND s.started_at IS NOT NULL
    """
    if session_ids:
        rows = conn.execute(query + " AND s.id = ANY(%s)", [tz, session_ids]).fetchall()
    else:
        rows = conn.execute(query + " AND s.started_at >= %s", [tz, since]).fetchall()
    return {r["id"]: SessionInfo(r["id"], r["started_at"], r["closed_at"], r["room"]) for r in rows}


def _load_scans(conn, session_ids: list[UUID]) -> list[Scan]:
    if not session_ids:
        return []
    rows = conn.execute(
        """
        SELECT r.attendance_session_id AS session_id, r.student_id,
               COALESCE(c.qr_captured_at, r.recorded_at) AS at
        FROM attendance_records r
        LEFT JOIN attendance_claims c
               ON c.attendance_session_id = r.attendance_session_id AND c.student_id = r.student_id
        WHERE r.status = 'PRESENT' AND r.method IS DISTINCT FROM 'FACULTY_ATTESTATION'
          AND r.attendance_session_id = ANY(%s)
        """,
        [session_ids],
    ).fetchall()
    return [Scan(r["session_id"], r["student_id"], r["at"]) for r in rows]


def _load_evidence(conn, session_ids: list[UUID], kinds: list[str]) -> list[dict]:
    """Evidence rows written by the assurance engine. Returns [] when the table is not there yet."""
    if not session_ids:
        return []
    try:
        with conn.transaction():
            rows = conn.execute(
                """
                SELECT session_id, student_id, kind, verified, signal, observed_at
                FROM presence_evidence
                WHERE session_id = ANY(%s) AND kind = ANY(%s)
                """,
                [session_ids, kinds],
            ).fetchall()
    except (psycopg.errors.UndefinedTable, psycopg.errors.UndefinedColumn):
        log.warning("presence_evidence is not available; evidence based detectors are skipped")
        return []
    return list(rows)


def _evidence_time(row: dict) -> datetime | None:
    signal = row.get("signal") or {}
    value = row.get("observed_at") or signal.get("at")
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    return value


def _load_credential_changes(conn, since: datetime, student_ids: list[UUID] | None) -> dict:
    """Registrations per student since `since`: devices plus passkeys. student_ids=None means everyone."""
    counts: dict = defaultdict(int)
    everyone = student_ids is None
    scope = student_ids or []
    for r in conn.execute(
        "SELECT student_id, count(*) AS n FROM device_registrations "
        "WHERE created_at >= %s AND (%s OR student_id = ANY(%s)) GROUP BY student_id",
        [since, everyone, scope],
    ).fetchall():
        counts[r["student_id"]] += r["n"]
    try:
        with conn.transaction():
            for r in conn.execute(
                "SELECT student_id, count(*) AS n FROM webauthn_credentials "
                "WHERE created_at >= %s AND (%s OR student_id = ANY(%s)) GROUP BY student_id",
                [since, everyone, scope],
            ).fetchall():
                counts[r["student_id"]] += r["n"]
    except (psycopg.errors.UndefinedTable, psycopg.errors.UndefinedColumn):
        pass
    return dict(counts)


def _term_label(conn, now: datetime) -> str:
    row = conn.execute(
        "SELECT academic_year, term_number FROM academic_terms WHERE starts_on <= %s AND ends_on >= %s ORDER BY starts_on DESC LIMIT 1",
        [now.date(), now.date()],
    ).fetchone()
    return f"{row['academic_year']}-t{row['term_number']}" if row else f"y{now.year}"


def _student_labels(conn, student_ids: set) -> dict:
    if not student_ids:
        return {}
    rows = conn.execute("SELECT id, roll_number FROM students WHERE id = ANY(%s)", [list(student_ids)]).fetchall()
    return {r["id"]: r["roll_number"] for r in rows}


# ---------------------------------------------------------------- persistence

def _open_penalty(conn, student_id: UUID) -> int:
    row = conn.execute(
        """
        SELECT COALESCE(SUM(s.penalty), 0) AS total
        FROM anomaly_students s JOIN anomalies a ON a.id = s.anomaly_id
        WHERE s.student_id = %s AND a.state = 'open'
        """,
        [student_id],
    ).fetchone()
    return int(row["total"])


def _assurance():
    """The assurance engine, or None when it is not installed yet. Tests replace this."""
    try:
        from . import assurance_service
    except ImportError:
        return None
    return assurance_service


def _latest_session_for(conn, student_id: UUID) -> UUID | None:
    row = conn.execute(
        "SELECT attendance_session_id FROM attendance_records WHERE student_id = %s AND status = 'PRESENT' "
        "ORDER BY recorded_at DESC LIMIT 1",
        [student_id],
    ).fetchone()
    return row["attendance_session_id"] if row else None


def persist(conn, findings: list[Finding], *, apply: bool) -> list[dict]:
    """Write findings. With apply=False nothing is written and the result shows what would happen.

    Each result: {dedupe_key, kind, severity, summary, new, students: {id: penalty}, errors}.
    """
    if apply:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext('offlineqr_anomaly_persist'))")
    assurance = _assurance()
    pending: dict = defaultdict(int)  # penalties allocated earlier in this run; only needed for dry runs, since apply writes them
    results = []
    for finding in findings:
        known = conn.execute("SELECT id FROM anomalies WHERE dedupe_key = %s", [finding.dedupe_key]).fetchone()
        result = {"dedupe_key": finding.dedupe_key, "kind": finding.kind, "severity": finding.severity,
                  "summary": finding.summary, "new": known is None, "students": {}, "evidence_recorded": 0}
        results.append(result)
        if known is not None:
            continue
        penalties: dict = {}
        for student in finding.student_ids:
            remaining = MAX_STUDENT_PENALTY - _open_penalty(conn, student) - (0 if apply else pending[student])
            penalties[student] = max(0, min(finding.penalty(), remaining))
            pending[student] += penalties[student]
        result["students"] = {str(s): p for s, p in penalties.items()}
        if not apply:
            continue
        try:
            with conn.transaction():
                row = conn.execute(
                    """
                    INSERT INTO anomalies (kind, severity, session_id, detail, dedupe_key)
                    VALUES (%s, %s, %s, %s, %s)
                    ON CONFLICT (dedupe_key) DO NOTHING RETURNING id
                    """,
                    [finding.kind, finding.severity, finding.session_id,
                     Jsonb({"summary": finding.summary, **finding.data}), finding.dedupe_key],
                ).fetchone()
                if row is None:
                    result["new"] = False
                    continue
                for student in finding.student_ids:
                    session_id = finding.evidence_sessions.get(student) or finding.session_id or _latest_session_for(conn, student)
                    # Without a session to attach it to, or without the assurance engine, nothing is
                    # applied to the score, so no penalty is recorded either.
                    penalty = penalties[student] if (session_id is not None and assurance is not None) else 0
                    conn.execute(
                        "INSERT INTO anomaly_students (anomaly_id, student_id, penalty) VALUES (%s, %s, %s)",
                        [row["id"], student, penalty],
                    )
                    if penalty > 0 and session_id is not None and assurance is not None:
                        assurance.record_evidence(
                            conn, session_id=session_id, student_id=student, kind="ANOMALY", verified=True,
                            points=-penalty,
                            signal={"anomaly_kind": finding.kind, "anomaly_id": str(row["id"]), "detail": finding.summary},
                        )
                        assurance.apply_assessment(conn, session_id, student)
                        result["evidence_recorded"] += 1
        except Exception:  # noqa: BLE001 - one bad finding must not stop the scan
            log.exception("could not store anomaly %s", finding.dedupe_key)
            result["errors"] = "Could not store this finding."
    return results


# ---------------------------------------------------------------- scan runner

def run_scan(conn, *, since_days: int = 14, session_ids: list[UUID] | None = None, apply: bool = False,
             now: datetime | None = None, params: ScanParams | None = None) -> dict:
    params = params or ScanParams()
    now = _aware(now or datetime.now(UTC))
    sessions = _load_sessions(conn, now - timedelta(days=since_days), session_ids)
    ids = sorted(sessions, key=str)
    scans = _load_scans(conn, ids)

    wifi = _load_evidence(conn, ids, ["WIFI_ASSOCIATION"])
    egress = _load_evidence(conn, ids, ["NETWORK_EGRESS"])

    def room_of(row: dict) -> str | None:
        info = sessions.get(row["session_id"])
        info_room = info.room if info else None
        return (row.get("signal") or {}).get("room") or info_room

    scan_obs = [Observation(s.session_id, s.student_id, s.at, sessions[s.session_id].room, source="SCAN") for s in scans]
    wifi_obs = [Observation(r["session_id"], r["student_id"], t, room_of(r))
                for r in wifi if r.get("verified", True) and (t := _evidence_time(r)) is not None]
    egress_obs = []
    for r in egress:
        t = _evidence_time(r)
        signal = r.get("signal") or {}
        label = signal.get("label") or signal.get("network_label") or signal.get("prefix")  # prefix: coarse label from presence_network
        if t is not None and label:
            egress_obs.append(Observation(r["session_id"], r["student_id"], t, room_of(r), label=label, source="NETWORK_EGRESS"))

    churn_students = None
    if session_ids:
        churn_students = sorted({s.student_id for s in scans}, key=str)
    churn = _load_credential_changes(conn, now - timedelta(days=params.churn_window_days), churn_students)

    involved = {s.student_id for s in scans} | set(churn)
    labels = _student_labels(conn, involved)

    findings: list[Finding] = []
    findings += detect_co_scan(scans, sessions, params, labels)
    findings += detect_shared_egress_split(egress_obs, params, labels)
    findings += detect_impossible_room_change(scan_obs + wifi_obs, sessions, params, labels)
    findings += detect_credential_churn(churn, params, _term_label(conn, now), labels)
    findings += detect_late_burst(scans, params)

    results = persist(conn, findings, apply=apply)
    expired = expire_spot_checks(conn, now=now, apply=apply)
    return {
        "applied": apply, "sessions_scanned": len(sessions), "scans_examined": len(scans),
        "evidence_rows": len(wifi) + len(egress), "findings": results,
        "new": sum(1 for r in results if r["new"]), "already_known": sum(1 for r in results if not r["new"]),
        "spot_check_no_response": expired,
    }


# ---------------------------------------------------------------- review queue

def list_anomalies(conn, state: str = "open", limit: int = 200) -> list[dict]:
    rows = conn.execute(
        """
        SELECT a.id, a.kind, a.severity, a.session_id, a.detail, a.state, a.created_at, a.resolved_at, a.resolution_note,
               COALESCE((SELECT jsonb_agg(jsonb_build_object('roll_number', st.roll_number, 'name', st.display_name)
                                          ORDER BY st.roll_number)
                         FROM anomaly_students x JOIN students st ON st.id = x.student_id
                         WHERE x.anomaly_id = a.id), '[]'::jsonb) AS students
        FROM anomalies a
        WHERE a.state = %s
        ORDER BY a.severity DESC, a.created_at DESC
        LIMIT %s
        """,
        [state, limit],
    ).fetchall()
    return [{**r, "id": str(r["id"]), "session_id": str(r["session_id"]) if r["session_id"] else None} for r in rows]


def resolve_anomaly(conn, anomaly_id: UUID, resolved_by: UUID, note: str) -> dict:
    row = conn.execute("SELECT state FROM anomalies WHERE id = %s FOR UPDATE", [anomaly_id]).fetchone()
    if row is None:
        raise ApiError("ANOMALY_NOT_FOUND", "That anomaly was not found.", 404)
    if row["state"] == "resolved":
        raise ApiError("ANOMALY_ALREADY_RESOLVED", "That anomaly is already resolved.", 409)
    conn.execute(
        "UPDATE anomalies SET state = 'resolved', resolved_by = %s, resolved_at = now(), resolution_note = %s WHERE id = %s",
        [resolved_by, note, anomaly_id],
    )
    # A resolved anomaly stops counting against the students it touched: refresh their stored levels.
    try:
        from . import assurance_service as assurance
        touched = conn.execute(
            "SELECT DISTINCT session_id, student_id FROM presence_evidence WHERE kind = 'ANOMALY' AND signal->>'anomaly_id' = %s",
            [str(anomaly_id)],
        ).fetchall()
        for item in touched:
            assurance.apply_assessment(conn, item["session_id"], item["student_id"])
    except ImportError:
        pass
    return {"id": str(anomaly_id), "state": "resolved"}


# ---------------------------------------------------------------- spot checks

def _owned_session(conn, faculty_id: UUID, session_id: UUID) -> dict:
    row = conn.execute(
        "SELECT id, state, created_by_faculty_id FROM attendance_sessions WHERE id = %s", [session_id]
    ).fetchone()
    if row is None:
        raise ApiError("SESSION_NOT_FOUND", "Attendance session was not found.", 404)
    if str(row["created_by_faculty_id"]) != str(faculty_id):
        raise ApiError("FACULTY_NOT_AUTHORIZED", "Faculty cannot run a spot check on this session.", 403)
    return row


def choose_targets(present: list, previous: set, count: int, rng) -> list:
    """Uniform random pick of count students, preferring those not picked before in this session."""
    fresh = [s for s in present if s not in previous]
    stale = [s for s in present if s in previous]
    chosen = rng.sample(fresh, min(count, len(fresh)))
    if len(chosen) < count:
        chosen += rng.sample(stale, count - len(chosen))
    return chosen


def create_spot_check(conn, faculty_id: UUID, session_id: UUID, percent: int, *, now: datetime | None = None,
                      window_seconds: int = SPOT_CHECK_WINDOW_SECONDS, rng=None) -> dict:
    """Pick percent of the students currently marked present, at random, and record who was chosen.

    Fairness: students already picked in an earlier spot check of the same session are only used
    once everyone else has been picked, so repeated checks spread the load. The picks come from
    the operating system random source (secrets.SystemRandom) and cannot be predicted.
    """
    if not 1 <= percent <= 30:
        raise ApiError("INVALID_PERCENT", "Choose a percentage from 1 to 30.", 422)
    now = _aware(now or datetime.now(UTC))
    session = _owned_session(conn, faculty_id, session_id)
    if session["state"] != "ACTIVE":
        raise ApiError("SESSION_NOT_ACTIVE", "Spot checks can only run while the class is active.", 409)
    expire_spot_checks(conn, now=now, apply=True)
    if conn.execute("SELECT 1 FROM spot_checks WHERE session_id = %s AND expires_at > %s", [session_id, now]).fetchone():
        raise ApiError("SPOT_CHECK_ACTIVE", "A spot check is already running for this class.", 409)
    present = [r["student_id"] for r in conn.execute(
        "SELECT student_id FROM attendance_records WHERE attendance_session_id = %s AND status = 'PRESENT' ORDER BY student_id",
        [session_id]).fetchall()]
    if not present:
        raise ApiError("NO_PRESENT_STUDENTS", "No students are marked present yet.", 409)
    count = min(len(present), max(1, round(len(present) * percent / 100)))
    previous = {r["student_id"] for r in conn.execute(
        "SELECT t.student_id FROM spot_check_targets t JOIN spot_checks sc ON sc.id = t.spot_check_id WHERE sc.session_id = %s",
        [session_id]).fetchall()}
    chosen = choose_targets(present, previous, count, rng or secrets.SystemRandom())
    expires_at = now + timedelta(seconds=window_seconds)
    check = conn.execute(
        "INSERT INTO spot_checks (session_id, created_by, percent, created_at, expires_at) VALUES (%s, %s, %s, %s, %s) RETURNING id",
        [session_id, faculty_id, percent, now, expires_at],
    ).fetchone()
    for student in chosen:
        conn.execute("INSERT INTO spot_check_targets (spot_check_id, student_id) VALUES (%s, %s)", [check["id"], student])
    conn.execute(
        "INSERT INTO audit_logs (event_type, entity_type, entity_id, actor_type, actor_id, metadata) "
        "VALUES ('SPOT_CHECK_CREATED', 'spot_check', %s, 'faculty', %s, %s)",
        [check["id"], faculty_id, Jsonb({"session_id": str(session_id), "percent": percent, "selected": len(chosen)})],
    )
    return {"spot_check_id": str(check["id"]), "selected": len(chosen), "expires_at": expires_at}


def pending_spot_checks(conn, student_id: UUID, *, now: datetime | None = None) -> list[dict]:
    """The student's own open spot checks. Marks them as notified the first time they are listed."""
    now = _aware(now or datetime.now(UTC))
    expire_spot_checks(conn, now=now, apply=True)
    rows = conn.execute(
        """
        SELECT sc.id AS spot_check_id, sc.session_id, sc.expires_at,
               COALESCE((SELECT r.course_name_snapshot FROM attendance_session_roster r
                          WHERE r.attendance_session_id = sc.session_id AND r.student_id = t.student_id), '') AS course_name
        FROM spot_check_targets t
        JOIN spot_checks sc ON sc.id = t.spot_check_id
        JOIN attendance_sessions s ON s.id = sc.session_id
        WHERE t.student_id = %s AND t.responded_at IS NULL AND sc.expires_at > %s AND s.state = 'ACTIVE'
        ORDER BY sc.expires_at
        """,
        [student_id, now],
    ).fetchall()
    ids = [r["spot_check_id"] for r in rows]
    if ids:
        conn.execute(
            "UPDATE spot_check_targets SET notified_at = COALESCE(notified_at, %s) WHERE student_id = %s AND spot_check_id = ANY(%s)",
            [now, student_id, ids],
        )
    return [{**r, "spot_check_id": str(r["spot_check_id"]), "session_id": str(r["session_id"])} for r in rows]


def _verify_fresh_proof(student_id: UUID, body: dict) -> tuple[bool, list[str]]:
    """The single place that checks a fresh web proof. Delegates to the WebAuthn agent's service."""
    try:
        from . import web_proof_service
    except ImportError as exc:
        raise ApiError("SPOT_CHECK_PROOF_UNAVAILABLE", "Proof checking is not available yet.", 503) from exc
    outcome = web_proof_service.submit_web_proof(student_id, body)
    ok = outcome.get("result") in {"ACCEPTED", "ALREADY_ACCEPTED"}
    return ok, list(outcome.get("reasons") or [])


def _parse_time(value) -> datetime:
    if isinstance(value, datetime):
        return _aware(value)
    try:
        return _aware(datetime.fromisoformat(str(value).replace("Z", "+00:00")))
    except ValueError as exc:
        raise ApiError("SPOT_CHECK_PROOF_STALE", "The proof time is not valid.", 400) from exc


def respond_to_spot_check(conn, student_id: UUID, spot_check_id: UUID, body: dict, *, now: datetime | None = None) -> dict:
    now = _aware(now or datetime.now(UTC))
    expire_spot_checks(conn, now=now, apply=True)
    row = conn.execute(
        """
        SELECT sc.session_id, sc.created_at, sc.expires_at, t.responded_at, t.result
        FROM spot_checks sc JOIN spot_check_targets t ON t.spot_check_id = sc.id
        WHERE sc.id = %s AND t.student_id = %s FOR UPDATE OF t
        """,
        [spot_check_id, student_id],
    ).fetchone()
    if row is None:
        raise ApiError("SPOT_CHECK_NOT_FOUND", "That spot check was not found.", 404)
    if row["responded_at"] is not None:
        raise ApiError("SPOT_CHECK_ALREADY_ANSWERED", "This spot check is already answered.", 409)
    if _aware(row["expires_at"]) <= now:
        raise ApiError("SPOT_CHECK_EXPIRED", "This spot check has expired.", 409)
    payload = body.get("qr_payload") or {}
    if str(payload.get("session_id")) != str(row["session_id"]):
        raise ApiError("SPOT_CHECK_WRONG_SESSION", "Scan the code shown in this class.", 400)
    captured = _parse_time(body.get("captured_at"))
    if captured < _aware(row["created_at"]) or captured > now + timedelta(seconds=SPOT_CHECK_CLOCK_SKEW_SECONDS):
        raise ApiError("SPOT_CHECK_PROOF_STALE", "Scan the code again. This scan is from before the spot check.", 400)

    accepted, reasons = _verify_fresh_proof(student_id, body)
    assurance = _assurance()
    session_id = row["session_id"]
    if not accepted:
        return {"result": "REJECTED", "assurance_level": _level(conn, assurance, session_id, student_id),
                "reasons": reasons or ["The proof could not be verified."]}
    conn.execute(
        "UPDATE spot_check_targets SET responded_at = %s, result = 'PASSED' WHERE spot_check_id = %s AND student_id = %s",
        [now, spot_check_id, student_id],
    )
    level = None
    if assurance is not None:
        assurance.record_evidence(
            conn, session_id=session_id, student_id=student_id, kind="SPOT_CHECK", verified=True,
            points=SPOT_CHECK_PASS_POINTS, signal={"spot_check_id": str(spot_check_id)},
        )
        level = assurance.apply_assessment(conn, session_id, student_id)["level"]
    return {"result": "ACCEPTED", "assurance_level": level}


def _level(conn, assurance, session_id, student_id) -> str | None:
    if assurance is None:
        return None
    return assurance.assess(conn, session_id, student_id)["level"]


def expire_spot_checks(conn, *, now: datetime | None = None, apply: bool = True) -> int:
    """Mark unanswered targets of expired spot checks as NO_RESPONSE.

    The consequence is a small ANOMALY penalty (through persist, so the per-student cap holds) which
    lands the student in review. Never a rejection: phones die and networks drop in class.
    Returns the number of targets that timed out.
    """
    now = _aware(now or datetime.now(UTC))
    rows = conn.execute(
        """
        SELECT t.spot_check_id, t.student_id, sc.session_id, st.roll_number
        FROM spot_check_targets t
        JOIN spot_checks sc ON sc.id = t.spot_check_id
        JOIN students st ON st.id = t.student_id
        WHERE t.responded_at IS NULL AND t.result IS NULL AND sc.expires_at <= %s
        ORDER BY t.spot_check_id, st.roll_number
        """,
        [now],
    ).fetchall()
    if not rows or not apply:
        return len(rows)
    findings = []
    for r in rows:
        findings.append(Finding(
            kind="SPOT_CHECK_NO_RESPONSE", severity=1, base_penalty=SPOT_CHECK_NO_RESPONSE_PENALTY,
            dedupe_key=f"SPOT_CHECK_NO_RESPONSE:{r['spot_check_id']}:{r['student_id']}",
            student_ids=[r["student_id"]], session_id=r["session_id"],
            summary=f"{r['roll_number']} did not respond to a mid-class spot check. A flat battery or a bad network is a common reason.",
            data={"spot_check_id": str(r["spot_check_id"])},
            evidence_sessions={r["student_id"]: r["session_id"]},
        ))
    persist(conn, findings, apply=True)
    for r in rows:
        conn.execute(
            "UPDATE spot_check_targets SET result = 'NO_RESPONSE' WHERE spot_check_id = %s AND student_id = %s AND result IS NULL",
            [r["spot_check_id"], r["student_id"]],
        )
    return len(rows)

