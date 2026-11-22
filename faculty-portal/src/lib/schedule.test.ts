import { describe, expect, it } from "vitest";
import { compactSchedule } from "./format";

describe("compactSchedule", () => {
  it("collapses a full week of the same slot into Every day", () => {
    const week = ["Fri", "Mon", "Sat", "Sun", "Thu", "Tue", "Wed"].map((d) => `${d} 00:00-23:59`).join(", ");
    expect(compactSchedule(week)).toBe("Every day 00:00–23:59");
  });
  it("groups days that share a time and keeps separate slots", () => {
    expect(compactSchedule("Mon 09:00-09:50, Tue 09:00-09:50, Wed 09:00-09:50, Fri 14:00-15:00")).toBe("Mon–Wed 09:00–09:50 and Fri 14:00–15:00");
  });
  it("leaves unrecognised text untouched", () => {
    expect(compactSchedule("By arrangement")).toBe("By arrangement");
  });
});
