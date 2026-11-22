/**
 * Role-based portal routing. Pure so it can be unit tested and shared by the
 * workspace shell: the signed-in account's `access_role` decides which portal
 * (faculty or ICT admin) a path renders in.
 */
export type AccessRole = "FACULTY" | "ICT_ADMIN";
export type Portal = "faculty" | "admin";

export const FACULTY_ROUTES = ["/dashboard", "/classes", "/attendance", "/records", "/settings"] as const;

export type RouteInput = {
  authReady: boolean;
  signedIn: boolean;
  role?: AccessRole | null;
  pathname: string;
  mustChangePassword?: boolean;
};

export type RouteDecision =
  | { kind: "loading" }
  | { kind: "login" }
  | { kind: "redirect"; to: string }
  | { kind: "render"; portal: Portal }
  /** A faculty account opened an admin-only page. */
  | { kind: "unavailable"; home: string };

export function portalFor(role?: AccessRole | null): Portal {
  return role === "ICT_ADMIN" ? "admin" : "faculty";
}

export function homeFor(role?: AccessRole | null): string {
  return portalFor(role) === "admin" ? "/admin" : "/dashboard";
}

function matches(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

export function isAdminPath(pathname: string): boolean {
  return matches(pathname, "/admin");
}

export function isFacultyPath(pathname: string): boolean {
  return FACULTY_ROUTES.some((route) => matches(pathname, route));
}

export function decidePortalRoute({ authReady, signedIn, role, pathname, mustChangePassword = false }: RouteInput): RouteDecision {
  if (!authReady) return { kind: "loading" };
  if (!signedIn) return pathname === "/login" ? { kind: "login" } : { kind: "redirect", to: "/login" };
  const portal = portalFor(role);
  const home = homeFor(role);
  // A temporary password must be replaced before anything else, in either portal.
  if (mustChangePassword) return pathname === "/settings" ? { kind: "render", portal } : { kind: "redirect", to: "/settings" };
  if (pathname === "/login" || pathname === "/") return { kind: "redirect", to: home };
  if (portal === "admin") return isFacultyPath(pathname) ? { kind: "redirect", to: "/admin" } : { kind: "render", portal };
  return isAdminPath(pathname) ? { kind: "unavailable", home } : { kind: "render", portal };
}
