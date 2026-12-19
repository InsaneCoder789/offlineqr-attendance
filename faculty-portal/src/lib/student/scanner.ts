/**
 * Camera loop for the classroom QR.
 *
 * The classroom code carries a signed session proof, so it is a very dense QR (well over a hundred squares across).
 * Reading it from a phone camera pointed at a laptop screen needs the full camera image: shrinking the frame to a few
 * hundred pixels blurs the squares together and nothing is ever found. So:
 *  1. Chrome and Samsung Internet on Android have a built-in reader (BarcodeDetector). It is fast and works on the
 *     full-resolution video, so it is used whenever it exists.
 *  2. Everywhere else (iPhone Safari) frames are decoded in software with jsQR, at up to 1600 pixels and, every
 *     other frame, from a sharper crop of the middle of the picture where the code is held.
 * The loop also reports what it is doing, so the screen can say "still looking" instead of staying silent.
 */
import jsQR from "jsqr";

export const SCAN_INTERVAL_MS = 130;
export const MAX_FRAME_EDGE = 1600;

export type CameraProblem = "denied" | "no_camera" | "in_use" | "insecure" | "unsupported" | "unknown";

export function classifyCameraError(error: unknown): CameraProblem {
  const name = (error as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "no_camera";
  if (name === "NotReadableError" || name === "AbortError") return "in_use";
  return "unknown";
}

export function frameSize(width: number, height: number, maxEdge = MAX_FRAME_EDGE): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type ScanEngine = "native" | "software";

export type ScanStatus = {
  engine: ScanEngine;
  /** Camera picture size, for example 1920 by 1080. */
  width: number;
  height: number;
  /** Frames examined so far. */
  frames: number;
  /** Milliseconds since the loop started. */
  elapsedMs: number;
};

export type ScanLoopOptions = {
  video: HTMLVideoElement;
  onCode: (text: string, at: Date) => void;
  onStatus?: (status: ScanStatus) => void;
  intervalMs?: number;
};

type NativeDetector = { detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>> };

function createNativeDetector(): NativeDetector | null {
  try {
    const Ctor = (window as unknown as { BarcodeDetector?: new (options: { formats: string[] }) => NativeDetector }).BarcodeDetector;
    return typeof Ctor === "function" ? new Ctor({ formats: ["qr_code"] }) : null;
  } catch {
    return null;
  }
}

export class ScanLoop {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private paused = false;
  private busy = false;
  private frames = 0;
  private startedAt = 0;
  private lastStatusAt = 0;
  private canvas = document.createElement("canvas");
  private native: NativeDetector | null = createNativeDetector();
  private lastText = "";
  private lastAt = 0;
  constructor(private readonly options: ScanLoopOptions) {}

  get engine(): ScanEngine { return this.native ? "native" : "software"; }

  start() { this.stopped = false; this.startedAt = Date.now(); this.schedule(0); }
  stop() { this.stopped = true; if (this.timer) clearTimeout(this.timer); this.timer = null; }
  pause() { this.paused = true; }
  resume() { this.paused = false; this.lastText = ""; }

  private schedule(delay: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => { void this.tick(); }, delay);
  }

  private report(video: HTMLVideoElement, force = false) {
    const now = Date.now();
    if (!force && now - this.lastStatusAt < 500) return;
    this.lastStatusAt = now;
    this.options.onStatus?.({ engine: this.engine, width: video.videoWidth, height: video.videoHeight, frames: this.frames, elapsedMs: now - this.startedAt });
  }

  /** A code is reported once. The same code is reported again only after two seconds, and never while a scan is being checked. */
  private accept(text: string, at: Date) {
    if (!text || this.paused || this.stopped) return;
    if (text === this.lastText && at.getTime() - this.lastAt < 2000) return;
    this.lastText = text;
    this.lastAt = at.getTime();
    this.options.onCode(text, at);
  }

  private decodeSoftware(video: HTMLVideoElement): string | null {
    const attempts: Array<{ sx: number; sy: number; sw: number; sh: number; maxEdge: number }> = [
      { sx: 0, sy: 0, sw: video.videoWidth, sh: video.videoHeight, maxEdge: MAX_FRAME_EDGE },
    ];
    // Every other frame, look harder at the middle of the picture, at the camera's own resolution.
    if (this.frames % 2 === 0) {
      const sw = Math.round(video.videoWidth * 0.7);
      const sh = Math.round(video.videoHeight * 0.7);
      attempts.unshift({ sx: Math.round((video.videoWidth - sw) / 2), sy: Math.round((video.videoHeight - sh) / 2), sw, sh, maxEdge: 1280 });
    }
    for (const attempt of attempts) {
      const size = frameSize(attempt.sw, attempt.sh, attempt.maxEdge);
      this.canvas.width = size.width;
      this.canvas.height = size.height;
      const context = this.canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return null;
      context.drawImage(video, attempt.sx, attempt.sy, attempt.sw, attempt.sh, 0, 0, size.width, size.height);
      const image = context.getImageData(0, 0, size.width, size.height);
      const found = jsQR(image.data, size.width, size.height, { inversionAttempts: "dontInvert" });
      if (found?.data) return found.data;
    }
    return null;
  }

  private tick = async () => {
    if (this.stopped) return;
    const interval = this.options.intervalMs ?? SCAN_INTERVAL_MS;
    if (this.busy || this.paused || document.hidden) { this.schedule(interval); return; }
    const video = this.options.video;
    if (video.readyState < 2 || video.videoWidth === 0) { this.schedule(interval); return; }
    this.busy = true;
    const at = new Date();
    try {
      let text: string | null = null;
      if (this.native) {
        try {
          const codes = await this.native.detect(video);
          text = codes.find((code) => code.rawValue)?.rawValue ?? null;
        } catch {
          // The built-in reader failed on this phone: carry on with the software reader.
          this.native = null;
        }
      }
      if (!this.native && text === null) text = this.decodeSoftware(video);
      this.frames++;
      // A scan may have started or the screen closed while this frame was being read: check again before reporting.
      if (text && !this.stopped && !this.paused) this.accept(text, at);
    } finally {
      this.busy = false;
      this.report(video);
      this.schedule(interval);
    }
  };
}

export async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("unsupported"), { name: "NotSupportedError" });
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  });
  // Keep the picture sharp on a screen held at arm's length. Phones that cannot do this simply ignore it.
  const track = stream.getVideoTracks()[0];
  try { await track?.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }); } catch { /* Not supported. */ }
  return stream;
}

export function stopStream(stream: MediaStream | null) { stream?.getTracks().forEach((track) => track.stop()); }
