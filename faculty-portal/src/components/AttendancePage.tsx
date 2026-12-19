"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, CheckCircle2, QrCode, Search } from "lucide-react";
import { presentCount } from "@/lib/format";
import { timeAgo } from "@/lib/offline-queue";
import { usePortalData } from "./FacultyPortalProvider";
import { usePortalUiActions, useRosterFilters } from "./PortalUiState";
import { AttendanceReviewPanel } from "./AttendanceReviewPanel";
import { QrPanel } from "./QrPanel";
import { RosterTable } from "./RosterTable";
import { Count, ErrorState, NetworkSkeleton, PageHead, Pill, silk as styles, SkeletonRows, StateBlock } from "./faculty/FacultyKit";

export type RosterView = "all" | "present" | "pending" | "attested";

export function AttendancePage() {
  const router = useRouter();
  const { roster, session, error, loading, refresh } = usePortalData();

  if (!session) {
    return (
      <>
        <PageHead title="Live attendance" lede="Start attendance from a scheduled class to show a signed, rotating QR code." />
        <section className={styles.card}>
          {loading ? <SkeletonRows rows={3} height="5rem" label="Checking for an active session" />
            : error ? <ErrorState title="Could not check for an active session" message={error} onRetry={() => void refresh()} />
              : <StateBlock icon={QrCode} title="No attendance session is open" text="Choose a class from your timetable, then start attendance when the room is ready." action={<button type="button" className={styles.btnPrimary} onClick={() => router.push("/classes")}><CalendarDays aria-hidden="true" />Open my classes</button>} />}
        </section>
      </>
    );
  }

  if (session.closed_at) {
    return (
      <>
        <PageHead title={session.course_name} lede={`${session.course_code}, section ${session.section_code}`} />
        <section className={styles.card}>
          <StateBlock
            icon={CheckCircle2}
            title={session.offline_pending_activation ? "Session ended on this device" : "Session closed"}
            text={session.offline_pending_activation ? "Queued, will send when online. The closure is saved on this device and will reconcile when you reconnect." : roster.length ? `${presentCount(roster)} of ${roster.length} students were marked present. Records has the latest count.` : "Open Records to review attendance."}
            action={<><button type="button" className={styles.btnPrimary} onClick={() => router.push("/records")}>View records</button><button type="button" className={styles.btn} onClick={() => router.push("/classes")}>Back to classes</button></>}
          />
        </section>
      </>
    );
  }

  return <LiveSession key={session.id} />;
}

function LiveSession() {
  const { roster, session, online, phase, loading, lastDataAt, queue } = usePortalData();
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 15_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [setNow]);
  const refreshing = loading || phase === "checking";
  const queuedForSession = session ? queue.filter((item) => item.sessionId === session.id).length : 0;
  const [attested, setAttested] = useState(false);
  if (!session) return null;
  const present = presentCount(roster);
  const attestedCount = roster.filter((student) => student.attendance_method === "FACULTY_ATTESTATION" && student.attendance_status === "PRESENT").length;
  const pending = roster.filter((student) => student.attendance_status !== "PRESENT" && (student.claim_state === "PROOF_READY" || student.claim_state === "AWAITING_PRESENCE")).length;
  return (
    <>
      <PageHead
        title={session.course_name}
        lede={`${session.course_code}, section ${session.section_code}. ${session.room ? `Room ${session.room}.` : "Room not assigned."}`}
        actions={<Pill tone="good" icon={QrCode}>{session.offline_pending_activation ? "Offline session open" : "Session open"}</Pill>}
      />
      <p className={styles.stamp} role="status" suppressHydrationWarning>
        Counters last updated {timeAgo(lastDataAt, now || (lastDataAt ?? 0))}.{!online ? " Offline: proofs will appear when the phones sync. The QR keeps rotating from the signed offline package." : ""}{queuedForSession ? ` ${queuedForSession} ${queuedForSession === 1 ? "action is" : "actions are"} queued, will send when online.` : ""}
      </p>
      <NetworkSkeleton busy={refreshing} className={styles.countsWrap}>
      <section className={styles.counts} aria-label="Session counters" aria-live="polite">
        <Count label="Present" value={roster.length ? `${present} of ${roster.length}` : "Waiting"} />
        <Count label="Not recorded" value={roster.length ? roster.length - present : "Waiting"} />
        <Count label="Waiting to sync" value={pending} hot={pending > 0} />
        <Count label="Faculty attested" value={attestedCount} />
      </section>
      </NetworkSkeleton>
      {session.offline_pending_activation ? null : <AttendanceReviewPanel sessionId={session.id} />}
      <div className={styles.liveGrid}>
        <div className={styles.qrSticky}><QrPanel /></div>
        <NetworkSkeleton busy={refreshing} className={styles.card}><section aria-labelledby="roster-heading" style={{ minWidth: 0 }}>
          <div className={styles.cardHead}>
            <div><h2 id="roster-heading" className={styles.cardTitle}>Student roster</h2><p className={styles.cardNote}>Updates as scans arrive. Attest a student only when their device cannot record attendance.</p></div>
          </div>
          <RosterControls attested={attested} setAttested={setAttested} />
          <RosterTable attestedOnly={attested} />
        </section></NetworkSkeleton>
      </div>
    </>
  );
}

function RosterControls({ attested, setAttested }: { attested: boolean; setAttested: (value: boolean) => void }) {
  const { roster } = usePortalData();
  const { rosterFilter, rosterQuery } = useRosterFilters();
  const { setRosterFilter, setRosterQuery } = usePortalUiActions();
  const present = presentCount(roster);
  const attestedCount = roster.filter((student) => student.attendance_method === "FACULTY_ATTESTATION" && student.attendance_status === "PRESENT").length;
  const chips: Array<{ id: RosterView; label: string; count: number }> = [
    { id: "all", label: "All", count: roster.length },
    { id: "present", label: "Present", count: present },
    { id: "pending", label: "Not recorded", count: roster.length - present },
    { id: "attested", label: "Attested", count: attestedCount },
  ];
  const current: RosterView = attested ? "attested" : rosterFilter;
  return (
    <div className={styles.rosterTools}>
      <div className={styles.searchBox}>
        <Search aria-hidden="true" />
        <input type="search" className={styles.input} value={rosterQuery} placeholder="Search by name or roll number" aria-label="Search roster by roll number or name" onChange={(event) => setRosterQuery(event.target.value)} />
      </div>
      <div className={styles.chips} role="group" aria-label="Roster filter">
        {chips.map((chip) => (
          <button key={chip.id} type="button" className={styles.chip} aria-pressed={current === chip.id} onClick={() => {
            if (chip.id === "attested") { setAttested(true); setRosterFilter("present"); } else { setAttested(false); setRosterFilter(chip.id); }
          }}>
            {chip.label}{chip.count > 0 && <span className={styles.chipCount}>{chip.count}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
