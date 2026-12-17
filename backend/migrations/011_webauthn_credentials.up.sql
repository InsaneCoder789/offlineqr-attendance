-- Passkeys (WebAuthn credentials) for browser attendance proofs.
ALTER TYPE attendance_method ADD VALUE IF NOT EXISTS 'WEB_PASSKEY';

CREATE TABLE webauthn_credentials (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    credential_id text NOT NULL UNIQUE,
    user_handle bytea NOT NULL,
    public_key bytea NOT NULL,
    algorithm integer NOT NULL,
    sign_count bigint NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
    transports text[] NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'PENDING')),
    attestation_level text NOT NULL DEFAULT 'NONE' CHECK (attestation_level IN ('NONE', 'SOFTWARE', 'HARDWARE')),
    attestation_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    aaguid text,
    backup_eligible boolean NOT NULL DEFAULT false,
    label text,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz,
    revoked_at timestamptz,
    revoked_reason text
);

CREATE UNIQUE INDEX unique_active_passkey_per_student
ON webauthn_credentials(student_id)
WHERE status = 'ACTIVE';

CREATE INDEX idx_webauthn_credentials_student
ON webauthn_credentials(student_id, status);

CREATE TABLE webauthn_challenges (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    purpose text NOT NULL CHECK (purpose IN ('REGISTRATION')),
    challenge bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    CHECK (expires_at > created_at)
);

CREATE INDEX idx_webauthn_challenges_student
ON webauthn_challenges(student_id, created_at DESC);

-- One row per accepted web proof: gives idempotency by proof_id.
CREATE TABLE web_attendance_proofs (
    proof_id uuid PRIMARY KEY,
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    attendance_session_id uuid NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
    credential_row_id uuid NOT NULL REFERENCES webauthn_credentials(id) ON DELETE RESTRICT,
    attendance_record_id uuid NOT NULL REFERENCES attendance_records(id) ON DELETE CASCADE,
    captured_at timestamptz NOT NULL,
    sign_count bigint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_web_attendance_proofs_session
ON web_attendance_proofs(attendance_session_id, student_id);

-- Moving between a native device and a passkey needs ICT approval, like a device replacement.
CREATE TABLE passkey_replacement_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    old_device_registration_id uuid REFERENCES device_registrations(id) ON DELETE RESTRICT,
    old_credential_row_id uuid REFERENCES webauthn_credentials(id) ON DELETE RESTRICT,
    new_credential_row_id uuid REFERENCES webauthn_credentials(id) ON DELETE RESTRICT,
    reason text NOT NULL,
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED', 'CANCELLED')),
    requested_at timestamptz NOT NULL DEFAULT now(),
    decided_by text,
    decided_at timestamptz,
    decision_note text,
    completed_at timestamptz
);

CREATE UNIQUE INDEX unique_open_passkey_replacement_per_student
ON passkey_replacement_requests(student_id)
WHERE status IN ('PENDING', 'APPROVED');

-- One active device per student, whichever kind: a database backstop for the application checks.
CREATE FUNCTION enforce_one_active_device_passkey() RETURNS trigger AS $$
BEGIN
    IF TG_TABLE_NAME = 'webauthn_credentials' THEN
        IF NEW.status = 'ACTIVE' AND EXISTS (
            SELECT 1 FROM device_registrations WHERE student_id = NEW.student_id AND status = 'ACTIVE'
        ) THEN
            RAISE EXCEPTION 'student already has an active native device' USING ERRCODE = '23514';
        END IF;
    ELSE
        IF NEW.status = 'ACTIVE' AND EXISTS (
            SELECT 1 FROM webauthn_credentials WHERE student_id = NEW.student_id AND status = 'ACTIVE'
        ) THEN
            RAISE EXCEPTION 'student already has an active passkey' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_passkey_one_active_device
BEFORE INSERT OR UPDATE OF status ON webauthn_credentials
FOR EACH ROW EXECUTE FUNCTION enforce_one_active_device_passkey();

CREATE TRIGGER trg_device_one_active_passkey
BEFORE INSERT OR UPDATE OF status ON device_registrations
FOR EACH ROW EXECUTE FUNCTION enforce_one_active_device_passkey();
