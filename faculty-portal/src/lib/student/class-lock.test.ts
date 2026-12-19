import { beforeEach, describe, expect, it } from "vitest";

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(), key: () => null, length: 0,
} as Storage;
(globalThis as unknown as { sessionStorage: Storage }).sessionStorage = globalThis.localStorage;

const session = await import("./session");

describe("class-time lock on the phone", () => {
  beforeEach(() => store.clear());

  it("remembers which student the phone belongs to, even after signing out", () => {
    session.saveDeviceOwner({ student_id: "s1", credential_id: "cred-1" });
    session.saveProfile({ id: "s1", roll_number: "1", display_name: "Asha" });
    session.signOutLocal();
    expect(session.loadProfile()).toBeNull();
    expect(session.loadDeviceOwner()).toEqual({ student_id: "s1", credential_id: "cred-1" });
  });

  it("keeps a lock until the class's scheduled end, then lets it go", () => {
    const end = new Date(Date.now() + 60_000).toISOString();
    session.saveClassLock({ locked: true, course: "CS3001", until: end });
    expect(session.loadClassLock().locked).toBe(true);
    expect(session.loadClassLock(Date.now() + 120_000).locked).toBe(false);
  });

  it("expires a lock with no known end after three hours", () => {
    session.saveClassLock({ locked: true, until: null });
    expect(session.loadClassLock(Date.now() + 2 * 3600_000).locked).toBe(true);
    expect(session.loadClassLock(Date.now() + 4 * 3600_000).locked).toBe(false);
  });

  it("ignores a damaged record", () => {
    store.set("offlineqr.student.deviceOwner", "{not json");
    store.set("offlineqr.student.classLock", "nope");
    expect(session.loadDeviceOwner()).toBeNull();
    expect(session.loadClassLock()).toEqual({ locked: false });
  });
});
