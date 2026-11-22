"use client";

import { usePortalData } from "../FacultyPortalProvider";
import { AlertTriangle, Lock, RefreshCw, WifiOff } from "lucide-react";
import styles from "./admin-silk.module.css";

export function dateTime(value?: string | null) {
  return value ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "Not recorded";
}

/** False only once the connection has settled into the offline phase (not during the first ~6 s of checking). */
export function useOnline() {
  return usePortalData().phase !== "offline";
}

export function isForbidden(message: string | null) {
  return Boolean(message && /403|forbidden|not authori[sz]ed|administrator|permission/i.test(message));
}

/** Error / offline / forbidden state card with optional retry. */
export function StateCard({ kind, message, onRetry, busy }: { kind: "error" | "offline" | "forbidden"; message?: string | null; onRetry?: () => void; busy?: boolean }) {
  const Icon = kind === "forbidden" ? Lock : kind === "offline" ? WifiOff : AlertTriangle;
  const title = kind === "forbidden" ? "Administrator access required" : kind === "offline" ? "You are offline" : "Device records could not load";
  const text = kind === "forbidden" ? "Device governance is available to ICT administrators only." : kind === "offline" ? "Device governance needs a live connection. Reconnect and try again." : message ?? "Something went wrong while loading this view.";
  return (
    <div role="alert" className={`${styles.card} ${styles.stateRow}`}>
      <div className={styles.stateRowBody}>
        <span className={`${styles.chip} ${kind === "error" ? styles.chipBad : styles.chipWarn}`}><Icon aria-hidden="true" /></span>
        <div style={{ minWidth: 0 }}><strong className={styles.stateTitle} style={{ display: "block", margin: 0 }}>{title}</strong><p className={styles.stateText} style={{ marginTop: "0.25rem" }}>{text}</p></div>
      </div>
      {onRetry && kind !== "forbidden" ? <button type="button" className={styles.btn} disabled={busy} onClick={onRetry}><RefreshCw aria-hidden="true" className={busy ? styles.spin : undefined} />Try again</button> : null}
    </div>
  );
}
