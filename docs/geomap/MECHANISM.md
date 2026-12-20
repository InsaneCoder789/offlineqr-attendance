# Wi-Fi presence with one access point per room

Status: designed and simulated. Not wired into the backend. All radio numbers are textbook values, not a survey.

## The idea in one paragraph

Each room has one ceiling access point (AP), but its neighbours hear the phone too. So a scan carries a vector of signal readings, one per AP that heard the phone. Three things turn that vector into evidence:

1. **Relative readings.** Subtract the room AP's reading from every neighbour's. Phone power, case, pocket and bag cancel; where the phone is remains.
2. **A fingerprint per room.** One walk with a survey phone records that relative vector at every seat. "Inside this room" and "at this seat" then have a measured shape.
3. **Class offsets.** A full room absorbs signal. The class median shift per neighbour is removed first, so each phone is judged against its own classmates.

Signal answers "which room, and roughly which part of it". It cannot answer "which seat". The one-phone-per-seat rule therefore comes from the seat scan, not from signal.

## Layers and what each one proves

| Layer | Source | Proves | Points |
| --- | --- | --- | --- |
| Live QR, passkey, class-time lock | already built | the right person, now | existing |
| Wi-Fi association | already built (`WIFI_ASSOCIATION`) | the phone was on this room's AP | 30 |
| Signal fit (`WIFI_SIGNAL`) | new, `backend/app/wifi_signal.py` | the readings look like this room, not next door | +20, or minus 30 on a clear mismatch |
| Seat scan (`SEAT_TAG`) | new, printed code on each seat position | one phone per seat; the claim is unique | +10, minus 15 if the signal contradicts the seat |
| Stacked phones | new, same module | two phones in one place claiming seats 3 m or more apart | minus 30 |

Levels stay as they are: HIGH at 70 or more, OK 50 to 69, REVIEW below. Nothing is rejected automatically.

## Simulation: 30 lakh scans

`scripts/sim_wifi_presence.py --classes 50000` ran 3,000,000 scans (50,000 classes of 60, 10 rooms, one AP each) in 143 seconds. Raw output: `docs/geomap/mechanism-results.json`. Each class holds honest students and one attacker of each kind. The assumed attacker can already pass the passkey, which is the pessimistic case.

Share of scans ending HIGH (not flagged at all), baseline is today's evidence only:

| Scenario | Baseline HIGH | Strict profile HIGH | Strict profile REVIEW |
| --- | --- | --- | --- |
| Honest, phone on desk | 91.8% | 96.0% | 1.0% |
| Honest, phone in pocket | 91.8% | 99.1% | 0.3% |
| Honest, phone in bag | 92.0% | 99.8% | 0.1% |
| Honest, on mobile data only | 0% | 0% | 100% |
| Phone in the next room | 5.2% | 0.1% | 98.3% |
| Phone in corridor, door closed | 54.2% | 0.6% | 90.5% |
| Phone in corridor, door open | 86.7% | 7.4% | 42.2% |
| Phone in room, 2.5 m or more from the claimed seat | 91.4% | 75.1% | 2.6% |
| Second phone of a stacked pair | 91.7% | 69.2% | 3.2% |
| Phone off campus | 0% | 0% | 100% |

Where the model places an honest phone: exact seat 12%, same desk 30%, within 2 m 63%, average error 2.3 m.

### What this says

- **Room containment works.** Next-room and corridor phones are caught almost every time with the strict profile, and honest students who are today sent to review (8%, because their phone joined a neighbour's AP) are now cleared. False review among honest students falls from 8% to about 1% or less.
- **Seat-level from signal does not work.** A phone 2.5 m or more from its seat is still HIGH 75% of the time. This matches the earlier link-budget result. It is physics: neighbouring seats differ by less than the noise.
- **Open doors are a gap.** 7% of open-door corridor phones still pass; 50% land in OK. A phone at the door looks like a student in the front seat.
- **Mobile data is a policy choice.** Students without Wi-Fi go to REVIEW by design. Decide whether the course requires campus Wi-Fi.

## What closes the remaining gaps

| Gap | Fix | Status |
| --- | --- | --- |
| In-room proxy, stacked phones | Seat codes that cannot be photographed and shared: a code the faculty screen rotates per seat zone, or an NFC tag where the phone supports it. Plus one scan per seat per session on the server. | Not built |
| Open door | Raise the REVIEW weight for "front seat plus door-side signal"; keep the live QR on the teacher's screen as the line-of-sight check. | Needs a tuning pass on real data |
| Identity, not location | Passkey with user verification and mid-class spot checks (already built). Location cannot detect a friend carrying a phone and unlocking it. | Built |

## Implementation plan

1. `assurance_service.KINDS`: add `WIFI_SIGNAL`, `SEAT_TAG`, `SIGNAL_MISMATCH`, `SEAT_MISMATCH`, `STACKED` (migration for any check constraint on `presence_evidence.kind`).
2. Controller ingest: extend `POST /api/v1/presence/wifi-events` with per-AP readings, or add a sibling endpoint. Store only the relative vector and the AP labels, never raw hardware addresses (matches `presence_network.py` privacy rules).
3. Survey tool: a small web page for ICT. Walk to each seat, tap, record 60 readings. Output is one fingerprint per room. Re-run after furniture moves.
4. Seat scan in the student web app and the seat-code format.
5. Scoring call in the proof path: `wifi_signal.assess` per scan, `stacked_ids` and `cohort_offsets` per session when it closes or on each sync.
6. Faculty review panel: show the plain-language reason ("Signal looks like the next room").

## Before the backend scale test

The simulation covers the model, not the system. The existing 30 lakh run (`docs/SCALE_TEST_30_LAKH.md`, scratch database `offlineqr_stress_scale`) covers the system. Run it again after steps 1 to 5, because each scan then writes two to four more evidence rows, and the session-close pass reads a whole class at once. Targets: same results as before (0 lost, 0 duplicates), session-close pass under 2 seconds per 60-student class, evidence table growth measured and indexed.

## Open items that need a real room

- A 15-minute walk with one phone at about 20 desk spots to replace the assumed path-loss exponent (3.0), shadowing (3.5 dB) and crowd shift (2 dB). Every number above moves with these.
- ICT access to the controller's per-client readings. Cisco Catalyst and Meraki both expose them; the exact interface depends on the controller model.
- Consent notice and retention period for signal data (DPDP).
- The model has one floor. APs above and below add readings (more information) and are not simulated.
