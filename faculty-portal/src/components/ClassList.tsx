"use client";

import type { FacultyClass } from "@/api";
import { useRouter } from "next/navigation";
import { CalendarX2, DoorOpen, Layers3, Play, QrCode } from "lucide-react";
import { formatTime, stateLabel } from "@/lib/format";
import { usePortalData } from "./FacultyPortalProvider";
import { classStatus, Pill, silk as styles, SkeletonRows, StateBlock } from "./faculty/FacultyKit";

export function ClassList({ items }: { items: FacultyClass[] }) {
  const router = useRouter();
  const { session, start, loading } = usePortalData();

  if (items.length === 0 && loading) return <SkeletonRows rows={3} label="Loading classes" />;
  if (items.length === 0) return <StateBlock icon={CalendarX2} title="No classes scheduled today" text="Your synchronized teaching timetable will appear here." />;

  return (
    <ol className={styles.list}>
      {items.map((item, index) => {
        const isOther = Boolean(session && !session.closed_at && session.course_offering_id !== item.course_offering_id);
        const isThis = Boolean(session && !session.closed_at && session.course_offering_id === item.course_offering_id);
        const status = classStatus(stateLabel(item, session));
        return (
          <li className={styles.row} key={`${item.course_offering_id}:${item.start_time}:${item.end_time}:${index}`}>
            <div className={styles.rowTime}><strong>{formatTime(item.start_time)}</strong><span>{formatTime(item.end_time)}</span></div>
            <div className={styles.rowBody}>
              <div className={styles.rowHead}><h3 className={styles.rowTitle}>{item.course_name}</h3><Pill tone={status.tone}>{status.text}</Pill></div>
              <ul className={styles.meta}>
                <li><Layers3 aria-hidden="true" />{item.course_code}, section {item.section_code}</li>
                <li><DoorOpen aria-hidden="true" />{item.room ? `Room ${item.room}` : "Room not assigned"}</li>
              </ul>
            </div>
            <div className={styles.rowAction}>
              <button type="button" className={styles.btn} disabled={isOther} title={isOther ? "Close the active session first" : undefined} onClick={async () => {
                if (isThis || await start(item.course_offering_id)) router.push("/attendance");
              }}>
                {isThis ? <QrCode aria-hidden="true" /> : <Play aria-hidden="true" />}{isThis ? "Open live" : "Start"}
              </button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
