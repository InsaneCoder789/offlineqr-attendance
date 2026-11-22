/** Formatting helpers for the ICT admin portal. Null or invalid values render as "Not available". */
export const NOT_AVAILABLE = "Not available";

type Maybe<T> = T | null | undefined;

export function orNotAvailable(value: Maybe<string | number>): string {
  if (value === null || value === undefined) return NOT_AVAILABLE;
  const text = String(value).trim();
  return text ? text : NOT_AVAILABLE;
}

export function formatCount(value: Maybe<number>): string {
  return typeof value === "number" && Number.isFinite(value) ? new Intl.NumberFormat("en-IN").format(value) : NOT_AVAILABLE;
}

export function formatBytes(value: Maybe<number>): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return NOT_AVAILABLE;
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  const digits = unit === 0 || size >= 100 ? 0 : 1;
  return `${size.toFixed(digits).replace(/\.0$/, "")} ${units[unit]}`;
}

export function formatUptime(seconds: Maybe<number>): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return NOT_AVAILABLE;
  const s = Math.floor(seconds);
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} min`;
  if (minutes > 0) return `${minutes} min`;
  return `${s} s`;
}

export function formatLatency(ms: Maybe<number>): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return NOT_AVAILABLE;
  if (ms < 1) return "Under 1 ms";
  return `${ms < 10 ? ms.toFixed(1).replace(/\.0$/, "") : Math.round(ms)} ms`;
}

export function formatPercent(value: Maybe<number>): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return NOT_AVAILABLE;
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

function toDate(value: Maybe<string>): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value: Maybe<string>): string {
  const date = toDate(value);
  return date ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date) : NOT_AVAILABLE;
}

export function formatClock(date: Maybe<Date>): string {
  return date ? new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(date) : NOT_AVAILABLE;
}

export function formatRelative(value: Maybe<string>, now: Date = new Date()): string {
  const date = toDate(value);
  if (!date) return NOT_AVAILABLE;
  const diff = Math.round((now.getTime() - date.getTime()) / 1000);
  if (diff < 0) return formatDateTime(value);
  if (diff < 45) return "Just now";
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  const days = Math.round(diff / 86400);
  if (days < 30) return days === 1 ? "Yesterday" : `${days} days ago`;
  return formatDateTime(value);
}

/** "FACULTY_ATTESTATION" -> "Faculty attestation". */
export function humanizeToken(value: Maybe<string>): string {
  if (!value) return NOT_AVAILABLE;
  const words = value.replaceAll("_", " ").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : NOT_AVAILABLE;
}

export type DeviceStatusFilter = "" | "ACTIVE" | "PENDING" | "REVOKED" | "NONE";

export function deviceStatusLabel(status: Maybe<string>): string {
  if (!status) return "No device";
  return humanizeToken(status);
}

export type StudentListParams = { q?: string; section?: string; device_status?: string; sort?: string; limit?: number; offset?: number };

export function studentListQuery(params: StudentListParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text) search.set(key, text);
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

export function pageWindow(total: number, offset: number, limit: number): { from: number; to: number; page: number; pages: number } {
  const safeTotal = Math.max(0, total);
  const pages = Math.max(1, Math.ceil(safeTotal / limit));
  const page = Math.min(pages, Math.floor(offset / limit) + 1);
  if (safeTotal === 0) return { from: 0, to: 0, page: 1, pages: 1 };
  return { from: offset + 1, to: Math.min(safeTotal, offset + limit), page, pages };
}

export function initials(name: Maybe<string>): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 2);
  return parts.map((part) => part[0].toUpperCase()).join("") || "IT";
}

/** Audit metadata arrives as an object; show its scalar fields as "Key: value" pairs. */
export function detailText(detail: Record<string, unknown> | null | undefined): string {
  if (!detail) return "";
  return Object.entries(detail)
    .filter(([, value]) => value !== null && value !== undefined && typeof value !== "object" && String(value).trim() !== "")
    .map(([key, value]) => `${humanizeToken(key)}: ${String(value)}`)
    .join(", ");
}
