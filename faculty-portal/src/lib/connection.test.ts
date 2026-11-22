import { describe, expect, it } from "vitest";
import { CHECKING_WINDOW_MS, connectionReducer, initialConnection, type ConnectionState } from "./connection";

const step = (s: ConnectionState, type: Parameters<typeof connectionReducer>[1]["type"], now: number) => connectionReducer(s, { type, now });

describe("connection phase", () => {
  it("goes online to checking to offline after the window, and recovers", () => {
    let s = step(initialConnection, "request-failed", 1000);
    expect(s.phase).toBe("checking");
    s = step(s, "tick", 1000 + CHECKING_WINDOW_MS - 1);
    expect(s.phase).toBe("checking");
    s = step(s, "tick", 1000 + CHECKING_WINDOW_MS);
    expect(s.phase).toBe("offline");
    s = step(s, "request-ok", 99999);
    expect(s.phase).toBe("online");
  });
  it("a successful request cancels checking; repeated failures do not extend it", () => {
    let s = step(initialConnection, "request-slow", 0);
    s = step(s, "request-failed", 5000);
    expect(s.since).toBe(0);
    expect(step(s, "request-ok", 5100).phase).toBe("online");
  });
});
