/** From a decoded QR to a saved proof. Offline-safe: needs only the phone, the passkey and the saved student details. */
import { deriveChallenge } from "./protocol";
import { newUuid } from "./encoding";
import { fetchBeaconToken } from "./beacon";
import { parseQrText, qrTiming, type QrParse } from "./qr";
import { roomForSession, type Bootstrap } from "./classes";
import type { Outbox } from "./outbox";
import { PasskeyError, signChallenge } from "./webauthn";
import { signWithStoredKey } from "./pq";
import type { AssertionParts, CredentialInfo, QrPayload, StoredProof } from "./types";

export type ScanFailure =
  | { ok: false; reason: "not_attendance" | "unsupported" | "not_json" | "too_large"; message: string }
  | { ok: false; reason: "expired" | "not_yet"; message: string }
  | { ok: false; reason: "duplicate"; message: string; existing: StoredProof }
  | { ok: false; reason: "passkey"; message: string; passkey: PasskeyError["kind"] }
  | { ok: false; reason: "save_failed"; message: string };

export type ScanSuccess = { ok: true; proof: StoredProof; beaconAttached: boolean };

export type ScanContext = {
  studentId: string;
  credential: CredentialInfo;
  bootstrap: Bootstrap | null;
  outbox: Outbox;
  beaconTemplate?: string;
  spotCheckId?: string;
  deviceHint?: string;
  sign?: (challenge: Uint8Array, credentialId: string, rpId: string | null) => Promise<{ assertion: AssertionParts; credentialId: string }>;
  pqSign?: (challenge: Uint8Array, assertion: AssertionParts) => Promise<string | null>;
  beacon?: typeof fetchBeaconToken;
  newId?: () => string;
  now?: () => number;
};

const PARSE_MESSAGES: Record<Extract<QrParse, { ok: false }>["reason"], string> = {
  not_json: "That is not an attendance code. Point at the code on your teacher's screen.",
  not_attendance: "That is not an attendance code. Point at the code on your teacher's screen.",
  unsupported: "This code is from a newer version than your app understands. Update the app and try again.",
  too_large: "That is not an attendance code. Point at the code on your teacher's screen.",
};

export async function processScan(text: string, capturedAt: Date, ctx: ScanContext): Promise<ScanSuccess | ScanFailure> {
  const parsed = parseQrText(text);
  if (!parsed.ok) return { ok: false, reason: parsed.reason, message: PARSE_MESSAGES[parsed.reason] };
  const payload: QrPayload = parsed.payload;
  const timing = qrTiming(payload, capturedAt.getTime());
  if (timing === "expired") return { ok: false, reason: "expired", message: "That code had already changed. Wait for the next one and scan again. If this keeps happening, check that your phone's date and time are set automatically." };
  if (timing === "not_yet") return { ok: false, reason: "not_yet", message: "Your phone's clock looks wrong, so the code seems to be from the future. Set date and time to automatic and scan again." };

  const kind = ctx.spotCheckId ? "spot_check" : "attendance";
  if (kind === "attendance") {
    const existing = (await ctx.outbox.list()).find((p) => p.kind === "attendance" && p.session_id === payload.session_id && p.student_id === ctx.studentId && p.state !== "rejected");
    if (existing) return { ok: false, reason: "duplicate", message: "You already scanned for this class. Your attendance is saved.", existing };
  }

  const proofId = (ctx.newId ?? newUuid)();
  const capturedAtIso = capturedAt.toISOString();
  const challenge = await deriveChallenge({ qrPayload: payload, studentId: ctx.studentId, capturedAt: capturedAtIso, proofId });
  const { room, courseLabel } = roomForSession(ctx.bootstrap, payload.session_id, capturedAt);

  // The beacon is fetched while the phone asks for the biometric check, and never delays or blocks the scan.
  const beaconPromise = (ctx.beacon ?? fetchBeaconToken)(ctx.beaconTemplate, room).catch(() => null);
  let signed: Awaited<ReturnType<NonNullable<ScanContext["sign"]>>>;
  try {
    signed = await (ctx.sign ?? signChallenge)(challenge, ctx.credential.credential_id, ctx.credential.rp_id);
  } catch (error) {
    const failure = error instanceof PasskeyError ? error : new PasskeyError("unknown", "The passkey step did not finish. Try again.");
    return { ok: false, reason: "passkey", message: failure.message, passkey: failure.kind };
  }
  const pqSignature = await (ctx.pqSign ?? signWithStoredKey)(challenge, signed.assertion);
  const beacon = await beaconPromise;
  const now = (ctx.now ?? Date.now)();
  const proof: StoredProof = {
    proof_id: proofId,
    kind,
    ...(ctx.spotCheckId ? { spot_check_id: ctx.spotCheckId } : {}),
    student_id: ctx.studentId,
    session_id: payload.session_id,
    course_label: courseLabel,
    room,
    qr_payload: payload,
    captured_at: capturedAtIso,
    credential_id: signed.credentialId,
    assertion: signed.assertion,
    ...(pqSignature ? { pq_signature: pqSignature } : {}),
    ...(beacon ? { beacon_token: beacon } : {}),
    ...(ctx.deviceHint ? { device_hint: ctx.deviceHint } : {}),
    state: "saved",
    attempts: 0,
    next_attempt_at: 0,
    last_error: null,
    error_code: null,
    server: null,
    created_at: now,
    updated_at: now,
  };
  try {
    await ctx.outbox.add(proof);
  } catch (error) {
    return { ok: false, reason: "save_failed", message: error instanceof Error ? error.message : "This phone could not save the scan." };
  }
  return { ok: true, proof, beaconAttached: Boolean(beacon) };
}
