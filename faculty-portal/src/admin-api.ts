import { trackedFetch } from "./lib/connection";
import { studentListQuery } from "./lib/admin-format";

export type AdminDevice = {
  id: string;
  device_reference: string;
  student_id: string;
  roll_number: string;
  student_name: string;
  section_code: string;
  status: "ACTIVE" | "PENDING" | "REVOKED";
  platform: string;
  manufacturer?: string | null;
  device_model?: string | null;
  os_version?: string | null;
  is_physical_device?: boolean | null;
  integrity_status: string;
  risk_flags: string[];
  display_label?: string | null;
  registered_at?: string | null;
  last_seen_at?: string | null;
  pending_replacement_id?: string | null;
};

export type AdminDeviceDetail = AdminDevice & {
  key_fingerprint: string;
  revoked_at?: string | null;
  app_instance_metadata: Record<string, unknown>;
};

export type AdminDeviceHistory = {
  id: string;
  event_type: string;
  actor_type: string;
  occurred_at: string;
  correlation_id: string;
  metadata: Record<string, unknown>;
};

export type AdminStats = {
  total_devices: number;
  active_devices: number;
  pending_replacements: number;
  review_required: number;
  revoked_devices: number;
};

export type ReplacementRequest = {
  id: string;
  student_id: string;
  roll_number: string;
  student_name: string;
  old_device_registration_id: string;
  new_device_registration_id: string;
  reason: string;
  requested_at: string;
  old_platform: string;
  old_manufacturer?: string | null;
  old_model?: string | null;
  new_platform: string;
  new_manufacturer?: string | null;
  new_model?: string | null;
  new_integrity_status: string;
  new_risk_flags: string[];
  status?: "PENDING" | "APPROVED";
};

export type DeviceActivationQr = {
  replacement_request_id: string;
  qr_payload: string;
  expires_at: string;
};

export type AdminSystem = {
  generated_at: string;
  app: { version: string; environment: string; started_at: string; uptime_seconds: number; hostname: string; pid: number; workers?: number | null };
  database: { ok: boolean; latency_ms: number | null; server_version: string | null; size_bytes: number | null; connections_active: number | null; connections_max: number | null; pool: { enabled: boolean; size: number | null; available: number | null } | null };
  redis: { ok: boolean; required: boolean; latency_ms: number | null; used_memory_bytes: number | null; connected_clients: number | null; version: string | null } | null;
  counts: Record<"students" | "faculty" | "admins" | "courses" | "sections" | "course_offerings" | "active_sessions" | "sessions_today" | "proofs_today" | "records_today" | "pending_replacements" | "active_devices" | "pending_devices" | "revoked_devices", number | null>;
  recent_errors: { at: string; method: string; path: string; status: number; correlation_id: string | null }[];
};

export type AdminStudentDevice = { id: string; status: "ACTIVE" | "PENDING" | "REVOKED"; platform: string; display_label: string | null; key_fingerprint: string | null; registered_at: string | null; last_verified_at: string | null };

export type AdminStudent = {
  id: string; roll_number: string; display_name: string; institutional_email: string; section_code: string | null;
  enrolled_courses: number; attendance_percentage: number | null; device: AdminStudentDevice | null;
  last_seen_at: string | null; must_change_password: boolean; locked_until: string | null;
};

export type AdminStudentList = { total: number; items: AdminStudent[] };

export type AdminStudentDetail = AdminStudent & {
  enrollments: { course_code: string; course_name: string; section_code: string; present: number; absent: number; percentage: number | null }[];
  device_history: { at: string; event: string; actor: string | null; detail: Record<string, unknown> | null }[];
  recent_attendance: { session_id: string; course_code: string; scheduled_start: string; status: string; method: string | null }[];
};

export type AdminFaculty = {
  id: string; employee_code: string | null; display_name: string; institutional_email: string; access_role: "FACULTY" | "ICT_ADMIN";
  courses: number; active_sessions: number; last_login_at: string | null; locked_until: string | null;
};

export type StudentListParams = { q?: string; section?: string; device_status?: string; sort?: string; limit?: number; offset?: number };

// One setting for both portals: the ICT console must talk to the same API as the faculty workspace.
const apiBase = process.env.NEXT_PUBLIC_ATTENDANCE_API_BASE ?? process.env.NEXT_PUBLIC_API_BASE ?? "http://127.0.0.1:8000";

function csrfHeaders(init?: RequestInit): HeadersInit {
  const csrf = typeof document === "undefined" ? "" : document.cookie.split("; ").find((item) => item.startsWith("offlineqr_faculty_csrf="))?.split("=")[1] ?? "";
  return { "Content-Type": "application/json", ...(init?.method && init.method !== "GET" ? { "X-CSRF-Token": decodeURIComponent(csrf) } : {}) };
}

/** True when the last response came from the service-worker cache rather than the server. */
export let lastResponseStale = false;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await trackedFetch(`${apiBase}${path}`, {
    ...init,
    headers: { ...csrfHeaders(init), ...(init?.headers ?? {}) },
    credentials: "include",
    cache: "no-store",
  });
  lastResponseStale = response.headers.get("X-OQR-Stale") === "1";
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? `ICT request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

export const adminApi = {
  stats: () => request<AdminStats>("/api/v1/admin/device-stats"),
  devices: (query = "", status = "") => request<AdminDevice[]>(`/api/v1/admin/devices?query=${encodeURIComponent(query)}&status=${encodeURIComponent(status)}`),
  device: (id: string) => request<AdminDeviceDetail>(`/api/v1/admin/devices/${id}`),
  history: (id: string) => request<AdminDeviceHistory[]>(`/api/v1/admin/devices/${id}/history`),
  replacements: () => request<ReplacementRequest[]>("/api/v1/admin/device-replacements"),
  approve: (id: string, note: string) => request(`/api/v1/admin/device-replacements/${id}/approve`, { method: "POST", body: JSON.stringify({ note }) }),
  activationQr: (id: string) => request<DeviceActivationQr>(`/api/v1/admin/device-replacements/${id}/activation-qr`, { method: "POST" }),
  reject: (id: string, note: string) => request(`/api/v1/admin/device-replacements/${id}/reject`, { method: "POST", body: JSON.stringify({ note }) }),
  system: () => request<AdminSystem>("/api/v1/admin/system"),
  students: (params: StudentListParams = {}) => request<AdminStudentList>(`/api/v1/admin/students${studentListQuery(params)}`),
  student: (roll: string) => request<AdminStudentDetail>(`/api/v1/admin/students/${encodeURIComponent(roll)}`),
  faculty: (params: { q?: string; limit?: number; offset?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.q) query.set("q", params.q);
    if (params.limit) query.set("limit", String(params.limit));
    if (params.offset) query.set("offset", String(params.offset));
    const suffix = query.toString();
    return request<AdminFaculty[]>(`/api/v1/admin/faculty${suffix ? `?${suffix}` : ""}`);
  },
  resetStudentPassword: (roll: string) => request<{ temporary_password: string }>(`/api/v1/admin/students/${encodeURIComponent(roll)}/password-reset`, { method: "POST" }),
  revoke: (id: string, reason: string) => request(`/api/v1/admin/devices/${id}/revoke`, { method: "POST", body: JSON.stringify({ reason }) }),
};
