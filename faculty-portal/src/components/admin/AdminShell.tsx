"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Gauge, LogOut, ScanEye, ShieldCheck, Smartphone, UsersRound, GraduationCap } from "lucide-react";
import "@fontsource-variable/manrope";
import { usePortalData } from "../FacultyPortalProvider";
import { initials } from "@/lib/admin-format";
import styles from "./admin-silk.module.css";
import { ReconnectingStrip } from "./AdminKit";

const nav = [
  { href: "/admin", label: "Overview", icon: Gauge },
  { href: "/admin/students", label: "Students", icon: GraduationCap },
  { href: "/admin/devices", label: "Devices", icon: Smartphone },
  { href: "/admin/faculty", label: "Faculty", icon: UsersRound },
  { href: "/admin/assurance", label: "Assurance", icon: ScanEye },
] as const;

export function adminNavActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The ICT admin portal frame. Separate from the faculty shell by design. */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { facultyIdentity, switchFaculty, online, phase, error } = usePortalData();
  const name = facultyIdentity?.display_name ?? "Administrator";
  const signOut = () => void switchFaculty();

  return (
    <div className={`${styles.tokens} ${styles.root}`}>
      <a href="#admin-main" className={styles.skip}>Skip to content</a>
      <div className={styles.layout}>
        <aside className={styles.side} aria-label="Administration">
          <Link href="/admin" className={styles.brand}>
            <span className={styles.logo}><Image src="/branding/offlineqr-mark.svg" alt="" width={26} height={26} priority /></span>
            <span>OfflineQR<span className={styles.brandSub}>ICT administration</span></span>
          </Link>
          <nav aria-label="Primary" className={styles.nav}>
            {nav.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className={styles.navLink} aria-current={adminNavActive(pathname, href) ? "page" : undefined}><Icon aria-hidden="true" />{label}</Link>
            ))}
          </nav>
          <div className={styles.account}>
            <div className={styles.accountRow}>
              <span className={styles.avatar} aria-hidden="true">{initials(name)}</span>
              <span style={{ minWidth: 0, flex: 1 }}><span className={styles.accountName} title={name}>{name}</span><span className={styles.accountMeta}>{online ? "ICT administrator" : "Offline"}</span></span>
            </div>
            <button type="button" className={`${styles.btn} ${styles.btnBlock}`} onClick={signOut}><LogOut aria-hidden="true" />Sign out</button>
          </div>
        </aside>

        <div className={styles.scroller} id="admin-scroll">
          <header className={styles.topbar}>
            <Link href="/admin" className={styles.brand}>
              <span className={styles.logo}><ShieldCheck aria-hidden="true" size={20} color="#0b7d44" /></span>
              <span>OfflineQR<span className={styles.brandSub}>{name}</span></span>
            </Link>
            <button type="button" className={styles.btnGhost} onClick={signOut}><LogOut aria-hidden="true" />Sign out</button>
          </header>
          <ReconnectingStrip portal="admin" phase={phase} />
          <main id="admin-main" tabIndex={-1} className={styles.main} style={{ outline: "none" }}>
            {error ? <div role="alert" className={styles.banner}>{error}</div> : null}
            {children}
          </main>
        </div>
      </div>
      <nav aria-label="Primary" className={styles.bottombar}>
        {nav.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className={styles.tab} aria-current={adminNavActive(pathname, href) ? "page" : undefined}><Icon aria-hidden="true" />{label}</Link>
        ))}
      </nav>
    </div>
  );
}

/** Shown to a faculty account that opens an admin-only address. */
export function AdminUnavailable({ home }: { home: string }) {
  return (
    <div className={`${styles.tokens} ${styles.root}`} style={{ display: "grid", placeItems: "center", padding: "1rem" }}>
      <main className={`${styles.card} ${styles.notice}`}>
        <span className={`${styles.stateIcon} ${styles.stateIconWarn}`}><ShieldCheck aria-hidden="true" /></span>
        <h1 className={styles.title}>This page is not available for your account</h1>
        <p className={styles.lede}>Administration is limited to ICT administrators. Your faculty workspace has your classes, attendance and records.</p>
        <Link href={home} className={styles.btnPrimary} style={{ width: "fit-content" }}>Go to my dashboard</Link>
      </main>
    </div>
  );
}
