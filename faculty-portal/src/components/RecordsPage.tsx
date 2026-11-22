"use client";

import { useState } from "react";
import { CalendarRange, Download, RefreshCw, Search } from "lucide-react";
import { dateLabel, titleCase } from "@/lib/format";
import { useRefreshing, usePortalData } from "./FacultyPortalProvider";
import { defaultThresholdPercent, usePortalUiActions, useRegisterFilters } from "./PortalUiState";
import { downloadBelowThresholdCsv, isBelowThreshold, normalizeThreshold, studentsBelowThreshold } from "@/lib/register-export";
import { initials, useChunked } from "./LiveWidgets";
import { Drawer } from "./faculty/Drawer";
import { Banner, Card, Count, ErrorState, OfflineState, PageHead, Pill, silk as styles, SkeletonRows, StateBlock } from "./faculty/FacultyKit";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const CHUNK = 50;

function toneFor(percentage: number, low: boolean): "ok" | "warn" | "bad" {
  if (low) return percentage < 50 ? "bad" : "warn";
  return "ok";
}

function RecordsSkeleton() {
  return <SkeletonRows rows={7} height="3.25rem" label="Loading register" />;
}

export function RecordsPage() {
  const { exportRegisterCsv, facultyCourses, loading, error, online, register, refreshRegister, selectedRegisterOfferingId } = usePortalData();
  const { registerDateFilter, registerQuery, thresholdPercent } = useRegisterFilters();
  const { setRegisterDateFilter, setRegisterQuery, setThresholdPercent } = usePortalUiActions();
  const [exportError, setExportError] = useState(false);

  const selected = selectedRegisterOfferingId ?? facultyCourses[0]?.course_offering_id ?? "";
  const visibleRegister = selected === register?.course_offering_id ? register : null;
  const courseOptions = facultyCourses.map((course) => ({
    value: course.course_offering_id,
    label: `${course.course_code}, section ${course.section_code}`,
  }));
  const sessionOptions = [
    { value: "all", label: "All sessions" },
    ...(visibleRegister?.sessions ?? []).map((item) => ({ value: item.id, label: item.label })),
  ];
  const sessionFilter = sessionOptions.some((item) => item.value === registerDateFilter) ? registerDateFilter : "all";
  const belowThreshold = visibleRegister ? studentsBelowThreshold(visibleRegister, thresholdPercent) : [];
  const rated = visibleRegister?.students.filter((student) => student.present + student.absent > 0) ?? [];
  const average = rated.length ? Math.round(rated.reduce((sum, student) => sum + student.percentage, 0) / rated.length) : 0;
  const canExport = Boolean(!loading && visibleRegister && visibleRegister.sessions.length > 0);

  const runExport = () => {
    if (!canExport) return;
    setExportError(false);
    try {
      exportRegisterCsv();
    } catch {
      setExportError(true);
    }
  };

  return (
    <>
      <PageHead
        title={visibleRegister ? visibleRegister.course_name : "Records"}
        lede={visibleRegister ? `${visibleRegister.course_code}, section ${visibleRegister.section_code}. Attendance register, risk and session history.` : "Choose an assigned course to inspect its attendance register."}
        actions={<button type="button" className={styles.btnPrimary} disabled={!canExport} onClick={runExport}><Download aria-hidden="true" />Export CSV</button>}
      />

      {exportError ? <Banner tone="bad" title="Export failed">Could not export this register. Try again.</Banner> : null}

      <section className={styles.card} aria-label="Register filters">
        <div className={styles.toolbar} role="search">
          <div className={styles.field}>
            <label className={styles.label} id="reg-course-label" htmlFor="reg-course">Course</label>
            <Select items={courseOptions} value={selected || null} disabled={loading || courseOptions.length === 0} onValueChange={(value) => {
              if (!value || value === selected) return;
              setRegisterDateFilter("all");
              void refreshRegister(value);
            }}>
              <SelectTrigger id="reg-course" aria-labelledby="reg-course-label" className={`${styles.select} h-11! w-full`}>
                <SelectValue placeholder="No courses" />
              </SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                <SelectGroup>
                  {courseOptions.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div className={styles.field}>
            <label className={styles.label} id="reg-session-label" htmlFor="reg-session">Session</label>
            <Select items={sessionOptions} value={sessionFilter} disabled={loading || sessionOptions.length === 1} onValueChange={(value) => {
              if (value) setRegisterDateFilter(value);
            }}>
              <SelectTrigger id="reg-session" aria-labelledby="reg-session-label" className={`${styles.select} h-11! w-full`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                <SelectGroup>
                  {sessionOptions.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="reg-search">Student</label>
            <div className={styles.searchBox}>
              <Search aria-hidden="true" />
              <input id="reg-search" type="search" className={styles.input} value={registerQuery} placeholder="Roll number or name" onChange={(event) => setRegisterQuery(event.target.value)} />
            </div>
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="attendance-threshold">Threshold (%)</label>
            <input id="attendance-threshold" className={styles.input} type="number" inputMode="decimal" min={0} max={100} step={1} value={thresholdPercent} onChange={(event) => setThresholdPercent(normalizeThreshold(Number(event.target.value), defaultThresholdPercent))} />
          </div>
          <button type="button" className={styles.btn} disabled={!selected || loading || !online} onClick={() => selected && void refreshRegister(selected)}>
            <RefreshCw className={loading ? styles.spin : undefined} aria-hidden="true" />Refresh
          </button>
        </div>
      </section>

      {online && error && visibleRegister ? <Banner tone="bad" title="The last refresh failed" action={selected && !loading ? <button type="button" className={styles.btn} onClick={() => void refreshRegister(selected)}>Try again</button> : undefined}>{error}</Banner> : null}

      <section className={styles.counts} aria-label="Register summary">
        <Count label="Enrolled" value={visibleRegister?.students.length ?? 0} detail={visibleRegister ? `Section ${visibleRegister.section_code}` : "No register selected"} />
        <Count label="Sessions" value={visibleRegister?.sessions.length ?? 0} detail="Closed and synchronized" />
        <Count label="Average attendance" value={`${average}%`} detail="Students with recorded sessions" />
        <Count label={`Below ${thresholdPercent}%`} value={belowThreshold.length} detail="Needs your review" hot={belowThreshold.length > 0} />
      </section>

      {visibleRegister ? (
        <>
          <RiskList />
          <RegisterGrid sessionFilter={sessionFilter} />
        </>
      ) : (
        <section className={styles.card}>
          {loading ? <RecordsSkeleton />
            : !online ? <OfflineState text="This register is not saved on this device. Reconnect to load it." />
              : error ? <ErrorState message={error} onRetry={selected ? () => void refreshRegister(selected) : undefined} />
                : <StateBlock icon={CalendarRange} title="No register loaded" text={courseOptions.length ? "Choose a course above to load its synchronized attendance records." : "You have no assigned courses yet."} />}
        </section>
      )}
      <SessionLedger />
    </>
  );
}

function RiskList() {
  const { register } = usePortalData();
  const { thresholdPercent } = useRegisterFilters();
  if (!register) return null;
  const students = studentsBelowThreshold(register, thresholdPercent);
  return (
    <Card
      title="Attendance risk"
      note={`Students below ${thresholdPercent}%. Students with no recorded sessions are not counted.`}
      action={<button type="button" className={styles.btn} disabled={students.length === 0} onClick={() => downloadBelowThresholdCsv(register, thresholdPercent)}><Download aria-hidden="true" />Download list</button>}
    >
      {students.length === 0 ? (
        <StateBlock title="No students below the threshold" text={`Everyone with recorded attendance is at or above ${thresholdPercent}%.`} />
      ) : (
        <div className={styles.cardBody}>
          <ul className={styles.courses} style={{ listStyle: "none", margin: 0, padding: 0, gap: "0.75rem" }}>
            {students.slice(0, 12).map((student) => (
              <li key={student.student_id} className={styles.itemCard}>
                <div className={styles.itemTop}>
                  <div className={styles.person}>
                    <span className={styles.avatar} aria-hidden="true">{initials(student.display_name)}</span>
                    <div><span className={styles.personName}>{student.display_name}</span><span className={`${styles.mono} ${styles.muted}`}>{student.roll_number}</span></div>
                  </div>
                  <Pill tone={toneFor(student.percentage, true) === "bad" ? "bad" : "warn"}>{student.percentage.toFixed(0)}%</Pill>
                </div>
                <div className={styles.barCell}>
                  <div className={styles.bar} aria-hidden="true"><div className={styles.barFill} data-tone={toneFor(student.percentage, true)} style={{ width: `${Math.max(0, Math.min(100, student.percentage))}%` }} /></div>
                  <span className={`${styles.muted} ${styles.num}`} style={{ fontSize: "0.8125rem", whiteSpace: "nowrap" }}>{student.present} present, {student.absent} absent</span>
                </div>
              </li>
            ))}
          </ul>
          {students.length > 12 ? <p className={styles.hint} style={{ marginTop: "1rem" }}>Showing the first 12 of {students.length}. The downloaded list includes every student below the threshold.</p> : null}
        </div>
      )}
    </Card>
  );
}

function RegisterGrid({ sessionFilter }: { sessionFilter: string }) {
  const { register } = usePortalData();
  const [detailId, setDetailId] = useState<string | null>(null);
  const { registerQuery, thresholdPercent } = useRegisterFilters();
  const normalizedQuery = registerQuery.trim().toLowerCase();
  const matching = register ? register.students.filter((student) => !normalizedQuery || student.roll_number.toLowerCase().includes(normalizedQuery) || student.display_name.toLowerCase().includes(normalizedQuery)) : [];
  const { count, hasMore, sentinelRef, more } = useChunked(matching.length, CHUNK, `${normalizedQuery}|${sessionFilter}|${register?.course_offering_id}`);
  if (!register) return null;
  const sessions = sessionFilter === "all" ? register.sessions : register.sessions.filter((item) => item.id === sessionFilter);
  const shown = matching.slice(0, count);
  const label = `${register.course_code} ${register.section_code} attendance register`;

  return (
    <Card busy={useRefreshing()} title="Attendance register" note={`${matching.length} of ${register.students.length} students, ${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}.`} label={label}>
      {register.sessions.length === 0 ? (
        <StateBlock icon={CalendarRange} title="No sessions conducted" text="The register fills in after a session is closed and synchronized." />
      ) : shown.length === 0 ? (
        <StateBlock icon={Search} title="No matching students" text="Clear the search or change the session filter." />
      ) : (
        <>
          <div className={styles.legend} aria-hidden="true">
            <span><i style={{ background: "var(--jade)" }} />Present</span>
            <span><i style={{ background: "#d38a7d" }} />Absent</span>
            <span><i style={{ background: "#e3ebe5" }} />Not recorded</span>
          </div>
          <div className={styles.tableWrap} role="region" aria-label={`${label} table`} tabIndex={0}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Attendance</th>
                  <th scope="col" className={styles.right}>Present</th>
                  <th scope="col" className={styles.right}>Absent</th>
                  <th scope="col">Sessions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((student) => {
                  const low = isBelowThreshold(student, thresholdPercent);
                  const tone = toneFor(student.percentage, low);
                  return (
                    <tr key={student.student_id} data-low={low || undefined} data-below-threshold={low || undefined}>
                      <td className={styles.nameCell}>
                        <div className={styles.person}>
                          <span className={styles.avatar} aria-hidden="true">{initials(student.display_name)}</span>
                          <div><button type="button" className={styles.rowBtn} style={{ display: "flex", minHeight: "2.75rem" }} onClick={() => setDetailId(student.student_id)}>{student.display_name}</button><span className={`${styles.mono} ${styles.muted}`}>{student.roll_number}</span></div>
                        </div>
                      </td>
                      <td>
                        <div className={styles.barCell}>
                          <span className={styles.num} style={{ fontWeight: 700, minWidth: "2.75rem" }}>{student.percentage.toFixed(0)}%{low ? <span className="sr-only"> (below {thresholdPercent}% threshold)</span> : null}</span>
                          <div className={styles.bar} aria-hidden="true"><div className={styles.barFill} data-tone={tone} style={{ width: `${Math.max(0, Math.min(100, student.percentage))}%` }} /></div>
                        </div>
                      </td>
                      <td className={`${styles.right} ${styles.num}`}>{student.present}</td>
                      <td className={`${styles.right} ${styles.num}`}>{student.absent}</td>
                      <td>
                        <div className={styles.heat} role="img" aria-label={`${student.present} present, ${student.absent} absent across ${sessions.length} sessions`}>
                          {sessions.map((item) => {
                            const status = student.statuses[item.id];
                            return <span key={item.id} className={styles.heatCell} data-s={status ?? "NONE"} title={`${item.label}, ${dateLabel(new Date(item.scheduled_start))}: ${status ? titleCase(status) : "Not recorded"}`} />;
                          })}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {hasMore ? (
            <>
              <div key={count} ref={sentinelRef} className={styles.sentinel} aria-hidden="true" />
              <div className={styles.more} style={{ paddingBottom: "0.75rem" }}><button type="button" className={styles.btn} onClick={more}>Show more of {matching.length - count} remaining</button></div>
            </>
          ) : null}
          {(() => {
            const student = detailId ? register.students.find((item) => item.student_id === detailId) : undefined;
            return (
              <Drawer open={Boolean(student)} onClose={() => setDetailId(null)} title={student?.display_name ?? "Student"} description={student ? `Roll number ${student.roll_number}` : undefined}
                leading={student ? <span className={styles.avatar} aria-hidden="true">{initials(student.display_name)}</span> : undefined}
                footer={<button type="button" className={styles.btn} onClick={() => setDetailId(null)}>Close</button>}>
                {student ? (
                  <>
                    <dl className={styles.facts}>
                      <div className={styles.fact}><dt>Attendance</dt><dd>{student.percentage.toFixed(0)}%</dd></div>
                      <div className={styles.fact}><dt>Present</dt><dd>{student.present}</dd></div>
                      <div className={styles.fact}><dt>Absent</dt><dd>{student.absent}</dd></div>
                      <div className={styles.fact}><dt>Below {thresholdPercent}%</dt><dd>{isBelowThreshold(student, thresholdPercent) ? "Yes" : "No"}</dd></div>
                    </dl>
                    <div>
                      <h3 className={styles.cardTitle} style={{ fontSize: "0.9375rem", marginBottom: "0.5rem" }}>Sessions</h3>
                      <ul className={styles.sessionList}>
                        {register.sessions.map((item) => {
                          const status = student.statuses[item.id];
                          return <li key={item.id}><span>{item.label}<span className={styles.miniSub}>{dateLabel(new Date(item.scheduled_start))}</span></span><Pill tone={status === "PRESENT" ? "good" : status === "ABSENT" ? "bad" : "neutral"}>{status ? titleCase(status) : "Not recorded"}</Pill></li>;
                        })}
                      </ul>
                    </div>
                  </>
                ) : null}
              </Drawer>
            );
          })()}
          <p className={styles.foot}>Showing {shown.length} of {matching.length}. The CSV export includes the complete filtered register.</p>
        </>
      )}
    </Card>
  );
}

function SessionLedger() {
  const { sessionHistory } = usePortalData();
  const records = sessionHistory.slice(0, 12);
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = detailId ? records.find((row) => row.id === detailId) : undefined;
  return (
    <Card busy={useRefreshing()} title="Session history" note="Recent attendance sessions for courses assigned to you.">
      {records.length === 0 ? <StateBlock title="No sessions yet" text="Completed sessions appear here after synchronization." /> : (
        <div className={styles.tableWrap} role="region" aria-label="Session history table" tabIndex={0}>
          <table className={styles.table}>
            <thead><tr><th scope="col">Date</th><th scope="col">Course</th><th scope="col">State</th><th scope="col" className={styles.right}>Present</th></tr></thead>
            <tbody>
              {records.map((row) => (
                <tr key={row.id}>
                  <td style={{ whiteSpace: "nowrap" }}><button type="button" className={styles.rowBtn} onClick={() => setDetailId(row.id)}>{dateLabel(new Date(row.scheduled_start))}</button></td>
                  <td className={styles.wrap}>{row.course_code}, section {row.section_code}</td>
                  <td><Pill tone={row.state === "ACTIVE" ? "good" : "neutral"}>{titleCase(row.state)}</Pill></td>
                  <td className={`${styles.right} ${styles.num}`} style={{ whiteSpace: "nowrap" }}>{row.present} of {row.expected}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Drawer open={Boolean(detail)} onClose={() => setDetailId(null)} title={detail ? `${detail.course_code}, section ${detail.section_code}` : "Session"} description={detail ? dateLabel(new Date(detail.scheduled_start)) : undefined}
        footer={<button type="button" className={styles.btn} onClick={() => setDetailId(null)}>Close</button>}>
        {detail ? (
          <dl className={styles.facts}>
            <div className={styles.fact}><dt>State</dt><dd>{titleCase(detail.state)}</dd></div>
            <div className={styles.fact}><dt>Present</dt><dd>{detail.present} of {detail.expected}</dd></div>
            <div className={styles.fact}><dt>Absent or not recorded</dt><dd>{Math.max(0, detail.expected - detail.present)}</dd></div>
            <div className={styles.fact}><dt>Scheduled</dt><dd>{new Date(detail.scheduled_start).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</dd></div>
          </dl>
        ) : null}
      </Drawer>
      <Drawer open={Boolean(detail)} onClose={() => setDetailId(null)} title={detail ? `${detail.course_code}, section ${detail.section_code}` : "Session"} description={detail ? dateLabel(new Date(detail.scheduled_start)) : undefined}
        footer={<button type="button" className={styles.btn} onClick={() => setDetailId(null)}>Close</button>}>
        {detail ? (
          <dl className={styles.facts}>
            <div className={styles.fact}><dt>State</dt><dd>{titleCase(detail.state)}</dd></div>
            <div className={styles.fact}><dt>Present</dt><dd>{detail.present} of {detail.expected}</dd></div>
            <div className={styles.fact}><dt>Absent or not recorded</dt><dd>{Math.max(0, detail.expected - detail.present)}</dd></div>
            <div className={styles.fact}><dt>Scheduled</dt><dd>{new Date(detail.scheduled_start).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</dd></div>
          </dl>
        ) : null}
      </Drawer>
    </Card>
  );
}
