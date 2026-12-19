/** Optional room beacon. It never blocks a scan: a slow or missing beacon simply means no token. */

export const BEACON_TIMEOUT_MS = 1500;

/** Lowercase slug of a room name: "C-204 (Block B)" becomes "c-204-block-b". */
export function roomSlug(room: string): string {
  return room.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** `https://beacon-{room}.example.edu:8443/token` with {room} replaced by the room slug. Unset template means no beacon. */
export function beaconUrl(template: string | undefined, room: string | null): string | null {
  if (!template || !room) return null;
  try {
    const slug = roomSlug(room);
    if (!slug) return null;
    const url = template.split("{room}").join(slug);
    return new URL(url).toString();
  } catch { return null; }
}

export async function fetchBeaconToken(
  template: string | undefined,
  room: string | null,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = BEACON_TIMEOUT_MS,
): Promise<string | null> {
  const url = beaconUrl(template, room);
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await Promise.race([
      fetchImpl(url, { signal: controller.signal, cache: "no-store", credentials: "omit" }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("beacon timeout")), timeoutMs + 50)),
    ]);
    if (!response.ok) return null;
    const text = (await response.text()).trim();
    if (!text) return null;
    try {
      const json = JSON.parse(text) as { token?: unknown };
      return typeof json.token === "string" && json.token.length <= 512 ? json.token : null;
    } catch {
      return /^[A-Za-z0-9_\-.=]{8,512}$/.test(text) ? text : null;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
