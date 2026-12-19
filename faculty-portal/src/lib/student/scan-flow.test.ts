import { readFileSync } from "node:fs";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { Outbox } from "./outbox";
import { processScan } from "./scan-flow";
import { MemoryMirror, ProofDb } from "./storage";
import { bytesToBase64Url } from "./encoding";
import { deriveChallenge } from "./protocol";

const fx = JSON.parse(readFileSync(new URL("../../../../shared/fixtures/attendance_qr_v1_vector.json", import.meta.url), "utf8"));
const at = new Date("2026-08-18T10:00:02.250Z");
async function ctx(extra = {}) {
  const outbox = new Outbox({ db: new ProofDb(new IDBFactory()), mirror: new MemoryMirror() });
  await outbox.init();
  const seen: { challenge?: string } = {};
  return { seen, outbox, c: { studentId: "20000000-0000-4000-8000-000000000042", credential: { credential_id: "cred", rp_id: null, label: null, attestation: null, created_at: null, status: "ACTIVE" }, bootstrap: null, outbox, newId: () => "b1f7c3de-5a6e-4f10-9c33-0a1b2c3d4e5f",
    sign: async (ch: Uint8Array) => { seen.challenge = bytesToBase64Url(ch); return { assertion: { clientDataJSON: "a", authenticatorData: "b", signature: "c" }, credentialId: "cred" }; }, ...extra } };
}
describe("processScan", () => {
  it("signs the derived challenge and saves the proof", async () => {
    const { c, seen, outbox } = await ctx();
    const r = await processScan(JSON.stringify(fx.payload), at, c);
    expect(r.ok).toBe(true);
    expect(seen.challenge).toBe("QXxY68PeFvLaxPAlfdXHDT1C8Txv34netkubbyl5OuAy8zvpiuHfsE35QXC2PkNq");
    expect((await outbox.list())[0].state).toBe("saved");
    expect(bytesToBase64Url(await deriveChallenge({ qrPayload: fx.payload, studentId: c.studentId, capturedAt: at.toISOString(), proofId: "b1f7c3de-5a6e-4f10-9c33-0a1b2c3d4e5f" }))).toBe(seen.challenge);
  });
  it("refuses expired codes and non-attendance codes without saving", async () => {
    const { c, outbox } = await ctx();
    expect((await processScan(JSON.stringify(fx.payload), new Date("2026-08-18T10:05:00Z"), c)).ok).toBe(false);
    expect((await processScan("hello", at, c)).ok).toBe(false);
    expect(await outbox.list()).toHaveLength(0);
  });
  it("detects a second scan of the same session", async () => {
    const { c } = await ctx();
    await processScan(JSON.stringify(fx.payload), at, c);
    const r = await processScan(JSON.stringify(fx.payload), at, { ...c, newId: () => "other" });
    expect(r.ok === false && r.reason).toBe("duplicate");
  });
  it("saves without a beacon when the beacon is absent, and attaches one when present", async () => {
    const a = await ctx({ beacon: async () => null });
    const ra = await processScan(JSON.stringify(fx.payload), at, a.c);
    expect(ra.ok && ra.proof.beacon_token).toBeFalsy();
    const b = await ctx({ beacon: async () => "tok12345" });
    const rb = await processScan(JSON.stringify(fx.payload), at, b.c);
    expect(rb.ok && rb.proof.beacon_token).toBe("tok12345");
  });
});
