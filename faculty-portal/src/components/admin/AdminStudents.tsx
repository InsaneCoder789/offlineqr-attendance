"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { StudentDrawer } from "./AdminStudentDetail";
import { Search } from "lucide-react";
import { adminApi, type AdminStudent } from "@/admin-api";
import { deviceStatusLabel, formatPercent, formatRelative, humanizeToken, orNotAvailable, pageWindow } from "@/lib/admin-format";
import { OfflineState, PageHead, Pill, RefreshControl, ResourceState, deviceTone, silk as styles, useAdminResource } from "./AdminKit";

const PAGE_SIZE = 50;
const deviceFilters = [
  { value: "", label: "Any device state" },
  { value: "ACTIVE", label: "Active" },
  { value: "PENDING", label: "Pending" },
  { value: "REVOKED", label: "Revoked" },
  { value: "NONE", label: "No device" },
];
const sorts = [
  { value: "roll", label: "Roll number" },
  { value: "name", label: "Name" },
  { value: "attendance", label: "Lowest attendance first" },
];

function DeviceCell({ student }: { student: AdminStudent }) {
  const device = student.device;
  return (
    <div style={{ display: "grid", gap: "0.25rem" }}>
      <span><Pill tone={deviceTone(device?.status)}>{deviceStatusLabel(device?.status)}</Pill></span>
      {device ? <span className={styles.muted} style={{ fontSize: "0.8125rem" }}>{humanizeToken(device.platform)}, verified {formatRelative(device.last_verified_at).toLowerCase()}</span> : null}
    </div>
  );
}

export function AdminStudents() {
  const pathname = usePathname();
  const match = /^\/admin\/students\/([^/]+)$/.exec(pathname ?? "");
  const openRoll = match ? decodeURIComponent(match[1]) : null;
  const pushed = useRef(false);
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  const [section, setSection] = useState("");
  const [deviceStatus, setDeviceStatus] = useState("");
  const [sort, setSort] = useState("roll");
  const [offset, setOffset] = useState(0);

  // Search as the admin types, after a short pause.
  useEffect(() => {
    const timer = window.setTimeout(() => { setQ(draft.trim()); setOffset(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const params = { q, section: section.trim(), device_status: deviceStatus, sort, limit: PAGE_SIZE, offset };
  const list = useAdminResource(() => adminApi.students(params), JSON.stringify(params));
  const data = list.data;
  const sections = Array.from(new Set((data?.items ?? []).map((item) => item.section_code).filter(Boolean) as string[])).sort();
  const page = pageWindow(data?.total ?? 0, offset, PAGE_SIZE);
  const filtered = Boolean(q || section || deviceStatus);
  const open = (roll: string) => { window.history.pushState(null, "", `/admin/students/${encodeURIComponent(roll)}`); pushed.current = true; };
  const closeDrawer = () => {
    if (pushed.current) { pushed.current = false; window.history.back(); }
    else window.history.replaceState(null, "", "/admin/students");
  };
  const openFromLink = (event: React.MouseEvent, roll: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    open(roll);
  };

  return (
    <>
      <PageHead title="Students" lede="Every enrolled student with their attendance and registered device. Open a student to reset a password or revoke a device." actions={<RefreshControl resource={list} />} />
      <section className={`${styles.card} ${styles.busyBox}`} data-busy={list.refreshing ? "true" : "false"} aria-label="Student list">
        <form className={styles.toolbar} role="search" onSubmit={(event) => { event.preventDefault(); setQ(draft.trim()); setOffset(0); }}>
          <label className={`${styles.field} ${styles.fieldWide}`}><span className={styles.label}>Search</span>
            <span style={{ position: "relative", display: "block" }}>
              <Search aria-hidden="true" size={16} className={styles.inputIcon} />
              <input className={styles.input} style={{ paddingLeft: "2.5rem" }} type="search" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Roll number, name or email" />
            </span>
          </label>
          <label className={styles.field}><span className={styles.label}>Section</span>
            <input className={styles.input} list="admin-sections" value={section} onChange={(event) => { setSection(event.target.value); setOffset(0); }} placeholder="Any section" />
            <datalist id="admin-sections">{sections.map((code) => <option key={code} value={code} />)}</datalist>
          </label>
          <label className={styles.field}><span className={styles.label}>Device</span>
            <select className={styles.select} value={deviceStatus} onChange={(event) => { setDeviceStatus(event.target.value); setOffset(0); }}>{deviceFilters.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
          </label>
          <label className={styles.field}><span className={styles.label}>Sort by</span>
            <select className={styles.select} value={sort} onChange={(event) => { setSort(event.target.value); setOffset(0); }}>{sorts.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
          </label>
        </form>

        {list.error && data ? <div role="alert" className={styles.banner} style={{ margin: "0 1.25rem 1rem" }}>The last refresh failed: {list.error}</div> : null}
        <ResourceState resource={list} rows={8} empty={{ when: (value) => value.items.length === 0, title: filtered ? "No students match" : "No students enrolled yet", text: filtered ? "Try a different search, section or device state." : "Students appear here once they are enrolled in a course." }} />

        {data && data.items.length > 0 ? (
          <>
            <div className={`${styles.desktopOnly} ${styles.tableWrap}`} tabIndex={0} role="region" aria-label="Students table" aria-busy={list.loading}>
              <table className={styles.table}>
                <thead><tr><th scope="col">Roll</th><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Section</th><th scope="col">Courses</th><th scope="col">Attendance</th><th scope="col">Device</th><th scope="col">Last seen</th></tr></thead>
                <tbody>
                  {data.items.map((student) => (
                    <tr key={student.id} className={styles.rowLink} onClick={() => open(student.roll_number)}>
                      <td className={`${styles.mono} ${styles.nowrap}`}>{student.roll_number}</td>
                      <td style={{ maxWidth: "15rem" }}><Link title={student.display_name} className={`${styles.cellLink} ${styles.ellipsis}`} href={`/admin/students/${encodeURIComponent(student.roll_number)}`} data-roll={student.roll_number} onClick={(event) => openFromLink(event, student.roll_number)}>{student.display_name}</Link></td>
                      <td className={styles.muted} style={{ maxWidth: "16rem" }}><span className={styles.ellipsis} title={orNotAvailable(student.institutional_email)}>{orNotAvailable(student.institutional_email)}</span></td>
                      <td>{orNotAvailable(student.section_code)}</td>
                      <td>{student.enrolled_courses}</td>
                      <td className={styles.nowrap}>{formatPercent(student.attendance_percentage)}</td>
                      <td><DeviceCell student={student} /></td>
                      <td className={styles.nowrap}>{formatRelative(student.last_seen_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={`${styles.mobileOnly} ${styles.cards}`} style={{ listStyle: "none", margin: 0 }}>
              {data.items.map((student) => (
                <li key={student.id}>
                  <Link className={styles.itemCard} data-roll={student.roll_number} href={`/admin/students/${encodeURIComponent(student.roll_number)}`} onClick={(event) => openFromLink(event, student.roll_number)}>
                    <span className={styles.itemTop}><span className={styles.itemName}>{student.display_name}</span><span className={styles.strong}>{formatPercent(student.attendance_percentage)}</span></span>
                    <span className={styles.itemMeta}><span className={styles.mono}>{student.roll_number}</span>, section {orNotAvailable(student.section_code)}, {student.enrolled_courses} {student.enrolled_courses === 1 ? "course" : "courses"}</span>
                    <DeviceCell student={student} />
                  </Link>
                </li>
              ))}
            </ul>
            <nav className={styles.pager} aria-label="Pages">
              <span aria-live="polite">Showing {page.from} to {page.to} of {data.total}</span>
              <span className={styles.actions}>
                <button type="button" className={styles.btn} disabled={offset === 0 || list.loading} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Previous</button>
                <span>Page {page.page} of {page.pages}</span>
                <button type="button" className={styles.btn} disabled={page.page >= page.pages || list.loading} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</button>
              </span>
            </nav>
          </>
        ) : null}
      </section>
      {openRoll ? <StudentDrawer roll={openRoll} onClose={closeDrawer} /> : null}
    </>
  );
}
