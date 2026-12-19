"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useStudent } from "./StudentProvider";
import { Banner, PageHead, ShareGlyph } from "./StudentUi";
import s from "./student.module.css";

type InstallEvent = Event & { prompt: () => Promise<void> };

export function InstallPage() {
  const st = useStudent();
  const [prompt, setPrompt] = useState<InstallEvent | null>(null);
  useEffect(() => {
    const onPrompt = (event: Event) => { event.preventDefault(); setPrompt(event as InstallEvent); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (st.ready && st.platform.standalone) {
    return (
      <>
        <PageHead title="The app is installed" lead="You are using it from your Home Screen, which is the best way to keep saved scans safe." />
        <Link className={`${s.button} ${s.buttonWide}`} href="/student">Go to home</Link>
      </>
    );
  }
  const ios = st.platform.ios;
  return (
    <>
      <PageHead title="Add the app to your Home Screen" lead={ios ? "On iPhone, Safari can clear a website's saved data after a week of not opening it. An app on your Home Screen keeps its data, so your saved attendance is safe even with no signal." : "Installing gives you a full-screen app that opens fast and keeps your saved attendance safe, even with no signal."} />
      {ios ? (
        <section className={s.card} aria-labelledby="ios-steps">
          <h2 className={s.heading} id="ios-steps">On your iPhone, do this</h2>
          <ol className={s.steps}>
            <li><span>Open this page in <strong>Safari</strong>. Other browsers cannot add apps to the Home Screen on some iPhones.</span></li>
            <li><span>Tap the <strong>Share</strong> button <ShareGlyph /> at the bottom of the screen (on iPad it is at the top).</span></li>
            <li><span>Scroll down and tap <strong>Add to Home Screen</strong>.</span></li>
            <li><span>Tap <strong>Add</strong> in the top corner. An OfflineQR icon appears on your Home Screen.</span></li>
            <li><span>Close Safari, <strong>open the app from the new icon</strong>, then sign in and set up your passkey there.</span></li>
          </ol>
        </section>
      ) : (
        <>
          <section className={s.card} aria-labelledby="and-ready">
            <h2 className={s.heading} id="and-ready">Before you start</h2>
            <ol className={s.steps}>
              <li><span>Use <strong>Chrome</strong>. It gives the smoothest passkey setup on Android, including Samsung phones.</span></li>
              <li><span>Your phone needs a <strong>screen lock</strong>: a fingerprint, face or PIN. If you have none, set one in Settings, then Security.</span></li>
              <li><span>Sign in to your <strong>Google account</strong> on the phone and keep Google Password Manager on. That is where your passkey is kept.</span></li>
            </ol>
          </section>
          <section className={s.card} aria-labelledby="and-steps">
            <h2 className={s.heading} id="and-steps">On your Android phone, install the app</h2>
            {prompt ? <button type="button" className={`${s.button} ${s.buttonWide}`} onClick={() => { void prompt.prompt(); }}>Install the app</button> : null}
            <ol className={s.steps}>
              <li><span>Open this page in <strong>Chrome</strong>.</span></li>
              <li><span>{prompt ? "Tap Install the app above, or tap" : "Tap"} the <strong>three dots</strong> menu in the top corner.</span></li>
              <li><span>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>, then confirm with <strong>Install</strong>.</span></li>
              <li><span>Close Chrome and <strong>open OfflineQR from its new icon</strong> on your Home screen or app list.</span></li>
            </ol>
          </section>
          <section className={s.card} aria-labelledby="and-passkey">
            <h2 className={s.heading} id="and-passkey">Then sign in and set up your passkey</h2>
            <ol className={s.steps}>
              <li><span>Sign in with the roll number and password the college gave you.</span></li>
              <li><span>Tap <strong>Set up passkey</strong>.</span></li>
              <li><span>Your phone asks to create a passkey. Tap <strong>Continue</strong>, then confirm with your fingerprint, face or PIN.</span></li>
              <li><span>When you see <strong>Your passkey is ready</strong>, tap <strong>Scan attendance</strong>. Allow the camera when asked.</span></li>
            </ol>
          </section>
          <section className={s.card} aria-labelledby="and-help">
            <h2 className={s.heading} id="and-help">If something does not work</h2>
            <ol className={s.steps}>
              <li><span><strong>It says "That did not work".</strong> Check that your screen lock and Google Password Manager are on, then try again in Chrome.</span></li>
              <li><span><strong>The camera is blocked.</strong> In Chrome, tap the menu, then Settings, Site settings, Camera, and allow this site.</span></li>
              <li><span><strong>Keep the app.</strong> Do not clear Chrome's data or remove the app: scans saved without signal live there.</span></li>
            </ol>
          </section>
        </>
      )}
      <Banner title="Why this matters">
        <p className={s.small}>Your fingerprint, face or screen lock passkey is stored by your phone, not by this page. Installing only protects the scans waiting to be sent.</p>
      </Banner>
      {!ios ? <Link className={s.buttonQuiet} href="/student">Skip for now</Link> : null}
    </>
  );
}
