-- Down migration for 010_web_presence_evidence (development only)
DROP INDEX IF EXISTS idx_attendance_records_needs_review;
ALTER TABLE attendance_records DROP CONSTRAINT IF EXISTS chk_attendance_records_review_state;
ALTER TABLE attendance_records DROP CONSTRAINT IF EXISTS chk_attendance_records_assurance_level;
ALTER TABLE attendance_records DROP COLUMN IF EXISTS review_note;
ALTER TABLE attendance_records DROP COLUMN IF EXISTS reviewed_at;
ALTER TABLE attendance_records DROP COLUMN IF EXISTS reviewed_by;
ALTER TABLE attendance_records DROP COLUMN IF EXISTS review_state;
ALTER TABLE attendance_records DROP COLUMN IF EXISTS needs_review;
ALTER TABLE attendance_records DROP COLUMN IF EXISTS assurance_level;
DROP TABLE IF EXISTS assurance_policies;
DROP TABLE IF EXISTS presence_evidence;
