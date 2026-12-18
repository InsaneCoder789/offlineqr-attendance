# Room beacon

A beacon is a tiny HTTPS service, one per room, that hands out a token valid for about ten seconds. A student's phone fetches the token from the beacon while the attendance page is open and sends it with the attendance proof. The server accepts it only if it was made with that room's key. A student who is not on the room's network cannot fetch a token, and a token cannot be reused later or in another room.

The beacon is one signal among several. A student whose phone cannot reach it is not rejected; the attendance is recorded and flagged for faculty review.

## What you need

- A small always-on machine on the room's VLAN (Raspberry Pi, mini PC or a VM). Python 3.9 or newer, nothing to install.
- A DNS name under the institution domain that resolves to that machine's private address.
- A publicly trusted TLS certificate for that name.
- A room key from the admin console.

## 1. Create the room key

In the ICT admin console, open the room and choose "Create beacon key" (API: `POST /api/v1/admin/presence/rooms/{room}/beacon-key`). The key is shown once. Save it to a root-only file on the beacon machine, for example `/etc/offlineqr/beacon.key` with mode 600. Rotating the key makes the old one stop working immediately.

The room name must match the timetable room (upper and lower case do not matter).

## 2. DNS name

Pick one name per room under the institution domain, for example `beacon-lh204.attendance.kiit.example`. Create an `A` record (and `AAAA` if the room VLAN uses IPv6) in your internal DNS that points to the beacon's private address, for example `10.20.4.15`. The name must also resolve on the campus Wi-Fi resolver that students use. You do not need to make it resolvable from the internet, but the DNS zone must be one you control so you can pass the certificate challenge below.

Browsers refuse to talk to a bare IP address over HTTPS with a trusted certificate, which is why the name is needed.

## 3. Certificate with the DNS-01 challenge

A phone will only let an `https://` attendance page call another origin over HTTPS with a certificate it trusts, so a private CA or self-signed certificate does not work on students' phones. Use a publicly trusted certificate (Let's Encrypt or your institution's public CA) and prove ownership with the DNS-01 challenge, which needs no inbound access to the private address:

```
certbot certonly --manual --preferred-challenges dns -d beacon-lh204.attendance.kiit.example
```

For automatic renewal use a DNS plugin for your provider (for example `certbot-dns-route53`, `certbot-dns-cloudflare`) or `acme.sh --dns dns_<provider>`, or delegate the `_acme-challenge` name with a CNAME to a zone your automation can edit. A wildcard certificate (`*.attendance.kiit.example`) lets all beacons share one certificate; protect the private key accordingly. Certificates last 90 days; renew from cron and restart the beacon (`systemctl reload` or restart) after renewal.

## 4. Run the beacon

```
export BEACON_ROOM="LH-204"
export BEACON_KEY_FILE=/etc/offlineqr/beacon.key
export BEACON_TLS_CERT=/etc/letsencrypt/live/beacon-lh204.attendance.kiit.example/fullchain.pem
export BEACON_TLS_KEY=/etc/letsencrypt/live/beacon-lh204.attendance.kiit.example/privkey.pem
export BEACON_ALLOWED_ORIGINS=https://attendance.kiit.example
python3 beacon_server.py
```

It listens on port 8443 with TLS (8080 without; plain HTTP is for testing only). Run it as a systemd service under a dedicated user with read access to the key and certificate files. If you bind a port below 1024, grant `CAP_NET_BIND_SERVICE` rather than running as root.

| Variable | Meaning |
| --- | --- |
| `BEACON_ROOM` | Room name as in the timetable |
| `BEACON_KEY` or `BEACON_KEY_FILE` | The room key (base64url) |
| `BEACON_BIND`, `BEACON_PORT` | Listen address and port |
| `BEACON_TLS_CERT`, `BEACON_TLS_KEY` | PEM files; both or neither |
| `BEACON_ALLOWED_ORIGINS` | Comma separated origins of the student web app. If empty, any page may read the token (a warning is logged) |
| `BEACON_NTP_SERVER` | Clock check server, default `pool.ntp.org`; `off` to disable |

Endpoints: `GET /token` returns `{"token": "...", "valid_until": "2026-01-01T09:00:10Z"}`; `GET /health` returns the clock offset. The token is accepted for its own ten second window and one window either side, so the beacon's clock must be within a few seconds of true time. The server checks the clock against NTP at start-up and every ten minutes and logs a warning when it is more than two seconds off. Run `chrony` or `systemd-timesyncd` on the machine.

## 5. Network rules

The phone and the beacon are on different network segments in many campuses, so check these:

1. Client isolation off for the beacon only. Wi-Fi client (AP) isolation normally stops phones from talking to wired hosts on the same VLAN. Add an exception that lets the student SSID reach the beacon's address on TCP 8443 and nothing else on that VLAN. Keep isolation on for everything else, including phone-to-phone traffic. On most controllers this is a per-address allow rule, a "pre-authentication ACL" or "peer-to-peer blocking exception".
2. Firewall. Allow the student Wi-Fi subnet to `beacon-lh204 :8443/tcp`. The beacon needs no inbound access from the internet and only outbound UDP 123 for the clock check.
3. DNS. The campus resolver must answer the beacon name with the private address. Some resolvers block answers that point to private ranges (DNS rebinding protection); add the beacon zone to that resolver's allow list.

## 6. Chrome Private Network Access

The student web app is served from a public address, and the beacon is on a private address. Chrome treats a public page calling a private address as Private Network Access: it first sends an `OPTIONS` preflight carrying `Access-Control-Request-Private-Network: true`, and sends the real request only if the reply includes `Access-Control-Allow-Private-Network: true`. The beacon does this, together with `Access-Control-Allow-Origin` (the allowed origin, or `*`) and `Access-Control-Allow-Methods`. Requirements that follow from this:

- The beacon must use HTTPS with a trusted certificate (mixed content is blocked too).
- The preflight must get a 2xx response with the headers above; do not put the beacon behind a proxy that strips them.
- A "secure context" page is required for the request; the student web app already is one.
- Chrome may show a permission prompt for local network access on some versions. Students should choose Allow. The student web app explains this when it is shown.

Safari on iPhone does not enforce Private Network Access in the same way, but still needs the trusted HTTPS certificate and a resolvable name.

## 7. Testing the setup

On the beacon machine:

```
curl -s https://beacon-lh204.attendance.kiit.example:8443/token
curl -si -X OPTIONS https://beacon-lh204.attendance.kiit.example:8443/token \
  -H 'Origin: https://attendance.kiit.example' \
  -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Private-Network: true'
```

The second answer must include `Access-Control-Allow-Private-Network: true`.

From an iPhone:

1. Join the student Wi-Fi in the room (not cellular; turn off any VPN or Private Relay for the test).
2. Open Safari and go to `https://beacon-lh204.attendance.kiit.example:8443/token`. You should see a token and a `valid_until` time with no certificate warning. Reload: the token changes every ten seconds.
3. Turn Wi-Fi off and repeat on cellular: the page must not load.
4. Open the attendance app, scan, and check the proof shows the room beacon signal as verified.

From an Android phone: do the same in Chrome. Also open `chrome://net-export` or, with a computer attached, `chrome://inspect` and watch the console of the attendance page to confirm there is no "blocked by CORS policy" or "Private Network Access" message. If you see one, the preflight answer is missing a header; repeat the second `curl` test from a machine on the student Wi-Fi.

Common faults: a certificate warning (wrong name or expired certificate), the name not resolving on the student Wi-Fi (check the resolver and rebinding protection), a timeout (client isolation or firewall), and "token rejected" at the server (clock off by more than ten seconds, wrong room name, or the key was rotated).

## Privacy

The beacon never sees student identities and keeps no logs of requests. The token proves only that the phone could reach this room's network in the last few seconds.
