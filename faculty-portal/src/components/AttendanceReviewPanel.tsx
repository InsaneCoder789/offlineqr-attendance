"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, RefreshCw, ScanEye, ShieldQuestion, XCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { assuranceApi, type ReviewDecision, type ReviewItem, type SpotCheck } from "@/lib/assurance-api";
import { MIN_NOTE, SPOT_CHECK_MAX, SPOT_CHECK_MIN, estimateSpotCheck, formatExpiry, plainReason, validateNote, validateSpotCheckPercent } from "@/lib/assurance-format";
import { presentCount } from "@/lib/format";
import { usePortalData } from "./FacultyPortalProvider";
import { AssuranceBadge } from "./AssuranceBadge";
import { Banner, ErrorState, Pill, silk as styles, SkeletonRows, StateBlock } from "./faculty/FacultyKit";

const POLL_MS = 20_000;
const PRESETS = [5, 10, 20, 30];

type DecisionTarget = { item: ReviewItem; decision: ReviewDecision };

function useReviewList(sessionId: string, online: boolean, presentTotal: number) {
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      setItems(await assuranceApi.reviewList(sessionId));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The review list could not be loaded.");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [sessionId]);

  // Reload when the room fills up (new scans can add reviews), and on a slow timer while the tab is in view.
  useEffect(() => { if (online) void load(); }, [load, online, presentTotal]);
  useEffect(() => {
    if (!online) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, online]);

  return { items, error, loading, reload: () => void load() };
}

function DecisionDialog({ sessionId, target, onClose, onDone }: { sessionId: string; target: DecisionTarget | null; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState<string | null>(null);
  const identity = target ? `${target.item.student_id}:${target.decision}` : null;
  if (identity !== seen) { setSeen(identity); setNote(""); setTouched(false); setError(null); }
  const confirm = target?.decision === "CONFIRM";
  const noteError = validateNote(note, !confirm);

  async function submit() {
    if (!target) return;
    setTouched(true);
    if (noteError) return;
    setBusy(true);
    setError(null);
    try {
      await assuranceApi.decideReview(sessionId, target.item.student_id, target.decision, note.trim());
      onDone();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The decision could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className={`${styles.tokens} max-h-[92dvh] overflow-y-auto sm:max-w-md`}>
        <DialogHeader>
          <DialogTitle>{confirm ? "Confirm this student was present?" : "Reject this attendance?"}</DialogTitle>
          <DialogDescription>
            {target ? (confirm
              ? `${target.item.name} stays marked present and the flag is cleared.`
              : `${target.item.name} will no longer be counted as present. Use this when you know they were not in the room.`) : ""}
          </DialogDescription>
        </DialogHeader>
        <label className={styles.field}>
          <span className={styles.label}>Note</span>
          <textarea className={`${styles.input} ${styles.textarea}`} value={note} onChange={(event) => setNote(event.target.value)} onBlur={() => setTouched(true)} aria-invalid={touched && Boolean(noteError)} aria-describedby="review-note-help" placeholder={confirm ? "For example, I saw them in the third row" : "For example, they were not in the room at the start"} />
          <span id="review-note-help" className={touched && noteError ? styles.fieldError : styles.fieldHint}>{touched && noteError ? noteError : confirm ? "Optional. Kept with the record." : `Required, at least ${MIN_NOTE} characters. Kept with the record.`}</span>
        </label>
        {error ? <Banner tone="bad" title="Decision not saved">{error}</Banner> : null}
        <div className={styles.dialogFoot}>
          <button type="button" className={styles.btn} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className={confirm ? styles.btnPrimary : styles.btnDanger} disabled={busy || (touched && Boolean(noteError))} onClick={() => void submit()}>
            {busy ? <RefreshCw className={styles.spin} aria-hidden="true" /> : confirm ? <CheckCircle2 aria-hidden="true" /> : <XCircle aria-hidden="true" />}
            {busy ? "Saving" : confirm ? "Confirm present" : "Reject attendance"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SpotCheckDialog({ sessionId, open, present, onClose }: { sessionId: string; open: boolean; present: number; onClose: () => void }) {
  const [percent, setPercent] = useState("10");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SpotCheck | null>(null);
  const problem = validateSpotCheckPercent(percent);
  const estimate = problem ? 0 : estimateSpotCheck(present, Number(percent));

  const close = () => { setResult(null); setError(null); onClose(); };
  async function start() {
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await assuranceApi.startSpotCheck(sessionId, Number(percent)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The spot check could not be started.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) close(); }}>
      <DialogContent className={`${styles.tokens} max-h-[92dvh] overflow-y-auto sm:max-w-md`}>
        <DialogHeader>
          <DialogTitle>{result ? "Spot check started" : "Start a spot check?"}</DialogTitle>
          <DialogDescription>
            {result ? "The chosen students will be asked to scan the QR code again on their own phone." : "A few students who are already marked present are picked at random and asked to scan the QR code once more. Someone who is really in the room can do it in seconds. It is a quick way to catch a student who scanned and left."}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className={styles.spotResult} role="status">
            <strong>{result.selected} {result.selected === 1 ? "student was" : "students were"} picked</strong>
            <span>The check ends {formatExpiry(result.expires_at)}. Anyone who does not respond in time is flagged for you to review.</span>
          </div>
        ) : (
          <>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="spot-percent">Share of present students to check, in percent</label>
              <input id="spot-percent" className={styles.input} type="number" inputMode="numeric" min={SPOT_CHECK_MIN} max={SPOT_CHECK_MAX} step={1} value={percent} aria-invalid={Boolean(problem)} aria-describedby="spot-help" onChange={(event) => setPercent(event.target.value)} />
              <div className={styles.chips} role="group" aria-label="Common choices">
                {PRESETS.map((value) => <button key={value} type="button" className={styles.chip} aria-pressed={percent === String(value)} onClick={() => setPercent(String(value))}>{value} percent</button>)}
              </div>
              <span id="spot-help" className={problem ? styles.fieldError : styles.fieldHint} aria-live="polite">
                {problem ?? (present > 0 ? `About ${estimate} of the ${present} students marked present so far.` : "No one is marked present yet. The check picks from students present when you start it.")}
              </span>
            </div>
            {error ? <Banner tone="bad" title="Spot check not started">{error}</Banner> : null}
          </>
        )}
        <div className={styles.dialogFoot}>
          {result ? <button type="button" className={styles.btnPrimary} onClick={close}>Done</button> : (
            <>
              <button type="button" className={styles.btn} disabled={busy} onClick={close}>Cancel</button>
              <button type="button" className={styles.btnPrimary} disabled={busy || Boolean(problem)} onClick={() => void start()}>
                {busy ? <RefreshCw className={styles.spin} aria-hidden="true" /> : <ShieldQuestion aria-hidden="true" />}{busy ? "Starting" : "Start spot check"}
              </button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const STATE_LABEL: Record<string, { label: string; tone: "good" | "bad" | "warn" }> = {
  CONFIRMED: { label: "Confirmed present", tone: "good" },
  REJECTED: { label: "Attendance rejected", tone: "bad" },
};

/** Students the system could not be sure about, plus the spot check action. Shown on the live attendance page. */
export function AttendanceReviewPanel({ sessionId }: { sessionId: string }) {
  const { roster, online } = usePortalData();
  const present = presentCount(roster);
  const review = useReviewList(sessionId, online, present);
  const [target, setTarget] = useState<DecisionTarget | null>(null);
  const [spotOpen, setSpotOpen] = useState(false);
  const items = review.items;
  const waiting = items?.filter((item) => item.review_state === "PENDING" || item.review_state === "NONE").length ?? 0;

  return (
    <section className={styles.card} aria-labelledby="review-heading">
      <div className={styles.cardHead}>
        <div>
          <h2 id="review-heading" className={styles.cardTitle}>Check who was really here{items && waiting > 0 ? ` (${waiting})` : ""}</h2>
          <p className={styles.cardNote}>Everyone below is marked present, but we are less sure they were in the room. Decide for each one. You can also run a spot check to re-check a few students at random.</p>
        </div>
        <button type="button" className={styles.btn} disabled={!online} onClick={() => setSpotOpen(true)}><ShieldQuestion aria-hidden="true" />Spot check</button>
      </div>
      {!online ? <div style={{ padding: "0 1.25rem" }}><Banner title="You are offline">Reviews and spot checks need a connection. Reconnect to use them.</Banner></div> : null}
      {review.error && items ? <div style={{ padding: "0.75rem 1.25rem 0" }}><Banner tone="bad" title="Could not refresh the list">{review.error}</Banner></div> : null}
      {!items && review.loading && online ? <SkeletonRows rows={2} height="4rem" label="Loading students to check" /> : null}
      {!items && review.error && online ? <ErrorState title="The review list could not load" message={review.error} onRetry={review.reload} busy={review.loading} /> : null}
      {!items && !online ? <StateBlock icon={ScanEye} title="Review list not loaded" text="It loads once you are back online." /> : null}
      {items && items.length === 0 ? <StateBlock icon={CheckCircle2} title="No one needs a second look" text="Every student marked present so far has strong enough evidence. This list updates as more students scan." /> : null}
      {items && items.length > 0 ? (
        <ul className={styles.reviewList} aria-label="Students to check">
          {items.map((item) => {
            const decided = STATE_LABEL[item.review_state];
            return (
              <li key={item.student_id} className={styles.reviewItem}>
                <div style={{ minWidth: 0 }}>
                  <div className={styles.reviewWho}>
                    <span className={styles.personName}>{item.name}</span>
                    <span className={`${styles.mono} ${styles.muted}`}>{item.roll_number}</span>
                    <AssuranceBadge level={item.assurance_level} needsReview />
                    {decided ? <Pill tone={decided.tone}>{decided.label}</Pill> : null}
                  </div>
                  {item.reasons.length > 0 ? (
                    <ul className={styles.reviewReasons} aria-label={`Why ${item.name} was flagged`}>{item.reasons.map((reason) => <li key={reason}>{plainReason(reason)}</li>)}</ul>
                  ) : <p className={styles.reviewReasons} style={{ listStyle: "none", paddingLeft: 0 }}>No detail was recorded for this flag.</p>}
                </div>
                {!decided ? (
                  <div className={styles.reviewActions}>
                    <button type="button" className={styles.btnPrimary} disabled={!online} onClick={() => setTarget({ item, decision: "CONFIRM" })} aria-label={`Confirm ${item.name}, roll ${item.roll_number}, was present`}><CheckCircle2 aria-hidden="true" />Confirm</button>
                    <button type="button" className={styles.btnDanger} disabled={!online} onClick={() => setTarget({ item, decision: "REJECT" })} aria-label={`Reject attendance for ${item.name}, roll ${item.roll_number}`}><XCircle aria-hidden="true" />Reject</button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      <DecisionDialog sessionId={sessionId} target={target} onClose={() => setTarget(null)} onDone={review.reload} />
      <SpotCheckDialog sessionId={sessionId} open={spotOpen} present={present} onClose={() => { setSpotOpen(false); review.reload(); }} />
    </section>
  );
}
