"""Pure detector tests: no database, deterministic synthetic data."""
from __future__ import annotations

import random
import unittest
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from backend.app.anomaly_service import (
    Observation,
    Scan,
    ScanParams,
    SessionInfo,
    choose_targets,
    detect_co_scan,
    detect_credential_churn,
    detect_impossible_room_change,
    detect_late_burst,
    detect_shared_egress_split,
    poisson_tail,
)

T0 = datetime(2026, 3, 2, 9, 0, 0, tzinfo=UTC)
P = ScanParams()


def sec(n: float) -> datetime:
    return T0 + timedelta(seconds=n)


def crowd_sessions(count: int, students: list[UUID], pair: tuple[UUID, UUID] | None, pair_sessions: int, seed: int = 7):
    """count sessions with scans spread over 15 minutes; the pair co-scans in the first pair_sessions of them."""
    rng = random.Random(seed)
    scans, sessions = [], {}
    for k in range(count):
        sid = uuid4()
        sessions[sid] = SessionInfo(sid, T0, T0 + timedelta(minutes=50))
        for student in students:
            if pair and student in pair:
                continue
            scans.append(Scan(sid, student, sec(rng.uniform(0, 900))))
        if pair:
            base = rng.uniform(100, 800)
            if k < pair_sessions:
                scans += [Scan(sid, pair[0], sec(base)), Scan(sid, pair[1], sec(base + 1.0))]
            else:
                scans += [Scan(sid, pair[0], sec(base)), Scan(sid, pair[1], sec(base + 120.0))]
    return scans, sessions


class CoScanTest(unittest.TestCase):
    def setUp(self) -> None:
        self.students = [uuid4() for _ in range(30)]
        self.pair = (self.students[0], self.students[1])

    def test_repeated_close_pair_is_flagged_once_with_plain_text(self) -> None:
        scans, sessions = crowd_sessions(6, self.students, self.pair, 6)
        found = detect_co_scan(scans, sessions, P, {})
        self.assertEqual(len(found), 1)
        f = found[0]
        self.assertEqual(set(f.student_ids), set(self.pair))
        self.assertEqual(f.kind, "CO_SCAN")
        self.assertEqual(f.data["shared_sessions"], 6)
        self.assertIn("within 3 seconds", f.summary)
        self.assertEqual(f.dedupe_key, f"CO_SCAN:{min(self.pair, key=str)}:{max(self.pair, key=str)}")

    def test_two_sessions_are_not_enough(self) -> None:
        scans, sessions = crowd_sessions(6, self.students, self.pair, 3)
        self.assertEqual(detect_co_scan(scans, sessions, P, {}), [])

    def test_low_rate_against_long_history_is_not_flagged(self) -> None:
        scans, sessions = crowd_sessions(12, self.students, self.pair, 4)  # 4 of 12 shared: rate 0.33 < 0.5
        self.assertEqual(detect_co_scan(scans, sessions, P, {}), [])

    def test_rush_at_the_door_is_ignored(self) -> None:
        pair = (uuid4(), uuid4())
        sessions, scans = {}, []
        for _ in range(6):
            sid = uuid4()
            sessions[sid] = SessionInfo(sid, T0, None)
            scans += [Scan(sid, s, sec(1 + 0.2 * i)) for i, s in enumerate(list(pair) + [uuid4() for _ in range(10)])]
            scans.append(Scan(sid, uuid4(), sec(600)))
        self.assertEqual(detect_co_scan(scans, sessions, P, {}), [])

    def test_rerun_gives_identical_keys(self) -> None:
        scans, sessions = crowd_sessions(6, self.students, self.pair, 6)
        a = [f.dedupe_key for f in detect_co_scan(scans, sessions, P, {})]
        b = [f.dedupe_key for f in detect_co_scan(list(reversed(scans)), sessions, P, {})]
        self.assertEqual(a, b)

    def test_poisson_tail_sanity(self) -> None:
        self.assertAlmostEqual(poisson_tail(0, 1.0), 1.0)
        self.assertAlmostEqual(poisson_tail(1, 1.0), 1 - 2.718281828 ** -1, places=6)
        self.assertLess(poisson_tail(6, 0.3), 1e-5)


class EgressSplitTest(unittest.TestCase):
    def obs(self, label: str, room: str, n: int, start: float = 0) -> list[Observation]:
        return [Observation(uuid4(), uuid4(), sec(start + i), room, label=label, source="NETWORK_EGRESS") for i in range(n)]

    def test_label_in_two_rooms_at_once(self) -> None:
        found = detect_shared_egress_split(self.obs("ap-a1", "R101", 5) + self.obs("ap-a1", "R202", 2, 10), P, {})
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0].severity, 1)
        self.assertEqual(len(found[0].student_ids), 2)  # the smaller room is reported
        self.assertIn("R101", found[0].summary)

    def test_same_room_or_far_apart_is_fine(self) -> None:
        self.assertEqual(detect_shared_egress_split(self.obs("ap-a1", "R101", 6), P, {}), [])
        apart = self.obs("ap-a1", "R101", 3) + self.obs("ap-a1", "R202", 3, 3600)
        self.assertEqual(detect_shared_egress_split(apart, P, {}), [])

    def test_campus_wide_label_and_single_stray_are_ignored(self) -> None:
        self.assertEqual(detect_shared_egress_split(self.obs("campus-nat", "R101", 3) + self.obs("campus-nat", "R202", 3), P, {}), [])
        self.assertEqual(detect_shared_egress_split(self.obs("ap-a1", "R101", 5) + self.obs("ap-a1", "R202", 1), P, {}), [])

    def test_one_finding_per_window_not_per_anchor(self) -> None:
        found = detect_shared_egress_split(self.obs("ap-a1", "R101", 8) + self.obs("ap-a1", "R202", 8), P, {})
        self.assertEqual(len(found), 1)


class RoomChangeTest(unittest.TestCase):
    def setUp(self) -> None:
        self.student = uuid4()
        self.s1, self.s2 = uuid4(), uuid4()
        self.sessions = {self.s1: SessionInfo(self.s1, T0, T0 + timedelta(hours=1)),
                         self.s2: SessionInfo(self.s2, T0, T0 + timedelta(hours=1))}

    def test_two_rooms_within_seconds(self) -> None:
        obs = [Observation(self.s1, self.student, sec(100), "R101", source="SCAN"),
               Observation(self.s2, self.student, sec(130), "R305")]
        found = detect_impossible_room_change(obs, self.sessions, P, {})
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0].severity, 2)
        self.assertIn("30 seconds", found[0].summary)

    def test_very_short_gap_is_severity_three(self) -> None:
        obs = [Observation(self.s1, self.student, sec(100), "R101"), Observation(self.s2, self.student, sec(110), "R305")]
        self.assertEqual(detect_impossible_room_change(obs, self.sessions, P, {})[0].severity, 3)

    def test_same_room_long_gap_or_outside_session_is_fine(self) -> None:
        same = [Observation(self.s1, self.student, sec(100), "R101"), Observation(self.s2, self.student, sec(110), "R101")]
        self.assertEqual(detect_impossible_room_change(same, self.sessions, P, {}), [])
        slow = [Observation(self.s1, self.student, sec(100), "R101"), Observation(self.s2, self.student, sec(400), "R305")]
        self.assertEqual(detect_impossible_room_change(slow, self.sessions, P, {}), [])
        outside = [Observation(self.s1, self.student, sec(100), "R101"),
                   Observation(self.s2, self.student, T0 + timedelta(hours=2), "R305")]
        self.assertEqual(detect_impossible_room_change(outside, self.sessions, P, {}), [])


class ChurnTest(unittest.TestCase):
    def test_threshold_and_dedupe_key(self) -> None:
        a, b, c = uuid4(), uuid4(), uuid4()
        found = detect_credential_churn({a: 3, b: 4, c: 7}, P, "2025-t1", {})
        self.assertEqual({f.student_ids[0] for f in found}, {b, c})
        sev = {f.student_ids[0]: f.severity for f in found}
        self.assertEqual((sev[b], sev[c]), (1, 2))
        self.assertTrue(all(f.dedupe_key.endswith(":2025-t1") for f in found))
        self.assertIn("7 devices or passkeys", [f for f in found if f.student_ids[0] == c][0].summary)


class LateBurstTest(unittest.TestCase):
    def session_scans(self, quiet: float, burst: int, others: int):
        sid = uuid4()
        scans = [Scan(sid, uuid4(), sec(i * 20)) for i in range(others)]  # steady trickle at the start
        start = others * 20 + quiet
        scans += [Scan(sid, uuid4(), sec(start + i * 0.05)) for i in range(burst)]
        return sid, scans

    def test_burst_after_gap_flagged(self) -> None:
        sid, scans = self.session_scans(600, 12, 8)
        found = detect_late_burst(scans, P)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0].session_id, sid)
        self.assertEqual(len(found[0].student_ids), 12)
        self.assertEqual(found[0].severity, 2)  # 12 of 20 is 60%
        self.assertIn("quiet minutes", found[0].summary)

    def test_burst_without_gap_or_too_small_or_small_share(self) -> None:
        self.assertEqual(detect_late_burst(self.session_scans(30, 12, 8)[1], P), [])
        self.assertEqual(detect_late_burst(self.session_scans(600, 5, 8)[1], P), [])
        self.assertEqual(detect_late_burst(self.session_scans(600, 8, 60)[1], P), [])

    def test_class_opening_rush_is_not_late_burst(self) -> None:
        sid = uuid4()
        scans = [Scan(sid, uuid4(), sec(i * 0.05)) for i in range(15)]
        self.assertEqual(detect_late_burst(scans, P), [])


class FairnessTest(unittest.TestCase):
    def test_selection_is_uniform_and_prefers_unpicked(self) -> None:
        rng = random.Random(42)
        students = list(range(10))
        counts = {s: 0 for s in students}
        trials = 4000
        for _ in range(trials):
            for s in choose_targets(students, set(), 3, rng):
                counts[s] += 1
        expected = trials * 3 / 10
        self.assertTrue(all(abs(c - expected) < expected * 0.1 for c in counts.values()), counts)
        picked = choose_targets(students, {0, 1, 2, 3, 4, 5}, 4, rng)
        self.assertEqual(set(picked), {6, 7, 8, 9})
        topped = choose_targets(students, {0, 1, 2, 3, 4, 5, 6, 7}, 4, rng)
        self.assertEqual(len(topped), 4)
        self.assertTrue({8, 9} <= set(topped))
        self.assertEqual(len(set(topped)), 4)


if __name__ == "__main__":
    unittest.main()
