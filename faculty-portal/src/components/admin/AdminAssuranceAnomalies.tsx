"use client";

import { useState } from "react";
import { assuranceApi, type Anomaly } from "@/lib/assurance-api";
import { MIN_NOTE, severityLabel, severityTone, validateNote, anomalyLabel, anomalyDetailText } from "@/lib/assurance-format";
import { formatRelative, formatDateTime } from "@/lib/admin-format";
import { Pill, silk as styles, type Resource } from "./AdminKit";
import { ConfirmDialog, SectionState } from "./AdminAssuranceKit";

function Students({ students }: { students: Anomaly["students"] }) {
  if (students.length === 0) return <span className={styles.muted}>No students named</span>;
  const shown = students.slice(0, 4);
  return (
    <span>
      {shown.map((student, index) => <span key={student.roll_number}>{index > 0 ? ", " : ""}<span className={styles.strong}>{student.name}</span> <span className={`${styles.mono} ${styles.muted}`}>{student.roll_number}</span></span>)}
      {students.length > shown.length ? <span className={styles.muted}>, and {students.length - shown.length} more</span> : null}
    </span>
  );
}

export function AdminAssuranceAnomalies({ resource, onResolved }: { resource: Resource<Anomaly[]>; onResolved: () => void }) {
  const [target, setTarget] = useState<Anomaly | null>(null);
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteError = validateNote(note);

  const close = () => { setTarget(null); setNote(""); setTouched(false); setError(null); };
  async function resolve() {
    if (!target) return;
    setTouched(true);
    if (noteError) return;
    setBusy(true);
    setError(null);
    try {
      await assuranceApi.resolveAnomaly(target.id, note.trim());
      close();
      onResolved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The anomaly could not be resolved.");
    } finally {
      setBusy(false);
    }
  }

  const data = resource.data;
  return (
    <section className={`${styles.card} ${styles.busyBox}`} data-busy={resource.refreshing ? "true" : "false"} aria-labelledby="assurance-anomalies-heading">
      <div className={styles.cardHead}>
        <div>
          <h2 id="assurance-anomalies-heading" className={styles.cardTitle}>Unusual patterns</h2>
          <p className={styles.cardNote}>Things the server noticed that do not look like honest attendance, for example several students scanning from one phone. They are signs to look into, not proof of cheating. Resolve one once you have checked it.</p>
        </div>
      </div>
      <SectionState resource={resource} rows={3} empty={{ when: (value) => value.length === 0, title: "Nothing unusual to look at", text: "No open patterns right now. New ones appear here as they are found." }} />
      {data && data.length > 0 ? (
        <ul className={styles.anomalyList} aria-label="Open unusual patterns">
          {data.map((item) => (
            <li key={item.id} className={styles.anomalyItem}>
              <div style={{ display: "grid", gap: "0.5rem", minWidth: 0 }}>
                <span style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
                  <Pill tone={severityTone(item.severity)}>{severityLabel(item.severity)} severity</Pill>
                  <span className={styles.strong}>{anomalyLabel(item.kind)}</span>
                  <span className={`${styles.muted} ${styles.itemMeta}`} title={formatDateTime(item.created_at)}>{formatRelative(item.created_at)}</span>
                </span>
                <p className={styles.anomalyText}>{anomalyDetailText(item.detail)}</p>
                <span className={styles.itemMeta}>Students involved: <Students students={item.students} /></span>
              </div>
              <button type="button" className={styles.btn} disabled={!resource.online} onClick={() => { setTarget(item); setNote(""); setTouched(false); setError(null); }} aria-label={`Resolve: ${anomalyLabel(item.kind)}, ${formatRelative(item.created_at)}`}>Resolve</button>
            </li>
          ))}
        </ul>
      ) : null}

      <ConfirmDialog
        open={target !== null}
        title="Resolve this pattern?"
        description="It leaves the open list. Write what you checked and what you found, so the next person can see why it was closed."
        confirmLabel="Resolve"
        busyLabel="Resolving"
        busy={busy}
        error={error}
        disabled={touched && Boolean(noteError)}
        onConfirm={() => void resolve()}
        onClose={close}
      >
        {target ? <p className={styles.anomalyText}>{anomalyDetailText(target.detail)}</p> : null}
        <label className={styles.field}>
          <span className={styles.label}>Note</span>
          <textarea className={`${styles.input} ${styles.textarea}`} value={note} aria-invalid={touched && Boolean(noteError)} aria-describedby="anomaly-note-help" onChange={(event) => setNote(event.target.value)} onBlur={() => setTouched(true)} placeholder="For example, three students shared one phone after a lab, no action needed" />
          <span id="anomaly-note-help" className={touched && noteError ? styles.fieldError : styles.cardNote} style={{ margin: 0 }}>{touched && noteError ? noteError : `Required, at least ${MIN_NOTE} characters. Kept in the audit history.`}</span>
        </label>
      </ConfirmDialog>
    </section>
  );
}
