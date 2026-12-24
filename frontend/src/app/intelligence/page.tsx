import { Suspense } from "react";
import { LoadingState } from "@/components/ui";
import { IntelligenceConsole } from "@/intelligence/IntelligenceConsole";

export default function IntelligencePage() {
  return (
    <Suspense fallback={<LoadingState label="Loading AI Decision Intelligence..." />}>
      <IntelligenceConsole />
    </Suspense>
  );
}
