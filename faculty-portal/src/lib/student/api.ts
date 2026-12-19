/** Student API client. With NEXT_PUBLIC_STUDENT_MOCK=1 it answers from an in-memory fake so the app can be built before the server endpoints exist. */
import { HttpError, type ProofTransport } from "./sync";
import type { Bootstrap } from "./classes";
import type { CredentialInfo, ProofResult, StoredProof, StudentProfile } from "./types";

export const API_BASE = (process.env.NEXT_PUBLIC_ATTENDANCE_API_BASE ?? "http://127.0.0.1:8000").replace(/\/$/, "");
export const USE_MOCK = process.env.NEXT_PUBLIC_STUDENT_MOCK === "1";
export const BEACON_TEMPLATE = process.env.NEXT_PUBLIC_BEACON_URL_TEMPLATE;

export type LoginResult = StudentProfile & { access_token: string; expires_in: number; must_change_password: boolean };
export type RegisterOptions = { challenge_id: string; options: import("@simplewebauthn/browser").PublicKeyCredentialCreationOptionsJSON };
export type RegisterResult = { credential_id: string; status: string; attestation: "NONE" | "SOFTWARE" | "HARDWARE"; created_at: string; post_quantum?: string | null };
export type PasskeyCurrent = { credential_id: string; status: string; label: string | null; created_at: string; last_used_at: string | null; attestation: "NONE" | "SOFTWARE" | "HARDWARE" } | null;
export type PendingSpotCheck = { spot_check_id: string; session_id: string; course_name: string; expires_at: string };
export type ServerAttendance = { id: string; attendance_session_id: string; status: string; method: string | null; recorded_at: string };

async function call<T>(path: string, init: RequestInit & { token?: string | null } = {}): Promise<{ data: T; serverDate: string | null }> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...init, headers, cache: "no-store", credentials: "omit" });
  } catch {
    throw new HttpError(0, "No connection.");
  }
  const text = await response.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!response.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new HttpError(response.status, err?.message ?? `Request failed (${response.status})`, err?.code ?? null);
  }
  return { data: body as T, serverDate: response.headers.get("Date") };
}

function bodyOf(proof: StoredProof) {
  return {
    proof_id: proof.proof_id,
    qr_payload: proof.qr_payload,
    captured_at: proof.captured_at,
    credential_id: proof.credential_id,
    assertion: proof.assertion,
    ...(proof.pq_signature ? { pq_signature: proof.pq_signature } : {}),
    ...(proof.beacon_token ? { beacon_token: proof.beacon_token } : {}),
    ...(proof.device_hint ? { device_hint: proof.device_hint } : {}),
  };
}
export const proofBody = bodyOf;

const realApi = {
  login: (roll_number: string, password: string, device_credential_id?: string | null) =>
    call<LoginResult>("/api/v1/student/auth/login", { method: "POST", body: JSON.stringify({ roll_number, password, ...(device_credential_id ? { device_credential_id } : {}) }) }).then((r) => r.data),
  classLock: (token: string) => call<{ locked: boolean; course?: string; until?: string | null }>("/api/v1/student/class-lock", { token }).then((r) => r.data),
  logout: (token: string) => call<{ result: string }>("/api/v1/student/auth/logout", { method: "POST", token, body: "{}" }).then((r) => r.data),
  changePassword: (token: string, current_password: string, new_password: string) => call("/api/v1/student/auth/password", { method: "POST", token, body: JSON.stringify({ current_password, new_password }) }).then((r) => r.data),
  bootstrap: (token: string) => call<Bootstrap>("/api/v1/sync/bootstrap", { token }).then((r) => ({ data: r.data, serverDate: r.serverDate })),
  attendance: (token: string) => call<ServerAttendance[]>("/api/v1/me/attendance", { token }).then((r) => r.data),
  passkeyCurrent: (token: string) => call<PasskeyCurrent>("/api/v1/web/passkeys/current", { token }).then((r) => r.data),
  registerOptions: (token: string) => call<RegisterOptions>("/api/v1/web/passkeys/register/options", { method: "POST", token, body: "{}" }).then((r) => r.data),
  registerVerify: (token: string, challenge_id: string, credential: unknown, label?: string, pq?: { pq_public_key: string; pq_enrol_signature: string }) =>
    call<RegisterResult>("/api/v1/web/passkeys/register/verify", { method: "POST", token, body: JSON.stringify({ challenge_id, credential, ...(label ? { label } : {}), ...(pq ?? {}) }) }).then((r) => r.data),
  requestReplacement: (token: string, reason: string) => call<{ request_id: string; status: string }>("/api/v1/web/passkeys/replacement", { method: "POST", token, body: JSON.stringify({ reason }) }).then((r) => r.data),
  pendingSpotChecks: (token: string) => call<PendingSpotCheck[]>("/api/v1/web/spot-checks/pending", { token }).then((r) => r.data),
  submitProof: (proof: StoredProof, token: string, opts: { keepalive: boolean }) => {
    const path = proof.kind === "spot_check" ? `/api/v1/web/spot-checks/${encodeURIComponent(proof.spot_check_id ?? "")}/respond` : "/api/v1/web/proofs";
    return call<ProofResult>(path, { method: "POST", token, keepalive: opts.keepalive, body: JSON.stringify(bodyOf(proof)) }).then((r) => ({ ...r.data, proof_id: r.data.proof_id ?? proof.proof_id }));
  },
  submitBatch: (proofs: StoredProof[], token: string, opts: { keepalive: boolean }) =>
    call<{ results: ProofResult[] }>("/api/v1/web/proofs/batch", { method: "POST", token, keepalive: opts.keepalive, body: JSON.stringify({ proofs: proofs.map(bodyOf) }) }).then((r) => r.data.results),
};

export type StudentApi = typeof realApi;
// The fake is required only when the build flag is set, so production bundles do not contain it.
export const api: StudentApi = process.env.NEXT_PUBLIC_STUDENT_MOCK === "1" ? (require("./mock-api").mockApi as StudentApi) : realApi;
export const transport: ProofTransport = { submitProof: (p, t, o) => api.submitProof(p, t, o), submitBatch: (p, t, o) => api.submitBatch(p, t, o) };
export type { CredentialInfo };
