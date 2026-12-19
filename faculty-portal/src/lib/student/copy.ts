/** Plain-language wording for students. Sentence case, no jargon. */
import type { AssuranceLevel, ReceiptState } from "./types";

export const STATE_LABEL: Record<ReceiptState, string> = {
  saved: "Saved on this phone",
  uploading: "Sending",
  uploaded: "Uploaded and counted",
  needs_review: "Counted, your teacher will check it",
  rejected: "Not accepted",
};

export const STATE_HELP: Record<ReceiptState, string> = {
  saved: "Your attendance is safely stored on this phone. It will be sent as soon as you are online. You can close the app.",
  uploading: "Sending your attendance to the college server now.",
  uploaded: "The server received your attendance and it counts.",
  needs_review: "Saved. Your teacher may check this one. You are counted present and need to do nothing.",
  rejected: "The server did not accept this scan.",
};

export function assuranceWords(level: AssuranceLevel | null | undefined, needsReview: boolean | undefined): string {
  if (needsReview || level === "REVIEW") return "Saved. Your teacher may check this one.";
  if (level === "HIGH") return "Strong. It was your registered phone, your fingerprint, face or screen lock, and the college network or room signal agreed.";
  if (level === "OK") return "Good. It was your registered phone and your fingerprint, face or screen lock.";
  return "Not checked yet. The server gives this once it has your scan.";
}

const REASONS: Record<string, string> = {
  PROOF_MALFORMED: "The scan was incomplete. Scan the code again.",
  UNSUPPORTED_PROTOCOL: "This code is from a version your app does not understand. Update the app and try again.",
  QR_EXPIRED: "The code was no longer valid when it was scanned, or the class register is closed for late uploads (the college accepts late uploads for 7 days after class). Ask your teacher to mark you present.",
  QR_TAMPERED: "The code did not match the class. Scan the code on the teacher's screen.",
  INVALID_QR_SIGNATURE: "The code could not be checked as genuine. Scan the code on the teacher's screen.",
  QR_KEY_MISMATCH: "The code did not match the class. Scan the code on the teacher's screen.",
  SESSION_NOT_FOUND: "The college does not know this class session. Ask your teacher to mark you present.",
  SESSION_CLOSED: "The class register is closed and the 7 day window for late uploads has passed. Ask your teacher to mark you present.",
  STUDENT_NOT_ELIGIBLE: "You are not on the list for this class. Tell your teacher.",
  PASSKEY_NOT_FOUND: "The college does not know the passkey on this phone. Set it up again in Settings.",
  PASSKEY_NOT_OWNER: "This passkey belongs to another student. Set up your own in Settings.",
  PASSKEY_REVOKED: "The passkey on this phone was turned off. Set it up again in Settings.",
  PQ_SIGNATURE_REQUIRED: "This phone is missing the extra security key your account needs. Set up your passkey again in Settings.",
  PQ_SIGNATURE_INVALID: "The extra security check did not match. Scan again, or set up your passkey again in Settings if this keeps happening.",
  CHALLENGE_MISMATCH: "The scan could not be matched to your fingerprint, face or screen lock check. Scan again.",
  ORIGIN_NOT_ALLOWED: "This web address is not approved for attendance. Open the app from the link your college gave you.",
  RP_ID_MISMATCH: "This web address is not approved for attendance. Open the app from the link your college gave you.",
  USER_NOT_PRESENT: "The phone did not confirm you were there. Scan again.",
  USER_NOT_VERIFIED: "Your fingerprint, face or screen lock was not checked. Scan again and confirm when asked.",
  INVALID_ASSERTION: "The phone check did not pass. Scan again.",
  COUNTER_ROLLBACK: "The passkey on this phone looks copied. Ask ICT to reset it.",
  PROOF_CONFLICT: "This scan was already used for a different class. Scan again.",
  TEMPORARY_DATABASE_ERROR: "The server is busy. This will be sent again automatically.",
};

export function reasonText(code: string | null | undefined, fallback?: string | null): string {
  if (code && REASONS[code]) return REASONS[code];
  return fallback || "The server did not accept this scan. Ask your teacher to mark you present.";
}

export function formatWhen(iso: string | number, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(locale, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export const GRACE_DAYS = 7;
export const GRACE_MS = GRACE_DAYS * 24 * 60 * 60 * 1000;

/** True when a saved scan is old enough that the server may no longer take it. */
export function nearingGrace(capturedAtMs: number, nowMs: number): boolean {
  return nowMs - capturedAtMs > GRACE_MS - 2 * 24 * 60 * 60 * 1000;
}
