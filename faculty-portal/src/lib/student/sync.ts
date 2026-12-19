/** Uploads saved scans. Retries with backoff, never loses a proof, and treats the server result as the truth. */
import { isFinished, type Outbox } from "./outbox";
import { reasonText } from "./copy";
import type { ProofResult, ReceiptState, StoredProof } from "./types";

export const BACKOFF_BASE_MS = 2000;
export const BACKOFF_MAX_MS = 5 * 60_000;
export const BATCH_LIMIT = 50;

export function backoffDelay(attempts: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));
}

export class HttpError extends Error {
  constructor(public readonly status: number, message: string, public readonly code: string | null = null) {
    super(message);
    this.name = "HttpError";
  }
}

/** The part of the API the sync engine needs. The real client and the test double both fit. */
export interface ProofTransport {
  submitProof(proof: StoredProof, token: string, opts: { keepalive: boolean }): Promise<ProofResult>;
  submitBatch(proofs: StoredProof[], token: string, opts: { keepalive: boolean }): Promise<ProofResult[]>;
}

export type SyncDeps = {
  outbox: Outbox;
  transport: ProofTransport;
  getToken: () => string | null;
  now?: () => number;
  isOnline?: () => boolean;
};

export type SyncReport = {
  attempted: number;
  uploaded: number;
  needsReview: number;
  rejected: number;
  deferred: number;
  signInNeeded: boolean;
  offline: boolean;
  skipped: boolean;
};

const EMPTY: SyncReport = { attempted: 0, uploaded: 0, needsReview: 0, rejected: 0, deferred: 0, signInNeeded: false, offline: false, skipped: false };

export function stateFromResult(result: ProofResult): ReceiptState | "retry" {
  if (result.result === "ACCEPTED" || result.result === "ALREADY_ACCEPTED") return result.needs_review ? "needs_review" : "uploaded";
  if (result.retryable) return "retry";
  return "rejected";
}

export function isDue(proof: StoredProof, now: number, force: boolean): boolean {
  if (proof.state === "uploaded" || proof.state === "needs_review" || proof.state === "rejected") return false;
  if (proof.state === "uploading") return now - proof.updated_at > 60_000;
  return force || proof.next_attempt_at <= now;
}

export class SyncEngine {
  private running: Promise<SyncReport> | null = null;
  constructor(private readonly deps: SyncDeps) {}

  /** One pass over the outbox. Overlapping calls share the same pass. */
  flush(opts: { force?: boolean; keepalive?: boolean } = {}): Promise<SyncReport> {
    if (this.running) return this.running;
    this.running = this.pass(opts).finally(() => { this.running = null; });
    return this.running;
  }

  private async pass(opts: { force?: boolean; keepalive?: boolean }): Promise<SyncReport> {
    const { outbox, transport } = this.deps;
    const now = this.deps.now ?? Date.now;
    const report: SyncReport = { ...EMPTY };
    if (this.deps.isOnline && !this.deps.isOnline()) return { ...report, offline: true, skipped: true };
    const due = (await outbox.list()).filter((proof) => isDue(proof, now(), opts.force ?? false));
    if (due.length === 0) return { ...report, skipped: true };
    const token = this.deps.getToken();
    if (!token) return { ...report, signInNeeded: true, deferred: due.length };

    const keepalive = opts.keepalive ?? false;
    const attendance = due.filter((proof) => proof.kind === "attendance");
    const spot = due.filter((proof) => proof.kind === "spot_check");
    for (const proof of due) await outbox.update(proof.proof_id, { state: "uploading" });
    report.attempted = due.length;

    const batches: StoredProof[][] = [];
    for (let i = 0; i < attendance.length; i += BATCH_LIMIT) batches.push(attendance.slice(i, i + BATCH_LIMIT));
    for (const proof of spot) batches.push([proof]);

    for (const batch of batches) {
      try {
        const results = batch.length === 1
          ? [await transport.submitProof(batch[0], token, { keepalive })]
          : await transport.submitBatch(batch, token, { keepalive });
        for (let i = 0; i < batch.length; i += 1) {
          const result = results.find((item) => item.proof_id === batch[i].proof_id) ?? results[i];
          if (!result) { await this.retryLater(batch[i], "The server gave no answer for this scan.", null, report, now); continue; }
          await this.apply(batch[i], result, report, now);
        }
      } catch (error) {
        await this.failBatch(batch, error, report, now);
        if (report.signInNeeded) break;
      }
    }
    return report;
  }

  private async apply(proof: StoredProof, result: ProofResult, report: SyncReport, now: () => number) {
    const next = stateFromResult(result);
    if (next === "retry") return this.retryLater(proof, reasonText(result.error_code, "The server is busy."), result.error_code ?? null, report, now);
    const rejected = next === "rejected";
    await this.deps.outbox.update(proof.proof_id, {
      state: next,
      server: result,
      error_code: rejected ? (result.error_code ?? "REJECTED") : null,
      last_error: rejected ? reasonText(result.error_code) : null,
      attempts: proof.attempts + 1,
    });
    if (next === "uploaded") report.uploaded += 1;
    else if (next === "needs_review") report.needsReview += 1;
    else report.rejected += 1;
  }

  private async retryLater(proof: StoredProof, message: string, code: string | null, report: SyncReport, now: () => number) {
    const attempts = proof.attempts + 1;
    await this.deps.outbox.update(proof.proof_id, { state: "saved", attempts, last_error: message, error_code: code, next_attempt_at: now() + backoffDelay(attempts) });
    report.deferred += 1;
  }

  private async failBatch(batch: StoredProof[], error: unknown, report: SyncReport, now: () => number) {
    const status = error instanceof HttpError && error.status > 0 ? error.status : null;
    if (status === 401) {
      // Not the scan's fault. Put it back untouched and ask the student to sign in.
      for (const proof of batch) await this.deps.outbox.update(proof.proof_id, { state: "saved", last_error: "Sign in to send this scan.", next_attempt_at: now() });
      report.signInNeeded = true;
      report.deferred += batch.length;
      return;
    }
    if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) {
      // The server refuses the shape of the request, so retrying will not help.
      for (const proof of batch) {
        await this.deps.outbox.update(proof.proof_id, { state: "rejected", attempts: proof.attempts + 1, error_code: (error as HttpError).code ?? "PROOF_MALFORMED", last_error: reasonText((error as HttpError).code ?? "PROOF_MALFORMED") });
        report.rejected += 1;
      }
      return;
    }
    const offline = status === null;
    const message = offline ? "No connection. This will be sent when you are back online." : "The server is busy. This will be sent again automatically.";
    for (const proof of batch) await this.retryLater(proof, message, null, report, now);
    report.offline = report.offline || offline;
  }

  /** Milliseconds until the next saved scan is due again, or null if nothing is waiting. */
  async nextWakeMs(): Promise<number | null> {
    const now = (this.deps.now ?? Date.now)();
    const waiting = (await this.deps.outbox.list()).filter((proof) => !isFinished(proof.state));
    if (waiting.length === 0) return null;
    return Math.max(500, Math.min(...waiting.map((proof) => proof.next_attempt_at)) - now);
  }
}
