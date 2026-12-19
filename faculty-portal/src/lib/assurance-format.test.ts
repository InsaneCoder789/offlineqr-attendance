import { describe, expect, it } from "vitest";
import {
  anomalyDetailText, anomalyLabel,
  REQUIRABLE_KINDS, beaconStatus, dailyBars, describePolicy, estimateSpotCheck, formatExpiry, levelAccessibleLabel, levelShares, levelLabel, normalizeMac,
  normalizeSummary, severityLabel, severityTone, parsePolicy, plainReason, policyIsValid, samePolicy, summaryText, validateAccessPoint, validateNote, validatePolicy, validateSpotCheckPercent,
} from "./assurance-format";

describe("level labels", () => {
  it("uses sentence case and explains the level", () => {
    expect(levelLabel("HIGH")).toBe("High");
    expect(levelLabel("OK")).toBe("OK");
    expect(levelLabel("REVIEW")).toBe("Review");
    expect(levelLabel(null)).toBe("Not rated");
    expect(levelAccessibleLabel("REVIEW")).toMatch(/^Assurance Review\. .*check/);
    expect(levelAccessibleLabel(undefined)).toBe("Assurance not rated");
  });
});

describe("policy validation", () => {
  const good = { min_ok: 50, min_high: 70, require_kinds: ["PASSKEY_UV"] };
  it("accepts a sensible policy", () => expect(validatePolicy(good)).toEqual({}));
  it("requires min_ok to be lower than min_high", () => {
    expect(validatePolicy({ ...good, min_ok: 70 }).min_ok).toMatch(/lower/);
    expect(validatePolicy({ ...good, min_ok: 80 }).min_ok).toMatch(/lower/);
  });
  it("keeps both scores within 0 to 100", () => {
    expect(validatePolicy({ ...good, min_ok: -1 }).min_ok).toBeDefined();
    expect(validatePolicy({ ...good, min_high: 101 }).min_high).toBeDefined();
    expect(validatePolicy({ ...good, min_ok: 0, min_high: 100 })).toEqual({});
  });
  it("rejects blanks, decimals and text", () => {
    expect(validatePolicy({ ...good, min_ok: "" }).min_ok).toBeDefined();
    expect(validatePolicy({ ...good, min_ok: 5.5 }).min_ok).toBeDefined();
    expect(validatePolicy({ ...good, min_high: "abc" }).min_high).toBeDefined();
    expect(policyIsValid({ ...good, min_high: "70" })).toBe(true);
  });
  it("does not let the QR gate or anomalies be required", () => {
    expect(validatePolicy({ ...good, require_kinds: ["QR_EPOCH"] }).require_kinds).toMatch(/Live QR code/);
    expect(validatePolicy({ ...good, require_kinds: ["ANOMALY"] }).require_kinds).toBeDefined();
    expect(REQUIRABLE_KINDS).not.toContain("QR_EPOCH");
  });
  it("parses form text into a policy and compares policies", () => {
    const parsed = parsePolicy({ min_ok: "50", min_high: "70", require_kinds: ["SPOT_CHECK", "DEVICE_KEY"] });
    expect(parsed).toEqual({ min_ok: 50, min_high: 70, require_kinds: ["DEVICE_KEY", "SPOT_CHECK"] });
    expect(samePolicy(parsed, { min_ok: 50, min_high: 70, require_kinds: ["SPOT_CHECK", "DEVICE_KEY"] })).toBe(true);
    expect(samePolicy(parsed, { ...parsed, min_high: 71 })).toBe(false);
  });
  it("describes a policy in words", () => {
    expect(describePolicy({ min_ok: 50, min_high: 70, require_kinds: [] })).toBe("A score of 70 or more is High, 50 to 69 is OK, and below 50 needs review.");
    expect(describePolicy({ min_ok: 50, min_high: 70, require_kinds: ["WIFI_ASSOCIATION"] })).toMatch(/campus wi-fi in the room/);
  });
});

describe("summary", () => {
  it("normalizes list and map shapes and drops junk", () => {
    const a = normalizeSummary({ levels: { HIGH: 3, OK: "2", REVIEW: -4 }, by_kind: [{ kind: "ROOM_BEACON", count: 4 }, { kind: "DEVICE_KEY", count: 9 }, { count: 1 }], daily: [{ date: "2026-12-01", HIGH: 1, OK: 2, REVIEW: 3 }, { HIGH: 1 }], open_reviews: 5, open_anomalies: null });
    expect(a.levels).toEqual({ HIGH: 3, OK: 2, REVIEW: 0 });
    expect(a.by_kind.map((row) => row.kind)).toEqual(["DEVICE_KEY", "ROOM_BEACON"]);
    expect(a.daily).toHaveLength(1);
    expect(a.open_anomalies).toBe(0);
    expect(normalizeSummary({ by_kind: { PASSKEY_UV: 7 }, daily: [{ day: "d", levels: { HIGH: 2 } }] }).daily[0].HIGH).toBe(2);
    expect(normalizeSummary(null).levels).toEqual({ HIGH: 0, OK: 0, REVIEW: 0 });
  });
  it("reads the real by_kind shape and numeric severity", () => {
    const a = normalizeSummary({ by_kind: [{ kind: "ROOM_BEACON", verified: 5, failed: 2 }] });
    expect(a.by_kind).toEqual([{ kind: "ROOM_BEACON", count: 5 }]);
    expect(severityTone(3)).toBe("bad");
    expect(severityTone(2)).toBe("warn");
    expect(severityLabel(1)).toBe("Low");
  });
  it("makes percentages add up to 100", () => {
    for (const levels of [{ HIGH: 1, OK: 1, REVIEW: 1 }, { HIGH: 2, OK: 1, REVIEW: 0 }, { HIGH: 333, OK: 333, REVIEW: 334 }, { HIGH: 0, OK: 0, REVIEW: 7 }]) {
      const s = levelShares(levels);
      expect(s.HIGH + s.OK + s.REVIEW).toBe(100);
    }
    expect(levelShares({ HIGH: 0, OK: 0, REVIEW: 0 })).toEqual({ HIGH: 0, OK: 0, REVIEW: 0 });
  });
  it("writes a text alternative", () => {
    expect(summaryText({ HIGH: 0, OK: 0, REVIEW: 0 }, 7)).toBe("No attendance was recorded in the last 7 days.");
    expect(summaryText({ HIGH: 6, OK: 3, REVIEW: 1 }, 1)).toBe("Of 10 attendance records in the last day, 6 (60%) were High, 3 (30%) were OK and 1 (10%) need review.");
  });
  it("stacks daily bars to the tallest day", () => {
    const bars = dailyBars([{ date: "a", HIGH: 5, OK: 3, REVIEW: 2 }, { date: "b", HIGH: 1, OK: 0, REVIEW: 0 }], 100);
    expect(bars[0].segments.map((s) => s.height)).toEqual([50, 30, 20]);
    expect(bars[0].segments[2].y).toBe(0);
    expect(bars[1].segments[0].height).toBe(10);
    expect(dailyBars([{ date: "z", HIGH: 0, OK: 0, REVIEW: 0 }], 100)[0].segments.every((s) => s.height === 0)).toBe(true);
  });
});

describe("anomaly text", () => {
  it("reads object and string detail", () => {
    expect(anomalyDetailText({ summary: "Two students scanned together." , x: 1 })).toBe("Two students scanned together.");
    expect(anomalyDetailText("Plain")).toBe("Plain");
    expect(anomalyDetailText({})).toMatch(/No further detail/);
    expect(anomalyLabel("CO_SCAN")).toBe("Students scanning together");
    expect(anomalyLabel("CLASS_LOCK_SIGN_IN")).toBe("Sign-in refused during class");
    expect(anomalyLabel("NEW_KIND")).toBe("New kind");
  });
});

describe("reasons", () => {
  it("passes sentences through and softens bare codes", () => {
    expect(plainReason("No campus Wi-Fi record for this room.")).toBe("No campus Wi-Fi record for this room.");
    expect(plainReason("ROOM_BEACON")).toBe("Room beacon was missing or not verified");
    expect(plainReason("SOME_NEW_CODE")).toBe("Some new code");
  });
});

describe("network presence helpers", () => {
  it("normalizes access point addresses", () => {
    expect(normalizeMac("3C-22-FB-10-A4-9E")).toBe("3c:22:fb:10:a4:9e");
    expect(normalizeMac("3c22.fb10.a49e")).toBe("3c:22:fb:10:a4:9e");
    expect(normalizeMac("3c:22:fb")).toBeNull();
    expect(normalizeMac("zz:22:fb:10:a4:9e")).toBeNull();
  });
  it("validates an access point form", () => {
    expect(validateAccessPoint({ ap_mac: "", room: "", building: "", label: "" }, false)).toEqual({ ap_mac: expect.any(String), room: expect.any(String) });
    expect(validateAccessPoint({ ap_mac: "", room: "B-204", building: "", label: "" }, true)).toEqual({});
    expect(validateAccessPoint({ ap_mac: "3c:22:fb:10:a4:9e", room: "x".repeat(41), building: "", label: "" }, false).room).toMatch(/40/);
  });
  it("tells a working beacon from a quiet one", () => {
    const now = new Date("2026-12-12T10:00:00Z");
    expect(beaconStatus(null, now).state).toBe("never");
    expect(beaconStatus("2026-12-12T09:55:00Z", now).state).toBe("live");
    expect(beaconStatus("2026-12-12T09:40:00Z", now)).toMatchObject({ state: "quiet", tone: "warn" });
    expect(beaconStatus("garbage", now).state).toBe("never");
  });
});

describe("review notes and spot checks", () => {
  it("requires a short note", () => {
    expect(validateNote("")).toMatch(/at least 3/);
    expect(validateNote("  seen ")).toBeNull();
    expect(validateNote("", false)).toBeNull();
    expect(validateNote("x".repeat(501))).toMatch(/500/);
  });
  it("limits spot checks to 1 to 30 percent", () => {
    expect(validateSpotCheckPercent(10)).toBeNull();
    expect(validateSpotCheckPercent("30")).toBeNull();
    for (const bad of [0, 31, 2.5, "", "abc", -3]) expect(validateSpotCheckPercent(bad), String(bad)).not.toBeNull();
  });
  it("estimates how many students are picked", () => {
    expect(estimateSpotCheck(0, 10)).toBe(0);
    expect(estimateSpotCheck(60, 10)).toBe(6);
    expect(estimateSpotCheck(5, 1)).toBe(1);
    expect(estimateSpotCheck(3, 30)).toBe(1);
    expect(estimateSpotCheck(25, 10)).toBe(3);
  });
  it("describes expiry", () => {
    const now = new Date("2026-12-12T10:00:00Z");
    expect(formatExpiry("2026-12-12T10:05:00Z", now)).toMatch(/^5 minutes from now/);
    expect(formatExpiry("2026-12-12T10:01:00Z", now)).toMatch(/^1 minute from now/);
    expect(formatExpiry("2026-12-12T09:00:00Z", now)).toMatch(/^ended at/);
    expect(formatExpiry(null, now)).toBe("Not available");
  });
});
