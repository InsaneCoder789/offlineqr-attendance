import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { chromium, devices, type Browser, type BrowserContext, type Page } from "playwright-core";

export const PORT = Number(process.env.E2E_PORT ?? 5290);
export const BASE = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;
const DIST = ".next-e2e";

export type Profile = { name: string; viewport: { width: number; height: number }; device?: string; touch: boolean };
/** Small phone, large phone, tablet and desktop: the four widths that change the layout. */
export const PROFILES: Profile[] = [
  { name: "iPhone SE (375 wide)", viewport: { width: 375, height: 667 }, touch: true },
  { name: "Pixel 7 (412 wide)", viewport: { width: 412, height: 915 }, device: "Pixel 7", touch: true },
  { name: "iPad mini (768 wide)", viewport: { width: 768, height: 1024 }, touch: true },
  { name: "Desktop (1280 wide)", viewport: { width: 1280, height: 800 }, touch: false },
];

export const ROUTES = [
  "/student", "/student/attendance", "/student/attendance/course?id=c2", "/student/scan", "/student/portals", "/student/profile",
  "/student/settings", "/student/history", "/student/receipt", "/student/enrol",
];

let server: ChildProcess | null = null;

async function waitFor(url: string, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server did not start at ${url}`);
}

/** Builds the mock-mode app into its own folder (never touches a running dev server) and serves it. */
export async function startServer(): Promise<void> {
  if (process.env.E2E_BASE_URL) return;
  const env = { ...process.env, NEXT_PUBLIC_STUDENT_MOCK: "1", NEXT_DIST_DIR: DIST, NEXT_TELEMETRY_DISABLED: "1" };
  const build = spawnSync("npx", ["next", "build", "--webpack"], { env, encoding: "utf8" });
  if (build.status !== 0) throw new Error(`build failed:\n${build.stdout}\n${build.stderr}`);
  server = spawn("npx", ["next", "start", "--hostname", "127.0.0.1", "--port", String(PORT)], { env, stdio: "ignore" });
  await waitFor(`${BASE}/student/sign-in`, 60_000);
}

export function stopServer(): void { server?.kill("SIGTERM"); server = null; }

export async function launch(): Promise<Browser> {
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch(executablePath ? { executablePath, headless: true } : { channel: "chrome", headless: true });
}

export async function newContext(browser: Browser, profile: Profile, options: { userAgent?: string; credential?: boolean } = {}): Promise<BrowserContext> {
  const base = profile.device ? devices[profile.device] : {};
  const context = await browser.newContext({
    ...base, viewport: profile.viewport, hasTouch: profile.touch, isMobile: profile.touch && profile.viewport.width < 600,
    serviceWorkers: "allow", ...(options.userAgent ? { userAgent: options.userAgent } : {}),
  });
  if (options.credential !== false) {
    await context.addInitScript(() => {
      if (!localStorage.getItem("offlineqr.student.credential")) {
        localStorage.setItem("offlineqr.student.credential", JSON.stringify({ credential_id: "mock-cred-0123456789abcdef", rp_id: location.hostname, label: "This phone", attestation: "NONE", created_at: new Date().toISOString(), status: "ACTIVE" }));
      }
    });
  }
  return context;
}

export async function signIn(page: Page): Promise<void> {
  await page.goto(`${BASE}/student/sign-in`);
  await page.getByLabel("Roll number").fill("2105001");
  await page.getByLabel("Password", { exact: true }).fill("demo-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/student\/password/);
  await page.getByLabel("Temporary password", { exact: true }).fill("demo-pass");
  await page.getByLabel("New password", { exact: true }).fill("new-demo-pass");
  await page.getByLabel("New password again").fill("new-demo-pass");
  await page.getByRole("button", { name: "Save new password" }).click();
  await page.waitForURL((url) => !/\/(password|sign-in)$/.test(url.pathname));
}

export type Issues = { console: string[]; pageErrors: string[]; failed: string[] };
export function watch(page: Page): Issues {
  const issues: Issues = { console: [], pageErrors: [], failed: [] };
  page.on("console", (m) => { if (m.type() === "error") issues.console.push(m.text()); });
  page.on("pageerror", (e) => issues.pageErrors.push(e.message));
  page.on("requestfailed", (r) => { if (!r.url().includes("_next/static/media")) issues.failed.push(`${r.method()} ${r.url()} ${r.failure()?.errorText ?? ""}`); });
  return issues;
}

const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
export async function axeViolations(page: Page): Promise<string[]> {
  return page.evaluate(async (source) => {
    // eslint-disable-next-line no-new-func
    new Function(source)();
    const axe = (window as unknown as { axe: { run: (c: Document, o: unknown) => Promise<{ violations: Array<{ id: string; impact: string; nodes: Array<{ target: string[]; failureSummary?: string }> }> }> } }).axe;
    const result = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } });
    return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id} (${v.impact}): ${n.target.join(" ")}`));
  }, axeSource);
}

/** What the page is made of, read from the page itself. */
export async function structure(page: Page) {
  return page.evaluate(() => {
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const count = (sel: string) => [...document.querySelectorAll(sel)].filter(visible).length;
    const MIN = 44;
    const small: string[] = [];
    document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"]').forEach((el) => {
      if (!visible(el) || el.closest("[aria-hidden='true']") || el.getAttribute("href") === "#student-main") return;
      const r = el.getBoundingClientRect();
      const inline = el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p, li");
      if (inline) return;
      if (r.width < MIN || r.height < MIN) small.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    });
    const nav = document.querySelector('nav[aria-label="Main"]');
    const navBox = nav?.getBoundingClientRect();
    return {
      title: document.title, lang: document.documentElement.lang, viewportMeta: document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "",
      main: count("main"), h1: count("h1"), headings: [...document.querySelectorAll("h1,h2,h3")].filter(visible).map((h) => Number(h.tagName[1])),
      banner: count("header"), nav: count('nav[aria-label="Main"]'), skip: !!document.querySelector('a[href="#student-main"]') && !!document.getElementById("student-main"),
      h1Text: document.querySelector("h1")?.textContent?.trim() ?? "", overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small, current: [...document.querySelectorAll('nav[aria-label="Main"] a[aria-current="page"]')].map((a) => a.textContent?.trim()),
      tabs: [...document.querySelectorAll('nav[aria-label="Main"] a')].map((a) => a.textContent?.trim()),
      navBox: navBox ? { x: Math.round(navBox.x), y: Math.round(navBox.y), w: Math.round(navBox.width), h: Math.round(navBox.height) } : null,
      imagesWithoutAlt: [...document.querySelectorAll("img")].filter((i) => !i.hasAttribute("alt")).length,
      unnamed: [...document.querySelectorAll("button, a[href]")].filter((el) => visible(el) && !(el.getAttribute("aria-label") || el.textContent || "").trim()).length,
    };
  });
}
