"use client";

import { ClipboardCheck, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { usePortalData } from "./FacultyPortalProvider";
import { useAttestationUi, usePortalUiActions } from "./PortalUiState";
import { initials } from "./LiveWidgets";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import styles from "./faculty/faculty-silk.module.css";

const reasons = [
  "Student device failure",
  "QR scanning failure",
  "Local connectivity failure",
  "Device registration problem",
  "System error",
  "Other approved reason",
];

export function AttestationDialog() {
  const { confirmAttestation, loading, error } = usePortalData();
  const { attestationReason, confirmStudent } = useAttestationUi();
  const { setAttestationReason, setConfirmStudent } = usePortalUiActions();

  return (
    <Dialog open={Boolean(confirmStudent)} onOpenChange={(open) => { if (!open && !loading) setConfirmStudent(null); }}>
      <DialogContent className={`${styles.tokens} max-h-[92dvh] overflow-y-auto sm:max-w-md`}>
        <DialogHeader>
          <DialogTitle>Attest attendance</DialogTitle>
          <DialogDescription>Record this student as present when their device cannot. The exception is audited.</DialogDescription>
        </DialogHeader>
        {confirmStudent ? (
          <div className={styles.person} style={{ padding: "0.75rem", borderRadius: 14, border: "1px solid var(--hairline)", background: "#fff" }}>
            <span className={styles.avatar} aria-hidden="true">{initials(confirmStudent.display_name)}</span>
            <div><span className={styles.personName}>{confirmStudent.display_name}</span><span className={`${styles.mono} ${styles.muted}`}>{confirmStudent.roll_number}</span></div>
          </div>
        ) : null}
        <fieldset className={styles.reasons}>
          <legend className={styles.label} style={{ marginBottom: "0.5rem" }}>Reason</legend>
          {reasons.map((reason) => (
            <label key={reason} className={styles.reason}>
              <input type="radio" name="attestation-reason" value={reason} checked={attestationReason === reason} onChange={() => setAttestationReason(reason)} />
              <span>{reason}</span>
            </label>
          ))}
        </fieldset>
        {error ? (
          <div className={`${styles.banner} ${styles.bannerBad}`} role="alert">
            <TriangleAlert aria-hidden="true" />
            <div className={styles.bannerBody}><strong>Attestation not recorded</strong><span>{error}</span></div>
          </div>
        ) : null}
        <p className={styles.note} role="note">
          <ShieldCheck aria-hidden="true" />
          <span>The record includes your faculty identity, the time, the reason and the faculty attestation method.</span>
        </p>
        <div className={styles.dialogFoot}>
          <button type="button" className={styles.btn} disabled={loading} onClick={() => setConfirmStudent(null)}>Cancel</button>
          <button type="button" className={styles.btnPrimary} disabled={loading || !confirmStudent || !attestationReason} aria-busy={loading} onClick={() => void confirmAttestation()}>
            {loading ? <RefreshCw className={styles.spin} aria-hidden="true" /> : <ClipboardCheck aria-hidden="true" />}
            {loading ? "Recording" : "Confirm present"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
