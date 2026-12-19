"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, CloudOff, RefreshCw, Trash2 } from "lucide-react";
import { usePortalData } from "../FacultyPortalProvider";
import { describeKind, describeState, packageStatus, timeAgo } from "@/lib/offline-queue";
import { Drawer } from "./Drawer";
import { cx, Pill, silk as styles } from "./FacultyKit";

function useNow(active: boolean) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 15_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [active]);
  return now;
}

/** Offline package status for every class today plus a "Prepare now" action. */
export function OfflineReadiness({ compact = false }: { compact?: boolean }) {
  const { classes, offlinePackage, packageSavedAt, preparing, prepareOffline, online } = usePortalData();
  const now = useNow(true);
  if (classes.length === 0) return null;
  const rows = classes.map((item) => ({ item, ...packageStatus(offlinePackage, item.course_offering_id, now || 0) }));
  const ready = rows.filter((row) => row.ready).length;
  return (
    <div style={{ display: "grid", gap: "0.75rem" }}>
      <div className={styles.readyRow}>
        <span>{ready === rows.length ? "All of today’s classes are ready to run offline." : `${rows.length - ready} of ${rows.length} classes not prepared for offline use.`}</span>
        <button type="button" className={ready === rows.length ? styles.btn : styles.btnPrimary} disabled={preparing || !online} onClick={() => void prepareOffline()}>
          <RefreshCw aria-hidden="true" className={preparing ? styles.spin : undefined} />{preparing ? "Preparing" : ready === rows.length ? "Refresh package" : "Prepare now"}
        </button>
      </div>
      {!compact ? (
        <ul className={styles.queueList}>
          {rows.map(({ item, ready: isReady, validUntil }, index) => (
            <li key={`${item.course_offering_id}:${item.start_time}:${index}`} className={styles.readyClassRow}>
              <span>{item.course_code}, section {item.section_code}</span>
              <Pill tone={isReady ? "good" : "warn"} icon={isReady ? CheckCircle2 : CloudOff}>{isReady ? "Ready" : "Not prepared"}</Pill>
              {isReady && validUntil ? <span className={`${styles.stamp} ${styles.readyStamp}`}>Signed credentials valid until {new Intl.DateTimeFormat("en-IN", { timeStyle: "short" }).format(new Date(validUntil))}</span> : <span className={styles.readyStamp} aria-hidden="true" />}
            </li>
          ))}
        </ul>
      ) : null}
      <p className={styles.stamp}>{packageSavedAt ? `Package saved on this device ${timeAgo(packageSavedAt, now || packageSavedAt)}.` : "No package has been saved on this device yet."} {online ? "" : "Reconnect to prepare."}</p>
    </div>
  );
}

export function SyncDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { phase, queue, lastSync, lastDataAt, retryQueue, discardQueueItem, syncing } = usePortalData();
  const [confirming, setConfirming] = useState<string | null>(null);
  const now = useNow(open);
  const footer = (
    <button type="button" className={styles.btnPrimary} disabled={syncing || phase === "offline" || queue.length === 0} onClick={() => void retryQueue()}>
      <RefreshCw aria-hidden="true" className={syncing ? styles.spin : undefined} />{syncing ? "Sending" : "Retry now"}
    </button>
  );
  return (
    <Drawer open={open} onClose={() => { setConfirming(null); onClose(); }} title="Sync status" description="Attendance actions saved on this device and the offline package." footer={footer}>
      <section aria-label="Connection" style={{ display: "grid", gap: "0.5rem" }}>
        <Pill tone={phase === "online" ? "good" : "warn"}>{phase === "online" ? "Online" : phase === "checking" ? "Reconnecting" : "Offline"}</Pill>
        <p className={styles.stamp}>Last successful sync: {timeAgo(lastSync, now || (lastSync ?? 0))}.</p>
        <p className={styles.stamp}>Data last updated: {timeAgo(lastDataAt, now || (lastDataAt ?? 0))}.</p>
      </section>
      <section aria-label="Queued actions" style={{ display: "grid", gap: "0.75rem" }}>
        <h3 className={styles.cardTitle}>Queued actions</h3>
        {queue.length === 0 ? <p className={styles.stamp}>Nothing is waiting. Everything has been sent.</p> : (
          <ul className={styles.queueList}>
            {queue.map((item) => (
              <li key={item.id} className={styles.queueItem}>
                <strong>{describeKind(item.kind)}: {item.label}</strong>
                <span><Pill tone={item.state === "conflict" ? "bad" : item.state === "sending" ? "good" : "warn"}>{describeState(item)}</Pill></span>
                {item.lastError ? <p className={styles.queueNote}>{item.lastError}</p> : null}
                {item.attempts > 0 ? <p className={styles.stamp}>Tried {item.attempts} {item.attempts === 1 ? "time" : "times"}.</p> : null}
                {confirming === item.id ? (
                  <div role="alertdialog" aria-label="Confirm discard" className={styles.queueActions}>
                    <p className={styles.queueNote}>Discard this action? It will never be sent and cannot be recovered.</p>
                    <button type="button" className={styles.btnDanger} onClick={() => { discardQueueItem(item.id); setConfirming(null); }}><Trash2 aria-hidden="true" />Discard</button>
                    <button type="button" className={styles.btn} onClick={() => setConfirming(null)}>Keep</button>
                  </div>
                ) : (
                  <div className={styles.queueActions}>
                    <button type="button" className={styles.btn} disabled={syncing || phase === "offline" || item.state === "conflict"} onClick={() => void retryQueue()}>Retry now</button>
                    <button type="button" className={cx(styles.btn, styles.btnDanger)} onClick={() => setConfirming(item.id)}><Trash2 aria-hidden="true" />Discard</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Offline package" style={{ display: "grid", gap: "0.75rem" }}>
        <h3 className={styles.cardTitle}>Offline package</h3>
        <OfflineReadiness />
      </section>
    </Drawer>
  );
}
