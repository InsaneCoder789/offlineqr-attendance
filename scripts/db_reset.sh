#!/usr/bin/env bash
set -euo pipefail

DB_NAME="${DB_NAME:-offlineqr_attendance_goal02}"

dropdb --if-exists "$DB_NAME"
createdb "$DB_NAME"
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/001_goal02_academic_foundation.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/002_goal03_device_security.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/003_goal04_attendance_portal.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/004_goal06_presence_protocol.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/005_goal08_security_hardening.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/006_goal09_admin_device_governance.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/007_goal10_redis_faculty_identity.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/008_goal11_student_identity_device_activation.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/009_admin_student_directory_scale.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/010_web_presence_evidence.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/011_webauthn_credentials.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/012_network_presence.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/013_anomaly_spot_checks.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/014_post_quantum_keys.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/migrations/015_class_lock.up.sql
psql -v ON_ERROR_STOP=1 -d "$DB_NAME" -f backend/seeds/goal02_dev_seed.sql
