import type { Metadata } from "next";
import { Suspense } from "react";
import { CourseDetailPage } from "@/components/student/CourseDetailPage";

export const metadata: Metadata = { title: "Course attendance" };

export default function Page() {
  return <Suspense fallback={null}><CourseDetailPage /></Suspense>;
}
