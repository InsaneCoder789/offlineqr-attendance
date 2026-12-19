/** What this browser can do, and whether it is the right place to enrol. */

export type Platform = {
  ios: boolean;
  android: boolean;
  standalone: boolean;
  secureContext: boolean;
  hasCamera: boolean;
  hasWebAuthn: boolean;
  hasServiceWorker: boolean;
  hasIndexedDb: boolean;
};

export function detectPlatform(win: Window | undefined = typeof window === "undefined" ? undefined : window): Platform {
  if (!win) return { ios: false, android: false, standalone: false, secureContext: false, hasCamera: false, hasWebAuthn: false, hasServiceWorker: false, hasIndexedDb: false };
  const ua = win.navigator.userAgent;
  const ipadDesktop = win.navigator.platform === "MacIntel" && win.navigator.maxTouchPoints > 1;
  const nav = win.navigator as Navigator & { standalone?: boolean };
  return {
    ios: /iPhone|iPad|iPod/.test(ua) || ipadDesktop,
    android: /Android/.test(ua),
    standalone: nav.standalone === true || win.matchMedia?.("(display-mode: standalone)").matches === true,
    secureContext: win.isSecureContext,
    hasCamera: !!win.navigator.mediaDevices?.getUserMedia,
    hasWebAuthn: "PublicKeyCredential" in win,
    hasServiceWorker: "serviceWorker" in win.navigator,
    hasIndexedDb: typeof win.indexedDB !== "undefined",
  };
}

/** iPhone Safari only keeps saved scans dependably when the app is added to the Home Screen. */
export function needsHomeScreenInstall(platform: Platform): boolean {
  return platform.ios && !platform.standalone;
}

/** Android can use the app from the browser, so installing is only suggested there; iPhone requires it. */
export function suggestHomeScreenInstall(platform: Platform): boolean {
  return (platform.ios || platform.android) && !platform.standalone;
}

export type StorageHealth = { persisted: boolean | null; usageBytes: number | null; quotaBytes: number | null };

export async function requestPersistence(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted?.()) return true;
    return await navigator.storage.persist();
  } catch { return null; }
}

export async function storageHealth(): Promise<StorageHealth> {
  try {
    const persisted = (await navigator.storage?.persisted?.()) ?? null;
    const estimate = await navigator.storage?.estimate?.();
    return { persisted, usageBytes: estimate?.usage ?? null, quotaBytes: estimate?.quota ?? null };
  } catch { return { persisted: null, usageBytes: null, quotaBytes: null }; }
}
