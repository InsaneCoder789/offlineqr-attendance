"use client";

import { useEffect, useState } from "react";
import { adminApi } from "@/admin-api";
import { formatDateTime, formatRelative, orNotAvailable } from "@/lib/admin-format";
import { OfflineState, PageHead, Pill, RefreshControl, ResourceState, silk as styles, useAdminResource } from "./AdminKit";

const PAGE = 100;

export function AdminFaculty() {
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);

  // Search as the admin types, after a short pause; the directory is paged because institutions have thousands of staff.
  useEffect(() => {
    const timer = window.setTimeout(() => { setQ(draft.trim()); setLimit(PAGE); }, 300);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const faculty = useAdminResource(() => adminApi.faculty({ q, limit }), `faculty:${q}:${limit}`);
  const data = faculty.data;
  const role = (value: string) => (value === "ICT_ADMIN" ? <Pill tone="good">ICT administrator</Pill> : <Pill>Faculty</Pill>);
  const lock = (value: string | null) => (value && new Date(value) > new Date() ? <Pill tone="bad">Locked until {formatDateTime(value)}</Pill> : <span className={styles.muted} style={{ fontSize: "0.875rem" }}>Not locked</span>);

  return (
    <>
      <PageHead title="Faculty" lede="Teaching and administrator accounts, their courses and recent sign-ins." actions={<RefreshControl resource={faculty} />} />
      {faculty.error && data ? <div role="alert" className={styles.banner}>The last refresh failed: {faculty.error}</div> : null}
      <section className={`${styles.card} ${styles.busyBox}`} data-busy={faculty.refreshing ? "true" : "false"} aria-label="Faculty accounts">
        <div style={{ padding: "0.75rem 1rem" }}>
          <input className={styles.input} type="search" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Search by name, email or employee code" aria-label="Search faculty" />
        </div>
        <ResourceState resource={faculty} rows={6} empty={{ when: (value) => value.length === 0, title: q ? "No faculty match" : "No faculty accounts", text: q ? "Try a different name, email or employee code." : "Accounts appear here once they are provisioned." }} />
        {data && data.length > 0 ? (
          <>
            <div className={`${styles.desktopOnly} ${styles.tableWrap}`} style={{ marginTop: 0, borderTop: 0 }} tabIndex={0} role="region" aria-label="Faculty table">
              <table className={styles.table}>
                <thead><tr><th scope="col">Name</th><th scope="col">Employee code</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Courses</th><th scope="col">Live sessions</th><th scope="col">Last sign-in</th><th scope="col">Sign-in lock</th></tr></thead>
                <tbody>
                  {data.map((item) => (
                    <tr key={item.id}>
                      <td className={styles.strong} style={{ maxWidth: "15rem" }}><span className={styles.ellipsis} title={item.display_name}>{item.display_name}</span></td>
                      <td className={styles.mono}>{orNotAvailable(item.employee_code)}</td>
                      <td className={styles.muted} style={{ maxWidth: "17rem" }}><span className={styles.ellipsis} title={item.institutional_email}>{item.institutional_email}</span></td>
                      <td>{role(item.access_role)}</td>
                      <td>{item.courses}</td>
                      <td>{item.active_sessions > 0 ? <Pill tone="good">{item.active_sessions} live</Pill> : 0}</td>
                      <td className={styles.nowrap} title={formatDateTime(item.last_login_at)}>{formatRelative(item.last_login_at)}</td>
                      <td>{lock(item.locked_until)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={`${styles.mobileOnly} ${styles.cards}`} style={{ listStyle: "none", margin: 0 }}>
              {data.map((item) => (
                <li key={item.id} className={styles.itemCard}>
                  <span className={styles.itemTop}><span className={styles.itemName}>{item.display_name}</span>{role(item.access_role)}</span>
                  <span className={styles.itemMeta}>{item.institutional_email}</span>
                  <span className={styles.itemMeta}>{item.courses} {item.courses === 1 ? "course" : "courses"}, {item.active_sessions} live {item.active_sessions === 1 ? "session" : "sessions"}, last sign-in {formatRelative(item.last_login_at).toLowerCase()}</span>
                  {lock(item.locked_until)}
                </li>
              ))}
            </ul>
            {data.length >= limit ? (
              <div style={{ padding: "0.75rem 1rem", textAlign: "center" }}>
                <button type="button" className={styles.btn} onClick={() => setLimit((value) => value + PAGE)}>Show more</button>
              </div>
            ) : null}
          </>
        ) : null}
      </section>
    </>
  );
}
