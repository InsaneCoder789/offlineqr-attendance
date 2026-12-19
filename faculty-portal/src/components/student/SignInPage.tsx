"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { HttpError } from "@/lib/student/sync";
import { useStudent } from "./StudentProvider";
import { Banner, PageHead, PasswordInput } from "./StudentUi";
import s from "./student.module.css";

export function SignInPage() {
  const st = useStudent();
  const router = useRouter();
  const [roll, setRoll] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (st.ready && st.profile && st.hasToken && !st.mustChangePassword) router.replace("/student"); }, [st.ready, st.profile, st.hasToken, st.mustChangePassword, router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await st.signIn(roll, password);
      router.replace(result.must_change_password ? "/student/password" : "/student");
    } catch (caught) {
      if (caught instanceof HttpError && caught.status === 0) setError("You are offline. Signing in needs a connection, but scanning works without one once you are set up.");
      else if (caught instanceof HttpError && caught.status === 401) setError("Roll number or password is not right. Check both and try again.");
      else if (caught instanceof HttpError && caught.status === 429) setError("Too many tries. Wait a minute and try again.");
      else setError(caught instanceof HttpError ? caught.message : "Sign in did not work. Try again.");
    } finally { setBusy(false); }
  }

  const savedScans = st.proofs.filter((p) => p.state === "saved").length;
  return (
    <>
      <PageHead title="Sign in" lead="Use the roll number and password your college gave you." />
      {savedScans > 0 ? <Banner tone="warn" title={`${savedScans} saved ${savedScans === 1 ? "scan is" : "scans are"} waiting`}><p className={s.small}>Sign in and they will be sent. Nothing was lost.</p></Banner> : null}
      <form className={`${s.card} ${s.fade}`} onSubmit={submit} noValidate>
        <div className={s.field}>
          <label className={s.label} htmlFor="roll">Roll number</label>
          <input id="roll" className={s.input} value={roll} onChange={(e) => setRoll(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="text" required />
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="password">Password</label>
          <PasswordInput id="password" label="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </div>
        {error ? <p role="alert" style={{ margin: 0, color: "var(--coral)", fontWeight: 700 }}>{error}</p> : null}
        <button type="submit" className={`${s.button} ${s.buttonWide}`} disabled={busy || !roll.trim() || !password}>{busy ? "Signing in" : "Sign in"}</button>
      </form>
      <p className={s.small}>Saved scans stay on this phone after you close the app.</p>
    </>
  );
}
