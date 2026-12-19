/** Small promise wrapper over IndexedDB, plus the localStorage mirror used as a second copy. */
import type { StoredProof } from "./types";

const DB_NAME = "offlineqr-student";
const DB_VERSION = 1;

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export class ProofDb {
  private opened: Promise<IDBDatabase> | null = null;
  constructor(private readonly factory: IDBFactory = indexedDB) {}

  private open(): Promise<IDBDatabase> {
    if (!this.opened) {
      this.opened = new Promise<IDBDatabase>((resolve, reject) => {
        const req = this.factory.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("proofs")) db.createObjectStore("proofs", { keyPath: "proof_id" });
          if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("Could not open IndexedDB"));
        req.onblocked = () => reject(new Error("IndexedDB is blocked"));
      }).catch((error) => { this.opened = null; throw error; });
    }
    return this.opened as Promise<IDBDatabase>;
  }

  async allProofs(): Promise<StoredProof[]> {
    const db = await this.open();
    return request(db.transaction("proofs", "readonly").objectStore("proofs").getAll() as IDBRequest<StoredProof[]>);
  }

  async getProof(id: string): Promise<StoredProof | undefined> {
    const db = await this.open();
    return request(db.transaction("proofs", "readonly").objectStore("proofs").get(id) as IDBRequest<StoredProof | undefined>);
  }

  async putProof(proof: StoredProof): Promise<void> {
    const db = await this.open();
    const tx = db.transaction("proofs", "readwrite");
    tx.objectStore("proofs").put(proof);
    await done(tx);
  }

  async putProofs(proofs: StoredProof[]): Promise<void> {
    if (proofs.length === 0) return;
    const db = await this.open();
    const tx = db.transaction("proofs", "readwrite");
    for (const proof of proofs) tx.objectStore("proofs").put(proof);
    await done(tx);
  }

  async deleteProof(id: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction("proofs", "readwrite");
    tx.objectStore("proofs").delete(id);
    await done(tx);
  }

  async kvGet<T>(key: string): Promise<T | undefined> {
    const db = await this.open();
    return request(db.transaction("kv", "readonly").objectStore("kv").get(key) as IDBRequest<T | undefined>);
  }

  async kvPut(key: string, value: unknown): Promise<void> {
    const db = await this.open();
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value, key);
    await done(tx);
  }

  async kvDelete(key: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").delete(key);
    await done(tx);
  }

  close(): void { void this.opened?.then((db) => db.close()).catch(() => undefined); this.opened = null; }
}

/** Second copy of the saved scans. Proofs are a few hundred bytes, so a JSON map is fine. */
export interface Mirror {
  read(): { sentinel: string | null; proofs: Record<string, StoredProof> };
  write(data: { sentinel: string | null; proofs: Record<string, StoredProof> }): boolean;
}

export const MIRROR_KEY = "offlineqr.student.proofMirror.v1";

export class LocalStorageMirror implements Mirror {
  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem"> = localStorage, private readonly key = MIRROR_KEY) {}
  read() {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return { sentinel: null, proofs: {} };
      const parsed = JSON.parse(raw) as { sentinel?: string | null; proofs?: Record<string, StoredProof> };
      return { sentinel: parsed.sentinel ?? null, proofs: parsed.proofs && typeof parsed.proofs === "object" ? parsed.proofs : {} };
    } catch { return { sentinel: null, proofs: {} }; }
  }
  write(data: { sentinel: string | null; proofs: Record<string, StoredProof> }): boolean {
    try { this.storage.setItem(this.key, JSON.stringify(data)); return true; } catch { return false; }
  }
}

export class MemoryMirror implements Mirror {
  data: { sentinel: string | null; proofs: Record<string, StoredProof> } = { sentinel: null, proofs: {} };
  read() { return structuredClone(this.data); }
  write(data: { sentinel: string | null; proofs: Record<string, StoredProof> }) { this.data = structuredClone(data); return true; }
}
