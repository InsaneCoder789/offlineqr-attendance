-- ICT student directory at institution scale (millions of students): paged lookups must not scan every student.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_students_name_trgm ON students USING gin (display_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_students_roll_trgm ON students USING gin (roll_number gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_students_email_trgm ON students USING gin (institutional_email gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_students_name_order ON students (lower(display_name), roll_number);

-- "Lowest attendance first" must not aggregate every attendance record per request: a small summary table is refreshed
-- in the background (at most every couple of minutes) and the directory sorts from its index.
CREATE TABLE IF NOT EXISTS student_attendance_summary (
    student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
    roll_number text NOT NULL,
    present integer NOT NULL,
    absent integer NOT NULL,
    percentage double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attendance_summary_rank ON student_attendance_summary (percentage, roll_number);
CREATE TABLE IF NOT EXISTS student_attendance_summary_meta (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    refreshed_at timestamptz,
    row_count integer NOT NULL DEFAULT 0
);
INSERT INTO student_attendance_summary_meta (id) VALUES (1) ON CONFLICT DO NOTHING;

-- Device list order (pending first, then recently seen) served from an index.
CREATE INDEX IF NOT EXISTS idx_devices_admin_order ON device_registrations (
    (CASE status WHEN 'PENDING' THEN 0 WHEN 'ACTIVE' THEN 1 ELSE 2 END), last_seen_at DESC NULLS LAST, created_at DESC);

-- Faculty directory: live-session count per faculty member.
CREATE INDEX IF NOT EXISTS idx_sessions_creator_state ON attendance_sessions (created_by_faculty_id, state);
