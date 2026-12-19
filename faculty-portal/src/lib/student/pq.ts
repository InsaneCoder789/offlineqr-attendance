/** Post-quantum signing on the phone (ML-DSA-65, FIPS 204), used next to the passkey.
 *  The passkey proves the right person unlocked the right phone. This second key keeps the record trustworthy
 *  even if today's elliptic-curve signatures are broken by a quantum computer later. The server needs both. */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { base64UrlToBytes, bytesToBase64Url } from "./encoding";
import { ProofDb } from "./storage";
import type { AssertionParts } from "./types";

export const PQ_ALGORITHM = "ML-DSA-65";
const KEY_NAME = "pq.mldsa65";
const te = new TextEncoder();
const CONTEXT_PROOF = te.encode("OFFLINEQR_PQ_PROOF_V2");
const CONTEXT_ENROL = te.encode("OFFLINEQR_PQ_ENROL_V2");

export type PqKeyPair = { publicKey: Uint8Array; secretKey: Uint8Array };

export function generatePqKey(): PqKeyPair {
  const pair = ml_dsa65.keygen();
  return { publicKey: pair.publicKey, secretKey: pair.secretKey };
}

async function sha384(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-384", bytes as BufferSource));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** Proves at enrolment that this phone holds the private key that goes with the public key it is registering. */
export function enrolSignature(key: PqKeyPair, registrationChallengeB64: string, credentialId: string): string {
  const message = concat(base64UrlToBytes(registrationChallengeB64), new Uint8Array([0]), te.encode(credentialId));
  return bytesToBase64Url(ml_dsa65.sign(message, key.secretKey, { context: CONTEXT_ENROL }));
}

/** The message is the derived challenge plus a hash of the passkey signature, so the two signatures stay paired. */
export async function proofMessage(challenge: Uint8Array, assertion: Pick<AssertionParts, "signature">): Promise<Uint8Array> {
  return concat(challenge, await sha384(base64UrlToBytes(assertion.signature)));
}

export async function signProof(key: PqKeyPair, challenge: Uint8Array, assertion: Pick<AssertionParts, "signature">): Promise<string> {
  return bytesToBase64Url(ml_dsa65.sign(await proofMessage(challenge, assertion), key.secretKey, { context: CONTEXT_PROOF }));
}

export function verifyProof(publicKey: Uint8Array, signatureB64: string, message: Uint8Array): boolean {
  try { return ml_dsa65.verify(base64UrlToBytes(signatureB64), message, publicKey, { context: CONTEXT_PROOF }); } catch { return false; }
}

// --- storage ------------------------------------------------------------------------------------------------

let shared: ProofDb | null = null;
function db(): ProofDb { return (shared ??= new ProofDb()); }

export async function loadPqKey(store: ProofDb = db()): Promise<PqKeyPair | null> {
  const saved = await store.kvGet<PqKeyPair>(KEY_NAME);
  return saved && saved.publicKey instanceof Uint8Array && saved.secretKey instanceof Uint8Array ? saved : null;
}

export async function savePqKey(key: PqKeyPair, store: ProofDb = db()): Promise<void> { await store.kvPut(KEY_NAME, key); }
export async function forgetPqKey(store: ProofDb = db()): Promise<void> { await store.kvDelete(KEY_NAME); }

/** Signs a scan when this phone has a post-quantum key. Returns null when it has none, never throws. */
export async function signWithStoredKey(challenge: Uint8Array, assertion: AssertionParts): Promise<string | null> {
  try {
    const key = await loadPqKey();
    return key ? await signProof(key, challenge, assertion) : null;
  } catch { return null; }
}
