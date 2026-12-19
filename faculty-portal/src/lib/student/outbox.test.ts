import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { Outbox } from "./outbox";
import { MemoryMirror, ProofDb } from "./storage";
import { sampleProof } from "./test-helpers";

describe("outbox redundancy", () => {
  it("saves to both stores and lists newest first", async () => {
    const mirror = new MemoryMirror();
    const outbox = new Outbox({ db: new ProofDb(new IDBFactory()), mirror });
    await outbox.init();
    await outbox.add(sampleProof("a", { created_at: 1 }));
    await outbox.add(sampleProof("b", { created_at: 2 }));
    expect((await outbox.list()).map((p) => p.proof_id)).toEqual(["b", "a"]);
    expect(Object.keys(mirror.read().proofs).sort()).toEqual(["a", "b"]);
  });

  it("restores scans from the mirror after the primary store is cleared", async () => {
    const mirror = new MemoryMirror();
    const first = new Outbox({ db: new ProofDb(new IDBFactory()), mirror });
    await first.init();
    await first.add(sampleProof("a"));
    await first.add(sampleProof("b"));
    // The browser wipes IndexedDB: a brand new database, same mirror.
    const freshDb = new ProofDb(new IDBFactory());
    const second = new Outbox({ db: freshDb, mirror });
    const health = await second.init();
    expect(health.primaryWiped).toBe(true);
    expect(health.restored).toBe(2);
    expect((await freshDb.allProofs()).map((p) => p.proof_id).sort()).toEqual(["a", "b"]);
    expect((await second.list()).length).toBe(2);
  });

  it("refills the mirror when only the mirror is cleared", async () => {
    const db = new ProofDb(new IDBFactory());
    const mirror = new MemoryMirror();
    const outbox = new Outbox({ db, mirror });
    await outbox.init();
    await outbox.add(sampleProof("a"));
    const cleared = new MemoryMirror();
    const second = new Outbox({ db, mirror: cleared });
    const health = await second.init();
    expect(health.primaryWiped).toBe(false);
    expect(Object.keys(cleared.read().proofs)).toEqual(["a"]);
  });

  it("is idempotent by proof_id", async () => {
    const outbox = new Outbox({ db: new ProofDb(new IDBFactory()), mirror: new MemoryMirror() });
    await outbox.init();
    await outbox.add(sampleProof("a"));
    await outbox.add(sampleProof("a", { attempts: 3 }));
    const list = await outbox.list();
    expect(list).toHaveLength(1);
    expect(list[0].attempts).toBe(3);
  });

  it("keeps the newer copy when the stores disagree", async () => {
    const mirror = new MemoryMirror();
    const db = new ProofDb(new IDBFactory());
    const outbox = new Outbox({ db, mirror, now: () => 5000 });
    await outbox.init();
    await outbox.add(sampleProof("a"));
    await outbox.update("a", { state: "uploaded" });
    const stale = mirror.read();
    stale.proofs.a = sampleProof("a", { updated_at: 10 });
    mirror.write(stale);
    const again = new Outbox({ db, mirror });
    await again.init();
    expect((await again.get("a"))?.state).toBe("uploaded");
  });

  it("still saves when the primary store fails, as long as the mirror works", async () => {
    const broken = { open: () => { throw new Error("blocked"); } } as unknown as IDBFactory;
    const outbox = new Outbox({ db: new ProofDb(broken), mirror: new MemoryMirror() });
    const health = await outbox.init();
    expect(health.primaryWorking).toBe(false);
    await outbox.add(sampleProof("a"));
    expect((await outbox.list()).map((p) => p.proof_id)).toEqual(["a"]);
  });

  it("only prunes finished proofs", async () => {
    const outbox = new Outbox({ db: new ProofDb(new IDBFactory()), mirror: new MemoryMirror(), now: () => 10_000_000 });
    await outbox.init();
    await outbox.add(sampleProof("pending", { updated_at: 1 }));
    await outbox.add(sampleProof("done", { state: "uploaded", updated_at: 1 }));
    expect(await outbox.prune(1000)).toBe(1);
    expect((await outbox.list()).map((p) => p.proof_id)).toEqual(["pending"]);
  });
});
