import type { LucideIcon } from "lucide-react";
import { StateBlock } from "./faculty/FacultyKit";
import styles from "./faculty/faculty-silk.module.css";

/** Empty, closed or no-session state shown inside a satin card. */
export function StatePanel({ icon, title, text, action, tone }: { icon: LucideIcon; title: string; text: string; action?: React.ReactNode; tone?: "warn" | "bad" }) {
  return <div className={styles.card}><StateBlock icon={icon} title={title} text={text} action={action} tone={tone} /></div>;
}
