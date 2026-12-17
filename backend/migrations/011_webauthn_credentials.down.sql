-- Down migration for 011_webauthn_credentials (development only).
-- The WEB_PASSKEY value stays in attendance_method: Postgres cannot drop an enum value.
DROP TRIGGER IF EXISTS trg_device_one_active_passkey ON device_registrations;
DROP TABLE IF EXISTS passkey_replacement_requests;
DROP TABLE IF EXISTS web_attendance_proofs;
DROP TABLE IF EXISTS webauthn_challenges;
DROP TABLE IF EXISTS webauthn_credentials;
DROP FUNCTION IF EXISTS enforce_one_active_device_passkey();
