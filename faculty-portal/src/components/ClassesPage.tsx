"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarX2, CheckCircle2, DoorOpen, Layers3, Play, QrCode, RefreshCw, WifiOff } from "lucide-react";
import { formatTime, stateLabel } from "@/lib/format";
import { CourseGrid } from "./CourseGrid";
import { OfflineReadiness } from "./faculty/SyncDrawer";
import { usePortalData } from "./FacultyPortalProvider";
import { Banner, Card, classStatus, Count, cx, ErrorState, NetworkSkeleton, OfflineState, PageHead, Pill, silk as styles, SkeletonRows, StateBlock } from "./faculty/FacultyKit";

type Tab = "today" | "courses";

export function ClassesPage() {
  const router = useRouter();
  const { classes, facultyCourses, error, online, phase, packageFor, prepareOffline, preparing, refresh, session, start, loading } = usePortalData();
  const [tab, setTab] = useState<Tab>("today");
  const [starting, setStarting] = useState<string | null>(null);
  const startInFlight = useRef(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const ready = classes.filter((item) => packageFor(item.course_offering_id).ready).length;
  const sections = new Set(facultyCourses.map((item) => item.section_code)).size;
  const tabs: Array<{ id: Tab; label: string }> = [{ id: "today", label: "Today" }, { id: "courses", label: "Courses" }];

  async function startAttendance(offeringId: string) {
    if (startInFlight.current) return;
    startInFlight.current = true;
    setStarting(offeringId);
    try {
      if (await start(offeringId)) router.push("/attendance");
    } finally {
      startInFlight.current = false;
      setStarting(null);
    }
  }

  const onTabKey = (event: React.KeyboardEvent, index: number) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = (index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
    setTab(tabs[next].id);
    tabRefs.current[next]?.focus();
  };

  const nothingLoaded = classes.length === 0 && facultyCourses.length === 0;

  return (
    <>
      <PageHead
        title="My classes"
        lede="Start attendance from today’s timetable or open the register for any assigned course."
        actions={<button type="button" className={styles.btn} disabled={loading || !online} onClick={() => void refresh()}><RefreshCw aria-hidden="true" className={loading ? styles.spin : undefined} />{loading ? "Refreshing" : "Refresh"}</button>}
      />
      {error && !nothingLoaded ? <Banner tone="bad" title="Some class data is unavailable" action={<button type="button" className={styles.btn} onClick={() => void refresh()}>Try again</button>}>{error}</Banner> : null}

      <Card title="Offline readiness" note="Prepare before class so attendance can run without internet." busy={(loading || phase === "checking") && classes.length > 0}>
        <div className={styles.cardBody}><OfflineReadiness compact /></div>
      </Card>

      <section className={cx(styles.counts, styles.counts3)} aria-label="Summary">
        <Count label="Classes today" value={classes.length} detail={`${ready} ready for offline use`} />
        <Count label="Sections" value={sections} detail="Assigned to you" />
        <Count label="Courses" value={facultyCourses.length} detail="Open for attendance" />
      </section>

      <div className={styles.tabs} role="tablist" aria-label="Classes view">
        {tabs.map((item, index) => (
          <button key={item.id} ref={(node) => { tabRefs.current[index] = node; }} type="button" role="tab" id={`classes-tab-${item.id}`} aria-selected={tab === item.id} aria-controls={`classes-panel-${item.id}`} tabIndex={tab === item.id ? 0 : -1} className={styles.tabBtn} onClick={() => setTab(item.id)} onKeyDown={(event) => onTabKey(event, index)}>{item.label}</button>
        ))}
      </div>

      {tab === "today" ? (
        <section role="tabpanel" id="classes-panel-today" aria-labelledby="classes-tab-today" style={{ minWidth: 0 }}>
          {classes.length === 0 && loading ? <section className={styles.card}><SkeletonRows rows={3} height="5.5rem" label="Loading classes" /></section>
            : classes.length === 0 && !online ? <section className={styles.card}><OfflineState text="Today’s timetable is not saved on this device. Reconnect to load it." /></section>
              : classes.length === 0 && error ? <section className={styles.card}><ErrorState message={error} onRetry={() => void refresh()} busy={loading} /></section>
                : classes.length === 0 ? <section className={styles.card}><StateBlock icon={CalendarX2} title="No classes scheduled today" text="Your synchronized teaching timetable will appear here." /></section>
                  : (
                    <NetworkSkeleton busy={loading || phase === "checking"}><ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "1rem" }}>
                      {classes.map((item, index) => {
                        const live = Boolean(session && !session.closed_at && session.course_offering_id === item.course_offering_id);
                        const offlineSession = live && session?.offline_pending_activation;
                        const otherActive = Boolean(session && !session.closed_at && !live);
                        const status = classStatus(stateLabel(item, session));
                        return (
                          <li key={`${item.course_offering_id}:${item.start_time}:${item.end_time}:${index}`} className={cx(styles.card, styles.classCard)} data-live={live}>
                            <div className={styles.classTime}><strong>{formatTime(item.start_time)}</strong><span>{formatTime(item.end_time)}</span></div>
                            <div style={{ display: "grid", gap: "0.5rem", minWidth: 0 }}>
                              <div className={styles.rowHead}>
                                <h2 className={styles.rowTitle} style={{ fontSize: "1rem" }}>{item.course_name}</h2>
                                <Pill tone={status.tone} icon={live ? QrCode : undefined}>{offlineSession ? "Offline attendance" : status.text}</Pill>
                              </div>
                              <ul className={styles.meta}>
                                <li><Layers3 aria-hidden="true" />{item.course_code}, section {item.section_code}</li>
                                <li><DoorOpen aria-hidden="true" />{item.room ? `Room ${item.room}` : "Room not assigned"}</li>
                                {packageFor(item.course_offering_id).ready ? <li><CheckCircle2 aria-hidden="true" />Offline ready</li> : <li><WifiOff aria-hidden="true" />Not prepared for offline use{online ? <> <button type="button" className={styles.link} style={{ minHeight: "2.75rem" }} disabled={preparing} onClick={() => void prepareOffline()}>{preparing ? "Preparing" : "Prepare now"}</button></> : null}</li>}
                              </ul>
                            </div>
                            <button
                              type="button"
                              className={cx(live ? styles.btnPrimary : styles.btn, styles.btnWide)}
                              disabled={!live && (otherActive || starting !== null)}
                              title={otherActive ? "Close the active session first" : undefined}
                              onClick={() => live ? router.push("/attendance") : void startAttendance(item.course_offering_id)}
                            >
                              {live ? <QrCode aria-hidden="true" /> : <Play aria-hidden="true" />}
                              {live ? "Open live attendance" : starting === item.course_offering_id ? "Starting" : online ? "Start attendance" : "Start offline, queued"}
                            </button>
                          </li>
                        );
                      })}
                    </ol></NetworkSkeleton>
                  )}
        </section>
      ) : (
        <section role="tabpanel" id="classes-panel-courses" aria-labelledby="classes-tab-courses" style={{ minWidth: 0 }}>
          <Card label="Assigned courses"><div className={styles.cardBody} style={{ paddingTop: "1.25rem" }}><CourseGrid showActions /></div></Card>
        </section>
      )}
    </>
  );
}
