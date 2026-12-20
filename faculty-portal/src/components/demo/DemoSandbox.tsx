"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ATTACKS, type Attack } from "@/lib/demo/attacks";
import { ACTORS, MIN_HIGH, MIN_OK, Sandbox, type ActorId, type Mode, type Outcome } from "@/lib/demo/sandbox";
import s from "./demo.module.css";

const LEVEL_TEXT = { HIGH: "High confidence", OK: "Looks right", REVIEW: "Needs teacher review" } as const;
const SPOTS: Record<ActorId, [number, number]> = { asha: [110, 205], meera: [210, 225], kabir: [310, 205], ravi: [560, 80], nisha: [540, 220], dev: [640, 220] };

function Badge({ outcome }: { outcome: Outcome }) {
  if (outcome.result === "REJECTED") return <span className={`${s.badge} ${s.bad}`}>Refused</span>;
  if (outcome.result === "ALREADY_ACCEPTED") return <span className={`${s.badge} ${s.neutral}`}>Already recorded</span>;
  const cls = outcome.level === "HIGH" ? s.good : outcome.level === "OK" ? s.ok : s.warn;
  return <span className={`${s.badge} ${cls}`}>{LEVEL_TEXT[outcome.level!]}</span>;
}

function Gauge({ total }: { total: number }) {
  return (
    <div className={s.gauge} role="img" aria-label={`${total} points. Review below ${MIN_OK}, looks right from ${MIN_OK}, high from ${MIN_HIGH}.`}>
      <div className={s.gaugeTrack}>
        <span className={s.gaugeFill} style={{ width: `${Math.min(100, total)}%` }} />
        <span className={s.tick} style={{ left: `${MIN_OK}%` }} />
        <span className={s.tick} style={{ left: `${MIN_HIGH}%` }} />
      </div>
      <div className={s.gaugeLabels}><span>0</span><span style={{ left: `${MIN_OK}%` }}>{MIN_OK}</span><span style={{ left: `${MIN_HIGH}%` }}>{MIN_HIGH}</span><span className={s.end}>100</span></div>
    </div>
  );
}

function Trace({ outcome }: { outcome: Outcome }) {
  return (
    <div className={s.result} aria-live="polite">
      <div className={s.resultHead}>
        <div>
          <p className={s.resultTitle}>
            {outcome.actorId !== outcome.claimedId
              ? `${ACTORS.find((a) => a.id === outcome.actorId)!.name} scanning as ${ACTORS.find((a) => a.id === outcome.claimedId)!.name}`
              : `${ACTORS.find((a) => a.id === outcome.actorId)!.name}'s scan`}
          </p>
          <p className={s.resultMsg}>{outcome.message}{outcome.code ? ` (${outcome.code})` : ""}</p>
        </div>
        <Badge outcome={outcome} />
      </div>
      <div className={s.traceGrid}>
        <ol className={s.steps}>
          {outcome.steps.map((step, i) => (
            <li key={`${step.id}-${i}`} className={`${s.step} ${step.status === "fail" ? s.stepFail : step.status === "skip" ? s.stepSkip : ""}`} style={{ animationDelay: `${i * 70}ms` }}>
              <span className={s.mark} aria-hidden="true">{step.status === "pass" ? "✓" : step.status === "fail" ? "✕" : "–"}</span>
              <div>
                <p className={s.stepTitle}>{step.title}<span className={s.ms}>{step.ms < 1 ? "under 1 ms" : `${step.ms.toFixed(1)} ms`}</span></p>
                <p className={s.stepDetail}>{step.detail}</p>
                {step.facts.length > 0 && (
                  <dl className={s.facts}>{step.facts.map(([k, v]) => (<div key={k}><dt>{k}</dt><dd>{v}</dd></div>))}</dl>
                )}
              </div>
            </li>
          ))}
        </ol>
        {outcome.evidence.length > 0 && (
          <div className={s.ladder}>
            <p className={s.ladderTitle}>Evidence collected</p>
            <ul>
              {outcome.evidence.map((e) => (
                <li key={e.kind} className={e.verified ? s.got : s.missing}>
                  <span className={s.pts}>{e.verified ? `+${e.points}` : "0"}</span>
                  <span><strong>{e.label}</strong><small>{e.note}</small></span>
                </li>
              ))}
            </ul>
            <p className={s.total}>{outcome.total} <span>of 100 points</span></p>
            <Gauge total={outcome.total} />
          </div>
        )}
      </div>
    </div>
  );
}

export function DemoSandbox() {
  const boxRef = useRef<Sandbox | null>(null);
  const [ready, setReady] = useState(false);
  const [mode, setModeState] = useState<Mode>("hybrid");
  const [actor, setActor] = useState<ActorId>("asha");
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState<Outcome | null>(null);
  const [attack, setAttack] = useState<{ id: string; outcome: Outcome; held: boolean; mode: Mode } | null>(null);
  const [tally, setTally] = useState<Record<string, { held: boolean; code: string; mode: Mode }>>({});
  const [roster, setRoster] = useState<Sandbox["roster"]>([]);

  useEffect(() => { void Sandbox.create().then((box) => { boxRef.current = box; setReady(true); }); }, []);

  const syncRoster = () => setRoster([...(boxRef.current?.roster ?? [])]);
  const setMode = (next: Mode) => { if (boxRef.current) boxRef.current.mode = next; setModeState(next); setTally({}); };
  const newClass = () => { boxRef.current?.reset(); setScan(null); setAttack(null); setTally({}); syncRoster(); };

  const runScan = useCallback(async () => {
    if (!boxRef.current || busy) return;
    setBusy(true);
    try { setScan(await boxRef.current.scan(actor)); syncRoster(); } finally { setBusy(false); }
  }, [actor, busy]);

  const runAttack = useCallback(async (item: Attack) => {
    const box = boxRef.current;
    if (!box || busy) return;
    setBusy(true);
    try {
      const outcome = await item.run(box);
      const held = item.held(outcome, box);
      setAttack({ id: item.id, outcome, held, mode: box.mode });
      setTally((t) => ({ ...t, [item.id]: { held, code: outcome.code ?? outcome.level ?? outcome.result, mode: box.mode } }));
      syncRoster();
    } finally { setBusy(false); }
  }, [busy]);

  const who = ACTORS.find((a) => a.id === actor)!;
  const activeAttack = attack ? ATTACKS.find((a) => a.id === attack.id)! : null;

  return (
    <div className={s.root}>
      <a className={s.skip} href="#scan">Skip to the scan</a>
      <header className={s.top}>
        <div className={s.topInner}>
          <p className={s.brand}>OfflineQR attendance, web presence sandbox</p>
          <div className={s.controls}>
            <div className={s.segment} role="group" aria-label="How the server checks scans">
              <button type="button" aria-pressed={mode === "classical"} onClick={() => setMode("classical")}>Passkey only</button>
              <button type="button" aria-pressed={mode === "hybrid"} onClick={() => setMode("hybrid")}>Passkey and post-quantum</button>
            </div>
            <button type="button" className={s.quiet} onClick={newClass}>Start a new class</button>
          </div>
        </div>
      </header>

      <main className={s.main}>
        <section className={s.hero} aria-labelledby="problem">
          <h1 id="problem">A browser cannot prove which phone it is. So the server collects evidence instead.</h1>
          <p className={s.lede}>
            Everything below runs in your browser with real cryptography and no server, so nothing here touches attendance data.
            Scan as someone, try to cheat, then switch the checks on the bar above and watch the answer change.
          </p>
          <table className={s.compare}>
            <caption className={s.srOnly}>What the server can trust, app against browser</caption>
            <thead><tr><th scope="col">The server wants to know</th><th scope="col">Native app</th><th scope="col">Browser</th></tr></thead>
            <tbody>
              <tr><th scope="row">Which phone signed this</th><td>A key locked in the phone's chip, bound to the student</td><td>A passkey, and the browser can be scripted or emulated</td></tr>
              <tr><th scope="row">Is the phone genuine</th><td>Hardware attestation from the manufacturer</td><td>Mostly unavailable</td></tr>
              <tr><th scope="row">Was it in the room</th><td>Signed QR code only</td><td>Needs extra evidence: Wi-Fi, a room beacon, the network address</td></tr>
              <tr><th scope="row">Still trustworthy in 15 years</th><td>Elliptic-curve signatures, breakable by a quantum computer</td><td>Same, unless a post-quantum signature is added</td></tr>
            </tbody>
          </table>
        </section>

        <section className={s.section} aria-labelledby="classroom">
          <h2 id="classroom">The classroom</h2>
          <p className={s.sectionLead}>Choose who is scanning. Where they are decides what the server can see about them.</p>
          <div className={s.mapWrap}>
            <svg className={s.map} viewBox="0 0 720 300" role="group" aria-label="Map of room 204, hostel B and home">
              <rect x="10" y="10" width="420" height="280" rx="14" className={s.zone} />
              <text x="28" y="38" className={s.zoneName}>Room 204</text>
              <rect x="115" y="50" width="190" height="30" rx="6" className={s.screen} />
              <text x="210" y="70" textAnchor="middle" className={s.small}>Teacher screen, QR code</text>
              <circle cx="390" cy="60" r="14" className={s.ap} /><text x="390" y="92" textAnchor="middle" className={s.small}>Wi-Fi access point</text>
              <rect x="44" y="52" width="22" height="22" rx="5" className={s.beacon} /><text x="55" y="92" textAnchor="middle" className={s.small}>Beacon</text>
              <rect x="450" y="10" width="260" height="130" rx="14" className={s.zoneOutside} /><text x="468" y="38" className={s.zoneName}>Hostel B</text>
              <rect x="450" y="160" width="260" height="130" rx="14" className={s.zoneOutside} /><text x="468" y="188" className={s.zoneName}>Away from campus</text>
              {ACTORS.map((a) => {
                const [x, y] = SPOTS[a.id];
                const on = a.id === actor;
                return (
                  <g key={a.id} role="button" tabIndex={0} aria-pressed={on} aria-label={`${a.name}, ${a.role}`} className={`${s.person} ${on ? s.personOn : ""}`}
                    onClick={() => setActor(a.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setActor(a.id); } }}>
                    <circle cx={x} cy={y} r={on ? 24 : 20} />
                    <text x={x} y={y + 5} textAnchor="middle" className={s.initial}>{a.name[0]}</text>
                    <text x={x} y={y + 40} textAnchor="middle" className={s.small}>{a.name}</text>
                  </g>
                );
              })}
            </svg>
            <aside className={s.profile}>
              <h3>{who.name}, {who.role.toLowerCase()}</h3>
              <p>{who.story}</p>
              <dl className={s.facts}>
                <div><dt>On the room's Wi-Fi</dt><dd>{who.wifiInRoom ? "Yes" : "No"}</dd></div>
                <div><dt>Reaches the room beacon</dt><dd>{who.beacon ? "Yes" : "No"}</dd></div>
                <div><dt>On the campus network</dt><dd>{who.campusNetwork ? "Yes" : "No"}</dd></div>
                <div><dt>Registered passkey</dt><dd>{who.registered ? "Yes" : "No"}</dd></div>
              </dl>
            </aside>
          </div>
        </section>

        <section className={s.section} id="scan" aria-labelledby="scanning">
          <h2 id="scanning">Scan the QR code</h2>
          <p className={s.sectionLead}>The phone signs the scan, the server checks every claim, and the evidence adds up to a level.</p>
          <button type="button" className={s.primary} onClick={runScan} disabled={!ready || busy}>{ready ? `Scan as ${who.name}` : "Preparing keys"}</button>
          {scan ? <Trace outcome={scan} /> : <p className={s.empty}>Nothing scanned yet. Pick Asha and scan to see an ordinary attendance, then try Ravi and Meera.</p>}
        </section>

        <section className={s.section} aria-labelledby="attacks">
          <h2 id="attacks">The attack lab</h2>
          <p className={s.sectionLead}>
            Each card is something a student or a script might try. Cards marked quantum only hold when the bar above is set to
            passkey and post-quantum. Flip it to passkey only and run them again.
          </p>
          <ul className={s.attacks}>
            {ATTACKS.map((item) => {
              const t = tally[item.id];
              return (
                <li key={item.id} className={`${s.attackCard} ${attack?.id === item.id ? s.attackOn : ""}`}>
                  <div>
                    <h3>{item.title}{item.quantum && <span className={s.chip}>Quantum</span>}</h3>
                    <p>{item.story}</p>
                    <p className={s.expect}><strong>A healthy system:</strong> {item.expected}</p>
                  </div>
                  <div className={s.attackSide}>
                    <button type="button" className={s.secondary} onClick={() => runAttack(item)} disabled={!ready || busy}>Run attack</button>
                    {t && <span className={`${s.badge} ${t.held ? s.good : s.bad}`}>{t.held ? "The system held" : "The system failed"}<small>{t.code}</small></span>}
                  </div>
                </li>
              );
            })}
          </ul>
          {attack && activeAttack && (
            <>
              <p className={`${s.verdict} ${attack.held ? s.verdictGood : s.verdictBad}`}>
                {attack.held ? `The system held in ${attack.mode === "hybrid" ? "hybrid" : "passkey-only"} mode.` : `The system failed in ${attack.mode === "hybrid" ? "hybrid" : "passkey-only"} mode.`}{" "}
                {!attack.held && activeAttack.id === "proxy" ? "Kabir got Nisha marked present with high confidence. Switch to passkey and post-quantum and run it again." : ""}
              </p>
              <Trace outcome={attack.outcome} />
            </>
          )}
        </section>

        <section className={s.section} aria-labelledby="board">
          <h2 id="board">What the teacher sees</h2>
          {roster.length === 0 ? <p className={s.empty}>No one has been recorded in this class yet.</p> : (
            <table className={s.board}>
              <thead><tr><th scope="col">Student</th><th scope="col">Points</th><th scope="col">Level</th><th scope="col">Scanned on</th></tr></thead>
              <tbody>
                {roster.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.name}</th><td>{r.total}</td>
                    <td><span className={`${s.badge} ${r.level === "HIGH" ? s.good : r.level === "OK" ? s.ok : s.warn}`}>{LEVEL_TEXT[r.level]}</span></td>
                    <td>{r.via === r.id ? "Their own phone" : `${ACTORS.find((a) => a.id === r.via)!.name}'s phone`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <footer className={s.foot}>
          <h2>What is real here and what is modelled</h2>
          <p><strong>Real:</strong> the challenge derivation used by the student app, ECDSA P-256 signatures from your browser's crypto, ML-DSA-65 post-quantum signatures, and every check the server makes.</p>
          <p><strong>Modelled:</strong> the phone's secure chip, the campus network, the room beacon, and the quantum computer. The sandbox hands the attacker Nisha's private passkey, which is what a quantum computer would compute from her public key. No such computer exists today. The point scores copy the real engine.</p>
        </footer>
      </main>
    </div>
  );
}
