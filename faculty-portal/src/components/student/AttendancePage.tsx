"use client";

import Link from "next/link";
import { useState } from "react";
import { classesToRecover, isBelow, sortSummaries, THRESHOLD, totals, type SortMode } from "@/lib/student/attendance";
import { formatWhen } from "@/lib/student/copy";
import { useStudent } from "./StudentProvider";
import { ChevronIcon, Loading, useGuard } from "./StudentUi";
import s from "./student.module.css";

export function Ring({ percentage, size = 112 }: { percentage: number | null; size?: number }) {
  const value = percentage ?? 0;
  const r = 44;
  const c = 2 * Math.PI * r;
  const below = percentage !== null && isBelow(value);
  return (
    <svg className={s.ring} width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={percentage === null ? "No attendance yet" : `${Math.round(value)} percent attendance`}>
      <circle cx="50" cy="50" r={r} fill="none" stroke="#e3ece6" strokeWidth="9" />
      <circle cx="50" cy="50" r={r} fill="none" stroke={below ? "#c0701a" : "#0b7d44"} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(Math.min(100, value) / 100) * c} ${c}`} transform="rotate(-90 50 50)" />
      <text x="50" y="55" textAnchor="middle" className={s.ringText}>{percentage === null ? "none" : `${Math.round(value)}%`}</text>
    </svg>
  );
}

export function Bar({ percentage }: { percentage: number }) {
  return (
    <div className={s.bar} aria-hidden="true">
      <span className={`${s.barFill} ${isBelow(percentage) ? s.barLow : ""}`} style={{ width: `${Math.min(100, Math.max(0, percentage))}%` }} />
      <span className={s.barMark} style={{ left: `${THRESHOLD}%` }} />
    </div>
  );
}

export function AttendancePage() {
  const st = useStudent();
  const ok = useGuard({ session: true });
  const [sort, setSort] = useState<SortMode>("lowest");
  if (!ok) return <Loading />;

  const summaries = st.bootstrap?.attendance_summaries ?? [];
  const sum = totals(summaries);
  const list = sortSummaries(summaries, sort);
  const overallBelow = sum.percentage !== null && isBelow(sum.percentage);

  return (
    <>
      <header className={s.greetBlock}>
        <h1 className={s.greeting}>Attendance</h1>

      </header>

      {summaries.length === 0 ? (
        <section className={s.emptyCard}>
          <h2 className={s.heading}>No attendance records yet</h2>
          <p className={s.lead}>{st.bootstrap ? "Once a class has been marked, your attendance shows up here." : "Your attendance loads the first time you are online. It stays on this phone after that."}</p>
          {st.online && st.hasToken ? <button type="button" className={s.buttonQuiet} onClick={() => void st.syncNow(true).then(() => st.refresh())}>Sync now</button> : null}
        </section>
      ) : (
        <>
          <section className={s.overall} aria-label="Overall attendance">
            <Ring percentage={sum.percentage} />
            <div className={s.overallText}>

              <p className={s.overallCount}><span className={s.mono}>{sum.present}</span> of <span className={s.mono}>{sum.total}</span> classes</p>
              <p className={`${s.small} ${overallBelow ? s.warnText : ""}`}>{overallBelow ? `Below the ${THRESHOLD}% requirement.` : `${THRESHOLD}% required`}</p>
            </div>
          </section>

          <div className={s.row}>
            <h2 className={s.heading}>Courses</h2>
            <div className={s.toggle} role="group" aria-label="Sort courses">
              <button type="button" aria-pressed={sort === "lowest"} onClick={() => setSort("lowest")}>Lowest first</button>
              <button type="button" aria-pressed={sort === "alphabetical"} onClick={() => setSort("alphabetical")}>A to Z</button>
            </div>
          </div>

          <ul className={s.courseList}>
            {list.map((c) => {
              const below = isBelow(c.percentage);
              const need = below ? classesToRecover(c.present, c.present + c.absent) : null;
              return (
                <li key={c.course_id}>
                  <Link className={s.courseCard} href={`/student/attendance/course?id=${encodeURIComponent(c.course_id)}`}>
                    <div className={s.row}>
                      <div className={s.itemMain}>
                        <div className={s.itemTitle}>{c.course_name}</div>
                        <div className={s.itemSub}>{c.course_code}</div>
                      </div>
                      <span className={`${s.chip} ${below ? s.chipWarn : ""}`}>{Math.round(c.percentage)}%</span>
                    </div>
                    <Bar percentage={c.percentage} />
                    <div className={s.row}>
                      <span className={s.itemSub}>{c.present} present, {c.absent} absent</span>
                      <span className={s.chev}><ChevronIcon /></span>
                    </div>
                    {below ? <p className={`${s.small} ${s.warnText}`}>{need ? `Attend the next ${need} to reach ${THRESHOLD}%.` : `Below ${THRESHOLD}%.`}</p> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
          {st.bootstrapAt ? <p className={s.small}>Updated {formatWhen(st.bootstrapAt)}{!st.online ? ", shown from your last connection" : ""}.</p> : null}
        </>
      )}
    </>
  );
}
