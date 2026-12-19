/** The version of this build. The student app asks for it while it is open, and offers a refresh when it changes. */
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ id: process.env.NEXT_PUBLIC_BUILD_ID ?? "dev" }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
