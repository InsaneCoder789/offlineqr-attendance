import { FacultyPortalProvider } from "@/components/FacultyPortalProvider";
import { FacultyPortalShell } from "@/components/FacultyPortalShell";
import { PageGuide } from "@/components/PageGuide";
import { OfflineRuntime } from "@/components/OfflineRuntime";

export const metadata = { robots: { index: false, follow: false } };

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <FacultyPortalProvider><OfflineRuntime /><FacultyPortalShell>{children}</FacultyPortalShell><PageGuide /></FacultyPortalProvider>;
}
