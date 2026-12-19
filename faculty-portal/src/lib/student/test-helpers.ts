import type { StoredProof } from "./types";

export function sampleProof(id: string, over: Partial<StoredProof> = {}): StoredProof {
  return {
    proof_id: id, kind: "attendance", student_id: "s1", session_id: `sess-${id}`, course_label: null, room: null,
    qr_payload: { protocol_version: "ATTENDANCE_QR_V1", session_id: "80000000-0000-4000-8000-000000000099", epoch: 1, issued_at: "2026-08-18T10:00:00.000Z", expires_at: "2026-08-18T10:00:05.000Z", challenge: "c", key_id: "k", signature: "sig" },
    captured_at: "2026-08-18T10:00:01.000Z", credential_id: "cred", assertion: { clientDataJSON: "a", authenticatorData: "b", signature: "c" },
    state: "saved", attempts: 0, next_attempt_at: 0, last_error: null, error_code: null, server: null, created_at: 1000, updated_at: 1000, ...over,
  };
}
