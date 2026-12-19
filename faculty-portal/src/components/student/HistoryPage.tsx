"use client";

import Link from "next/link";
import { formatWhen } from "@/lib/student/copy";
import { useStudent } from "./StudentProvider";
import { Loading, StateChip, useGuard } from "./StudentUi";
import s from "./student.module.css";

export function HistoryPage() {
  const st = useStudent();
  const ok = useGuard({ session: true });
  if (!ok) return <Loading />;


  return (
    <>
      <p className={s.lead}>Each scan from this phone and where it is now.</p>
      <section className={s.card} aria-labelledby="mine-h">
        <h2 className={s.heading} id="mine-h">Scans from this phone</h2>
        {st.proofs.length === 0 ? <p className={s.lead}>No scans on this phone yet.</p> : (
          <ul className={s.list}>
            {st.proofs.map((p) => (
              <li key={p.proof_id} className={s.historyRow}>
                <Link href={`/student/receipt?id=${encodeURIComponent(p.proof_id)}`}>
                <div className={s.itemMain}><div className={s.itemTitle}>{p.course_label ?? "Class scan"}</div><div className={s.itemSub}>{formatWhen(p.captured_at)}{p.kind === "spot_check" ? ", re-check" : ""}</div></div>
                <StateChip state={p.state} /></Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
