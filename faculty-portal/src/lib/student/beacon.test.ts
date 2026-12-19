import { describe, expect, it } from "vitest";
import { beaconUrl, fetchBeaconToken, roomSlug } from "./beacon";

const T = "https://beacon-{room}.example.edu:8443/token";
describe("beacon", () => {
  it("slugs room names", () => { expect(roomSlug("C-204 (Block B)")).toBe("c-204-block-b"); expect(beaconUrl(T, "C-204")).toBe("https://beacon-c-204.example.edu:8443/token"); });
  it("is skipped silently without a template or room", async () => {
    expect(await fetchBeaconToken(undefined, "C-204")).toBeNull();
    expect(await fetchBeaconToken(T, null)).toBeNull();
  });
  it("returns the token from JSON", async () => {
    const f = (async () => new Response(JSON.stringify({ token: "abcdef123456", valid_until: "x" }))) as unknown as typeof fetch;
    expect(await fetchBeaconToken(T, "C-204", f)).toBe("abcdef123456");
  });
  it("gives up after the timeout and on errors, never throwing", async () => {
    const slow = ((_u: string, init: RequestInit) => new Promise((_, rej) => init.signal!.addEventListener("abort", () => rej(new Error("abort"))))) as unknown as typeof fetch;
    const t0 = Date.now();
    expect(await fetchBeaconToken(T, "C-204", slow, 50)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(500);
    expect(await fetchBeaconToken(T, "C-204", (async () => { throw new Error("x"); }) as unknown as typeof fetch)).toBeNull();
  });
});
