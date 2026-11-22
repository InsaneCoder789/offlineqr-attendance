import { describe, expect, it } from "vitest";
import {
  NOT_AVAILABLE, deviceStatusLabel, formatBytes, formatCount, formatDateTime, formatLatency, formatPercent,
  detailText, formatRelative, formatUptime, humanizeToken, initials, orNotAvailable, pageWindow, studentListQuery,
} from "./admin-format";

describe("admin formatting", () => {
  it("renders missing values as Not available", () => {
    expect(orNotAvailable(null)).toBe(NOT_AVAILABLE);
    expect(orNotAvailable("  ")).toBe(NOT_AVAILABLE);
    expect(orNotAvailable(0)).toBe("0");
    expect(formatCount(undefined)).toBe(NOT_AVAILABLE);
    expect(formatDateTime("not a date")).toBe(NOT_AVAILABLE);
    expect(formatPercent(null)).toBe(NOT_AVAILABLE);
  });

  it("formats bytes, uptime and latency", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 ** 3)).toBe("5 GB");
    expect(formatBytes(-1)).toBe(NOT_AVAILABLE);
    expect(formatUptime(42)).toBe("42 s");
    expect(formatUptime(3 * 3600 + 120)).toBe("3 h 2 min");
    expect(formatUptime(2 * 86400 + 5 * 3600)).toBe("2 d 5 h");
    expect(formatLatency(0.3)).toBe("Under 1 ms");
    expect(formatLatency(4.25)).toBe("4.3 ms");
    expect(formatLatency(120.4)).toBe("120 ms");
  });

  it("formats percentages and counts", () => {
    expect(formatPercent(86)).toBe("86%");
    expect(formatPercent(72.46)).toBe("72.5%");
    expect(formatCount(12500)).toBe("12,500");
  });

  it("formats relative times", () => {
    const now = new Date("2026-01-10T12:00:00Z");
    expect(formatRelative("2026-01-10T11:59:50Z", now)).toBe("Just now");
    expect(formatRelative("2026-01-10T11:30:00Z", now)).toBe("30 min ago");
    expect(formatRelative("2026-01-10T07:00:00Z", now)).toBe("5 h ago");
    expect(formatRelative("2026-01-09T10:00:00Z", now)).toBe("Yesterday");
    expect(formatRelative(null, now)).toBe(NOT_AVAILABLE);
  });

  it("humanizes tokens and device states", () => {
    expect(humanizeToken("FACULTY_ATTESTATION")).toBe("Faculty attestation");
    expect(deviceStatusLabel(null)).toBe("No device");
    expect(deviceStatusLabel("ACTIVE")).toBe("Active");
    expect(initials("Priya Das Mohanty")).toBe("PD");
  });

  it("builds student list queries without empty params", () => {
    expect(studentListQuery({ q: " 2105 ", section: "", device_status: "PENDING", limit: 50, offset: 0 })).toBe("?q=2105&device_status=PENDING&limit=50&offset=0");
    expect(studentListQuery({})).toBe("");
  });

  it("computes the visible page window", () => {
    expect(pageWindow(0, 0, 50)).toEqual({ from: 0, to: 0, page: 1, pages: 1 });
    expect(pageWindow(120, 50, 50)).toEqual({ from: 51, to: 100, page: 2, pages: 3 });
    expect(pageWindow(120, 100, 50)).toEqual({ from: 101, to: 120, page: 3, pages: 3 });
  });

  it("flattens audit metadata objects", () => {
    expect(detailText({ reason: "Lost phone", note: null, nested: { a: 1 } })).toBe("Reason: Lost phone");
    expect(detailText(null)).toBe("");
  });
});
