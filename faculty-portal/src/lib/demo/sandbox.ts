/** The web presence sandbox. A whole classroom that lives in memory: no server, no database, no network.
 *
 *  What is real: the challenge derivation (the same code the student app uses), ECDSA P-256 passkey signatures from
 *  WebCrypto, ML-DSA-65 post-quantum signatures, and every server check. What is modelled: the phone's secure chip
 *  (a WebCrypto key stands in for it), the campus network and the room beacon. The points and levels copy
 *  backend/app/assurance_service.py, so a scan scores here as it would on the real server. */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { bytesToBase64Url, base64UrlToBytes, bytesToHex } from "../student/encoding";
import { deriveChallenge, formatCapturedAt } from "../student/protocol";
import { generatePqKey, proofMessage, signProof, verifyProof, type PqKeyPair } from "../student/pq";

export const POINTS = { PASSKEY_UV: 35, WIFI_ASSOCIATION: 30, ROOM_BEACON: 25, NETWORK_EGRESS: 10 } as const;
export const MIN_OK = 50;
export const MIN_HIGH = 70;
const ORIGIN = "https://attendance.kiit.example";
const RP_ID = "attendance.kiit.example";
const SESSION_ID = "6f3c1a52-4d0e-4b8a-9b1f-2a7c5d9e8f10";

export type Level = "HIGH" | "OK" | "REVIEW";
export type Mode = "classical" | "hybrid";
export type ActorId = "asha" | "meera" | "ravi" | "nisha" | "kabir" | "dev";

export type Actor = {
  id: ActorId;
  name: string;
  role: string;
  story: string;
  where: "room" | "hostel" | "home";
  /** What the server can see about the connection this phone uses. */
  wifiInRoom: boolean;
  beacon: boolean;
  campusNetwork: boolean;
  registered: boolean;
};

export const ACTORS: Actor[] = [
  { id: "asha", name: "Asha", role: "In the room", where: "room", registered: true, wifiInRoom: true, beacon: true, campusNetwork: true,
    story: "Sits in room 204 on campus Wi-Fi with her own phone. The ordinary honest scan." },
  { id: "meera", name: "Meera", role: "In the room, no Wi-Fi", where: "room", registered: true, wifiInRoom: false, beacon: true, campusNetwork: false,
    story: "Also in room 204, but on mobile data. Her phone still reaches the room beacon." },
  { id: "ravi", name: "Ravi", role: "In the hostel", where: "hostel", registered: true, wifiInRoom: false, beacon: false, campusNetwork: true,
    story: "A friend photographed the QR code and sent it to him. He scans from the hostel with his own passkey." },
  { id: "nisha", name: "Nisha", role: "Absent", where: "home", registered: true, wifiInRoom: false, beacon: false, campusNetwork: false,
    story: "At home today. Her friend Kabir would like to mark her present." },
  { id: "kabir", name: "Kabir", role: "In the room", where: "room", registered: true, wifiInRoom: true, beacon: true, campusNetwork: true,
    story: "Sits in room 204 with a perfectly good connection. Willing to scan for Nisha too." },
  { id: "dev", name: "Dev", role: "A script", where: "home", registered: false, wifiInRoom: false, beacon: false, campusNetwork: false,
    story: "A program with a QR code and a key it made itself. No phone, no registered passkey." },
];

export type QrPayload = {
  protocol_version: string; session_id: string; epoch: number; issued_at: string; expires_at: string;
  challenge: string; key_id: string; signature: string;
};

export type Proof = {
  proof_id: string;
  student_id: ActorId;
  qr_payload: QrPayload;
  captured_at: string;
  credential_id: string;
  assertion: { clientDataJSON: string; authenticatorData: string; signature: string };
  pq_signature?: string;
};

export type Step = { id: string; title: string; detail: string; status: "pass" | "fail" | "skip"; facts: [string, string][]; ms: number };
export type Evidence = { kind: string; label: string; points: number; verified: boolean; note: string };
export type Outcome = {
  result: "ACCEPTED" | "REJECTED" | "ALREADY_ACCEPTED";
  code: string | null;
  message: string;
  level: Level | null;
  total: number;
  evidence: Evidence[];
  steps: Step[];
  actorId: ActorId;
  claimedId: ActorId;
};

type Identity = { ec: CryptoKeyPair; pq: PqKeyPair; credentialId: string; counter: number };

const encoder = new TextEncoder();

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}
function cat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
const short = (bytes: Uint8Array, n = 6) => `${bytesToHex(bytes.subarray(0, n))}...`;
const lengthOf = (b64: string) => base64UrlToBytes(b64).length;
const timed = async <T,>(work: () => Promise<T> | T): Promise<[T, number]> => { const t = performance.now(); const value = await work(); return [value, Math.max(0.1, performance.now() - t)]; };

export function levelFor(total: number): Level {
  return total >= MIN_HIGH ? "HIGH" : total >= MIN_OK ? "OK" : "REVIEW";
}

export class Sandbox {
  mode: Mode = "hybrid";
  clock = Date.now();
  private identities = new Map<ActorId, Identity>();
  private registry = new Map<string, { student: ActorId; ecPublic: CryptoKey; pqPublic: Uint8Array | null }>();
  private seen = new Map<string, ActorId>();
  private accepted = new Set<ActorId>();
  private epoch = 41;
  roster: { id: ActorId; name: string; level: Level; total: number; via: ActorId }[] = [];

  static async create(): Promise<Sandbox> {
    const box = new Sandbox();
    for (const actor of ACTORS) {
      const ec = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
      const pq = generatePqKey();
      const credentialId = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      box.identities.set(actor.id, { ec, pq, credentialId, counter: 0 });
      if (actor.registered) {
        const publicKey = await crypto.subtle.importKey("raw", await crypto.subtle.exportKey("raw", ec.publicKey), { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]);
        box.registry.set(credentialId, { student: actor.id, ecPublic: publicKey, pqPublic: pq.publicKey });
      }
    }
    return box;
  }

  actor(id: ActorId): Actor { return ACTORS.find((a) => a.id === id)!; }
  identity(id: ActorId): Identity { return this.identities.get(id)!; }
  newClass(): void { this.epoch += 1; this.seen.clear(); this.accepted.clear(); this.roster = []; }
  reset(): void { this.newClass(); }

  /** The QR code on the teacher's screen right now. It changes every few seconds. */
  qr(): QrPayload {
    const issued = new Date(this.clock);
    return {
      protocol_version: "ATTENDANCE_QR_V1", session_id: SESSION_ID, epoch: this.epoch,
      issued_at: issued.toISOString(), expires_at: new Date(this.clock + 40_000).toISOString(),
      challenge: bytesToBase64Url(new Uint8Array(24).map((_, i) => (this.epoch * 31 + i * 7) & 255)),
      key_id: "institution-root-2026-01", signature: bytesToBase64Url(new Uint8Array(48).map((_, i) => (this.epoch * 17 + i * 13) & 255)),
    };
  }

  /** What the attacker gets from a quantum computer: the private passkey that goes with a leaked public key. */
  async breakPasskey(victim: ActorId): Promise<CryptoKey> { return this.identity(victim).ec.privateKey; }

  // --- the phone ----------------------------------------------------------------------------------------------

  /** Build one scan on a phone. `options` lets a test or an attacker change exactly one thing. */
  async buildProof(actorId: ActorId, options: {
    claimAs?: ActorId; qr?: QrPayload; offsetMs?: number; proofId?: string; withPq?: boolean;
    passkeyOwner?: ActorId; ecKeyOverride?: CryptoKey; pqOwner?: ActorId; credentialOwner?: ActorId;
  } = {}): Promise<{ proof: Proof; steps: Step[] }> {
    const claimed = options.claimAs ?? actorId;
    const holder = this.identity(options.passkeyOwner ?? actorId);
    const qr = options.qr ?? this.qr();
    const capturedAt = formatCapturedAt(new Date(new Date(qr.issued_at).getTime() + (options.offsetMs ?? 1500)));
    const proofId = options.proofId ?? crypto.randomUUID();
    const steps: Step[] = [];

    const [challenge, tChallenge] = await timed(() => deriveChallenge({ qrPayload: qr, studentId: claimed, capturedAt, proofId }));
    steps.push({ id: "challenge", title: "Phone works out the challenge", status: "pass", ms: tChallenge,
      detail: "A fingerprint of this exact scan: the QR code, who scanned, when, and a one-off id. The phone does this itself, so it works with no signal.",
      facts: [["Challenge", short(challenge, 12)], ["Covers", "QR code, student, time, proof id"]] });

    const clientData = JSON.stringify({ type: "webauthn.get", challenge: bytesToBase64Url(challenge), origin: ORIGIN });
    const counter = holder.counter + 1;
    holder.counter = counter;
    const authData = cat(await sha256(encoder.encode(RP_ID)), new Uint8Array([0x05]), new Uint8Array([counter >>> 24, counter >>> 16, counter >>> 8, counter].map((n) => n & 255)));
    const [ecSignature, tEc] = await timed(async () => new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, options.ecKeyOverride ?? holder.ec.privateKey, cat(authData, await sha256(encoder.encode(clientData))) as BufferSource)));
    const assertion = { clientDataJSON: bytesToBase64Url(encoder.encode(clientData)), authenticatorData: bytesToBase64Url(authData), signature: bytesToBase64Url(ecSignature) };
    steps.push({ id: "passkey", title: "Passkey signs it after a fingerprint or face check", status: "pass", ms: tEc,
      detail: "The phone's secure chip signs the challenge with an elliptic-curve key. Today this is very hard to forge. A large quantum computer could forge it.",
      facts: [["Algorithm", "ECDSA P-256"], ["Signature", `${ecSignature.length} bytes`], ["Starts", short(ecSignature)]] });

    let pqSignature: string | undefined;
    if (options.withPq !== false) {
      const pqKey = this.identity(options.pqOwner ?? options.passkeyOwner ?? actorId).pq;
      const [signature, tPq] = await timed(() => signProof(pqKey, challenge, assertion));
      pqSignature = signature;
      steps.push({ id: "pq", title: "Phone adds a post-quantum signature", status: "pass", ms: tPq,
        detail: "A second, lattice-based signature (ML-DSA-65) over the same challenge and a hash of the passkey signature. The two are welded together.",
        facts: [["Algorithm", "ML-DSA-65, FIPS 204"], ["Signature", `${lengthOf(signature)} bytes`], ["Public key", `${pqKey.publicKey.length} bytes`]] });
    } else {
      steps.push({ id: "pq", title: "Post-quantum signature left out", status: "skip", ms: 0, detail: "This scan carries only the passkey signature.", facts: [] });
    }
    const proof: Proof = {
      proof_id: proofId, student_id: claimed, qr_payload: qr, captured_at: capturedAt,
      credential_id: (this.identity(options.credentialOwner ?? options.passkeyOwner ?? actorId)).credentialId, assertion,
      ...(pqSignature ? { pq_signature: pqSignature } : {}),
    };
    return { proof, steps };
  }

  // --- the server -----------------------------------------------------------------------------------------------

  async submit(proof: Proof, deviceOwner: ActorId, clientSteps: Step[] = []): Promise<Outcome> {
    const device = this.actor(deviceOwner);
    const steps: Step[] = [...clientSteps];
    const outcome = (code: string | null, message: string, extra: Partial<Outcome> = {}): Outcome => ({
      result: code ? "REJECTED" : "ACCEPTED", code, message, level: null, total: 0, evidence: [], steps,
      actorId: deviceOwner, claimedId: proof.student_id, ...extra,
    });
    const fail = (id: string, title: string, code: string, message: string, facts: [string, string][] = [], ms = 0.2): Outcome => {
      steps.push({ id, title, detail: message, status: "fail", facts: [["Result", code], ...facts], ms });
      return outcome(code, message);
    };

    // 1. The QR code was current when it was scanned.
    const captured = new Date(proof.captured_at).getTime();
    const expires = new Date(proof.qr_payload.expires_at).getTime();
    const issued = new Date(proof.qr_payload.issued_at).getTime();
    if (captured > expires + 1500 || captured < issued - 1500) {
      return fail("qr", "Server checks the QR code was current", "QR_EXPIRED", "The code had already changed when this scan was made.",
        [["Scanned", `${Math.round((captured - issued) / 1000)} s after the code appeared`], ["Valid for", "40 s"]]);
    }
    steps.push({ id: "qr", title: "Server checks the QR code was current", status: "pass", ms: 0.2,
      detail: "The scan time sits inside the window the teacher's code was valid for.", facts: [["Epoch", String(proof.qr_payload.epoch)], ["Scan time", proof.captured_at]] });

    // 2. The passkey is one the college registered, and it belongs to the student named in the scan.
    const record = this.registry.get(proof.credential_id);
    if (!record) {
      return fail("passkey-known", "Server looks up the passkey", "PASSKEY_NOT_FOUND", "The college has no passkey registered with this id.", [["Credential", short(base64UrlToBytes(proof.credential_id))]]);
    }
    if (record.student !== proof.student_id) {
      return fail("passkey-known", "Server looks up the passkey", "PASSKEY_NOT_OWNER", "This passkey belongs to a different student than the one named in the scan.",
        [["Registered to", this.actor(record.student).name], ["Scan names", this.actor(proof.student_id).name]]);
    }
    steps.push({ id: "passkey-known", title: "Server looks up the passkey", status: "pass", ms: 0.3,
      detail: "Registered to this student, and still active.", facts: [["Student", this.actor(record.student).name]] });

    // 3. The challenge inside the signed data is the one this scan should produce.
    const expected = await deriveChallenge({ qrPayload: proof.qr_payload, studentId: proof.student_id, capturedAt: proof.captured_at, proofId: proof.proof_id });
    let clientChallenge = "";
    try { clientChallenge = JSON.parse(new TextDecoder().decode(base64UrlToBytes(proof.assertion.clientDataJSON))).challenge ?? ""; } catch { /* handled below */ }
    if (clientChallenge !== bytesToBase64Url(expected)) {
      return fail("challenge", "Server rebuilds the challenge itself", "CHALLENGE_MISMATCH", "The signature was made for a different scan, so it cannot vouch for this one.",
        [["Server expects", short(expected, 8)], ["Signature covers", short(base64UrlToBytes(clientChallenge || "AA"), 8)]]);
    }
    steps.push({ id: "challenge", title: "Server rebuilds the challenge itself", status: "pass", ms: 0.4,
      detail: "It recomputes the challenge from the scan and compares. A signature cannot be moved to another scan.", facts: [["Matches", short(expected, 8)]] });

    // 4. The passkey signature verifies.
    const authData = base64UrlToBytes(proof.assertion.authenticatorData);
    const signed = cat(authData, await sha256(base64UrlToBytes(proof.assertion.clientDataJSON)));
    const [ecOk, tEc] = await timed(() => crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, record.ecPublic, base64UrlToBytes(proof.assertion.signature) as BufferSource, signed as BufferSource));
    if (!ecOk) {
      return fail("ecdsa", "Server verifies the passkey signature", "INVALID_ASSERTION", "The passkey signature does not match the registered key.", [["Algorithm", "ECDSA P-256"]], tEc);
    }
    steps.push({ id: "ecdsa", title: "Server verifies the passkey signature", status: "pass", ms: tEc,
      detail: "Checked against the public key stored when the student set up the passkey.", facts: [["Algorithm", "ECDSA P-256"]] });

    // 5. The post-quantum signature verifies, and cannot be left out.
    if (this.mode === "hybrid") {
      if (record.pqPublic) {
        if (!proof.pq_signature) {
          return fail("pq", "Server verifies the post-quantum signature", "PQ_SIGNATURE_REQUIRED", "This passkey has a post-quantum key on file, so a scan without that signature is refused. Removing it does not lower the bar.", [["Key on file", "ML-DSA-65"]]);
        }
        const message = await proofMessage(expected, proof.assertion);
        const [pqOk, tPq] = await timed(() => verifyProof(record.pqPublic!, proof.pq_signature!, message));
        if (!pqOk) {
          return fail("pq", "Server verifies the post-quantum signature", "PQ_SIGNATURE_INVALID", "The post-quantum signature does not match this scan and this passkey signature.", [["Algorithm", "ML-DSA-65"]], tPq);
        }
        steps.push({ id: "pq", title: "Server verifies the post-quantum signature", status: "pass", ms: tPq,
          detail: "Both signatures must hold. Breaking one algorithm is not enough.", facts: [["Algorithm", "ML-DSA-65"], ["Bound to", "challenge plus the passkey signature"]] });
      }
    } else {
      steps.push({ id: "pq", title: "Post-quantum check is switched off", status: "skip", ms: 0,
        detail: "This server trusts the passkey signature alone, as a web app without post-quantum signing would.", facts: [] });
    }

    // 6. A proof id works once.
    const prior = this.seen.get(proof.proof_id);
    if (prior) {
      steps.push({ id: "replay", title: "Server checks the proof id is new", status: "pass", ms: 0.2, detail: "Seen before for the same student, so the earlier result is returned without recording anything twice.", facts: [["Proof id", `${proof.proof_id.slice(0, 8)}...`]] });
      return outcome(null, "Already recorded. Nothing changed.", { result: "ALREADY_ACCEPTED" });
    }
    this.seen.set(proof.proof_id, proof.student_id);
    steps.push({ id: "replay", title: "Server checks the proof id is new", status: "pass", ms: 0.2, detail: "First time this id is used.", facts: [["Proof id", `${proof.proof_id.slice(0, 8)}...`]] });

    // 7. Layered evidence, scored.
    const evidence: Evidence[] = [
      { kind: "PASSKEY_UV", label: "Passkey unlocked with fingerprint or face", points: POINTS.PASSKEY_UV, verified: true, note: "Signature verified." },
      { kind: "WIFI_ASSOCIATION", label: "Campus Wi-Fi in this room", points: POINTS.WIFI_ASSOCIATION,
        verified: device.wifiInRoom && deviceOwner === proof.student_id,
        note: device.wifiInRoom ? (deviceOwner === proof.student_id ? "This student's own login was on the room's access point." : "The room's access point has no sign-in for this student.") : "No sign-in on the room's access point." },
      { kind: "ROOM_BEACON", label: "Room beacon reached", points: POINTS.ROOM_BEACON, verified: device.beacon,
        note: device.beacon ? "The phone fetched the room's 10-second token." : "No token: the phone is not on the room's network." },
      { kind: "NETWORK_EGRESS", label: "Request from the campus network", points: POINTS.NETWORK_EGRESS, verified: device.campusNetwork,
        note: device.campusNetwork ? "Address is inside the campus range." : "Address is outside the campus range." },
    ];
    const total = evidence.reduce((sum, item) => sum + (item.verified ? item.points : 0), 0);
    const level = levelFor(total);
    steps.push({ id: "score", title: "Server adds up the evidence", status: "pass", ms: 0.3,
      detail: "Each independent signal adds points. A weak total is sent to a teacher for review, never silently rejected.",
      facts: [["Total", `${total} points`], ["Level", level]] });
    this.accepted.add(proof.student_id);
    this.roster = [...this.roster.filter((r) => r.id !== proof.student_id), { id: proof.student_id, name: this.actor(proof.student_id).name, level, total, via: deviceOwner }];
    return { ...outcome(null, "Attendance recorded."), result: "ACCEPTED", level, total, evidence };
  }

  async scan(actorId: ActorId, options: Parameters<Sandbox["buildProof"]>[1] = {}): Promise<Outcome> {
    const { proof, steps } = await this.buildProof(actorId, options);
    return this.submit(proof, actorId, steps);
  }
}
