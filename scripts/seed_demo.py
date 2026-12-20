#!/usr/bin/env python3
"""Turn a freshly seeded database into a demo environment.

Run after `DB_NAME=<name> scripts/db_reset.sh`:

    DATABASE_URL=postgresql://localhost/<name> APP_ENV=development PYTHONPATH=. \
      .venv/bin/python scripts/seed_demo.py

It makes three accounts (student, faculty, ICT admin) with fresh random passwords, adds a class of
30 students, a Monday to Saturday timetable that runs through June 2027, and four weeks of past
attendance so the dashboards have something to show. The passwords are written to
docs/DEMO-CREDENTIALS.md, which Git ignores. Never run this against a real institution's database.
"""
from __future__ import annotations

import os
import secrets
import sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path

import psycopg

from backend.app.faculty_identity_service import hash_password

IST = ZoneInfo("Asia/Kolkata")
ROOT = Path(__file__).resolve().parent.parent
WORDS = ["maple", "river", "cedar", "amber", "lotus", "coral", "falcon", "harbor", "indigo", "meadow", "orchid", "quartz"]

STUDENT_ROLL = "24155001"
FACULTY_EMAIL = "ananya.sen@example.edu"
ICT_EMAIL = "ict.admin@example.edu"

EXTRA_STUDENTS = [
    "Anika Verma", "Rohit Banerjee", "Meghna Joshi", "Siddharth Rao", "Pooja Nair", "Kunal Shah", "Ayesha Khan",
    "Devansh Gupta", "Ritika Sinha", "Harsh Vardhan", "Lavanya Reddy", "Yash Agarwal", "Sneha Pattnaik",
    "Omkar Desai", "Tanvi Mishra", "Pranav Chatterjee", "Ira Malhotra", "Varun Saxena", "Zoya Ansari", "Aditya Dash",
]

# (weekday slots shared Monday to Saturday): offering suffix, start, end, room
SLOTS = [
    ("2", "09:00", "09:50", "C-304"), ("1", "10:00", "10:50", "C-304"), ("3", "11:00", "11:50", "C-305"),
    ("4", "12:00", "12:50", "C-402"), ("5", "10:00", "10:50", "C-212"), ("1", "14:00", "14:50", "C-304"),
    ("2", "15:00", "15:50", "C-304"), ("3", "16:00", "16:50", "C-305"), ("4", "17:00", "17:50", "C-402"),
]


def password() -> str:
    return f"{secrets.choice(WORDS)}-{secrets.choice(WORDS)}-{secrets.randbelow(9000) + 1000}-{secrets.choice('ABCDEFGHJKLMNPQRSTUVWXYZ')}"


def main() -> None:
    url = os.environ["DATABASE_URL"]
    if "demo" not in url.rsplit("/", 1)[-1]:
        sys.exit("Refusing to run: the database name must contain 'demo'.")
    student_pw, faculty_pw, ict_pw = password(), password(), password()
    with psycopg.connect(url) as conn:
        c = conn.cursor()
        # Numeric rolls, as the sign-in form expects.
        c.execute("UPDATE students SET roll_number = substr(roll_number, 4), institutional_email = lower(substr(roll_number, 4)) || '@example.edu' WHERE roll_number LIKE 'DEV%'")
        c.execute("UPDATE attendance_session_roster SET roll_number_snapshot = substr(roll_number_snapshot, 4) WHERE roll_number_snapshot LIKE 'DEV%'")
        c.execute("DELETE FROM student_credentials WHERE student_id = '50000000-0000-4000-8000-000000000866'")
        c.execute("DELETE FROM attendance_session_roster WHERE student_id = '50000000-0000-4000-8000-000000000866'")
        c.execute("DELETE FROM enrollments WHERE student_id = '50000000-0000-4000-8000-000000000866'")
        c.execute("DELETE FROM students WHERE id = '50000000-0000-4000-8000-000000000866'")
        for i, name in enumerate(EXTRA_STUDENTS):
            roll = str(24155011 + i)
            c.execute(
                "INSERT INTO students (roll_number, institutional_email, display_name) VALUES (%s, %s, %s)",
                [roll, f"{roll}@example.edu", name],
            )
        c.execute(
            """INSERT INTO enrollments (student_id, course_offering_id)
               SELECT s.id, co.id FROM students s
               JOIN course_offerings co ON co.section_id = '20000000-0000-4000-8000-000000000021'
               WHERE s.roll_number BETWEEN '24155011' AND '24155030'"""
        )
        # Accounts.
        c.execute("UPDATE faculty SET access_role = 'FACULTY' WHERE employee_code = 'DEVFAC001'")
        c.execute(
            """INSERT INTO faculty (employee_code, institutional_email, display_name, access_role)
               VALUES ('DEVICT001', %s, 'ICT Administrator', 'ICT_ADMIN')""",
            [ICT_EMAIL],
        )
        c.execute("INSERT INTO faculty_credentials (faculty_id, password_hash, must_change_password) SELECT id, %s, false FROM faculty WHERE institutional_email = %s", [hash_password(ict_pw), ICT_EMAIL])
        c.execute("UPDATE faculty_credentials SET password_hash = %s, must_change_password = false WHERE faculty_id = (SELECT id FROM faculty WHERE institutional_email = %s)", [hash_password(faculty_pw), FACULTY_EMAIL])
        # The other two teachers keep a password nobody knows.
        c.execute("UPDATE faculty_credentials SET password_hash = %s WHERE faculty_id IN (SELECT id FROM faculty WHERE institutional_email NOT IN (%s, %s))", [hash_password(password()), FACULTY_EMAIL, ICT_EMAIL])
        c.execute(
            """INSERT INTO student_credentials (student_id, password_hash, must_change_password)
               SELECT id, %s, false FROM students WHERE roll_number = %s""",
            [hash_password(student_pw), STUDENT_ROLL],
        )
        # Term and timetable through June 2027, Monday to Saturday.
        c.execute("UPDATE academic_terms SET ends_on = '2027-06-30'")
        c.execute("DELETE FROM timetable_entries")
        for dow in range(1, 7):
            for suffix, start, end, room in SLOTS:
                c.execute(
                    """INSERT INTO timetable_entries (course_offering_id, day_of_week, start_time, end_time, room, valid_from, valid_until)
                       VALUES (%s, %s, %s, %s, %s, '2026-08-01', '2027-06-30')""",
                    [f"60000000-0000-4000-8000-00000000000{suffix}", dow, start, end, room],
                )
        # Four weeks of closed classes with mostly present students.
        c.execute("SELECT id, course_offering_id FROM faculty_assignments")
        faculty_for = {}
        c.execute("SELECT course_offering_id, faculty_id FROM faculty_assignments")
        for offering, faculty in c.fetchall():
            faculty_for[offering] = faculty
        c.execute("SELECT id FROM course_offerings ORDER BY id")
        offerings = [r[0] for r in c.fetchall()]
        index = 0
        for offering in offerings:
            for week in range(4):
                for day, hour in ((1 + week * 7, 10), (3 + week * 7, 11)):
                    index += 1
                    when = datetime(2026, 11, 16, hour, 0, tzinfo=IST) + timedelta(days=day - 1)
                    c.execute(
                        """INSERT INTO attendance_sessions (course_offering_id, created_by_faculty_id, scheduled_start, scheduled_end, started_at, closed_at, state)
                           VALUES (%s, %s, %s, %s, %s, %s, 'RECONCILED') RETURNING id""",
                        [offering, faculty_for[offering], when, when + timedelta(minutes=50), when, when + timedelta(minutes=55)],
                    )
                    session_id = c.fetchone()[0]
                    c.execute(
                        """INSERT INTO attendance_session_roster (attendance_session_id, enrollment_id, student_id, course_offering_id,
                               roll_number_snapshot, student_name_snapshot, section_code_snapshot, course_code_snapshot, course_name_snapshot)
                           SELECT %s, e.id, s.id, co.id, s.roll_number, s.display_name, sec.code, cr.code, cr.name
                           FROM enrollments e JOIN students s ON s.id = e.student_id
                           JOIN course_offerings co ON co.id = e.course_offering_id
                           JOIN courses cr ON cr.id = co.course_id JOIN sections sec ON sec.id = co.section_id
                           WHERE e.course_offering_id = %s AND e.active = true""",
                        [session_id, offering],
                    )
                    c.execute("SELECT student_id, row_number() OVER (ORDER BY roll_number_snapshot) FROM attendance_session_roster WHERE attendance_session_id = %s", [session_id])
                    for student_id, position in c.fetchall():
                        absent = (position + index) % 7 == 0
                        c.execute(
                            """INSERT INTO attendance_records (attendance_session_id, student_id, status, method, recorded_at)
                               SELECT %s, %s, %s, %s, started_at + interval '4 minutes' FROM attendance_sessions WHERE id = %s""",
                            [session_id, student_id, "ABSENT" if absent else "PRESENT", None if absent else "DYNAMIC_QR", session_id],
                        )
        conn.commit()
    out = ROOT / "docs" / "DEMO-CREDENTIALS.md"
    out.write_text(
        "# Demo credentials\n\nGenerated by scripts/seed_demo.py. Git ignores this file. Demo data only.\n\n"
        f"| Site | Sign in with | Password |\n| --- | --- | --- |\n"
        f"| Student web app (/student) | roll number {STUDENT_ROLL} | {student_pw} |\n"
        f"| Faculty portal (/) | {FACULTY_EMAIL} | {faculty_pw} |\n"
        f"| ICT admin portal (/admin) | {ICT_EMAIL} | {ict_pw} |\n"
    )
    out.chmod(0o600)
    print("Demo ready. Credentials written to", out)


if __name__ == "__main__":
    main()
