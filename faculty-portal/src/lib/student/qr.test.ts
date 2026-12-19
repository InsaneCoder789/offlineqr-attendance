import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseQrText, qrTiming, QR_SKEW_MS } from "./qr";

const fixture = JSON.parse(readFileSync(new URL("../../../../shared/fixtures/attendance_qr_v1_vector.json", import.meta.url), "utf8"));
const payload = fixture.payload;
const issued = Date.parse(payload.issued_at);
const expires = Date.parse(payload.expires_at);

describe("parseQrText", () => {
  it("accepts the faculty QR payload unchanged", () => {
    const parsed = parseQrText(JSON.stringify(payload));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.payload).toEqual(payload);
  });
  it("rejects other codes in plain words", () => {
    expect(parseQrText("https://example.com")).toEqual({ ok: false, reason: "not_json" });
    expect(parseQrText("[1,2]")).toEqual({ ok: false, reason: "not_attendance" });
    expect(parseQrText(JSON.stringify({ ...payload, epoch: "0" }))).toEqual({ ok: false, reason: "not_attendance" });
    expect(parseQrText(JSON.stringify({ ...payload, session_id: "nope" }))).toEqual({ ok: false, reason: "not_attendance" });
    expect(parseQrText(JSON.stringify({ ...payload, protocol_version: "ATTENDANCE_QR_V9" }))).toEqual({ ok: false, reason: "unsupported" });
    expect(parseQrText("x".repeat(9000))).toEqual({ ok: false, reason: "too_large" });
  });
});

describe("qrTiming (rotating 5 second code)", () => {
  it("is current inside the window and the 2 second skew either side", () => {
    expect(qrTiming(payload, issued)).toBe("current");
    expect(qrTiming(payload, expires + QR_SKEW_MS)).toBe("current");
    expect(qrTiming(payload, issued - QR_SKEW_MS)).toBe("current");
  });
  it("flags codes that are too old or from the future", () => {
    expect(qrTiming(payload, expires + QR_SKEW_MS + 1)).toBe("expired");
    expect(qrTiming(payload, issued - QR_SKEW_MS - 1)).toBe("not_yet");
  });
});
