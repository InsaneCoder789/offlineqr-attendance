import { describe, expect, it } from "vitest";
import { backoffDelay, classifyFlushFailure, dueItems, enqueue, flushQueue, makeItem, markFailure, packageStatus, timeAgo, type QueueItem } from "./offline-queue";

const base = { courseOfferingId: "c1", sessionId: "s1", label: "Maths", createdAt: 1 } as const;
const close = (now = 0) => makeItem({ ...base, kind: "close" }, now);

describe("offline queue", () => {
  it("backs off exponentially with a cap", () => {
    expect([1, 2, 3, 4].map(backoffDelay)).toEqual([2000, 4000, 8000, 16000]);
    expect(backoffDelay(20)).toBe(60000);
  });
  it("replaces an identical action instead of duplicating", () => {
    expect(enqueue(enqueue([], close()), close())).toHaveLength(1);
  });
  it("only sends items whose backoff elapsed unless forced", () => {
    const failed = markFailure([close()], "close:s1", { outcome: "retry", message: "x" }, 1000);
    expect(dueItems(failed, 1500)).toHaveLength(0);
    expect(dueItems(failed, 3001)).toHaveLength(1);
    expect(dueItems(failed, 1500, true)).toHaveLength(1);
  });
  it("treats an already-closed session as success for close, conflict for attest", () => {
    expect(classifyFlushFailure("close", 409, "").outcome).toBe("drop-ok");
    expect(classifyFlushFailure("attest", 409, "").outcome).toBe("conflict");
    expect(classifyFlushFailure("close", null, "").outcome).toBe("retry");
    expect(classifyFlushFailure("start", 503, "").outcome).toBe("retry");
  });
  it("flushes in start, close, attest order and stops on network failure", async () => {
    const queue: QueueItem[] = [
      makeItem({ ...base, kind: "attest", studentId: "a", createdAt: 1 }, 0),
      makeItem({ ...base, kind: "close", createdAt: 2 }, 0),
      makeItem({ ...base, kind: "start", createdAt: 3 }, 0),
    ];
    const sent: string[] = [];
    const done = await flushQueue(queue, 10, async (item) => { sent.push(item.kind); }, () => ({ outcome: "retry", message: "" }));
    expect(sent).toEqual(["start", "close", "attest"]);
    expect(done.queue).toHaveLength(0);
    const failing = await flushQueue(queue, 10, async () => { throw new Error("net"); }, () => ({ outcome: "retry", message: "net" }));
    expect(failing.reports).toHaveLength(1);
    expect(failing.queue.every((item) => item.nextAttemptAt >= 10 || item.state === "queued")).toBe(true);
    expect(failing.queue.find((item) => item.kind === "start")?.state).toBe("failed");
  });
  it("keeps conflicts visible and never auto-retries them", async () => {
    const queue = [makeItem({ ...base, kind: "attest", studentId: "a" }, 0)];
    const out = await flushQueue(queue, 5, async () => { throw new Error("409"); }, (item) => classifyFlushFailure(item.kind, 409, ""));
    expect(out.queue[0].state).toBe("conflict");
    expect(dueItems(out.queue, 1e9)).toHaveLength(0);
  });
  it("reports package readiness and relative time", () => {
    const prepared = [{ course_offering_id: "c1", authorization: { valid_until: "2030-01-01T00:00:00Z", session_private_key: "k" } }];
    expect(packageStatus(prepared, "c1", Date.parse("2026-01-01")).ready).toBe(true);
    expect(packageStatus(prepared, "c2", 0).ready).toBe(false);
    expect(packageStatus([{ ...prepared[0], closed_at: "2026-01-01T00:00:00Z" }], "c1", Date.parse("2026-01-01")).ready).toBe(false);
    expect(packageStatus(prepared, "c1", Date.parse("2031-01-01")).ready).toBe(false);
    expect(timeAgo(null, 5)).toBe("never");
    expect(timeAgo(1000, 121_000)).toBe("2 minutes ago");
  });
});
