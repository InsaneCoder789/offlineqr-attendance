import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bytesToHex, bytesToBase64Url } from "./encoding";
import { canonicalJson, challengeMessage, deriveChallenge, WEB_PROOF_PREFIX } from "./protocol";

const fixture = JSON.parse(readFileSync(new URL("../../../../shared/fixtures/attendance_qr_v1_vector.json", import.meta.url), "utf8"));
const STUDENT = "20000000-0000-4000-8000-000000000042";
const CAPTURED = "2026-08-18T10:00:02.250Z";
const PROOF = "b1f7c3de-5a6e-4f10-9c33-0a1b2c3d4e5f";

// Vectors computed with the reference Python (json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False)) and
// recorded in docs/web-presence/PROTOCOL.md.
describe("canonical_json", () => {
  it("matches the reference output for the real QR fixture", () => {
    const expected = '{"challenge":"challenge-001","epoch":0,"expires_at":"2026-08-18T10:00:05.000Z","issued_at":"2026-08-18T10:00:00.000Z","key_id":"session:80000000-0000-4000-8000-000000000099","protocol_version":"ATTENDANCE_QR_V1","session_authorization":{"authorization_id":"aaaaaaaa-0000-4000-8000-000000000001","course_offering_id":"60000000-0000-4000-8000-000000000001","faculty_id":"40000000-0000-4000-8000-000000000001","key_id":"session:80000000-0000-4000-8000-000000000099","protocol_version":"SESSION_AUTHORIZATION_V1","server_signature":"fvBspvHsyht4FIhGjRihCR7VrnY_M2vgycl8TmGhcJDcNlUNS05sjSaTfHjAEnXhFuKzx7qXUKAmSxvrnvRNBQ","session_id":"80000000-0000-4000-8000-000000000099","session_public_key":"_RckOFqgx1tk-3jNYC-h2ZH96_drE8WO1wLqyDXp9hg","valid_from":"2026-08-18T09:45:00.000Z","valid_until":"2026-08-18T11:15:00.000Z"},"session_id":"80000000-0000-4000-8000-000000000099","signature":"dGB1_5vF2aJCelaJPIbYet2-djwpsZeUm3vhkH8IxclA2HQEI75rvFGV4FlzPoG5IHChVgp70b6u1wOW-_JcBg"}';
    expect(canonicalJson(fixture.payload)).toBe(expected);
  });
  it("sorts by code point, not UTF-16 unit, and keeps non-ASCII as is", () => {
    const value = { b: 1, a: "é😀", c: { z: [1, 2], y: null }, "😀k": true, "￿k": false };
    expect(canonicalJson(value)).toBe('{"a":"é😀","b":1,"c":{"y":null,"z":[1,2]},"￿k":false,"😀k":true}');
  });
  it("rejects floats", () => {
    expect(() => canonicalJson({ x: 1.5 })).toThrow();
  });
  it("ignores key order of the input", () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
  });
});

describe("challenge derivation", () => {
  it("joins the parts with single zero bytes", () => {
    const message = challengeMessage({ qrPayload: { a: 1 }, studentId: "s", capturedAt: "t", proofId: "p" });
    expect(new TextDecoder().decode(message)).toBe(`${WEB_PROOF_PREFIX}\u0000{"a":1}\u0000s\u0000t\u0000p`);
  });
  it("matches the fixed vector for the QR fixture", async () => {
    const digest = await deriveChallenge({ qrPayload: fixture.payload, studentId: STUDENT, capturedAt: CAPTURED, proofId: PROOF });
    expect(bytesToHex(digest)).toBe("417c58ebc3de16f2dac4f0257dd5c70d3d42f13c6fdf89deb64b9b6f29793ae032f33be98ae1dfb04df94170b63e436a");
    expect(bytesToBase64Url(digest)).toBe("QXxY68PeFvLaxPAlfdXHDT1C8Txv34netkubbyl5OuAy8zvpiuHfsE35QXC2PkNq");
  });
  it("matches the fixed vector for the unicode payload", async () => {
    const digest = await deriveChallenge({ qrPayload: { b: 1, a: "é😀", c: { z: [1, 2], y: null }, "😀k": true, "￿k": false }, studentId: STUDENT, capturedAt: CAPTURED, proofId: PROOF });
    expect(bytesToHex(digest)).toBe("14b5945c0dcf3f978507f13679d7d111f24f4321734a20b197a59ccc2b5f64956fd6e1de27f97ac1a8f8ba0679fcaadf");
  });
  it("changes when any input changes", async () => {
    const base = { qrPayload: fixture.payload, studentId: STUDENT, capturedAt: CAPTURED, proofId: PROOF };
    const reference = bytesToHex(await deriveChallenge(base));
    for (const changed of [{ studentId: "x" }, { capturedAt: "2026-08-18T10:00:02.251Z" }, { proofId: "x" }, { qrPayload: { ...fixture.payload, epoch: 1 } }]) {
      expect(bytesToHex(await deriveChallenge({ ...base, ...changed }))).not.toBe(reference);
    }
  });
});
