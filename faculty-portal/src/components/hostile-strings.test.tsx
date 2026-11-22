import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Count, NetworkSkeleton, PageHead, Pill, ReconnectingStrip, StateBlock } from "./faculty/FacultyKit";
import * as AdminKit from "./admin/AdminKit";

export const hostile = {
  longName: "Ananya".repeat(34),
  longEmail: `${"very.long.local.part".repeat(8)}@${"subdomain.".repeat(12)}example.edu`,
  rtl: "محمد العلي דוד כהן".repeat(8),
  emoji: "\u{1F9D1}‍\u{1F3EB}\u{1F4DA}✅".repeat(40),
  html: "<script>alert(1)</script>&amp;\"'",
};

const faculty = readFileSync(new URL("./faculty/faculty-silk.module.css", import.meta.url), "utf8");
const admin = readFileSync(new URL("./admin/admin-silk.module.css", import.meta.url), "utf8");

function rule(css: string, selector: string): string {
  const match = css.match(new RegExp(`(^|\\n)${selector.replace(/[.]/g, "\\.")}\\s*\\{([^}]*)\\}`));
  return match ? match[2] : "";
}

describe("hostile strings render without markup breakage", () => {
  for (const [name, value] of Object.entries(hostile)) {
    it(`faculty kit handles ${name}`, () => {
      const html = renderToString(createElement("div", null,
        createElement(PageHead, { title: value, lede: value }),
        createElement(Pill, null, value),
        createElement(Count, { label: value, value, detail: value }),
        createElement(StateBlock, { title: value, text: value }),
      ));
      expect(html).not.toContain("<script>alert");
      expect(html.length).toBeGreaterThan(value.length);
    });
    it(`admin kit handles ${name}`, () => {
      const html = renderToString(createElement("div", null,
        createElement(AdminKit.PageHead, { title: value, lede: value }),
        createElement(AdminKit.Pill, null, value),
        createElement(AdminKit.Fact, { label: value, value }),
        createElement(AdminKit.EmptyState, { title: value, text: value }),
      ));
      expect(html).not.toContain("<script>alert");
    });
  }

  it("long text containers wrap or ellipsize in both stylesheets", () => {
    for (const css of [faculty, admin]) {
      expect(rule(css, ".lede")).toMatch(/overflow-wrap:\s*anywhere/);
      expect(rule(css, ".countLabel")).toMatch(/overflow-wrap:\s*anywhere/);
      expect(rule(css, ".connText")).toMatch(/text-overflow:\s*ellipsis/);
      expect(rule(css, ".connBar")).toMatch(/min-height:\s*2\.75rem/);
    }
    expect(rule(faculty, ".pill")).toMatch(/max-width:\s*100%/);
    expect(rule(faculty, ".brandSub")).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(faculty, ".accountName")).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(admin, ".accountName")).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("connection strip always renders a button/status with the reserved bar class and phase", () => {
    for (const phase of ["online", "checking", "offline"] as const) {
      const html = renderToString(createElement(ReconnectingStrip, { phase, queued: 3, portal: "faculty", onOpen: () => undefined }));
      expect(html).toContain(`data-phase="${phase}"`);
      expect(html).toContain("<button");
    }
    expect(renderToString(createElement(AdminKit.ReconnectingStrip, { phase: "checking", portal: "admin" }))).toContain("Reconnecting");
  });

  it("shimmer is static under prefers-reduced-motion", () => {
    for (const css of [faculty, admin]) {
      const block = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
      expect(block).toMatch(/\.skeleton[^{]*\{\s*animation:\s*none/);
      expect(block).toContain("connChecking::after");
    }
  });

  it("NetworkSkeleton keeps children and flags busy", () => {
    const html = renderToString(createElement(NetworkSkeleton, { busy: true, children: createElement("p", null, "kept data") }));
    expect(html).toContain("kept data");
    expect(html).toContain('data-busy="true"');
  });
});
