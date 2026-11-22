"use client";

import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import styles from "./faculty-silk.module.css";

/** Right-side detail drawer: sticky header and footer, scrolling body. Base UI supplies Esc, focus trap, backdrop and scroll lock. */
export function Drawer({ open, onClose, title, description, leading, footer, children }: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  leading?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent side="right" className={`${styles.tokens} ${styles.drawer}`}>
        <div className={styles.drawerHead}>
          {leading}
          <div>
            <SheetTitle className="text-lg font-bold tracking-tight [overflow-wrap:anywhere]">{title}</SheetTitle>
            {description ? <SheetDescription className="mt-0.5 [overflow-wrap:anywhere]">{description}</SheetDescription> : null}
          </div>
        </div>
        <div className={styles.drawerBody}>{children}</div>
        {footer ? <div className={styles.drawerFoot}>{footer}</div> : null}
      </SheetContent>
    </Sheet>
  );
}
