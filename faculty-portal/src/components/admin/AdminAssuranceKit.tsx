"use client";

import { Lock } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { isForbidden } from "./AdminStates";
import { ResourceState, silk as styles, type Resource } from "./AdminKit";

/** Like ResourceState, but a forbidden answer gets its own explanation instead of a generic failure. */
export function SectionState<T>({ resource, rows, empty }: { resource: Resource<T>; rows?: number; empty?: { when: (data: T) => boolean; title: string; text: string } }) {
  if (resource.error && !resource.data && isForbidden(resource.error)) {
    return (
      <div role="alert" className={styles.state}>
        <span className={`${styles.stateIcon} ${styles.stateIconWarn}`}><Lock aria-hidden="true" /></span>
        <h3 className={styles.stateTitle}>Administrator access required</h3>
        <p className={styles.stateText}>This part of the console is only for ICT administrators. Ask an administrator to open it for you.</p>
      </div>
    );
  }
  return <ResourceState resource={resource} rows={rows} empty={empty} />;
}

/** One confirm dialog for every action on this page: says what will happen, can collect a note, and shows a failure in place. */
export function ConfirmDialog({ open, title, description, confirmLabel, busyLabel, tone = "primary", busy, error, disabled, onConfirm, onClose, children }: {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  busyLabel: string;
  tone?: "primary" | "danger";
  busy: boolean;
  error: string | null;
  disabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent className={`${styles.tokens} ${styles.dialog}`}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        {error ? <p role="alert" className={styles.errorText}>{error}</p> : null}
        <DialogFooter>
          <button type="button" className={styles.btn} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className={tone === "danger" ? styles.btnDanger : styles.btnPrimary} disabled={busy || disabled} onClick={onConfirm}>{busy ? busyLabel : confirmLabel}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
