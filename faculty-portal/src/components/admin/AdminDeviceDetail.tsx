"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Ban, ChevronLeft, Clock3, Flag, ShieldCheck } from "lucide-react";
import { adminApi, type AdminDeviceDetail, type AdminDeviceHistory } from "@/admin-api";
import { DeviceVisual } from "./DeviceVisual";
import { usePortalData } from "../FacultyPortalProvider";
import { StateCard, dateTime as when, isForbidden, useOnline } from "./AdminStates";
import { Pill } from "./AdminKit";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import styles from "./admin-silk.module.css";

const CONFIRM_WORD = "REVOKE";

export function AdminDeviceDetail({ deviceId }: { deviceId: string }) {
  const [device, setDevice] = useState<AdminDeviceDetail | null>(null);
  const [history, setHistory] = useState<AdminDeviceHistory[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [reason, setReason] = useState("Device reported lost or compromised.");
  const [typed, setTyped] = useState("");
  const online = useOnline();
  const { phase } = usePortalData();

  async function load() {
    setBusy(true);
    try {
      const [nextDevice, nextHistory] = await Promise.all([adminApi.device(deviceId), adminApi.history(deviceId)]);
      setDevice(nextDevice);
      setHistory(nextHistory);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Device record unavailable.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [deviceId]);

  async function revoke() {
    if (busy || !online || reason.trim().length < 3 || typed.trim().toUpperCase() !== CONFIRM_WORD) return;
    setError(null);
    setBusy(true);
    try {
      await adminApi.revoke(deviceId, reason.trim());
      setRevokeOpen(false);
      setTyped("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Device could not be revoked.");
    } finally {
      setBusy(false);
    }
  }

  const back = <Link href="/admin/devices" className={styles.back}><ChevronLeft aria-hidden="true" size={16} />All devices</Link>;

  if (busy && !device) return (
    <div className={styles.stack} aria-busy="true" aria-label="Loading device record">
      <div className={styles.skeleton} style={{ height: "2.75rem", width: "10rem" }} /><div className={styles.skeleton} style={{ height: "10rem", borderRadius: 20 }} /><div className={styles.grid}><div className={styles.skeleton} style={{ height: "16rem", borderRadius: 20 }} /><div className={styles.skeleton} style={{ height: "16rem", borderRadius: 20 }} /></div>
    </div>
  );
  if (!device) return <>{back}<StateCard kind={!online ? "offline" : isForbidden(error) ? "forbidden" : "error"} message={error ?? "Device not found."} onRetry={() => void load()} busy={busy} /></>;

  const tone = device.status === "ACTIVE" ? "good" : device.status === "REVOKED" ? "bad" : "warn";
  const human = (value: string) => { const text = value.replaceAll("_", " ").toLowerCase(); return text.charAt(0).toUpperCase() + text.slice(1); };
  const title = `${device.manufacturer ?? device.platform} ${device.device_model ?? "Attendance device"}`;
  const details: [string, string][] = [
    ["Platform", device.platform],
    ["Operating system", device.os_version ?? "Not reported"],
    ["Physical device", device.is_physical_device === true ? "Declared physical" : device.is_physical_device === false ? "Emulator signal rejected" : "Not declared"],
    ["Integrity", human(device.integrity_status)],
    ["Registered", when(device.registered_at)],
    ["Last seen", when(device.last_seen_at)],
  ];

  return (
    <>
      {back}
      <header className={`${styles.card} ${styles.cardPad} ${styles.deviceHero}`}>
        <DeviceVisual manufacturer={device.manufacturer} platform={device.platform} className={styles.chipLg} />
        <div style={{ minWidth: 0, flex: "1 1 16rem" }}>
          <h1 className={styles.title} style={{ overflowWrap: "anywhere" }}>{title}</h1>
          <p className={styles.lede}>{device.student_name}, roll <span className={styles.mono}>{device.roll_number}</span>, section {device.section_code}</p>
          <p className={`${styles.mono} ${styles.muted}`} style={{ margin: "0.5rem 0 0", overflowWrap: "anywhere" }}>Reference {device.device_reference}</p>
        </div>
        <Pill tone={tone}>{human(device.status)}</Pill>
      </header>
      {error && (phase === "online") ? <StateCard kind="error" message={error} onRetry={() => void load()} busy={busy} /> : null}

      <div className={`${styles.grid} ${styles.busyBox}`} data-busy={busy || phase === "checking" ? "true" : "false"}>
        <section className={`${styles.card} ${styles.cardPad}`} aria-labelledby="binding-heading">
          <h2 id="binding-heading" className={styles.cardTitle}>Binding details</h2>
          <p className={styles.cardNote}>Server-verified device record</p>
          <dl className={styles.facts}>
            {details.map(([label, value]) => <div key={label} className={styles.fact}><dt>{label}</dt><dd>{value}</dd></div>)}
            <div className={`${styles.fact} ${styles.factStack}`}><dt>Key fingerprint</dt><dd className={styles.mono}>{device.key_fingerprint}</dd></div>
          </dl>
        </section>
        <div className={styles.stack}>
          <section className={`${styles.card} ${styles.cardPad}`} aria-labelledby="risk-heading">
            <h2 id="risk-heading" className={styles.cardTitle}>Risk flags</h2>
            <p className={styles.cardNote}>Device facts support review without collecting raw hardware identifiers.</p>
            {device.risk_flags.length ? <ul className={styles.flags} style={{ marginTop: "0.75rem" }}>{device.risk_flags.map((flag) => <li key={flag} className={styles.flag}><Flag aria-hidden="true" /><span>{flag.replaceAll("_", " ").toLowerCase()}</span></li>)}</ul> : <p style={{ margin: "0.75rem 0 0" }}><Pill tone="good">No current flags</Pill></p>}
            <p className={styles.privacy}><span className={`${styles.chip} ${styles.chipSm}`}><ShieldCheck aria-hidden="true" /></span><span>No MAC address, IMEI, advertising ID, serial number or precise location is stored.</span></p>
          </section>
          <section className={`${styles.card} ${styles.cardPad} ${styles.dangerCard}`} aria-labelledby="revoke-heading">
            <h2 id="revoke-heading" className={styles.cardTitle} style={{ color: "var(--coral)" }}>Revoke binding</h2>
            {device.status !== "REVOKED" ? <>
              <p className={styles.cardNote}>The student cannot submit attendance from this device until a controlled replacement is approved.</p>
              <button type="button" className={styles.btnDanger} style={{ marginTop: "1rem" }} disabled={busy || !online} onClick={() => { setError(null); setTyped(""); setRevokeOpen(true); }}><Ban aria-hidden="true" />Revoke device binding</button>
            </> : <p className={styles.cardNote}>This binding was revoked {when(device.revoked_at)}.</p>}
          </section>
        </div>
      </div>

      <section className={styles.card} aria-labelledby="history-heading">
        <div className={styles.cardHead}>
          <div style={{ minWidth: 0 }}><h2 id="history-heading" className={styles.cardTitle}>Device history</h2><p className={styles.cardNote}>Enrolment, verification, switching, decisions and revocation events kept for audit.</p></div>
          <span className={styles.updated}>{history.length} {history.length === 1 ? "event" : "events"}</span>
        </div>
        {history.length === 0 ? (
          <div className={styles.state}><span className={styles.stateIcon}><Clock3 aria-hidden="true" /></span><h3 className={styles.stateTitle}>No device events</h3><p className={styles.stateText}>No audit events were returned for this binding.</p></div>
        ) : (
          <ol className={styles.timeline}>
            {history.map((entry) => (
              <li key={entry.id}>
                <strong>{human(entry.event_type)}</strong>
                <div className={styles.itemMeta}>{when(entry.occurred_at)}, by {entry.actor_type.toLowerCase()}</div>
                <code className={styles.codeBlock}>{JSON.stringify(entry.metadata)}</code>
              </li>
            ))}
          </ol>
        )}
      </section>

      <Dialog open={revokeOpen} onOpenChange={setRevokeOpen}>
        <DialogContent className={`${styles.tokens} ${styles.dialog}`}>
          <DialogHeader><DialogTitle>Revoke device binding</DialogTitle><DialogDescription>This immediately stops the device from submitting new attendance proofs.</DialogDescription></DialogHeader>
          <label className={styles.field}><span className={styles.label}>Reason for revoking</span><textarea className={`${styles.input} ${styles.textarea}`} value={reason} onChange={(event) => setReason(event.target.value)} rows={4} /><span className={styles.cardNote}>The reason is kept in the device history.</span></label>
          <label className={styles.field}><span className={styles.label}>Type {CONFIRM_WORD} to confirm</span><input className={styles.input} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" autoCapitalize="characters" placeholder={CONFIRM_WORD} /></label>
          <p className={styles.cardNote} style={{ margin: 0, overflowWrap: "anywhere" }}>Revoking {title} for {device.student_name} ({device.roll_number}).</p>
          {error ? <p className={styles.errorText} role="alert">{error}</p> : null}
          <DialogFooter><button type="button" className={styles.btn} disabled={busy} onClick={() => setRevokeOpen(false)}>Cancel</button><button type="button" className={styles.btnDanger} disabled={busy || !online || reason.trim().length < 3 || typed.trim().toUpperCase() !== CONFIRM_WORD} onClick={() => void revoke()}><Ban aria-hidden="true" />{busy ? "Revoking" : "Confirm revocation"}</button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
