import { describe, expect, it } from "vitest";
import { decidePortalRoute, homeFor, isAdminPath, isFacultyPath, portalFor } from "./portal-route";

const base = { authReady: true, signedIn: true } as const;

describe("portal routing", () => {
  it("waits for auth before deciding", () => {
    expect(decidePortalRoute({ authReady: false, signedIn: false, pathname: "/admin" })).toEqual({ kind: "loading" });
  });

  it("sends signed-out visitors to the sign-in page", () => {
    expect(decidePortalRoute({ authReady: true, signedIn: false, pathname: "/dashboard" })).toEqual({ kind: "redirect", to: "/login" });
    expect(decidePortalRoute({ authReady: true, signedIn: false, pathname: "/login" })).toEqual({ kind: "login" });
  });

  it("lands each role on its own home after sign-in", () => {
    expect(decidePortalRoute({ ...base, role: "ICT_ADMIN", pathname: "/login" })).toEqual({ kind: "redirect", to: "/admin" });
    expect(decidePortalRoute({ ...base, role: "FACULTY", pathname: "/login" })).toEqual({ kind: "redirect", to: "/dashboard" });
    expect(decidePortalRoute({ ...base, role: undefined, pathname: "/login" })).toEqual({ kind: "redirect", to: "/dashboard" });
  });

  it("keeps admins out of faculty routes", () => {
    for (const pathname of ["/dashboard", "/classes", "/attendance", "/records", "/settings", "/records/abc"]) {
      expect(decidePortalRoute({ ...base, role: "ICT_ADMIN", pathname })).toEqual({ kind: "redirect", to: "/admin" });
    }
    expect(decidePortalRoute({ ...base, role: "ICT_ADMIN", pathname: "/admin/students/21051001" })).toEqual({ kind: "render", portal: "admin" });
  });

  it("shows faculty an unavailable screen on admin routes", () => {
    expect(decidePortalRoute({ ...base, role: "FACULTY", pathname: "/admin" })).toEqual({ kind: "unavailable", home: "/dashboard" });
    expect(decidePortalRoute({ ...base, role: "FACULTY", pathname: "/admin/devices/1" })).toEqual({ kind: "unavailable", home: "/dashboard" });
    expect(decidePortalRoute({ ...base, role: "FACULTY", pathname: "/classes" })).toEqual({ kind: "render", portal: "faculty" });
  });

  it("forces a temporary password change first, in either portal", () => {
    expect(decidePortalRoute({ ...base, role: "ICT_ADMIN", pathname: "/admin", mustChangePassword: true })).toEqual({ kind: "redirect", to: "/settings" });
    expect(decidePortalRoute({ ...base, role: "ICT_ADMIN", pathname: "/settings", mustChangePassword: true })).toEqual({ kind: "render", portal: "admin" });
    expect(decidePortalRoute({ ...base, role: "FACULTY", pathname: "/settings", mustChangePassword: true })).toEqual({ kind: "render", portal: "faculty" });
  });

  it("matches path prefixes on segment boundaries", () => {
    expect(isAdminPath("/administrator")).toBe(false);
    expect(isAdminPath("/admin")).toBe(true);
    expect(isFacultyPath("/classesx")).toBe(false);
    expect(portalFor("ICT_ADMIN")).toBe("admin");
    expect(homeFor("FACULTY")).toBe("/dashboard");
  });
});
