"""RF link-budget model of one ceiling Cisco AP in the classroom. Model, not a measurement.
Run: python3 rf-model.py   (uses room-model.json next to it)"""
import json, math, random, statistics as st
random.seed(7)
R = json.load(open("room-model.json"))
cfg = R["config"] if "config" in R else R.get("cfg")
W, L, H = cfg["width"], cfg["length"], cfg["height"]
seats = R["seats"]
# Typical campus AP (Catalyst 9120/9130 or Meraki MR class): ceiling mounted, ~4-5 dBi patch/omni.
BANDS = {  # name: (freq MHz, path-loss exponent, ap antenna gain dBi)
  "2.4 GHz": (2437, 2.6, 4.0),
  "5 GHz":   (5500, 3.0, 5.0),
}
PHONE_TX, PHONE_GAIN = 15.0, -3.0     # dBm, dBi (phone uplink as the AP sees it)
SHADOW_SIGMA = 4.0   # static per-spot shadowing from desks, benches, bodies (dB)
FAST_SIGMA   = 3.0   # per-sample fading and phone orientation (dB)
BODY_LOSS    = 4.0   # phone in a pocket or bag versus on the desk (dB)
WALL_LOSS    = 12.0  # one brick/block wall between rooms (dB)
def fspl1(f): return 20*math.log10(f) - 27.55   # dB at 1 m
def rssi(band, d, extra=0.0):
    f, n, g = BANDS[band]
    return PHONE_TX + PHONE_GAIN + g - (fspl1(f) + 10*n*math.log10(max(d,1.0))) - extra
def dist(ap, s): return math.sqrt((ap[0]-s[0])**2 + (ap[1]-s[1])**2 + (ap[2]-s[2])**2)
out = {}
for name, ap in {"centre of ceiling": (W/2, L/2, H-0.15), "front third": (W/2, L*0.3, H-0.15)}.items():
    print(f"\n=== AP at {name} ({ap[0]:.1f}, {ap[1]:.1f}, {ap[2]:.2f}) ===")
    ds = [dist(ap, (s["x"], s["z"], 0.9)) for s in seats]
    print(f"distance to phones: min {min(ds):.1f} m, median {st.median(ds):.1f} m, max {max(ds):.1f} m")
    for band in BANDS:
        rs = [rssi(band, d) for d in ds]
        print(f"{band}: RSSI at AP min {min(rs):.0f} dBm, median {st.median(rs):.0f} dBm, max {max(rs):.0f} dBm (spread {max(rs)-min(rs):.0f} dB; noise floor about -95 dBm, so margin {min(rs)+95:.0f} dB)")
    # How far apart are adjacent seats in RSSI?
    gaps = []
    for i, a in enumerate(seats):
        for j, b in enumerate(seats):
            if i < j and a["desk"] == b["desk"] and abs(a["seat"] - b["seat"]) == 1:
                gaps.append(abs(rssi("5 GHz", ds[i]) - rssi("5 GHz", ds[j])))
    print(f"adjacent seats on one desk differ by {st.mean(gaps):.2f} dB on average (max {max(gaps):.2f}); measurement noise is about {math.hypot(SHADOW_SIGMA, FAST_SIGMA):.1f} dB per reading")
    # Distance resolution from RSSI
    sig = math.hypot(SHADOW_SIGMA, FAST_SIGMA); n = BANDS["5 GHz"][1]
    f = 10**(sig/(10*n))
    for d0 in (3, 5, 8):
        print(f"  a phone truly {d0} m from the AP reads as {d0/f:.1f} to {d0*f:.1f} m (1 sigma)")
# Detection: phone moved away from its owner's seat, using only RSSI, AP at centre of ceiling
ap = (W/2, L/2, H-0.15)
def trial(displace, avg_n, cal):
    s = random.choice(seats)
    d_true = dist(ap, (s["x"], s["z"], 0.9))
    exp = rssi("5 GHz", d_true)
    ang = random.random()*2*math.pi
    x = min(max(s["x"] + displace*math.cos(ang), 0.2), W-0.2); z = min(max(s["z"] + displace*math.sin(ang), 0.2), L-0.2)
    actual = rssi("5 GHz", dist(ap, (x, z, 0.9)))
    static = random.gauss(0, SHADOW_SIGMA)
    # With a one-off calibration at that seat the static term is known; without it, it is noise.
    fast = random.gauss(0, FAST_SIGMA/math.sqrt(avg_n))
    meas = actual + static + fast
    ref = exp + (static_ref if cal else 0)
    return meas - (exp + (0 if cal else 0))
def roc(displace, avg_n, cal, thr_db):
    # null: phone at its own seat; alt: moved by `displace` metres
    pos = neg = 0; N = 4000
    for _ in range(N):
        s = random.choice(seats)
        e = rssi("5 GHz", dist(ap, (s["x"], s["z"], 0.9)))
        stat = random.gauss(0, SHADOW_SIGMA)
        fast0 = random.gauss(0, FAST_SIGMA/math.sqrt(avg_n))
        base = (0.0 if cal else stat) + fast0 + (0 if cal else 0)
        if abs(base) > thr_db: neg += 1
        ang = random.random()*2*math.pi
        x = min(max(s["x"]+displace*math.cos(ang), 0.2), W-0.2); z = min(max(s["z"]+displace*math.sin(ang), 0.2), L-0.2)
        a = rssi("5 GHz", dist(ap, (x, z, 0.9))) - e
        statm = random.gauss(0, SHADOW_SIGMA)  # new spot, new shadowing
        fast1 = random.gauss(0, FAST_SIGMA/math.sqrt(avg_n))
        alt = a + (statm - (0 if cal else stat) if not cal else statm) + fast1
        if abs(alt) > thr_db: pos += 1
    return pos/N, neg/N
print("\n=== Can RSSI tell a phone is not at its claimed seat? (5 GHz, AP centre) ===")
print("rule: flag when the reading is more than 8 dB from that seat's expected level")
for cal in (False, True):
    for avg in (1, 30):
        row = []
        for dsp in (0.5, 1.0, 2.0, 4.0, 8.0):
            tp, fp = roc(dsp, avg, cal, 8.0)
            row.append(f"{dsp:>3.1f} m: caught {tp*100:3.0f}%")
        _, fp = roc(1.0, avg, cal, 8.0)
        print(f"{'per-seat calibration' if cal else 'no calibration     '}, {avg:>2} readings averaged | " + " | ".join(row) + f" | wrongly flagged {fp*100:.0f}%")
# Room containment: adjacent room / corridor vs inside, centre AP
print("\n=== Inside the room versus outside (one wall, 12 dB) ===")
inside = [rssi("5 GHz", dist(ap, (s["x"], s["z"], 0.9))) for s in seats]
thr = min(inside) - 2*math.hypot(SHADOW_SIGMA, FAST_SIGMA/math.sqrt(10))
print(f"weakest seat in the room reads about {min(inside):.0f} dBm; threshold set at {thr:.0f} dBm")
N = 20000
for label, wall in (("adjacent room, 1 wall", 12), ("corridor, 1 wall", 12), ("two rooms away, 2 walls", 24)):
    for d in (4, 7, 10):
        m = rssi("5 GHz", d, wall)
        miss = sum(1 for _ in range(N) if m + random.gauss(0, math.hypot(SHADOW_SIGMA, FAST_SIGMA/math.sqrt(10))) > thr)/N
        print(f"  {label:<24} phone {d:>2} m from the AP reads {m:.0f} dBm, passes as 'inside' {miss*100:.1f}% of the time")
fn = sum(1 for v in inside for _ in range(1) if v + random.gauss(0, math.hypot(SHADOW_SIGMA, FAST_SIGMA/math.sqrt(10)))
         < thr)/len(inside)
print(f"genuine students wrongly rejected by that threshold: {fn*100:.1f}%")
# Capacity
print("\nClients: 135 seats, say 70 active phones; a campus AP handles ~100+ clients, and the attendance upload is tiny.")
