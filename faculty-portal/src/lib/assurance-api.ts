import { trackedFetch } from "./connection";
import { normalizeSummary, type AssuranceSummary, type Policy } from "./assurance-format";

// Same base and conventions as admin-api.ts: one API for the faculty workspace and the ICT console.
const apiBase = process.env.NEXT_PUBLIC_ATTENDANCE_API_BASE ?? process.env.NEXT_PUBLIC_API_BASE ?? "http://127.0.0.1:8000";

export type CoursePolicy = { course_offering_id: string; course_code: string; is_override?: boolean; policy: Policy };
export type PolicyResponse = { default: Policy; courses: CoursePolicy[] };
export type PolicyUpdate = Policy & { course_offering_id: string | null };

export type Anomaly = {
  id: string;
  kind: string;
  severity: string | number;
  students: { roll_number: string; name: string }[];
  session_id: string | null;
  detail: string | { summary?: string } | null;
  created_at: string;
};

export type AccessPoint = { ap_mac: string; room: string; building: string | null; label: string | null; last_seen_at: string | null };
export type AccessPointInput = { room: string; building?: string; label?: string };
export type Room = { room: string; beacon_key_id: string | null; beacon_last_seen_at: string | null; ap_count: number };
export type BeaconKey = { room: string; beacon_key_id: string; beacon_key_b64url: string };

export type ReviewItem = {
  student_id: string;
  roll_number: string;
  name: string;
  assurance_level: string | null;
  score: number | null;
  reasons: string[];
  review_state: "NONE" | "PENDING" | "CONFIRMED" | "REJECTED" | string;
};
export type ReviewDecision = "CONFIRM" | "REJECT";
export type SpotCheck = { spot_check_id: string; selected: number; expires_at: string };

export type PasskeyReplacement = {
  id: string;
  student_id: string;
  roll_number: string;
  display_name: string;
  reason: string;
  status: "PENDING" | "APPROVED" | string;
  requested_at: string;
  replaces_device: boolean;
  replaces_passkey: boolean;
};

export class AssuranceApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "AssuranceApiError";
  }
}

function csrfHeaders(init?: RequestInit): HeadersInit {
  const csrf = typeof document === "undefined" ? "" : document.cookie.split("; ").find((item) => item.startsWith("offlineqr_faculty_csrf="))?.split("=")[1] ?? "";
  return { "Content-Type": "application/json", ...(init?.method && init.method !== "GET" ? { "X-CSRF-Token": decodeURIComponent(csrf) } : {}) };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await trackedFetch(`${apiBase}${path}`, {
    ...init,
    headers: { ...csrfHeaders(init), ...(init?.headers ?? {}) },
    credentials: "include",
    cache: "no-store",
  });
  if (response.headers.get("X-OQR-Stale") === "1") throw new TypeError("Offline: served from cache");
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string }; detail?: unknown } | null;
    const detail = body?.error?.message ?? (typeof body?.detail === "string" ? body.detail : null);
    // Keep the word "forbidden" and "administrator" in the text so the shared admin state helpers recognise it.
    if (response.status === 403) throw new AssuranceApiError(403, `Forbidden. ${detail ?? "Only ICT administrators can use this view."}`);
    throw new AssuranceApiError(response.status, detail ?? `The request failed (${response.status}).`);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const json = (body: unknown) => JSON.stringify(body);
const seg = encodeURIComponent;

export const assuranceApi = {
  policy: (q = "", limit = 200) => {
    const query = new URLSearchParams();
    if (q.trim()) query.set("q", q.trim());
    query.set("limit", String(limit));
    return request<PolicyResponse>(`/api/v1/admin/assurance/policy?${query}`);
  },
  removePolicyOverride: (courseOfferingId: string) => request<{ course_offering_id: string; removed: boolean }>(`/api/v1/admin/assurance/policy/${seg(courseOfferingId)}`, { method: "DELETE" }),
  savePolicy: (update: PolicyUpdate) => request<unknown>("/api/v1/admin/assurance/policy", { method: "PUT", body: json(update) }),
  summary: async (days: number): Promise<AssuranceSummary> => normalizeSummary(await request<unknown>(`/api/v1/admin/assurance/summary?days=${seg(String(days))}`)),
  anomalies: (state = "open") => request<Anomaly[]>(`/api/v1/admin/assurance/anomalies?state=${seg(state)}`),
  resolveAnomaly: (id: string, note: string) => request<unknown>(`/api/v1/admin/assurance/anomalies/${seg(id)}/resolve`, { method: "POST", body: json({ note }) }),

  accessPoints: () => request<AccessPoint[]>("/api/v1/admin/presence/access-points"),
  saveAccessPoint: (apMac: string, input: AccessPointInput) => request<unknown>(`/api/v1/admin/presence/access-points/${seg(apMac)}`, { method: "PUT", body: json(input) }),
  deleteAccessPoint: (apMac: string) => request<unknown>(`/api/v1/admin/presence/access-points/${seg(apMac)}`, { method: "DELETE" }),
  rooms: () => request<Room[]>("/api/v1/admin/presence/rooms"),
  rotateBeaconKey: (room: string) => request<BeaconKey>(`/api/v1/admin/presence/rooms/${seg(room)}/beacon-key`, { method: "POST" }),

  passkeyReplacements: () => request<PasskeyReplacement[]>("/api/v1/admin/web/passkey-replacements"),
  decidePasskeyReplacement: (id: string, decision: "approve" | "reject", note: string) =>
    request<{ request_id: string; status: string }>(`/api/v1/admin/web/passkey-replacements/${seg(id)}/${decision}`, { method: "POST", body: json({ note }) }),
  revokePasskey: (credentialRowId: string, note: string) =>
    request<{ id: string; status: string }>(`/api/v1/admin/web/passkeys/${seg(credentialRowId)}/revoke`, { method: "POST", body: json({ note }) }),

  reviewList: (sessionId: string) => request<ReviewItem[]>(`/api/v1/faculty/attendance-sessions/${seg(sessionId)}/review`),
  decideReview: (sessionId: string, studentId: string, decision: ReviewDecision, note: string) =>
    request<unknown>(`/api/v1/faculty/attendance-sessions/${seg(sessionId)}/review/${seg(studentId)}`, { method: "POST", body: json({ decision, note }) }),
  startSpotCheck: (sessionId: string, percent: number) =>
    request<SpotCheck>(`/api/v1/faculty/attendance-sessions/${seg(sessionId)}/spot-check`, { method: "POST", body: json({ percent }) }),
};
