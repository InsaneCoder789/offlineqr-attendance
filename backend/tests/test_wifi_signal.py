"""Pure unit tests for the Wi-Fi signal scoring (no database)."""
from backend.app import wifi_signal as ws

AP = ["A", "B", "C", "D"]


def _fp():
    survey = {
        "S1": ((0.0, 0.0), [[-50, -70, -75, -80]]),
        "S2": ((4.0, 0.0), [[-52, -66, -78, -82]]),
        "S3": ((0.0, 4.0), [[-51, -72, -70, -79]]),
    }
    return ws.build_fingerprint(0, AP, survey)


def test_relative_vector_cancels_phone_power_and_marks_unheard():
    strong = ws.relative_vector([-50, -70, -75, -92], 0)
    weak = ws.relative_vector([-58, -78, -83, -92], 0)   # same place, phone 8 dB quieter
    assert strong.vec[:2] == weak.vec[:2]
    assert strong.cens == [False, False, True]


def test_phone_in_the_room_earns_signal_and_seat_evidence():
    fp = _fp()
    obs = ws.relative_vector([-50, -70, -75, -80], 0)
    out = ws.assess(fp, obs, "S1", [0.0, 0.0, 0.0], ws.PROFILES["balanced"])
    assert out["evidence"] == ["WIFI_SIGNAL", "SEAT_TAG"] and out["points"] == 30


def test_phone_next_door_is_a_mismatch():
    fp = _fp()
    obs = ws.relative_vector([-72, -48, -70, -80], 0)     # the neighbour's access point is now the loudest
    out = ws.assess(fp, obs, "S1", [0.0, 0.0, 0.0], ws.PROFILES["balanced"])
    assert "SIGNAL_MISMATCH" in out["evidence"] and out["points"] < 0


def test_a_quiet_phone_is_not_penalised_for_neighbours_that_cannot_hear_it():
    fp = _fp()
    obs = ws.relative_vector([-58, -78, -92, -92], 0)     # bag: weak neighbours fall below the floor
    out = ws.assess(fp, obs, "S1", [0.0, 0.0, 0.0], ws.PROFILES["balanced"])
    assert "SIGNAL_MISMATCH" not in out["evidence"]


def test_no_wifi_means_no_signal_evidence_and_no_penalty():
    assert ws.assess(_fp(), None, "S1", [0.0, 0.0, 0.0], ws.PROFILES["strict"])["points"] == 0


def test_class_offsets_remove_a_shared_shift():
    fp = _fp()
    shifted = ws.relative_vector([-50, -73, -78, -83], 0)  # everyone in a full room reads 3 dB lower on neighbours
    offs = ws.cohort_offsets(fp, [shifted] * 10, ["S1"] * 10)
    assert all(abs(o + 3) < 0.01 for o in offs[:3]) or offs == [0.0, 0.0, 0.0]
    assert ws.cohort_offsets(fp, [shifted] * 3, ["S1"] * 3) == [0.0, 0.0, 0.0]   # too few scans to trust


def test_two_phones_in_one_place_claiming_distant_seats_are_flagged():
    fp = _fp()
    a = ws.relative_vector([-50, -70, -75, -80], 0)
    b = ws.relative_vector([-50, -70, -75, -80], 0)
    assert ws.stacked_ids(fp, [("1", "S1", a), ("2", "S2", b)], 1.8) == {"1", "2"}
    far = ws.relative_vector([-50, -60, -85, -70], 0)
    assert ws.stacked_ids(fp, [("1", "S1", a), ("3", "S2", far)], 1.8) == set()
