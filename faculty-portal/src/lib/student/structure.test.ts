/** Structure tests for the student app: no browser needed. They read the source tree and fail when routes, links,
 *  the offline cache list, the navigation, the styles or the copy rules drift apart. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const APP = join(ROOT, "src/app/student");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

function walk(dir: string, accept: (file: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full, accept) : accept(full) ? [full] : [];
  });
}

const pageFiles = walk(APP, (f) => f.endsWith("/page.tsx")).sort();
const routeOf = (file: string) => "/student" + relative(APP, file).replace(/\/?page\.tsx$/, "").replace(/^(?!$)/, "/").replace(/^\/$/, "");
const ROUTES = pageFiles.map(routeOf).map((r) => (r === "/student/" ? "/student" : r));
const componentFiles = walk(join(ROOT, "src/components/student"), (f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"));
const libFiles = walk(join(ROOT, "src/lib/student"), (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith("mock-api.ts"));
const BARE = ["/student/sign-in", "/student/password", "/student/install", "/student/enrol"];

describe("route inventory", () => {
  it("has exactly the routes the product expects", () => {
    expect([...ROUTES].sort()).toEqual([
      "/student", "/student/attendance", "/student/attendance/course", "/student/enrol", "/student/history", "/student/install",
      "/student/password", "/student/portals", "/student/profile", "/student/receipt", "/student/scan", "/student/settings", "/student/sign-in",
    ].sort());
  });

  it("gives every page a default export", () => {
    for (const file of pageFiles) expect(read(relative(ROOT, file)), file).toMatch(/export default function/);
  });

  it("gives every page except the home page its own title", () => {
    const without = pageFiles.filter((f) => routeOf(f) !== "/student" && !/export const metadata/.test(readFileSync(f, "utf8"))).map(routeOf);
    expect(without).toEqual([]);
  });

  it("wraps pages that read the address bar in Suspense", () => {
    for (const file of pageFiles) {
      const page = readFileSync(file, "utf8");
      const componentName = /import \{ (\w+) \} from "@\/components\/student\/(\w+)"/.exec(page)?.[2];
      if (!componentName) continue;
      const usesSearch = /useSearchParams/.test(read(`src/components/student/${componentName}.tsx`));
      if (usesSearch) expect(page, routeOf(file)).toMatch(/<Suspense/);
    }
  });

  it("puts every route under the shared layout with the provider and frame", () => {
    const layout = read("src/app/student/layout.tsx");
    expect(layout).toMatch(/<StudentProvider>/);
    expect(layout).toMatch(/<StudentFrame>/);
    expect(layout).toMatch(/manifest: "\/student-manifest\.json"/);
    expect(layout).toMatch(/robots: \{ index: false/);
  });
});

describe("links", () => {
  const known = new Set(ROUTES);
  const literals = [...componentFiles, ...libFiles].flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return [...text.matchAll(/["'`](\/student(?:\/[a-z-]+)*)(?:[?#"'`])/g)].map((m) => ({ file: relative(ROOT, file), href: m[1] }));
  });

  it("finds the links in the source", () => { expect(literals.length).toBeGreaterThan(15); });

  it("only links to routes that exist", () => {
    const broken = literals.filter(({ href }) => !known.has(href) && !href.endsWith("/")).map((l) => `${l.file} -> ${l.href}`);
    expect([...new Set(broken)]).toEqual([]);
  });

  it("reaches every route from somewhere in the app", () => {
    const linked = new Set(literals.map((l) => l.href));
    const orphans = ROUTES.filter((r) => r !== "/student" && !linked.has(r));
    expect(orphans).toEqual([]);
  });
});

describe("navigation", () => {
  const frame = read("src/components/student/StudentFrame.tsx");
  const nav = [...frame.matchAll(/\{ href: "([^"]+)", label: "([^"]+)"/g)].map((m) => ({ href: m[1], label: m[2] }));

  it("has the same four tabs, in the same order, as the Flutter app", () => {
    const dart = readFileSync(join(ROOT, "../client/lib/features/student_shell/student_home.dart"), "utf8");
    const block = dart.slice(dart.indexOf("const _destinations"), dart.indexOf("class _StudentHomeState"));
    const flutter = [...block.matchAll(/label:\s*'([^']+)'/g)].map((m) => m[1]);
    expect(nav.map((n) => n.label)).toEqual(flutter);
    expect(nav).toHaveLength(4);
  });

  it("points every tab at a real route", () => { for (const tab of nav) expect(ROUTES).toContain(tab.href); });

  it("hides the dock on the sign-in and set-up routes, and those routes exist", () => {
    const declared = /const BARE = \[([^\]]+)\]/.exec(frame)![1].match(/"[^"]+"/g)!.map((x) => x.replace(/"/g, ""));
    expect(declared.sort()).toEqual([...BARE].sort());
    for (const route of BARE) expect(ROUTES).toContain(route);
  });
});

describe("offline cache list", () => {
  const sw = read("public/student-sw.js");
  const cached = JSON.parse(/const ROUTES = (\[[^\]]+\])/.exec(sw)![1]) as string[];

  it("precaches every student route, and nothing that no longer exists", () => {
    expect([...cached].sort()).toEqual([...ROUTES].sort());
  });

  it("is scoped to the student app and registered with that scope", () => {
    expect(sw).toMatch(/Scope: \/student/);
    expect(read("src/components/student/StudentProvider.tsx")).toMatch(/register\("\/student-sw\.js", \{ scope: "\/student"/);
  });
});

describe("install manifest", () => {
  const manifest = JSON.parse(read("public/student-manifest.json"));
  it("starts and stays inside the student app", () => {
    expect(ROUTES).toContain(manifest.start_url);
    expect(manifest.scope).toBe("/student");
    expect(manifest.display).toBe("standalone");
  });
  it("ships every icon it names", () => { for (const icon of manifest.icons) expect(existsSync(join(ROOT, "public", icon.src)), icon.src).toBe(true); });
});

describe("styles", () => {
  const css = read("src/components/student/student.module.css");
  const defined = new Set([...css.matchAll(/\.([A-Za-z][\w-]*)/g)].map((m) => m[1]));

  it("defines every class the student components use", () => {
    const missing: string[] = [];
    for (const file of componentFiles) {
      const text = readFileSync(file, "utf8");
      if (!/student\.module\.css/.test(text)) continue;
      for (const m of text.matchAll(/\bs\.([A-Za-z]\w*)/g)) if (!defined.has(m[1])) missing.push(`${relative(ROOT, file)}: s.${m[1]}`);
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it("respects reduced motion and forced colors", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
    expect(css).toMatch(/forced-colors: active/);
  });

  it("keeps the nav clear of the iPhone home bar", () => { expect(css).toMatch(/\.nav \{[^}]*env\(safe-area-inset-bottom\)/); });
});

describe("copy rules", () => {
  const sources = [...componentFiles].map((f) => ({ file: relative(ROOT, f), text: readFileSync(f, "utf8") }));
  it("has no middle dots or arrows in the words people read", () => {
    const hits = sources.flatMap(({ file, text }) => (text.match(/[·→←⟶—]/g) ? [file] : []));
    expect(hits).toEqual([]);
  });
  it("sets no all-caps labels", () => {
    expect(read("src/components/student/student.module.css")).not.toMatch(/text-transform:\s*uppercase/);
  });
  it("uses sentence case for headings and buttons", () => {
    const shouting = sources.flatMap(({ file, text }) => [...text.matchAll(/>([A-Z][A-Z ]{5,})</g)].map((m) => `${file}: ${m[1]}`));
    expect(shouting).toEqual([]);
  });
});
