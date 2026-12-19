"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { haptic } from "@/lib/student/haptics";
import { API_BASE, api, transport, type LoginResult, type PendingSpotCheck } from "@/lib/student/api";
import type { Bootstrap } from "@/lib/student/classes";
import { Outbox, type OutboxHealth } from "@/lib/student/outbox";
import { detectPlatform, requestPersistence, storageHealth, type Platform, type StorageHealth } from "@/lib/student/platform";
import { clearToken, currentToken, loadClassLock, loadCredential, loadDeviceOwner, loadMustChange, loadProfile, saveClassLock, saveCredential, saveDeviceOwner, saveMustChange, saveProfile, saveToken, signOutLocal, type ClassLock } from "@/lib/student/session";
import { HttpError, SyncEngine, type SyncReport } from "@/lib/student/sync";
import type { CredentialInfo, StoredProof, StudentProfile } from "@/lib/student/types";

const BOOTSTRAP_KEY = "offlineqr.student.bootstrap";
const SERVER_DAY_MS = 24 * 60 * 60 * 1000;
const INSTALL_ACK_KEY = "offlineqr.student.installAck";
const EMPTY_PLATFORM: Platform = { ios: false, android: false, standalone: false, secureContext: true, hasCamera: true, hasWebAuthn: true, hasServiceWorker: true, hasIndexedDb: true };

export type SyncStatus = "idle" | "syncing" | "offline" | "sign_in" | "waiting";

type StudentContext = {
  ready: boolean;
  online: boolean;
  platform: Platform;
  profile: StudentProfile | null;
  hasToken: boolean;
  mustChangePassword: boolean;
  proofs: StoredProof[];
  health: OutboxHealth | null;
  storage: StorageHealth | null;
  bootstrap: Bootstrap | null;
  bootstrapAt: number | null;
  credential: CredentialInfo | null;
  credentialChecked: boolean;
  spotChecks: PendingSpotCheck[];
  syncStatus: SyncStatus;
  lastSync: SyncReport | null;
  classLock: ClassLock;
  clockSkewMs: number | null;
  updateReady: boolean;
  /** True once, right after the app is installed to the Home Screen, until the person dismisses it. */
  installNotice: boolean;
  /** A newer build is live on the server while this one is open. */
  newVersion: boolean;
  dismissInstallNotice: () => void;
  outbox: Outbox | null;
  signIn: (roll: string, password: string) => Promise<LoginResult>;
  signOut: () => Promise<void>;
  passwordChanged: () => void;
  refresh: () => Promise<void>;
  syncNow: (force?: boolean) => Promise<SyncReport | null>;
  setCredential: (credential: CredentialInfo | null) => void;
  applyUpdate: () => void;
  token: () => string | null;
};

const Ctx = createContext<StudentContext | null>(null);
export function useStudent(): StudentContext {
  const value = useContext(Ctx);
  if (!value) throw new Error("useStudent must be used inside StudentProvider");
  return value;
}

function readBootstrap(): { data: Bootstrap; at: number } | null {
  try { const raw = localStorage.getItem(BOOTSTRAP_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}

export function StudentProvider({ children }: { children: ReactNode }) {
  const outboxRef = useRef<Outbox | null>(null);
  const engineRef = useRef<SyncEngine | null>(null);
  const wakeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRefresh = useRef(0);
  const waitingWorker = useRef<ServiceWorker | null>(null);

  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(true);
  const [platform, setPlatform] = useState<Platform>(EMPTY_PLATFORM);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [hasToken, setHasToken] = useState(false);
  const [mustChangePassword, setMustChange] = useState(false);
  const [proofs, setProofs] = useState<StoredProof[]>([]);
  const [health, setHealth] = useState<OutboxHealth | null>(null);
  const [storage, setStorage] = useState<StorageHealth | null>(null);
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [bootstrapAt, setBootstrapAt] = useState<number | null>(null);
  const [credential, setCredentialState] = useState<CredentialInfo | null>(null);
  const [classLock, setClassLock] = useState<ClassLock>({ locked: false });
  const [credentialChecked, setCredentialChecked] = useState(false);
  const [spotChecks, setSpotChecks] = useState<PendingSpotCheck[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("idle");
  const [lastSync, setLastSync] = useState<SyncReport | null>(null);
  const [clockSkewMs, setClockSkew] = useState<number | null>(null);
  const [updateReady, setUpdateReady] = useState(false);
  const [installNotice, setInstallNotice] = useState(false);
  const [newVersion, setNewVersion] = useState(false);

  const reloadProofs = useCallback(async () => {
    const outbox = outboxRef.current;
    if (outbox) setProofs(await outbox.list());
  }, []);

  const scheduleWake = useCallback(async () => {
    if (wakeRef.current) clearTimeout(wakeRef.current);
    const wait = await engineRef.current?.nextWakeMs();
    if (wait == null) { setSyncStatus((s) => (s === "waiting" ? "idle" : s)); return; }
    wakeRef.current = setTimeout(() => { void syncNowRef.current(false); }, Math.min(wait, 5 * 60_000));
  }, []);

  // Some browsers (the iOS Simulator, some VPNs) report "offline" while the network works. A real request to the
  // server is the better test, so it can overrule the browser's flag.
  const reachableRef = useRef(false);
  const syncNowRef = useRef<(force?: boolean, keepalive?: boolean) => Promise<SyncReport | null>>(async () => null);
  const syncNow = useCallback(async (force = false, keepalive = false) => {
    const engine = engineRef.current;
    if (!engine) return null;
    setSyncStatus("syncing");
    const report = await engine.flush({ force, keepalive });
    setLastSync(report);
    if (report.signInNeeded) { clearToken(); setHasToken(false); }
    const pending = (await outboxRef.current?.list())?.some((p) => p.state === "saved" || p.state === "uploading") ?? false;
    setSyncStatus(report.signInNeeded ? "sign_in" : report.offline ? "offline" : pending ? "waiting" : "idle");
    await reloadProofs();
    void scheduleWake();
    return report;
  }, [reloadProofs, scheduleWake]);
  useEffect(() => { syncNowRef.current = syncNow; }, [syncNow]);
  // A dropped connection can leave the label on "Offline" after the network is back. While the browser says it is
  // online, keep trying quietly so the label recovers by itself.
  useEffect(() => {
    const probe = async () => {
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 6000);
        const response = await fetch(`${API_BASE}/api/v1/health`, { cache: "no-store", credentials: "omit", signal: controller.signal });
        window.clearTimeout(timer);
        if (response.ok) { reachableRef.current = true; setOnline(true); void syncNowRef.current(true); return; }
      } catch { /* Really offline. */ }
      reachableRef.current = false;
    };
    if (syncStatus !== "offline" && online) return;
    void probe();
    const timer = window.setInterval(() => { void probe(); }, 12_000);
    return () => window.clearInterval(timer);
  }, [syncStatus, online]);

  const refresh = useCallback(async () => {
    const token = currentToken();
    if (!token) return;
    lastRefresh.current = Date.now();
    try {
      const { data, serverDate } = await api.bootstrap(token);
      setBootstrap(data);
      setBootstrapAt(Date.now());
      try { localStorage.setItem(BOOTSTRAP_KEY, JSON.stringify({ data, at: Date.now() })); } catch { /* quota */ }
      if (serverDate) { const skew = Date.now() - Date.parse(serverDate); if (Number.isFinite(skew)) setClockSkew(skew); }
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) { clearToken(); setHasToken(false); return; }
    }
    try {
      const current = await api.passkeyCurrent(token);
      const previous = loadCredential();
      setCredentialChecked(true);
      if (current) {
        const info: CredentialInfo = { credential_id: current.credential_id, rp_id: previous?.credential_id === current.credential_id ? previous.rp_id : (process.env.NEXT_PUBLIC_WEBAUTHN_RP_ID ?? null), label: current.label, attestation: current.attestation, created_at: current.created_at, status: current.status };
        saveCredential(info); setCredentialState(info);
        const me = loadProfile();
        if (me && current.status === "ACTIVE") saveDeviceOwner({ student_id: me.id, credential_id: current.credential_id });
      } else if (previous) { saveCredential(null); setCredentialState(null); }
    } catch { /* offline: keep the saved credential */ }
    try { setSpotChecks(await api.pendingSpotChecks(token)); } catch { setSpotChecks([]); }
    try { const lock = await api.classLock(token); saveClassLock(lock); setClassLock(loadClassLock()); } catch { setClassLock(loadClassLock()); }
  }, []);

  // Start up once: open storage, restore anything lost, then try to send whatever is waiting.
  useEffect(() => {
    let cancelled = false;
    const plat = detectPlatform();
    setPlatform(plat);
    // Opened from the Home Screen and not acknowledged yet: confirm the install (iPhone has no install event).
    try { if (plat.standalone && !window.localStorage.getItem(INSTALL_ACK_KEY)) setInstallNotice(true); } catch { /* Storage blocked. */ }
    setOnline(navigator.onLine);
    setProfile(loadProfile());
    setHasToken(currentToken() !== null);
    setMustChange(currentToken() !== null && loadMustChange());
    setCredentialState(loadCredential());
    setClassLock(loadClassLock());
    const cached = readBootstrap();
    if (cached) { setBootstrap(cached.data); setBootstrapAt(cached.at); }
    const outbox = new Outbox();
    outboxRef.current = outbox;
    engineRef.current = new SyncEngine({ outbox, transport, getToken: () => currentToken(), isOnline: () => navigator.onLine || reachableRef.current });
    const unsubscribe = outbox.subscribe(() => { void reloadProofs(); });
    void (async () => {
      const result = await outbox.init();
      if (cancelled) return;
      setHealth(result);
      void requestPersistence().then(() => storageHealth()).then((value) => { if (!cancelled) setStorage(value); });
      await reloadProofs();
      setReady(true);
      await syncNowRef.current(true);
      await refresh();
      await outbox.prune(30 * SERVER_DAY_MS);
    })();

    const onOnline = () => { setOnline(true); void syncNowRef.current(true).then(() => refresh()); };
    const onOffline = () => { setOnline(false); setSyncStatus("offline"); };
    const onWake = () => {
      if (document.visibilityState === "hidden") { void syncNowRef.current(false, true); return; }
      void syncNowRef.current(false);
      if (Date.now() - lastRefresh.current > 5_000) void refresh();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", onWake);
    window.addEventListener("pageshow", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      cancelled = true;
      unsubscribe();
      if (wakeRef.current) clearTimeout(wakeRef.current);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("pageshow", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [refresh, reloadProofs]);

  // Service worker: shell cache, update prompt, and background sync wake-ups.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_STUDENT_SW !== "1") return;
    let reloading = false;
    const onMessage = (event: MessageEvent) => { if (event.data?.type === "sync-proofs") void syncNowRef.current(true); };
    navigator.serviceWorker.addEventListener("message", onMessage);
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloading && waitingWorker.current) { reloading = true; window.location.reload(); } });
    navigator.serviceWorker.register("/student-sw.js", { scope: "/student", updateViaCache: "none" }).then((registration) => {
      const watch = (worker: ServiceWorker | null) => {
        if (!worker) return;
        worker.addEventListener("statechange", () => { if (worker.state === "installed" && navigator.serviceWorker.controller) { waitingWorker.current = worker; setUpdateReady(true); } });
      };
      if (registration.waiting && navigator.serviceWorker.controller) { waitingWorker.current = registration.waiting; setUpdateReady(true); }
      registration.addEventListener("updatefound", () => watch(registration.installing));
      void registration.update().catch(() => undefined);
      navigator.serviceWorker.controller?.postMessage({ type: "refresh-shell" });
    }).catch(() => undefined);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, []);

  // Ask the browser to wake the worker when the network returns, where Background Sync exists.
  useEffect(() => {
    if (!proofs.some((p) => p.state === "saved")) return;
    navigator.serviceWorker?.ready.then((registration) => (registration as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } }).sync?.register("student-proofs")).catch(() => undefined);
  }, [proofs]);

  const signIn = useCallback(async (roll: string, password: string) => {
    const result = await api.login(roll.trim(), password, loadDeviceOwner()?.credential_id ?? null);
    saveToken(result.access_token, result.expires_in);
    const next: StudentProfile = { id: result.id, roll_number: result.roll_number, display_name: result.display_name, institutional_email: result.institutional_email };
    saveProfile(next);
    saveMustChange(result.must_change_password);
    setProfile(next); setHasToken(true); setMustChange(result.must_change_password);
    if (!result.must_change_password) { void refresh(); void syncNowRef.current(true); }
    return result;
  }, [refresh]);

  const passwordChanged = useCallback(() => { saveMustChange(false); setMustChange(false); void refresh(); void syncNowRef.current(true); }, [refresh]);

  const signOut = useCallback(async () => {
    // Class-time lock: the server decides. Offline, the last known lock still holds until the class ends.
    const token = currentToken();
    if (token) {
      try { await api.logout(token); } catch (error) {
        if (error instanceof HttpError && error.status === 423) { saveClassLock({ locked: true, course: undefined, until: null }); setClassLock(loadClassLock()); throw error; }
        if (!(error instanceof HttpError && error.status === 401) && loadClassLock().locked) throw new HttpError(423, "You can sign out after your class ends.", "CLASS_IN_PROGRESS_LOCKED");
      }
    }
    try { navigator.serviceWorker?.controller?.postMessage({ type: "clear-private" }); } catch { /* none */ }
    signOutLocal();
    saveCredential(null);
    try { localStorage.removeItem(BOOTSTRAP_KEY); } catch { /* none */ }
    setProfile(null); setHasToken(false); setBootstrap(null); setCredentialState(null); setCredentialChecked(false); setSpotChecks([]); setMustChange(false); setClassLock({ locked: false });
  }, []);

  const setCredential = useCallback((value: CredentialInfo | null) => {
    saveCredential(value); setCredentialState(value);
    const me = loadProfile();
    if (value && me && value.status === "ACTIVE") saveDeviceOwner({ student_id: me.id, credential_id: value.credential_id });
  }, []);
  const dismissInstallNotice = useCallback(() => {
    setInstallNotice(false);
    try { window.localStorage.setItem(INSTALL_ACK_KEY, "1"); } catch { /* Ignored. */ }
  }, []);
  // Android and desktop Chrome announce the install the moment it happens.
  useEffect(() => {
    const onInstalled = () => { setInstallNotice(true); haptic("success"); };
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, []);
  // While the app is open, ask the server which build is live. If it is not the one running here, offer a refresh.
  useEffect(() => {
    const mine = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";
    if (mine === "dev") return;
    let stopped = false;
    const check = async () => {
      try {
        const response = await fetch("/api/student-version", { cache: "no-store", credentials: "omit" });
        if (!response.ok) return;
        const body = (await response.json()) as { id?: string };
        if (!stopped && body.id && body.id !== mine) setNewVersion(true);
      } catch { /* Offline: check again later. */ }
    };
    void check();
    const timer = window.setInterval(() => { void check(); }, 45_000);
    const onWake = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    return () => { stopped = true; window.clearInterval(timer); document.removeEventListener("visibilitychange", onWake); window.removeEventListener("focus", onWake); };
  }, []);
  const applyUpdate = useCallback(() => { waitingWorker.current?.postMessage({ type: "skip-waiting" }); }, []);

  const value = useMemo<StudentContext>(() => ({
    ready, online, platform, profile, hasToken, mustChangePassword, proofs, health, storage, bootstrap, bootstrapAt, credential, credentialChecked, spotChecks, syncStatus, lastSync, classLock,
    clockSkewMs, updateReady, installNotice, dismissInstallNotice, newVersion, outbox: outboxRef.current, signIn, signOut, passwordChanged, refresh, syncNow: (force) => syncNow(force), setCredential, applyUpdate, token: () => currentToken(),
  }), [ready, online, platform, profile, hasToken, mustChangePassword, proofs, health, storage, bootstrap, bootstrapAt, credential, credentialChecked, spotChecks, syncStatus, lastSync, classLock, clockSkewMs, updateReady, installNotice, dismissInstallNotice, newVersion, signIn, signOut, passwordChanged, refresh, syncNow, setCredential, applyUpdate]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
