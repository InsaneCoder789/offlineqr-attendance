"use client";

import { CircleHelp, ShieldAlert, ShieldCheck, ShieldHalf } from "lucide-react";
import { isLevel, LEVEL_INFO, levelAccessibleLabel } from "@/lib/assurance-format";
import { Pill } from "./faculty/FacultyKit";

/** How sure are we that the student was in the room: High, OK or Review. Renders nothing when there is no rating. */
export function AssuranceBadge({ level, needsReview }: { level?: string | null; needsReview?: boolean }) {
  const effective = isLevel(level) ? level : needsReview ? "REVIEW" : null;
  if (!effective) return null;
  const info = LEVEL_INFO[effective];
  const Icon = effective === "HIGH" ? ShieldCheck : effective === "OK" ? ShieldHalf : needsReview ? ShieldAlert : CircleHelp;
  return (
    <span title={info.meaning} style={{ display: "inline-flex" }}>
      <Pill tone={info.tone} icon={Icon}>
        <span className="sr-only">{levelAccessibleLabel(effective)}</span>
        <span aria-hidden="true">{info.label}</span>
      </Pill>
    </span>
  );
}
