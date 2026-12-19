"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { haptic, installGlobalHaptics } from "@/lib/student/haptics";
import { useStudent } from "./StudentProvider";
import { BackHeader, AppsIcon, CalendarIcon, FactCheckIcon, ScanIcon, SyncIcon } from "./StudentUi";
import s from "./student.module.css";

/** The four tabs, in the same order and with the same names as the Flutter app. */
const NAV = [
  { href: "/student", label: "Timetable", icon: <CalendarIcon /> },
  { href: "/student/attendance", label: "Attendance", icon: <FactCheckIcon /> },
  { href: "/student/scan", label: "Scan", icon: <ScanIcon /> },
  { href: "/student/portals", label: "Portals", icon: <AppsIcon /> },
];

const BARE = ["/student/sign-in", "/student/password", "/student/install", "/student/enrol"];

const detailHeaders: Record<string, React.ComponentProps<typeof BackHeader>> = {
  "/student/profile": { href: "/student", backLabel: "Back to timetable", title: "Profile", heading: true },
  "/student/history": { href: "/student/profile", backLabel: "Back to profile", title: "Upload queue", heading: true },
  "/student/settings": { href: "/student/profile", backLabel: "Back to profile", title: "Attendance device", heading: true },
  "/student/attendance/course": { href: "/student/attendance", backLabel: "Back to attendance", title: "Course attendance" },
  "/student/receipt": { href: "/student", backLabel: "Back to timetable", title: "Scan receipt" },
  "/student/install": { href: "/student", backLabel: "Back to timetable", title: "Installation" },
  "/student/enrol": { href: "/student/settings", backLabel: "Back to attendance device", title: "Passkey setup" },
};

function initials(name: string | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function isActive(pathname: string, href: string): boolean {
  return href === "/student" ? pathname === "/student" : pathname === href || pathname.startsWith(`${href}/`);
}

export function StudentFrame({ children }: { children: React.ReactNode }) {
  const pathname = (usePathname() ?? "").replace(/\/$/, "") || "/student";
  const st = useStudent();
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => (rootRef.current ? installGlobalHaptics(rootRef.current) : undefined), []);
  // Light only for now: keep the page behind the app light so an overscroll edge never shows dark.
  useEffect(() => {
    const root = document.documentElement;
    root.style.backgroundColor = "#f4f7f3";
    root.style.colorScheme = "light";
    return () => { root.style.backgroundColor = ""; root.style.colorScheme = ""; };
  }, []);
  // Opening any screen fetches the latest attendance, so a mark made a moment ago shows up without waiting.
  const { refresh, hasToken } = st;
  useEffect(() => { if (hasToken) void refresh(); }, [pathname, hasToken, refresh]);
  const detail = detailHeaders[pathname];
  const profilePage = pathname === "/student/profile";
  const bare = BARE.includes(pathname) || !st.profile || profilePage;
  const waiting = st.proofs.filter((p) => p.state === "saved" || p.state === "uploading").length;
  const syncing = st.syncStatus === "syncing";
  const syncLabel = syncing ? "Syncing" : !st.online || st.syncStatus === "offline" ? "Offline" : st.syncStatus === "sign_in" ? "Sign in to sync" : waiting > 0 ? `${waiting} waiting` : st.lastSync ? "Synced" : "Sync";
  const syncTone = st.syncStatus === "offline" || !st.online || st.syncStatus === "sign_in" || waiting > 0 ? s.syncWarn : "";
  return (
    <div ref={rootRef} className={`${s.root} ${bare ? "" : s.withRail}`}>
      <a className={s.skip} href="#student-main">Skip to content</a>
      <div className={s.frame}>
        {detail ? <BackHeader {...detail} /> : <header className={s.appBar}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={s.logo} src="/student-icon-192.png" alt="" width={40} height={40} />
          <div className={s.wordmark}>OfflineQR</div>
          {!bare ? (
            <>
              <button type="button" className={`${s.syncPill} ${syncTone}`} onClick={() => void st.syncNow(true)} disabled={syncing || !st.online || !st.hasToken} aria-label={`${syncLabel}. Sync now`}>
                <span className={syncing ? s.spin : undefined}><SyncIcon /></span>
                <span className={s.syncText}>{syncLabel}</span>
              </button>
              <Link href="/student/profile" className={s.avatar} aria-label={`Profile, ${st.profile?.display_name ?? ""}`}>{initials(st.profile?.display_name)}</Link>
            </>
          ) : null}
        </header>}
        {st.installNotice ? (
          <div style={{ padding: "0.75rem 1rem 0" }}>
            <div className={`${s.banner} ${s.bannerGood}`} role="status">
              <div className={s.bannerTitle}>OfflineQR is installed</div>
              <p className={s.small}>{st.platform.ios ? "It now opens full screen from your Home Screen." : "It now opens full screen from your Home screen or app list."} Your saved scans are kept safe, even with no signal.</p>
              <button type="button" className={s.button} onClick={st.dismissInstallNotice}>Got it</button>
            </div>
          </div>
        ) : null}
        {st.profile && !st.hasToken && st.online && pathname !== "/student/sign-in" && st.proofs.some((p) => p.state === "saved" || p.state === "uploading") ? (
          <div style={{ padding: "0.75rem 1rem 0" }}>
            <div className={`${s.banner} ${s.bannerWarn}`} role="status">
              <div className={s.bannerTitle}>Sign in to send your saved scan</div>
              <p className={s.small}>Your scan is safe on this phone. Sign in once and it is sent to the college straight away.</p>
              <Link className={s.button} href="/student/sign-in">Sign in</Link>
            </div>
          </div>
        ) : null}
        {st.newVersion ? (
          <div className={s.updateBar} role="status">
            <div>
              <strong>A new version is ready</strong>
              <span>Refresh to get the latest update. Your saved scans stay on this phone.</span>
            </div>
            <button type="button" className={s.button} onClick={() => window.location.reload()}>Refresh</button>
          </div>
        ) : null}
        {st.updateReady ? (
          <div style={{ padding: "0.75rem 1rem 0" }}>
            <div className={`${s.banner} ${s.bannerGood}`} role="status">
              <div className={s.bannerTitle}>A new version is ready</div>
              <button type="button" className={s.button} onClick={st.applyUpdate}>Update now</button>
            </div>
          </div>
        ) : null}
        <main key={pathname} id="student-main" className={`${s.main} ${bare ? s.mainBare : ""}`}>{children}</main>
      </div>
      {bare ? null : (
        <nav className={s.nav} aria-label="Main">
          <div className={s.navInner}>
            {NAV.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link key={item.href} href={item.href} title={item.label} className={s.navLink} aria-current={active ? "page" : undefined} onClick={() => { if (!active) haptic("select"); }}>
                  <span className={s.navIcon}>{item.icon}</span>
                  <span className="sr-only">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
