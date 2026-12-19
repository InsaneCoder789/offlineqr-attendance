"use client";

import { useState } from "react";
import { Copy, KeyRound, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { assuranceApi, type AccessPoint, type BeaconKey, type Room } from "@/lib/assurance-api";
import { beaconStatus, normalizeMac, validateAccessPoint, type AccessPointDraft } from "@/lib/assurance-format";
import { formatDateTime, formatRelative, orNotAvailable } from "@/lib/admin-format";
import { Pill, silk as styles, type Resource } from "./AdminKit";
import { ConfirmDialog, SectionState } from "./AdminAssuranceKit";

const blank: AccessPointDraft = { ap_mac: "", room: "", building: "", label: "" };

function AccessPointDialog({ editing, open, rooms, onClose, onSaved }: { editing: AccessPoint | null; open: boolean; rooms: Room[]; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState<AccessPointDraft>(blank);
  const [seen, setSeen] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Reset the form whenever the dialog is opened for a different access point.
  const identity = open ? (editing?.ap_mac ?? "new") : null;
  if (identity !== seen) {
    setSeen(identity);
    setDraft(editing ? { ap_mac: editing.ap_mac, room: editing.room, building: editing.building ?? "", label: editing.label ?? "" } : blank);
    setTouched(false);
    setError(null);
  }
  const errors = validateAccessPoint(draft, Boolean(editing));
  const set = (key: keyof AccessPointDraft) => (event: React.ChangeEvent<HTMLInputElement>) => setDraft((value) => ({ ...value, [key]: event.target.value }));

  async function save() {
    setTouched(true);
    if (Object.keys(errors).length) return;
    setBusy(true);
    setError(null);
    try {
      const mac = editing ? editing.ap_mac : (normalizeMac(draft.ap_mac) as string);
      await assuranceApi.saveAccessPoint(mac, { room: draft.room.trim(), building: draft.building.trim() || undefined, label: draft.label.trim() || undefined });
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The access point could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      title={editing ? "Edit access point" : "Add an access point"}
      description="The campus Wi-Fi log says which access point a phone connected to. Linking it to a room lets us treat that connection as evidence the student was in that room."
      confirmLabel={editing ? "Save changes" : "Add access point"}
      busyLabel="Saving"
      busy={busy}
      error={error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <label className={styles.field}>
        <span className={styles.label}>Access point address</span>
        <input className={styles.input} value={draft.ap_mac} onChange={set("ap_mac")} readOnly={Boolean(editing)} spellCheck={false} autoCapitalize="none" placeholder="3c:22:fb:10:a4:9e" aria-invalid={touched && Boolean(errors.ap_mac)} aria-describedby="ap-mac-help" />
        <span id="ap-mac-help" className={touched && errors.ap_mac ? styles.fieldError : styles.cardNote} style={{ margin: 0 }}>{touched && errors.ap_mac ? errors.ap_mac : editing ? "The address cannot be changed. Delete the access point and add it again if it was entered wrongly." : "Printed on the access point or shown in the Wi-Fi controller."}</span>
      </label>
      <label className={styles.field}>
        <span className={styles.label}>Room</span>
        <input className={styles.input} value={draft.room} onChange={set("room")} list="assurance-rooms" placeholder="For example B-204" aria-invalid={touched && Boolean(errors.room)} aria-describedby="ap-room-help" />
        <datalist id="assurance-rooms">{rooms.map((room) => <option key={room.room} value={room.room} />)}</datalist>
        <span id="ap-room-help" className={touched && errors.room ? styles.fieldError : styles.cardNote} style={{ margin: 0 }}>{touched && errors.room ? errors.room : "Use the same room name the timetable uses."}</span>
      </label>
      <div className={styles.formGrid}>
        <label className={styles.field}><span className={styles.label}>Building (optional)</span><input className={styles.input} value={draft.building} onChange={set("building")} /></label>
        <label className={styles.field}><span className={styles.label}>Label (optional)</span><input className={styles.input} value={draft.label} onChange={set("label")} placeholder="Ceiling, rear wall" /></label>
      </div>
    </ConfirmDialog>
  );
}

function BeaconKeyDialog({ room, onClose, onRotated }: { room: string | null; onClose: () => void; onRotated: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<BeaconKey | null>(null);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);

  const close = () => { setKey(null); setError(null); setCopied(null); onClose(); };
  async function rotate() {
    if (!room) return;
    setBusy(true);
    setError(null);
    try {
      setKey(await assuranceApi.rotateBeaconKey(room));
      onRotated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The key could not be created.");
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key.beacon_key_b64url);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <Dialog open={room !== null} onOpenChange={(next) => { if (!next && !busy && !key) close(); }}>
      <DialogContent showCloseButton={!key} className={`${styles.tokens} ${styles.dialog}`}>
        {key ? (
          <>
            <DialogHeader>
              <DialogTitle>New beacon key for room {key.room}</DialogTitle>
              <DialogDescription>Copy it into the beacon device for this room now.</DialogDescription>
            </DialogHeader>
            <div className={styles.keyBox}>
              <p><TriangleAlert aria-hidden="true" size={16} style={{ display: "inline", verticalAlign: "-2px", marginRight: "0.375rem" }} />This key is shown only once. It cannot be looked up later. If you lose it, create another, which stops this one working.</p>
              <div className={styles.keyValue} aria-label="Beacon key">{key.beacon_key_b64url}</div>
              <span className={styles.itemMeta}>Key reference <span className={styles.mono}>{key.beacon_key_id}</span></span>
              <button type="button" className={styles.btn} onClick={() => void copy()}><Copy aria-hidden="true" />Copy key</button>
              <span role="status" className={styles.itemMeta}>{copied === "yes" ? "Copied to the clipboard." : copied === "failed" ? "Could not copy automatically. Select the key above and copy it by hand." : ""}</span>
            </div>
            <DialogFooter><button type="button" className={styles.btnPrimary} onClick={close}>I have saved the key</button></DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Create a new beacon key for room {room}?</DialogTitle>
              <DialogDescription>The room beacon is a small device that gives out short-lived codes only phones in the room can pick up. Making a new key stops the current one working straight away, so the beacon must be updated before the next class in this room, or students there will lose that evidence.</DialogDescription>
            </DialogHeader>
            {error ? <p role="alert" className={styles.errorText}>{error}</p> : null}
            <DialogFooter>
              <button type="button" className={styles.btn} disabled={busy} onClick={close}>Cancel</button>
              <button type="button" className={styles.btnPrimary} disabled={busy} onClick={() => void rotate()}>{busy ? "Creating" : "Create new key"}</button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AdminAssuranceNetwork({ accessPoints, rooms }: { accessPoints: Resource<AccessPoint[]>; rooms: Resource<Room[]> }) {
  const [editing, setEditing] = useState<AccessPoint | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<AccessPoint | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [rotateRoom, setRotateRoom] = useState<string | null>(null);
  const online = accessPoints.online;
  const roomList = rooms.data ?? [];

  async function remove() {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await assuranceApi.deleteAccessPoint(deleting.ap_mac);
      setDeleting(null);
      accessPoints.reload();
      rooms.reload();
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : "The access point could not be deleted.");
    } finally {
      setDeleteBusy(false);
    }
  }

  const aps = accessPoints.data;
  const roomsData = rooms.data;
  const roomPill = (room: Room) => { const status = beaconStatus(room.beacon_last_seen_at); return <Pill tone={status.tone}>{room.beacon_key_id ? status.label : "No key yet"}</Pill>; };

  return (
    <section className={styles.section} aria-labelledby="assurance-network-heading">
      <div style={{ padding: "0 0.25rem" }}>
        <h2 id="assurance-network-heading" className={styles.cardTitle} style={{ fontSize: "1.25rem" }}>Network presence setup</h2>
        <p className={styles.sectionIntro}>Two ways to show a phone is physically in a room. The campus Wi-Fi tells us which access point a phone connected to. A small beacon device in the room gives out short-lived codes. Both need to be set up room by room.</p>
      </div>

      <section className={`${styles.card} ${styles.busyBox}`} data-busy={accessPoints.refreshing ? "true" : "false"} aria-labelledby="ap-heading">
        <div className={styles.cardHead}>
          <div><h3 id="ap-heading" className={styles.cardTitle}>Access points and rooms</h3><p className={styles.cardNote}>Which Wi-Fi access point covers which room. A phone connected to one of these counts as being in that room.</p></div>
          <button type="button" className={styles.btnPrimary} disabled={!online} onClick={() => setAdding(true)}><Plus aria-hidden="true" />Add access point</button>
        </div>
        <SectionState resource={accessPoints} rows={3} empty={{ when: (value) => value.length === 0, title: "No access points linked yet", text: "Add an access point and the room it covers. Until then, Wi-Fi cannot be used as evidence." }} />
        {aps && aps.length > 0 ? (
          <>
            <div className={`${styles.desktopOnly} ${styles.tableWrap}`} tabIndex={0} role="region" aria-label="Access points table">
              <table className={styles.table}>
                <thead><tr><th scope="col">Access point</th><th scope="col">Room</th><th scope="col">Building</th><th scope="col">Label</th><th scope="col">Last seen</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {aps.map((ap) => (
                    <tr key={ap.ap_mac}>
                      <td className={styles.mono}>{ap.ap_mac}</td>
                      <td className={styles.strong}>{ap.room}</td>
                      <td>{orNotAvailable(ap.building)}</td>
                      <td>{orNotAvailable(ap.label)}</td>
                      <td className={styles.nowrap} title={formatDateTime(ap.last_seen_at)}>{ap.last_seen_at ? formatRelative(ap.last_seen_at) : "Never seen"}</td>
                      <td><span className={styles.tableActions}>
                        <button type="button" className={styles.btn} disabled={!online} onClick={() => setEditing(ap)} aria-label={`Edit access point ${ap.ap_mac}`}><Pencil aria-hidden="true" />Edit</button>
                        <button type="button" className={styles.btnDanger} disabled={!online} onClick={() => { setDeleteError(null); setDeleting(ap); }} aria-label={`Delete access point ${ap.ap_mac}`}><Trash2 aria-hidden="true" />Delete</button>
                      </span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={`${styles.mobileOnly} ${styles.cards}`} style={{ listStyle: "none", margin: 0 }}>
              {aps.map((ap) => (
                <li key={ap.ap_mac} className={styles.itemCard}>
                  <span className={styles.itemTop}><span className={styles.itemName}>Room {ap.room}</span><span className={styles.muted} style={{ fontSize: "0.8125rem" }}>{ap.last_seen_at ? formatRelative(ap.last_seen_at) : "Never seen"}</span></span>
                  <span className={`${styles.mono} ${styles.itemMeta}`}>{ap.ap_mac}</span>
                  <span className={styles.itemMeta}>{[ap.building, ap.label].filter(Boolean).join(", ") || "No building or label"}</span>
                  <span className={styles.tableActions} style={{ justifyContent: "flex-start" }}>
                    <button type="button" className={styles.btn} disabled={!online} onClick={() => setEditing(ap)} aria-label={`Edit access point ${ap.ap_mac}`}><Pencil aria-hidden="true" />Edit</button>
                    <button type="button" className={styles.btnDanger} disabled={!online} onClick={() => { setDeleteError(null); setDeleting(ap); }} aria-label={`Delete access point ${ap.ap_mac}`}><Trash2 aria-hidden="true" />Delete</button>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <section className={`${styles.card} ${styles.busyBox}`} data-busy={rooms.refreshing ? "true" : "false"} aria-labelledby="rooms-heading">
        <div className={styles.cardHead}>
          <div><h3 id="rooms-heading" className={styles.cardTitle}>Room beacons</h3><p className={styles.cardNote}>Each room beacon has a secret key. A new key is shown once, when you create it. Rotate a key if a beacon is replaced, moved, or you think the key was seen by someone else.</p></div>
        </div>
        <SectionState resource={rooms} rows={3} empty={{ when: (value) => value.length === 0, title: "No rooms yet", text: "Rooms appear here once an access point is linked to them." }} />
        {roomsData && roomsData.length > 0 ? (
          <>
            <div className={`${styles.desktopOnly} ${styles.tableWrap}`} tabIndex={0} role="region" aria-label="Rooms table">
              <table className={styles.table}>
                <thead><tr><th scope="col">Room</th><th scope="col">Access points</th><th scope="col">Beacon</th><th scope="col">Last heard from</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
                <tbody>
                  {roomsData.map((room) => (
                    <tr key={room.room}>
                      <td className={styles.strong}>{room.room}</td>
                      <td>{room.ap_count}</td>
                      <td>{roomPill(room)}</td>
                      <td className={styles.nowrap} title={formatDateTime(room.beacon_last_seen_at)}>{room.beacon_last_seen_at ? formatRelative(room.beacon_last_seen_at) : "Never"}</td>
                      <td><span className={styles.tableActions}><button type="button" className={styles.btn} disabled={!online} onClick={() => setRotateRoom(room.room)} aria-label={`Rotate beacon key for room ${room.room}`}><KeyRound aria-hidden="true" />Rotate key</button></span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={`${styles.mobileOnly} ${styles.cards}`} style={{ listStyle: "none", margin: 0 }}>
              {roomsData.map((room) => (
                <li key={room.room} className={styles.itemCard}>
                  <span className={styles.itemTop}><span className={styles.itemName}>Room {room.room}</span>{roomPill(room)}</span>
                  <span className={styles.itemMeta}>{room.ap_count} {room.ap_count === 1 ? "access point" : "access points"}. Beacon last heard from: {room.beacon_last_seen_at ? formatRelative(room.beacon_last_seen_at).toLowerCase() : "never"}.</span>
                  <button type="button" className={styles.btn} disabled={!online} onClick={() => setRotateRoom(room.room)} aria-label={`Rotate beacon key for room ${room.room}`}><KeyRound aria-hidden="true" />Rotate key</button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <AccessPointDialog editing={editing} open={adding || editing !== null} rooms={roomList} onClose={() => { setAdding(false); setEditing(null); }} onSaved={() => { accessPoints.reload(); rooms.reload(); }} />
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this access point?"
        description={deleting ? `Phones that connect through ${deleting.ap_mac} will no longer count as being in room ${deleting.room}. Past attendance is not changed.` : ""}
        confirmLabel="Delete access point"
        busyLabel="Deleting"
        tone="danger"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void remove()}
        onClose={() => { setDeleting(null); setDeleteError(null); }}
      />
      <BeaconKeyDialog room={rotateRoom} onClose={() => setRotateRoom(null)} onRotated={() => rooms.reload()} />
    </section>
  );
}
