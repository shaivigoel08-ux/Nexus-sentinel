"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { X } from "lucide-react";
import "./cinematic.css";
import {
  CinematicProvider,
  type CinematicExperienceId,
  useCinematic,
} from "./CinematicContext";
import { DefenceShieldEffect } from "./DefenceShieldEffect";
import { ZeroHourModeOverlay } from "./ZeroHourModeOverlay";
import { TimelineDivergenceView } from "./TimelineDivergenceView";
import { AiIntelligenceCore } from "./AiIntelligenceCore";
import { HolographicThreatScanner } from "./HolographicThreatScanner";
import { BiometricAuthOverlay } from "./BiometricAuthOverlay";
import { CinematicHub } from "./CinematicHub";
import { DemoModeBanner } from "./DemoModeBanner";
import { MultiverseUniverseCanvas } from "./MultiverseUniverseCanvas";
import { DimensionTransition } from "./DimensionTransition";
import { SpatialHudEngine } from "./SpatialHudEngine";
import { PowersProvider } from "./PowersContext";
import { QuantumPowerEffects } from "./QuantumPowerEffects";
import { DimensionalAbilitiesDock } from "./DimensionalAbilitiesDock";
import { MultiverseCursor } from "./MultiverseCursor";
import { GravityWellOverlay } from "./GravityWellOverlay";
import { ParallelRealitySplit } from "./ParallelRealitySplit";
import { ConstellationNavModal } from "./ConstellationNavModal";
import { DimensionAtmosphere } from "./DimensionAtmosphere";

const GuardianRepulsorSequence = dynamic(
  () =>
    import("./GuardianRepulsorSequence").then(
      (m) => m.GuardianRepulsorSequence,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[340px] items-center justify-center rounded-lg border border-[#252A4A] bg-[#070711] font-mono text-[11px] text-[#39E6FF]">
        Initializing 3D Guardian Core...
      </div>
    ),
  },
);

const MultiverseThreatGlobe = dynamic(
  () =>
    import("./MultiverseThreatGlobe").then((m) => m.MultiverseThreatGlobe),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[350px] items-center justify-center rounded-lg border border-[#252A4A] bg-[#070711] font-mono text-[11px] text-[#39E6FF]">
        Initializing Multiverse Threat Globe...
      </div>
    ),
  },
);

const MODAL_META: Record<
  CinematicExperienceId,
  { title: string; subtitle: string }
> = {
  guardian: {
    title: "3D Guardian & Repulsor Activation",
    subtitle: "Interactive armored core & repulsor shockwave sequence",
  },
  multiverse: {
    title: "Multiverse Threat Globe",
    subtitle: "Additional layered orbital anomaly experience (read-only live bus)",
  },
  timeline: {
    title: "Timeline Divergence Visualisation",
    subtitle: "Branching baseline vs. threat & containment probability paths",
  },
  core: {
    title: "AI Intelligence Core",
    subtitle: "Neural reactor gimbal linked to live console telemetry state",
  },
  scanner: {
    title: "Holographic Threat Scanner",
    subtitle: "Interactive azimuthal radar sweep with cursor reticle & blip lock-on",
  },
  biometric: {
    title: "Biometric Command Authorisation",
    subtitle: "Simulated visual palm/iris handshake (existing auth remains unchanged)",
  },
};

function ExperienceModal() {
  const { animationsEnabled, activeExperience, closeExperience } = useCinematic();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setMounted(true), 0);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!activeExperience) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeExperience();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeExperience, closeExperience]);

  if (!mounted || !animationsEnabled || !activeExperience) return null;

  const meta = MODAL_META[activeExperience];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={closeExperience}
    >
      <div
        className="nsx-glass-panel relative max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl p-5 text-[#F3F2FF]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4 border-b border-[#252A4A] pb-3">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[#39E6FF]">
              Nexus Sentinel · Interactive Visual Layer
            </p>
            <h2 className="mt-0.5 text-lg font-semibold text-[#F3F2FF]">
              {meta.title}
            </h2>
            <p className="mt-0.5 text-xs text-[#9295B5]">{meta.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={closeExperience}
            aria-label="Close visual experience"
            className="rounded-md border border-[#252A4A] bg-[#101329] p-1.5 text-[#9295B5] hover:border-[#39E6FF]/60 hover:text-[#F3F2FF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {activeExperience === "guardian" && <GuardianRepulsorSequence />}
        {activeExperience === "multiverse" && <MultiverseThreatGlobe />}
        {activeExperience === "timeline" && <TimelineDivergenceView />}
        {activeExperience === "core" && <AiIntelligenceCore />}
        {activeExperience === "scanner" && <HolographicThreatScanner />}
        {activeExperience === "biometric" && <BiometricAuthOverlay />}
      </div>
    </div>,
    document.body,
  );
}

function UniverseBackdropAndTransition() {
  const { animationsEnabled } = useCinematic();
  const [cursorEnabled, setCursorEnabled] = useState(true);
  const [gravityWellOpen, setGravityWellOpen] = useState(false);
  const [splitActive, setSplitActive] = useState(false);
  const [constellationOpen, setConstellationOpen] = useState(false);

  useEffect(() => {
    let splitTimer: number | null = null;
    const onToggleCursor = () => setCursorEnabled((v) => !v);
    const onGravityWell = () => setGravityWellOpen((v) => !v);
    const onSplit = () => {
      setSplitActive(true);
      if (splitTimer !== null) window.clearTimeout(splitTimer);
      splitTimer = window.setTimeout(() => setSplitActive(false), 2350);
    };
    const onConstellation = () => setConstellationOpen((v) => !v);

    window.addEventListener("nsx:toggle-cursor", onToggleCursor);
    window.addEventListener("nsx:power-gravity-well", onGravityWell);
    window.addEventListener("nsx:power-split", onSplit);
    window.addEventListener("nsx:power-constellation", onConstellation);

    return () => {
      if (splitTimer !== null) window.clearTimeout(splitTimer);
      window.removeEventListener("nsx:toggle-cursor", onToggleCursor);
      window.removeEventListener("nsx:power-gravity-well", onGravityWell);
      window.removeEventListener("nsx:power-split", onSplit);
      window.removeEventListener("nsx:power-constellation", onConstellation);
    };
  }, []);

  return (
    <>
      <MultiverseUniverseCanvas animationsEnabled={animationsEnabled} />
      <SpatialHudEngine animationsEnabled={animationsEnabled} />
      <DimensionTransition animationsEnabled={animationsEnabled} />
      {animationsEnabled && (
        <>
          <DimensionAtmosphere />
          <GravityWellOverlay
            active={gravityWellOpen}
            onClose={() => setGravityWellOpen(false)}
          />
          <ParallelRealitySplit active={splitActive} />
          <ConstellationNavModal
            open={constellationOpen}
            onClose={() => setConstellationOpen(false)}
          />
          <MultiverseCursor enabled={cursorEnabled} />
        </>
      )}
    </>
  );
}

const GodEyeMasterController = dynamic(
  () => import("./GodEyeMasterController").then((m) => m.GodEyeMasterController),
  { ssr: false },
);

export function CinematicLayer() {
  return (
    <CinematicProvider>
      <PowersProvider>
        <UniverseBackdropAndTransition />
        <DefenceShieldEffect />
        <ZeroHourModeOverlay />
        <QuantumPowerEffects />
        <DemoModeBanner />
        <ExperienceModal />
        <DimensionalAbilitiesDock />
        <CinematicHub />
        <GodEyeMasterController />
      </PowersProvider>
    </CinematicProvider>
  );
}
