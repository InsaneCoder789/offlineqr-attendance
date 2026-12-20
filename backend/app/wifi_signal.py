"""Wi-Fi signal evidence: does the signal pattern the campus access points heard from a phone fit the claimed room and seat?

Pure functions, no database and no network. The controller (Cisco Catalyst, Meraki) reports, for each scan, the signal level
(RSSI, dBm) at every access point that heard the phone. Each room has one access point, but its neighbours hear the phone too,
so a phone gives a vector of readings, not a single number.

Three ideas make this work with one access point per room:

* Relative readings. Subtracting the room access point's reading from every neighbour's cancels what differs between phones
  (transmit power, case, pocket or bag), so only where the phone is remains.
* A fingerprint per room. One walk with a survey phone records the relative vector at each seat. Those means, and their spread,
  say what "inside this room" and "at this seat" look like.
* Class offsets. People absorb signal, so a full room shifts every reading a little. The median shift over the class is removed
  before any phone is judged, so one phone is compared with its own classmates.

Signal can say which room and roughly which part of it. It cannot separate neighbouring seats (see docs/geomap/MECHANISM.md),
so the seat scan, not the signal, carries the one-phone-per-seat rule.
"""
from __future__ import annotations

import math
import statistics
from dataclasses import dataclass, field

FLOOR_DBM = -92.0           # an access point that does not hear the phone is treated as this level
HEARD_DBM = -90.0           # weakest reading a controller reports
NOISE_DB = 2.2              # per-access-point noise left after relative readings (orientation, fast fading)
SEAT_NOISE_DB = 2.4
MIN_COHORT = 8              # fewest scans in a class before class offsets are trusted


@dataclass(frozen=True)
class Profile:
    """Thresholds, in standard deviations. Points follow the assurance model (docs/web-presence/CONTRACT.md)."""
    name: str
    room_in: float      # at or below: the signal fits the room
    room_out: float     # at or above: the signal does not fit the room
    seat_ok: float      # at or below: the signal fits the claimed seat's area
    seat_out: float     # at or above: the signal clearly does not fit the claimed seat's area
    stack: float        # two phones at claimed seats 3 m or more apart, closer than this in signal: one place
    min_neighbours: int = 3


PROFILES = {
    "lenient": Profile("lenient", 3.0, 4.5, 2.5, 4.5, 1.5),
    "balanced": Profile("balanced", 2.5, 4.0, 2.0, 3.5, 1.8),
    "strict": Profile("strict", 2.0, 3.0, 1.5, 3.0, 2.2),
}
POINTS = {"WIFI_SIGNAL": 20, "SEAT_TAG": 10, "SIGNAL_MISMATCH": -30, "SEAT_MISMATCH": -15, "STACKED": -30}


@dataclass
class RoomFingerprint:
    room_index: int
    ap_ids: list[str]
    seat_means: dict[str, list[float]] = field(default_factory=dict)
    seat_xy: dict[str, tuple[float, float]] = field(default_factory=dict)
    room_mean: list[float] = field(default_factory=list)
    room_sigma: list[float] = field(default_factory=list)


def clip(value: float) -> float:
    return FLOOR_DBM if value is None or value < FLOOR_DBM else value


@dataclass(frozen=True)
class Observation:
    """Relative readings of one scan. `cens[j]` is true when neighbour j did not hear the phone: its value is then only an
    upper bound (a phone in a bag or pocket drops weak neighbours below the floor, which must not count as a mismatch)."""
    vec: list[float]
    cens: list[bool]


def relative_vector(readings: list[float], room_index: int) -> Observation:
    """Neighbour readings minus the room access point's reading. `readings` is indexed like the fingerprint's ap_ids."""
    own = clip(readings[room_index])
    vec, cens = [], []
    for i, v in enumerate(readings):
        if i != room_index:
            vec.append(clip(v) - own)
            cens.append(v is None or v <= FLOOR_DBM)
    return Observation(vec, cens)


def _residuals(mean: list[float], obs: Observation, offsets: list[float]) -> list[float]:
    out = []
    for j, m in enumerate(mean):
        r = obs.vec[j] - offsets[j] - m
        out.append(min(0.0, r) if obs.cens[j] else r)   # one-sided when the neighbour could not hear the phone
    return out


def build_fingerprint(room_index: int, ap_ids: list[str], survey: dict[str, tuple[tuple[float, float], list[list[float]]]]) -> RoomFingerprint:
    """`survey` maps seat id -> ((x, z) metres, list of reading lists taken there with the survey phone)."""
    fp = RoomFingerprint(room_index, list(ap_ids))
    for seat, (xy, samples) in survey.items():
        vecs = [relative_vector(s, room_index).vec for s in samples]
        fp.seat_means[seat] = [statistics.fmean(col) for col in zip(*vecs)]
        fp.seat_xy[seat] = xy
    cols = list(zip(*fp.seat_means.values()))
    fp.room_mean = [statistics.fmean(c) for c in cols]
    spatial = [statistics.pstdev(c) for c in cols]
    fp.room_sigma = [math.hypot(s, NOISE_DB) for s in spatial]
    return fp


def cohort_offsets(fp: RoomFingerprint, obss: list[Observation | None], seats: list[str]) -> list[float]:
    """Median shift, per neighbour, between what the class's phones read and what their claimed seats should read."""
    n = len(fp.room_mean)
    pairs = [(o, fp.seat_means[s]) for o, s in zip(obss, seats) if o is not None and s in fp.seat_means]
    if len(pairs) < MIN_COHORT:
        return [0.0] * n
    out = []
    for j in range(n):
        diffs = [o.vec[j] - m[j] for o, m in pairs if not o.cens[j]]
        out.append(statistics.median(diffs) if len(diffs) >= MIN_COHORT else 0.0)
    return out


def room_z(fp: RoomFingerprint, obs: Observation, offsets: list[float]) -> float:
    res = _residuals(fp.room_mean, obs, offsets)
    return math.sqrt(sum((r / sg) ** 2 for r, sg in zip(res, fp.room_sigma)) / len(res))


def seat_z(fp: RoomFingerprint, obs: Observation, seat: str, offsets: list[float]) -> float | None:
    mean = fp.seat_means.get(seat)
    if mean is None:
        return None
    res = _residuals(mean, obs, offsets)
    return math.sqrt(sum(r * r for r in res) / len(res)) / SEAT_NOISE_DB


def nearest_seat(fp: RoomFingerprint, obs: Observation, offsets: list[float]) -> tuple[str, float]:
    best, best_z = "", 1e9
    for seat, mean in fp.seat_means.items():
        res = _residuals(mean, obs, offsets)
        z = math.sqrt(sum(r * r for r in res) / len(res)) / SEAT_NOISE_DB
        if z < best_z:
            best, best_z = seat, z
    return best, best_z


def stacked_ids(fp: RoomFingerprint, items: list[tuple[str, str, Observation]], thresh: float, min_sep: float = 3.0) -> set[str]:
    """Scans whose claimed seats are far apart although their signal says one place. items: (scan id, seat id, vector)."""
    flagged: set[str] = set()
    n = len(items)
    limit = thresh * thresh
    for a in range(n):
        ida, sa, oa = items[a]
        va = oa.vec
        xa = fp.seat_xy.get(sa)
        if xa is None:
            continue
        for b in range(a + 1, n):
            idb, sb, ob = items[b]
            vb = ob.vec
            xb = fp.seat_xy.get(sb)
            if xb is None or math.hypot(xa[0] - xb[0], xa[1] - xb[1]) < min_sep:
                continue
            total, used, k = 0.0, 0, len(va)
            cap = limit * k
            for j in range(k):
                if oa.cens[j] or ob.cens[j]:
                    continue
                d = va[j] - vb[j]
                total += d * d
                used += 1
                if total > cap:
                    break
            else:
                if used >= 3 and total <= limit * used:
                    flagged.add(ida)
                    flagged.add(idb)
    return flagged


def assess(fp: RoomFingerprint, vec: Observation | None, seat: str | None, offsets: list[float], profile: Profile,
           stacked: bool = False) -> dict:
    """Evidence for one scan. Kinds are proposals; WIFI_SIGNAL and SEAT_TAG are not in the assurance model yet."""
    out = {"points": 0, "evidence": [], "z_room": None, "z_seat": None}
    if vec is None or all(vec.cens):
        return out
    zr = room_z(fp, vec, offsets)
    out["z_room"] = zr
    if zr <= profile.room_in:
        out["points"] += POINTS["WIFI_SIGNAL"]; out["evidence"].append("WIFI_SIGNAL")
    elif zr >= profile.room_out:
        out["points"] += POINTS["SIGNAL_MISMATCH"]; out["evidence"].append("SIGNAL_MISMATCH")
    if seat is not None:
        zs = seat_z(fp, vec, seat, offsets)
        out["z_seat"] = zs
        if zs is not None:
            if zs <= profile.seat_ok:
                out["points"] += POINTS["SEAT_TAG"]; out["evidence"].append("SEAT_TAG")
            elif zs >= profile.seat_out:
                out["points"] += POINTS["SEAT_MISMATCH"]; out["evidence"].append("SEAT_MISMATCH")
    if stacked:
        out["points"] += POINTS["STACKED"]; out["evidence"].append("STACKED")
    return out
