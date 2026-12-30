"use client";

import React, { useEffect } from "react";
import {
  Atom,
  Compass,
  GitBranch,
  MousePointer2,
  Orbit,
  RotateCcw,
  Scan,
  Shield,
  Snowflake,
  Sparkles,
  Waypoints,
  X,
  Zap,
} from "lucide-react";
import { useCinematic } from "./CinematicContext";
import { usePowers } from "./PowersContext";

export function DimensionalAbilitiesDock() {
  const { shieldActive, toggleShield } = useCinematic();
  const {
    dockOpen,
    setDockOpen,
    timeFrozen,
    toggleTimeFreeze,
    gravityMode,
    cycleGravity,
    xrayActive,
    toggleXray,
    multiverseShift,
    cycleMultiverseShift,
    setPortalJumpOpen,
    blastCooldown,
    triggerEnergyBlast,
    triggerRealityRewind,
    resetAllPowers,
  } = usePowers();

  const anyActive =
    timeFrozen ||
    gravityMode !== "normal" ||
    xrayActive ||
    multiverseShift !== "prime" ||
    shieldActive;

  useEffect(() => {
    const onOtherDock = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (id && id !== "abilities") setDockOpen(false);
    };
    window.addEventListener("nsx:dock-open", onOtherDock);
    return () => window.removeEventListener("nsx:dock-open", onOtherDock);
  }, [setDockOpen]);

  useEffect(() => {
    if (!dockOpen) return;
    window.dispatchEvent(new CustomEvent("nsx:dock-open", { detail: { id: "abilities" } }));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDockOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dockOpen, setDockOpen]);

  return (
    <>
      {dockOpen && (
        <div
          role="dialog"
          aria-label="Dimensional Abilities Control"
          className="nsx-glass-panel fixed bottom-[148px] right-5 z-[86] w-[308px] max-w-[calc(100vw-2.5rem)] rounded-lg p-3.5 text-[#F3F2FF]"
        >
          <div className="mb-2.5 flex items-center justify-between border-b border-[#252A4A] pb-2">
            <div>
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[#D34BFF]">
                Dimensional Abilities
              </p>
              <p className="text-[9.5px] text-[#9295B5]">
                Interactive guardian powers · Secret code: NEXUS
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDockOpen(false)}
              aria-label="Close Dimensional Abilities"
              className="rounded p-1 text-[#9295B5] hover:bg-[#1A1E38] hover:text-[#F3F2FF]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5 font-mono text-[9.5px] uppercase tracking-[0.08em]">
            <button
              type="button"
              onClick={() => {
                setDockOpen(false);
                setPortalJumpOpen(true);
              }}
              className="flex items-center gap-1.5 rounded border border-[#252A4A] bg-[#0B0D1D] px-2.5 py-2 text-[#39E6FF] transition hover:border-[#39E6FF]/75 hover:bg-[#161b3a]"
            >
              <Compass className="h-3.5 w-3.5 shrink-0" />
              <span>Portal Jump</span>
            </button>

            <button
              type="button"
              onClick={toggleTimeFreeze}
              aria-pressed={timeFrozen}
              className={`flex items-center gap-1.5 rounded border px-2.5 py-2 transition ${
                timeFrozen
                  ? "border-[#39E6FF] bg-[#39E6FF]/20 text-[#39E6FF]"
                  : "border-[#252A4A] bg-[#0B0D1D] text-[#F3F2FF] hover:border-[#39E6FF]/60"
              }`}
            >
              <Snowflake className="h-3.5 w-3.5 shrink-0" />
              <span>Time Freeze</span>
            </button>

            <button
              type="button"
              onClick={() => triggerEnergyBlast()}
              disabled={blastCooldown > 0}
              className="flex items-center gap-1.5 rounded border border-[#7545FF]/65 bg-[#7545FF]/15 px-2.5 py-2 text-[#F3F2FF] transition hover:border-[#39E6FF] hover:bg-[#7545FF]/30 disabled:opacity-50"
            >
              <Zap className="h-3.5 w-3.5 shrink-0 text-[#39E6FF]" />
              <span>{blastCooldown > 0 ? "Charging..." : "Energy Blast"}</span>
            </button>

            <button
              type="button"
              onClick={cycleGravity}
              className={`flex items-center gap-1.5 rounded border px-2.5 py-2 transition ${
                gravityMode !== "normal"
                  ? "border-[#D34BFF] bg-[#D34BFF]/20 text-[#E9B8FF]"
                  : "border-[#252A4A] bg-[#0B0D1D] text-[#F3F2FF] hover:border-[#D34BFF]/60"
              }`}
            >
              <Orbit className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                Grav: {gravityMode}
              </span>
            </button>

            <button
              type="button"
              onClick={toggleXray}
              aria-pressed={xrayActive}
              className={`flex items-center gap-1.5 rounded border px-2.5 py-2 transition ${
                xrayActive
                  ? "border-[#FF365F] bg-[#FF365F]/20 text-[#FF9BB0]"
                  : "border-[#252A4A] bg-[#0B0D1D] text-[#F3F2FF] hover:border-[#FF365F]/60"
              }`}
            >
              <Scan className="h-3.5 w-3.5 shrink-0" />
              <span>X-Ray Vision</span>
            </button>

            <button
              type="button"
              onClick={cycleMultiverseShift}
              className={`flex items-center gap-1.5 rounded border px-2.5 py-2 transition ${
                multiverseShift !== "prime"
                  ? "border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D]"
                  : "border-[#252A4A] bg-[#0B0D1D] text-[#F3F2FF] hover:border-[#F59E0B]/60"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                Realm: {multiverseShift}
              </span>
            </button>

            <button
              type="button"
              onClick={triggerRealityRewind}
              className="flex items-center gap-1.5 rounded border border-[#252A4A] bg-[#0B0D1D] px-2.5 py-2 text-[#D34BFF] transition hover:border-[#D34BFF]/75 hover:bg-[#1a1033]"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>Rewind</span>
            </button>

            <button
              type="button"
              onClick={toggleShield}
              aria-pressed={shieldActive}
              className={`flex items-center gap-1.5 rounded border px-2.5 py-2 transition ${
                shieldActive
                  ? "border-[#39E6FF] bg-[#39E6FF]/20 text-[#39E6FF]"
                  : "border-[#252A4A] bg-[#0B0D1D] text-[#F3F2FF] hover:border-[#39E6FF]/60"
              }`}
            >
              <Shield className="h-3.5 w-3.5 shrink-0" />
              <span>Shield</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDockOpen(false);
                window.dispatchEvent(new CustomEvent("nsx:power-gravity-well"));
              }}
              className="flex items-center gap-1.5 rounded border border-[#252A4A] bg-[#0B0D1D] px-2.5 py-2 text-[#E9B8FF] transition hover:border-[#D34BFF]/75 hover:bg-[#1a1033]"
            >
              <Orbit className="h-3.5 w-3.5 shrink-0 text-[#D34BFF]" />
              <span>Gravity Well</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDockOpen(false);
                window.dispatchEvent(new CustomEvent("nsx:power-split"));
              }}
              className="flex items-center gap-1.5 rounded border border-[#252A4A] bg-[#0B0D1D] px-2.5 py-2 text-[#FCD34D] transition hover:border-[#F59E0B]/75 hover:bg-[#241608]"
            >
              <GitBranch className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
              <span>Reality Split</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDockOpen(false);
                window.dispatchEvent(new CustomEvent("nsx:power-constellation"));
              }}
              className="flex items-center gap-1.5 rounded border border-[#252A4A] bg-[#0B0D1D] px-2.5 py-2 text-[#39E6FF] transition hover:border-[#39E6FF]/75 hover:bg-[#101c33]"
            >
              <Waypoints className="h-3.5 w-3.5 shrink-0 text-[#39E6FF]" />
              <span>Constellation</span>
            </button>

            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("nsx:toggle-cursor"))}
              className="flex items-center gap-1.5 rounded border border-[#252A4A] bg-[#0B0D1D] px-2.5 py-2 text-[#B4B7D6] transition hover:border-[#39E6FF]/60 hover:text-[#F3F2FF]"
            >
              <MousePointer2 className="h-3.5 w-3.5 shrink-0 text-[#39E6FF]" />
              <span>Toggle Cursor</span>
            </button>
          </div>

          {anyActive && (
            <button
              type="button"
              onClick={() => {
                resetAllPowers();
                if (shieldActive) toggleShield();
              }}
              className="mt-2.5 w-full rounded border border-[#252A4A] bg-[#101329] py-1.5 font-mono text-[9.5px] uppercase tracking-[0.16em] text-[#9295B5] hover:border-[#FF365F]/60 hover:text-[#FF9BB0]"
            >
              Reset All Active Powers
            </button>
          )}
        </div>
      )}

      {/* Floating Dimensional Abilities Pill — cleanly stacked above FX & Gauntlet */}
      <button
        type="button"
        onClick={() => setDockOpen(!dockOpen)}
        aria-expanded={dockOpen}
        className={`fixed bottom-[102px] right-5 z-[76] inline-flex items-center gap-1.5 rounded border px-3 py-1.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.15em] backdrop-blur-md transition ${
          dockOpen || anyActive
            ? "border-[#D34BFF]/85 bg-[#190c33]/90 text-[#E9B8FF] shadow-[0_0_20px_rgba(211,75,255,0.4)]"
            : "border-[#7545FF]/55 bg-[#0c0e22]/90 text-[#E5E6FA] hover:border-[#D34BFF] hover:text-[#E9B8FF]"
        }`}
      >
        <Atom className="h-3 w-3 text-[#D34BFF]" />
        <span>DIMENSIONAL ABILITIES</span>
        {anyActive && <span className="h-1.5 w-1.5 rounded-full bg-[#39E6FF]" />}
      </button>
    </>
  );
}
