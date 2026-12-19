import { describe, expect, it } from "vitest";
import type { Bootstrap } from "./classes";
import { classesToRecover, courseLog, groupByMonth, isBelow, sortSummaries, totals } from "./attendance";
import { durationText, featured, nextClassDay, scheduleFor, stripDays } from "./schedule";

const boot: Bootstrap = {
  student: { id: "s", roll_number: "1", display_name: "Asha Rao" },
  courses: [{ id: "c1", code: "CS101", name: "Algorithms" }, { id: "c2", code: "MA102", name: "Calculus" }],
  course_offerings: [{ id: "o1", course_id: "c1" }, { id: "o2", course_id: "c2" }],
  enrollments: [{ course_offering_id: "o1" }, { course_offering_id: "o2" }],
  timetable_entries: [
    { id: "t1", course_offering_id: "o1", day_of_week: 1, start_time: "09:00:00", end_time: "10:00:00", room: "204" },
    { id: "t2", course_offering_id: "o2", day_of_week: 1, start_time: "11:00:00", end_time: "12:30:00", room: "310" },
    { id: "t3", course_offering_id: "o1", day_of_week: 3, start_time: "14:00:00", end_time: "15:00:00", room: "204" },
  ],
  attendance_sessions: [
    { id: "a", course_offering_id: "o1", scheduled_start: "2026-03-02T03:30:00Z", scheduled_end: "2026-03-02T04:30:00Z", state: "CLOSED" },
    { id: "b", course_offering_id: "o1", scheduled_start: "2026-03-09T03:30:00Z", scheduled_end: "2026-03-09T04:30:00Z", state: "CLOSED" },
    { id: "c", course_offering_id: "o2", scheduled_start: "2026-03-09T05:30:00Z", scheduled_end: "2026-03-09T07:00:00Z", state: "CLOSED" },
  ],
  attendance_records: [
    { id: "r1", attendance_session_id: "a", status: "PRESENT", method: "WEB_PASSKEY", recorded_at: "2026-03-02T03:40:00Z" },
    { id: "r2", attendance_session_id: "b", status: "ABSENT", method: null, recorded_at: "2026-03-09T04:40:00Z" },
    { id: "r3", attendance_session_id: "c", status: "PRESENT", method: null, recorded_at: "2026-03-09T05:40:00Z" },
  ],
  attendance_summaries: [
    { course_id: "c1", course_code: "CS101", course_name: "Algorithms", total_classes: 10, present: 6, absent: 4, percentage: 60 },
    { course_id: "c2", course_code: "MA102", course_name: "Calculus", total_classes: 10, present: 9, absent: 1, percentage: 90 },
  ],
};
const MONDAY = new Date(2026, 2, 9, 9, 30);

describe("timetable", () => {
  it("lists a day's classes in order and marks the phase", () => {
    const items = scheduleFor(boot, MONDAY, MONDAY);
    expect(items.map((i) => [i.courseCode, i.phase, i.length])).toEqual([["CS101", "now", 60], ["MA102", "upcoming", 90]]);
  });
  it("marks everything on an earlier day done and on a later day upcoming", () => {
    expect(scheduleFor(boot, new Date(2026, 2, 2), MONDAY).every((i) => i.phase === "done")).toBe(true);
    expect(scheduleFor(boot, new Date(2026, 2, 16), MONDAY).every((i) => i.phase === "upcoming")).toBe(true);
  });
  it("features the live class, then the next one", () => {
    expect(featured(scheduleFor(boot, MONDAY, MONDAY), MONDAY)).toMatchObject({ live: true, minutes: 30 });
    const later = new Date(2026, 2, 9, 10, 15);
    expect(featured(scheduleFor(boot, later, later), later)).toMatchObject({ live: false, minutes: 45, item: { courseCode: "MA102" } });
    const over = new Date(2026, 2, 9, 13, 0);
    expect(featured(scheduleFor(boot, over, over), over)).toBeNull();
  });
  it("finds the next day with classes, forwards and back", () => {
    expect(nextClassDay(boot, MONDAY, MONDAY)?.getDay()).toBe(3);
    expect(nextClassDay(boot, MONDAY, MONDAY, -1)?.getDay()).toBe(3);
    expect(nextClassDay({ ...boot, timetable_entries: [] }, MONDAY, MONDAY)).toBeNull();
  });
  it("formats durations and builds a seven day strip", () => {
    expect([durationText(45), durationText(60), durationText(95)]).toEqual(["45 min", "1 h", "1 h 35 min"]);
    expect(stripDays(MONDAY)).toHaveLength(7);
    expect(stripDays(MONDAY)[3].getDate()).toBe(9);
  });
});

describe("attendance", () => {
  it("totals across courses", () => {
    expect(totals(boot.attendance_summaries)).toEqual({ present: 15, absent: 5, total: 20, percentage: 75 });
    expect(totals([]).percentage).toBeNull();
  });
  it("sorts lowest first or alphabetically, and flags below 75", () => {
    expect(sortSummaries(boot.attendance_summaries, "lowest").map((c) => c.course_code)).toEqual(["CS101", "MA102"]);
    expect(isBelow(74.9)).toBe(true);
    expect(isBelow(75)).toBe(false);
  });
  it("says how many classes it takes to get back to 75", () => {
    expect(classesToRecover(6, 10)).toBe(6);
    expect(classesToRecover(9, 10)).toBeNull();
    expect(classesToRecover(0, 0)).toBeNull();
  });
  it("builds a course log newest first and groups it by month in institution time", () => {
    const log = courseLog(boot, "c1");
    expect(log.map((r) => r.id)).toEqual(["r2", "r1"]);
    const groups = groupByMonth(log, "all");
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ month: "March 2026", present: 1, absent: 1 });
    expect(groupByMonth(log, "absent")[0].rows.map((r) => r.id)).toEqual(["r2"]);
    expect(groupByMonth(log, "present")[0].rows.map((r) => r.id)).toEqual(["r1"]);
  });
});
