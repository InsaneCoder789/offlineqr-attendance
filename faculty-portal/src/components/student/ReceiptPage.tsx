"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { assuranceWords, formatWhen, nearingGrace, reasonText, STATE_HELP, STATE_LABEL } from "@/lib/student/copy";
import { useStudent } from "./StudentProvider";
import { Banner, Loading, StateChip, useGuard } from "./StudentUi";
import s from "./student.module.css";

export function ReceiptPage() {
  const st = useStudent();
  const ok = useGuard({ session: true });
  // undefined while the address is being read, null when there is no ?id (which is a "not found", never an endless spinner).
  const [id, setId] = useState<string | null | undefined>(undefined);
  useEffect(() => { setId(new URLSearchParams(window.location.search).get("id")); }, []);
  if (!ok || id === undefined) return <Loading />;

  const proof = id ? st.proofs.find((p) => p.proof_id === id) : undefined;
  if (!proof) {
    return (
      <>
        <h1 className={s.title}>Receipt not found</h1>
        <p className={s.lead}>This phone has no saved scan with that number. If you scanned on a different phone, check there.</p>
        <Link className={s.buttonQuiet} href="/student/history">See your history</Link>
      </>
    );
  }

  const sent = proof.state === "uploaded" || proof.state === "needs_review";
  const server = proof.server;
  const stale = (proof.state === "saved" || proof.state === "uploading") && nearingGrace(Date.parse(proof.captured_at), Date.now());
  const waiting = proof.state === "saved" || proof.state === "uploading";
  const tone = proof.state === "rejected" ? "bad" : waiting ? "wait" : proof.state === "needs_review" ? "review" : "good";
  const title = proof.state === "rejected" ? "This scan was not accepted" : waiting ? "Scan saved" : "You are marked present";
  const level = server?.needs_review ? 1 : server?.assurance_level === "HIGH" ? 3 : server?.assurance_level === "OK" ? 2 : server?.assurance_level === "REVIEW" ? 1 : 0;
  const steps: Array<{ label: string; done: boolean; now?: boolean }> = [
    { label: "Saved on this phone", done: true },
    { label: proof.state === "rejected" ? "Reached the server and was declined" : "Uploaded to the college server", done: sent || proof.state === "rejected", now: waiting },
    { label: proof.state === "needs_review" ? "Counted, with a check by your teacher" : "Counted as present", done: sent },
  ];
  return (
    <>
      <section className={`${s.rcHero} ${s.fade}`} data-tone={tone} aria-labelledby="rc-title">
        <span className={s.rcBadge} aria-hidden="true">
          {tone === "bad" ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></svg>
          ) : tone === "wait" ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.8L16 9.6" /></svg>
          )}
        </span>
        <StateChip state={proof.state} />
        <h1 className={s.rcTitle} id="rc-title">{title}</h1>
        <p className={s.rcLead}>{STATE_HELP[proof.state]}</p>
      </section>

      <section className={s.rcCard} aria-label="Scan details">
        {proof.course_label ? <div className={s.rcClass}><span>Class</span><strong>{proof.course_label}</strong></div> : null}
        <dl className={s.rcFacts}>
          <div><dt>Scanned</dt><dd>{formatWhen(proof.captured_at)}</dd></div>
          {proof.room ? <div><dt>Room</dt><dd>{proof.room}</dd></div> : null}
          <div><dt>Receipt</dt><dd className={s.mono}>{proof.proof_id.slice(0, 8)}</dd></div>
          {proof.kind === "spot_check" ? <div><dt>Type</dt><dd>Quick re-check</dd></div> : null}
        </dl>
      </section>

      <section className={s.rcCard} aria-labelledby="where-h">
        <h2 className={s.rcHeading} id="where-h">Where your scan is</h2>
        <ol className={s.rcSteps}>
          {steps.map((step) => (
            <li key={step.label} data-done={step.done ? "true" : "false"} data-now={step.now ? "true" : "false"}>
              <span className={s.rcDot} aria-hidden="true">{step.done ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 12.5 4 4 8-9" /></svg> : null}</span>
              <span>{step.label}</span>
            </li>
          ))}
        </ol>
        {waiting ? (
          <div className={s.rcActions}>
            {proof.last_error ? <p className={s.small}>{proof.last_error}</p> : null}
            {proof.attempts > 0 ? <p className={s.small}>Tried {proof.attempts} {proof.attempts === 1 ? "time" : "times"} so far.</p> : null}
            <button type="button" className={s.buttonQuiet} onClick={() => void st.syncNow(true)} disabled={!st.online || st.syncStatus === "syncing"}>{st.syncStatus === "syncing" ? "Sending" : "Send now"}</button>
            {!st.hasToken ? <Link className={s.button} href="/student/sign-in">Sign in to send</Link> : null}
          </div>
        ) : null}
      </section>

      {stale ? <Banner tone="warn" title="Send this soon"><p className={s.small}>The college accepts late scans for 7 days after class. Connect to the internet and open this app to send it.</p></Banner> : null}

      {sent && server ? (
        <section className={s.rcCard} aria-labelledby="trust-h">
          <h2 className={s.rcHeading} id="trust-h">How sure the college is</h2>
          <div className={s.rcMeter} role="img" aria-label={`Confidence ${level} of 3`}>
            {[1, 2, 3].map((n) => <span key={n} data-on={level >= n ? "true" : "false"} />)}
          </div>
          <p className={s.rcLead}>{assuranceWords(server.assurance_level, server.needs_review)}</p>
          {server.needs_review ? <p className={s.small}>You are counted present. Nothing more is needed from you unless your teacher asks.</p> : null}
          {server.reasons && server.reasons.length ? (
            <ul className={s.rcReasons}>{server.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
          ) : null}
        </section>
      ) : null}

      {proof.state === "rejected" ? (
        <Banner tone="bad" title="Why it was not accepted">
          <p className={s.small}>{reasonText(proof.error_code, proof.last_error)}</p>
          <Link className={s.button} href="/student/scan">Scan again</Link>
        </Banner>
      ) : null}

      <div className={s.rcFooter}>
        <Link className={`${s.button} ${s.buttonWide}`} href="/student">Back to timetable</Link>
        <Link className={s.buttonQuiet} href="/student/history">See all scans</Link>
      </div>
    </>
  );
}
