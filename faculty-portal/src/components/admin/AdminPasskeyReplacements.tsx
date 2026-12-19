"use client";

import { useState } from "react";
import { assuranceApi, type PasskeyReplacement } from "@/lib/assurance-api";
import { MIN_NOTE, validateNote } from "@/lib/assurance-format";
import { formatDateTime, formatRelative } from "@/lib/admin-format";
import { Pill, silk as styles, useAdminResource } from "./AdminKit";
import { ConfirmDialog, SectionState } from "./AdminAssuranceKit";

type Target = { item: PasskeyReplacement; decision: "approve" | "reject" };

function what(item: PasskeyReplacement): string {
  if (item.replaces_device) return "Moving from the app on a registered phone to a passkey";
  if (item.replaces_passkey) return "Replacing the current passkey";
  return "Setting up a passkey";
}

/** Students who use a browser passkey instead of the app ask for a new one here. Same pattern as phone replacements. */
export function AdminPasskeyReplacements() {
  const resource = useAdminResource(() => assuranceApi.passkeyReplacements(), "passkey-replacements", 30_000);
  const [target, setTarget] = useState<Target | null>(null);
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteError = validateNote(note);
  const approve = target?.decision === "approve";
  const close = () => { setTarget(null); setNote(""); setTouched(false); setError(null); };

  async function submit() {
    if (!target) return;
    setTouched(true);
    if (noteError) return;
    setBusy(true);
    setError(null);
    try {
      await assuranceApi.decidePasskeyReplacement(target.item.id, target.decision, note.trim());
      close();
      resource.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The decision could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${styles.card} ${styles.busyBox}`} data-busy={resource.refreshing ? "true" : "false"} aria-labelledby="passkey-heading">
      <div className={styles.cardHead}>
        <div>
          <h2 id="passkey-heading" className={styles.cardTitle}>Passkey requests</h2>
          <p className={styles.cardNote}>Some students mark attendance from a web browser and prove it is them with a passkey, which is unlocked by a fingerprint, face or phone passcode. When a student needs a new one, a person checks first. Approve only when you are sure the request is from the student.</p>
        </div>
      </div>
      <SectionState resource={resource} rows={2} empty={{ when: (value) => value.length === 0, title: "No passkey requests", text: "Requests from students appear here." }} />
      {resource.data && resource.data.length > 0 ? (
        <ul className={styles.anomalyList} aria-label="Passkey requests">
          {resource.data.map((item) => (
            <li key={item.id} className={styles.anomalyItem}>
              <div style={{ display: "grid", gap: "0.375rem", minWidth: 0 }}>
                <span style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
                  <span className={styles.strong}>{item.display_name}</span>
                  <span className={`${styles.mono} ${styles.muted}`}>{item.roll_number}</span>
                  <Pill tone={item.status === "PENDING" ? "warn" : "good"}>{item.status === "PENDING" ? "Waiting for a decision" : "Approved, student not set up yet"}</Pill>
                </span>
                <span className={styles.itemMeta}>{what(item)}. Asked {formatRelative(item.requested_at).toLowerCase()} <span className={styles.muted}>({formatDateTime(item.requested_at)})</span></span>
                <p className={styles.anomalyText}>Reason given: {item.reason}</p>
              </div>
              {item.status === "PENDING" ? (
                <span className={styles.tableActions}>
                  <button type="button" className={styles.btnPrimary} disabled={!resource.online} onClick={() => setTarget({ item, decision: "approve" })} aria-label={`Approve the passkey request from ${item.display_name}`}>Approve</button>
                  <button type="button" className={styles.btnDanger} disabled={!resource.online} onClick={() => setTarget({ item, decision: "reject" })} aria-label={`Reject the passkey request from ${item.display_name}`}>Reject</button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <ConfirmDialog
        open={target !== null}
        title={approve ? "Approve this passkey request?" : "Reject this passkey request?"}
        description={target ? (approve ? `${target.item.display_name} will be able to set up a new passkey. Their current way of marking attendance is replaced once they finish.` : `${target.item.display_name} keeps their current way of marking attendance and is not allowed a new passkey.`) : ""}
        confirmLabel={approve ? "Approve" : "Reject"}
        busyLabel="Saving"
        tone={approve ? "primary" : "danger"}
        busy={busy}
        error={error}
        disabled={touched && Boolean(noteError)}
        onConfirm={() => void submit()}
        onClose={close}
      >
        <label className={styles.field}>
          <span className={styles.label}>Note</span>
          <textarea className={`${styles.input} ${styles.textarea}`} value={note} aria-invalid={touched && Boolean(noteError)} aria-describedby="passkey-note-help" onChange={(event) => setNote(event.target.value)} onBlur={() => setTouched(true)} placeholder="For example, checked the student's ID at the help desk" />
          <span id="passkey-note-help" className={touched && noteError ? styles.fieldError : styles.cardNote} style={{ margin: 0 }}>{touched && noteError ? noteError : `Required, at least ${MIN_NOTE} characters. Kept in the audit history.`}</span>
        </label>
      </ConfirmDialog>
    </section>
  );
}
