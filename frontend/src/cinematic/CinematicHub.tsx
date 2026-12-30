"use client";

import React, { useEffect } from "react";
import {
  AlertTriangle,
  Cpu,
  Fingerprint,
  GitBranch,
  Globe,
  Play,
  Power,
  Radar,
  Shield,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { type CinematicExperienceId, useCinematic } from "./CinematicContext";
import { DimensionalPortalSwitcher } from "./DimensionalPortalSwitcher";

const EXPERIENCES: Array<{
  id: CinematicExperienceId;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "guardian",
    title: "3D Guardian & Repulsor",
    subtitle: "Orbital core charge & pulse blast",
    icon: Zap,
  },
  {
    id: "multiverse",
    title: "Multiverse Threat Globe",
    subtitle: "Layered orbital anomaly shells",
    icon: Globe,
  },
  {
    id: "timeline",
    title: "Timeline Divergence",
    subtitle: "Branching threat probability map",
    icon: GitBranch,
  },
  {
    id: "core",
    title: "AI Intelligence Core",
    subtitle: "Animated neural reactor gimbal",
    icon: Cpu,
  },
  {
    id: "scanner",
    title: "Holographic Scanner",
    subtitle: "Sweeping radar & reticle lock-on",
    icon: Radar,
  },
  {
    id: "biometric",
    title: "Biometric Command Auth",
    subtitle: "Visual palm/iris verification FX",
    icon: Fingerprint,
  },
];

export function CinematicHub() {
  const {
    animationsEnabled,
    setAnimationsEnabled,
    introAutoplay,
    setIntroAutoplay,
    hubOpen,
    setHubOpen,
    openExperience,
    replayIntro,
    shieldActive,
    toggleShield,
    zeroHourActive,
    toggleZeroHour,
  } = useCinematic();

  useEffect(() => {
    const onOtherDock = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (id && id !== "fx") setHubOpen(false);
    };
    window.addEventListener("nsx:dock-open", onOtherDock);
    return () => window.removeEventListener("nsx:dock-open", onOtherDock);
  }, [setHubOpen]);

  useEffect(() => {
    if (!hubOpen) return;
    window.dispatchEvent(new CustomEvent("nsx:dock-open", { detail: { id: "fx" } }));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHubOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hubOpen, setHubOpen]);

  return (
    <>
      {/* Optional Experiences Dock */}
      {hubOpen && (
        <div
          role="dialog"
          aria-label="Cinematic FX Suite"
          className="nsx-glass-panel fixed bottom-[106px] right-5 z-[85] w-[320px] max-w-[calc(100vw-2.5rem)] rounded-lg p-4 text-[#F3F2FF]"
        >
          <div className="mb-3 flex items-center justify-between border-b border-[#252A4A] pb-2.5">
            <div>
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#39E6FF]">
                Nexus FX Suite
              </p>
              <p className="text-[10px] text-[#9295B5]">
                Additive visual experiences · Zero layout impact
              </p>
            </div>
            <button
              type="button"
              onClick={() => setHubOpen(false)}
              aria-label="Close FX Suite"
              className="rounded p-1 text-[#9295B5] hover:bg-[#1A1E38] hover:text-[#F3F2FF]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Interactive 3D / HUD Experience Launchers */}
          <div className="grid grid-cols-1 gap-1.5">
            {EXPERIENCES.map((exp) => {
              const Icon = exp.icon;
              return (
                <button
                  key={exp.id}
                  type="button"
                  onClick={() => openExperience(exp.id)}
                  className="flex items-center gap-2.5 rounded-md border border-[#252A4A] bg-[#0D1024]/90 px-3 py-2 text-left transition hover:border-[#39E6FF]/60 hover:bg-[#191E3D]"
                >
                  <Icon className="h-4 w-4 shrink-0 text-[#39E6FF]" />
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[10.5px] font-semibold text-[#F3F2FF]">
                      {exp.title}
                    </p>
                    <p className="truncate text-[9.5px] text-[#9295B5]">
                      {exp.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Passive Overlays & Intro Controls */}
          <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-[#252A4A] pt-3">
            <button
              type="button"
              onClick={toggleShield}
              aria-pressed={shieldActive}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] transition ${
                shieldActive
                  ? "border-[#39E6FF] bg-[#39E6FF]/20 text-[#39E6FF]"
                  : "border-[#252A4A] bg-[#0D1024] text-[#9295B5] hover:text-[#F3F2FF]"
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              <span>Shield</span>
            </button>

            <button
              type="button"
              onClick={toggleZeroHour}
              aria-pressed={zeroHourActive}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] transition ${
                zeroHourActive
                  ? "border-[#FF365F] bg-[#FF365F]/20 text-[#FF9BB0]"
                  : "border-[#252A4A] bg-[#0D1024] text-[#9295B5] hover:text-[#FF9BB0]"
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Zero Hour</span>
            </button>

            <button
              type="button"
              onClick={replayIntro}
              className="flex items-center justify-center gap-1.5 rounded-md border border-[#252A4A] bg-[#0D1024] px-2.5 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[#39E6FF] hover:border-[#39E6FF]/60"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Replay Intro</span>
            </button>

            <button
              type="button"
              onClick={() => setAnimationsEnabled(!animationsEnabled)}
              aria-pressed={animationsEnabled}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] transition ${
                animationsEnabled
                  ? "border-[#252A4A] bg-[#0D1024] text-[#9295B5] hover:border-[#FF365F]/50 hover:text-[#FF9BB0]"
                  : "border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FCD34D]"
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              <span>{animationsEnabled ? "Disable FX" : "Enable FX"}</span>
            </button>
          </div>

          {/* Optional Intro Autoplay Preference */}
          <label className="mt-2.5 flex cursor-pointer items-center justify-between border-t border-[#252A4A]/80 pt-2.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-[#9295B5]">
            <span>Play intro on load</span>
            <input
              type="checkbox"
              checked={introAutoplay}
              onChange={(e) => setIntroAutoplay(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#39E6FF]"
            />
          </label>

          <DimensionalPortalSwitcher />
        </div>
      )}

      {/* Compact Floating Launcher — stacked cleanly above AirCommandWidget (bottom-5 right-5) */}
      <button
        type="button"
        onClick={() => setHubOpen(!hubOpen)}
        aria-expanded={hubOpen}
        className={`fixed bottom-[62px] right-5 z-[75] inline-flex items-center gap-1.5 rounded border px-3 py-1.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] backdrop-blur-md transition ${
          hubOpen || shieldActive || zeroHourActive
            ? "border-[#39E6FF]/80 bg-[#101329]/95 text-[#39E6FF] shadow-[0_0_16px_rgba(57,230,255,0.28)]"
            : "border-[#39E6FF]/45 bg-[#0B0D1D]/90 text-[#E5E6FA] hover:border-[#39E6FF]/80 hover:text-[#39E6FF]"
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            animationsEnabled ? "animate-pulse bg-[#39E6FF]" : "bg-[#F59E0B]"
          }`}
        />
        <Sparkles className="h-3 w-3 text-[#39E6FF]" />
        <span>FX // CINEMATIC SUITE</span>
        {!animationsEnabled && (
          <span className="rounded bg-[#F59E0B]/20 px-1 text-[8px] text-[#FCD34D]">
            OFF
          </span>
        )}
      </button>
    </>
  );
}
