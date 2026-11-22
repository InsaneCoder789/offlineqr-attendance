import type { FacultyClass, FacultyIdentity, FacultySession, RosterStudent } from "../api";

export function presentCount(roster: RosterStudent[]): number {
  return roster.filter((student) => student.attendance_status === "PRESENT").length;
}

export function rosterStatus(student: RosterStudent): { label: string; tone: "success" | "warning" | "neutral" | "error" } {
  if (student.attendance_status === "PRESENT") {
    return {
      label: student.attendance_method === "FACULTY_ATTESTATION" ? "Faculty attested" : "Server verified",
      tone: "success",
    };
  }
  if (student.claim_state === "CONSUMED") return { label: "Verified proof", tone: "success" };
  if (student.claim_state === "PROOF_READY") return { label: "Sync pending", tone: "warning" };
  if (student.claim_state === "AWAITING_PRESENCE") return { label: "Claim captured", tone: "warning" };
  return { label: "Not recorded", tone: "neutral" };
}

export function minutes(value: string): number {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

export function dayPart(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

export function isSameDay(first: Date, second: Date): boolean {
  return first.getFullYear() === second.getFullYear() &&
    first.getMonth() === second.getMonth() &&
    first.getDate() === second.getDate();
}

export function stateLabel(item: FacultyClass, session: FacultySession | null): string {
  if (session?.course_offering_id === item.course_offering_id && !session.closed_at) return "Attendance Active";
  const current = new Date().getHours() * 60 + new Date().getMinutes();
  if (current > minutes(item.end_time)) return "Completed";
  if (current >= minutes(item.start_time) && current <= minutes(item.end_time)) return "Now";
  return item.offline_ready ? "Ready" : "Scheduled";
}

export function stateClass(item: FacultyClass, session: FacultySession | null): string {
  if (session?.course_offering_id === item.course_offering_id && !session.closed_at) return "success";
  const current = new Date().getHours() * 60 + new Date().getMinutes();
  if (current > minutes(item.end_time)) return "neutral";
  if (current >= minutes(item.start_time) && current <= minutes(item.end_time)) return "success";
  return item.offline_ready ? "neutral" : "warning";
}

export function formatTime(value: string): string {
  return value.slice(0, 5);
}

export function dateLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date);
}

export function titleCase(value: string): string {
  return value.toLowerCase().replace(/\b\w/g, (match) => match.toUpperCase());
}

export function facultyInitials(faculty: FacultyIdentity | null): string {
  const name = faculty?.display_name.trim();
  if (!name) return "FC";
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "FC";
}

export function titleFor(pathname: string): string {
  if (pathname.startsWith("/classes")) return "My Classes";
  if (pathname.startsWith("/attendance")) return "Live Attendance";
  if (pathname.startsWith("/records")) return "Attendance Records";
  if (pathname.startsWith("/settings")) return "Settings";
  return "Preview";
}


const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Turns "Fri 09:00-10:00, Mon 09:00-10:00, ..." into "Mon, Fri 09:00–10:00" grouped by time, with day ranges and "Every day". */
export function compactSchedule(summary: string): string {
  const groups = new Map<string, Set<number>>();
  for (const part of summary.split(",")) {
    const match = part.trim().match(/^([A-Za-z]{3})\s+(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})$/);
    if (!match) return summary;
    const day = WEEK.indexOf(match[1]);
    if (day < 0) return summary;
    const range = `${match[2]}–${match[3]}`;
    if (!groups.has(range)) groups.set(range, new Set());
    groups.get(range)!.add(day);
  }
  const dayText = (days: Set<number>) => {
    const sorted = [...days].sort((a, b) => a - b);
    if (sorted.length === 7) return "Every day";
    const runs: string[] = [];
    for (let i = 0; i < sorted.length;) {
      let j = i;
      while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
      runs.push(j - i >= 2 ? `${WEEK[sorted[i]]}–${WEEK[sorted[j]]}` : sorted.slice(i, j + 1).map((d) => WEEK[d]).join(", "));
      i = j + 1;
    }
    return runs.join(", ");
  };
  return [...groups.entries()].map(([range, days]) => `${dayText(days)} ${range}`).join(" and ");
}
