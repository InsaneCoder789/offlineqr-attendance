#!/usr/bin/env python3
"""Building-scale simulation of the Wi-Fi signal mechanism (docs/geomap/MECHANISM.md).

A floor of 10 classrooms (two rows of five, a corridor between), one ceiling access point per room, 60 students per class.
Every class contains honest students and attackers; every scan is scored with the existing evidence weights plus the new
signal evidence in backend/app/wifi_signal.py. This is a model: the radio constants are textbook values, not a survey.
Nothing here touches a database or the network.

    python3 scripts/sim_wifi_presence.py --classes 2000            # quick check, 120,000 scans
    python3 scripts/sim_wifi_presence.py --classes 50000           # 30 lakh scans (3,000,000)
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import math
import multiprocessing as mp
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("wifi_signal", ROOT / "backend/app/wifi_signal.py")
ws = importlib.util.module_from_spec(_spec)
sys.modules["wifi_signal"] = ws
_spec.loader.exec_module(ws)

MODEL = json.loads((ROOT / "docs/geomap/room-model.json").read_text())
W, L = MODEL["cfg"]["width"], MODEL["cfg"]["length"]
CORRIDOR = 2.5
AP_Z, PHONE_Z = 3.15, 0.9
N_ROOMS, COLS, CLASS_SIZE = 10, 5, 60
AP_IDS = [f"AP{i}" for i in range(N_ROOMS)]
SEATS = [(s["id"], s["x"], s["z"]) for s in MODEL["seats"]]

# Radio constants (5 GHz, textbook values; replace with a survey)
TX_PLUS_GAINS = 15.0 - 3.0 + 5.0      # phone power, phone antenna, access point antenna
FSPL_1M = 20 * math.log10(5500) - 27.55
PATH_EXP, WALL_DB, DOOR_OPEN_WALLS = 3.0, 12.0, 0.33
SHADOW_SD, SHADOW_LEN, FAST_SD, ORIENT_SD, DEVICE_SD, CROWD_SD = 3.5, 2.0, 0.67, 1.5, 2.5, 2.0
SURVEY_SD = 3.0 / math.sqrt(60)

PROFILE_ORDER = ["lenient", "balanced", "strict"]


def room_origin(i):
    return (i % COLS) * W, 0.0 if i < COLS else L + CORRIDOR


AP_XYZ = [(room_origin(i)[0] + W / 2, room_origin(i)[1] + L / 2, AP_Z) for i in range(N_ROOMS)]


def _shadow_fields():
    r = random.Random(424242)
    fields = []
    for _ in range(N_ROOMS):
        waves = [(r.gauss(0, 1 / SHADOW_LEN), r.gauss(0, 1 / SHADOW_LEN), r.uniform(0, 2 * math.pi)) for _ in range(8)]
        fields.append(waves)
    return fields


SHADOW = _shadow_fields()


def shadow(j, x, y):
    return SHADOW_SD * math.sqrt(2 / 8) * sum(math.cos(kx * x + ky * y + ph) for kx, ky, ph in SHADOW[j])


def walls_between(loc, b):
    if loc["kind"] == "corr":
        if loc.get("door_open") == b:
            return DOOR_OPEN_WALLS
        return 1 + 0.3 * abs(int(loc["x"] // W) % COLS - b % COLS)
    a = loc["room"]
    dcol = abs(a % COLS - b % COLS)
    return dcol if (a < COLS) == (b < COLS) else 2 + 0.3 * dcol


def static_levels(loc):
    out = []
    for j in range(N_ROOMS):
        ax, ay, az = AP_XYZ[j]
        d = math.sqrt((loc["x"] - ax) ** 2 + (loc["y"] - ay) ** 2 + (az - PHONE_Z) ** 2)
        out.append(TX_PLUS_GAINS - FSPL_1M - 10 * PATH_EXP * math.log10(max(d, 1.0)) - WALL_DB * walls_between(loc, j)
                   + shadow(j, loc["x"], loc["y"]))
    return out


def measure(static, rng, device=0.0, body=0.0, crowd=None, orient=ORIENT_SD, fast=FAST_SD):
    out = []
    for j, s in enumerate(static):
        v = s + device - body + (crowd[j] if crowd else 0.0) + rng.gauss(0, orient) + rng.gauss(0, fast)
        out.append(ws.FLOOR_DBM if v < ws.HEARD_DBM else float(round(v)))
    return out


def seat_loc(room, x, z, rng=None, jitter=0.0):
    ox, oy = room_origin(room)
    jx = rng.gauss(0, jitter) if jitter else 0.0
    jz = rng.gauss(0, jitter) if jitter else 0.0
    return {"kind": "room", "room": room, "x": ox + x + jx, "y": oy + z + jz}


_FPS = None


def _init():
    global _FPS
    r = random.Random(99)
    _FPS = []
    for room in range(N_ROOMS):
        survey = {}
        for sid, x, z in SEATS:
            st = static_levels(seat_loc(room, x, z))
            survey[sid] = ((x, z), [measure(st, r, orient=0.0, fast=SURVEY_SD)])
        _FPS.append(ws.build_fingerprint(room, AP_IDS, survey))


def pick_serving(readings, room, rng, sticky):
    heard = sorted((j for j, v in enumerate(readings) if v > ws.FLOOR_DBM), key=lambda j: -readings[j])
    if not heard:
        return None
    u = rng.random()
    if sticky and readings[room] > ws.FLOOR_DBM and u < 0.10:
        return room
    if u < 0.88 or len(heard) == 1:
        return heard[0]
    if u < 0.96:
        return heard[1]
    return room if readings[room] > ws.FLOOR_DBM else heard[0]


def level(score):
    return "HIGH" if score >= 70 else "OK" if score >= 50 else "REVIEW"


def run_class(seed):
    rng = random.Random(seed)
    room = rng.randrange(N_ROOMS)
    fp = _FPS[room]
    crowd = [rng.gauss(0, CROWD_SD) for _ in range(N_ROOMS)]
    ev = []  # (scenario, claimed seat, vec, serving, on campus network, scan id)
    seat_ids = [s[0] for s in SEATS]
    seat_by_id = {s[0]: s for s in SEATS}

    def scan(name, claimed, loc, *, device=None, body=0.0, sticky=False, wifi=True):
        if not wifi:
            ev.append((name, claimed, None, None, False))
            return
        rd = measure(static_levels(loc), rng, device if device is not None else rng.gauss(0, DEVICE_SD), body, crowd)
        serving = pick_serving(rd, room, rng, sticky)
        ev.append((name, claimed, ws.relative_vector(rd, room), serving, True))

    # attackers first, then honest students fill the class
    other = rng.choice([r for r in range(N_ROOMS) if r != room])
    osid = rng.choice(SEATS)
    scan("neighbour_room", rng.choice(seat_ids), seat_loc(other, osid[1], osid[2], rng, 0.12), sticky=True)
    ox, oy = room_origin(room)
    cx = ox + rng.uniform(1.0, W - 1.0)
    for name, door in (("corridor_open_door", room), ("corridor_closed_door", None)):
        loc = {"kind": "corr", "x": cx, "y": L + rng.uniform(0.3, CORRIDOR - 0.3), "door_open": door}
        scan(name, rng.choice(seat_ids), loc, sticky=True)
    claimed = rng.choice(SEATS)
    actual = rng.choice([s for s in SEATS if s[0] != claimed[0]])
    d = math.hypot(claimed[1] - actual[1], claimed[2] - actual[2])
    bucket = "lt1m" if d < 1 else "1to2.5m" if d < 2.5 else "2.5to5m" if d < 5 else "gt5m"
    scan(f"far_seat_{bucket}", claimed[0], seat_loc(room, actual[1], actual[2], rng, 0.12))
    s1 = rng.choice(SEATS)
    s2 = rng.choice([s for s in SEATS if math.hypot(s[1] - s1[1], s[2] - s1[2]) >= 3.0])
    here = seat_loc(room, s1[1], s1[2], rng, 0.08)
    scan("stack_first", s1[0], here)
    scan("stack_second", s2[0], dict(here))
    scan("off_campus", rng.choice(seat_ids), None, wifi=False)

    n_honest = CLASS_SIZE - len(ev)
    for _ in range(n_honest):
        sid, x, z = rng.choice(SEATS)
        u = rng.random()
        if u < 0.05:
            ev.append(("honest_mobile_data", sid, None, None, False)); continue
        kind = "honest_desk" if u < 0.62 else "honest_pocket" if u < 0.87 else "honest_bag"
        body = 0.0 if kind == "honest_desk" else abs(rng.gauss(4, 1.5)) if kind == "honest_pocket" else abs(rng.gauss(8, 2))
        scan(kind, sid, seat_loc(room, x, z, rng, 0.12), body=body)

    vecs = [e[2] for e in ev]
    seats = [e[1] for e in ev]
    offsets = ws.cohort_offsets(fp, vecs, seats)
    stats = {}
    zr_all, zs_all = [], []
    base_levels = []
    for name, claimed, vec, serving, campus in ev:
        base = 35 + (10 if campus else 0) + (30 if serving == room else 0)
        base_levels.append(base)
    out = {"events": len(ev)}
    sc = {}
    for pname in PROFILE_ORDER:
        prof = ws.PROFILES[pname]
        idx = [i for i, e in enumerate(ev) if e[2] is not None]
        flagged = ws.stacked_ids(fp, [(str(i), ev[i][1], ev[i][2]) for i in idx], prof.stack)
        for i, (name, claimed, vec, serving, campus) in enumerate(ev):
            a = ws.assess(fp, vec, claimed, offsets, prof, stacked=str(i) in flagged)
            row = sc.setdefault(name, {"n": 0, "base": [0, 0, 0], "prof": {p: [0, 0, 0] for p in PROFILE_ORDER}})
            if pname == PROFILE_ORDER[0]:
                row["n"] += 1
                row["base"]["HIGH OK REVIEW".split().index(level(base_levels[i]))] += 1
                if a["z_room"] is not None:
                    h = stats.setdefault((name, "room"), [0] * 49); h[min(48, int(a["z_room"] * 4))] += 1
                if a["z_seat"] is not None:
                    h = stats.setdefault((name, "seat"), [0] * 49); h[min(48, int(a["z_seat"] * 4))] += 1
            row["prof"][pname]["HIGH OK REVIEW".split().index(level(base_levels[i] + a["points"]))] += 1
    out["scen"] = sc
    out["hist"] = {f"{k[0]}|{k[1]}": v for k, v in stats.items()}
    # nearest-seat accuracy on a sample of honest phones with Wi-Fi
    if seed % 20 == 0:
        acc = {"n": 0, "exact": 0, "desk": 0, "within2m": 0, "err_sum": 0.0}
        for name, claimed, vec, serving, campus in ev:
            if name in ("honest_desk", "honest_pocket", "honest_bag") and vec is not None:
                got, _ = ws.nearest_seat(fp, vec, offsets)
                a_xy, b_xy = fp.seat_xy[claimed], fp.seat_xy[got]
                e = math.hypot(a_xy[0] - b_xy[0], a_xy[1] - b_xy[1])
                acc["n"] += 1; acc["exact"] += got == claimed
                acc["desk"] += got.rsplit("-S", 1)[0] == claimed.rsplit("-S", 1)[0]
                acc["within2m"] += e <= 2.0; acc["err_sum"] += e
        out["acc"] = acc
    return out


def merge(total, part):
    total["events"] += part["events"]
    for name, row in part["scen"].items():
        t = total["scen"].setdefault(name, {"n": 0, "base": [0, 0, 0], "prof": {p: [0, 0, 0] for p in PROFILE_ORDER}})
        t["n"] += row["n"]
        t["base"] = [a + b for a, b in zip(t["base"], row["base"])]
        for p in PROFILE_ORDER:
            t["prof"][p] = [a + b for a, b in zip(t["prof"][p], row["prof"][p])]
    for k, v in part["hist"].items():
        h = total["hist"].setdefault(k, [0] * 49)
        for i, c in enumerate(v):
            h[i] += c
    if "acc" in part:
        a = total["acc"]
        for k, v in part["acc"].items():
            a[k] += v


def pct(x, n):
    return f"{100 * x / n:5.1f}%" if n else "   n/a"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--classes", type=int, default=2000)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--workers", type=int, default=max(1, (mp.cpu_count() or 4) - 1))
    ap.add_argument("--out", default=str(ROOT / "docs/geomap/mechanism-results.json"))
    args = ap.parse_args()
    t0 = time.time()
    total = {"events": 0, "scen": {}, "hist": {}, "acc": {"n": 0, "exact": 0, "desk": 0, "within2m": 0, "err_sum": 0.0}}
    seeds = [args.seed * 10_000_000 + i for i in range(args.classes)]
    with mp.Pool(args.workers, initializer=_init) as pool:
        for k, part in enumerate(pool.imap_unordered(run_class, seeds, chunksize=50), 1):
            merge(total, part)
            if k % 5000 == 0:
                print(f"  {k} classes, {total['events']:,} scans, {time.time() - t0:.0f}s", flush=True)
    print(f"\n{total['events']:,} scans in {time.time() - t0:.0f}s ({args.classes} classes of {CLASS_SIZE})")
    order = ["honest_desk", "honest_pocket", "honest_bag", "honest_mobile_data", "neighbour_room", "corridor_open_door",
             "corridor_closed_door", "far_seat_lt1m", "far_seat_1to2.5m", "far_seat_2.5to5m", "far_seat_gt5m",
             "stack_first", "stack_second", "off_campus"]
    for pname in PROFILE_ORDER:
        print(f"\nOutcome with the {pname} profile (share of scans ending HIGH / OK / REVIEW). Baseline = today's evidence only.")
        print(f"{'scenario':<22}{'scans':>9} | baseline H/O/R            | with signal H/O/R")
        for name in order:
            r = total["scen"].get(name)
            if not r:
                continue
            n = r["n"]; b = r["base"]; p = r["prof"][pname]
            print(f"{name:<22}{n:>9,} | {pct(b[0], n)} {pct(b[1], n)} {pct(b[2], n)} | {pct(p[0], n)} {pct(p[1], n)} {pct(p[2], n)}")
    a = total["acc"]
    if a["n"]:
        print(f"\nWhere is an honest phone? ({a['n']:,} sampled): exact seat {pct(a['exact'], a['n'])}, same desk {pct(a['desk'], a['n'])},"
              f" within 2 m {pct(a['within2m'], a['n'])}, mean error {a['err_sum'] / a['n']:.1f} m")
    Path(args.out).write_text(json.dumps(total, indent=1))
    print(f"\nwrote {args.out}")


if __name__ == "__main__":
    main()
