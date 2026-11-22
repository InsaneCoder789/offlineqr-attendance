/** Pure sync-queue logic for offline attendance actions. No storage, no network. */

export type QueueKind = "start" | "close" | "attest";
export type QueueState = "queued" | "sending" | "failed" | "conflict";

export type QueueItem = {
  id: string;
  kind: QueueKind;
  courseOfferingId: string;
  sessionId: string;
  studentId?: string;
  reason?: string;
  label: string;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  state: QueueState;
  lastError?: string;
};

export const BACKOFF_BASE_MS = 2000;
export const BACKOFF_MAX_MS = 60_000;

export function backoffDelay(attempts: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));
}

export function makeItem(partial: Omit<QueueItem, "id" | "attempts" | "nextAttemptAt" | "state"> & { id?: string }, now: number): QueueItem {
  const id = partial.id ?? `${partial.kind}:${partial.sessionId}${partial.studentId ? `:${partial.studentId}` : ""}`;
  return { ...partial, id, attempts: 0, nextAttemptAt: now, state: "queued" };
}

/** Adds an item; the same id replaces the earlier one (re-closing or re-attesting is idempotent locally). */
export function enqueue(queue: QueueItem[], item: QueueItem): QueueItem[] {
  return [...queue.filter((existing) => existing.id !== item.id), item];
}

export function discard(queue: QueueItem[], id: string): QueueItem[] {
  return queue.filter((item) => item.id !== id);
}

/** Items to send now: queued/failed with backoff elapsed. `force` ignores the backoff (Retry now). */
export function dueItems(queue: QueueItem[], now: number, force = false): QueueItem[] {
  return queue.filter((item) => item.state !== "conflict" && item.state !== "sending" && (force || item.nextAttemptAt <= now));
}

export type FailureOutcome = { outcome: "retry" | "conflict" | "drop-ok"; message: string };

/** Maps a failed send to what should happen, with a plain-words explanation. */
export function classifyFlushFailure(kind: QueueKind, status: number | null, serverMessage: string): FailureOutcome {
  if (status === 401) return { outcome: "retry", message: "Your sign-in expired. Sign in again and this will be sent." };
  if (status === null || status >= 500 || status === 408 || status === 429) {
    return { outcome: "retry", message: "The server could not be reached. This will be sent again automatically." };
  }
  if (status === 409 || status === 404 || status === 403 || status === 422) {
    if (kind === "close") return { outcome: "drop-ok", message: "That session was already closed on the server, so nothing more was needed." };
    if (kind === "attest") return { outcome: "conflict", message: "The session was already closed on the server, so this attestation could not be added. Add it from Records if it is still needed." };
    return { outcome: "conflict", message: serverMessage || "The server declined to open this session, possibly because another session for the class is already open." };
  }
  return { outcome: "conflict", message: serverMessage || "The server rejected this action." };
}

export function markSending(queue: QueueItem[], ids: string[]): QueueItem[] {
  return queue.map((item) => ids.includes(item.id) ? { ...item, state: "sending" as const } : item);
}

export function markSuccess(queue: QueueItem[], id: string): QueueItem[] {
  return discard(queue, id);
}

export function markFailure(queue: QueueItem[], id: string, outcome: FailureOutcome, now: number): QueueItem[] {
  if (outcome.outcome === "drop-ok") return discard(queue, id);
  return queue.map((item) => {
    if (item.id !== id) return item;
    if (outcome.outcome === "conflict") return { ...item, state: "conflict", lastError: outcome.message, attempts: item.attempts + 1 };
    const attempts = item.attempts + 1;
    return { ...item, state: "failed", attempts, lastError: outcome.message, nextAttemptAt: now + backoffDelay(attempts) };
  });
}

export type FlushReport = { id: string; label: string; kind: QueueKind; ok: boolean; message: string };

/** Sequentially sends due items. start before close before attest so dependent actions follow their session. */
export async function flushQueue(
  queue: QueueItem[],
  now: number,
  send: (item: QueueItem) => Promise<void>,
  failure: (item: QueueItem, exception: unknown) => FailureOutcome,
  force = false,
): Promise<{ queue: QueueItem[]; reports: FlushReport[] }> {
  const order: Record<QueueKind, number> = { start: 0, close: 1, attest: 2 };
  const due = dueItems(queue, now, force).sort((a, b) => order[a.kind] - order[b.kind] || a.createdAt - b.createdAt);
  let next = queue;
  const reports: FlushReport[] = [];
  for (const item of due) {
    try {
      await send(item);
      next = markSuccess(next, item.id);
      reports.push({ id: item.id, label: item.label, kind: item.kind, ok: true, message: "Sent" });
    } catch (exception) {
      const outcome = failure(item, exception);
      next = markFailure(next, item.id, outcome, now);
      reports.push({ id: item.id, label: item.label, kind: item.kind, ok: outcome.outcome === "drop-ok", message: outcome.message });
      if (outcome.outcome === "retry") break; // network is down: stop and wait for the backoff
    }
  }
  return { queue: next, reports };
}

export function describeKind(kind: QueueKind): string {
  return kind === "start" ? "Start attendance" : kind === "close" ? "Close attendance" : "Attest student";
}

export function describeState(item: QueueItem): string {
  return item.state === "queued" ? "Queued, will send when online"
    : item.state === "sending" ? "Sending"
      : item.state === "failed" ? "Retrying soon"
        : "Needs attention";
}

/** "5 minutes ago" style text; `now` injected for tests. */
export function timeAgo(then: number | null, now: number): string {
  if (then === null || then === undefined) return "never";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds} seconds ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
}

/** Package readiness for a class: Ready only with unexpired credentials covering it. */
export function packageStatus(
  prepared: Array<{ course_offering_id: string; closed_at?: string | null; authorization: { valid_until: string; session_private_key?: string } }>,
  courseOfferingId: string,
  now: number,
): { ready: boolean; validUntil: string | null } {
  const hit = prepared.find((item) => item.course_offering_id === courseOfferingId && !item.closed_at && Date.parse(item.authorization.valid_until) > now && item.authorization.session_private_key);
  return { ready: Boolean(hit), validUntil: hit?.authorization.valid_until ?? null };
}
