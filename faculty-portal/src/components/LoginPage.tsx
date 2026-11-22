"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  AtSign,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  QrCode,
  ShieldCheck,
  Timer,
  WifiOff,
} from "lucide-react";
import { usePortalData } from "./FacultyPortalProvider";
import { useLoginFields, usePortalUiActions } from "./PortalUiState";
import "@fontsource-variable/manrope";
import styles from "./login-silk.module.css";
import { SilkCanvas } from "./SilkCanvas";

function retrySeconds(message: string | null): number {
  const match = message?.match(/in (\d+) seconds?/i);
  return match ? Number(match[1]) : 0;
}

export function LoginPage() {
  const { error, errorKind, loginLoading, submitFacultyLogin, online } = usePortalData();
  const { loginEmail, loginPassword } = useLoginFields();
  const { setLoginEmail, setLoginPassword } = usePortalUiActions();
  const submitting = useRef(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [touched, setTouched] = useState(false);
  const [remaining, setRemaining] = useState(0);

  // Lockout countdown seeded from the Retry-After wait the API folds into the message.
  useEffect(() => {
    if (errorKind !== "rate_limited") { setRemaining(0); return; }
    setRemaining(retrySeconds(error));
  }, [error, errorKind]);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = window.setInterval(() => setRemaining((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [remaining > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const emailValid = /^\S+@\S+\.\S+$/.test(loginEmail.trim());
  const emailInvalid = touched && !emailValid;
  const locked = remaining > 0;
  const hasError = Boolean(error);
  const sessionEnded = errorKind === "session_expired";

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (submitting.current || loginLoading || locked || !online || !emailValid) return;
    submitting.current = true;
    try {
      await submitFacultyLogin();
    } finally {
      submitting.current = false;
    }
  }

  const errorTitle = errorKind === "rate_limited"
    ? "Too many attempts"
    : errorKind === "offline" || errorKind === "service_unavailable"
      ? "Attendance service unreachable"
      : sessionEnded
        ? "Your session has ended"
        : "Sign-in failed";

  return (
    <main className={styles.page}>
      <SilkCanvas className={styles.canvas} />
      <div className={styles.silk} aria-hidden="true" />
      <div className={styles.stage}>
        <section className={styles.floating} aria-labelledby="signin-title">
          <div className={styles.halo} aria-hidden="true" />
          <div className={styles.cardHead}>
            <Link href="/" className={styles.brand} aria-label="OfflineQR home"><span className={styles.logo}><QrCode size={20} aria-hidden="true" /></span></Link>
          </div>
          <div className={styles.panelBody}>
          <h2 id="signin-title" className={styles.title}>Sign in to OfflineQR</h2>
          <p className={styles.subtitle}>Use your institutional email to open your classes and live sessions.</p>

          <form onSubmit={(event) => void submit(event)} className={styles.form} aria-busy={loginLoading} noValidate>
            {!online ? (
              <div role="status" className={`${styles.notice} ${styles.noticeWarn}`}>
                <WifiOff size={18} aria-hidden="true" />
                <div><strong>You are offline</strong><p>Sign-in needs a connection. Sessions already open on this device stay available.</p></div>
              </div>
            ) : null}

            <div>
              <label htmlFor="faculty-email" className={styles.label}>Institutional email</label>
              <div className={styles.control}>
                <AtSign className={styles.lead} aria-hidden="true" />
                <input id="faculty-email" className={styles.input} type="email" inputMode="email" value={loginEmail} placeholder="name@institution.edu" autoComplete="username" onChange={(event) => setLoginEmail(event.target.value)} onBlur={() => setTouched(true)} aria-invalid={hasError || emailInvalid} aria-describedby={emailInvalid ? "email-hint" : hasError ? "login-error" : undefined} disabled={loginLoading} required />
              </div>
              {emailInvalid ? <p id="email-hint" className={`${styles.hint} ${styles.hintBad}`} role="alert">Enter a full address such as name@institution.edu.</p> : null}
            </div>

            <div>
              <label htmlFor="faculty-password" className={styles.label}>Password</label>
              <div className={styles.control}>
                <KeyRound className={styles.lead} aria-hidden="true" />
                <input id="faculty-password" className={styles.input} type={showPassword ? "text" : "password"} value={loginPassword} placeholder="Enter your password" autoComplete="current-password" onChange={(event) => setLoginPassword(event.target.value)} onKeyUp={(event) => setCapsLock(event.getModifierState("CapsLock"))} onKeyDown={(event) => setCapsLock(event.getModifierState("CapsLock"))} onBlur={() => setCapsLock(false)} aria-invalid={hasError} aria-describedby={hasError ? "login-error" : undefined} disabled={loginLoading} required />
                <button type="button" className={styles.reveal} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} disabled={loginLoading} onClick={() => setShowPassword((value) => !value)}>
                  {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
              </div>
              {capsLock ? <p className={`${styles.hint} ${styles.hintWarn}`} role="status"><AlertTriangle size={14} aria-hidden="true" />Caps Lock is on.</p> : null}
            </div>

            {error ? (
              <div id="login-error" role="alert" className={`${styles.notice} ${sessionEnded ? styles.noticeWarn : styles.noticeBad}`}>
                {errorKind === "rate_limited" ? <Timer size={18} aria-hidden="true" /> : <AlertTriangle size={18} aria-hidden="true" />}
                <div>
                  <strong>{errorTitle}</strong>
                  <p>{errorKind === "rate_limited"
                    ? (locked ? <>Try again in <strong style={{ display: "inline", fontVariantNumeric: "tabular-nums" }}>{remaining}s</strong>.</> : "The account is temporarily locked. Wait a few minutes before trying again.")
                    : sessionEnded ? "Sign in again to continue where you left off." : error}</p>
                </div>
              </div>
            ) : null}

            <button type="submit" className={styles.submit} disabled={loginLoading || locked || !online}>
              {loginLoading ? <LoaderCircle size={18} className={styles.spin} aria-hidden="true" /> : null}
              {loginLoading ? "Verifying account" : locked ? `Locked for ${remaining}s` : "Sign in"}
            </button>
          </form>

          </div>
          <p className={styles.foot}><ShieldCheck size={16} aria-hidden="true" />Credentials are checked by the attendance service and never stored in this browser. Access covers only the classes and controls assigned to you.</p>
        </section>
      </div>
    </main>
  );
}
