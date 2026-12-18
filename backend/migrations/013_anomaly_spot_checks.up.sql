-- Anomaly findings for human review, and mid-class spot checks.
-- Anomalies never reject a scan. They add a capped negative score and appear in the review queue.

CREATE TABLE anomalies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN (
        'CO_SCAN', 'SHARED_EGRESS_SPLIT', 'IMPOSSIBLE_ROOM_CHANGE',
        'CREDENTIAL_CHURN', 'LATE_BURST', 'SPOT_CHECK_NO_RESPONSE')),
    severity integer NOT NULL CHECK (severity BETWEEN 1 AND 3),
    session_id uuid REFERENCES attendance_sessions(id) ON DELETE CASCADE,
    detail jsonb NOT NULL DEFAULT '{}'::jsonb,
    state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'resolved')),
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_by uuid REFERENCES faculty(id) ON DELETE SET NULL,
    resolved_at timestamptz,
    resolution_note text,
    dedupe_key text NOT NULL UNIQUE,
    CHECK ((state = 'open' AND resolved_at IS NULL) OR (state = 'resolved' AND resolved_at IS NOT NULL))
);

CREATE INDEX idx_anomalies_state_created ON anomalies(state, created_at DESC);
CREATE INDEX idx_anomalies_session ON anomalies(session_id) WHERE session_id IS NOT NULL;

-- penalty is the score reduction this anomaly applied to the student (0 when the per-student cap was reached).
CREATE TABLE anomaly_students (
    anomaly_id uuid NOT NULL REFERENCES anomalies(id) ON DELETE CASCADE,
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    penalty integer NOT NULL DEFAULT 0 CHECK (penalty BETWEEN 0 AND 40),
    PRIMARY KEY (anomaly_id, student_id)
);

CREATE INDEX idx_anomaly_students_student ON anomaly_students(student_id);

CREATE TABLE spot_checks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
    created_by uuid NOT NULL REFERENCES faculty(id) ON DELETE RESTRICT,
    percent integer NOT NULL CHECK (percent BETWEEN 1 AND 30),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    CHECK (expires_at > created_at)
);

CREATE INDEX idx_spot_checks_session ON spot_checks(session_id, created_at DESC);

CREATE TABLE spot_check_targets (
    spot_check_id uuid NOT NULL REFERENCES spot_checks(id) ON DELETE CASCADE,
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    notified_at timestamptz,
    responded_at timestamptz,
    result text CHECK (result IN ('PASSED', 'NO_RESPONSE')),
    PRIMARY KEY (spot_check_id, student_id)
);

CREATE INDEX idx_spot_check_targets_student ON spot_check_targets(student_id) WHERE responded_at IS NULL;
