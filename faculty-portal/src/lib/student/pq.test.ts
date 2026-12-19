import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { ProofDb } from "./storage";
import { base64UrlToBytes, bytesToBase64Url } from "./encoding";
import { enrolSignature, forgetPqKey, generatePqKey, loadPqKey, proofMessage, savePqKey, signProof, verifyProof } from "./pq";

const assertion = { clientDataJSON: "a", authenticatorData: "b", signature: bytesToBase64Url(new Uint8Array([1, 2, 3, 4])) };

describe("post-quantum signing", () => {
  it("makes ML-DSA-65 sized keys and signatures", async () => {
    const key = generatePqKey();
    expect(key.publicKey.length).toBe(1952);
    expect(base64UrlToBytes(await signProof(key, new Uint8Array(32), assertion)).length).toBe(3309);
  });

  it("verifies its own signature and rejects another challenge or passkey signature", async () => {
    const key = generatePqKey();
    const challenge = new Uint8Array(32).fill(7);
    const signature = await signProof(key, challenge, assertion);
    expect(verifyProof(key.publicKey, signature, await proofMessage(challenge, assertion))).toBe(true);
    expect(verifyProof(key.publicKey, signature, await proofMessage(new Uint8Array(32).fill(8), assertion))).toBe(false);
    expect(verifyProof(key.publicKey, signature, await proofMessage(challenge, { signature: bytesToBase64Url(new Uint8Array([9])) }))).toBe(false);
    expect(verifyProof(generatePqKey().publicKey, signature, await proofMessage(challenge, assertion))).toBe(false);
  });

  it("signs enrolment with a different context than proofs", async () => {
    const key = generatePqKey();
    const enrol = enrolSignature(key, bytesToBase64Url(new Uint8Array(32)), "cred");
    expect(verifyProof(key.publicKey, enrol, new Uint8Array(32))).toBe(false);
  });

  it("matches the server's message layout: challenge then SHA-384 of the passkey signature", async () => {
    const message = await proofMessage(new Uint8Array(32).fill(1), assertion);
    expect(message.length).toBe(32 + 48);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-384", new Uint8Array([1, 2, 3, 4])));
    expect(Array.from(message.subarray(32))).toEqual(Array.from(digest));
  });

  it("keeps the key across reloads and forgets it on request", async () => {
    const db = new ProofDb(indexedDB);
    const key = generatePqKey();
    expect(await loadPqKey(db)).toBeNull();
    await savePqKey(key, db);
    expect(Array.from((await loadPqKey(db))!.publicKey)).toEqual(Array.from(key.publicKey));
    await forgetPqKey(db);
    expect(await loadPqKey(db)).toBeNull();
  });
});
