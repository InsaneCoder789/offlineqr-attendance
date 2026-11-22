"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Inbox, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { connectionCopy, type ConnectionPhase } from "@/lib/connection";
import { useOnline } from "./AdminStates";
import { usePortalData } from "../FacultyPortalProvider";
import { formatClock } from "@/lib/admin-format";
import { lastResponseStale } from "@/admin-api";
import styles from "./admin-silk.module.css";

export { styles as silk };

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(" ");
}

export type Resource<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  updatedAt: Date | null;
  online: boolean;
  /** True while a refresh is in flight over data already on screen, or the connection is being re-checked. */
  refreshing: boolean;
  reload: () => void;
};

/** Loads admin data, re-runs when `key` changes, and optionally polls while the tab is visible and online. */
export function useAdminResource<T>(loader: () => Promise<T>, key: string, intervalMs?: number): Resource<T> {
  const online = useOnline();
  const { phase } = usePortalData();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const loaderRef = useRef(loader);
  const inFlight = useRef(false);
  useEffect(() => { loaderRef.current = loader; });

  const run = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const next = await loaderRef.current();
      setData(next);
      setError(null);
      if (!lastResponseStale) setUpdatedAt(new Date());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request could not be completed.");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => { void run(); }, [run, key]);

  useEffect(() => {
    if (!intervalMs || !online) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void run(); }, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs, online, run]);

  return { data, error, loading, updatedAt, online, refreshing: data !== null && (loading || phase === "checking"), reload: () => void run() };
}

export function PageHead({ title, lede, actions }: { title: string; lede?: string; actions?: React.ReactNode }) {
  return (
    <header className={styles.head}>
      <div style={{ minWidth: 0 }}>
        <h1 className={styles.title}>{title}</h1>
        {lede ? <p className={styles.lede}>{lede}</p> : null}
      </div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </header>
  );
}

export function RefreshControl({ resource, label = "Refresh" }: { resource: Pick<Resource<unknown>, "loading" | "updatedAt" | "reload" | "online">; label?: string }) {
  return (
    <>
      <span className={styles.updated} aria-live="polite">{resource.updatedAt ? `Updated ${formatClock(resource.updatedAt)}` : "Not updated yet"}</span>
      <button type="button" className={styles.btn} disabled={resource.loading || !resource.online} onClick={resource.reload}>
        <RefreshCw aria-hidden="true" className={resource.loading ? styles.spin : undefined} />{resource.loading ? "Refreshing" : label}
      </button>
    </>
  );
}

export function SkeletonRows({ rows = 5, height = "3.25rem", label = "Loading" }: { rows?: number; height?: string; label?: string }) {
  return (
    <div role="status" aria-busy="true" style={{ display: "grid", gap: "0.625rem", padding: "1rem 1.25rem" }}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => <div key={index} className={styles.skeleton} style={{ height }} />)}
    </div>
  );
}

export function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className={styles.state}>
      <span className={styles.stateIcon}><Inbox aria-hidden="true" /></span>
      <h3 className={styles.stateTitle}>{title}</h3>
      <p className={styles.stateText}>{text}</p>
    </div>
  );
}

export function ErrorState({ message, onRetry, busy }: { message: string; onRetry: () => void; busy?: boolean }) {
  return (
    <div role="alert" className={styles.state}>
      <span className={`${styles.stateIcon} ${styles.stateIconBad}`}><AlertTriangle aria-hidden="true" /></span>
      <h3 className={styles.stateTitle}>This view could not load</h3>
      <p className={styles.stateText}>{message}</p>
      <button type="button" className={styles.btn} onClick={onRetry} disabled={busy}><RefreshCw aria-hidden="true" className={busy ? styles.spin : undefined} />Try again</button>
    </div>
  );
}

export function OfflineState({ hasData }: { hasData: boolean }) {
  if (hasData) return <div role="status" className={styles.banner}><WifiOff aria-hidden="true" size={18} />You are offline. Showing the last data loaded; it will refresh when you reconnect.</div>;
  return (
    <div role="status" className={styles.state}>
      <span className={`${styles.stateIcon} ${styles.stateIconWarn}`}><WifiOff aria-hidden="true" /></span>
      <h3 className={styles.stateTitle}>You are offline</h3>
      <p className={styles.stateText}>Administration needs a live connection to the server. Reconnect and this page will load.</p>
    </div>
  );
}

/** Picks the right state for a resource; returns null when data should render. */
export function ResourceState<T>({ resource, rows, empty }: { resource: Resource<T>; rows?: number; empty?: { when: (data: T) => boolean; title: string; text: string } }) {
  if (!resource.online && !resource.data) return <OfflineState hasData={false} />;
  if (resource.error && !resource.data) return <ErrorState message={resource.error} onRetry={resource.reload} busy={resource.loading} />;
  if (!resource.data) return <SkeletonRows rows={rows} />;
  if (empty && empty.when(resource.data)) return <EmptyState title={empty.title} text={empty.text} />;
  return null;
}

export function Pill({ tone = "neutral", children }: { tone?: "good" | "warn" | "bad" | "neutral"; children: React.ReactNode }) {
  const toneClass = tone === "good" ? styles.pillGood : tone === "warn" ? styles.pillWarn : tone === "bad" ? styles.pillBad : "";
  return <span className={`${styles.pill} ${toneClass}`}>{children}</span>;
}

export function deviceTone(status?: string | null): "good" | "warn" | "bad" | "neutral" {
  return status === "ACTIVE" ? "good" : status === "PENDING" ? "warn" : status === "REVOKED" ? "bad" : "neutral";
}

export function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className={styles.fact}><dt>{label}</dt><dd>{value}</dd></div>;
}

export function ReconnectingStrip({ phase, queued = 0, onOpen, portal }: { phase: ConnectionPhase; queued?: number; onOpen?: () => void; portal: "faculty" | "admin" }) {
  const copy = connectionCopy(phase, queued, portal);
  const Icon = phase === "offline" ? WifiOff : phase === "checking" ? RefreshCw : Wifi;
  const tone = phase === "offline" ? styles.connOffline : phase === "checking" ? styles.connChecking : styles.connOk;
  const body = (
    <>
      <Icon aria-hidden="true" className={phase === "checking" ? styles.spin : undefined} />
      <span className={styles.connText} title={copy.text}>{copy.text}</span>
      {copy.badge ? <span className={styles.connMeta}>{copy.badge}</span> : null}
    </>
  );
  // Always rendered at a fixed height so the layout never jumps between phases.
  return onOpen ? (
    <button type="button" className={cx(styles.connBar, tone)} onClick={onOpen} aria-label={`Connection status: ${copy.text}. Open sync status`} data-phase={phase}>{body}</button>
  ) : (
    <div className={cx(styles.connBar, tone)} role="status" aria-live="polite" data-phase={phase} style={{ cursor: "default" }}>{body}</div>
  );
}

/** Keeps the last data visible and lays a shimmer over it while it refreshes. */
export function NetworkSkeleton({ busy, children, className, style }: { busy: boolean; children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return <div style={style} className={cx(styles.busyBox, className)} data-busy={busy ? "true" : "false"} aria-busy={busy || undefined}>{children}</div>;
}
