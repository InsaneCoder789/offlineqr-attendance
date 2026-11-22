"use client";

import { useRouter } from "next/navigation";
import { BookOpen, ClipboardList, Play, Users } from "lucide-react";
import { compactSchedule } from "@/lib/format";
import { usePortalData } from "./FacultyPortalProvider";
import { ErrorState, silk as styles, SkeletonRows, StateBlock } from "./faculty/FacultyKit";

export function CourseGrid({ showActions = false, limit }: { showActions?: boolean; limit?: number }) {
  const router = useRouter();
  const { facultyCourses, refreshRegister, start, loading, error, refresh, session } = usePortalData();

  if (facultyCourses.length === 0 && loading) return <SkeletonRows rows={3} height="7rem" label="Loading courses" />;
  if (facultyCourses.length === 0 && error) return <ErrorState message={error} onRetry={() => void refresh()} busy={loading} />;
  if (facultyCourses.length === 0) {
    return <StateBlock icon={BookOpen} title="No assigned courses" text="Course assignments appear after the next successful synchronization." />;
  }

  const courses = typeof limit === "number" ? facultyCourses.slice(0, limit) : facultyCourses;
  const sessionOpen = Boolean(session && !session.closed_at);

  return (
    <ul className={styles.courses} style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {courses.map((course, index) => (
        <li key={`${course.course_offering_id}:${course.section_code}:${index}`} className={styles.course}>
          <div style={{ minWidth: 0 }}>
            <p className={styles.courseCode}>{course.course_code}, section {course.section_code}</p>
            <h3 className={styles.courseName} style={{ marginTop: "0.25rem" }}>{course.course_name}</h3>
          </div>
          {course.schedule_summary ? <p className={styles.courseText}>{compactSchedule(course.schedule_summary)}</p> : null}
          <div className={styles.courseFoot}>
            <span className={styles.muted} style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem", fontSize: "0.8125rem", fontWeight: 600 }}><Users size={14} aria-hidden="true" />{course.student_count} students</span>
            <div className={styles.courseActions}>
              <button type="button" className={styles.btn} onClick={() => {
                router.push("/records");
                void refreshRegister(course.course_offering_id);
              }}><ClipboardList aria-hidden="true" />Register</button>
              {showActions ? (
                <button type="button" className={styles.btnPrimary} title={sessionOpen ? "Close the active session first" : undefined} onClick={async () => {
                  if (await start(course.course_offering_id)) router.push("/attendance");
                }}><Play aria-hidden="true" />Start</button>
              ) : null}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
