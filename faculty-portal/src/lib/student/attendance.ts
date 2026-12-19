/** Attendance tab logic: totals, sorting, the 75 percent flag, and a course's log grouped by month. Pure functions. */
import type { Bootstrap } from "./classes";
import { MONTHS } from "./schedule";

export const THRESHOLD = 75;
export type Summary = Bootstrap["attendance_summaries"][number];
export type SortMode = "lowest" | "alphabetical";
export type LogFilter = "all" | "present" | "absent";
export type LogRow = { id: string; status: string; when: string; method: string | null };
export type LogGroup = { month: string; present: number; absent: number; rows: LogRow[] };

export function totals(list: Summary[]): { present: number; absent: number; total: number; percentage: number | null } {
  const present = list.reduce((s, c) => s + c.present, 0);
  const absent = list.reduce((s, c) => s + c.absent, 0);
  const total = present + absent;
  return { present, absent, total, percentage: total === 0 ? null : Math.round((present / total) * 1000) / 10 };
}

export function sortSummaries(list: Summary[], mode: SortMode): Summary[] {
  const copy = [...list];
  return mode === "lowest"
    ? copy.sort((a, b) => a.percentage - b.percentage || a.course_code.localeCompare(b.course_code))
    : copy.sort((a, b) => a.course_code.localeCompare(b.course_code));
}

export const isBelow = (percentage: number): boolean => percentage < THRESHOLD;

/** How many more classes in a row must be attended to reach 75 percent, or null when already there. */
export function classesToRecover(present: number, total: number): number | null {
  if (total === 0 || present / total >= THRESHOLD / 100) return null;
  return Math.ceil((THRESHOLD / 100 * total - present) / (1 - THRESHOLD / 100));
}

/** Institution time is IST, whatever the phone's own zone says. */
export function institutionMonth(iso: string): { key: string; label: string; ms: number } | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms + 5.5 * 3600_000);
  return { key: `${d.getUTCFullYear()}-${String(d.getUTCMonth()).padStart(2, "0")}`, label: `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`, ms };
}

export function courseLog(boot: Bootstrap | null, courseId: string): LogRow[] {
  if (!boot) return [];
  const offerings = new Set(boot.course_offerings.filter((o) => o.course_id === courseId).map((o) => o.id));
  const sessions = new Map(boot.attendance_sessions.map((s) => [s.id, s]));
  return boot.attendance_records
    .filter((r) => { const s = sessions.get(r.attendance_session_id); return s ? offerings.has(s.course_offering_id) : false; })
    .map((r) => ({ id: r.id, status: r.status, when: sessions.get(r.attendance_session_id)?.scheduled_start ?? r.recorded_at, method: r.method }))
    .sort((a, b) => Date.parse(b.when) - Date.parse(a.when));
}

export function groupByMonth(rows: LogRow[], filter: LogFilter): LogGroup[] {
  const groups = new Map<string, LogGroup>();
  for (const row of rows) {
    const month = institutionMonth(row.when);
    const key = month?.key ?? "unknown";
    const group = groups.get(key) ?? { month: month?.label ?? "Unknown date", present: 0, absent: 0, rows: [] };
    if (row.status === "PRESENT") group.present += 1; else group.absent += 1;
    groups.set(key, group);
    if (filter === "all" || (filter === "present" && row.status === "PRESENT") || (filter === "absent" && row.status !== "PRESENT")) group.rows.push(row);
  }
  return [...groups.values()].filter((g) => g.rows.length > 0);
}

export function dayLabel(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "Unknown date";
  const d = new Date(ms + 5.5 * 3600_000);
  const time = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)}, ${time}`;
}
