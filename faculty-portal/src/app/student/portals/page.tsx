import type { Metadata } from "next";
import { PortalsPage } from "@/components/student/PortalsPage";

export const metadata: Metadata = { title: "Portals" };

export default function Page() {
  return <PortalsPage />;
}
