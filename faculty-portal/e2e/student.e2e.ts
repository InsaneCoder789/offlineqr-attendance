import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { devices, type Browser, type BrowserContext, type Page } from "playwright-core";
import { axeViolations, BASE, launch, newContext, PROFILES, ROUTES, signIn, startServer, stopServer, structure, watch } from "./support";

let browser: Browser;
beforeAll(async () => { await startServer(); browser = await launch(); });
afterAll(async () => { await browser?.close(); stopServer(); });

const TAB: Record<string, string | null> = {
  "/student": "Timetable", "/student/attendance": "Attendance", "/student/attendance/course": "Attendance", "/student/scan": "Scan", "/student/portals": "Portals",
};
const H1: Record<string, RegExp> = {
  "/student": /^Good (morning|afternoon|evening), Asha$/, "/student/attendance": /^Attendance$/, "/student/attendance/course": /^Probability and statistics$/,
  "/student/portals": /^Institution services$/, "/student/profile": /^Profile$/, "/student/settings": /^Attendance device$/, "/student/history": /^Upload queue$/,
  "/student/enrol": /^Set up your passkey$/,
};
const BARE = ["/student/enrol", "/student/profile"];
const pathOf = (route: string) => route.split("?")[0];

describe.each(PROFILES)("every route on $name", (profile) => {
  let context: BrowserContext;
  let page: Page;
  beforeAll(async () => { context = await newContext(browser, profile); page = await context.newPage(); await signIn(page); });
  afterAll(async () => { await context?.close(); });

  it.each(ROUTES)("%s has a sound page structure", async (route) => {
    const issues = watch(page);
    const response = await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
    expect(response?.status()).toBe(200);
    await page.waitForTimeout(250);
    const path = pathOf(route);
    const s = await structure(page);
    const bare = BARE.includes(path);

    expect(s.lang, "html lang").toBe("en");
    expect(s.viewportMeta, "viewport meta").toMatch(/width=device-width/);
    expect(s.title.trim().length, "document title").toBeGreaterThan(3);
    expect(s.main, "one main landmark").toBe(1);
    expect(s.h1, `one visible h1 on ${route}`).toBe(1);
    expect(s.skip, "skip link and its target").toBe(true);
    expect(s.imagesWithoutAlt, "images without alt").toBe(0);
    expect(s.unnamed, "buttons or links with no name").toBe(0);
    if (H1[path]) expect(s.h1Text).toMatch(H1[path]);
    // Heading levels never skip: h1 then h2 then h3.
    for (let i = 1; i < s.headings.length; i += 1) expect(s.headings[i] - s.headings[i - 1], `heading order ${s.headings}`).toBeLessThanOrEqual(1);

    expect(s.overflowX, "horizontal scroll").toBeLessThanOrEqual(0);
    if (process.env.E2E_DEBUG && s.small.length) console.log(`SMALL ${route}: ${s.small.join(" | ")}`);
    expect(s.small.join("; "), "tap targets under 44 px").toBe("");

    if (bare) {
      expect(s.nav, "no dock on set-up pages").toBe(0);
    } else {
      expect(s.nav, "one dock").toBe(1);
      expect(s.tabs).toEqual(["Timetable", "Attendance", "Scan", "Portals"]);
      expect(s.current).toEqual(TAB[path] ? [TAB[path]] : []);
      const vw = profile.viewport.width;
      if (vw >= 896) expect(s.navBox, "side rail").toMatchObject({ x: 0, y: 0, h: profile.viewport.height });
      else expect(s.navBox, "bottom dock").toMatchObject({ x: 0, w: vw, y: profile.viewport.height - s.navBox!.h });
    }

    expect((await axeViolations(page)).join("; "), "accessibility rules").toBe("");
    expect(issues.pageErrors.join("; "), "uncaught errors").toBe("");
    expect(issues.console.filter((m) => !/favicon/.test(m)).join("; "), "console errors").toBe("");
    expect(issues.failed.join("; "), "failed requests").toBe("");
  });
});

describe("route guards", () => {
  const PROTECTED = ["/student", "/student/attendance", "/student/scan", "/student/portals", "/student/profile", "/student/settings", "/student/history"];

  it("sends a signed-out visitor to sign in from every protected route", async () => {
    const context = await newContext(browser, PROFILES[0]);
    const page = await context.newPage();
    for (const route of PROTECTED) {
      await page.goto(`${BASE}${route}`);
      await page.waitForURL(/\/student\/sign-in$/);
      expect((await structure(page)).nav, `${route} shows no dock when signed out`).toBe(0);
    }
    await context.close();
  });

  it("asks a new student to choose a password, and refuses to skip it", async () => {
    const context = await newContext(browser, PROFILES[0]);
    const page = await context.newPage();
    await page.goto(`${BASE}/student/sign-in`);
    await page.getByLabel("Roll number").fill("2105001");
    await page.getByLabel("Password", { exact: true }).fill("demo-pass");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/student\/password$/);
    await page.goto(`${BASE}/student/attendance`);
    await page.waitForURL(/\/student\/(password|sign-in)$/);
    await context.close();
  });

  it("rejects a wrong password with a plain message and stays on the page", async () => {
    const context = await newContext(browser, PROFILES[0]);
    const page = await context.newPage();
    await page.goto(`${BASE}/student/sign-in`);
    await page.getByLabel("Roll number").fill("2105001");
    await page.getByLabel("Password", { exact: true }).fill("wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("alert").filter({ hasText: "not right" }).waitFor();
    expect(page.url()).toMatch(/sign-in$/);
    await context.close();
  });

  it("sends a student without a passkey to set one up", async () => {
    const context = await newContext(browser, PROFILES[0], { credential: false });
    const page = await context.newPage();
    await signIn(page);
    await page.waitForURL(/\/student\/enrol$/);
    expect((await structure(page)).nav).toBe(0);
    await context.close();
  });

  it("nudges an iPhone browser to add the app, and requires it before scanning", async () => {
    const iphone = devices["iPhone 13"];
    const context = await browser.newContext({ ...iphone, serviceWorkers: "allow" });
    await context.addInitScript(() => localStorage.setItem("offlineqr.student.credential", JSON.stringify({ credential_id: "mock-cred-0123456789abcdef", rp_id: location.hostname, label: "This phone", attestation: "NONE", created_at: new Date().toISOString(), status: "ACTIVE" })));
    const page = await context.newPage();
    await signIn(page);
    await page.waitForURL((u) => u.pathname === "/student");
    await page.getByRole("link", { name: "Show me how" }).waitFor();
    await page.goto(`${BASE}/student/scan`);
    await page.waitForURL(/\/student\/install$/);
    await context.close();
  });

  it("shows a calm not-found page for a route that does not exist", async () => {
    const context = await newContext(browser, PROFILES[0]);
    const page = await context.newPage();
    const response = await page.goto(`${BASE}/student/nothing-here`);
    expect(response?.status()).toBe(404);
    expect(await page.getByRole("link").count()).toBeGreaterThan(0);
    await context.close();
  });
});

describe("journeys on a phone", () => {
  let context: BrowserContext;
  let page: Page;
  beforeAll(async () => { context = await newContext(browser, PROFILES[1]); page = await context.newPage(); await signIn(page); });
  afterAll(async () => { await context?.close(); });
  const dock = (name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name });

  it("moves between the four tabs from the dock", async () => {
    for (const [name, path, heading] of [["Attendance", "/student/attendance", "Attendance"], ["Scan", "/student/scan", null], ["Portals", "/student/portals", "Institution services"], ["Timetable", "/student", null]] as const) {
      await dock(name).click();
      await page.waitForURL((u) => u.pathname === path);
      await expect.poll(async () => (await dock(name).getAttribute("aria-current")) ?? "").toBe("page");
      if (heading) await page.getByRole("heading", { level: 1, name: heading }).waitFor();
    }
  });

  it("walks timetable days and comes back to today", async () => {
    await page.getByRole("button", { name: "Next day" }).click();
    await page.getByRole("button", { name: "Back to today" }).waitFor();
    await page.getByRole("button", { name: "Back to today" }).click();
    await page.getByRole("button", { name: /today/ }).waitFor();
    expect(await page.getByRole("button", { name: /today/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("opens a course, filters its log, and goes back", async () => {
    await dock("Attendance").click();
    await page.getByRole("button", { name: "A to Z" }).click();
    const first = await page.getByRole("link").filter({ hasText: "present" }).first().textContent();
    expect(first).toContain("CS3001");
    await page.getByRole("link").filter({ hasText: "Probability and statistics" }).click();
    await page.waitForURL(/attendance\/course\?id=c2/);
    await page.getByRole("button", { name: "Absent" }).click();
    expect(await page.locator("li").getByText("Present", { exact: true }).count()).toBe(0);
    expect(await page.locator("li").getByText("Absent", { exact: true }).count()).toBeGreaterThan(0);
    await page.getByRole("button", { name: "All" }).click();
    await page.getByRole("link", { name: "Back to attendance" }).click();
    await page.waitForURL((u) => u.pathname === "/student/attendance");
  });

  it("reaches the profile from the avatar and its sub-pages from there", async () => {
    await page.getByRole("link", { name: /^Profile,/ }).click();
    await page.waitForURL(/\/student\/profile$/);
    await page.getByRole("link", { name: /Attendance device/ }).click();
    await page.waitForURL(/\/student\/settings$/);
    await page.getByRole("link", { name: "Back to profile" }).click();
    await page.getByRole("link", { name: "Scan history" }).click();
    await page.waitForURL(/\/student\/history$/);
    await page.getByRole("link", { name: "Back to profile" }).click();
    await page.getByRole("link", { name: "Back to timetable" }).click();
    await page.waitForURL((u) => u.pathname === "/student");
  });

  it("explains a portal that is not linked, and opens the about note", async () => {
    await dock("Portals").click();
    await page.getByRole("button", { name: "About services" }).click();
    await page.getByText("OfflineQR does not sign you in").waitFor();
    await page.getByRole("button", { name: /Academic portal/ }).click();
    await page.getByText("is not linked yet").waitFor();
  });

  it("signs out only after a confirmation", async () => {
    await page.getByRole("link", { name: /^Profile,/ }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("button", { name: "Stay signed in" }).click();
    expect(page.url()).toMatch(/profile$/);
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("button", { name: "Yes, sign out" }).click();
    await page.waitForURL(/\/student\/sign-in$/);
  });
});

describe("class-time lock", () => {
  it("locks sign-out while the student's class is live, and explains why", async () => {
    const context = await newContext(browser, PROFILES[1]);
    const page = await context.newPage();
    await signIn(page);
    await page.evaluate(() => localStorage.setItem("offlineqr.mock.classLock", "1"));
    await page.goto(`${BASE}/student/profile`, { waitUntil: "networkidle" });
    await page.getByText("Sign-out is locked during class").waitFor();
    const button = page.getByRole("button", { name: "Sign out after class" });
    expect(await button.isDisabled()).toBe(true);
    expect(await page.getByText("CS3001 Operating systems is in progress").count()).toBe(1);
    expect(await axeViolations(page)).toEqual([]);
    await page.evaluate(() => localStorage.removeItem("offlineqr.mock.classLock"));
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
    await context.close();
  });

  it("refuses to sign in as a different student on a phone registered to someone else", async () => {
    const context = await newContext(browser, PROFILES[1]);
    const page = await context.newPage();
    await page.goto(`${BASE}/student/sign-in`);
    await page.evaluate(() => {
      localStorage.setItem("offlineqr.student.deviceOwner", JSON.stringify({ student_id: "someone-else", credential_id: "cred-of-someone-else" }));
      localStorage.setItem("offlineqr.mock.deviceTaken", "1");
    });
    await page.getByLabel("Roll number").fill("2105001");
    await page.getByLabel("Password", { exact: true }).fill("demo-pass");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("alert").filter({ hasText: "registered to another student" }).waitFor();
    expect(page.url()).toMatch(/sign-in$/);
    await context.close();
  });
});

describe("keyboard and focus", () => {
  it("starts at the skip link, then reaches every dock tab with a visible focus ring", async () => {
    const context = await newContext(browser, PROFILES[3]);
    const page = await context.newPage();
    await signIn(page);
    await page.goto(`${BASE}/student/attendance`, { waitUntil: "networkidle" });
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Skip to content");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(100);
    expect(page.url()).toMatch(/#student-main$/);
    const seen = new Set<string>();
    for (let i = 0; i < 40 && seen.size < 4; i += 1) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        const inNav = !!el?.closest('nav[aria-label="Main"]');
        const style = el ? getComputedStyle(el) : null;
        return { text: el?.textContent?.trim() ?? "", inNav, ring: style ? style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 : false };
      });
      if (info.inNav) { seen.add(info.text); expect(info.ring, `focus ring on ${info.text}`).toBe(true); }
    }
    expect([...seen].sort()).toEqual(["Attendance", "Portals", "Scan", "Timetable"]);
    await context.close();
  });
});

describe("offline use", () => {
  it("keeps every tab working with no network once the app has loaded", async () => {
    const context = await newContext(browser, PROFILES[1]);
    const page = await context.newPage();
    await signIn(page);
    await page.goto(`${BASE}/student`, { waitUntil: "networkidle" });
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    expect(scope).toBe(`${BASE}/student`);
    await page.waitForTimeout(1500); // let the worker finish caching the shell
    await context.setOffline(true);
    for (const [route, heading] of [["/student", /Good/], ["/student/attendance", /^Attendance$/], ["/student/profile", /^Profile$/], ["/student/portals", /Institution services/]] as const) {
      await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 10_000 });
      expect(await page.getByRole("heading", { level: 1 }).first().textContent(), route).toMatch(heading);
    }
    expect(await page.getByRole("button", { name: /Offline/ }).count()).toBeGreaterThan(0);
    await context.setOffline(false);
    await context.close();
  });
});
