-- Hybrid post-quantum signing: each passkey may carry an ML-DSA-65 public key (FIPS 204).
ALTER TABLE webauthn_credentials
    ADD COLUMN pq_public_key bytea,
    ADD COLUMN pq_algorithm text,
    ADD CONSTRAINT webauthn_pq_key_pair CHECK ((pq_public_key IS NULL) = (pq_algorithm IS NULL)),
    ADD CONSTRAINT webauthn_pq_algorithm CHECK (pq_algorithm IS NULL OR pq_algorithm = 'ML-DSA-65');
