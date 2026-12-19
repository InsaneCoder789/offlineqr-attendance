"use client";

import { useEffect, useState } from "react";
import { assuranceApi } from "@/lib/assurance-api";
import { RANGE_OPTIONS } from "@/lib/assurance-format";
import { PageHead, RefreshControl, silk as styles, useAdminResource } from "./AdminKit";
import { AdminAssuranceAnomalies } from "./AdminAssuranceAnomalies";
import { AdminAssuranceNetwork } from "./AdminAssuranceNetwork";
import { AdminAssurancePolicy } from "./AdminAssurancePolicy";
import { AdminAssuranceSummary } from "./AdminAssuranceSummary";

export function AdminAssurance() {
  const [days, setDays] = useState(7);
  const summary = useAdminResource(() => assuranceApi.summary(days), `summary:${days}`, 60_000);
  const [courseDraft, setCourseDraft] = useState("");
  const [courseQuery, setCourseQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setCourseQuery(courseDraft.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [courseDraft]);
  const policy = useAdminResource(() => assuranceApi.policy(courseQuery), `policy:${courseQuery}`);
  const anomalies = useAdminResource(() => assuranceApi.anomalies("open"), "anomalies", 60_000);
  const accessPoints = useAdminResource(() => assuranceApi.accessPoints(), "access-points");
  const rooms = useAdminResource(() => assuranceApi.rooms(), "rooms", 60_000);

  const reloadAll = () => { summary.reload(); policy.reload(); anomalies.reload(); accessPoints.reload(); rooms.reload(); };
  const all = {
    loading: summary.loading || policy.loading || anomalies.loading || accessPoints.loading || rooms.loading,
    online: summary.online,
    updatedAt: summary.updatedAt,
    reload: reloadAll,
  };
  const failed = [summary, policy, anomalies, accessPoints, rooms].some((item) => item.error && item.data && item.online && !item.refreshing);

  return (
    <>
      <PageHead
        title="Assurance"
        lede="How sure are we that each student who marked attendance was really in the room? This page shows the answer, lets you set the rules, and covers the room setup that makes the answer stronger."
        actions={
          <>
            <label className={styles.field} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <span className={styles.label}>Show</span>
              <select className={`${styles.select} ${styles.rangeSelect}`} value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="Date range for the summary">
                {RANGE_OPTIONS.map((option) => <option key={option.days} value={option.days}>{option.label}</option>)}
              </select>
            </label>
            <RefreshControl resource={all} />
          </>
        }
      />
      {failed ? <div role="alert" className={styles.banner}>The last refresh failed for part of this page. The figures shown may be out of date.</div> : null}
      <AdminAssuranceSummary resource={summary} days={days} />
      <AdminAssurancePolicy resource={policy} search={courseDraft} onSearch={setCourseDraft} />
      <AdminAssuranceAnomalies resource={anomalies} onResolved={() => { anomalies.reload(); summary.reload(); }} />
      <AdminAssuranceNetwork accessPoints={accessPoints} rooms={rooms} />
    </>
  );
}
