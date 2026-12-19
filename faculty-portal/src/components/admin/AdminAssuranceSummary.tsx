"use client";

import { LEVELS, LEVEL_INFO, KIND_INFO, dailyBars, kindLabel, levelShares, summaryText, totalOf, type AssuranceSummary } from "@/lib/assurance-format";
import { formatCount } from "@/lib/admin-format";
import { silk as styles, type Resource } from "./AdminKit";
import { SectionState } from "./AdminAssuranceKit";

const CHART_W = 600;
const CHART_H = 140;

function shortDate(value: string): string {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(date);
}

function LevelSplit({ summary, days }: { summary: AssuranceSummary; days: number }) {
  const total = totalOf(summary.levels);
  const shares = levelShares(summary.levels);
  const text = summaryText(summary.levels, days);
  return (
    <div className={styles.section}>
      <div className={styles.levelBar} role="img" aria-label={text}>
        {LEVELS.map((level) => <span key={level} data-empty={summary.levels[level] === 0} style={{ width: `${total ? (summary.levels[level] / total) * 100 : 0}%`, background: LEVEL_INFO[level].color }} />)}
      </div>
      <ul className={styles.legendList} aria-label="Assurance levels">
        {LEVELS.map((level) => (
          <li key={level} className={styles.legendItem}>
            <span className={styles.legendHead}><span className={styles.swatch} style={{ background: LEVEL_INFO[level].color }} aria-hidden="true" />{LEVEL_INFO[level].label}</span>
            <span className={styles.legendValue}>{formatCount(summary.levels[level])}<span className={styles.muted} style={{ fontSize: "0.8125rem", fontWeight: 600 }}> {total ? `${shares[level]}%` : ""}</span></span>
            <span className={styles.cardNote} style={{ margin: 0 }}>{LEVEL_INFO[level].meaning}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DailyChart({ summary }: { summary: AssuranceSummary }) {
  const days = summary.daily;
  if (days.length < 2) return null;
  const bars = dailyBars(days, CHART_H);
  const step = CHART_W / days.length;
  const barW = Math.max(2, Math.min(28, step * 0.7));
  const label = `Daily attendance records by assurance level, from ${shortDate(days[0].date)} to ${shortDate(days[days.length - 1].date)}. The table below the chart has the same numbers.`;
  const ticks = [0, Math.floor((days.length - 1) / 2), days.length - 1].filter((value, index, all) => all.indexOf(value) === index);
  return (
    <div className={styles.section}>
      <h3 className={styles.subHead}>By day</h3>
      <div className={styles.chartBox}>
        <svg viewBox={`0 0 ${CHART_W} ${CHART_H + 24}`} role="img" aria-label={label} focusable="false">
          <line x1="0" x2={CHART_W} y1={CHART_H} y2={CHART_H} stroke="#dde8e1" />
          {bars.map((bar, index) => (
            <g key={bar.date} transform={`translate(${index * step + (step - barW) / 2},0)`}>
              {bar.segments.filter((segment) => segment.height > 0).map((segment) => <rect key={segment.level} x="0" y={segment.y} width={barW} height={segment.height} fill={LEVEL_INFO[segment.level].color} />)}
            </g>
          ))}
          {ticks.map((index) => <text key={index} className={styles.chartAxis} x={index * step + step / 2} y={CHART_H + 16} textAnchor={index === 0 ? "start" : index === days.length - 1 ? "end" : "middle"}>{shortDate(days[index].date)}</text>)}
        </svg>
      </div>
      <details className={styles.details}>
        <summary>Show the numbers as a table</summary>
        <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Daily assurance table">
          <table className={styles.table}>
            <thead><tr><th scope="col">Day</th>{LEVELS.map((level) => <th key={level} scope="col">{LEVEL_INFO[level].label}</th>)}</tr></thead>
            <tbody>{days.map((day) => <tr key={day.date}><th scope="row" className={styles.nowrap}>{shortDate(day.date)}</th>{LEVELS.map((level) => <td key={level}>{formatCount(day[level])}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function EvidenceMix({ summary }: { summary: AssuranceSummary }) {
  const peak = Math.max(1, ...summary.by_kind.map((row) => row.count));
  return (
    <div className={styles.section}>
      <div>
        <h3 className={styles.subHead}>Evidence mix</h3>
        <p className={styles.cardNote}>How often each kind of evidence backed up an attendance record. A healthy mix leans on evidence that is hard to fake, such as the phone's own key or the room beacon.</p>
      </div>
      {summary.by_kind.length === 0 ? <p className={styles.cardNote}>No evidence recorded in this range.</p> : (
        <dl style={{ display: "grid", gap: "0.75rem", margin: 0 }}>
          {summary.by_kind.map((row) => (
            <div key={row.kind} className={styles.kindRow}>
              <dt title={KIND_INFO[row.kind]?.explain}>{kindLabel(row.kind)}</dt>
              <div className={styles.bar} aria-hidden="true" style={{ minWidth: 0 }}><div className={styles.barFill} style={{ width: `${(row.count / peak) * 100}%` }} /></div>
              <dd>{formatCount(row.count)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export function AdminAssuranceSummary({ resource, days }: { resource: Resource<AssuranceSummary>; days: number }) {
  const data = resource.data;
  return (
    <section className={`${styles.card} ${styles.busyBox}`} data-busy={resource.refreshing ? "true" : "false"} aria-labelledby="assurance-summary-heading">
      <div className={styles.cardHead}>
        <div>
          <h2 id="assurance-summary-heading" className={styles.cardTitle}>How sure are we that students were in the room?</h2>
          <p className={styles.cardNote}>Every attendance record gets a level from the evidence collected when the student scanned. A low level never removes attendance. It asks the teacher to take a look.</p>
        </div>
      </div>
      <SectionState resource={resource} rows={4} empty={{ when: (value) => totalOf(value.levels) === 0 && value.open_reviews === 0 && value.open_anomalies === 0, title: "No attendance in this range", text: "Choose a longer range, or come back after the next class." }} />
      {data && !(totalOf(data.levels) === 0 && data.open_reviews === 0 && data.open_anomalies === 0) ? (
        <div className={styles.formPad}>
          <section aria-label="Open items" className={styles.counts4}>
            <div className={styles.count}><p className={styles.countLabel}>Waiting for a teacher decision</p><p className={`${styles.countValue} ${data.open_reviews > 0 ? styles.countHot : ""}`}>{formatCount(data.open_reviews)}</p></div>
            <div className={styles.count}><p className={styles.countLabel}>Unusual patterns to look at</p><p className={`${styles.countValue} ${data.open_anomalies > 0 ? styles.countHot : ""}`}>{formatCount(data.open_anomalies)}</p></div>
            <div className={styles.count}><p className={styles.countLabel}>Attendance records in range</p><p className={styles.countValue}>{formatCount(totalOf(data.levels))}</p></div>
          </section>
          <LevelSplit summary={data} days={days} />
          <DailyChart summary={data} />
          <EvidenceMix summary={data} />
        </div>
      ) : null}
    </section>
  );
}
