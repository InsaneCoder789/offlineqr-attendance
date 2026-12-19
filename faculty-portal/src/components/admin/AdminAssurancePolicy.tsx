"use client";

import { useState } from "react";
import { assuranceApi, type CoursePolicy, type PolicyResponse } from "@/lib/assurance-api";
import { KIND_INFO, REQUIRABLE_KINDS, describePolicy, kindLabel, parsePolicy, samePolicy, validatePolicy, type Policy } from "@/lib/assurance-format";
import { Pill, silk as styles, type Resource } from "./AdminKit";
import { ConfirmDialog, SectionState } from "./AdminAssuranceKit";

const DEFAULT_SCOPE = "";

function requiredText(policy: Policy): string {
  return policy.require_kinds.length ? policy.require_kinds.map((kind) => kindLabel(kind)).join(", ") : "None";
}

function PolicyForm({ scope, scopeName, initial, online, onSaved }: { scope: string; scopeName: string; initial: Policy; online: boolean; onSaved: () => void }) {
  const [minOk, setMinOk] = useState(String(initial.min_ok));
  const [minHigh, setMinHigh] = useState(String(initial.min_high));
  const [kinds, setKinds] = useState<string[]>(initial.require_kinds);
  const [touched, setTouched] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const draft = { min_ok: minOk, min_high: minHigh, require_kinds: kinds };
  const errors = validatePolicy(draft);
  const valid = Object.keys(errors).length === 0;
  const parsed = valid ? parsePolicy(draft) : null;
  const unchanged = parsed ? samePolicy(parsed, initial) : false;
  const show = (message?: string) => (touched ? message : undefined);

  async function save() {
    if (!parsed) return;
    setBusy(true);
    setError(null);
    try {
      await assuranceApi.savePolicy({ ...parsed, course_offering_id: scope === DEFAULT_SCOPE ? null : scope });
      setConfirming(false);
      setSaved(true);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The policy could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.formPad} noValidate onSubmit={(event) => { event.preventDefault(); setTouched(true); setSaved(false); if (valid && !unchanged) setConfirming(true); }}>
      <div className={styles.formGrid}>
        <label className={styles.field}>
          <span className={styles.label}>Lowest score for OK</span>
          <input className={styles.input} inputMode="numeric" value={minOk} aria-invalid={Boolean(show(errors.min_ok))} aria-describedby="policy-ok-help" onChange={(event) => { setMinOk(event.target.value); setSaved(false); }} onBlur={() => setTouched(true)} />
          <span id="policy-ok-help" className={show(errors.min_ok) ? styles.fieldError : styles.cardNote} style={{ margin: 0 }}>{show(errors.min_ok) ?? "Students scoring below this are flagged for review. 0 to 100."}</span>
        </label>
        <label className={styles.field}>
          <span className={styles.label}>Lowest score for High</span>
          <input className={styles.input} inputMode="numeric" value={minHigh} aria-invalid={Boolean(show(errors.min_high))} aria-describedby="policy-high-help" onChange={(event) => { setMinHigh(event.target.value); setSaved(false); }} onBlur={() => setTouched(true)} />
          <span id="policy-high-help" className={show(errors.min_high) ? styles.fieldError : styles.cardNote} style={{ margin: 0 }}>{show(errors.min_high) ?? "Must be higher than the OK score. 0 to 100."}</span>
        </label>
      </div>

      <fieldset className={styles.checkList} aria-describedby="policy-kinds-help">
        <legend className={styles.label} style={{ marginBottom: "0.5rem" }}>Evidence that must be present</legend>
        <p id="policy-kinds-help" className={styles.cardNote} style={{ margin: "0 0 0.25rem" }}>A student without a ticked item is flagged for review, whatever their score. Leave all unticked unless the course really needs it. Requiring one that some phones cannot give, such as the room beacon, will flag honest students.</p>
        {REQUIRABLE_KINDS.map((kind) => (
          <label key={kind} className={styles.checkItem}>
            <input type="checkbox" checked={kinds.includes(kind)} onChange={(event) => { setKinds(event.target.checked ? [...kinds, kind] : kinds.filter((item) => item !== kind)); setSaved(false); }} />
            <span><strong>{KIND_INFO[kind].label}</strong><span>{KIND_INFO[kind].explain}</span></span>
          </label>
        ))}
        {show(errors.require_kinds) ? <p className={styles.fieldError}>{errors.require_kinds}</p> : null}
      </fieldset>

      <p className={styles.sectionIntro} aria-live="polite"><strong>What this means: </strong>{parsed ? describePolicy(parsed) : "Fix the highlighted fields to see what this policy does."}</p>

      <div className={styles.formActions}>
        <button type="submit" className={styles.btnPrimary} disabled={!online || (touched && !valid)}>Review and save</button>
        <button type="button" className={styles.btn} disabled={unchanged && !touched} onClick={() => { setMinOk(String(initial.min_ok)); setMinHigh(String(initial.min_high)); setKinds(initial.require_kinds); setTouched(false); setSaved(false); }}>Reset changes</button>
        {!online ? <span className={styles.cardNote} style={{ margin: 0 }}>You are offline. Reconnect to save.</span> : null}
        {saved ? <span role="status" className={styles.status}><span className={styles.dot} aria-hidden="true" />Policy saved</span> : null}
        {touched && valid && unchanged ? <span className={styles.cardNote} style={{ margin: 0 }}>Nothing has changed yet.</span> : null}
      </div>

      <ConfirmDialog
        open={confirming}
        title={`Save the policy for ${scopeName}?`}
        description="This changes how attendance is rated. Teachers may see more or fewer students flagged for review."
        confirmLabel="Save policy"
        busyLabel="Saving"
        busy={busy}
        error={error}
        onConfirm={() => void save()}
        onClose={() => { setConfirming(false); setError(null); }}
      >
        {parsed ? (
          <dl className={styles.facts} style={{ margin: 0 }}>
            <div className={styles.fact}><dt>Before</dt><dd>OK from {initial.min_ok}, High from {initial.min_high}</dd></div>
            <div className={styles.fact}><dt>After</dt><dd>OK from {parsed.min_ok}, High from {parsed.min_high}</dd></div>
            <div className={styles.fact}><dt>Required evidence before</dt><dd>{requiredText(initial)}</dd></div>
            <div className={styles.fact}><dt>Required evidence after</dt><dd>{requiredText(parsed)}</dd></div>
          </dl>
        ) : null}
      </ConfirmDialog>
    </form>
  );
}

export function AdminAssurancePolicy({ resource, search, onSearch }: { resource: Resource<PolicyResponse>; search: string; onSearch: (value: string) => void }) {
  const [scope, setScope] = useState(DEFAULT_SCOPE);
  const [picked, setPicked] = useState<CoursePolicy | null>(null);
  const [removing, setRemoving] = useState<CoursePolicy | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const choose = (item: CoursePolicy | null) => { setScope(item ? item.course_offering_id : DEFAULT_SCOPE); setPicked(item); setVersion((value) => value + 1); };
  async function remove() {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      await assuranceApi.removePolicyOverride(removing.course_offering_id);
      if (scope === removing.course_offering_id) choose(null);
      setRemoving(null);
      resource.reload();
    } catch (cause) {
      setRemoveError(cause instanceof Error ? cause.message : "The override could not be removed.");
    } finally {
      setRemoveBusy(false);
    }
  }
  const [version, setVersion] = useState(0);
  const data = resource.data;
  const course = data?.courses.find((item) => item.course_offering_id === scope) ?? (picked?.course_offering_id === scope ? picked : undefined);
  const effective = scope === DEFAULT_SCOPE ? data?.default : course?.policy;
  const scopeName = scope === DEFAULT_SCOPE ? "the whole institution" : course?.course_code ?? "this course";

  return (
    <section className={`${styles.card} ${styles.busyBox}`} data-busy={resource.refreshing ? "true" : "false"} aria-labelledby="assurance-policy-heading">
      <div className={styles.cardHead}>
        <div>
          <h2 id="assurance-policy-heading" className={styles.cardTitle}>Policy</h2>
          <p className={styles.cardNote}>Each kind of evidence adds points toward a score out of 100. The score decides the level. Set the default for the institution, and change it for a single course if that course needs something different.</p>
        </div>
      </div>
      <SectionState resource={resource} rows={4} />
      {data && effective ? (
        <>
          <div className={styles.formPad} style={{ paddingBottom: 0 }}>
            <div className={styles.formGrid} style={{ maxWidth: "40rem" }}>
              <label className={styles.field}>
                <span className={styles.label}>Find a course</span>
                <input className={styles.input} type="search" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Course code" />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>Applies to</span>
                <select className={styles.select} value={scope} onChange={(event) => choose(event.target.value === DEFAULT_SCOPE ? null : data.courses.find((item) => item.course_offering_id === event.target.value) ?? null)}>
                  <option value={DEFAULT_SCOPE}>Whole institution (default)</option>
                  {picked && !data.courses.some((item) => item.course_offering_id === picked.course_offering_id) ? <option value={picked.course_offering_id}>{picked.course_code}</option> : null}
                  {data.courses.map((item) => <option key={item.course_offering_id} value={item.course_offering_id}>{item.course_code}{item.is_override ? " (own policy)" : ""}</option>)}
                </select>
              </label>
            </div>
            {scope !== DEFAULT_SCOPE ? <p className={styles.cardNote} style={{ margin: 0 }}>{course?.is_override ? `${scopeName} has its own policy. Saving updates it.` : `Saving here gives ${scopeName} its own policy. Other courses keep using the institution default.`}</p> : null}
          </div>
          <PolicyForm key={`${scope}:${version}`} scope={scope} scopeName={scopeName} initial={effective} online={resource.online} onSaved={() => { resource.reload(); }} />
          {data.courses.length > 0 ? (
            <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Policy for each course">
              <table className={styles.table}>
                <caption className="sr-only">Policy for each course</caption>
                <thead><tr><th scope="col">Course</th><th scope="col">OK from</th><th scope="col">High from</th><th scope="col">Required evidence</th><th scope="col">Policy</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
                <tbody>
                  {data.courses.map((item) => {
                    const custom = item.is_override ?? !samePolicy(item.policy, data.default);
                    return (
                      <tr key={item.course_offering_id}>
                        <th scope="row" className={`${styles.mono} ${styles.strong}`}>{item.course_code}</th>
                        <td>{item.policy.min_ok}</td>
                        <td>{item.policy.min_high}</td>
                        <td style={{ maxWidth: "18rem" }}>{requiredText(item.policy)}</td>
                        <td>{custom ? <Pill tone="warn">Override</Pill> : <Pill>Uses default</Pill>}</td>
                        <td><button type="button" className={styles.btn} onClick={() => choose(item)} aria-label={`Edit the policy for ${item.course_code}`}>Edit</button>{custom ? <button type="button" className={styles.btnDanger} style={{ marginLeft: "0.375rem" }} disabled={!resource.online} onClick={() => { setRemoveError(null); setRemoving(item); }} aria-label={`Remove the override for ${item.course_code}`}>Remove override</button> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <p className={styles.cardNote} style={{ padding: "1rem 1.5rem" }}>{search ? "No course matches that search." : "No courses found."}</p>}
          <ConfirmDialog
            open={removing !== null}
            title="Remove this override?"
            description={removing ? `${removing.course_code} goes back to the institution default: OK from ${data.default.min_ok}, High from ${data.default.min_high}.` : ""}
            confirmLabel="Remove override"
            busyLabel="Removing"
            tone="danger"
            busy={removeBusy}
            error={removeError}
            onConfirm={() => void remove()}
            onClose={() => { setRemoving(null); setRemoveError(null); }}
          />
        </>
      ) : null}
    </section>
  );
}
