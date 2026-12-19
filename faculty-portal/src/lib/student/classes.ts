/** Turns the bootstrap data (which is cached for offline use) into what the home screen shows. */

export type Bootstrap = {
  server_time?: string;
  student: { id: string; roll_number: string; display_name: string; institutional_email?: string };
  courses: Array<{ id: string; code: string; name: string }>;
  course_offerings: Array<{ id: string; course_id: string }>;
  enrollments: Array<{ course_offering_id: string }>;
  timetable_entries?: Array<{ id: string; course_offering_id: string; day_of_week: number; start_time: string; end_time: string; room: string }>;
  attendance_sessions: Array<{ id: string; course_offering_id: string; scheduled_start: string; scheduled_end: string; state: string }>;
  attendance_records: Array<{ id: string; attendance_session_id: string; status: string; method: string | null; recorded_at: string }>;
  attendance_summaries: Array<{ course_id: string; course_code: string; course_name: string; total_classes: number; present: number; absent: number; percentage: number }>;
};

export type TodayClass = { id: string; courseCode: string; courseName: string; room: string; start: string; end: string; status: "now" | "next" | "later" | "done" };

function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** ISO weekday: Monday is 1, Sunday is 7. */
export function isoWeekday(date: Date): number { return date.getDay() === 0 ? 7 : date.getDay(); }

export function todaysClasses(boot: Bootstrap | null, now: Date): TodayClass[] {
  if (!boot?.timetable_entries) return [];
  const offerings = new Map(boot.course_offerings.map((o) => [o.id, o]));
  const courses = new Map(boot.courses.map((c) => [c.id, c]));
  const enrolled = new Set(boot.enrollments.map((e) => e.course_offering_id));
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const rows = boot.timetable_entries
    .filter((entry) => entry.day_of_week === isoWeekday(now) && enrolled.has(entry.course_offering_id))
    .sort((a, b) => minutesOf(a.start_time) - minutesOf(b.start_time));
  let nextMarked = false;
  return rows.map((entry) => {
    const course = courses.get(offerings.get(entry.course_offering_id)?.course_id ?? "");
    const start = minutesOf(entry.start_time);
    const end = minutesOf(entry.end_time);
    let status: TodayClass["status"] = "later";
    if (nowMinutes >= end) status = "done";
    else if (nowMinutes >= start) status = "now";
    else if (!nextMarked) { status = "next"; nextMarked = true; }
    return { id: entry.id, courseCode: course?.code ?? "Class", courseName: course?.name ?? "", room: entry.room, start: entry.start_time.slice(0, 5), end: entry.end_time.slice(0, 5), status };
  });
}

/** The room for a session, from the cached timetable (the QR itself carries no room). */
export function roomForSession(boot: Bootstrap | null, sessionId: string, at: Date): { room: string | null; courseLabel: string | null } {
  if (!boot) return { room: null, courseLabel: null };
  const session = boot.attendance_sessions.find((s) => s.id === sessionId);
  if (!session) return { room: null, courseLabel: null };
  const offering = boot.course_offerings.find((o) => o.id === session.course_offering_id);
  const course = boot.courses.find((c) => c.id === offering?.course_id);
  const entries = (boot.timetable_entries ?? []).filter((e) => e.course_offering_id === session.course_offering_id);
  const day = entries.find((e) => e.day_of_week === isoWeekday(at)) ?? entries[0];
  return { room: day?.room ?? null, courseLabel: course ? `${course.code} ${course.name}`.trim() : null };
}

export function overallPercentage(boot: Bootstrap | null): number | null {
  if (!boot || boot.attendance_summaries.length === 0) return null;
  const total = boot.attendance_summaries.reduce((sum, s) => sum + s.total_classes, 0);
  const present = boot.attendance_summaries.reduce((sum, s) => sum + s.present, 0);
  return total === 0 ? null : Math.round((present / total) * 1000) / 10;
}
