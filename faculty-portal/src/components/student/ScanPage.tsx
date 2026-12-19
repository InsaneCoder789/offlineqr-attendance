"use client";

import { haptic } from "@/lib/student/haptics";
import { CloudOff, Flashlight, Scan, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BEACON_TEMPLATE } from "@/lib/student/api";
import { classifyCameraError, openCamera, ScanLoop, stopStream, type CameraProblem, type ScanStatus } from "@/lib/student/scanner";
import { processScan } from "@/lib/student/scan-flow";
import { needsHomeScreenInstall } from "@/lib/student/platform";
import { useStudent } from "./StudentProvider";
import { Banner, Loading, PageHead, useGuard } from "./StudentUi";
import s from "./student.module.css";

type Phase = "idle" | "starting" | "scanning" | "checking" | "paused";

const CAMERA_HELP: Record<CameraProblem, { title: string; body: string }> = {
  denied: { title: "Camera is turned off for this app", body: "Allow the camera so the app can read the code. On iPhone: Settings, then Safari (or the app), then Camera, then Allow. On Android: tap the lock icon next to the address, then Permissions, then Camera. Come back and try again." },
  no_camera: { title: "No camera found", body: "This device has no usable camera. Ask your teacher to mark you present." },
  in_use: { title: "The camera is busy", body: "Another app is using the camera. Close it and try again." },
  insecure: { title: "The camera needs a secure page", body: "Open the app from the https link your college gave you." },
  unsupported: { title: "This browser cannot use the camera", body: "Use the latest Safari or Chrome on your phone." },
  unknown: { title: "The camera did not start", body: "Close other apps that use the camera and try again." },
};

function stillLooking(status: ScanStatus | null): boolean {
  return Boolean(status && status.elapsedMs > 6000);
}

/** One quiet line that proves the camera is working: which reader, the picture size and how many frames were checked. */
function scanLine(status: ScanStatus | null, phase: string): string {
  if (phase === "checking") return "Checking the code";
  if (!status) return "Starting the reader";
  const reader = status.engine === "native" ? "Fast reader" : "Standard reader";
  return `${reader}, ${status.width} by ${status.height}, ${status.frames} checks`;
}

export function ScanPage() {
  const st = useStudent();
  const router = useRouter();
  const ok = useGuard({ session: true, passkey: true, installOnIos: true });
  const videoRef = useRef<HTMLVideoElement>(null);
  const [torch, setTorch] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const generation = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const loopRef = useRef<ScanLoop | null>(null);
  const stateRef = useRef({ st });
  stateRef.current.st = st;
  const [phase, setPhase] = useState<Phase>("idle");
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; retry: boolean } | null>(null);
  const [scanStatus, setScanStatus] = useState<ScanStatus | null>(null);
  // One scan is checked at a time: a second sighting of the code while the first is being checked is ignored.
  const checking = useRef(false);
  const [spotId, setSpotId] = useState<string | undefined>(undefined);

  useEffect(() => { setSpotId(new URLSearchParams(window.location.search).get("spot") ?? undefined); }, []);

  const stopCamera = useCallback(() => {
    generation.current++;
    loopRef.current?.stop();
    loopRef.current = null;
    stopStream(streamRef.current);
    streamRef.current = null;
  }, []);
  useEffect(() => stopCamera, [stopCamera]);

  // Release the camera when the app goes to the background, so it is not held while hidden.
  useEffect(() => {
    const onHide = () => { if (document.hidden && (streamRef.current || phase === "starting")) { stopCamera(); setPhase("idle"); } };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [stopCamera, phase]);

  const onCode = useCallback(async (text: string, at: Date) => {
    if (checking.current) return;
    const { st: cur } = stateRef.current;
    if (!cur.profile || !cur.credential || !cur.outbox) return;
    const { profile, credential, outbox } = cur;
    checking.current = true;
    const handleCode = async () => {
    loopRef.current?.pause();
    setPhase("checking");
    setFailure(null);
    setNote(null);
    const attempt = generation.current;
    const result = await processScan(text, at, {
      studentId: profile.id,
      credential,
      bootstrap: cur.bootstrap,
      outbox,
      beaconTemplate: BEACON_TEMPLATE,
      spotCheckId: spotId,
      deviceHint: cur.platform.ios ? (cur.platform.standalone ? "ios_home_screen" : "ios_browser") : cur.platform.android ? "android_browser" : "other_browser",
    });
    if (attempt !== generation.current) {
      if (result.ok) void cur.syncNow(true);
      return;
    }
    if (result.ok) {
      stopCamera();
      void cur.syncNow(true);
      haptic("success");
      router.replace(`/student/receipt?id=${encodeURIComponent(result.proof.proof_id)}`);
      return;
    }
    if (result.reason === "duplicate") { stopCamera(); router.replace(`/student/receipt?id=${encodeURIComponent(result.existing.proof_id)}`); return; }
    const quick = ["not_attendance", "not_json", "too_large", "expired"].includes(result.reason);
    if (quick) {
      setNote(result.message);
      setPhase("scanning");
      window.setTimeout(() => setNote((n) => (n === result.message ? null : n)), 3500);
      loopRef.current?.resume();
      return;
    }
    setFailure({ message: result.message, retry: true });
    setPhase("paused");
    };
    try { await handleCode(); } finally { checking.current = false; }
  }, [router, spotId, stopCamera]);

  async function start() {
    setProblem(null);
    setFailure(null);
    if (!window.isSecureContext) { setProblem("insecure"); return; }
    const attempt = ++generation.current;
    setTorch(false);
    setNote(null);
    setPhase("starting");
    try {
      const stream = await openCamera();
      if (attempt !== generation.current || document.hidden) {
        stopStream(stream);
        return;
      }
      const capabilities = stream.getVideoTracks()[0]?.getCapabilities?.() as { torch?: boolean } | undefined;
      setHasTorch(Boolean(capabilities?.torch));
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) { stopStream(stream); return; }
      video.srcObject = stream;
      video.setAttribute("playsinline", "true");
      await video.play();
      if (attempt !== generation.current) return;
      setScanStatus(null);
      loopRef.current = new ScanLoop({ video, onCode: (text, at) => { void onCode(text, at); }, onStatus: setScanStatus });
      loopRef.current.start();
      setPhase("scanning");
    } catch (error) {
      if (attempt !== generation.current) return;
      stopCamera();
      setProblem(error instanceof Error && error.message === "unsupported" ? "unsupported" : classifyCameraError(error));
      setPhase("idle");
    }
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
      setNote(null);
    } catch {
      setNote("Could not switch the light. Try again.");
    }
  }

  function again() {
    setFailure(null);
    setPhase("scanning");
    loopRef.current?.resume();
  }

  if (!ok) return <Loading />;
  if (!st.credential) {
    return (
      <>
        <PageHead title="Set up your passkey first" lead="Attendance scans need your passkey so the college knows it was you." />
        <Link className={`${s.button} ${s.buttonWide}`} href="/student/enrol">Set up passkey</Link>
      </>
    );
  }
  if (needsHomeScreenInstall(st.platform)) return <Loading />;

  const active = phase !== "idle" && phase !== "starting";
  const help = problem ? CAMERA_HELP[problem] : null;
  return (
    <>
      <PageHead title={spotId ? "Quick re-check" : "Scan attendance"} lead={spotId ? "Scan the code on the screen once more to confirm you are still in class." : "Scan the current QR code on your teacher’s screen."} />
      {!st.online ? <Banner title="You are offline"><p className={s.small}>That is fine. The scan is saved on this phone and sent when you are back online.</p></Banner> : null}
      <div className={active ? s.camera : s.scanStage}>
        {active && (
          <div className={s.cameraHeader}>
            <button type="button" aria-label="Close camera" onClick={() => { stopCamera(); setPhase("idle"); setFailure(null); setNote(null); }}><X /></button>
            <strong>{spotId ? "Quick re-check" : "Scan attendance"}</strong>
            {hasTorch && <button type="button" aria-label="Flashlight" aria-pressed={torch} onClick={() => void toggleTorch()}><Flashlight /></button>}
          </div>
        )}
        <video ref={videoRef} className={s.video} muted playsInline aria-label="Camera view" hidden={phase === "idle" || phase === "starting"} />
        {phase === "scanning" || phase === "checking" || phase === "paused" ? <div className={s.reticle} aria-hidden="true" /> : null}
        {phase === "idle" || phase === "starting" ? (
          <div className={s.stageIdle}>
            <Scan size={64} aria-hidden="true" />
            <p style={{ margin: 0 }}>{phase === "starting" ? "Starting the camera" : "Camera images stay on your phone."}</p>
            <button type="button" className={s.button} onClick={() => void start()} disabled={phase === "starting"}>Start camera</button>
          </div>
        ) : null}
        {active && (
          <div className={s.cameraSheet} role="status">
            <Scan aria-hidden="true" />
            <strong>{phase === "checking" ? "Confirm it is you" : failure ? "Nothing was saved" : "Align the classroom QR"}</strong>
            <p>{failure?.message ?? note ?? (phase === "checking" ? "Follow the prompt on your phone." : stillLooking(scanStatus) ? "Still looking. Hold the phone steady about 30 cm from the screen. If it will not read, ask your teacher to open Projector mode for a bigger code." : "Hold steady while we read the code.")}</p>
            {failure ? <button type="button" className={s.button} onClick={again}>Scan again</button> :
              <span>{scanLine(scanStatus, phase)}</span>}
          </div>
        )}
      </div>
      {help ? <Banner tone="bad" title={help.title}><p className={s.small}>{help.body}</p></Banner> : null}
      <p className={s.small}>If you cannot scan, ask your teacher to mark you present.</p>
    </>
  );
}
