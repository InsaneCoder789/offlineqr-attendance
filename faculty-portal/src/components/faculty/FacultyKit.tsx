"use client";

import { AlertTriangle, Inbox, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { connectionCopy, type ConnectionPhase } from "@/lib/connection";
import type { LucideIcon } from "lucide-react";
import styles from "./faculty-silk.module.css";

export { styles as silk };

export type Tone = "good" | "warn" | "bad" | "neutral";

export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(" ");
}

export function PageHead({ title, lede, actions }: { title: string; lede?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className={styles.head}>
      <div>
        <h1 className={styles.title}>{title}</h1>
        {lede ? <p className={styles.lede}>{lede}</p> : null}
      </div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </header>
  );
}

export function Card({ title, note, action, children, id, className, label, busy }: { busy?: boolean; title?: string; note?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; id?: string; className?: string; label?: string }) {
  const headingId = title ? id ?? `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : undefined;
  return (
    <section className={cx(styles.card, busy !== undefined && styles.busyBox, className)} data-busy={busy === undefined ? undefined : busy ? "true" : "false"} aria-labelledby={headingId} aria-label={headingId ? undefined : label}>
      {title ? (
        <div className={styles.cardHead}>
          <div>
            <h2 id={headingId} className={styles.cardTitle}>{title}</h2>
            {note ? <p className={styles.cardNote}>{note}</p> : null}
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Pill({ tone = "neutral", icon: Icon, children }: { tone?: Tone; icon?: LucideIcon; children: React.ReactNode }) {
  const toneClass = tone === "good" ? styles.pillGood : tone === "warn" ? styles.pillWarn : tone === "bad" ? styles.pillBad : "";
  return <span className={cx(styles.pill, toneClass)}>{Icon ? <Icon aria-hidden="true" /> : null}{children}</span>;
}

export function Count({ label, value, detail, hot }: { label: string; value: React.ReactNode; detail?: string; hot?: boolean }) {
  return (
    <div className={styles.count}>
      <p className={styles.countLabel}>{label}</p>
      <p className={cx(styles.countValue, hot && styles.countHot)}>{value}</p>
      {detail ? <p className={styles.countDetail}>{detail}</p> : null}
    </div>
  );
}

export function SkeletonRows({ rows = 4, height = "3.5rem", label = "Loading" }: { rows?: number; height?: string; label?: string }) {
  return (
    <div role="status" aria-busy="true" style={{ display: "grid", gap: "0.75rem", padding: "1.25rem" }}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => <div key={index} className={styles.skeleton} style={{ height }} />)}
    </div>
  );
}

export function StateBlock({ icon: Icon = Inbox, title, text, action, tone }: { icon?: LucideIcon; title: string; text: string; action?: React.ReactNode; tone?: "warn" | "bad" }) {
  return (
    <div className={styles.state} role={tone === "bad" ? "alert" : undefined}>
      <span className={cx(styles.stateIcon, tone === "warn" && styles.stateIconWarn, tone === "bad" && styles.stateIconBad)}><Icon aria-hidden="true" /></span>
      <h3 className={styles.stateTitle}>{title}</h3>
      <p className={styles.stateText}>{text}</p>
      {action ? <div className={styles.stateAction}>{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title = "This view could not load", message, onRetry, busy }: { title?: string; message: string; onRetry?: () => void; busy?: boolean }) {
  return (
    <StateBlock icon={AlertTriangle} tone="bad" title={title} text={message} action={onRetry ? (
      <button type="button" className={styles.btn} onClick={onRetry} disabled={busy}><RefreshCw aria-hidden="true" className={busy ? styles.spin : undefined} />Try again</button>
    ) : undefined} />
  );
}

export function OfflineState({ text = "Reconnect and this page will load." }: { text?: string }) {
  return <StateBlock icon={WifiOff} tone="warn" title="You are offline" text={text} />;
}

export function Banner({ tone = "warn", title, children, action }: { tone?: "warn" | "bad"; title?: string; children: React.ReactNode; action?: React.ReactNode }) {
  const Icon = tone === "bad" ? AlertTriangle : WifiOff;
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cx(styles.banner, tone === "bad" && styles.bannerBad)}>
      <Icon aria-hidden="true" />
      <div className={styles.bannerBody}>{title ? <strong>{title}</strong> : null}<span>{children}</span></div>
      {action ? <div className={styles.bannerAction}>{action}</div> : null}
    </div>
  );
}

/** Sentence-case label and tone for a class row. */
export function classStatus(label: string): { text: string; tone: Tone } {
  if (label === "Attendance Active") return { text: "Attendance open", tone: "good" };
  if (label === "Now") return { text: "In progress", tone: "good" };
  if (label === "Completed") return { text: "Completed", tone: "neutral" };
  if (label === "Ready") return { text: "Offline ready", tone: "neutral" };
  return { text: "Scheduled", tone: "warn" };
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
export function NetworkSkeleton({ busy, children, className }: { busy: boolean; children: React.ReactNode; className?: string }) {
  return <div className={cx(styles.busyBox, className)} data-busy={busy ? "true" : "false"} aria-busy={busy || undefined}>{children}</div>;
}
