import type { NextConfig } from "next";

const apiBase = process.env.NEXT_PUBLIC_ATTENDANCE_API_BASE ?? "http://127.0.0.1:8000";
const apiOrigin = new URL(apiBase).origin;
const websocketOrigin = apiOrigin.replace(/^http/, "ws");
// The optional room beacon is fetched from the browser, so its origin has to be allowed to connect.
const beaconOrigin = (() => {
  try {
    const template = process.env.NEXT_PUBLIC_BEACON_URL_TEMPLATE;
    return template ? new URL(template.replace("{room}", "room")).origin : "";
  } catch {
    return "";
  }
})();
const developmentConnections = "http://localhost:8000 ws://localhost:8000 http://127.0.0.1:8000 ws://127.0.0.1:8000";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Always defined, so unset builds fold the development fake of the student API out of the bundle.
  env: {
    NEXT_PUBLIC_STUDENT_MOCK: process.env.NEXT_PUBLIC_STUDENT_MOCK ?? "0",
    // Set per build by the deploy script, so an open app can tell when a newer build is live.
    NEXT_PUBLIC_BUILD_ID: process.env.NEXT_PUBLIC_BUILD_ID ?? "dev",
  },
  devIndicators: false,
  outputFileTracingIncludes: { "/api/proposals": ["./server-assets/commercial/*"] },
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "camera=(self), geolocation=(), microphone=(), publickey-credentials-get=(self), publickey-credentials-create=(self)" },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "img-src 'self' data: blob:",
              "style-src 'self' 'unsafe-inline'",
              `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
              `connect-src 'self' ${apiOrigin} ${websocketOrigin}${beaconOrigin ? ` ${beaconOrigin}` : ""}${process.env.NODE_ENV === "development" ? ` ${developmentConnections}` : ""}`,
              "worker-src 'self' blob:",
              "media-src 'self' blob:",
              "manifest-src 'self'",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "object-src 'none'",
            ].join("; "),
          },
        ],
      },
      // Student web app: the worker must never be served stale, and it may control only /student.
      {
        source: "/student-sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/student" },
          { key: "Content-Type", value: "text/javascript; charset=utf-8" },
        ],
      },
      { source: "/student-manifest.json", headers: [{ key: "Content-Type", value: "application/manifest+json" }, { key: "Cache-Control", value: "no-cache" }] },
    ];
  },
};

export default nextConfig;
