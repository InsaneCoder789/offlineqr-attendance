"use client";

import { ChevronLeft, Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode, type InputHTMLAttributes } from "react";
import { STATE_LABEL } from "@/lib/student/copy";
import type { ReceiptState } from "@/lib/student/types";
import { needsHomeScreenInstall } from "@/lib/student/platform";
import { useStudent } from "./StudentProvider";
import s from "./student.module.css";

const icon = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true, viewBox: "0 0 24 24" };
export const HomeIcon = () => <svg {...icon}><path d="M3 11l9-8 9 8" /><path d="M5 10v10h14V10" /></svg>;
export const ScanIcon = () => <svg {...icon}><path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3" /><path d="M4 12h16" /></svg>;
export const HistoryIcon = () => <svg {...icon}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
export const SettingsIcon = () => <svg {...icon}><circle cx="12" cy="12" r="3" /><path d="M19 12a7 7 0 00-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 00-2-1.2L14 3h-4l-.6 2.6a7 7 0 00-2 1.2l-2.3-.9-2 3.4 2 1.5A7 7 0 005 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-.9a7 7 0 002 1.2L10 21h4l.6-2.6a7 7 0 002-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z" /></svg>;
export const CalendarIcon = () => <svg {...icon}><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M8 3v4M16 3v4M3.5 10h17" /></svg>;
export const FactCheckIcon = () => <svg {...icon}><rect x="4" y="3.5" width="16" height="17" rx="3" /><path d="M8 9l2 2 3-3.5M8 16h8" /></svg>;
export const AppsIcon = () => <svg {...icon}><rect x="4" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8" /></svg>;
export const ChevronIcon = () => <svg {...icon}><path d="M9 6l6 6-6 6" /></svg>;
export const SyncIcon = () => <svg {...icon}><path d="M20 11a8 8 0 00-14.5-3.5L4 9M4 4v5h5M4 13a8 8 0 0014.5 3.5L20 15M20 20v-5h-5" /></svg>;
export const ShieldIcon = () => <svg {...icon}><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z" /><path d="M9 12l2 2 4-4" /></svg>;
export const UserIcon = () => <svg {...icon}><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></svg>;
export const CloudIcon = () => <svg {...icon}><path d="M7 18a4.5 4.5 0 01-.5-9A6 6 0 0118 10a4 4 0 01-1 8H7z" /></svg>;
export const InfoIcon = () => <svg {...icon}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>;
export const ExternalIcon = () => <svg {...icon}><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5" /></svg>;
export const ShareGlyph = () => <svg {...icon} className={s.shareGlyph}><path d="M12 15V3M8 7l4-4 4 4" /><path d="M6 11H5a1 1 0 00-1 1v8a1 1 0 001 1h14a1 1 0 001-1v-8a1 1 0 00-1-1h-1" /></svg>;

const CHIP_CLASS: Record<ReceiptState, string> = { saved: s.chipWarn, uploading: s.chipMuted, uploaded: s.chip, needs_review: s.chipWarn, rejected: s.chipBad };
export function StateChip({ state }: { state: ReceiptState }) {
  return <span className={`${s.chip} ${CHIP_CLASS[state]}`}><span className={s.dot} aria-hidden="true" />{STATE_LABEL[state]}</span>;
}

export function Banner({ tone = "plain", title, children }: { tone?: "plain" | "warn" | "bad" | "good"; title: string; children?: ReactNode }) {
  const cls = tone === "warn" ? s.bannerWarn : tone === "bad" ? s.bannerBad : tone === "good" ? s.bannerGood : "";
  return (
    <div className={`${s.banner} ${cls}`} role={tone === "bad" ? "alert" : "status"}>
      <div className={s.bannerTitle}>{title}</div>
      {children}
    </div>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return <p className={s.small} role="status">{label}</p>;
}

type Guard = { session?: boolean; passkey?: boolean; installOnIos?: boolean };

/** Sends the student where they need to be before a page makes sense. Returns true when the page may render. */
export function useGuard({ session = true, passkey = false, installOnIos = false }: Guard = {}): boolean {
  const router = useRouter();
  const st = useStudent();
  const redirect =
    !st.ready ? null
    : session && !st.profile ? "/student/sign-in"
    : session && st.hasToken && st.mustChangePassword ? "/student/password"
    : installOnIos && needsHomeScreenInstall(st.platform) ? "/student/install"
    : passkey && !st.credential && st.credentialChecked ? "/student/enrol"
    : null;
  useEffect(() => { if (redirect) router.replace(redirect); }, [redirect, router]);
  return st.ready && !redirect;
}

export function BackHeader({ href, backLabel, title, heading = false }: {
  href: string;
  backLabel: string;
  title: string;
  heading?: boolean;
}) {
  const Title = heading ? "h1" : "span";
  return (
    <header className={s.backHeader}>
      <Link href={href} aria-label={backLabel} title={backLabel}><ChevronLeft size={24} aria-hidden="true" /></Link>
      <Title>{title}</Title>
    </header>
  );
}

export function PasswordInput({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className={s.passwordInput}>
      <input {...props} className={s.input} type={visible ? "text" : "password"} />
      <button type="button" aria-label={`${visible ? "Hide" : "Show"} ${label}`} aria-controls={props.id} onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff size={20} /> : <Eye size={20} />}
      </button>
    </div>
  );
}

export function PageHead({ title, lead }: { title: string; lead?: ReactNode }) {
  return (
    <div className={s.pageIntro}>
      <h1 className={s.title}>{title}</h1>
      {lead ? <p className={s.lead}>{lead}</p> : null}
    </div>
  );
}
