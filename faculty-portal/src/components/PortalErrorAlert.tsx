import Link from "next/link";
import { KeyRound, LogIn, TriangleAlert, Timer, WifiOff, ServerCrash } from "lucide-react";
import type { PortalErrorKind } from "../lib/portal-errors";
import styles from "./faculty/faculty-silk.module.css";

const presentation: Record<PortalErrorKind, { title: string; icon: typeof TriangleAlert }> = {
  password_change_required: { title: "Change your temporary password", icon: KeyRound },
  session_expired: { title: "Your session has ended", icon: LogIn },
  rate_limited: { title: "Too many requests", icon: Timer },
  offline: { title: "You are offline", icon: WifiOff },
  service_unavailable: { title: "Attendance service unavailable", icon: ServerCrash },
  generic: { title: "Something went wrong", icon: TriangleAlert },
};

/** Shows the real server message with a title and action that match the failure category. */
export function PortalErrorAlert({
  message,
  kind,
  title,
  showSettingsLink = true,
}: {
  message: string;
  kind: PortalErrorKind | null;
  title?: string;
  showSettingsLink?: boolean;
}) {
  const view = presentation[kind ?? "generic"];
  const Icon = view.icon;
  const soft = kind === "offline" || kind === "password_change_required" || kind === "rate_limited";
  return (
    <div role={kind === "offline" ? "status" : "alert"} className={`${styles.banner} ${soft ? "" : styles.bannerBad}`}>
      <Icon aria-hidden="true" />
      <div className={styles.bannerBody}>
        <strong>{title ?? view.title}</strong>
        <span>
          {message}
          {kind === "password_change_required" && showSettingsLink ? (
            <> <Link href="/settings" style={{ color: "inherit", textDecoration: "underline", textUnderlineOffset: 2 }}>Go to password settings</Link></>
          ) : null}
          {kind === "offline" ? " Saved institutional data remains visible where available." : null}
        </span>
      </div>
    </div>
  );
}
