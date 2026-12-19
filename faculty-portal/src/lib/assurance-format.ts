/**
 * Plain-language labels, validation and chart geometry for the presence assurance screens.
 * Pure on purpose so it can be unit tested without a browser.
 */
export type AssuranceLevel = "HIGH" | "OK" | "REVIEW";
export const LEVELS: readonly AssuranceLevel[] = ["HIGH", "OK", "REVIEW"] as const;

export type Policy = { min_ok: number; min_high: number; require_kinds: string[] };

export type LevelInfo = { label: string; tone: "good" | "neutral" | "warn"; meaning: string; color: string };

export const LEVEL_INFO: Record<AssuranceLevel, LevelInfo> = {
  HIGH: { label: "High", tone: "good", color: "#0b7d44", meaning: "Strong signs the student was really in the room. No action needed." },
  OK: { label: "OK", tone: "neutral", color: "#3d6f94", meaning: "Reasonable signs the student was in the room. No action needed." },
  REVIEW: { label: "Review", tone: "warn", color: "#b45f06", meaning: "Weak signs. The student is marked present, and the teacher is asked to check." },
};

export function isLevel(value: unknown): value is AssuranceLevel {
  return value === "HIGH" || value === "OK" || value === "REVIEW";
}

export function levelLabel(value: string | null | undefined): string {
  return isLevel(value) ? LEVEL_INFO[value].label : "Not rated";
}

/** Label read aloud for a badge: "Assurance: High. Strong signs the student was really in the room." */
export function levelAccessibleLabel(value: string | null | undefined): string {
  return isLevel(value) ? `Assurance ${LEVEL_INFO[value].label}. ${LEVEL_INFO[value].meaning}` : "Assurance not rated";
}

export type KindInfo = { label: string; explain: string; requirable: boolean };

/** What each kind of evidence means, in words a teacher or ICT officer can use. */
export const KIND_INFO: Record<string, KindInfo> = {
  QR_EPOCH: { label: "Live QR code", explain: "The student scanned the code while it was still current. Every attendance needs this, and it counts for no points on its own.", requirable: false },
  DEVICE_KEY: { label: "Registered phone", explain: "The student's registered phone proved itself with a key kept in its secure storage.", requirable: true },
  PASSKEY_UV: { label: "Passkey with unlock", explain: "The student unlocked a passkey with a fingerprint, face or phone passcode, which shows a person was holding the phone.", requirable: true },
  WIFI_ASSOCIATION: { label: "Campus Wi-Fi in the room", explain: "The campus Wi-Fi log shows the student's phone connected through an access point in this room.", requirable: true },
  ROOM_BEACON: { label: "Room beacon", explain: "The phone picked up a short-lived code that only the device in the room can give out.", requirable: true },
  NETWORK_EGRESS: { label: "Campus network address", explain: "The request came from a campus network address, not from a VPN or an outside connection.", requirable: true },
  HW_ATTESTATION: { label: "Genuine phone hardware", explain: "The phone showed it has a real secure chip and has not been tampered with.", requirable: true },
  ANOMALY: { label: "Unusual pattern", explain: "The server noticed something odd, such as many students sharing one device. This takes points away.", requirable: false },
  SPOT_CHECK: { label: "Mid-class re-check", explain: "The student passed a quick second scan during class.", requirable: true },
};

export const REQUIRABLE_KINDS: string[] = Object.entries(KIND_INFO).filter(([, info]) => info.requirable).map(([kind]) => kind);

export function kindLabel(kind: string): string {
  return KIND_INFO[kind]?.label ?? humanizeCode(kind);
}

/** "SOME_CODE" becomes "Some code". */
export function humanizeCode(value: string): string {
  const words = value.replaceAll("_", " ").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : "";
}

/** Reasons normally arrive as sentences. If one arrives as a bare code, make it readable. */
export function plainReason(reason: string): string {
  const text = reason.trim();
  if (/^[A-Z][A-Z0-9_]+$/.test(text)) return KIND_INFO[text]?.label ? `${KIND_INFO[text].label} was missing or not verified` : humanizeCode(text);
  return text;
}

const ANOMALY_LABELS: Record<string, string> = {
  CO_SCAN: "Students scanning together",
  SHARED_EGRESS_SPLIT: "One connection serving two rooms",
  IMPOSSIBLE_ROOM_CHANGE: "Two rooms too close in time",
  CREDENTIAL_CHURN: "Frequent device changes",
  LATE_BURST: "Many scans at the last minute",
  SPOT_CHECK_NO_RESPONSE: "Did not answer a spot check",
  CLASS_LOCK_SIGN_IN: "Sign-in refused during class",
};

export function anomalyLabel(kind: string): string {
  return ANOMALY_LABELS[kind] ?? humanizeCode(kind);
}

/** The server stores detail as an object with a plain-language summary; older data may be a string. */
export function anomalyDetailText(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object") {
    const summary = (detail as Record<string, unknown>).summary;
    if (typeof summary === "string") return summary;
  }
  return "No further detail was recorded.";
}

export function severityTone(severity: string | number | null | undefined): "bad" | "warn" | "neutral" {
  const value = String(severity ?? "").toUpperCase();
  if (value === "3") return "bad";
  if (value === "2") return "warn";
  if (value === "HIGH" || value === "CRITICAL" || value === "SEVERE") return "bad";
  if (value === "MEDIUM" || value === "MODERATE") return "warn";
  return "neutral";
}

export function severityLabel(severity: string | number | null | undefined): string {
  const value = String(severity ?? "").trim();
  if (value === "1") return "Low";
  if (value === "2") return "Medium";
  if (value === "3") return "High";
  return value ? humanizeCode(value) : "Unknown";
}

// ---------------------------------------------------------------- policy

export type PolicyErrors = { min_ok?: string; min_high?: string; require_kinds?: string };

function whole(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) ? value : null;
  if (typeof value === "string" && /^\d{1,3}$/.test(value.trim())) return Number(value.trim());
  return null;
}

/** Returns an error message per field, or an empty object when the policy can be saved. */
export function validatePolicy(input: { min_ok: unknown; min_high: unknown; require_kinds: string[] }): PolicyErrors {
  const errors: PolicyErrors = {};
  const ok = whole(input.min_ok);
  const high = whole(input.min_high);
  if (ok === null || ok < 0 || ok > 100) errors.min_ok = "Enter a whole number from 0 to 100.";
  if (high === null || high < 0 || high > 100) errors.min_high = "Enter a whole number from 0 to 100.";
  if (!errors.min_ok && !errors.min_high && (ok as number) >= (high as number)) errors.min_ok = "The OK score must be lower than the High score.";
  const unknown = input.require_kinds.filter((kind) => !REQUIRABLE_KINDS.includes(kind));
  if (unknown.length) errors.require_kinds = `These cannot be required: ${unknown.map(kindLabel).join(", ")}.`;
  return errors;
}

export function policyIsValid(input: Parameters<typeof validatePolicy>[0]): boolean {
  return Object.keys(validatePolicy(input)).length === 0;
}

export function parsePolicy(input: { min_ok: string | number; min_high: string | number; require_kinds: string[] }): Policy {
  return { min_ok: Number(input.min_ok), min_high: Number(input.min_high), require_kinds: REQUIRABLE_KINDS.filter((kind) => input.require_kinds.includes(kind)) };
}

export function samePolicy(a: Policy, b: Policy): boolean {
  return a.min_ok === b.min_ok && a.min_high === b.min_high && [...a.require_kinds].sort().join() === [...b.require_kinds].sort().join();
}

/** One sentence that says what a policy does in practice. */
export function describePolicy(policy: Policy): string {
  const required = policy.require_kinds.length ? ` A student is also flagged for review unless they have: ${policy.require_kinds.map((kind) => kindLabel(kind).toLowerCase()).join(", ")}.` : "";
  return `A score of ${policy.min_high} or more is High, ${policy.min_ok} to ${Math.max(policy.min_ok, policy.min_high - 1)} is OK, and below ${policy.min_ok} needs review.${required}`;
}

// ---------------------------------------------------------------- summary and chart

export type LevelCounts = Record<AssuranceLevel, number>;
export type KindCount = { kind: string; count: number };
export type DailyLevels = { date: string } & LevelCounts;
export type AssuranceSummary = { levels: LevelCounts; by_kind: KindCount[]; daily: DailyLevels[]; open_reviews: number; open_anomalies: number };

function count(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** The contract leaves by_kind and daily loosely described, so accept the shapes a backend would reasonably send. */
export function normalizeSummary(raw: unknown): AssuranceSummary {
  const input = (raw ?? {}) as Record<string, unknown>;
  const levels = (input.levels ?? {}) as Record<string, unknown>;
  const byKindRaw = input.by_kind;
  let byKind: KindCount[] = [];
  if (Array.isArray(byKindRaw)) {
    byKind = byKindRaw.map((item) => {
      const row = (item ?? {}) as Record<string, unknown>;
      return { kind: String(row.kind ?? ""), count: count(row.count ?? row.total ?? row.verified ?? row.n) };
    }).filter((row) => row.kind);
  } else if (byKindRaw && typeof byKindRaw === "object") {
    byKind = Object.entries(byKindRaw as Record<string, unknown>).map(([kind, value]) => ({ kind, count: count(value) }));
  }
  const dailyRaw = Array.isArray(input.daily) ? input.daily : [];
  const daily = dailyRaw.map((item) => {
    const row = (item ?? {}) as Record<string, unknown>;
    const nested = (row.levels ?? row) as Record<string, unknown>;
    return { date: String(row.date ?? row.day ?? ""), HIGH: count(nested.HIGH), OK: count(nested.OK), REVIEW: count(nested.REVIEW) };
  }).filter((row) => row.date);
  return {
    levels: { HIGH: count(levels.HIGH), OK: count(levels.OK), REVIEW: count(levels.REVIEW) },
    by_kind: byKind.sort((a, b) => b.count - a.count),
    daily,
    open_reviews: count(input.open_reviews),
    open_anomalies: count(input.open_anomalies),
  };
}

export function totalOf(levels: LevelCounts): number {
  return levels.HIGH + levels.OK + levels.REVIEW;
}

/** Whole-number percentages that always add up to 100 (largest remainder), or all zero for no data. */
export function levelShares(levels: LevelCounts): LevelCounts {
  const total = totalOf(levels);
  if (total === 0) return { HIGH: 0, OK: 0, REVIEW: 0 };
  const raw = LEVELS.map((level) => ({ level, exact: (levels[level] / total) * 100 }));
  const floors = raw.map((item) => ({ ...item, share: Math.floor(item.exact) }));
  let left = 100 - floors.reduce((sum, item) => sum + item.share, 0);
  [...floors].sort((a, b) => (b.exact - b.share) - (a.exact - a.share)).forEach((item) => {
    if (left > 0) { item.share += 1; left -= 1; }
  });
  return { HIGH: floors[0].share, OK: floors[1].share, REVIEW: floors[2].share };
}

/** The text alternative for the level chart. */
export function summaryText(levels: LevelCounts, days: number): string {
  const total = totalOf(levels);
  const span = days === 1 ? "in the last day" : `in the last ${days} days`;
  if (total === 0) return `No attendance was recorded ${span}.`;
  const shares = levelShares(levels);
  return `Of ${total.toLocaleString("en-IN")} attendance records ${span}, ${levels.HIGH.toLocaleString("en-IN")} (${shares.HIGH}%) were High, ${levels.OK.toLocaleString("en-IN")} (${shares.OK}%) were OK and ${levels.REVIEW.toLocaleString("en-IN")} (${shares.REVIEW}%) need review.`;
}

export type DayBar = { date: string; total: number; segments: Array<{ level: AssuranceLevel; value: number; y: number; height: number }> };

/** Stacked column geometry for the daily chart, in a chart area `height` units tall. */
export function dailyBars(daily: DailyLevels[], height: number): DayBar[] {
  const peak = Math.max(0, ...daily.map((day) => totalOf(day)));
  return daily.map((day) => {
    let y = height;
    const segments = LEVELS.map((level) => {
      const value = day[level];
      const h = peak === 0 ? 0 : (value / peak) * height;
      y -= h;
      return { level, value, y, height: h };
    });
    return { date: day.date, total: totalOf(day), segments };
  });
}

export const RANGE_OPTIONS = [{ days: 1, label: "Last day" }, { days: 7, label: "Last 7 days" }, { days: 30, label: "Last 30 days" }, { days: 90, label: "Last 90 days" }] as const;

// ---------------------------------------------------------------- network presence

/** Accepts aa:bb:cc:dd:ee:ff, aa-bb-cc-dd-ee-ff or aabbccddeeff and returns the lower-case colon form, or null. */
export function normalizeMac(input: string): string | null {
  const hex = input.trim().toLowerCase().replace(/[:\-.\s]/g, "");
  if (!/^[0-9a-f]{12}$/.test(hex)) return null;
  return hex.match(/.{2}/g)!.join(":");
}

export type AccessPointDraft = { ap_mac: string; room: string; building: string; label: string };

export function validateAccessPoint(draft: AccessPointDraft, editing: boolean): { ap_mac?: string; room?: string } {
  const errors: { ap_mac?: string; room?: string } = {};
  if (!editing && !normalizeMac(draft.ap_mac)) errors.ap_mac = "Enter the access point's address, such as 3c:22:fb:10:a4:9e.";
  if (!draft.room.trim()) errors.room = "Enter the room this access point covers.";
  else if (draft.room.trim().length > 40) errors.room = "Use 40 characters or fewer.";
  return errors;
}

export type BeaconState = "never" | "live" | "quiet";

/** A beacon that has not been heard from for 10 minutes is quiet. */
export function beaconStatus(lastSeen: string | null | undefined, now: Date = new Date()): { state: BeaconState; label: string; tone: "good" | "warn" | "neutral" } {
  if (!lastSeen) return { state: "never", label: "Never seen", tone: "neutral" };
  const at = new Date(lastSeen).getTime();
  if (Number.isNaN(at)) return { state: "never", label: "Never seen", tone: "neutral" };
  return now.getTime() - at <= 10 * 60_000 ? { state: "live", label: "Working", tone: "good" } : { state: "quiet", label: "Not heard recently", tone: "warn" };
}

// ---------------------------------------------------------------- faculty review and spot checks

export const MIN_NOTE = 3;

export function validateNote(note: string, required = true): string | null {
  const text = note.trim();
  if (!required && !text) return null;
  if (text.length < MIN_NOTE) return `Write at least ${MIN_NOTE} characters so the decision can be understood later.`;
  if (text.length > 500) return "Use 500 characters or fewer.";
  return null;
}

export const SPOT_CHECK_MIN = 1;
export const SPOT_CHECK_MAX = 30;

export function validateSpotCheckPercent(value: unknown): string | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{1,3}$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (!Number.isInteger(n) || n < SPOT_CHECK_MIN || n > SPOT_CHECK_MAX) return `Choose a whole number from ${SPOT_CHECK_MIN} to ${SPOT_CHECK_MAX}.`;
  return null;
}

/** Roughly how many of the present students a percentage will pick, never fewer than one when anyone is present. */
export function estimateSpotCheck(present: number, percent: number): number {
  if (present <= 0) return 0;
  return Math.min(present, Math.max(1, Math.round((present * percent) / 100)));
}

export function formatExpiry(expiresAt: string | null | undefined, now: Date = new Date()): string {
  if (!expiresAt) return "Not available";
  const at = new Date(expiresAt);
  if (Number.isNaN(at.getTime())) return "Not available";
  const minutes = Math.round((at.getTime() - now.getTime()) / 60_000);
  const clock = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" }).format(at);
  if (minutes <= 0) return `ended at ${clock}`;
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"} from now, at ${clock}`;
}
