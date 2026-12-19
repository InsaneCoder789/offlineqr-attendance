"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { classesToRecover, courseLog, dayLabel, groupByMonth, isBelow, THRESHOLD, type LogFilter } from "@/lib/student/attendance";
import { useStudent } from "./StudentProvider";
import { Bar, Ring } from "./AttendancePage";
import { Loading, useGuard } from "./StudentUi";
import s from "./student.module.css";

const FILTERS: Array<[LogFilter, string]> = [["all", "All"], ["present", "Present"], ["absent", "Absent"]];

export function CourseDetailPage() {
  const st = useStudent();
  const ok = useGuard({ session: true });
  const id = useSearchParams().get("id") ?? "";
  const [filter, setFilter] = useState<LogFilter>("all");
  if (!ok) return <Loading />;

  const summary = st.bootstrap?.attendance_summaries.find((c) => c.course_id === id);
  if (!summary) {
    return (
      <>
        <section className={s.emptyCard}>
          <h1 className={s.heading}>Course not found</h1>
          <p className={s.lead}>This course is not in the attendance saved on this phone. Sync and try again.</p>
        </section>
      </>
    );
  }
  const groups = groupByMonth(courseLog(st.bootstrap, id), filter);
  const below = isBelow(summary.percentage);
  const need = below ? classesToRecover(summary.present, summary.present + summary.absent) : null;

  return (
    <>
      <section className={s.overall}>
        <Ring percentage={summary.percentage} />
        <div className={s.overallText}>
          <p className={s.overallLabel}>{summary.course_code}</p>
          <h1 className={s.courseTitle}>{summary.course_name}</h1>
          <p className={s.small}>{summary.present} present, {summary.absent} absent</p>
        </div>
      </section>
      <Bar percentage={summary.percentage} />
      {below ? <p className={`${s.small} ${s.warnText}`}>Below {THRESHOLD}%{need ? `. Attend the next ${need} ${need === 1 ? "class" : "classes"} in a row to get back.` : "."}</p> : null}

      <section aria-labelledby="log-h" className={s.stack}>
        <h2 className={s.heading} id="log-h">Attendance log</h2>
        <div className={s.chips} role="group" aria-label="Filter the log">
          {FILTERS.map(([value, label]) => <button key={value} type="button" className={s.choice} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
        </div>
        {groups.length === 0 ? (
          <section className={s.emptyCard}>
            <h3 className={s.heading}>{filter === "all" ? "No classes logged" : "Nothing matches"}</h3>
            <p className={s.lead}>{filter === "all" ? "Classes appear here once they have been marked." : "Try another filter."}</p>
          </section>
        ) : groups.map((g) => (
          <div key={g.month} className={s.monthGroup}>
            <div className={s.monthHead}><h3>{g.month}</h3><span>{g.present} present, {g.absent} absent</span></div>
            <ul className={s.list}>
              {g.rows.map((r) => (
                <li key={r.id} className={s.listItem}>
                  <div className={s.itemMain}><div className={s.itemTitle}>{dayLabel(r.when)}</div></div>
                  <span className={`${s.chip} ${r.status === "PRESENT" ? "" : s.chipWarn}`}>{r.status === "PRESENT" ? "Present" : "Absent"}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </>
  );
}
