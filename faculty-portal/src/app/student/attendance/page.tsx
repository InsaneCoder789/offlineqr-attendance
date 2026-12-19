import type { Metadata } from "next";
import { AttendancePage } from "@/components/student/AttendancePage";

export const metadata: Metadata = { title: "Attendance" };

export default function Page() {
  return <AttendancePage />;
}
