-- Down migration for 014_post_quantum_keys
ALTER TABLE webauthn_credentials
    DROP CONSTRAINT IF EXISTS webauthn_pq_algorithm,
    DROP CONSTRAINT IF EXISTS webauthn_pq_key_pair,
    DROP COLUMN IF EXISTS pq_algorithm,
    DROP COLUMN IF EXISTS pq_public_key;
