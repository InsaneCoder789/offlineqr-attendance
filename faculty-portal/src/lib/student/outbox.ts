/**
 * The phone's outbox of scans. Every proof is written to IndexedDB and mirrored in localStorage, so that if the
 * browser clears one of them (iPhone storage pressure, a cleared site data prompt) the other restores it.
 */
import { newUuid } from "./encoding";
import { LocalStorageMirror, ProofDb, type Mirror } from "./storage";
import type { ReceiptState, StoredProof } from "./types";

export type OutboxHealth = {
  /** Proofs recovered from the mirror because the main store lost them. */
  restored: number;
  /** The main store was found empty although this phone had saved scans before. */
  primaryWiped: boolean;
  mirrorWorking: boolean;
  primaryWorking: boolean;
};

export type OutboxDeps = { db?: ProofDb; mirror?: Mirror; now?: () => number };

const SENTINEL_KEY = "sentinel";

export class Outbox {
  private readonly db: ProofDb;
  private readonly mirror: Mirror;
  private readonly now: () => number;
  private sentinel: string | null = null;
  private health: OutboxHealth = { restored: 0, primaryWiped: false, mirrorWorking: true, primaryWorking: true };
  private listeners = new Set<() => void>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(deps: OutboxDeps = {}) {
    this.db = deps.db ?? new ProofDb();
    this.mirror = deps.mirror ?? new LocalStorageMirror();
    this.now = deps.now ?? Date.now;
  }

  /** Serialises writes so two quick updates never overwrite each other. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work);
    this.chain = next.catch(() => undefined);
    return next;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  private notify() { this.listeners.forEach((listener) => listener()); }

  getHealth(): OutboxHealth { return this.health; }

  /** Opens both stores, restores anything one has lost, and reports what happened. */
  init(): Promise<OutboxHealth> {
    return this.serial(async () => {
      const mirror = this.mirror.read();
      let primary: StoredProof[] = [];
      let primarySentinel: string | undefined;
      let primaryWorking = true;
      try {
        primary = await this.db.allProofs();
        primarySentinel = await this.db.kvGet<string>(SENTINEL_KEY);
      } catch { primaryWorking = false; }

      const primaryIds = new Set(primary.map((proof) => proof.proof_id));
      const missing = Object.values(mirror.proofs).filter((proof) => !primaryIds.has(proof.proof_id));
      const primaryWiped = primaryWorking && mirror.sentinel !== null && primarySentinel !== mirror.sentinel;

      let restored = 0;
      if (primaryWorking && missing.length > 0) {
        try { await this.db.putProofs(missing); restored = missing.length; primary = primary.concat(missing); } catch { primaryWorking = false; }
      }
      this.sentinel = (primaryWiped ? mirror.sentinel : primarySentinel) ?? mirror.sentinel ?? newUuid();
      if (primaryWorking) { try { await this.db.kvPut(SENTINEL_KEY, this.sentinel); } catch { primaryWorking = false; } }

      // Anything only the primary holds goes back into the mirror (it may have been cleared instead).
      const merged: Record<string, StoredProof> = { ...mirror.proofs };
      for (const proof of primary) merged[proof.proof_id] = newest(merged[proof.proof_id], proof);
      const mirrorWorking = this.mirror.write({ sentinel: this.sentinel, proofs: merged });
      this.health = { restored, primaryWiped, mirrorWorking, primaryWorking };
      if (restored > 0) this.notify();
      return this.health;
    });
  }

  private async persist(proof: StoredProof): Promise<void> {
    let primaryOk = true;
    try { await this.db.putProof(proof); } catch { primaryOk = false; }
    const mirror = this.mirror.read();
    mirror.proofs[proof.proof_id] = proof;
    const mirrorOk = this.mirror.write({ sentinel: this.sentinel ?? mirror.sentinel, proofs: mirror.proofs });
    this.health = { ...this.health, primaryWorking: primaryOk, mirrorWorking: mirrorOk };
    // The scan is only lost if both copies failed.
    if (!primaryOk && !mirrorOk) throw new Error("This phone could not save the scan. Free some storage and scan again.");
  }

  /** Saves a new proof. Same proof_id replaces the earlier copy (idempotent locally). */
  add(proof: StoredProof): Promise<void> {
    return this.serial(async () => { await this.persist(proof); this.notify(); });
  }

  update(id: string, patch: Partial<StoredProof>): Promise<StoredProof | null> {
    return this.serial(async () => {
      const current = await this.readOne(id);
      if (!current) return null;
      const next: StoredProof = { ...current, ...patch, proof_id: current.proof_id, updated_at: this.now() };
      await this.persist(next);
      this.notify();
      return next;
    });
  }

  private async readOne(id: string): Promise<StoredProof | undefined> {
    try { const found = await this.db.getProof(id); if (found) return found; } catch { /* fall back to the mirror */ }
    return this.mirror.read().proofs[id];
  }

  get(id: string): Promise<StoredProof | undefined> { return this.serial(() => this.readOne(id)); }

  async list(): Promise<StoredProof[]> {
    return this.serial(async () => {
      const byId = new Map<string, StoredProof>();
      for (const proof of Object.values(this.mirror.read().proofs)) byId.set(proof.proof_id, proof);
      try { for (const proof of await this.db.allProofs()) byId.set(proof.proof_id, newest(byId.get(proof.proof_id), proof)); } catch { /* mirror only */ }
      return [...byId.values()].sort((a, b) => b.created_at - a.created_at);
    });
  }

  /** Removes finished proofs older than `olderThanMs`. Pending ones are never removed. */
  prune(olderThanMs: number): Promise<number> {
    return this.serial(async () => {
      const cutoff = this.now() - olderThanMs;
      const all = [...new Map([...Object.values(this.mirror.read().proofs)].map((p) => [p.proof_id, p])).values()];
      const old = all.filter((p) => isFinished(p.state) && p.updated_at < cutoff);
      const mirror = this.mirror.read();
      for (const proof of old) { delete mirror.proofs[proof.proof_id]; try { await this.db.deleteProof(proof.proof_id); } catch { /* ignore */ } }
      this.mirror.write({ sentinel: this.sentinel ?? mirror.sentinel, proofs: mirror.proofs });
      if (old.length) this.notify();
      return old.length;
    });
  }
}

export function isFinished(state: ReceiptState): boolean {
  return state === "uploaded" || state === "needs_review" || state === "rejected";
}

function newest(a: StoredProof | undefined, b: StoredProof): StoredProof {
  return !a || b.updated_at >= a.updated_at ? b : a;
}
