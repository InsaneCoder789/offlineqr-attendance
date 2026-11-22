"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, ChevronRight, Flag, RefreshCw, Search, ShieldCheck, Smartphone, X } from "lucide-react";
import { adminApi, type AdminDevice, type AdminStats, type DeviceActivationQr, type ReplacementRequest } from "@/admin-api";
import { DeviceVisual } from "./DeviceVisual";
import { usePortalData } from "../FacultyPortalProvider";
import { StateCard, dateTime, isForbidden, useOnline } from "./AdminStates";
import { PageHead, Pill } from "./AdminKit";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import styles from "./admin-silk.module.css";

type Decision = { request: ReplacementRequest; action: "approve" | "reject" } | null;

const statusFilters = [
  { value: "all", label: "All states" },
  { value: "ACTIVE", label: "Active" },
  { value: "PENDING", label: "Pending" },
  { value: "REVOKED", label: "Revoked" },
];

function deviceName(manufacturer: string | null | undefined, platform: string, model: string | null | undefined) {
  return `${manufacturer ?? platform} ${model ?? "device"}`;
}

/** `queueOnly` renders just the replacement approvals queue (used on the admin overview). */
export function AdminDeviceConsole({ queueOnly = false }: { queueOnly?: boolean } = {}) {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [devices, setDevices] = useState<AdminDevice[]>([]);
  const [replacements, setReplacements] = useState<ReplacementRequest[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [activation, setActivation] = useState<DeviceActivationQr | null>(null);
  const [activationImage, setActivationImage] = useState("");
  const [decision, setDecision] = useState<Decision>(null);
  const [decisionNote, setDecisionNote] = useState("Identity and device profile reviewed.");
    const [loaded, setLoaded] = useState(false);
  const online = useOnline();
  const { phase } = usePortalData();

  async function load(nextStatus = status) {
    setLoading(true);
    setError(null);
    try {
      const [nextStats, nextDevices, nextReplacements] = await Promise.all([
        adminApi.stats(), adminApi.devices(query, nextStatus === "all" ? "" : nextStatus), adminApi.replacements(),
      ]);
      setStats(nextStats);
      setDevices(nextDevices);
      setReplacements(nextReplacements);
      setLoaded(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load device governance data.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  async function showActivation(requestId: string) {
    const nextActivation = await adminApi.activationQr(requestId);
    setActivation(nextActivation);
    setActivationImage(await QRCode.toDataURL(nextActivation.qr_payload, { width: 520, margin: 2, errorCorrectionLevel: "M" }));
  }

  async function submitDecision() {
    if (!decision || decisionNote.trim().length < 3) return;
    setLoading(true);
    try {
      if (decision.action === "approve") {
        await adminApi.approve(decision.request.id, decisionNote.trim());
        await showActivation(decision.request.id);
      } else {
        await adminApi.reject(decision.request.id, decisionNote.trim());
      }
      setDecision(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Decision could not be recorded.");
    } finally {
      setLoading(false);
    }
  }

  function chooseStatus(value: string) { setStatus(value); void load(value); }

  const forbidden = isForbidden(error);
  const blocking = !loaded && Boolean(error);
  const flagged = stats?.review_required;
  const tiles = [
    { label: "Pending replacements", value: stats?.pending_replacements, hot: (stats?.pending_replacements ?? 0) > 0 },
    { label: "Active bindings", value: stats?.active_devices, hot: false },
    { label: "Revoked", value: stats?.revoked_devices, hot: false },
    { label: "Flagged for review", value: flagged, hot: (flagged ?? 0) > 0 },
  ];

  return (
    <>
      {queueOnly ? null : <PageHead
        title="Devices"
        lede="Review attendance-device bindings, approve controlled replacements and inspect each device's history."
        actions={<button type="button" className={styles.btn} disabled={loading || !online} onClick={() => void load()}><RefreshCw aria-hidden="true" className={loading ? styles.spin : undefined} />{loading ? "Refreshing" : "Refresh"}</button>}
      />}
      {!online && !loaded ? <StateCard kind="offline" onRetry={() => void load()} busy={loading} /> : null}
      {error && online && (!loaded || phase === "online") ? <StateCard kind={forbidden ? "forbidden" : "error"} message={error} onRetry={() => void load()} busy={loading} /> : null}

      {!forbidden && !blocking ? (
        <>
          {queueOnly ? null : <section aria-label="Device summary" className={styles.counts4}>
            {tiles.map((tile) => (
              <div key={tile.label} className={styles.count}>
                <p className={styles.countLabel}>{tile.label}</p>
                {tile.value === undefined ? <div className={styles.skeleton} style={{ height: "2rem", width: "3rem", marginTop: "0.25rem" }} /> : <p className={`${styles.countValue} ${tile.hot ? styles.countHot : ""}`}>{tile.value}</p>}
              </div>
            ))}
          </section>}

          <section aria-labelledby="queue-heading" className={`${styles.stack} ${styles.busyBox}`} data-busy={loading || phase === "checking" ? "true" : "false"}>
            <div className={styles.sectionHead}>
              <div style={{ minWidth: 0 }}>
                <h2 id="queue-heading" className={styles.titleWithCount}>Replacement approvals{loaded && replacements.length > 0 ? <span className={`${styles.countBadge} ${styles.countBadgeWarn}`} aria-label={`${replacements.length} pending`}>{replacements.length}</span> : null}</h2>
                <p className={styles.cardNote}>{!loaded ? "Loading requests" : replacements.length === 0 ? "None pending. " : null}A new device stays inactive until an ICT decision is recorded.</p>
              </div>
            </div>
            {!loaded ? (
              <div className={styles.queue} aria-busy="true" aria-label="Loading replacement requests">{[0, 1].map((key) => <div className={styles.skeleton} style={{ height: "14rem", borderRadius: 20 }} key={key} />)}</div>
            ) : replacements.length === 0 ? (
              <div className={styles.card}>
                <div className={styles.state}>
                  <span className={styles.stateIcon}><ShieldCheck aria-hidden="true" /></span>
                  <h3 className={styles.stateTitle}>Queue clear</h3>
                  <p className={styles.stateText}>No replacement requests need review.</p>
                </div>
              </div>
            ) : (
              <ul className={styles.queue}>
                {replacements.map((request) => {
                  const failing = request.new_integrity_status.includes("FAIL");
                  return (
                  <li key={request.id} className={`${styles.card} ${styles.queueItem}`}>
                    <div className={styles.itemTop}>
                      <div style={{ minWidth: 0 }}>
                        <strong className={styles.itemName} style={{ display: "block" }}>{request.student_name}</strong>
                        <span className={`${styles.mono} ${styles.muted}`}>{request.roll_number}</span>
                      </div>
                      <Pill tone={failing ? "bad" : "neutral"}>Integrity {request.new_integrity_status.replaceAll("_", " ").toLowerCase()}</Pill>
                    </div>
                    <dl className={styles.compare}>
                      <div className={styles.compareSide}>
                        <dt className={styles.compareLabel}>Current device</dt>
                        <dd className={styles.compareDevice}><DeviceVisual manufacturer={request.old_manufacturer} platform={request.old_platform} /><span className={styles.ellipsis2} title={deviceName(request.old_manufacturer, request.old_platform, request.old_model)}>{deviceName(request.old_manufacturer, request.old_platform, request.old_model)}</span></dd>
                      </div>
                      <div className={`${styles.compareSide} ${styles.compareNew}`}>
                        <dt className={styles.compareLabel}>Requested device</dt>
                        <dd className={styles.compareDevice}><DeviceVisual manufacturer={request.new_manufacturer} platform={request.new_platform} className={styles.chipGood} /><span className={styles.ellipsis2} title={deviceName(request.new_manufacturer, request.new_platform, request.new_model)}>{deviceName(request.new_manufacturer, request.new_platform, request.new_model)}</span></dd>
                      </div>
                    </dl>
                    {request.new_risk_flags?.length ? <ul className={styles.flags} aria-label="Risk flags">{request.new_risk_flags.map((flag) => <li key={flag} className={styles.flag}><Flag aria-hidden="true" /><span>{flag.replaceAll("_", " ").toLowerCase()}</span></li>)}</ul> : null}
                    <dl className={styles.facts} style={{ marginTop: 0 }}>
                      <div className={styles.fact}><dt>Reason</dt><dd>{request.reason}</dd></div>
                      <div className={styles.fact}><dt>Requested</dt><dd>{dateTime(request.requested_at)}</dd></div>
                    </dl>
                    <div className={styles.decide}>
                      {request.status === "APPROVED" ? <button type="button" className={styles.btnPrimary} style={{ gridColumn: "1 / -1" }} onClick={() => void showActivation(request.id).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not create activation QR."))}>Show activation QR</button> : <>
                        <button type="button" className={styles.btnPrimary} onClick={() => { setDecision({ request, action: "approve" }); setDecisionNote("Identity and device profile reviewed."); }}><Check aria-hidden="true" />Approve</button>
                        <button type="button" className={styles.btnDanger} onClick={() => { setDecision({ request, action: "reject" }); setDecisionNote(""); }}><X aria-hidden="true" />Reject</button>
                      </>}
                    </div>
                  </li>
                  );
                })}
              </ul>
            )}
          </section>

          {queueOnly ? null : <section aria-labelledby="inventory-heading" className={styles.card}>
            <div className={styles.cardHead}>
              <div style={{ minWidth: 0 }}>
                <h2 id="inventory-heading" className={styles.cardTitle}>Registered devices</h2>
                <p className={styles.cardNote}>Reviewable device facts only. Hardware identifiers and precise location are never collected.</p>
              </div>
            </div>
            <form className={styles.filterBar} onSubmit={(event) => { event.preventDefault(); void load(); }} role="search">
              <label className={styles.field} style={{ flex: "1 1 18rem" }}><span className={styles.label}>Search</span>
                <span style={{ position: "relative", display: "block" }}>
                  <Search aria-hidden="true" size={16} className={styles.inputIcon} />
                  <input className={styles.input} style={{ paddingLeft: "2.5rem" }} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Roll, student or fingerprint" />
                </span>
              </label>
              <div className={styles.field} style={{ flex: "1 1 auto" }}>
                <span className={styles.label} id="binding-label">Binding state</span>
                <div className={styles.chips} role="group" aria-labelledby="binding-label">
                  {statusFilters.map((chip) => <button key={chip.value} type="button" aria-pressed={status === chip.value} onClick={() => chooseStatus(chip.value)} className={styles.chipToggle}>{chip.label}</button>)}
                </div>
              </div>
              <button type="submit" className={styles.btnPrimary} style={{ alignSelf: "end" }} disabled={loading || !online}>Search</button>
            </form>
            {!loaded ? (
              <div style={{ display: "grid", gap: "0.75rem", padding: "1.25rem" }} aria-busy="true" aria-label="Loading devices">{[0, 1, 2].map((key) => <div className={styles.skeleton} style={{ height: "3.5rem" }} key={key} />)}</div>
            ) : devices.length === 0 ? (
              <div className={styles.state}><span className={styles.stateIcon}><Smartphone aria-hidden="true" /></span><h3 className={styles.stateTitle}>No devices found</h3><p className={styles.stateText}>{query || status !== "all" ? "No devices match the current filters." : "No attendance devices are registered yet."}</p></div>
            ) : (
              <>
                <ul className={`${styles.mobileOnly} ${styles.cards}`} style={{ listStyle: "none", margin: 0 }}>
                  {devices.map((device) => (
                    <li key={device.id}>
                      <Link className={styles.itemCard} href={`/admin/devices/${device.id}`}>
                        <span className={styles.itemTop}>
                          <span className={styles.deviceCell}><DeviceVisual manufacturer={device.manufacturer} platform={device.platform} /><span style={{ minWidth: 0 }}><span className={styles.itemName} style={{ display: "block" }}>{device.manufacturer ?? device.platform} {device.device_model ?? "Attendance device"}</span><span className={`${styles.mono} ${styles.muted} ${styles.ellipsis}`} title={device.device_reference} style={{ display: "block" }}>{device.device_reference}</span></span></span>
                          <Pill tone={deviceTone(device.status)}>{statusLabel(device.status)}</Pill>
                        </span>
                        <dl className={styles.facts} style={{ marginTop: 0 }}>
                          <DeviceFact label="Student" value={`${device.student_name} (${device.roll_number})`} />
                          <DeviceFact label="Section" value={device.section_code} />
                          <DeviceFact label="Integrity" value={humanize(device.integrity_status)} />
                          <DeviceFact label="Last seen" value={dateTime(device.last_seen_at)} />
                        </dl>
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className={`${styles.desktopOnly} ${styles.tableWrap}`} tabIndex={0} role="region" aria-label="Registered devices table">
                  <table className={styles.table}>
                    <thead><tr><th scope="col">Device</th><th scope="col">Student</th><th scope="col">Section</th><th scope="col">Integrity</th><th scope="col">Last seen</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
                    <tbody>
                      {devices.map((device) => (
                        <tr key={device.id}>
                          <td style={{ maxWidth: "20rem" }}><div className={styles.deviceCell}><DeviceVisual manufacturer={device.manufacturer} platform={device.platform} /><div style={{ minWidth: 0 }}><p className={`${styles.strong} ${styles.ellipsis}`} style={{ margin: 0 }}>{device.manufacturer ?? device.platform} {device.device_model ?? "Attendance device"}</p><p className={`${styles.mono} ${styles.muted} ${styles.ellipsis}`} style={{ margin: 0 }} title={device.device_reference}>{device.device_reference}</p></div></div></td>
                          <td style={{ maxWidth: "16rem" }}><p className={`${styles.strong} ${styles.ellipsis}`} style={{ margin: 0 }} title={device.student_name}>{device.student_name}</p><p className={`${styles.mono} ${styles.muted}`} style={{ margin: 0 }}>{device.roll_number}</p></td>
                          <td>{device.section_code}</td>
                          <td>{humanize(device.integrity_status)}</td>
                          <td className={styles.nowrap}>{dateTime(device.last_seen_at)}</td>
                          <td><Pill tone={deviceTone(device.status)}>{statusLabel(device.status)}</Pill></td>
                          <td><Link className={styles.iconLink} href={`/admin/devices/${device.id}`} aria-label={`Open device record for ${device.student_name}`}><ChevronRight aria-hidden="true" /></Link></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>}
        </>
      ) : null}

      <Dialog open={Boolean(decision)} onOpenChange={(open) => { if (!open) setDecision(null); }}>
        <DialogContent className={`${styles.tokens} ${styles.dialog}`}>
          <DialogHeader><DialogTitle>{decision?.action === "approve" ? "Approve device replacement" : "Reject device replacement"}</DialogTitle><DialogDescription>{decision ? `${decision.request.student_name}, roll ${decision.request.roll_number}` : "Record an ICT decision."}</DialogDescription></DialogHeader>
          {decision ? <dl className={styles.compare}>
            <div className={styles.compareSide}><dt className={styles.compareLabel}>Current device</dt><dd className={styles.compareDevice}><span className={styles.ellipsis2}>{deviceName(decision.request.old_manufacturer, decision.request.old_platform, decision.request.old_model)}</span></dd></div>
            <div className={`${styles.compareSide} ${styles.compareNew}`}><dt className={styles.compareLabel}>Requested device</dt><dd className={styles.compareDevice}><span className={styles.ellipsis2}>{deviceName(decision.request.new_manufacturer, decision.request.new_platform, decision.request.new_model)}</span></dd></div>
          </dl> : null}
          {decision ? <p className={styles.cardNote} style={{ margin: 0 }}>{decision.action === "approve" ? "Approving issues a single-use activation QR for the new device." : "Rejecting keeps the current binding unchanged and closes this request."}</p> : null}
          <label className={styles.field}><span className={styles.label}>{decision?.action === "approve" ? "Approval note" : "Rejection reason"}</span>
            <textarea className={`${styles.input} ${styles.textarea}`} value={decisionNote} onChange={(event) => setDecisionNote(event.target.value)} rows={4} />
            <span className={styles.cardNote}>This note becomes part of the device audit history.</span>
          </label>
          {error ? <p className={styles.errorText} role="alert">{error}</p> : null}
          <DialogFooter><button type="button" className={styles.btn} disabled={loading} onClick={() => setDecision(null)}>Cancel</button><button type="button" className={decision?.action === "reject" ? styles.btnDanger : styles.btnPrimary} disabled={loading || decisionNote.trim().length < 3} onClick={() => void submitDecision()}>{decision?.action === "approve" ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}{loading ? "Recording decision" : decision?.action === "approve" ? "Approve replacement" : "Reject request"}</button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(activation)} onOpenChange={(open) => { if (!open) setActivation(null); }}>
        <DialogContent className={`${styles.tokens} ${styles.dialog}`}>
          <DialogHeader><DialogTitle>Activate the approved device</DialogTitle><DialogDescription>This single-use QR expires at {dateTime(activation?.expires_at)} and only authorises the reviewed replacement device.</DialogDescription></DialogHeader>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {activationImage ? <div className={styles.qrBox}><img src={activationImage} alt="One-time device activation QR" /></div> : null}
          <DialogFooter><button type="button" className={styles.btn} onClick={() => setActivation(null)}>Close</button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function DeviceFact({ label, value }: { label: string; value: string }) {
  return <div className={styles.fact}><dt>{label}</dt><dd>{value}</dd></div>;
}

function humanize(value: string) {
  const text = value.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function statusLabel(status: string) {
  return humanize(status);
}

function deviceTone(status: string): "good" | "warn" | "bad" {
  return status === "ACTIVE" ? "good" : status === "REVOKED" ? "bad" : "warn";
}
