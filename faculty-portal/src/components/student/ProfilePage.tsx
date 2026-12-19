"use client";

import { CircleHelp, Database, History, LogOut, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { formatWhen } from "@/lib/student/copy";
import { useStudent } from "./StudentProvider";
import { ChevronIcon, InfoIcon, Loading, ShieldIcon, useGuard } from "./StudentUi";
import s from "./student.module.css";

function Group({ label, children }: { label: string; children: ReactNode }) {
  return <section className={s.group}><h2 className={s.groupLabel}>{label}</h2><div className={s.groupBody}>{children}</div></section>;
}

function Entry({ icon, title, status, href, children }: {
  icon: ReactNode; title: string; status?: ReactNode; href?: string; children?: ReactNode;
}) {
  const head = (
    <>
      <span aria-hidden="true" className={s.entryIcon}>{icon}</span>
      <span className={s.itemTitle}>{title}</span>
      {status && <span className={s.entryStatus}>{status}</span>}
      <span className={s.chev}><ChevronIcon /></span>
    </>
  );
  if (href) return <Link className={`${s.entry} ${s.entryHead}`} href={href}>{head}</Link>;
  return (
    <details className={s.entry}>
      <summary className={s.entryHead}>{head}</summary>
      <div className={s.entryBody}>{children}</div>
    </details>
  );
}

export function ProfilePage() {
  const st = useStudent();
  const router = useRouter();
  const ok = useGuard({ session: true });
  const [confirm, setConfirm] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  if (!ok) return <Loading />;

  const waiting = st.proofs.filter((p) => p.state === "saved" || p.state === "uploading").length;
  const review = st.proofs.filter((p) => p.state === "needs_review").length;
  const records = st.bootstrap?.attendance_records ?? [];
  const latest = [...records].sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at))[0];
  const passkey = st.credential?.status === "ACTIVE";

  async function signOut() {
    setSignOutError(null);
    try { await st.signOut(); router.replace("/student/sign-in"); }
    catch (caught) { setConfirm(false); setSignOutError(caught instanceof Error ? caught.message : "Sign out did not work. Try again."); }
  }
  const locked = st.classLock.locked;

  return (
    <>
      {st.profile && (
        <section className={s.identity} aria-label="Student identity">
          <span aria-hidden="true">{st.profile.display_name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase()}</span>
          <div>
            <h2>{st.profile.display_name}</h2>
            <p>Roll number {st.profile.roll_number}</p>
            {st.profile.institutional_email && <p>{st.profile.institutional_email}</p>}
          </div>
        </section>
      )}
      <Group label="Account">
        <Entry icon={<ShieldIcon />} title="Attendance device" href="/student/settings"
          status={<span className={`${s.chip} ${passkey ? "" : s.chipWarn}`}>{st.credential ? (passkey ? "Passkey active" : "Passkey not active") : "No passkey yet"}</span>} />
        <Entry icon={<History />} title="Scan history" href="/student/history" />
        <Entry icon={<RefreshCw />} title="Sync" status={review ? `${review} for review` : waiting ? `${waiting} waiting` : !st.online || st.syncStatus === "offline" ? "Offline" : st.syncStatus === "sign_in" ? "Sign in" : st.syncStatus === "syncing" ? "Syncing" : st.lastSync ? "Up to date" : "Check status"}>
          <dl className={s.facts}>
            <div><dt>Latest record</dt><dd>{latest ? formatWhen(latest.recorded_at) : "None yet"}</dd></div>
            <div><dt>Waiting to upload</dt><dd>{waiting}</dd></div>
            <div><dt>Needs review</dt><dd>{review}</dd></div>
          </dl>
          <p className={s.small}>Saved scans upload by themselves when you are back online.</p>
          <div className={s.row}>
            
            <button type="button" className={s.button} onClick={() => void st.syncNow(true)} disabled={!st.online || !st.hasToken}>Sync now</button>
          </div>
        </Entry>
        <Entry icon={<Database />} title="Offline data">
          <dl className={s.facts}>
            <div><dt>Timetable entries</dt><dd>{st.bootstrap?.timetable_entries?.length ?? 0}</dd></div>
            <div><dt>Attendance rows</dt><dd>{records.length}</dd></div>
          </dl>
          <p className={s.small}>Saved on this phone, so they stay available without internet.</p>
        </Entry>
      </Group>

      <Group label="Support">
        <Entry icon={<CircleHelp />} title="Help">
          <ul className={s.helpList}>
            <li>Missed a scan? Scans made offline upload by themselves once you are connected.</li>
            <li>Changed or lost your phone? Open Attendance device and set up your passkey again. ICT approves the change.</li>
            <li>Anything else: contact your faculty or the ICT help desk with your roll number.</li>
          </ul>
        </Entry>
        <Entry icon={<InfoIcon />} title="About OfflineQR">
          <p className={s.small}>OfflineQR records attendance with signed QR codes, even without internet. Your attendance identity is tied to this phone and checked again on the server.</p>
        </Entry>
      </Group>

      <section className={s.stack}>
        {locked ? (
          <div className={`${s.banner} ${s.bannerWarn}`} role="status">
            <div className={s.bannerTitle}>Sign-out is locked during class</div>
            <p className={s.small}>{st.classLock.course ? `${st.classLock.course} is in progress.` : "Your class is in progress."} While attendance is open, this account stays on this phone and cannot be used on another one. You can sign out after the class ends.</p>
          </div>
        ) : null}
        {signOutError ? <p className={`${s.small} ${s.warnText}`} role="alert">{signOutError}</p> : null}
        {locked ? <button type="button" className={s.buttonDanger} disabled>Sign out after class</button> : confirm ? (
          <>
            <p className={s.lead}>Sign out of this phone?{waiting > 0 ? ` You have ${waiting} saved ${waiting === 1 ? "scan" : "scans"} not yet sent. They stay here and are sent after you sign in again.` : ""}</p>
            <button type="button" className={s.buttonDanger} onClick={() => void signOut()}>Yes, sign out</button>
            <button type="button" className={s.buttonQuiet} onClick={() => setConfirm(false)}>Stay signed in</button>
          </>
        ) : <button type="button" className={s.buttonDanger} onClick={() => setConfirm(true)}><LogOut size={18} />Sign out</button>}
        <p className={s.small}>Version 1. {st.online ? "Online" : "Offline"}.</p>
      </section>
    </>
  );
}
