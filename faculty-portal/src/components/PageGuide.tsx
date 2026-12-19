"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { CircleHelp, Lightbulb, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { guideFor } from "@/lib/page-guides";
import { usePortalData } from "./FacultyPortalProvider";
import { useProjectorUi } from "./PortalUiState";
import { PageGuideArt } from "./PageGuideArt";
import styles from "./page-guide.module.css";

const key = (id: string) => `offlineqr.guide.${id}`;

/** "About this page": opens by itself on the first visit to each page, then on request. */
export function PageGuide() {
  const pathname = usePathname();
  const { authReady, facultyIdentity, passwordChangeRequired } = usePortalData();
  const { projectorMode } = useProjectorUi();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const nextRef = useRef<HTMLButtonElement>(null);
  const guide = authReady ? guideFor(pathname, Boolean(facultyIdentity)) : null;
  // Never cover the projected QR code or a forced password change.
  const hidden = projectorMode || passwordChangeRequired;
  const id = hidden ? null : guide?.id ?? null;

  useEffect(() => {
    setOpen(false);
    setStep(0);
    // Record drawers open on top of their list page, which already showed its own guide; never stack a second one.
    if (!id || id === "sign-in" || id === "admin-student" || id === "admin-device") return;
    try {
      if (!window.localStorage.getItem(key(id))) setOpen(true);
    } catch { /* Storage blocked: the button still works. */ }
  }, [id]);

  if (!guide || hidden) return null;

  const last = guide.sections.length - 1;
  const current = Math.min(step, last);
  const section = guide.sections[current];

  const change = (next: boolean) => {
    setOpen(next);
    if (!next) try { window.localStorage.setItem(key(guide.id), "seen"); } catch { /* ignore */ }
  };

  return (
    <>
      <Button variant="outline" onClick={() => { setStep(0); setOpen(true); }} className="fixed right-4 bottom-24 z-30 h-11 gap-2 rounded-full bg-card px-4 shadow-md lg:bottom-4">
        <CircleHelp aria-hidden="true" />About this page
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent className={styles.dialog} initialFocus={nextRef} showCloseButton={false} onKeyDown={(event) => {
          if (event.key === "ArrowRight") setStep((value) => Math.min(value + 1, last));
          if (event.key === "ArrowLeft") setStep((value) => Math.max(value - 1, 0));
        }}>
          <DialogPrimitive.Close className={styles.close} aria-label="Close guide"><X aria-hidden="true" /></DialogPrimitive.Close>
          <DialogHeader className={styles.head}>
            <DialogTitle className="text-xl font-bold">{guide.title}</DialogTitle>
            <DialogDescription>{guide.purpose}</DialogDescription>
          </DialogHeader>
          <div className={styles.body}>
            <div className={styles.window}>
              <div className={styles.chrome} aria-hidden="true"><i /><i /><i /></div>
              <div className={styles.map} role="group" aria-label={`Map of the ${guide.title} page`}>
                {guide.layout.map(([art, column, row], index) => (
                  <button key={guide.sections[index].name} type="button" className={styles.zone} style={{ gridColumn: column, gridRow: row }} aria-pressed={current === index} aria-label={guide.sections[index].name} onClick={() => setStep(index)}>
                    <span className={styles.pin} aria-hidden="true">{index + 1}</span>
                    <PageGuideArt art={art} />
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.story} aria-live="polite">
              <div key={current} className={styles.step}>
                <p className="text-muted-foreground">Part {current + 1} of {guide.sections.length}</p>
                <h3>{section.name}</h3>
                <p className={styles.what}>{section.shows}</p>
                <div className={styles.why}><Lightbulb aria-hidden="true" /><p><strong>Why it is here. </strong>{section.why}</p></div>
              </div>
            </div>
          </div>
          <div className={styles.foot}>
            <Button variant="ghost" className="h-11" disabled={current === 0} onClick={() => setStep(current - 1)}>Back</Button>
            <div className={styles.dots} aria-hidden="true">{guide.sections.map((item, index) => <span key={item.name} data-on={index === current} />)}</div>
            <Button ref={nextRef} className="h-11 px-5" onClick={() => current === last ? change(false) : setStep(current + 1)}>{current === last ? "Got it" : "Next"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
