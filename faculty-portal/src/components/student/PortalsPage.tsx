"use client";

import { useState } from "react";
import { useStudent } from "./StudentProvider";
import { ExternalIcon, InfoIcon, Loading, useGuard } from "./StudentUi";
import s from "./student.module.css";

// Set at build time. Only https links are accepted, so a typo can never send a student somewhere unsafe.
const ACADEMIC = process.env.NEXT_PUBLIC_ACADEMIC_PORTAL_URL ?? "";
const LEARNING = process.env.NEXT_PUBLIC_LEARNING_PORTAL_URL ?? "";

export function safeUrl(value: string): string | null {
  try { const url = new URL(value); return url.protocol === "https:" && url.hostname ? url.href : null; } catch { return null; }
}

type Tile = { id: string; title: string; subtitle: string; url: string | null };

export function PortalsPage() {
  const st = useStudent();
  const ok = useGuard({ session: true });
  const [about, setAbout] = useState(false);
  const [help, setHelp] = useState<string | null>(null);
  if (!ok) return <Loading />;

  const tiles: Tile[] = [
    { id: "academic", title: "Academic portal", subtitle: "Academic profile, examinations, fees and records", url: safeUrl(ACADEMIC) },
    { id: "learning", title: "Learning portal", subtitle: "Course resources and classroom learning tools", url: safeUrl(LEARNING) },
  ];
  const missing = tiles.some((t) => !t.url);

  return (
    <>
      <header className={s.greetBlock}>
        <div className={s.row}>
          <h1 className={s.greeting}>Institution services</h1>
          <button type="button" className={s.iconButton} onClick={() => setAbout((v) => !v)} aria-expanded={about} aria-label="About services"><InfoIcon /></button>
        </div>
        <p className={s.dateLine}>Open the university services connected to your academic life.</p>
      </header>
      {about ? (
        <section className={s.banner} role="note">
          <div className={s.bannerTitle}>About institution services</div>
          <p className={s.small}>These tiles open your institution's own websites in your browser. OfflineQR does not sign you in to them or see what you do there.</p>
          <p className={s.small}>Attendance and scanning work without any of these services.</p>
        </section>
      ) : null}

      <ul className={s.courseList}>
        {tiles.map((t) => {
          const body = (
            <>
              <div className={s.row}>
                <div className={s.itemMain}>
                  <div className={s.itemTitle}>{t.title}</div>
                  <div className={s.itemSub}>{t.subtitle}</div>
                </div>
                <span className={`${s.chip} ${t.url ? "" : s.chipMuted}`}>{t.url ? "Ready" : "Not set up"}</span>
              </div>
              <div className={s.row}>
                <span className={s.itemSub}>{t.url ? "Opens in your browser" : "Shows who to contact"}</span>
                <span className={s.chev}>{t.url ? <ExternalIcon /> : <InfoIcon />}</span>
              </div>
            </>
          );
          return (
            <li key={t.id}>
              {t.url ? (
                <a className={s.courseCard} href={t.url} target="_blank" rel="noopener noreferrer">{body}</a>
              ) : (
                <button type="button" className={`${s.courseCard} ${s.cardButton}`} onClick={() => setHelp(help === t.id ? null : t.id)} aria-expanded={help === t.id}>{body}</button>
              )}
              {help === t.id ? (
                <div className={`${s.banner} ${s.bannerWarn}`} role="note">
                  <div className={s.bannerTitle}>{t.title} is not linked yet</div>
                  <p className={s.small}>This app has not been linked to your institution's {t.title.toLowerCase()} yet, so there is nothing to open. Your attendance and scanning are not affected.</p>
                  <p className={s.small}>Who to contact: your department or academic office, the university IT helpdesk, or your class coordinator or faculty advisor.</p>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {missing ? <p className={s.small}>Some services are not linked. They appear here once your institution configures them.</p> : null}
      {!st.online ? <p className={s.small}>You are offline. Services open once you have a connection.</p> : null}
    </>
  );
}
