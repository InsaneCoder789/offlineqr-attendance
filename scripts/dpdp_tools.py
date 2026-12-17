#!/usr/bin/env python3
"""Data protection operations for the attendance database (India's DPDP Act 2023).

    python scripts/dpdp_tools.py export --roll 24155001 > student.json     # right of access
    python scripts/dpdp_tools.py erase  --roll 24155001                    # dry run: shows what would change
    python scripts/dpdp_tools.py erase  --roll 24155001 --apply            # right of erasure (anonymise)
    python scripts/dpdp_tools.py retention                                 # dry run of the retention sweep
    python scripts/dpdp_tools.py retention --apply

Erasure anonymises rather than deletes the student row. Attendance counts must stay intact for the
institution's academic record, so the person is detached from the record: name, e-mail and roll
number are replaced, credentials and device details are removed, and the action is written to the
audit log. Retention removes short-lived technical data that no longer serves its purpose.

Reads DATABASE_URL. Run with a database role that can write; take a backup first (docs/RUNBOOKS.md).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import date, datetime
from uuid import UUID

import psycopg
from psycopg.rows import dict_row


def jsonable(value):
    if isinstance(value, (datetime, date, UUID)):
        return str(value)
    raise TypeError(type(value))


def find_student(conn: psycopg.Connection, roll: str) -> dict:
    row = conn.execute("SELECT * FROM students WHERE roll_number = %s", [roll]).fetchone()
    if row is None:
        raise SystemExit(f"No student with roll number {roll}")
    return row


def export(conn: psycopg.Connection, roll: str) -> dict:
    student = find_student(conn, roll)
    sid = student["id"]
    q = lambda sql: [dict(r) for r in conn.execute(sql, [sid]).fetchall()]  # noqa: E731
    return {
        "exported_at": datetime.now().astimezone().isoformat(),
        "profile": dict(student),
        "enrollments": q("SELECT e.*, c.code AS course_code, c.name AS course_name FROM enrollments e "
                         "JOIN course_offerings co ON co.id = e.course_offering_id JOIN courses c ON c.id = co.course_id "
                         "WHERE e.student_id = %s"),
        "attendance_records": q("SELECT r.attendance_session_id, r.status, r.method, r.recorded_at FROM attendance_records r "
                                "WHERE r.student_id = %s ORDER BY r.recorded_at"),
        "devices": q("SELECT id, platform, display_label, manufacturer, device_model, os_version, status, registered_at, "
                     "revoked_at, last_seen_at, key_fingerprint FROM device_registrations WHERE student_id = %s"),
        "faculty_attestations": q("SELECT * FROM faculty_attestations WHERE student_id = %s"),
        "audit_events": [dict(r) for r in conn.execute(
            "SELECT occurred_at, event_type, entity_type, metadata FROM audit_logs "
            "WHERE entity_id = %s OR actor_id = %s ORDER BY occurred_at", [sid, sid]).fetchall()],
    }


ERASE_STEPS = [
    ("student credentials", "DELETE FROM student_credentials WHERE student_id = %(sid)s"),
    ("sign-in identities", "DELETE FROM auth_identities WHERE student_id = %(sid)s"),
    ("device activation tokens", "DELETE FROM device_activation_tokens WHERE student_id = %(sid)s"),
    ("device challenges", "DELETE FROM device_challenges WHERE student_id = %(sid)s"),
    ("sync cursors", "DELETE FROM sync_cursors WHERE student_id = %(sid)s"),
    ("passkeys", "DELETE FROM webauthn_credentials WHERE student_id = %(sid)s"),
    ("wi-fi association records", "DELETE FROM wifi_associations WHERE student_id = %(sid)s"),
    ("device details", "UPDATE device_registrations SET status = 'REVOKED', revoked_at = COALESCE(revoked_at, now()), "
                       "display_label = NULL, manufacturer = NULL, device_model = NULL, os_version = NULL, "
                       "app_instance_metadata = '{}'::jsonb, risk_flags = '[]'::jsonb WHERE student_id = %(sid)s"),
    ("roster snapshots", "UPDATE attendance_session_roster SET roll_number_snapshot = %(roll)s, student_name_snapshot = 'Erased student' "
                         "WHERE student_id = %(sid)s"),
    ("attendance summary", "UPDATE student_attendance_summary SET roll_number = %(roll)s WHERE student_id = %(sid)s"),
    ("audit log details", "UPDATE audit_logs SET metadata = '{}'::jsonb WHERE entity_id = %(sid)s AND event_type NOT IN ('DATA_ERASED')"),
    ("student profile", "UPDATE students SET display_name = 'Erased student', institutional_email = %(email)s, "
                        "roll_number = %(roll)s, active = false, updated_at = now() WHERE id = %(sid)s"),
]


def erase(conn: psycopg.Connection, roll: str, apply: bool) -> None:
    student = find_student(conn, roll)
    sid = student["id"]
    token = str(sid).split("-")[0]
    params = {"sid": sid, "roll": f"ERASED-{token}", "email": f"erased-{token}@invalid.example"}
    if student["display_name"] == "Erased student":
        raise SystemExit("This student record is already erased.")
    with conn.transaction():
        for label, sql in ERASE_STEPS:
            count = conn.execute(sql, params).rowcount
            print(f"{'changed' if apply else 'would change'} {count:>5}  {label}")
        conn.execute(
            "INSERT INTO audit_logs (actor_type, event_type, entity_type, entity_id, correlation_id, metadata) "
            "VALUES ('SYSTEM', 'DATA_ERASED', 'student', %s, %s, %s)",
            [sid, f"dpdp-erase-{token}", json.dumps({"basis": "data principal request", "pseudonym": params["roll"]})],
        )
        if not apply:
            raise psycopg.Rollback()
    if not apply:
        print("Dry run: nothing was written. Re-run with --apply.")
        return
    print(f"Erased. The record now reads {params['roll']}; attendance counts are unchanged.")


RETENTION_RULES = [
    ("used or expired device challenges (30 days)",
     "DELETE FROM device_challenges WHERE COALESCE(used_at, expires_at) < now() - interval '30 days'"),
    ("used or expired activation tokens (30 days)",
     "DELETE FROM device_activation_tokens WHERE COALESCE(consumed_at, expires_at) < now() - interval '30 days'"),
    ("old sync cursors (30 days)", "DELETE FROM sync_cursors WHERE created_at < now() - interval '30 days'"),
    ("presence challenges of finished sessions (90 days)",
     "DELETE FROM presence_challenges WHERE expires_at < now() - interval '90 days'"),
    ("device details of revoked phones (365 days)",
     "UPDATE device_registrations SET manufacturer = NULL, device_model = NULL, os_version = NULL, display_label = NULL, "
     "app_instance_metadata = '{}'::jsonb WHERE status = 'REVOKED' AND revoked_at < now() - interval '365 days' "
     "AND (manufacturer IS NOT NULL OR device_model IS NOT NULL OR os_version IS NOT NULL OR display_label IS NOT NULL)"),
    ("wifi association records (30 days)", "DELETE FROM wifi_associations WHERE last_seen_at < now() - interval '30 days'"),
    ("audit log entries (730 days)", "DELETE FROM audit_logs WHERE occurred_at < now() - interval '730 days'"),
]


def retention(conn: psycopg.Connection, apply: bool) -> None:
    with conn.transaction():
        for label, sql in RETENTION_RULES:
            count = conn.execute(sql).rowcount
            print(f"{'removed' if apply else 'would remove'} {count:>7}  {label}")
        if not apply:
            raise psycopg.Rollback()
    if not apply:
        print("Dry run: nothing was written. Re-run with --apply.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("export", "erase"):
        item = sub.add_parser(name)
        item.add_argument("--roll", required=True)
        if name == "erase":
            item.add_argument("--apply", action="store_true")
    ret = sub.add_parser("retention")
    ret.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is required.", file=sys.stderr)
        return 2
    with psycopg.connect(url, row_factory=dict_row) as conn:
        if args.command == "export":
            print(json.dumps(export(conn, args.roll), indent=2, default=jsonable))
        elif args.command == "erase":
            erase(conn, args.roll, args.apply)
        else:
            retention(conn, args.apply)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
