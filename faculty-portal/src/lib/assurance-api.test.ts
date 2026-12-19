import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssuranceApiError, assuranceApi } from "./assurance-api";

type Call = { url: string; init: RequestInit };

/** A mock of the backend contract: records calls and answers from a table keyed by "METHOD path". */
function mockBackend(routes: Record<string, { status?: number; body?: unknown; headers?: Record<string, string> }>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    const route = routes[`${init.method ?? "GET"} ${path}`];
    if (!route) return new Response(JSON.stringify({ error: { message: `no mock for ${path}` } }), { status: 404 });
    return new Response(route.body === undefined ? null : JSON.stringify(route.body), { status: route.status ?? 200, headers: route.headers });
  }));
  return calls;
}

describe("assurance api client", () => {
  beforeEach(() => vi.stubGlobal("document", { cookie: "a=1; offlineqr_faculty_csrf=tok%2B1" }));
  afterEach(() => vi.unstubAllGlobals());

  it("reads the policy with the cookie and no csrf header", async () => {
    const policy = { default: { min_ok: 50, min_high: 70, require_kinds: [] }, courses: [] };
    const calls = mockBackend({ "GET /api/v1/admin/assurance/policy?limit=200": { body: policy }, "GET /api/v1/admin/assurance/policy?q=CS+20&limit=50": { body: policy }, "DELETE /api/v1/admin/assurance/policy/c1": { body: { course_offering_id: "c1", removed: true } } });
    await assuranceApi.policy("CS 20", 50);
    await expect(assuranceApi.removePolicyOverride("c1")).resolves.toMatchObject({ removed: true });
    expect((calls[1].init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("tok+1");
    calls.length = 0;
    await assuranceApi.policy();
    await expect(assuranceApi.policy()).resolves.toEqual(policy);
    expect(calls[0].init.credentials).toBe("include");
    expect((calls[0].init.headers as Record<string, string>)["X-CSRF-Token"]).toBeUndefined();
  });

  it("sends the csrf token and body when saving a policy", async () => {
    const calls = mockBackend({ "PUT /api/v1/admin/assurance/policy": { body: {} } });
    await assuranceApi.savePolicy({ course_offering_id: null, min_ok: 40, min_high: 80, require_kinds: ["PASSKEY_UV"] });
    expect((calls[0].init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("tok+1");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ course_offering_id: null, min_ok: 40, min_high: 80, require_kinds: ["PASSKEY_UV"] });
  });

  it("normalizes the summary and passes the range", async () => {
    const calls = mockBackend({ "GET /api/v1/admin/assurance/summary?days=30": { body: { levels: { HIGH: 4, OK: 1, REVIEW: 0 }, by_kind: [], daily: [], open_reviews: 2, open_anomalies: 1 } } });
    const summary = await assuranceApi.summary(30);
    expect(summary.levels.HIGH).toBe(4);
    expect(summary.open_reviews).toBe(2);
    expect(calls).toHaveLength(1);
  });

  it("encodes path segments", async () => {
    const calls = mockBackend({
      "PUT /api/v1/admin/presence/access-points/3c%3A22%3Afb%3A10%3Aa4%3A9e": { body: {} },
      "POST /api/v1/admin/presence/rooms/B%2F204/beacon-key": { body: { room: "B/204", beacon_key_id: "k1", beacon_key_b64url: "abc" } },
      "DELETE /api/v1/admin/presence/access-points/3c%3A22%3Afb%3A10%3Aa4%3A9e": { status: 204 },
    });
    await assuranceApi.saveAccessPoint("3c:22:fb:10:a4:9e", { room: "B-204" });
    await expect(assuranceApi.rotateBeaconKey("B/204")).resolves.toMatchObject({ beacon_key_b64url: "abc" });
    await expect(assuranceApi.deleteAccessPoint("3c:22:fb:10:a4:9e")).resolves.toBeUndefined();
    expect(calls).toHaveLength(3);
  });

  it("posts faculty review decisions and spot checks", async () => {
    const calls = mockBackend({
      "POST /api/v1/faculty/attendance-sessions/s1/review/st1": { body: {} },
      "POST /api/v1/faculty/attendance-sessions/s1/spot-check": { body: { spot_check_id: "c1", selected: 6, expires_at: "2026-12-12T10:05:00Z" } },
    });
    await assuranceApi.decideReview("s1", "st1", "REJECT", "Not in room");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ decision: "REJECT", note: "Not in room" });
    await expect(assuranceApi.startSpotCheck("s1", 10)).resolves.toMatchObject({ selected: 6 });
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ percent: 10 });
  });

  it("lists and decides passkey replacements, and revokes a passkey", async () => {
    const calls = mockBackend({
      "GET /api/v1/admin/web/passkey-replacements": { body: [{ id: "r1", student_id: "s", roll_number: "1", display_name: "A", reason: "Lost phone", status: "PENDING", requested_at: "2026-12-12T10:00:00Z", replaces_device: false, replaces_passkey: true }] },
      "POST /api/v1/admin/web/passkey-replacements/r1/approve": { body: { request_id: "r1", status: "APPROVED" } },
      "POST /api/v1/admin/web/passkey-replacements/r1/reject": { body: { request_id: "r1", status: "REJECTED" } },
      "POST /api/v1/admin/web/passkeys/c1/revoke": { body: { id: "c1", status: "REVOKED" } },
    });
    await expect(assuranceApi.passkeyReplacements()).resolves.toHaveLength(1);
    await assuranceApi.decidePasskeyReplacement("r1", "approve", "Checked ID");
    await assuranceApi.decidePasskeyReplacement("r1", "reject", "Not the student");
    await assuranceApi.revokePasskey("c1", "Lost phone");
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ note: "Checked ID" });
    expect((calls[3].init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("tok+1");
  });

  it("turns a 403 into a forbidden error the admin states recognise", async () => {
    mockBackend({ "GET /api/v1/admin/assurance/anomalies?state=open": { status: 403, body: { error: { message: "ICT administrator required" } } } });
    const failure = await assuranceApi.anomalies().catch((error) => error);
    expect(failure).toBeInstanceOf(AssuranceApiError);
    expect(failure.status).toBe(403);
    expect(failure.message).toMatch(/forbidden/i);
  });

  it("surfaces server messages and falls back to the status", async () => {
    mockBackend({ "GET /api/v1/admin/presence/rooms": { status: 500, body: { error: { message: "Database unavailable" } } }, "GET /api/v1/admin/presence/access-points": { status: 502 } });
    await expect(assuranceApi.rooms()).rejects.toThrow("Database unavailable");
    await expect(assuranceApi.accessPoints()).rejects.toThrow("(502)");
  });

  it("refuses a stale service-worker copy", async () => {
    mockBackend({ "GET /api/v1/admin/assurance/policy?limit=200": { body: {}, headers: { "X-OQR-Stale": "1" } } });
    await expect(assuranceApi.policy()).rejects.toBeInstanceOf(TypeError);
  });
});
