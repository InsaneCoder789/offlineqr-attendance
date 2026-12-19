"use client";

import Link from "next/link";
import { formatWhen } from "@/lib/student/copy";
import { useStudent } from "./StudentProvider";
import { Banner, Loading, useGuard } from "./StudentUi";
import s from "./student.module.css";

function megabytes(bytes: number | null): string { return bytes === null ? "unknown" : `${(bytes / 1024 / 1024).toFixed(1)} MB`; }

export function SettingsPage() {
  const st = useStudent();
  const ok = useGuard({ session: true });
  if (!ok) return <Loading />;

  const waiting = st.proofs.filter((p) => p.state === "saved" || p.state === "uploading").length;
  const skew = st.clockSkewMs;
  const clockOff = skew !== null && Math.abs(skew) > 3000;


  return (
    <>
      <p className={s.lead}>This phone's passkey, storage and clock.</p>

      <section className={s.card} aria-labelledby="pk-h">
        <h2 className={s.heading} id="pk-h">Passkey</h2>
        {st.credential ? (
          <>
            <p className={s.lead}>Set up on {formatWhen(st.credential.created_at ?? "")}. Status: {st.credential.status === "ACTIVE" ? "active" : "not active"}.</p>
            <p className={s.small}>{st.credential.attestation === "HARDWARE" ? "The college could confirm it is held in your phone's secure chip." : "Held by your phone. Most phones do not tell the college which chip holds it, and that is normal."}</p>
          </>
        ) : <p className={s.lead}>No passkey on this phone yet.</p>}
        <Link className={s.buttonQuiet} href="/student/enrol">{st.credential ? "Set up again on this phone" : "Set up passkey"}</Link>
        {st.credential ? <p className={s.small}>Setting up again, or moving to a new phone, needs ICT approval.</p> : null}
      </section>

      <section className={s.card} aria-labelledby="st-h">
        <h2 className={s.heading} id="st-h">Storage health</h2>
        <ul className={s.list}>
          <li className={s.listItem}><span>Scans waiting to send</span><strong>{waiting}</strong></li>
          <li className={s.listItem}><span>Scans kept on this phone</span><strong>{st.proofs.length}</strong></li>
          <li className={s.listItem}><span>Storage protected from clearing</span><strong>{st.storage?.persisted === true ? "Yes" : st.storage?.persisted === false ? "Not guaranteed" : "Unknown"}</strong></li>
          <li className={s.listItem}><span>Backup copy of scans</span><strong>{st.health?.mirrorWorking === false ? "Not working" : "Working"}</strong></li>
          <li className={s.listItem}><span>Space used</span><strong>{megabytes(st.storage?.usageBytes ?? null)}</strong></li>
          <li className={s.listItem}><span>Installed as an app</span><strong>{st.platform.standalone ? "Yes" : "No"}</strong></li>
        </ul>
        {st.health?.primaryWorking === false ? <Banner tone="bad" title="This browser blocked its main storage"><p className={s.small}>Scans are still kept in a backup copy, but private browsing or low storage can lose them. Use the app from your Home Screen.</p></Banner> : null}
        {st.health && st.health.restored > 0 ? <Banner tone="good" title="Scans were recovered"><p className={s.small}>{st.health.restored} saved {st.health.restored === 1 ? "scan was" : "scans were"} restored from the backup copy after the browser cleared storage.</p></Banner> : null}
        {st.storage?.persisted === false && !st.platform.standalone ? <p className={s.small}>Add the app to your Home Screen to keep your saved scans from being cleared.</p> : null}
        <button type="button" className={s.buttonQuiet} onClick={() => void st.syncNow(true)} disabled={!st.online || !st.hasToken || waiting === 0}>Send saved scans now</button>
      </section>

      <section className={s.card} aria-labelledby="clk-h">
        <h2 className={s.heading} id="clk-h">Phone clock</h2>
        {clockOff ? <Banner tone="warn" title="Your phone's clock looks off"><p className={s.small}>It differs from the college server by about {Math.round(Math.abs(skew!) / 1000)} seconds. Codes change every 5 seconds, so turn on automatic date and time in your phone settings.</p></Banner> : <p className={s.lead}>{skew === null ? "Checked the next time you are online." : "Your phone's clock matches the college server."}</p>}
      </section>
      <p className={s.small}>Version 1. {st.online ? "Online" : "Offline"}.</p>
    </>
  );
}
