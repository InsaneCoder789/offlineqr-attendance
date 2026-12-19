/** Timetable logic for the Timetable tab: classes on any day, what is happening now, what is next. Pure functions. */
import { isoWeekday, type Bootstrap } from "./classes";

export type Phase = "done" | "now" | "upcoming";
export type ScheduleItem = {
  id: string; courseCode: string; courseName: string; room: string; start: string; end: string; length: number; phase: Phase;
};

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const WEEKDAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const minutesOf = (time: string): number => { const [h, m] = time.split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const sameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime();

export function scheduleFor(boot: Bootstrap | null, date: Date, now: Date): ScheduleItem[] {
  if (!boot?.timetable_entries) return [];
  const offerings = new Map(boot.course_offerings.map((o) => [o.id, o]));
  const courses = new Map(boot.courses.map((c) => [c.id, c]));
  const enrolled = new Set(boot.enrollments.map((e) => e.course_offering_id));
  const today = startOfDay(now).getTime();
  const day = startOfDay(date).getTime();
  const current = now.getHours() * 60 + now.getMinutes();
  return boot.timetable_entries
    .filter((e) => e.day_of_week === isoWeekday(date) && enrolled.has(e.course_offering_id))
    .sort((a, b) => minutesOf(a.start_time) - minutesOf(b.start_time))
    .map((e) => {
      const course = courses.get(offerings.get(e.course_offering_id)?.course_id ?? "");
      const start = minutesOf(e.start_time);
      const end = minutesOf(e.end_time);
      const phase: Phase = day < today ? "done" : day > today ? "upcoming" : current >= start && current <= end ? "now" : current < start ? "upcoming" : "done";
      return { id: e.id, courseCode: course?.code ?? "Class", courseName: course?.name ?? "", room: e.room, start: e.start_time.slice(0, 5), end: e.end_time.slice(0, 5), length: Math.max(0, end - start), phase };
    });
}

/** The first day after `from` that has a class, looking up to two weeks ahead. */
export function nextClassDay(boot: Bootstrap | null, from: Date, now: Date, direction: 1 | -1 = 1): Date | null {
  for (let i = 1; i <= 14; i += 1) {
    const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i * direction);
    if (scheduleFor(boot, day, now).length > 0) return day;
  }
  return null;
}

export const greeting = (now: Date): string => { const h = now.getHours(); return h >= 5 && h < 12 ? "Good morning" : h >= 12 && h < 17 ? "Good afternoon" : "Good evening"; };

export function durationText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  return m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** The item to feature: the class in progress, else the next one today. */
export function featured(items: ScheduleItem[], now: Date): { item: ScheduleItem; live: boolean; minutes: number } | null {
  const current = now.getHours() * 60 + now.getMinutes();
  const live = items.find((i) => i.phase === "now");
  if (live) return { item: live, live: true, minutes: Math.max(0, minutesOf(live.end) - current) };
  const next = items.find((i) => i.phase === "upcoming");
  return next ? { item: next, live: false, minutes: Math.max(0, minutesOf(next.start) - current) } : null;
}

/** Seven days with `anchor` in the middle, for the date strip. */
export function stripDays(anchor: Date): Date[] {
  return Array.from({ length: 7 }, (_, i) => new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + i - 3));
}

export const longDate = (d: Date): string => `${WEEKDAYS[isoWeekday(d) - 1]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
export const shortDate = (d: Date): string => `${WEEKDAYS_SHORT[isoWeekday(d) - 1]} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
