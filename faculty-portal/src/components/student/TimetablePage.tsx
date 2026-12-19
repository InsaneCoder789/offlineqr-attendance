"use client";

import { Clock3, MapPin, Scan } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { suggestHomeScreenInstall } from "@/lib/student/platform";
import { formatWhen } from "@/lib/student/copy";
import { durationText, featured, greeting, longDate, nextClassDay, sameDay, scheduleFor, shortDate, stripDays, WEEKDAYS_SHORT, type ScheduleItem } from "@/lib/student/schedule";
import { useStudent } from "./StudentProvider";
import { Banner, ChevronIcon, Loading, useGuard } from "./StudentUi";
import s from "./student.module.css";

const PHASE_LABEL = { now: "Now", upcoming: "Next", done: "Done" } as const;

function Row({ item, next }: { item: ScheduleItem; next: boolean }) {
  const label = item.phase === "upcoming" && !next ? null : item.phase === "upcoming" ? "Next" : PHASE_LABEL[item.phase];
  return (
    <li className={`${s.classRow} ${item.phase === "done" ? s.classDone : ""}`}>
      <div className={`${s.classTime} ${s.mono}`}><strong>{item.start}</strong><span>{item.end}</span></div>
      <div className={s.itemMain}>
        <div className={s.itemTitle}>{item.courseName || item.courseCode}</div>
        <div className={s.itemSub}>{item.courseCode}, room {item.room}, {durationText(item.length)}</div>
      </div>
      {label ? <span className={`${s.chip} ${item.phase === "now" ? "" : s.chipMuted}`}>{label}</span> : null}
    </li>
  );
}

export function TimetablePage() {
  const st = useStudent();
  const ok = useGuard({ session: true, passkey: true });
  const [now, setNow] = useState(() => new Date());
  const [picked, setPicked] = useState<Date | null>(null);
  useEffect(() => { const id = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(id); }, []);

  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const date = picked ?? now;
  const isToday = sameDay(date, now);
  const items = useMemo(() => scheduleFor(st.bootstrap, date, now), [st.bootstrap, date, now]);
  const hero = isToday ? featured(items, now) : null;
  const days = useMemo(() => stripDays(date), [date]);
  const spot = st.spotChecks[0];
  if (!ok) return <Loading />;

  const first = st.profile?.display_name.split(" ")[0];
  const firstUpcoming = items.find((i) => i.phase === "upcoming");
  const hasTimetable = Boolean(st.bootstrap?.timetable_entries?.length);
  const jump = nextClassDay(st.bootstrap, date, now);
  const later = isToday ? items.filter((i) => i.phase !== "done" && i.id !== hero?.item.id) : items;
  const earlier = isToday ? items.filter((i) => i.phase === "done") : [];
  const step = (n: number) => { const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + n); setPicked(sameDay(d, now) ? null : d); };

  return (
    <>
      {spot ? (
        <Banner tone="warn" title="Your teacher asked for a quick re-check">
          <p className={s.small}>{spot.course_name}. Scan the code on the screen again before {formatWhen(spot.expires_at)}.</p>
          <Link className={s.button} href={`/student/scan?spot=${encodeURIComponent(spot.spot_check_id)}`}>Do the re-check</Link>
        </Banner>
      ) : null}
      {suggestHomeScreenInstall(st.platform) ? (
        <Banner tone="warn" title="Add this app to your Home Screen">
          <p className={s.small}>{st.platform.ios ? "On iPhone, saved attendance is only safe from being cleared when the app is on your Home Screen." : "On Android, installing gives you a full-screen app and keeps your saved attendance safe, even with no signal."}</p>
          <Link className={s.buttonQuiet} href="/student/install">Show me how</Link>
        </Banner>
      ) : null}
      {st.health && (st.health.primaryWiped || st.health.restored > 0) ? (
        <Banner tone="good" title="Saved scans were recovered">
          <p className={s.small}>Your phone cleared some of its storage, and {st.health.restored} saved {st.health.restored === 1 ? "scan was" : "scans were"} restored from a backup copy.</p>
        </Banner>
      ) : null}

      <header className={s.greetBlock}>
        <h1 className={s.greeting}>{first ? `${greeting(now)}, ${first}` : greeting(now)}</h1>
      </header>

      <nav className={s.strip} aria-label="Choose a day">
        <div className={s.dateControls}>
          <p aria-live="polite">{longDate(date)}</p>
          {!isToday && <button className={s.todayBtn} aria-label="Back to today" type="button" onClick={() => setPicked(null)}>Today</button>}
          <button type="button" className={s.stripArrow} onClick={() => step(-1)} aria-label="Previous day"><span className={s.flip}><ChevronIcon /></span></button>
          <button type="button" className={s.stripArrow} onClick={() => step(1)} aria-label="Next day"><ChevronIcon /></button>
        </div>
        <div
          className={s.stripDays}
          onTouchStart={({ touches }) => {
            swipeStart.current = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null;
          }}
          onTouchCancel={() => { swipeStart.current = null; }}
          onTouchEnd={({ changedTouches }) => {
            const start = swipeStart.current;
            swipeStart.current = null;
            if (!start) return;
            const dx = changedTouches[0].clientX - start.x;
            const dy = changedTouches[0].clientY - start.y;
            if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
          }}
        >
          {days.map((d) => {
            const sel = sameDay(d, date);
            return (
              <button key={d.toISOString()} type="button" className={`${s.stripDay} ${sel ? s.stripOn : ""}`} aria-pressed={sel} aria-label={`${shortDate(d)}${sameDay(d, now) ? ", today" : ""}`} onClick={() => setPicked(sameDay(d, now) ? null : d)}>
                <span className={s.stripWd}>{WEEKDAYS_SHORT[(d.getDay() + 6) % 7]}</span>
                <span className={`${s.stripNum} ${s.mono}`}>{d.getDate()}</span>
                {!sel && sameDay(d, now) ? <span className={s.todayDot} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      </nav>

      {hero ? (
        <section className={s.countCard} aria-label={hero.live ? "Class in progress" : "Next class"}>
          <div className={s.feature}>
            <p className={s.countKicker}><span className={s.livePulse} aria-hidden="true" />{hero.live ? "In progress" : `Starts in ${durationText(hero.minutes)}`}</p>
            <h2 className={s.countName}>{hero.item.courseName || hero.item.courseCode}</h2>
            <p className={s.classMeta}><Clock3 aria-hidden="true" />{hero.item.start} – {hero.item.end}</p>
            <p className={s.classMeta}><MapPin aria-hidden="true" />{hero.item.room}</p>
          </div>
          <Link className={`${s.button} ${s.buttonWide}`} href="/student/scan"><Scan aria-hidden="true" />Scan attendance</Link>
        </section>
      ) : null}

      {!hasTimetable ? (
        <section className={s.emptyCard}>
          <h2 className={s.heading}>No timetable yet</h2>
          <p className={s.lead}>Class times load the first time you are online. They stay on this phone after that.</p>
          {st.online && st.hasToken ? <button type="button" className={s.buttonQuiet} onClick={() => void st.syncNow(true).then(() => st.refresh())}>Sync now</button> : null}
        </section>
      ) : items.length === 0 ? (
        <section className={s.emptyCard}>
          <h2 className={s.heading}>No classes this day</h2>
          <p className={s.lead}>{isToday ? "Nothing is scheduled today. Enjoy the free time." : "Nothing is scheduled. Enjoy the free time."}</p>
          {jump ? <button type="button" className={s.buttonQuiet} onClick={() => setPicked(jump)}>Jump to {shortDate(jump)}</button> : null}
        </section>
      ) : (
        <>
          {isToday && !hero && later.length === 0 ? (
            <section className={s.emptyCard}>
              <h2 className={s.heading}>Classes are over</h2>
              <p className={s.lead}>Today's classes are complete. Attendance stays available offline.</p>
              {jump ? <button type="button" className={s.buttonQuiet} onClick={() => setPicked(jump)}>Jump to {shortDate(jump)}</button> : null}
            </section>
          ) : null}
          {later.length > 0 ? (
            <section aria-labelledby="sched-h">
              <h2 className={s.groupLabel} id="sched-h">{isToday ? "Later today" : "Schedule"}</h2>
              <ul className={s.classList}>{later.map((i) => <Row key={i.id} item={i} next={i === firstUpcoming} />)}</ul>
            </section>
          ) : null}
          {earlier.length > 0 ? (
            <section aria-labelledby="earlier-h">
              <h2 className={s.groupLabel} id="earlier-h">Earlier</h2>
              <ul className={s.classList}>{earlier.map((i) => <Row key={i.id} item={i} next={false} />)}</ul>
            </section>
          ) : null}
        </>
      )}
    </>
  );
}
