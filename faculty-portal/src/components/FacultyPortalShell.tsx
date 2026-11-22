"use client";

import "@fontsource-variable/manrope";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CalendarDays, ClipboardCheck, LayoutDashboard, LogOut, QrCode, UserRound, Wifi, WifiOff } from "lucide-react";
import { facultyInitials } from "@/lib/format";
import { usePortalData } from "./FacultyPortalProvider";
import { useProjectorUi } from "./PortalUiState";
import { PortalErrorAlert } from "./PortalErrorAlert";
import { LoginPage } from "./LoginPage";
import { QrPanel } from "./QrPanel";
import { AttestationDialog } from "./AttestationDialog";
import { AdminShell, AdminUnavailable } from "./admin/AdminShell";
import { decidePortalRoute } from "@/lib/portal-route";
import styles from "./faculty/faculty-silk.module.css";
import { ReconnectingStrip } from "./faculty/FacultyKit";
import { SyncDrawer } from "./faculty/SyncDrawer";

const navItems = [
  { href: "/dashboard", label: "Dashboard", short: "Home", icon: LayoutDashboard },
  { href: "/classes", label: "My classes", short: "Classes", icon: CalendarDays },
  { href: "/attendance", label: "Live attendance", short: "Live", icon: QrCode },
  { href: "/records", label: "Records", short: "Records", icon: ClipboardCheck },
  { href: "/settings", label: "Profile and security", short: "Profile", icon: UserRound },
] as const;

function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function FacultyPortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { facultyIdentity, authReady, online, phase, queue, error, errorKind, passwordChangeRequired, session, switchFaculty } = usePortalData();
  const { projectorMode } = useProjectorUi();
  const [syncOpen, setSyncOpen] = useState(false);
  const mustChangePassword = Boolean(facultyIdentity) && passwordChangeRequired;
  const decision = decidePortalRoute({ authReady, signedIn: Boolean(facultyIdentity), role: facultyIdentity?.access_role, pathname, mustChangePassword });
  const redirectTo = decision.kind === "redirect" ? decision.to : null;
  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  if (decision.kind === "login") return <LoginPage />;
  if (decision.kind === "unavailable") return <AdminUnavailable home={decision.home} />;
  if (decision.kind !== "render" || !facultyIdentity) {
    return <main className={`${styles.tokens} ${styles.root} ${styles.opening}`} role="status">Opening your workspace</main>;
  }
  // ICT administrators get their own portal, never the faculty shell.
  if (decision.portal === "admin") return <AdminShell>{children}</AdminShell>;
  if (projectorMode && session) return <div className={styles.tokens}><QrPanel projector /></div>;

  const name = facultyIdentity.display_name || "Faculty member";
  const signOut = () => void switchFaculty();

  return (
    <div className={`${styles.tokens} ${styles.root}`}>
      <a href="#main-content" className={styles.skip}>Skip to content</a>
      <div className={styles.layout}>
        <aside className={styles.side} aria-label="Faculty workspace">
          <Link href="/dashboard" className={styles.brand}>
            <span className={styles.logo}><Image src="/branding/offlineqr-mark.svg" alt="" width={26} height={26} priority /></span>
            <span>OfflineQR<span className={styles.brandSub}>Faculty workspace</span></span>
          </Link>
          <nav aria-label="Primary" className={styles.nav}>
            {navItems.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className={styles.navLink} aria-current={isActivePath(pathname, href) ? "page" : undefined}><Icon aria-hidden="true" />{label}</Link>
            ))}
          </nav>
          <div className={styles.account}>
            <div className={styles.accountRow}>
              <span className={styles.avatar} aria-hidden="true">{facultyInitials(facultyIdentity)}</span>
              <span style={{ minWidth: 0 }}>
                <span className={styles.accountName} title={name}>{name}</span>
                <span className={styles.accountMeta}>{online ? <Wifi aria-hidden="true" /> : <WifiOff aria-hidden="true" />}<span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{facultyIdentity.designation || "Faculty"}{online ? "" : ", offline"}</span></span>
              </span>
            </div>
            <button type="button" className={`${styles.btn} ${styles.btnBlock}`} onClick={signOut}><LogOut aria-hidden="true" />Sign out</button>
          </div>
        </aside>

        <div className={styles.column}>
          <header className={styles.topbar}>
            <Link href="/dashboard" className={styles.brand} style={{ paddingInline: 0 }}>
              <span className={styles.logo}><Image src="/branding/offlineqr-mark.svg" alt="" width={24} height={24} /></span>
              <span>OfflineQR<span className={styles.brandSub}>{name}</span></span>
            </Link>
            <button type="button" className={styles.btnGhost} onClick={signOut}><LogOut aria-hidden="true" />Sign out</button>
          </header>
          <ReconnectingStrip portal="faculty" phase={phase} queued={queue.length} onOpen={() => setSyncOpen(true)} />
          <div className={styles.scroller}>
          <main id="main-content" tabIndex={-1} className={styles.main}>
            {mustChangePassword && errorKind !== "password_change_required" ? (
              <PortalErrorAlert kind="password_change_required" message="Your account uses a temporary password. Set a new password before using the portal." showSettingsLink={pathname !== "/settings"} />
            ) : null}
            {error && errorKind !== "offline" ? (
              <PortalErrorAlert kind={errorKind} message={error} title={errorKind === "generic" || errorKind === null ? "Some live data is unavailable" : undefined} showSettingsLink={pathname !== "/settings"} />
            ) : null}
            {children}
          </main>
          </div>
        </div>
      </div>
      <nav aria-label="Primary" className={styles.bottombar}>
        {navItems.map(({ href, short, label, icon: Icon }) => (
          <Link key={href} href={href} className={styles.tab} aria-label={label} aria-current={isActivePath(pathname, href) ? "page" : undefined}><Icon aria-hidden="true" /><span>{short}</span></Link>
        ))}
      </nav>
      <AttestationDialog />
      <SyncDrawer open={syncOpen} onClose={() => setSyncOpen(false)} />
    </div>
  );
}
