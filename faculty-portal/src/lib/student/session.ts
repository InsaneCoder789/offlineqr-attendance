/**
 * Where sign-in state lives.
 * - The bearer token is held in memory and in sessionStorage only. It is never written to localStorage or IndexedDB,
 *   so a copied browser profile or a stray script reading long-lived storage does not find a usable token. The cost:
 *   after the app is fully closed the student signs in again before saved scans upload. Scanning itself never needs
 *   the token, so nothing is lost while offline or signed out.
 * - The profile (roll number, name, student id) and passkey details are not secrets, and the scan needs the student
 *   id and credential id offline, so they live in localStorage.
 */
import type { CredentialInfo, StudentProfile } from "./types";

const TOKEN_KEY = "offlineqr.student.token";
const PROFILE_KEY = "offlineqr.student.profile";
const CREDENTIAL_KEY = "offlineqr.student.credential";
const MUST_CHANGE_KEY = "offlineqr.student.mustChangePassword";

type TokenRecord = { token: string; expiresAt: number };
let memoryToken: TokenRecord | null = null;

function safe<T>(work: () => T, fallback: T): T { try { return work(); } catch { return fallback; } }

export function saveToken(token: string, expiresInSeconds: number, now = Date.now()): void {
  memoryToken = { token, expiresAt: now + expiresInSeconds * 1000 };
  safe(() => sessionStorage.setItem(TOKEN_KEY, JSON.stringify(memoryToken)), undefined);
}

export function currentToken(now = Date.now()): string | null {
  if (!memoryToken) {
    memoryToken = safe(() => {
      const raw = sessionStorage.getItem(TOKEN_KEY);
      return raw ? (JSON.parse(raw) as TokenRecord) : null;
    }, null);
  }
  if (memoryToken && memoryToken.expiresAt <= now) { clearToken(); return null; }
  return memoryToken?.token ?? null;
}

export function clearToken(): void {
  memoryToken = null;
  safe(() => { sessionStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(MUST_CHANGE_KEY); }, undefined);
}

/** A student on a temporary password stays on the change-password page even after a reload, so it cannot be skipped. */
export function saveMustChange(flag: boolean): void { safe(() => (flag ? sessionStorage.setItem(MUST_CHANGE_KEY, "1") : sessionStorage.removeItem(MUST_CHANGE_KEY)), undefined); }
export function loadMustChange(): boolean { return safe(() => sessionStorage.getItem(MUST_CHANGE_KEY) === "1", false); }

export function saveProfile(profile: StudentProfile): void { safe(() => localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)), undefined); }
export function loadProfile(): StudentProfile | null {
  return safe(() => {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as StudentProfile;
    return value && typeof value.id === "string" ? value : null;
  }, null);
}

export function saveCredential(credential: CredentialInfo | null): void {
  safe(() => credential ? localStorage.setItem(CREDENTIAL_KEY, JSON.stringify(credential)) : localStorage.removeItem(CREDENTIAL_KEY), undefined);
}
export function loadCredential(): CredentialInfo | null {
  return safe(() => {
    const raw = localStorage.getItem(CREDENTIAL_KEY);
    return raw ? (JSON.parse(raw) as CredentialInfo) : null;
  }, null);
}

/** Which student this phone belongs to, by the passkey it holds. Kept across sign-outs on purpose: the class-time
 *  lock uses it so a phone registered to one student cannot sign in as another. Only ICT can release a phone. */
export type DeviceOwner = { student_id: string; credential_id: string };
const DEVICE_OWNER_KEY = "offlineqr.student.deviceOwner";
export function saveDeviceOwner(owner: DeviceOwner): void { safe(() => localStorage.setItem(DEVICE_OWNER_KEY, JSON.stringify(owner)), undefined); }
export function loadDeviceOwner(): DeviceOwner | null {
  return safe(() => {
    const raw = localStorage.getItem(DEVICE_OWNER_KEY);
    const value = raw ? (JSON.parse(raw) as DeviceOwner) : null;
    return value && typeof value.credential_id === "string" && typeof value.student_id === "string" ? value : null;
  }, null);
}

/** Whether the student's class is live, cached so sign-out stays blocked while offline too. */
export type ClassLock = { locked: boolean; course?: string; until?: string | null; checked_at?: number };
const CLASS_LOCK_KEY = "offlineqr.student.classLock";
export function saveClassLock(lock: ClassLock): void { safe(() => localStorage.setItem(CLASS_LOCK_KEY, JSON.stringify({ ...lock, checked_at: Date.now() })), undefined); }
export function loadClassLock(now = Date.now()): ClassLock {
  return safe(() => {
    const raw = localStorage.getItem(CLASS_LOCK_KEY);
    const value = raw ? (JSON.parse(raw) as ClassLock) : null;
    if (!value?.locked) return { locked: false };
    // A cached lock ends when the class's scheduled end has passed, or after 3 hours if the end is unknown.
    const end = value.until ? Date.parse(value.until) : (value.checked_at ?? 0) + 3 * 3600_000;
    return end > now ? value : { locked: false };
  }, { locked: false });
}

/** Signing out removes the token and the profile. Saved scans stay: they are the student's evidence. */
export function signOutLocal(): void {
  clearToken();
  safe(() => { localStorage.removeItem(PROFILE_KEY); localStorage.removeItem(CLASS_LOCK_KEY); }, undefined);
}
