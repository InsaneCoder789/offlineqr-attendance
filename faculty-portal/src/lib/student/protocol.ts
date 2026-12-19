/** Web proof protocol v1 (docs/web-presence/PROTOCOL.md). Pure functions, no storage, no network. */
import { bytesToBase64Url } from "./encoding";

export const WEB_PROOF_PREFIX = "OFFLINEQR_WEB_PROOF_V2";

function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  const length = Math.min(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = left[i].codePointAt(0)! - right[i].codePointAt(0)!;
    if (diff !== 0) return diff;
  }
  return left.length - right.length;
}

/** Keys sorted by Unicode code point at every level, no whitespace, integers only (no floats). */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("canonical_json allows integers only");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort(compareCodePoints);
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  throw new Error("value cannot be represented in canonical JSON");
}

export type ChallengeInput = { qrPayload: unknown; studentId: string; capturedAt: string; proofId: string };

/** The exact byte string that is hashed to form the WebAuthn challenge. */
export function challengeMessage(input: ChallengeInput): Uint8Array {
  const encoder = new TextEncoder();
  const parts = [WEB_PROOF_PREFIX, canonicalJson(input.qrPayload), input.studentId, input.capturedAt, input.proofId].map((part) => encoder.encode(part));
  const total = parts.reduce((sum, part) => sum + part.length, 0) + parts.length - 1;
  const out = new Uint8Array(total);
  let offset = 0;
  parts.forEach((part, index) => {
    if (index > 0) out[offset++] = 0;
    out.set(part, offset);
    offset += part.length;
  });
  return out;
}

export async function deriveChallenge(input: ChallengeInput): Promise<Uint8Array> {
  const message = challengeMessage(input);
  const digest = await crypto.subtle.digest("SHA-384", message.buffer.slice(message.byteOffset, message.byteOffset + message.byteLength) as ArrayBuffer);
  return new Uint8Array(digest);
}

export async function deriveChallengeBase64Url(input: ChallengeInput): Promise<string> {
  return bytesToBase64Url(await deriveChallenge(input));
}

/** UTC with exactly three fractional digits and a Z, as the server requires. */
export function formatCapturedAt(date: Date): string {
  return date.toISOString();
}

export const CAPTURED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
