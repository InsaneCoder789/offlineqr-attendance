"use client";

import { haptic } from "@/lib/student/haptics";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/student/api";
import { HttpError } from "@/lib/student/sync";
import { createPasskey, PasskeyError } from "@/lib/student/webauthn";
import { bytesToBase64Url } from "@/lib/student/encoding";
import { enrolSignature, generatePqKey, savePqKey } from "@/lib/student/pq";
import { useStudent } from "./StudentProvider";
import { Banner, Loading, PageHead, useGuard } from "./StudentUi";
import s from "./student.module.css";

type Phase = "intro" | "working" | "replacement" | "requested" | "done";

export function EnrolPage() {
  const st = useStudent();
  const router = useRouter();
  const ok = useGuard({ session: true, installOnIos: true });
  const [phase, setPhase] = useState<Phase>("intro");
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  if (!ok) return <Loading />;
  if (!st.platform.secureContext || !st.platform.hasWebAuthn) {
    return (
      <>
        <PageHead title="This browser cannot set up a passkey" lead="Passkeys need a recent Safari or Chrome on a phone with a screen lock turned on, opened from the link your college gave you (it must start with https)." />
      </>
    );
  }
  if (!st.online) {
    return (
      <>
        <PageHead title="Connect to set up your passkey" lead="Setting up needs a connection once. After that, scanning works with no signal." />
      </>
    );
  }

  async function start() {
    const token = st.token();
    if (!token) { router.replace("/student/sign-in"); return; }
    setPhase("working");
    setError(null);
    try {
      const { challenge_id, options } = await api.registerOptions(token);
      const credential = await createPasskey(options);
      const transports = (credential.response as { transports?: string[] }).transports;
      const pqKey = generatePqKey();
      const pq = { pq_public_key: bytesToBase64Url(pqKey.publicKey), pq_enrol_signature: enrolSignature(pqKey, options.challenge, credential.id) };
      const result = await api.registerVerify(token, challenge_id, { ...credential, ...(transports ? { transports } : {}) }, st.platform.ios ? "iPhone" : st.platform.android ? "Android phone" : "Phone", pq);
      await savePqKey(pqKey);
      st.setCredential({ credential_id: result.credential_id, rp_id: options.rp?.id ?? null, label: "This phone", attestation: result.attestation, created_at: result.created_at, status: result.status });
      void st.refresh();
      haptic("success");
      setPhase("done");
    } catch (caught) {
      if (caught instanceof HttpError && caught.code === "REPLACEMENT_REQUIRED") { setPhase("replacement"); return; }
      setPhase("intro");
      if (caught instanceof PasskeyError) setError(caught.message);
      else if (caught instanceof HttpError && caught.status === 0) setError("The connection dropped. Try again.");
      else if (caught instanceof HttpError && caught.status === 401) { router.replace("/student/sign-in"); return; }
      else if (caught instanceof HttpError && caught.code === "RATE_LIMITED") setError("Too many tries. Wait a few minutes and try again.");
      else if (caught instanceof HttpError && caught.code === "CREDENTIAL_EXISTS") setError("This passkey is already registered. Use the passkey already on this phone, or ask ICT to reset it.");
      else setError(caught instanceof HttpError ? caught.message : "Setting up did not finish. Try again.");
    }
  }

  async function requestReplacement(event: FormEvent) {
    event.preventDefault();
    const token = st.token();
    if (!token) return;
    setError(null);
    try {
      await api.requestReplacement(token, reason.trim());
      setPhase("requested");
    } catch (caught) {
      setError(caught instanceof HttpError && caught.code === "REPLACEMENT_PENDING" ? "You already asked. ICT has not answered yet." : caught instanceof HttpError ? caught.message : "The request did not go through. Try again.");
    }
  }

  if (phase === "done") {
    return (
      <>
        <PageHead title="Your passkey is ready" lead="This phone is now your attendance phone. Next time you scan, it will ask for your fingerprint, face or screen lock." />
        <Link className={`${s.button} ${s.buttonWide}`} href="/student/scan">Scan attendance</Link>
      </>
    );
  }
  if (phase === "requested") {
    return (
      <>
        <PageHead title="Request sent" lead="ICT will review it. Once they approve it, come back here and set up the passkey again. Until then, ask your teacher to mark you present." />
      </>
    );
  }
  if (phase === "replacement") {
    return (
      <>
        <PageHead title="You already have another device" lead="Only one device can mark your attendance. To switch to this phone, ICT needs to approve it first. Tell them why you are changing." />
        <form className={s.card} onSubmit={requestReplacement}>
          <div className={s.field}>
            <label className={s.label} htmlFor="why">Reason</label>
            <textarea id="why" className={s.input} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: my old phone broke" style={{ minHeight: "5.5rem" }} />
          </div>
          {error ? <p role="alert" style={{ margin: 0, color: "var(--coral)", fontWeight: 700 }}>{error}</p> : null}
          <button type="submit" className={`${s.button} ${s.buttonWide}`} disabled={reason.trim().length < 3}>Send request to ICT</button>
        </form>
      </>
    );
  }
  return (
    <>
      <PageHead title="Set up your passkey" lead="One quick step so the college knows a scan came from you and from your phone." />
      <section className={s.card} aria-labelledby="why-title">
        <h2 className={s.heading} id="why-title">What your phone will ask</h2>
        <p className={s.lead}>Your phone will ask for your fingerprint, face or screen lock. This creates a passkey: a secret key that stays inside your phone's secure storage and never leaves it.</p>
        <ul className={s.list}>
          <li>The college keeps only the matching public half. It cannot be used to sign in as you.</li>
          <li>Your fingerprint or face is checked on the phone. The college never receives it.</li>
          <li>Each scan will ask again, so a friend holding your phone cannot scan for you.</li>
        </ul>
      </section>
      {error ? <Banner tone="bad" title="That did not work"><p className={s.small}>{error}</p></Banner> : null}
      <button type="button" className={`${s.button} ${s.buttonWide}`} onClick={() => void start()} disabled={phase === "working"}>{phase === "working" ? "Waiting for your phone" : "Set up passkey"}</button>
    </>
  );
}
