import type { Metadata } from "next";
import { DemoSandbox } from "@/components/demo/DemoSandbox";

export const metadata: Metadata = {
  title: "Web presence sandbox",
  description: "A safe classroom that runs real attendance signatures, evidence scoring and attacks, with no server and no data.",
  robots: { index: false, follow: false },
};

export default function DemoPage() {
  return <DemoSandbox />;
}
