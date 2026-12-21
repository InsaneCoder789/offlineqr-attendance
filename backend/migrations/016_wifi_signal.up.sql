-- Wi-Fi signal evidence: per-room fingerprints (from a survey walk) and per-phone readings reported by the controller.
-- New evidence kinds (WIFI_SIGNAL, SEAT_TAG, SIGNAL_MISMATCH, SEAT_MISMATCH, STACKED) need no schema change:
-- presence_evidence.kind is free text and the engine validates it.
CREATE TABLE IF NOT EXISTS room_fingerprints (
    room text PRIMARY KEY,
    fingerprint jsonb NOT NULL,
    profile text NOT NULL DEFAULT 'strict' CHECK (profile IN ('lenient', 'balanced', 'strict')),
    surveyed_by uuid,
    surveyed_at timestamptz NOT NULL DEFAULT now()
);

-- One row per controller report: the signal each access point heard from one phone. Idempotent on (identity, observed_at).
CREATE TABLE IF NOT EXISTS wifi_signal_readings (
    id bigserial PRIMARY KEY,
    identity text NOT NULL,
    student_id uuid REFERENCES students(id) ON DELETE CASCADE,
    observed_at timestamptz NOT NULL,
    readings jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (identity, observed_at)
);
CREATE INDEX IF NOT EXISTS idx_wifi_signal_student_time ON wifi_signal_readings (student_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_wifi_signal_time ON wifi_signal_readings (observed_at);
-- Close-time scoring reads a session's signal evidence by kind.
CREATE INDEX IF NOT EXISTS idx_presence_evidence_session_kind ON presence_evidence (session_id, kind);
