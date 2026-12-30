import { Suspense } from "react";
import { LoadingState } from "@/components/ui";
import { IntelligenceConsole } from "@/intelligence/IntelligenceConsole";
import { PageCinematicStrip } from "@/cinematic/PageCinematicStrip";

export default function IntelligencePage() {
  return (
    <Suspense fallback={<LoadingState label="Loading AI Decision Intelligence..." />}>
      <div className="space-y-4">
        <IntelligenceConsole />
        <PageCinematicStrip
          title="AI Intelligence Powers & FX"
          actions={[
            { kind: "blast", label: "Energy Blast" },
            { kind: "portal", label: "Portal Jump" },
            { kind: "experience", id: "core", label: "AI Intelligence Core" },
            { kind: "experience", id: "biometric", label: "Biometric Command Auth" },
            { kind: "experience", id: "timeline", label: "Timeline Divergence" },
          ]}
        />
      </div>
    </Suspense>
  );
}
