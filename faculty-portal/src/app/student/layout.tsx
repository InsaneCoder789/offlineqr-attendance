import type { Metadata, Viewport } from "next";
import { StudentFrame } from "@/components/student/StudentFrame";
import { StudentProvider } from "@/components/student/StudentProvider";

export const metadata: Metadata = {
  title: { default: "OfflineQR attendance", template: "%s | OfflineQR attendance" },
  description: "Mark your class attendance from your phone, even with no signal.",
  manifest: "/student-manifest.json",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Attendance", statusBarStyle: "default" },
  icons: { icon: "/student-icon-192.png", apple: "/student-icon-180.png" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f4f7f3",
  colorScheme: "light",
};

/** The student app has its own layout and never loads the faculty shell. */
export default function StudentLayout({ children }: { children: React.ReactNode }) {
  return (
    <StudentProvider>
      <StudentFrame>{children}</StudentFrame>
    </StudentProvider>
  );
}
