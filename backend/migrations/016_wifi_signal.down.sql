-- Down migration for 016_wifi_signal (development only)
DELETE FROM presence_evidence WHERE kind IN ('WIFI_SIGNAL', 'SEAT_TAG', 'SIGNAL_MISMATCH', 'SEAT_MISMATCH', 'STACKED');
DROP INDEX IF EXISTS idx_presence_evidence_session_kind;
DROP TABLE IF EXISTS wifi_signal_readings;
DROP TABLE IF EXISTS room_fingerprints;
