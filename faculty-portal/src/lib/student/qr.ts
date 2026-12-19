/** Parsing and checking what the camera read. The payload is kept exactly as scanned. */
import { UUID_PATTERN } from "./encoding";
import type { QrPayload } from "./types";

export const SUPPORTED_QR_PROTOCOL = "ATTENDANCE_QR_V1";
export const QR_SKEW_MS = 2000;
const MAX_QR_TEXT = 8192;

export type QrParse = { ok: true; payload: QrPayload } | { ok: false; reason: "not_json" | "not_attendance" | "unsupported" | "too_large" };

export function parseQrText(text: string): QrParse {
  if (text.length > MAX_QR_TEXT) return { ok: false, reason: "too_large" };
  let value: unknown;
  try { value = JSON.parse(text); } catch { return { ok: false, reason: "not_json" }; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, reason: "not_attendance" };
  const record = value as Record<string, unknown>;
  const strings = ["protocol_version", "session_id", "issued_at", "expires_at", "challenge", "key_id", "signature"] as const;
  if (!strings.every((key) => typeof record[key] === "string" && (record[key] as string).length > 0)) return { ok: false, reason: "not_attendance" };
  if (!Number.isSafeInteger(record.epoch) || (record.epoch as number) < 0) return { ok: false, reason: "not_attendance" };
  if (record.protocol_version !== SUPPORTED_QR_PROTOCOL) return { ok: false, reason: "unsupported" };
  if (!UUID_PATTERN.test(record.session_id as string)) return { ok: false, reason: "not_attendance" };
  if (record.session_authorization !== undefined && (typeof record.session_authorization !== "object" || record.session_authorization === null)) {
    return { ok: false, reason: "not_attendance" };
  }
  return { ok: true, payload: record as unknown as QrPayload };
}

export type QrTiming = "current" | "expired" | "not_yet";

/** Whether the scan time lies inside the code's 5 second window (with the server's 2 second skew). */
export function qrTiming(payload: QrPayload, capturedAtMs: number): QrTiming {
  const issued = Date.parse(payload.issued_at);
  const expires = Date.parse(payload.expires_at);
  if (!Number.isFinite(issued) || !Number.isFinite(expires)) return "expired";
  if (capturedAtMs < issued - QR_SKEW_MS) return "not_yet";
  if (capturedAtMs > expires + QR_SKEW_MS) return "expired";
  return "current";
}

/** Milliseconds left before the scanned code stops being acceptable. */
export function qrMsRemaining(payload: QrPayload, nowMs: number): number {
  return Date.parse(payload.expires_at) + QR_SKEW_MS - nowMs;
}
