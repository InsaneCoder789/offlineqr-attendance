"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/student/api";
import { HttpError } from "@/lib/student/sync";
import { useStudent } from "./StudentProvider";
import { PageHead, PasswordInput } from "./StudentUi";
import s from "./student.module.css";

export function PasswordPage() {
  const st = useStudent();
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (st.ready && (!st.profile || !st.hasToken)) router.replace("/student/sign-in"); }, [st.ready, st.profile, st.hasToken, router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (next.length < 10) return setError("Choose a password with at least 10 characters.");
    if (next !== again) return setError("The two new passwords are not the same.");
    const token = st.token();
    if (!token) return router.replace("/student/sign-in");
    setBusy(true);
    try {
      await api.changePassword(token, current, next);
      st.passwordChanged();
      router.replace("/student");
    } catch (caught) {
      setError(caught instanceof HttpError && caught.status === 0 ? "You are offline. Connect and try again." : caught instanceof HttpError ? caught.message : "The password was not changed. Try again.");
    } finally { setBusy(false); }
  }

  return (
    <>
      <PageHead title="Choose a new password" lead="Replace your temporary password to continue." />
      <form className={s.card} onSubmit={submit} noValidate>
        <div className={s.field}><label className={s.label} htmlFor="cur">Temporary password</label><PasswordInput id="cur" label="temporary password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></div>
        <div className={s.field}><label className={s.label} htmlFor="new">New password</label><PasswordInput id="new" label="new password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required /><span className={s.hint}>At least 10 characters.</span></div>
        <div className={s.field}><label className={s.label} htmlFor="again">New password again</label><PasswordInput id="again" label="password confirmation" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></div>
        {error ? <p role="alert" style={{ margin: 0, color: "var(--coral)", fontWeight: 700 }}>{error}</p> : null}
        <button type="submit" className={`${s.button} ${s.buttonWide}`} disabled={busy || !current || !next || !again}>{busy ? "Saving" : "Save new password"}</button>
      </form>
    </>
  );
}
