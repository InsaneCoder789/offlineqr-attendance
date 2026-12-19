/** Development fake of the student API, used only when NEXT_PUBLIC_STUDENT_MOCK=1. Any roll number signs in with password "demo-pass" (first run asks for a new password). */
import { HttpError } from "./sync";
import type { Bootstrap } from "./classes";
import type { ProofResult, StoredProof } from "./types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const state = { credential: null as null | { credential_id: string; status: string; label: string | null; created_at: string; last_used_at: string | null; attestation: "NONE" }, accepted: new Map<string, ProofResult>() };

/** A few weeks of past classes for each course, with a mix of present and absent, so the attendance screens have a log to show. */
function history(): Pick<Bootstrap, "attendance_sessions" | "attendance_records"> {
  const sessions: Bootstrap["attendance_sessions"] = [];
  const records: Bootstrap["attendance_records"] = [];
  const pattern: Record<string, string> = { o1: "PPPAPPPPAPPP", o2: "PAPPAPAPPAPA" };
  for (const offering of ["o1", "o2"]) {
    [...pattern[offering]].forEach((mark, index) => {
      const start = new Date(Date.now() - (index + 1) * 6 * 86_400_000 - (offering === "o1" ? 0 : 3_600_000 * 2));
      const id = `mock-${offering}-${index}`;
      sessions.push({ id, course_offering_id: offering, scheduled_start: start.toISOString(), scheduled_end: new Date(start.getTime() + 3_600_000).toISOString(), state: "CLOSED" });
      records.push({ id: `rec-${id}`, attendance_session_id: id, status: mark === "P" ? "PRESENT" : "ABSENT", method: mark === "P" ? "WEB_PASSKEY" : null, recorded_at: start.toISOString() });
    });
  }
  return { attendance_sessions: sessions, attendance_records: records };
}

function bootstrap(): Bootstrap {
  const day = new Date().getDay() === 0 ? 7 : new Date().getDay();
  return {
    server_time: new Date().toISOString(),
    student: { id: "20000000-0000-4000-8000-000000000042", roll_number: "2105001", display_name: "Asha Verma", institutional_email: "2105001@example.edu" },
    courses: [{ id: "c1", code: "CS3001", name: "Operating systems" }, { id: "c2", code: "MA2002", name: "Probability and statistics" }],
    course_offerings: [{ id: "o1", course_id: "c1" }, { id: "o2", course_id: "c2" }],
    enrollments: [{ course_offering_id: "o1" }, { course_offering_id: "o2" }],
    timetable_entries: [
      { id: "t1", course_offering_id: "o1", day_of_week: day, start_time: "09:00:00", end_time: "10:00:00", room: "C-204" },
      { id: "t2", course_offering_id: "o2", day_of_week: day, start_time: "11:00:00", end_time: "12:00:00", room: "B-110" },
      { id: "t3", course_offering_id: "o1", day_of_week: day, start_time: "15:00:00", end_time: "16:00:00", room: "C-204" },
    ],
    attendance_sessions: [{ id: "80000000-0000-4000-8000-000000000099", course_offering_id: "o1", scheduled_start: new Date().toISOString(), scheduled_end: new Date().toISOString(), state: "ACTIVE" }, ...history().attendance_sessions],
    attendance_records: history().attendance_records,
    attendance_summaries: [
      { course_id: "c1", course_code: "CS3001", course_name: "Operating systems", total_classes: 24, present: 21, absent: 3, percentage: 87.5 },
      { course_id: "c2", course_code: "MA2002", course_name: "Probability and statistics", total_classes: 20, present: 14, absent: 6, percentage: 70 },
    ],
  };
}

export const mockApi = {
  async login(roll: string, password: string, deviceCredentialId?: string | null) {
    await sleep(300);
    // Demo of the class-time lock: set localStorage "offlineqr.mock.deviceTaken" to "1" to see a phone that belongs to another student.
    if (deviceCredentialId && localStorage.getItem("offlineqr.mock.deviceTaken") === "1") throw new HttpError(409, "This phone is registered to another student. Each phone can be used by one student. Ask ICT to release it.", "DEVICE_REGISTERED_TO_ANOTHER_STUDENT");
    if (password !== "demo-pass" && password !== "new-demo-pass") throw new HttpError(401, "Roll number or password is not right.", "INVALID_CREDENTIALS");
    return { id: "20000000-0000-4000-8000-000000000042", roll_number: roll, display_name: "Asha Verma", institutional_email: `${roll}@example.edu`, access_token: "mock-token", expires_in: 3600, // Demo shortcuts: NEXT_PUBLIC_STUDENT_MOCK_READY=1 skips the forced password change; NEXT_PUBLIC_STUDENT_MOCK_PASSKEY=1 also starts with a passkey.
      must_change_password: password === "demo-pass" && process.env.NEXT_PUBLIC_STUDENT_MOCK_PASSKEY !== "1" && process.env.NEXT_PUBLIC_STUDENT_MOCK_READY !== "1" };
  },
  // Demo of the class-time lock: set localStorage "offlineqr.mock.classLock" to "1" to simulate a live class.
  async classLock() {
    await sleep(80);
    return localStorage.getItem("offlineqr.mock.classLock") === "1"
      ? { locked: true, course: "CS3001 Operating systems", until: new Date(Date.now() + 3600_000).toISOString() }
      : { locked: false };
  },
  async logout() {
    await sleep(120);
    if (localStorage.getItem("offlineqr.mock.classLock") === "1") throw new HttpError(423, "You can sign out after CS3001 ends. Attendance for this class is still open.", "CLASS_IN_PROGRESS_LOCKED");
    return { result: "signed_out" };
  },
  async changePassword() { await sleep(200); return { result: "password_changed" }; },
  async bootstrap() { await sleep(200); return { data: bootstrap(), serverDate: new Date().toUTCString() }; },
  async attendance() { return []; },
  async passkeyCurrent() {
    await sleep(100);
    if (state.credential) return state.credential;
    // For demos on a phone or simulator, where there is no way to seed storage: start with a passkey already set up.
    if (process.env.NEXT_PUBLIC_STUDENT_MOCK_PASSKEY === "1") return { credential_id: "demo-credential-0123456789", status: "ACTIVE", label: "This phone", created_at: new Date().toISOString(), last_used_at: null, attestation: "NONE" as const };
    // Like the real server, remember a passkey that was set up earlier, so tests and demos can start from a signed-up student.
    try { const saved = localStorage.getItem("offlineqr.student.credential"); return saved ? (JSON.parse(saved) as typeof state.credential) : null; } catch { return null; }
  },
  async registerOptions() {
    await sleep(200);
    return { challenge_id: "mock-challenge", options: { challenge: "bW9jay1jaGFsbGVuZ2U", rp: { id: location.hostname, name: "OfflineQR" }, user: { id: "dXNlcg", name: "2105001", displayName: "Asha Verma" }, pubKeyCredParams: [{ type: "public-key" as const, alg: -7 }], authenticatorSelection: { userVerification: "required" as const, residentKey: "preferred" as const, authenticatorAttachment: "platform" as const }, attestation: "direct" as const, timeout: 60000 } };
  },
  async registerVerify(_t: string, _c: string, credential: unknown) {
    await sleep(300);
    const id = (credential as { id: string }).id;
    state.credential = { credential_id: id, status: "ACTIVE", label: "This phone", created_at: new Date().toISOString(), last_used_at: null, attestation: "NONE" };
    return { credential_id: id, status: "ACTIVE", attestation: "NONE" as const, created_at: state.credential.created_at };
  },
  async requestReplacement() { await sleep(200); return { request_id: "mock-request", status: "PENDING" }; },
  async pendingSpotChecks() { return []; },
  async submitProof(proof: StoredProof): Promise<ProofResult> {
    await sleep(400);
    const existing = state.accepted.get(proof.proof_id);
    if (existing) return { ...existing, result: "ALREADY_ACCEPTED" };
    const result: ProofResult = { proof_id: proof.proof_id, result: "ACCEPTED", attendance_record_id: crypto.randomUUID(), assurance_level: "OK", needs_review: true, reasons: ["No campus network signal"], retryable: false };
    state.accepted.set(proof.proof_id, result);
    return result;
  },
  async submitBatch(proofs: StoredProof[]) { const out: ProofResult[] = []; for (const p of proofs) out.push(await mockApi.submitProof(p)); return out; },
};
