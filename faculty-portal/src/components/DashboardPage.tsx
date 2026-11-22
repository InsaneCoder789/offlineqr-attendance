"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, CalendarX2, Clock3, DoorOpen, Layers3, Play, QrCode, RefreshCw } from "lucide-react";
import type { FacultyClass } from "@/api";
import { formatTime, minutes, presentCount } from "@/lib/format";
import { usePortalData } from "./FacultyPortalProvider";
import { CourseGrid } from "./CourseGrid";
import { OfflineReadiness } from "./faculty/SyncDrawer";
import { Card, cx, ErrorState, NetworkSkeleton, OfflineState, PageHead, Pill, silk as styles, SkeletonRows, StateBlock } from "./faculty/FacultyKit";

const timeZone = process.env.NEXT_PUBLIC_INSTITUTION_TIMEZONE || "Asia/Kolkata";
const clock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" });
const dayLabel = new Intl.DateTimeFormat("en-IN", { timeZone, weekday: "long", day: "numeric", month: "long" });
const shortDay = new Intl.DateTimeFormat("en-IN", { timeZone, weekday: "short", day: "numeric", month: "short" });

function ClassMeta({ item }: { item: { course_code: string; section_code: string; room?: string | null } }) {
  return (
    <ul className={styles.meta}>
      <li><Layers3 aria-hidden="true" />{item.course_code}, section {item.section_code}</li>
      <li><DoorOpen aria-hidden="true" />{item.room ? `Room ${item.room}` : "Room not assigned"}</li>
    </ul>
  );
}

export function DashboardPage() {
  const router = useRouter();
  const {
    classes, facultyCourses, facultyIdentity, register, roster, session,
    sessionHistory, online, phase, packageFor, start, loading, error, refresh,
  } = usePortalData();
  const refreshing = loading || phase === "checking";
  const [now, setNow] = useState<Date | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const startInFlight = useRef(false);

  useEffect(() => {
    const update = () => setNow(new Date());
    const initial = window.setTimeout(update, 0);
    const interval = window.setInterval(update, 15_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, []);

  const active = session && !session.closed_at ? session : null;
  const sorted = [...classes].sort((a, b) => minutes(a.start_time) - minutes(b.start_time));
  const currentMinute = now ? minutes(clock.format(now)) : -1;
  const ongoing = now ? sorted.find((item) => minutes(item.start_time) <= currentMinute && currentMinute < minutes(item.end_time)) : undefined;
  const next = now ? sorted.find((item) => minutes(item.start_time) > currentMinute) : undefined;
  const focusClass = active ?? ongoing ?? next;
  const courseSize = focusClass ? facultyCourses.find((course) => course.course_offering_id === focusClass.course_offering_id)?.student_count : undefined;
  const focusUnavailableOffline = Boolean(!active && focusClass && !online && !packageFor(focusClass.course_offering_id).ready);
  const pastSessions = sessionHistory
    .filter((item) => item.state === "CLOSED")
    .sort((a, b) => Date.parse(b.scheduled_start) - Date.parse(a.scheduled_start));
  const closedToday = now ? pastSessions.filter((item) => dayKey.format(new Date(item.scheduled_start)) === dayKey.format(now)).length : null;
  const pending = roster.filter((student) => student.attendance_status !== "PRESENT" && student.claim_state === "PROOF_READY").length;
  const measured = register?.students.filter((student) => student.present + student.absent > 0) ?? [];
  const atRisk = measured.filter((student) => student.percentage < 75).sort((a, b) => a.percentage - b.percentage);
  const busy = loading || starting !== null;
  const hasSnapshot = Boolean(classes.length || facultyCourses.length || sessionHistory.length || active);
  const waiting = loading && !hasSnapshot;
  const unavailable = !hasSnapshot && !loading && Boolean(error || !online);

  async function openSession(item: FacultyClass) {
    if (startInFlight.current || loading || active || (!online && !packageFor(item.course_offering_id).ready)) return;
    startInFlight.current = true;
    setStarting(item.course_offering_id);
    try {
      if (await start(item.course_offering_id)) router.push("/attendance");
    } finally {
      startInFlight.current = false;
      setStarting(null);
    }
  }

  const startLabel = (item: FacultyClass) => starting === item.course_offering_id ? "Starting" : online ? "Start attendance" : "Start offline";

  return (
    <>
      <PageHead
        title="Dashboard"
        lede={<span suppressHydrationWarning>{now ? `${dayLabel.format(now)}. ` : ""}{facultyIdentity?.display_name ? `${facultyIdentity.display_name}, your` : "Your"} next class, today’s timetable and recent attendance.</span>}
        actions={<button type="button" className={styles.btn} disabled={loading || !online} onClick={() => void refresh()}><RefreshCw aria-hidden="true" className={loading ? styles.spin : undefined} />{loading ? "Refreshing" : "Refresh"}</button>}
      />

      {unavailable ? (
        <section className={styles.card}>{!online ? <OfflineState text="Today’s schedule has not been saved on this device yet. Reconnect to load it." /> : <ErrorState message={error ?? "The workspace could not load."} onRetry={() => void refresh()} busy={loading} />}</section>
      ) : (
        <div className={styles.split}>
          <div className={styles.stack}>
            <NetworkSkeleton busy={refreshing && hasSnapshot} className={styles.card}><section aria-labelledby="focus-heading">
              {waiting ? <SkeletonRows rows={2} height="4rem" label="Loading next class" /> : focusClass ? (
                <div className={styles.hero}>
                  <div className={styles.heroTop}>
                    <Pill tone={active || ongoing ? "good" : "neutral"} icon={active ? QrCode : Clock3}>
                      {active ? (active.offline_pending_activation ? "Offline session open" : "Attendance open") : ongoing ? "In progress" : "Next class"}
                    </Pill>
                    <span className={cx(styles.muted, styles.num)} style={{ fontSize: "0.875rem" }}>
                      {active
                        ? `${clock.format(new Date(active.scheduled_start))} to ${clock.format(new Date(active.scheduled_end))}`
                        : `${formatTime((ongoing ?? next)!.start_time)} to ${formatTime((ongoing ?? next)!.end_time)}`}
                    </span>
                  </div>
                  <div style={{ display: "grid", gap: "0.75rem", minWidth: 0 }}>
                    <h2 id="focus-heading" className={styles.heroTitle}>{focusClass.course_name}</h2>
                    <ClassMeta item={focusClass} />
                  </div>
                  <div className={styles.heroFoot}>
                    <p role="status">
                      {active
                        ? (roster.length ? `${presentCount(roster)} of ${roster.length} present. ${pending} ${pending === 1 ? "proof" : "proofs"} waiting to sync.` : "The roster will appear once the session synchronizes.")
                        : focusUnavailableOffline ? "This class is not prepared for offline attendance. Reconnect to start it."
                          : `${courseSize === undefined ? "" : `${courseSize} students enrolled. `}Attendance has not started.`}
                    </p>
                    {active ? (
                      <button type="button" className={cx(styles.btnPrimary, styles.btnWide)} onClick={() => router.push("/attendance")}><QrCode aria-hidden="true" />Open live attendance</button>
                    ) : !focusUnavailableOffline ? (
                      <button type="button" className={cx(styles.btnPrimary, styles.btnWide)} disabled={busy} onClick={() => void openSession(focusClass as FacultyClass)}><Play aria-hidden="true" />{startLabel(focusClass as FacultyClass)}</button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <StateBlock icon={CalendarX2} title={sorted.length ? "No more classes today" : "No classes scheduled today"} text={sorted.length ? "Today’s classes have finished. Review them in Records." : "Your synchronized timetable will appear here."} action={<Link href="/records" className={styles.btn}>Open records</Link>} />
              )}
            </section></NetworkSkeleton>

            <Card title="Offline readiness" note="Signed session credentials saved on this device let you run class with no internet." busy={refreshing && hasSnapshot}>
              <div className={styles.cardBody}><OfflineReadiness /></div>
            </Card>

            <Card title="Today’s timeline" note="Every class on your timetable for today." busy={refreshing && hasSnapshot} action={<Link href="/classes" className={styles.link}>My classes</Link>}>
              {waiting ? <SkeletonRows rows={3} label="Loading today’s classes" /> : sorted.length === 0 ? (
                <StateBlock icon={CalendarDays} title="Nothing scheduled" text="There are no classes on your timetable today." />
              ) : (
                <div className={styles.cardBody}>
                  <ol className={styles.list}>
                    {sorted.map((item, index) => {
                      const isActive = active?.course_offering_id === item.course_offering_id;
                      const ended = minutes(item.end_time) <= currentMinute;
                      const inProgress = minutes(item.start_time) <= currentMinute && !ended;
                      const needsPreparation = !online && !packageFor(item.course_offering_id).ready;
                      const status = isActive ? { t: "Attendance open", tone: "good" as const } : ended ? { t: "Finished", tone: "neutral" as const } : inProgress ? { t: "In progress", tone: "good" as const } : item === next ? { t: "Up next", tone: "neutral" as const } : { t: "Scheduled", tone: "neutral" as const };
                      return (
                        <li key={`${item.course_offering_id}:${item.start_time}:${index}`} className={styles.row} data-current={isActive || (!active && (inProgress || item === next))}>
                          <div className={styles.rowTime}><strong>{formatTime(item.start_time)}</strong><span>{formatTime(item.end_time)}</span></div>
                          <div className={styles.rowBody}>
                            <div className={styles.rowHead}><h3 className={styles.rowTitle}>{item.course_name}</h3><Pill tone={status.tone}>{status.t}</Pill></div>
                            <ClassMeta item={item} />
                          </div>
                          <div className={styles.rowAction}>
                            {isActive ? <Link className={styles.btnPrimary} href="/attendance">Open roster</Link>
                              : ended ? null
                                : active ? <span className={styles.rowNote}>Another session is open</span>
                                  : needsPreparation ? <span className={styles.rowNote}>Unavailable offline</span>
                                    : <button type="button" className={styles.btn} disabled={busy} onClick={() => void openSession(item)}>{startLabel(item)}</button>}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
            </Card>
          </div>

          <div className={styles.stack}>
            <Card title="Attendance review" busy={refreshing && hasSnapshot} note={register ? `Risk is measured on the ${register.course_code} register.` : "Open a register in Records to see attendance risk."}>
              <div className={styles.cardBody}>
                <dl className={styles.facts}>
                  <div className={styles.fact}><dt>Sessions closed today</dt><dd>{waiting ? "Loading" : closedToday ?? "Not available"}</dd></div>
                  <div className={styles.fact}><dt>Proofs waiting to sync</dt><dd>{active && roster.length ? pending : "No live session"}</dd></div>
                  <div className={styles.fact}><dt>Students below 75%</dt><dd>{measured.length ? atRisk.length : "Not measured"}</dd></div>
                </dl>
                {atRisk.length ? (
                  <ul className={styles.mini} style={{ marginTop: "0.5rem", borderTop: "1px solid var(--hairline)" }}>
                    {atRisk.slice(0, 5).map((student) => (
                      <li key={student.student_id} className={styles.miniItem}>
                        <div><span className={styles.clip} style={{ fontWeight: 650 }} title={student.display_name}>{student.display_name}</span><span className={styles.miniSub}>{student.roll_number}</span></div>
                        <Pill tone={student.percentage < 50 ? "bad" : "warn"}>{Math.round(student.percentage)}%</Pill>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </Card>

            <Card title="Recent sessions" busy={refreshing && hasSnapshot} note="The last sessions you closed." action={<Link href="/records" className={styles.link}>Records</Link>}>
              {waiting ? <SkeletonRows rows={3} height="3rem" label="Loading session history" /> : pastSessions.length ? (
                <div className={styles.cardBody}>
                  <ul className={styles.mini}>
                    {pastSessions.slice(0, 5).map((record) => (
                      <li key={record.id} className={styles.miniItem}>
                        <div><span className={styles.clip} style={{ fontWeight: 650 }}>{record.course_code}, section {record.section_code}</span><span className={styles.miniSub}>{shortDay.format(new Date(record.scheduled_start))}</span></div>
                        <span className={styles.num} style={{ fontWeight: 650, whiteSpace: "nowrap" }}>{record.present} of {record.expected}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : <StateBlock title="No closed sessions yet" text="Sessions appear here after you close them." />}
            </Card>
          </div>
        </div>
      )}

      {!unavailable ? (
        <Card title="Your courses" note={facultyCourses.length ? `${facultyCourses.length} assigned ${facultyCourses.length === 1 ? "course" : "courses"}.` : undefined} action={facultyCourses.length > 6 ? <Link href="/classes" className={styles.link}>All courses</Link> : undefined}>
          <div className={styles.cardBody}><CourseGrid limit={6} /></div>
        </Card>
      ) : null}
    </>
  );
}
