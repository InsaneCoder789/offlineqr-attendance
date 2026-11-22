import { Smartphone } from "lucide-react";
import styles from "./admin-silk.module.css";

type DeviceVisualProps = {
  manufacturer?: string | null;
  platform: string;
  className?: string;
};

/** A flat, static tinted chip for a device. No glow or motion. */
export function DeviceVisual({ manufacturer, platform, className = "" }: DeviceVisualProps) {
  const family = `${manufacturer ?? ""} ${platform}`.toLowerCase();
  const label = family.includes("apple") || family.includes("ios") ? "iOS" : family.includes("samsung") ? "Samsung" : "Android";
  return (
    <span className={`${styles.chip} ${className}`} role="img" aria-label={`${manufacturer ?? platform} mobile device`} title={label}>
      <Smartphone aria-hidden="true" />
    </span>
  );
}
