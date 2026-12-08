import { describe, expect, it } from "vitest";
import { guides, signIn } from "./page-guides";

describe("page guides", () => {
  it("draws exactly one map region per section", () => {
    for (const guide of [signIn, ...guides]) expect(guide.layout, guide.id).toHaveLength(guide.sections.length);
  });
});
