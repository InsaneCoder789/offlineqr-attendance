"use client";

import { adminApi, type AdminSystem } from "@/admin-api";
import { formatBytes, formatCount, formatDateTime, formatLatency, formatRelative, formatUptime, orNotAvailable } from "@/lib/admin-format";
import { AdminDeviceConsole } from "./AdminDeviceConsole";
import { NetworkSkeleton, EmptyState, Fact, OfflineState, PageHead, Pill, RefreshControl, ResourceState, silk as styles, useAdminResource } from "./AdminKit";

function Health({ ok, label }: { ok: boolean | null; label: string }) {
  const dot = ok === null ? styles.dotWarn : ok ? "" : styles.dotBad;
  const text = ok === null ? "Not configured" : ok ? "Healthy" : "Unreachable";
  return (
    <div className={styles.health}>
      <h2 className={styles.cardTitle}>{label}</h2>
      <span className={styles.status}><span className={`${styles.dot} ${dot}`} aria-hidden="true" />{text}</span>
    </div>
  );
}

function SystemCards({ system }: { system: AdminSystem }) {
  const { app, database: db, redis } = system;
  return (
    <div className={`${styles.grid} ${styles.grid3}`}>
      <section className={`${styles.card} ${styles.cardPad}`} aria-label="API server">
        <Health ok label="API server" />
        <dl className={styles.facts}>
          <Fact label="Version" value={orNotAvailable(app.version)} />
          <Fact label="Environment" value={orNotAvailable(app.environment)} />
          <Fact label="Uptime" value={formatUptime(app.uptime_seconds)} />
          <Fact label="Started" value={formatDateTime(app.started_at)} />
          <Fact label="Host" value={orNotAvailable(app.hostname)} />
          <Fact label="Process" value={orNotAvailable(app.pid)} />
          {app.workers !== undefined ? <Fact label="Workers" value={orNotAvailable(app.workers)} /> : null}
        </dl>
      </section>
      <section className={`${styles.card} ${styles.cardPad}`} aria-label="Database">
        <Health ok={db.ok} label="Database" />
        <dl className={styles.facts}>
          <Fact label="Latency" value={formatLatency(db.latency_ms)} />
          <Fact label="Server version" value={orNotAvailable(db.server_version)} />
          <Fact label="Size" value={formatBytes(db.size_bytes)} />
          <Fact label="Connections" value={db.connections_active === null || db.connections_max === null ? "Not available" : `${db.connections_active} of ${db.connections_max}`} />
          <Fact label="Pool" value={db.pool ? (db.pool.enabled ? (db.pool.size === null || db.pool.available === null ? "Not opened yet" : `${db.pool.available} free of ${db.pool.size}`) : "Disabled") : "Not available"} />
        </dl>
      </section>
      <section className={`${styles.card} ${styles.cardPad}`} aria-label="Redis">
        <Health ok={redis ? redis.ok : null} label="Redis" />
        <dl className={styles.facts}>
          <Fact label="Required" value={redis ? (redis.required ? "Yes" : "No") : "Not available"} />
          <Fact label="Latency" value={formatLatency(redis?.latency_ms)} />
          <Fact label="Memory used" value={formatBytes(redis?.used_memory_bytes)} />
          <Fact label="Clients" value={formatCount(redis?.connected_clients)} />
          <Fact label="Version" value={orNotAvailable(redis?.version)} />
        </dl>
      </section>
    </div>
  );
}

function Counts({ counts }: { counts: AdminSystem["counts"] }) {
  const items: { label: string; value: number | null; hot?: boolean }[] = [
    { label: "Students", value: counts.students },
    { label: "Faculty", value: counts.faculty },
    { label: "Courses", value: counts.courses },
    { label: "Sessions today", value: counts.sessions_today },
    { label: "Proofs today", value: counts.proofs_today },
    { label: "Records today", value: counts.records_today },
    { label: "Live sessions", value: counts.active_sessions },
    { label: "Active devices", value: counts.active_devices },
    { label: "Pending devices", value: counts.pending_devices, hot: (counts.pending_devices ?? 0) > 0 },
    { label: "Revoked devices", value: counts.revoked_devices },
    { label: "Pending replacements", value: counts.pending_replacements, hot: (counts.pending_replacements ?? 0) > 0 },
    { label: "Sections", value: counts.sections },
    { label: "Course offerings", value: counts.course_offerings },
    { label: "Administrators", value: counts.admins },
  ];
  return (
    <section aria-label="Institution totals" className={styles.counts}>
      {items.map((item) => (
        <div key={item.label} className={styles.count}>
          <p className={styles.countLabel}>{item.label}</p>
          <p className={`${styles.countValue} ${item.hot ? styles.countHot : ""}`}>{formatCount(item.value)}</p>
        </div>
      ))}
    </section>
  );
}

function RecentErrors({ errors }: { errors: AdminSystem["recent_errors"] }) {
  return (
    <section className={styles.card} aria-labelledby="errors-heading">
      <div className={styles.cardHead}><div><h2 id="errors-heading" className={styles.cardTitle}>Recent server errors</h2><p className={styles.cardNote}>The latest failed requests recorded by the API process that answered, newest first.</p></div></div>
      {errors.length === 0 ? <EmptyState title="No recent errors" text="The API has not recorded any failed requests recently." /> : (
        <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Recent server errors table">
          <table className={styles.table}>
            <thead><tr><th scope="col">When</th><th scope="col">Request</th><th scope="col">Status</th><th scope="col">Correlation ID</th></tr></thead>
            <tbody>
              {errors.map((item, index) => (
                <tr key={`${item.correlation_id ?? index}-${item.at}`}>
                  <td className={styles.nowrap} title={formatDateTime(item.at)}>{formatRelative(item.at)}</td>
                  <td className={styles.pathCell}><span className={`${styles.mono} ${styles.ellipsis}`} title={`${item.method} ${item.path}`}><strong>{item.method}</strong> {item.path}</span></td>
                  <td><Pill tone={item.status >= 500 ? "bad" : "warn"}>{item.status}</Pill></td>
                  <td className={`${styles.mono} ${styles.muted} ${styles.nowrap}`}>{orNotAvailable(item.correlation_id)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AdminOverview() {
  const system = useAdminResource(() => adminApi.system(), "system", 15_000);
  const state = <ResourceState resource={system} rows={4} />;
  return (
    <>
      <PageHead title="Overview" lede="Server health and today's activity, refreshed every 15 seconds." actions={<RefreshControl resource={system} />} />
      
      {system.error && system.data && system.online && !system.refreshing ? <div role="alert" className={styles.banner}>The last refresh failed: {system.error}</div> : null}
      {system.data ? (
        <NetworkSkeleton busy={system.refreshing} style={{ display: "grid", gap: "1.5rem", minWidth: 0 }}>
          <SystemCards system={system.data} />
          <Counts counts={system.data.counts} />
          <RecentErrors errors={system.data.recent_errors} />
        </NetworkSkeleton>
      ) : <section className={styles.card}>{state}</section>}
      <AdminDeviceConsole queueOnly />
    </>
  );
}
