-- Class-time lock: refused sign-ins during a student's live class are recorded for review.
ALTER TABLE anomalies DROP CONSTRAINT IF EXISTS anomalies_kind_check;
ALTER TABLE anomalies ADD CONSTRAINT anomalies_kind_check CHECK (kind IN (
    'CO_SCAN', 'SHARED_EGRESS_SPLIT', 'IMPOSSIBLE_ROOM_CHANGE',
    'CREDENTIAL_CHURN', 'LATE_BURST', 'SPOT_CHECK_NO_RESPONSE', 'CLASS_LOCK_SIGN_IN'));
