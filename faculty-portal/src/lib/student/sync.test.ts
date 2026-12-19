import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";
import { Outbox } from "./outbox";
import { sampleProof } from "./test-helpers";
import { MemoryMirror, ProofDb } from "./storage";
import { backoffDelay, BACKOFF_MAX_MS, HttpError, SyncEngine, type ProofTransport } from "./sync";
import type { ProofResult } from "./types";

async function setup(transport: Partial<ProofTransport>, token: string | null = "tok", clock = { now: 1_000_000 }) {
  const outbox = new Outbox({ db: new ProofDb(new IDBFactory()), mirror: new MemoryMirror(), now: () => clock.now });
  await outbox.init();
  const full: ProofTransport = {
    submitProof: transport.submitProof ?? (async (p) => ({ proof_id: p.proof_id, result: "ACCEPTED", needs_review: false, assurance_level: "OK" })),
    submitBatch: transport.submitBatch ?? (async (ps) => ps.map((p) => ({ proof_id: p.proof_id, result: "ACCEPTED" as const }))),
  };
  const engine = new SyncEngine({ outbox, transport: full, getToken: () => token, now: () => clock.now });
  return { outbox, engine, clock };
}

describe("backoff", () => {
  it("doubles and caps", () => {
    expect(backoffDelay(1)).toBe(2000);
    expect(backoffDelay(3)).toBe(8000);
    expect(backoffDelay(30)).toBe(BACKOFF_MAX_MS);
  });
});

describe("sync engine", () => {
  it("uploads and marks uploaded or needs review from the server answer", async () => {
    const { outbox, engine } = await setup({
      submitProof: async (p) => ({ proof_id: p.proof_id, result: "ACCEPTED", needs_review: p.proof_id === "r", assurance_level: p.proof_id === "r" ? "REVIEW" : "OK" }),
    });
    await outbox.add(sampleProof("a"));
    await engine.flush();
    expect((await outbox.get("a"))?.state).toBe("uploaded");
    await outbox.add(sampleProof("r"));
    const report = await engine.flush();
    expect((await outbox.get("r"))?.state).toBe("needs_review");
    expect(report.needsReview).toBe(1);
  });

  it("treats ALREADY_ACCEPTED as success (idempotency by proof_id)", async () => {
    const { outbox, engine } = await setup({ submitProof: async (p) => ({ proof_id: p.proof_id, result: "ALREADY_ACCEPTED", needs_review: false }) });
    await outbox.add(sampleProof("a"));
    await engine.flush();
    expect((await outbox.get("a"))?.state).toBe("uploaded");
  });

  it("sends several proofs as one batch and maps results by proof_id", async () => {
    const batch = vi.fn(async (ps: { proof_id: string }[]): Promise<ProofResult[]> => [...ps].reverse().map((p) => p.proof_id === "b" ? { proof_id: "b", result: "REJECTED", error_code: "QR_EXPIRED", retryable: false } : { proof_id: p.proof_id, result: "ACCEPTED" }));
    const { outbox, engine } = await setup({ submitBatch: batch });
    await outbox.add(sampleProof("a"));
    await outbox.add(sampleProof("b"));
    await engine.flush();
    expect(batch).toHaveBeenCalledTimes(1);
    expect((await outbox.get("a"))?.state).toBe("uploaded");
    const b = await outbox.get("b");
    expect(b?.state).toBe("rejected");
    expect(b?.error_code).toBe("QR_EXPIRED");
    expect(b?.last_error).toMatch(/7 day/);
  });

  it("keeps the scan and retries with backoff when the network fails", async () => {
    const send = vi.fn(async () => { throw new HttpError(0, "No connection."); });
    const { outbox, engine, clock } = await setup({ submitProof: send });
    await outbox.add(sampleProof("a"));
    const first = await engine.flush();
    expect(first.offline).toBe(true);
    let proof = await outbox.get("a");
    expect(proof?.state).toBe("saved");
    expect(proof?.attempts).toBe(1);
    expect(proof?.next_attempt_at).toBe(clock.now + 2000);
    await engine.flush(); // too early, still backing off
    expect(send).toHaveBeenCalledTimes(1);
    clock.now += 2001;
    await engine.flush();
    expect(send).toHaveBeenCalledTimes(2);
    proof = await outbox.get("a");
    expect(proof?.next_attempt_at).toBe(clock.now + 4000);
    clock.now += 1; // a manual retry or the online event ignores the backoff
    await engine.flush({ force: true });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("retries a retryable rejection and rejects a final one", async () => {
    const answers: ProofResult[] = [
      { proof_id: "a", result: "REJECTED", error_code: "TEMPORARY_DATABASE_ERROR", retryable: true },
      { proof_id: "a", result: "ACCEPTED" },
    ];
    const { outbox, engine, clock } = await setup({ submitProof: async () => answers.shift()! });
    await outbox.add(sampleProof("a"));
    await engine.flush();
    expect((await outbox.get("a"))?.state).toBe("saved");
    clock.now += 10_000;
    await engine.flush();
    expect((await outbox.get("a"))?.state).toBe("uploaded");
  });

  it("does not burn attempts on 401, and asks for sign in", async () => {
    const { outbox, engine } = await setup({ submitProof: async () => { throw new HttpError(401, "expired"); } });
    await outbox.add(sampleProof("a"));
    const report = await engine.flush();
    expect(report.signInNeeded).toBe(true);
    const proof = await outbox.get("a");
    expect(proof?.state).toBe("saved");
    expect(proof?.attempts).toBe(0);
  });

  it("does nothing without a token and keeps everything", async () => {
    const send = vi.fn();
    const { outbox, engine } = await setup({ submitProof: send }, null);
    await outbox.add(sampleProof("a"));
    const report = await engine.flush();
    expect(report.signInNeeded).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect((await outbox.get("a"))?.state).toBe("saved");
  });

  it("marks a malformed-request answer as rejected", async () => {
    const { outbox, engine } = await setup({ submitProof: async () => { throw new HttpError(422, "bad", "INVALID_INPUT"); } });
    await outbox.add(sampleProof("a"));
    await engine.flush();
    expect((await outbox.get("a"))?.state).toBe("rejected");
  });

  it("shares one pass between overlapping calls", async () => {
    const send = vi.fn(async (p: { proof_id: string }): Promise<ProofResult> => { await new Promise((r) => setTimeout(r, 10)); return { proof_id: p.proof_id, result: "ACCEPTED" }; });
    const { outbox, engine } = await setup({ submitProof: send });
    await outbox.add(sampleProof("a"));
    await Promise.all([engine.flush(), engine.flush(), engine.flush()]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("recovers a proof stuck in uploading after a crash", async () => {
    const { outbox, engine, clock } = await setup({});
    await outbox.add(sampleProof("a", { state: "uploading", updated_at: clock.now - 120_000 }));
    await engine.flush();
    expect((await outbox.get("a"))?.state).toBe("uploaded");
  });

  it("routes spot check proofs one by one", async () => {
    const single = vi.fn(async (p: { proof_id: string }): Promise<ProofResult> => ({ proof_id: p.proof_id, result: "ACCEPTED" }));
    const { outbox, engine } = await setup({ submitProof: single });
    await outbox.add(sampleProof("a", { kind: "spot_check", spot_check_id: "sc1" }));
    await outbox.add(sampleProof("b", { kind: "spot_check", spot_check_id: "sc2" }));
    await engine.flush();
    expect(single).toHaveBeenCalledTimes(2);
  });
});
