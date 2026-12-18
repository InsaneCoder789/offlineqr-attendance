-- Down migration for 012_network_presence
DROP TABLE IF EXISTS room_beacons;
DROP TABLE IF EXISTS wifi_associations;
DROP TABLE IF EXISTS access_points;
