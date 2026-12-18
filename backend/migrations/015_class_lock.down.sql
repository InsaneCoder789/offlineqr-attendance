-- Down migration for 015_class_lock
DELETE FROM anomalies WHERE kind = 'CLASS_LOCK_SIGN_IN';
ALTER TABLE anomalies DROP CONSTRAINT IF EXISTS anomalies_kind_check;
ALTER TABLE anomalies ADD CONSTRAINT anomalies_kind_check CHECK (kind IN (
    'CO_SCAN', 'SHARED_EGRESS_SPLIT', 'IMPOSSIBLE_ROOM_CHANGE',
    'CREDENTIAL_CHURN', 'LATE_BURST', 'SPOT_CHECK_NO_RESPONSE'));
