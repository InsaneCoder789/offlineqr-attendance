"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { downloadRegisterCsv } from "../lib/register-export";
import { useSessionEvents } from "../hooks/useSessionEvents";
import { toast } from "sonner";
import { ApiRequestError, ATTENDANCE_API_BASE } from "../api";
import { useConnectionPhase, type ConnectionPhase } from "../lib/connection";
import { packageStatus, type QueueItem } from "../lib/offline-queue";
import { classifyPortalError, type PortalError, type PortalErrorKind } from "../lib/portal-errors";
import {
  PortalUiProvider,
  defaultAttestationReason,
  useAttestationUi,
  useLoginFields,
  usePortalUiActions,
  useProjectorUi,
  useRegisterFilters,
  useRosterFilters,
  type PortalUiActions,
  type RosterFilter,
} from "./PortalUiState";
import {
  attest,
  cachedOfflineSessions,
  discardSyncItem,
  flushSyncQueue,
  lastSyncAt,
  offlinePackageSavedAt,
  queueOfflineAttest,
  syncQueue,
  cachedActiveSession,
  cachedFacultyCourses,
  cachedFacultyIdentity,
  cachedFacultyRegister,
  cachedSessionHistory,
  cachedTodayClasses,
  cachedRoster,
  clearCachedActiveSession,
  clearFacultyIdentity,
  closeSession,
  fetchFacultyCourses,
  fetchFacultyProfile,
  fetchFacultyRegister,
  fetchRoster,
  fetchSession,
  fetchSessionHistory,
  fetchTodayClasses,
  facultySessionEventUrl,
  loginFaculty,
  logoutFaculty,
  prepareOfflineSessions,
  queueOfflineSessionClose,
  startSession,
  startCachedOfflineSession,
  changeFacultyPassword,
  updateFacultyProfile,
  type FacultyClass,
  type FacultyCourse,
  type FacultyIdentity,
  type FacultyRegister,
  type FacultySession,
  type FacultySessionRecord,
  type RosterStudent,
} from "../api";

type PortalDataState = {
  classes: FacultyClass[];
  facultyCourses: FacultyCourse[];
  sessionHistory: FacultySessionRecord[];
  selectedRegisterOfferingId: string | null;
  register: FacultyRegister | null;
  session: FacultySession | null;
  roster: RosterStudent[];
  facultyIdentity: FacultyIdentity | null;
  authReady: boolean;
  loginLoading: boolean;
  loading: boolean;
  error: string | null;
  errorKind: PortalErrorKind | null;
  passwordChangeRequired: boolean;
  online: boolean;
  phase: ConnectionPhase;
  queue: QueueItem[];
  lastSync: number | null;
  lastDataAt: number | null;
  offlinePackage: FacultySession[];
  packageSavedAt: number | null;
  preparing: boolean;
  syncing: boolean;
  prepareOffline: () => Promise<void>;
  retryQueue: () => Promise<void>;
  discardQueueItem: (id: string) => void;
  packageFor: (courseOfferingId: string) => { ready: boolean; validUntil: string | null };
  submitFacultyLogin: () => Promise<void>;
  switchFaculty: () => Promise<void>;
  updateProfile: (displayName: string, phoneNumber: string | null) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  refresh: () => Promise<void>;
  refreshRegister: (courseOfferingId: string) => Promise<void>;
  start: (courseOfferingId: string) => Promise<boolean>;
  endSession: () => Promise<void>;
  confirmAttestation: () => Promise<void>;
  exportRegisterCsv: () => void;
  clearError: () => void;
};

/** Everything `useFacultyPortal()` historically returned. */
export type FacultyPortalState = PortalDataState & PortalUiActions & {
  loginEmail: string;
  loginPassword: string;
  projectorMode: boolean;
  confirmStudent: RosterStudent | null;
  attestationReason: string;
  rosterQuery: string;
  rosterFilter: RosterFilter;
  registerQuery: string;
  registerDateFilter: string;
  thresholdPercent: number;
};

const FacultyPortalContext = createContext<PortalDataState | null>(null);

export function FacultyPortalProvider({ children }: { children: React.ReactNode }) {
  return (
    <PortalUiProvider>
      <FacultyPortalDataProvider>{children}</FacultyPortalDataProvider>
    </PortalUiProvider>
  );
}

function FacultyPortalDataProvider({ children }: { children: React.ReactNode }) {
  // Stable actions only: this provider must not re-render when UI fields change.
  const ui = usePortalUiActions();
  const [classes, setClasses] = useState<FacultyClass[]>([]);
  const [facultyCourses, setFacultyCourses] = useState<FacultyCourse[]>([]);
  const [sessionHistory, setSessionHistory] = useState<FacultySessionRecord[]>([]);
  const [selectedRegisterOfferingId, setSelectedRegisterOfferingId] = useState<string | null>(null);
  const [register, setRegister] = useState<FacultyRegister | null>(null);
  const [session, setSession] = useState<FacultySession | null>(null);
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [facultyIdentity, setFacultyIdentity] = useState<FacultyIdentity | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  // Read through a ref so refreshActiveSession stays stable and the live-update
  // socket is not torn down every time a page-level load toggles `loading`.
  const loadingRef = useRef(false);
  const startingRef = useRef(false);
  useEffect(() => { loadingRef.current = loading; }, [loading]);
  const [portalError, setPortalError] = useState<PortalError | null>(null);
  const [passwordChangeFlag, setPasswordChangeFlag] = useState(false);
  const { phase } = useConnectionPhase(`${ATTENDANCE_API_BASE}/api/v1/health`);
  const online = phase !== "offline";
  const phaseRef = useRef<ConnectionPhase>("online");
  phaseRef.current = phase;
  const isOnline = () => navigator.onLine && phaseRef.current !== "offline";
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [lastDataAt, setLastDataAt] = useState<number | null>(null);
  const [offlinePackage, setOfflinePackage] = useState<FacultySession[]>([]);
  const [packageSavedAt, setPackageSavedAt] = useState<number | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const touchData = useCallback(() => {
    const now = Date.now();
    setLastDataAt(now);
    try { localStorage.setItem("faculty.lastData", String(now)); } catch { /* Storage can be disabled. */ }
  }, []);
  const reloadQueue = useCallback(() => { setQueue(syncQueue()); setLastSync(lastSyncAt()); }, []);
  const error = portalError?.message ?? null;
  const errorKind = portalError?.kind ?? null;
  const setError = useCallback((message: string | null) => {
    setPortalError(message ? { kind: "generic", message } : null);
  }, []);

  const clearError = useCallback(() => setPortalError(null), []);

  const resetWorkspace = useCallback(() => {
    clearFacultyIdentity();
    clearCachedActiveSession();
    setFacultyIdentity(null);
    setClasses([]);
    setFacultyCourses([]);
    setSessionHistory([]);
    setSelectedRegisterOfferingId(null);
    setRegister(null);
    setSession(null);
    setRoster([]);
    setPasswordChangeFlag(false);
    ui.setProjectorMode(false);
  }, [ui]);

  /** Records a failure with its category; expired sessions return to sign-in. */
  const reportFailure = useCallback((exception: unknown, fallback: string): PortalError => {
    const failure = classifyPortalError(exception, fallback, typeof navigator === "undefined" || navigator.onLine);
    if (failure.kind === "session_expired") {
      resetWorkspace();
    } else if (failure.kind === "password_change_required") {
      setPasswordChangeFlag(true);
    }
    setPortalError(failure);
    return failure;
  }, [resetWorkspace]);

  const defaultRegisterOfferingId = useCallback((courseList = facultyCourses, classList = classes) => {
    return courseList[0]?.course_offering_id ?? classList[0]?.course_offering_id ??
      null;
  }, [classes, facultyCourses]);

  const refreshRegister = useCallback(async (courseOfferingId: string) => {
    setSelectedRegisterOfferingId(courseOfferingId);
    setRegister(cachedFacultyRegister(courseOfferingId));
    setLoading(true);
    setError(null);
    try {
      setRegister(await fetchFacultyRegister(courseOfferingId));
    } catch (exception) {
      reportFailure(exception, "Register unavailable");
    } finally {
      setLoading(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!cachedFacultyIdentity()) return;
    setLoading(true);
    setError(null);
    try {
      const [today, courses, history] = await Promise.all([
        fetchTodayClasses(),
        fetchFacultyCourses(),
        fetchSessionHistory(),
      ]);
      setClasses(today);
      setFacultyCourses(courses);
      setSessionHistory(history);

      const prepared = await prepareOfflineSessions();
      setOfflinePackage(cachedOfflineSessions());
      setPackageSavedAt(offlinePackageSavedAt());
      await Promise.all(prepared.map((item) => fetchRoster(item.id)));
      touchData();

      const selected = selectedRegisterOfferingId ?? defaultRegisterOfferingId(courses, today);
      if (selected) {
        setSelectedRegisterOfferingId(selected);
        setRegister(await fetchFacultyRegister(selected));
      }

      const cached = cachedActiveSession();
      const activeRecord = history.find((item) => item.state === "ACTIVE");
      const activeSessionId = cached?.id ?? activeRecord?.id ?? null;
      if (activeSessionId) {
        const updatedSession = await fetchSession(activeSessionId);
        if (updatedSession) {
          setSession(updatedSession);
          setRoster(await fetchRoster(updatedSession.id));
        } else {
          setSession(null);
          setRoster([]);
          clearCachedActiveSession();
        }
      } else {
        setSession(null);
        setRoster([]);
        clearCachedActiveSession();
      }
    } catch (exception) {
      const failure = reportFailure(exception, "Unable to sync");
      if (failure.kind !== "session_expired") {
        setClasses(cachedTodayClasses());
        setFacultyCourses(cachedFacultyCourses());
        setSessionHistory(cachedSessionHistory());
      }
    } finally {
      setLoading(false);
    }
  }, [defaultRegisterOfferingId, reportFailure, selectedRegisterOfferingId, touchData]);

  const submitFacultyLogin = useCallback(async () => {
    const { loginEmail, loginPassword } = ui.read();
    const email = loginEmail.trim().toLowerCase();
    if (!email || !loginPassword) {
      setError("Enter your Institution faculty email and password");
      return;
    }
    setLoginLoading(true);
    setError(null);
    try {
      const identity = await loginFaculty(email, loginPassword);
      setFacultyIdentity(identity);
      setPasswordChangeFlag(identity.must_change_password);
      ui.setLoginPassword("");
      localStorage.setItem("faculty.lastLogin", email);
      if (!identity.must_change_password) await refresh();
    } catch (exception) {
      const failure = classifyPortalError(exception, "Faculty login failed", navigator.onLine);
      // A 401 here means wrong credentials, not an expired session.
      setPortalError(failure.kind === "session_expired" ? { kind: "generic", message: failure.message } : failure);
    } finally {
      setLoginLoading(false);
    }
  }, [refresh, setError, ui]);

  const switchFaculty = useCallback(async () => {
    if (syncQueue().length || cachedActiveSession()?.offline_pending_activation) {
      setError("Attendance changes are still saved on this device. Reconnect and let them send before signing out. Open the sync status at the top of the page to see them.");
      return;
    }
    try {
      await logoutFaculty();
    } catch (exception) {
      reportFailure(exception, "Could not sign out");
      return;
    }
    resetWorkspace();
    setError(null);
  }, [reportFailure, resetWorkspace, setError]);

  const updateProfile = useCallback(async (displayName: string, phoneNumber: string | null) => {
    setLoading(true);
    setError(null);
    try {
      setFacultyIdentity(await updateFacultyProfile(displayName, phoneNumber));
    } catch (exception) {
      reportFailure(exception, "Could not update profile");
      throw exception;
    } finally {
      setLoading(false);
    }
  }, [reportFailure, setError]);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    setLoading(true);
    setError(null);
    try {
      await changeFacultyPassword(currentPassword, newPassword);
      resetWorkspace();
    } catch (exception) {
      reportFailure(exception, "Could not change password");
      throw exception;
    } finally {
      setLoading(false);
    }
  }, [reportFailure, resetWorkspace, setError]);

  const refreshActiveSession = useCallback(async (sessionId: string | null) => {
    if (!sessionId || loadingRef.current) return;
    try {
      const updatedSession = await fetchSession(sessionId);
      if (!updatedSession) {
        setSession(null);
        setRoster([]);
        clearCachedActiveSession();
        return;
      }
      setSession(updatedSession);
      setRoster(await fetchRoster(updatedSession.id));
      touchData();
    } catch (exception) {
      // Keep the active classroom view usable with the last local roster,
      // but an expired session must still send the user back to sign-in.
      const failure = classifyPortalError(exception, "", true);
      if (failure.kind === "session_expired") reportFailure(exception, "Your session has expired.");
    }
  }, [reportFailure, touchData]);

  const start = useCallback(async (courseOfferingId: string) => {
    if (startingRef.current) return false;
    if (session && !session.closed_at) return session.course_offering_id === courseOfferingId;

    startingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      let nextSession: FacultySession;
      try {
        nextSession = isOnline()
          ? await startSession(courseOfferingId)
          : startCachedOfflineSession(courseOfferingId);
        if (nextSession.offline_pending_activation) { reloadQueue(); toast.message("Attendance started offline. It will be sent when you reconnect."); }
      } catch (exception) {
        if (!isOnline() || (exception instanceof ApiRequestError && exception.status < 500)) {
          reportFailure(exception, "Session unavailable");
          return false;
        }
        try {
          nextSession = startCachedOfflineSession(courseOfferingId);
          reloadQueue();
          toast.message("The server could not be reached. Attendance started offline and will be sent later.");
        } catch {
          reportFailure(exception, "Session unavailable");
          return false;
        }
      }

      setSession(nextSession);
      setRoster(cachedRoster(nextSession.id));
      if (!nextSession.offline_pending_activation && isOnline()) {
        try {
          setRoster(await fetchRoster(nextSession.id));
        } catch (exception) {
          reportFailure(exception, "Attendance opened, but the roster could not be loaded.");
        }
      }
      return true;
    } finally {
      startingRef.current = false;
      setLoading(false);
    }
  }, [reportFailure, session, setError]);

  const endSession = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      let queued = !isOnline() || Boolean(session.offline_pending_activation);
      if (!queued) {
        try {
          await closeSession(session.id);
        } catch (exception) {
          if (!(exception instanceof TypeError)) throw exception;
          queued = true;
        }
      }
      if (queued) {
        queueOfflineSessionClose(session);
        reloadQueue();
        toast.message("Attendance closed on this device. Queued, will send when online.");
      }
      setSession({ ...session, closed_at: new Date().toISOString(), state: "CLOSED", offline_pending_activation: queued });
      ui.setProjectorMode(false);
      if (!queued) {
        try {
          setSessionHistory(await fetchSessionHistory());
        } catch (exception) {
          reportFailure(exception, "Attendance ended, but session history could not be refreshed.");
        }
      }
    } catch (exception) {
      reportFailure(exception, "Could not close attendance session");
    } finally {
      setLoading(false);
    }
  }, [reportFailure, session, setError, ui]);

  const confirmAttestation = useCallback(async () => {
    const { confirmStudent, attestationReason } = ui.read();
    if (!session || !confirmStudent) return;
    setLoading(true);
    setError(null);
    try {
      let queued = !isOnline() || Boolean(session.offline_pending_activation);
      if (!queued) {
        try {
          await attest(session.id, confirmStudent.student_id, attestationReason);
        } catch (exception) {
          if (!(exception instanceof TypeError)) throw exception;
          queued = true;
        }
      }
      if (queued) {
        queueOfflineAttest(session, confirmStudent, attestationReason);
        reloadQueue();
        const marked = roster.map((student) => student.student_id === confirmStudent.student_id
          ? { ...student, attendance_status: "PRESENT", attendance_method: "FACULTY_ATTESTATION" } : student);
        setRoster(marked);
        try { localStorage.setItem(`faculty.roster.${session.id}`, JSON.stringify(marked)); } catch { /* Storage can be disabled. */ }
        toast.message("Attestation saved on this device. Queued, will send when online.");
      } else {
        setRoster(await fetchRoster(session.id));
      }
      ui.setConfirmStudent(null);
      ui.setAttestationReason(defaultAttestationReason);
    } catch (exception) {
      reportFailure(exception, "Faculty attestation failed");
    } finally {
      setLoading(false);
    }
  }, [reportFailure, roster, session, setError, ui]);

  const runFlush = useCallback(async (force: boolean) => {
    if (syncingRef.current || !cachedFacultyIdentity()) return;
    if (!syncQueue().length) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const { reports } = await flushSyncQueue(force);
      for (const report of reports) {
        if (report.ok && report.message === "Sent") toast.success(`${report.label}: sent to the server.`);
        else if (report.ok) toast.message(`${report.label}: ${report.message}`);
        else if (syncQueue().find((item) => item.id === report.id)?.state === "conflict") toast.error(`${report.label}: ${report.message}`, { duration: 10_000 });
      }
      if (reports.some((report) => report.ok)) {
        const active = cachedActiveSession();
        if (active) { setSession(active); } else if (session?.offline_pending_activation) { setSession((current) => current && !current.closed_at ? null : current); }
        await refresh();
      }
    } catch {
      // The next backoff tick retries.
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      reloadQueue();
    }
  }, [refresh, reloadQueue, session?.offline_pending_activation]);
  const runFlushRef = useRef(runFlush);
  useEffect(() => { runFlushRef.current = runFlush; });

  const retryQueue = useCallback(() => runFlush(true), [runFlush]);
  const discardQueueItem = useCallback((id: string) => { discardSyncItem(id); reloadQueue(); }, [reloadQueue]);

  const prepareOffline = useCallback(async () => {
    if (preparing) return;
    if (!isOnline()) { toast.error("Connect to the internet to prepare classes for offline use."); return; }
    setPreparing(true);
    try {
      const prepared = await prepareOfflineSessions();
      await Promise.all(prepared.map((item) => fetchRoster(item.id)));
      setOfflinePackage(cachedOfflineSessions());
      setPackageSavedAt(offlinePackageSavedAt());
      try { setClasses(await fetchTodayClasses()); } catch { /* keep cached */ }
      touchData();
      toast.success(prepared.length ? `Offline package ready for ${prepared.length} ${prepared.length === 1 ? "class" : "classes"}.` : "No classes need an offline package right now.");
    } catch (exception) {
      reportFailure(exception, "Could not prepare offline attendance");
    } finally {
      setPreparing(false);
    }
  }, [preparing, reportFailure, touchData]);

  // Keep today's classes ready for offline use without anyone pressing "Prepare now". Every two minutes, and the moment the
  // connection returns, renew the package if it has never been saved, is older than 20 minutes, or a class's signed
  // credentials would run out within the next 30 minutes. It stays quiet: no message unless the person asks.
  const autoPrepareState = useRef({ classes, offlinePackage, packageSavedAt });
  autoPrepareState.current = { classes, offlinePackage, packageSavedAt };
  useEffect(() => {
    if (!facultyIdentity) return;
    let busy = false;
    const tick = async () => {
      if (busy || !isOnline()) return;
      const { classes: today, offlinePackage: pkg, packageSavedAt: savedAt } = autoPrepareState.current;
      const soon = Date.now() + 30 * 60_000;
      const stale = savedAt === null || Date.now() - savedAt > 20 * 60_000 || today.some((item) => !packageStatus(pkg, item.course_offering_id, soon).ready);
      if (!stale) return;
      busy = true;
      try {
        const prepared = await prepareOfflineSessions();
        await Promise.all(prepared.map((item) => fetchRoster(item.id)));
        setOfflinePackage(cachedOfflineSessions());
        setPackageSavedAt(offlinePackageSavedAt());
        try { setClasses(await fetchTodayClasses()); } catch { /* keep cached */ }
      } catch { /* try again at the next tick */ } finally { busy = false; }
    };
    void tick();
    const timer = window.setInterval(() => { void tick(); }, 120_000);
    const onBack = () => { void tick(); };
    window.addEventListener("online", onBack);
    return () => { window.clearInterval(timer); window.removeEventListener("online", onBack); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facultyIdentity]);

  const packageFor = useCallback((courseOfferingId: string) => packageStatus(offlinePackage, courseOfferingId, Date.now()), [offlinePackage]);

  // Reconnect: flush immediately (forced), then refresh. Backoff retries run from the effect below.
  const previousPhase = useRef<ConnectionPhase>("online");
  useEffect(() => {
    const before = previousPhase.current;
    previousPhase.current = phase;
    if (phase === "online" && before !== "online") {
      if (before === "offline") toast.success("Back online.");
      if (cachedFacultyIdentity()) void (async () => { await runFlushRef.current(true); if (!syncQueue().length) await refresh(); })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  useEffect(() => {
    if (phase !== "online" || !queue.length) return;
    const due = queue.filter((item) => item.state !== "conflict").map((item) => item.nextAttemptAt);
    if (!due.length) return;
    const timer = window.setTimeout(() => void runFlushRef.current(false), Math.max(500, Math.min(...due) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [phase, queue]);

  const exportRegisterCsv = useCallback(() => {
    const { registerQuery, registerDateFilter } = ui.read();
    if (register) downloadRegisterCsv(register, registerQuery, registerDateFilter);
  }, [register, ui]);

  useEffect(() => {
    reloadQueue();
    setOfflinePackage(cachedOfflineSessions());
    setPackageSavedAt(offlinePackageSavedAt());
    setLastDataAt(Number(localStorage.getItem("faculty.lastData")) || null);
    const savedFacultyLogin = localStorage.getItem("faculty.lastLogin");
    if (savedFacultyLogin) {
      ui.setLoginEmail(savedFacultyLogin);
    }
    const identity = cachedFacultyIdentity();
    setFacultyIdentity(identity);
    if (identity) setAuthReady(true);
    setClasses(cachedTodayClasses());
    const courses = cachedFacultyCourses();
    setFacultyCourses(courses);
    setSessionHistory(cachedSessionHistory());
    const active = cachedActiveSession();
    setSession(active);
    if (active) setRoster(cachedRoster(active.id));
    const selected = defaultRegisterOfferingId(courses, cachedTodayClasses());
    setSelectedRegisterOfferingId(selected);
    setRegister(cachedFacultyRegister(selected));
    void (async () => {
      try {
        const verified = await fetchFacultyProfile();
        if (!verified) {
          if (identity) {
            resetWorkspace();
            setPortalError({ kind: "session_expired", message: "Your session has expired. Sign in again to continue." });
          }
          return;
        }
        setFacultyIdentity(verified);
        setPasswordChangeFlag(verified.must_change_password);
        if (!verified.must_change_password) await refresh();
      } catch {
        // Offline faculty access may display only cached workspace data.
      } finally {
        setAuthReady(true);
      }
    })();

  }, []);

  useSessionEvents(
    session && !session.closed_at ? session.id : null,
    online && facultyIdentity !== null,
    facultySessionEventUrl,
    refreshActiveSession,
  );

  const value = useMemo<PortalDataState>(() => ({
    classes, facultyCourses, sessionHistory, selectedRegisterOfferingId, register, session, roster,
    facultyIdentity, authReady, loginLoading, loading, error, errorKind,
    passwordChangeRequired: passwordChangeFlag || Boolean(facultyIdentity?.must_change_password),
    online, phase, queue, lastSync, lastDataAt, offlinePackage, packageSavedAt, preparing, syncing,
    prepareOffline, retryQueue, discardQueueItem, packageFor, submitFacultyLogin, switchFaculty, updateProfile, changePassword, refresh, refreshRegister,
    start, endSession, confirmAttestation, exportRegisterCsv, clearError,
  }), [
    classes, facultyCourses, sessionHistory, selectedRegisterOfferingId, register, session, roster,
    facultyIdentity, authReady, loginLoading, loading, error, errorKind, passwordChangeFlag, online,
    phase, queue, lastSync, lastDataAt, offlinePackage, packageSavedAt, preparing, syncing, prepareOffline, retryQueue, discardQueueItem, packageFor,
    submitFacultyLogin, switchFaculty, updateProfile, changePassword, refresh, refreshRegister,
    start, endSession, confirmAttestation, exportRegisterCsv, clearError,
  ]);

  return (
    <FacultyPortalContext.Provider value={value}>
      {children}
    </FacultyPortalContext.Provider>
  );
}

/** Server-backed data and actions only. Prefer this (plus a UI slice hook) in hot components. */
export function usePortalData(): PortalDataState {
  const context = useContext(FacultyPortalContext);
  if (!context) throw new Error("usePortalData must be used inside FacultyPortalProvider");
  return context;
}

/** Compatibility hook: data plus every UI slice. Subscribes to all of them. */
export function useFacultyPortal(): FacultyPortalState {
  const data = usePortalData();
  const actions = usePortalUiActions();
  const login = useLoginFields();
  const rosterFilters = useRosterFilters();
  const registerFilters = useRegisterFilters();
  const attestation = useAttestationUi();
  const projector = useProjectorUi();
  return useMemo(
    () => ({ ...data, ...actions, ...login, ...rosterFilters, ...registerFilters, ...attestation, ...projector }),
    [data, actions, login, rosterFilters, registerFilters, attestation, projector],
  );
}

/** True while a request is in flight or the connection is being re-checked: show shimmer over data already on screen. */
export function useRefreshing(): boolean {
  const { loading, phase } = usePortalData();
  return loading || phase === "checking";
}
