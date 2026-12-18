-- Down migration for 013_anomaly_spot_checks
DROP TABLE IF EXISTS spot_check_targets;
DROP TABLE IF EXISTS spot_checks;
DROP TABLE IF EXISTS anomaly_students;
DROP TABLE IF EXISTS anomalies;
