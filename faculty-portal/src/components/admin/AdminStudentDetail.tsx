"use client";

import Link from "next/link";
import { useState } from "react";
import { Dialog as DrawerPrimitive } from "@base-ui/react/dialog";
import { KeyRound, RefreshCw, ShieldOff, X } from "lucide-react";
import { adminApi, type AdminStudentDetail as Detail } from "@/admin-api";
import { detailText, deviceStatusLabel, formatDateTime, formatPercent, formatRelative, humanizeToken, initials, orNotAvailable } from "@/lib/admin-format";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NetworkSkeleton, EmptyState, Fact, OfflineState, Pill, ResourceState, deviceTone, silk as styles, useAdminResource } from "./AdminKit";

type Action = "reset" | "revoke" | null;

function attendanceTone(status: string) {
  return status === "PRESENT" ? "good" : status === "ABSENT" ? "bad" : "neutral";
}

/** Right-side slide-over with one student's record. Full screen on phones. */
export function StudentDrawer({ roll, onClose }: { roll: string; onClose: () => void }) {
  return (
    <DrawerPrimitive.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DrawerPrimitive.Portal>
        <DrawerPrimitive.Backdrop className={styles.drawerBackdrop} />
        <DrawerPrimitive.Popup
          className={`${styles.tokens} ${styles.drawer}`}
          finalFocus={() => Array.from(document.querySelectorAll<HTMLElement>(`[data-roll="${CSS.escape(roll)}"]`)).find((node) => node.offsetParent !== null) ?? true}
        >
          <StudentDrawerBody key={roll} roll={roll} />
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Portal>
    </DrawerPrimitive.Root>
  );
}

function StudentDrawerBody({ roll }: { roll: string }) {
  const student = useAdminResource(() => adminApi.student(roll), roll);
  const [action, setAction] = useState<Action>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const data = student.data;

  function close() { setAction(null); setReason(""); setActionError(null); setTemporaryPassword(null); }

  async function confirm(current: Detail) {
    setBusy(true);
    setActionError(null);
    try {
      if (action === "reset") {
        const result = await adminApi.resetStudentPassword(current.roll_number);
        setTemporaryPassword(result.temporary_password);
      } else if (action === "revoke" && current.device) {
        await adminApi.revoke(current.device.id, reason.trim());
        setNotice("The device was revoked. The student must register a device again before marking attendance.");
        close();
      }
      student.reload();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "The action could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  const notFound = Boolean(student.error && /not found|STUDENT_NOT_FOUND|\(404\)/i.test(student.error));

  return (
    <>
      <header className={styles.drawerHead}>
        <span className={styles.bigAvatar} aria-hidden="true">{data ? initials(data.display_name) : "…"}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <DrawerPrimitive.Title className={`${styles.drawerTitle} ${styles.ellipsis}`} title={data?.display_name}>{data?.display_name ?? "Student"}</DrawerPrimitive.Title>
          <DrawerPrimitive.Description className={styles.drawerSub}>
            Roll <span className={styles.mono}>{roll}</span>{data ? <>, section {orNotAvailable(data.section_code)}</> : null}
          </DrawerPrimitive.Description>
        </div>
        <button type="button" className={styles.iconBtn} aria-label="Refresh student" disabled={student.loading || !student.online} onClick={student.reload}><RefreshCw aria-hidden="true" className={student.loading ? styles.spin : undefined} /></button>
        <DrawerPrimitive.Close className={styles.iconBtn} aria-label="Close student record"><X aria-hidden="true" /></DrawerPrimitive.Close>
      </header>

      <div className={styles.drawerBody}>
        {!data ? (
          notFound
            ? <EmptyState title="No student with this roll number" text={`No enrolled student has roll number ${roll}. Check the number or search the student list.`} />
            : <ResourceState resource={student} rows={6} />
        ) : (
          <NetworkSkeleton busy={student.refreshing} style={{ display: "grid", gap: "1.25rem" }}>
            {notice ? <div role="status" className={`${styles.banner} ${styles.bannerGood}`}>{notice}</div> : null}
            {student.error && student.online && !student.refreshing ? <div role="alert" className={styles.banner}>The last refresh failed: {student.error}</div> : null}

            <section className={styles.drawerSection} aria-labelledby="profile-heading">
              <h3 id="profile-heading" className={styles.drawerSectionTitle}>Profile</h3>
              <dl className={styles.facts}>
                <Fact label="Email" value={orNotAvailable(data.institutional_email)} />
                <Fact label="Courses" value={data.enrolled_courses} />
                <Fact label="Attendance" value={formatPercent(data.attendance_percentage)} />
                <Fact label="Last seen" value={formatDateTime(data.last_seen_at)} />
                <Fact label="Password" value={data.must_change_password ? "Temporary, must change" : "Set by student"} />
                <Fact label="Sign-in lock" value={data.locked_until ? `Locked until ${formatDateTime(data.locked_until)}` : "Not locked"} />
              </dl>
            </section>

            <section className={styles.drawerSection} aria-labelledby="device-heading">
              <div className={styles.health}><h3 id="device-heading" className={styles.drawerSectionTitle}>Device</h3><Pill tone={deviceTone(data.device?.status)}>{deviceStatusLabel(data.device?.status)}</Pill></div>
              {data.device ? (
                <dl className={styles.facts}>
                  <Fact label="Device" value={orNotAvailable(data.device.display_label)} />
                  <Fact label="Platform" value={humanizeToken(data.device.platform)} />
                  <Fact label="Registered" value={formatDateTime(data.device.registered_at)} />
                  <Fact label="Last verified" value={formatDateTime(data.device.last_verified_at)} />
                  <div className={`${styles.fact} ${styles.factStack}`}><dt>Key fingerprint</dt><dd className={styles.mono}>{orNotAvailable(data.device.key_fingerprint)}</dd></div>
                  <div className={styles.fact}><dt>Device record</dt><dd><Link className={styles.cellLink} href={`/admin/devices/${data.device.id}`}>Open in devices</Link></dd></div>
                </dl>
              ) : <p className={styles.cardNote}>This student has not registered a device yet.</p>}
            </section>

            <section className={styles.drawerSection} aria-labelledby="enrol-heading">
              <h3 id="enrol-heading" className={styles.drawerSectionTitle}>Courses and attendance</h3>
              {data.enrollments.length === 0 ? <p className={styles.cardNote}>Not enrolled in any course this term.</p> : (
                <ul className={styles.plainList}>
                  {data.enrollments.map((item) => (
                    <li key={`${item.course_code}-${item.section_code}`} className={styles.courseRow}>
                      <div className={styles.health}>
                        <span style={{ minWidth: 0 }}><span className={`${styles.strong} ${styles.ellipsis}`} title={item.course_name}>{item.course_name}</span><span className={`${styles.mono} ${styles.muted}`}>{item.course_code}, section {item.section_code}</span></span>
                        <span className={styles.strong}>{formatPercent(item.percentage)}</span>
                      </div>
                      {item.percentage !== null ? <div className={styles.bar} aria-hidden="true"><div className={styles.barFill} style={{ width: `${Math.max(0, Math.min(100, item.percentage))}%` }} /></div> : null}
                      <span className={styles.itemMeta}>{item.present} present, {item.absent} absent</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={styles.drawerSection} aria-labelledby="history-heading">
              <h3 id="history-heading" className={styles.drawerSectionTitle}>Device history</h3>
              {data.device_history.length === 0 ? <p className={styles.cardNote}>Registrations, replacements and revocations appear here.</p> : (
                <ol className={styles.timeline} style={{ padding: 0 }}>
                  {data.device_history.map((item, index) => (
                    <li key={`${item.at}-${index}`}>
                      <strong>{humanizeToken(item.event)}</strong>
                      <div className={styles.itemMeta}>{formatDateTime(item.at)}, by {humanizeToken(item.actor).toLowerCase()}</div>
                      {detailText(item.detail) ? <div className={styles.itemMeta}>{detailText(item.detail)}</div> : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className={styles.drawerSection} aria-labelledby="recent-heading">
              <h3 id="recent-heading" className={styles.drawerSectionTitle}>Recent attendance</h3>
              {data.recent_attendance.length === 0 ? <p className={styles.cardNote}>Sessions this student was expected at appear here.</p> : (
                <ul className={styles.plainList}>
                  {data.recent_attendance.map((item) => (
                    <li key={item.session_id} className={styles.health} style={{ padding: "0.625rem 0", borderTop: "1px solid var(--hairline)" }}>
                      <span style={{ minWidth: 0 }}><span className={`${styles.mono} ${styles.strong}`}>{item.course_code}</span><span className={styles.itemMeta} title={formatDateTime(item.scheduled_start)} style={{ display: "block" }}>{formatRelative(item.scheduled_start)}{item.method ? `, ${humanizeToken(item.method).toLowerCase()}` : ""}</span></span>
                      <Pill tone={attendanceTone(item.status)}>{humanizeToken(item.status)}</Pill>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </NetworkSkeleton>
        )}
      </div>

      <footer className={styles.drawerFoot}>
        <button type="button" className={styles.btn} disabled={!data || !student.online} onClick={() => setAction("reset")}><KeyRound aria-hidden="true" />Reset password</button>
        <button type="button" className={styles.btnDanger} disabled={!data || !student.online || !data.device || data.device.status === "REVOKED"} onClick={() => setAction("revoke")}><ShieldOff aria-hidden="true" />Revoke device</button>
      </footer>

      {data ? (
        <Dialog open={action !== null} onOpenChange={(open) => { if (!open && !busy) close(); }}>
          <DialogContent className={`${styles.tokens} ${styles.dialog}`}>
            <DialogHeader>
              <DialogTitle>{action === "reset" ? (temporaryPassword ? "Temporary password created" : "Reset this student's password?") : "Revoke this device?"}</DialogTitle>
              <DialogDescription>
                {action === "reset"
                  ? temporaryPassword ? "Share it with the student in person. They must choose a new password when they next sign in." : `${data.display_name} will be signed out and given a temporary password to change on next sign-in.`
                  : `${data.display_name} will no longer be able to mark attendance from ${orNotAvailable(data.device?.display_label)} until a new device is approved.`}
              </DialogDescription>
            </DialogHeader>
            {action === "reset" && temporaryPassword ? <p className={styles.secret} aria-label="Temporary password">{temporaryPassword}</p> : null}
            {action === "revoke" ? (
              <label className={styles.field}><span className={styles.label}>Reason for revoking</span>
                <textarea className={`${styles.input} ${styles.textarea}`} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="For example, the student reported the phone lost" />
                <span className={styles.cardNote}>Recorded in the device audit history.</span>
              </label>
            ) : null}
            {actionError ? <p role="alert" className={styles.errorText}>{actionError}</p> : null}
            <DialogFooter>
              {temporaryPassword ? <button type="button" className={styles.btnPrimary} onClick={close}>Done</button> : (
                <>
                  <button type="button" className={styles.btn} disabled={busy} onClick={close}>Cancel</button>
                  {action === "reset"
                    ? <button type="button" className={styles.btnPrimary} disabled={busy} onClick={() => void confirm(data)}>{busy ? "Resetting" : "Reset password"}</button>
                    : <button type="button" className={styles.btnDanger} disabled={busy || reason.trim().length < 3} onClick={() => void confirm(data)}>{busy ? "Revoking" : "Revoke device"}</button>}
                </>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
