"use client";

import { Check, CheckCircle2, CircleDashed, ClipboardList, Clock3, ShieldCheck, UserCheck } from "lucide-react";
import type { RosterStudent } from "@/api";
import { rosterStatus } from "@/lib/format";
import { usePortalData } from "./FacultyPortalProvider";
import { usePortalUiActions, useRosterFilters } from "./PortalUiState";
import { useMinWidth } from "./PortalUI";
import { initials, useChunked } from "./LiveWidgets";
import { Drawer } from "./faculty/Drawer";
import { useState } from "react";
import { AssuranceBadge } from "./AssuranceBadge";
import { Pill, silk as styles, SkeletonRows, StateBlock } from "./faculty/FacultyKit";

const CHUNK = 60;

function StatusPill({ student }: { student: RosterStudent }) {
  const status = rosterStatus(student);
  const attested = student.attendance_method === "FACULTY_ATTESTATION" && student.attendance_status === "PRESENT";
  const Icon = attested ? ShieldCheck : status.tone === "success" ? CheckCircle2 : status.tone === "warning" ? Clock3 : CircleDashed;
  return <Pill tone={status.tone === "success" ? "good" : status.tone === "warning" ? "warn" : status.tone === "error" ? "bad" : "neutral"} icon={Icon}>{status.label}</Pill>;
}

/** The status pill, plus how sure we are the student was in the room once they are marked present. */
function StatusCell({ student }: { student: RosterStudent }) {
  const present = student.attendance_status === "PRESENT";
  return <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "0.375rem", alignItems: "center" }}><StatusPill student={student} />{present ? <AssuranceBadge level={student.assurance_level} needsReview={student.needs_review} /> : null}</span>;
}

function RosterSkeleton() {
  return <SkeletonRows rows={6} height="3.25rem" label="Loading roster" />;
}

export function RosterTable({ attestedOnly = false }: { attestedOnly?: boolean }) {
  const { roster, clearError, loading } = usePortalData();
  const wide = useMinWidth(1280);
  const { rosterFilter, rosterQuery } = useRosterFilters();
  const { setConfirmStudent } = usePortalUiActions();
  const [detailId, setDetailId] = useState<string | null>(null);
  const normalizedQuery = rosterQuery.trim().toLowerCase();
  const filtered = roster.filter((student) => {
    const isPresent = student.attendance_status === "PRESENT";
    const matchesFilter = rosterFilter === "all" || (rosterFilter === "present" && isPresent) || (rosterFilter === "pending" && !isPresent);
    const matchesAttested = !attestedOnly || (isPresent && student.attendance_method === "FACULTY_ATTESTATION");
    const matchesQuery = !normalizedQuery || student.roll_number.toLowerCase().includes(normalizedQuery) || student.display_name.toLowerCase().includes(normalizedQuery);
    return matchesFilter && matchesAttested && matchesQuery;
  });
  const { count, hasMore, sentinelRef, more } = useChunked(filtered.length, CHUNK, `${rosterFilter}|${attestedOnly}|${normalizedQuery}`);

  if (roster.length === 0 && loading) return <RosterSkeleton />;
  if (roster.length === 0) return <StateBlock icon={ClipboardList} title="Roster not available yet" text="The enrolled student roster appears after the session synchronizes." />;
  if (filtered.length === 0) return <StateBlock icon={UserCheck} title="No matching students" text="Clear the search or change the roster filter." />;

  const visible = filtered.slice(0, count);
  const presentTotal = roster.filter((student) => student.attendance_status === "PRESENT").length;
  const attest = (student: RosterStudent) => { clearError(); setConfirmStudent(student); };
  const labelFor = (student: RosterStudent) => student.attendance_status === "PRESENT"
    ? `${student.display_name}, roll ${student.roll_number}: attendance recorded`
    : `Attest ${student.display_name}, roll ${student.roll_number}, as present`;

  return (
    <div>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">Showing {filtered.length} of {roster.length} students. {presentTotal} marked present.</p>
      {!wide ? (
        <ul className={styles.cards}>
          {visible.map((student) => {
            const isPresent = student.attendance_status === "PRESENT";
            return (
              <li key={student.student_id} className={styles.itemCard}>
                <div className={styles.itemTop}>
                  <div className={styles.person}>
                    <span className={styles.avatar} aria-hidden="true">{initials(student.display_name)}</span>
                    <div><button type="button" className={styles.rowBtn} onClick={() => setDetailId(student.student_id)}>{student.display_name}</button><span className={`${styles.mono} ${styles.muted}`}>{student.roll_number}</span></div>
                  </div>
                  <StatusCell student={student} />
                </div>
                {!isPresent && <button type="button" className={styles.btn} disabled={loading} aria-label={labelFor(student)} onClick={() => attest(student)}>
                  <Check aria-hidden="true" />Attest present
                </button>}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={styles.tableWrap} role="region" aria-label="Student roster table" tabIndex={0}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Roll number</th>
                <th scope="col">Student</th>
                <th scope="col">Status</th>
                <th scope="col" className={styles.right}>Action</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((student) => {
                const isPresent = student.attendance_status === "PRESENT";
                return (
                  <tr key={student.student_id}>
                    <td className={`${styles.mono} ${styles.num}`} style={{ whiteSpace: "nowrap" }}>{student.roll_number}</td>
                    <td className={styles.nameCell}><div className={styles.person}><span className={styles.avatar} aria-hidden="true">{initials(student.display_name)}</span><button type="button" className={styles.rowBtn} onClick={() => setDetailId(student.student_id)}>{student.display_name}</button></div></td>
                    <td><StatusCell student={student} /></td>
                    <td className={styles.right}>
                      {!isPresent && <button type="button" className={styles.btn} disabled={loading} aria-label={labelFor(student)} onClick={() => attest(student)}>
                        <Check aria-hidden="true" />Attest
                      </button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {hasMore ? (
        <>
          <div key={count} ref={sentinelRef} className={styles.sentinel} aria-hidden="true" />
          <div className={styles.more}><button type="button" className={styles.btn} onClick={more}>Show {Math.min(CHUNK, filtered.length - count)} more of {filtered.length - count}</button></div>
        </>
      ) : null}
      {(() => {
        const student = detailId ? roster.find((item) => item.student_id === detailId) : undefined;
        const status = student ? rosterStatus(student) : null;
        return (
          <Drawer
            open={Boolean(student)}
            onClose={() => setDetailId(null)}
            title={student?.display_name ?? "Student"}
            description={student ? `Roll number ${student.roll_number}` : undefined}
            leading={student ? <span className={styles.avatar} aria-hidden="true">{initials(student.display_name)}</span> : undefined}
            footer={student && student.attendance_status !== "PRESENT" ? (
              <><button type="button" className={styles.btn} onClick={() => setDetailId(null)}>Close</button><button type="button" className={styles.btnPrimary} disabled={loading} onClick={() => { setDetailId(null); attest(student); }}><Check aria-hidden="true" />Attest present</button></>
            ) : <button type="button" className={styles.btn} onClick={() => setDetailId(null)}>Close</button>}
          >
            {student && status ? (
              <dl className={styles.facts}>
                <div className={styles.fact}><dt>Status</dt><dd><StatusPill student={student} /></dd></div>
                {student.attendance_status === "PRESENT" && (student.assurance_level || student.needs_review) ? <div className={styles.fact}><dt>In the room?</dt><dd><AssuranceBadge level={student.assurance_level} needsReview={student.needs_review} /></dd></div> : null}
                <div className={styles.fact}><dt>Recorded</dt><dd>{student.attendance_status === "PRESENT" ? "Present" : "Not yet"}</dd></div>
                <div className={styles.fact}><dt>Method</dt><dd>{student.attendance_method === "FACULTY_ATTESTATION" ? "Faculty attestation" : student.attendance_status === "PRESENT" ? "QR scan" : "None yet"}</dd></div>
              </dl>
            ) : null}
          </Drawer>
        );
      })()}
      <p className={styles.foot} style={{ marginTop: "1rem" }}>Showing {visible.length} of {filtered.length}{filtered.length !== roster.length ? ` (filtered from ${roster.length})` : ""}</p>
    </div>
  );
}
