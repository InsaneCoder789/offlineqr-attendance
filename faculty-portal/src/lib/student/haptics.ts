/**
 * Touch feedback for the student web app.
 * Android (Chrome, Samsung Internet) buzzes through the Vibration API. iPhone has no such API, but Safari
 * ticks the Taptic Engine when a hidden switch control is toggled by a tap, so that is used instead.
 * Nothing fires when the person has asked for reduced motion, and every call is safe where unsupported.
 */
export type HapticKind = "tap" | "select" | "success" | "warning" | "error";

const PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 8,
  select: 6,
  success: [10, 45, 18],
  warning: [18, 55, 18],
  error: [28, 50, 28, 50, 28],
};

let tickLabel: HTMLLabelElement | null = null;

function iosTick(): void {
  try {
    if (!tickLabel) {
      tickLabel = document.createElement("label");
      tickLabel.setAttribute("aria-hidden", "true");
      tickLabel.style.cssText = "position:fixed;left:-100px;top:-100px;width:1px;height:1px;opacity:0;pointer-events:none";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.setAttribute("switch", "");
      box.tabIndex = -1;
      tickLabel.appendChild(box);
      document.body.appendChild(tickLabel);
    }
    tickLabel.click();
  } catch { /* Not supported here. */ }
}

function enabled(): boolean {
  if (typeof window === "undefined") return false;
  try { return !window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return true; }
}

export function haptic(kind: HapticKind = "tap"): void {
  if (!enabled()) return;
  const pattern = PATTERNS[kind];
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try { navigator.vibrate(pattern); } catch { /* Ignored. */ }
    return;
  }
  // iPhone: one tick for light feedback, two for confirmations and problems.
  iosTick();
  if (kind === "success" || kind === "warning" || kind === "error") window.setTimeout(iosTick, 70);
}

const TAPPABLE = "button, a[href], summary, [role='button'], [role='tab'], label[for], input[type='checkbox'], input[type='radio']";

/** Light tap on every press of something tappable, and a buzz whenever an error message appears. */
export function installGlobalHaptics(root: HTMLElement): () => void {
  const onDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse") return;
    const target = event.target instanceof Element ? event.target.closest(TAPPABLE) : null;
    if (!target || (target as HTMLButtonElement).disabled || target.getAttribute("aria-disabled") === "true") return;
    haptic("tap");
  };
  root.addEventListener("pointerdown", onDown, { passive: true });
  const watcher = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of Array.from(record.addedNodes)) {
        if (node instanceof Element && (node.matches("[role='alert']") || node.querySelector("[role='alert']"))) { haptic("error"); return; }
      }
    }
  });
  watcher.observe(root, { childList: true, subtree: true });
  return () => { root.removeEventListener("pointerdown", onDown); watcher.disconnect(); };
}
