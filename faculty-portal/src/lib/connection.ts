"use client";

import { useEffect, useReducer, useRef } from "react";

/** online: normal. checking: a request failed or is slow, keep data, show a slim strip. offline: settled. */
export type ConnectionPhase = "online" | "checking" | "offline";
export const CHECKING_WINDOW_MS = 6000;
export const SLOW_REQUEST_MS = 4000;

export type ConnectionState = { phase: ConnectionPhase; since: number };
export type ConnectionEvent =
  | { type: "browser-offline" | "browser-online" | "request-ok" | "request-failed" | "request-slow" | "tick"; now: number };

export const initialConnection: ConnectionState = { phase: "online", since: 0 };

/** Pure state machine; everything time-based takes `now` so it is testable. */
export function connectionReducer(state: ConnectionState, event: ConnectionEvent): ConnectionState {
  switch (event.type) {
    case "browser-online":
    case "request-ok":
      return state.phase === "online" ? state : { phase: "online", since: event.now };
    case "browser-offline":
    case "request-failed":
    case "request-slow":
      return state.phase === "online" ? { phase: "checking", since: event.now } : state;
    case "tick":
      return state.phase === "checking" && event.now - state.since >= CHECKING_WINDOW_MS
        ? { phase: "offline", since: event.now }
        : state;
  }
}

const REQUEST_EVENT = "oqr:connection";
type RequestSignal = "ok" | "failed" | "slow";

function emit(signal: RequestSignal) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(REQUEST_EVENT, { detail: signal }));
}

/** fetch that reports success, failure (network TypeError) and slowness to every mounted useConnectionPhase. */
export async function trackedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const slow = typeof window !== "undefined" ? window.setTimeout(() => emit("slow"), SLOW_REQUEST_MS) : 0;
  try {
    const response = await fetch(input, init);
    // The service worker answers with a cached copy (flagged stale) when the network is down.
    emit(response.headers.get("X-OQR-Stale") ? "failed" : "ok");
    return response;
  } catch (exception) {
    if (!(exception instanceof DOMException && exception.name === "AbortError")) emit("failed");
    throw exception;
  } finally {
    if (slow) window.clearTimeout(slow);
  }
}

/** Shared by both portals. `probeUrl` is polled while not online so recovery is detected without user action. */
export function useConnectionPhase(probeUrl?: string): { phase: ConnectionPhase; since: number } {
  const [state, dispatch] = useReducer(connectionReducer, initialConnection);
  const phaseRef = useRef<ConnectionPhase>("online");
  useEffect(() => { phaseRef.current = state.phase; }, [state.phase]);

  useEffect(() => {
    const send = (type: ConnectionEvent["type"]) => dispatch({ type, now: Date.now() } as ConnectionEvent);
    if (!navigator.onLine) send("browser-offline");
    const onOnline = () => send("browser-online");
    const onOffline = () => send("browser-offline");
    const onSignal = (event: Event) => {
      const detail = (event as CustomEvent<RequestSignal>).detail;
      send(detail === "ok" ? "request-ok" : detail === "slow" ? "request-slow" : "request-failed");
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener(REQUEST_EVENT, onSignal);
    const tick = window.setInterval(() => { if (phaseRef.current === "checking") send("tick"); }, 1000);
    const probe = window.setInterval(() => {
      if (phaseRef.current === "online" || !probeUrl || document.visibilityState !== "visible") return;
      void trackedFetch(probeUrl, { cache: "no-store" }).catch(() => undefined);
    }, 8000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener(REQUEST_EVENT, onSignal);
      window.clearInterval(tick);
      window.clearInterval(probe);
    };
  }, [probeUrl]);

  return state;
}

/** Calm wording for the status bar in each phase. */
export function connectionCopy(phase: ConnectionPhase, queued: number, portal: "faculty" | "admin"): { text: string; badge: string | null } {
  if (phase === "checking") return { text: "Reconnecting…", badge: queued ? `${queued} queued` : null };
  if (phase === "offline") {
    return {
      text: portal === "faculty" ? "Offline. Saved data is shown; attendance actions are queued and sent when you are back online." : "Offline. Showing the last data loaded; it refreshes when you reconnect.",
      badge: queued ? `${queued} queued` : null,
    };
  }
  return { text: queued ? "Online. Sending queued actions." : "Online", badge: queued ? `${queued} queued` : null };
}
