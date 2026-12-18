-- Network presence evidence: access point map, Wi-Fi association log, room beacon keys.

CREATE TABLE access_points (
    ap_mac text PRIMARY KEY CHECK (ap_mac ~ '^([0-9a-f]{2}:){5}[0-9a-f]{2}$'),
    room text NOT NULL CHECK (btrim(room) <> ''),
    building text,
    label text,
    last_seen_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_access_points_room ON access_points (lower(btrim(room)));

-- One row per client association. The controller or RADIUS server reports START, INTERIM and STOP;
-- the row keeps the latest event kind, the start, the stop (if any) and the last time it was heard.
-- identity is what the controller sent (an institutional email or roll number); student_id is the
-- resolved student and stays null when no student matches. The client MAC is stored only as a keyed hash.
CREATE TABLE wifi_associations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    identity text NOT NULL,
    student_id uuid REFERENCES students(id) ON DELETE CASCADE,
    ap_mac text NOT NULL CHECK (ap_mac ~ '^([0-9a-f]{2}:){5}[0-9a-f]{2}$'),
    ssid text,
    client_mac_hash text,
    event text NOT NULL CHECK (event IN ('START', 'INTERIM', 'STOP')),
    started_at timestamptz NOT NULL,
    ended_at timestamptz,
    last_seen_at timestamptz NOT NULL,
    source text NOT NULL DEFAULT 'http' CHECK (source IN ('http', 'radius')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ended_at IS NULL OR ended_at >= started_at),
    UNIQUE (identity, ap_mac, started_at)
);
CREATE INDEX idx_wifi_assoc_student_time ON wifi_associations (student_id, started_at DESC) WHERE student_id IS NOT NULL;
CREATE INDEX idx_wifi_assoc_ap ON wifi_associations (ap_mac);
CREATE INDEX idx_wifi_assoc_last_seen ON wifi_associations (last_seen_at);

-- The beacon key itself is never stored. It is derived on the server as
-- HMAC-SHA256(BEACON_MASTER_SECRET, "beacon-key-v1" 0x00 room 0x00 key_id), so a database leak does not
-- let anyone forge room tokens. key_hash (SHA-256 of the derived key) lets the server notice a changed
-- master secret instead of silently failing every token. Rotation writes a new key_id.
CREATE TABLE room_beacons (
    room text PRIMARY KEY CHECK (btrim(room) <> ''),
    key_id text NOT NULL,
    key_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    rotated_at timestamptz,
    last_seen_at timestamptz
);
CREATE UNIQUE INDEX idx_room_beacons_room_ci ON room_beacons (lower(btrim(room)));
