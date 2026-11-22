"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Eye, EyeOff, KeyRound, Laptop, LogOut, RefreshCw, Save, ShieldCheck, UserRound, Wifi, WifiOff, X, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { facultyInitials } from "@/lib/format";
import { usePortalData } from "./FacultyPortalProvider";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorState, OfflineState, PageHead, Pill, silk as styles, SkeletonRows } from "./faculty/FacultyKit";

const rules = [
  { label: "14 or more characters", test: (value: string) => value.length >= 14 },
  { label: "Upper and lower case letters", test: (value: string) => /[a-z]/.test(value) && /[A-Z]/.test(value) },
  { label: "A number and a symbol", test: (value: string) => /\d/.test(value) && /[^A-Za-z0-9]/.test(value) },
  { label: "18 or more characters for extra strength", test: (value: string) => value.length >= 18 },
];

function passwordStrength(value: string) {
  let score = 0;
  if (value.length >= 14) score++;
  if (value.length >= 18) score++;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score++;
  if (value.length < 14) score = Math.min(score, 1);
  const labels = ["Too short", "Weak", "Fair", "Good", "Strong"];
  return { score, label: labels[score] };
}

function browserLabel(agent: string) {
  const browser = /Edg\//.test(agent) ? "Edge" : /Chrome\//.test(agent) ? "Chrome" : /Firefox\//.test(agent) ? "Firefox" : /Safari\//.test(agent) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(agent) ? "iOS" : /Android/.test(agent) ? "Android" : /Mac OS/.test(agent) ? "macOS" : /Windows/.test(agent) ? "Windows" : /Linux/.test(agent) ? "Linux" : "this device";
  return `${browser} on ${os}`;
}

function SettingsCard({ id, title, note, icon: Icon, className, children }: {
  id: string;
  title: string;
  note: string;
  icon: LucideIcon;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`${styles.card} ${styles.settingsCard} ${className}`} aria-labelledby={id}>
      <header className={styles.settingsCardHead}>
        <span className={styles.settingsCardIcon}><Icon aria-hidden="true" /></span>
        <div>
          <h2 id={id} className={styles.cardTitle}>{title}</h2>
          <p className={styles.cardNote}>{note}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

export function SettingsPage() {
  const { classes, facultyIdentity, online, switchFaculty, updateProfile, changePassword, loading, passwordChangeRequired, error, refresh } = usePortalData();
  const [showNew, setShowNew] = useState(false);
  const savedName = facultyIdentity?.display_name ?? "";
  const savedPhone = facultyIdentity?.phone_number ?? "";
  const [displayName, setDisplayName] = useState(savedName);
  const [phoneNumber, setPhoneNumber] = useState(savedPhone);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [saving, setSaving] = useState<"profile" | "password" | null>(null);
  const saveInFlight = useRef(false);
  const [agent, setAgent] = useState("");

  useEffect(() => {
    setDisplayName(savedName);
    setPhoneNumber(savedPhone);
  }, [savedName, savedPhone]);
  useEffect(() => { setAgent(navigator.userAgent); }, []);

  async function submitProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!online || loading || !dirty || saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving("profile");
    try {
      await updateProfile(displayName, phoneNumber || null);
      toast.success("Faculty profile updated");
    } catch { /* Provider exposes the service error in the shell. */ } finally {
      saveInFlight.current = false;
      setSaving(null);
    }
  }

  async function submitPassword(event: React.FormEvent) {
    event.preventDefault();
    if (!online || loading || saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving("password");
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      toast.success("Password updated. Sign in again to continue.");
    } catch { /* Provider exposes the service error in the shell. */ } finally {
      saveInFlight.current = false;
      setSaving(null);
    }
  }

  const strength = passwordStrength(newPassword);
  const dirty = displayName !== savedName || phoneNumber !== savedPhone;
  const readyClasses = classes.filter((course) => course.offline_ready).length;

  const facts = [
    ["Faculty ID", facultyIdentity?.employee_code ?? facultyIdentity?.id ?? "Unavailable"],
    ["Designation", facultyIdentity?.designation ?? "Pending verification"],
    ["Organizational unit", facultyIdentity?.org_unit ?? "Not assigned"],
  ];

  if (!facultyIdentity && loading) return <section className={styles.card}><SkeletonRows rows={4} label="Loading profile" /></section>;
  if (!facultyIdentity) return <section className={styles.card}>{online ? <ErrorState title="Profile unavailable" message={error ?? "Your faculty profile could not be loaded."} onRetry={() => void refresh()} /> : <OfflineState />}</section>;

  const busy = (kind: "profile" | "password") => saving === kind ? <RefreshCw aria-hidden="true" className={styles.spin} /> : null;

  return (
    <>
      <PageHead
        title="Profile and security"
        lede="Your directory details, password and this browser session."
        actions={<Pill tone={online ? "good" : "warn"} icon={online ? Wifi : WifiOff}>{online ? "Connected" : "Offline, read only"}</Pill>}
      />

      <div className={styles.settingsGrid}>
        <aside className={`${styles.card} ${styles.profileCard}`} aria-label="Faculty profile summary">
          <div className={styles.profileTop}>
            <span className={styles.bigAvatar} aria-hidden="true">{facultyInitials(facultyIdentity)}</span>
            <div>
              <h2 className={styles.profileName}>{facultyIdentity.display_name || "Faculty member"}</h2>
              <p className={styles.profileMail}>{facultyIdentity.institutional_email}</p>
            </div>
          </div>
          <dl className={styles.profileFacts}>
            {facts.map(([label, value]) => <div className={styles.fact} key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        </aside>

        <SettingsCard className={styles.directoryCard} icon={UserRound} title="Profile details" note="These details appear in the faculty directory." id="profile-heading">
          <form id="profile-form" onSubmit={(event) => void submitProfile(event)}>
            <div className={`${styles.cardBody} ${styles.form}`}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="display-name">Display name</label>
                <input id="display-name" className={styles.input} value={displayName} onChange={(event) => setDisplayName(event.target.value)} autoComplete="name" disabled={!online || saving === "profile"} required />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="phone-number">Phone number</label>
                <input id="phone-number" className={styles.input} value={phoneNumber} onChange={(event) => setPhoneNumber(event.target.value)} autoComplete="tel" inputMode="tel" placeholder="Optional" disabled={!online || saving === "profile"} />
                <p className={styles.fieldHint}>An institutional contact number. Leave empty to hide it.</p>
              </div>
            </div>
            <div className={styles.cardFoot}>
              <p>{dirty ? "You have unsaved changes." : "Everything is up to date."}</p>
              <button disabled={loading || saving !== null || !online || !dirty} type="submit" className={styles.btnPrimary}>{busy("profile") ?? <Save aria-hidden="true" />}Save profile</button>
            </div>
          </form>
        </SettingsCard>

        <SettingsCard className={styles.credentialsCard} icon={KeyRound} title="Password" note="Changing your password ends the faculty session in this browser." id="password-heading">
          <form onSubmit={(event) => void submitPassword(event)}>
            <div className={`${styles.cardBody} ${styles.form}`}>
              <div className={styles.form}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="current-password">Current password</label>
                  <input id="current-password" className={styles.input} type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" autoFocus={passwordChangeRequired} required />
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="new-password">New password</label>
                  <input id="new-password" className={styles.input} type={showNew ? "text" : "password"} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={14} required />
                  <button type="button" className={styles.btnGhost} style={{ width: "fit-content", paddingInline: "0.5rem" }} aria-pressed={showNew} onClick={() => setShowNew((v) => !v)}>{showNew ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}{showNew ? "Hide" : "Show"} new password</button>
                </div>
              </div>
              <div className={styles.passwordBlock} role="status" aria-live="polite">
                <div style={{ display: "grid", gap: "0.625rem" }}>
                  <div className={styles.strength} data-weak={strength.score < 2} aria-hidden="true">{[1, 2, 3, 4].map((step) => <span key={step} data-on={strength.score >= step} />)}</div>
                  <p className={styles.hint}>{newPassword ? `Strength: ${strength.label.toLowerCase()}` : "Use 14 or more characters with a mix of letters, numbers and symbols."}</p>
                </div>
                <ul className={styles.rules} aria-label="Password rules">
                  {rules.map((rule) => {
                    const met = rule.test(newPassword);
                    return <li key={rule.label} data-met={met}>{met ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}<span>{rule.label}<span className="sr-only">{met ? " met" : " not met"}</span></span></li>;
                  })}
                </ul>
              </div>
            </div>
            <div className={styles.cardFoot}>
              <p>You will sign in again after the change.</p>
              <button disabled={loading || saving !== null || !online} type="submit" className={styles.btnPrimary}>{busy("password") ?? <ShieldCheck aria-hidden="true" />}Update password</button>
            </div>
          </form>
        </SettingsCard>

        <SettingsCard className={styles.browserCard} icon={Laptop} title="This browser" note="The session currently signed in to the faculty portal." id="session-heading">
          <div className={styles.cardBody}>
            <dl className={styles.browserFacts}>
              {[["Device", agent ? browserLabel(agent) : "Detecting"], ["Connection", online ? "Online" : "Offline"], ["Prepared for offline use", `${readyClasses} of ${classes.length} classes`]].map(([label, value]) => (
                <div key={label} className={styles.fact}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          </div>
          <div className={styles.cardFoot}>
            <p>Signing out removes this session from this browser. Unsynced offline work stays on the device.</p>
            <button type="button" className={styles.btnDanger} onClick={() => setSignOutOpen(true)}><LogOut aria-hidden="true" />Sign out</button>
          </div>
        </SettingsCard>
      </div>

      {dirty ? (
        <div className={styles.savebar} role="region" aria-label="Unsaved profile changes">
          <p style={{ margin: 0, fontSize: "0.875rem", fontWeight: 650 }}>You have unsaved changes</p>
          <div className={styles.actions}>
            <button type="button" className={styles.btnGhost} disabled={saving === "profile"} onClick={() => { setDisplayName(facultyIdentity.display_name ?? ""); setPhoneNumber(facultyIdentity.phone_number ?? ""); }}>Discard</button>
            <button type="submit" form="profile-form" className={styles.btnPrimary} disabled={loading || saving !== null || !online}>{busy("profile") ?? <Save aria-hidden="true" />}Save changes</button>
          </div>
        </div>
      ) : null}

      <Dialog open={signOutOpen} onOpenChange={setSignOutOpen}>
        <DialogContent className={styles.tokens}>
          <DialogHeader><DialogTitle>Sign out of the portal?</DialogTitle><DialogDescription>This ends the faculty session in this browser. Pending attendance changes must sync before you can sign out.</DialogDescription></DialogHeader>
          <DialogFooter><button type="button" className={styles.btn} onClick={() => setSignOutOpen(false)}>Stay signed in</button><button type="button" className={styles.btnDanger} onClick={() => { setSignOutOpen(false); void switchFaculty(); }}><LogOut aria-hidden="true" />Sign out</button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
