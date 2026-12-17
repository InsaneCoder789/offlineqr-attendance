-- Web presence assurance: independent evidence rows, assurance policies and review state on attendance records.
-- Safe on a database that already holds attendance rows: new columns are nullable or default, and every statement is idempotent.
CREATE TABLE IF NOT EXISTS presence_evidence (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    proof_id uuid,
    kind text NOT NULL,
    verified boolean NOT NULL,
    points integer NOT NULL,
    signal jsonb NOT NULL DEFAULT '{}'::jsonb,
    observed_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_presence_evidence_session_student ON presence_evidence (session_id, student_id);
CREATE INDEX IF NOT EXISTS idx_presence_evidence_kind_time ON presence_evidence (kind, observed_at);
-- One row per proof and kind: recording the same evidence twice never double counts.
CREATE UNIQUE INDEX IF NOT EXISTS uq_presence_evidence_proof_kind ON presence_evidence (proof_id, kind) WHERE proof_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS assurance_policies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    course_offering_id uuid UNIQUE REFERENCES course_offerings(id) ON DELETE CASCADE,
    min_ok integer NOT NULL DEFAULT 50 CHECK (min_ok BETWEEN 0 AND 100),
    min_high integer NOT NULL DEFAULT 70 CHECK (min_high BETWEEN 0 AND 100),
    require_kinds text[] NOT NULL DEFAULT '{}',
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (min_ok <= min_high)
);
-- A plain UNIQUE allows many NULL rows, so exactly one institution default is enforced separately.
CREATE UNIQUE INDEX IF NOT EXISTS uq_assurance_policy_default ON assurance_policies ((course_offering_id IS NULL)) WHERE course_offering_id IS NULL;
INSERT INTO assurance_policies (course_offering_id, min_ok, min_high, require_kinds)
SELECT NULL, 50, 70, '{}'
WHERE NOT EXISTS (SELECT 1 FROM assurance_policies WHERE course_offering_id IS NULL);

ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS assurance_level text;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS needs_review boolean NOT NULL DEFAULT false;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS review_state text;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS reviewed_by uuid;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS review_note text;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_attendance_records_assurance_level') THEN
        ALTER TABLE attendance_records ADD CONSTRAINT chk_attendance_records_assurance_level
            CHECK (assurance_level IS NULL OR assurance_level IN ('HIGH', 'OK', 'REVIEW'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_attendance_records_review_state') THEN
        ALTER TABLE attendance_records ADD CONSTRAINT chk_attendance_records_review_state
            CHECK (review_state IS NULL OR review_state IN ('NONE', 'PENDING', 'CONFIRMED', 'REJECTED'));
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_attendance_records_needs_review ON attendance_records (attendance_session_id) WHERE needs_review;
