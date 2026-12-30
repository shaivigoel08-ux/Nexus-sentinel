"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type GravityMode = "normal" | "low" | "reverse";
export type MultiverseShift = "prime" | "solar" | "astral" | "void";

export interface EnergyBlastEvent {
  id: number;
  x: number;
  y: number;
  surge: boolean;
}

interface PowersContextValue {
  timeFrozen: boolean;
  toggleTimeFreeze: () => void;
  gravityMode: GravityMode;
  cycleGravity: () => void;
  setGravityMode: (mode: GravityMode) => void;
  xrayActive: boolean;
  toggleXray: () => void;
  multiverseShift: MultiverseShift;
  cycleMultiverseShift: () => void;
  setMultiverseShift: (shift: MultiverseShift) => void;
  portalJumpOpen: boolean;
  setPortalJumpOpen: (open: boolean) => void;
  blastEvent: EnergyBlastEvent | null;
  blastCooldown: number; // 0..1 remaining
  triggerEnergyBlast: (originX?: number, originY?: number, surge?: boolean) => boolean;
  rewindActive: boolean;
  triggerRealityRewind: () => void;
  easterEggMessage: string | null;
  triggerSecretConvergence: (label?: string) => void;
  resetAllPowers: () => void;
  dockOpen: boolean;
  setDockOpen: (open: boolean) => void;
}

const PowersContext = createContext<PowersContextValue | null>(null);

const GRAVITY_ORDER: GravityMode[] = ["normal", "low", "reverse"];
const SHIFT_ORDER: MultiverseShift[] = ["prime", "solar", "astral", "void"];
const BLAST_COOLDOWN_MS = 1800;

export function PowersProvider({ children }: { children: React.ReactNode }) {
  const [timeFrozen, setTimeFrozen] = useState(false);
  const [gravityMode, setGravityModeState] = useState<GravityMode>("normal");
  const [xrayActive, setXrayActive] = useState(false);
  const [multiverseShift, setMultiverseShiftState] =
    useState<MultiverseShift>("prime");
  const [portalJumpOpen, setPortalJumpOpen] = useState(false);
  const [blastEvent, setBlastEvent] = useState<EnergyBlastEvent | null>(null);
  const [blastCooldown, setBlastCooldown] = useState(0);
  const [rewindActive, setRewindActive] = useState(false);
  const [easterEggMessage, setEasterEggMessage] = useState<string | null>(null);
  const [dockOpen, setDockOpen] = useState(false);

  const lastBlastRef = useRef(0);
  const blastIdRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  useEffect(() => {
    const list = timersRef.current;
    return () => {
      list.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  // Sync HTML data attributes so CSS modes & 3D universe respond instantaneously
  useEffect(() => {
    const root = document.documentElement;
    if (timeFrozen) root.setAttribute("data-ns-time-freeze", "1");
    else root.removeAttribute("data-ns-time-freeze");
    window.dispatchEvent(new CustomEvent("nsx:time-freeze", { detail: { frozen: timeFrozen } }));
  }, [timeFrozen]);

  useEffect(() => {
    const root = document.documentElement;
    if (gravityMode === "normal") root.removeAttribute("data-ns-gravity");
    else root.setAttribute("data-ns-gravity", gravityMode);
    window.dispatchEvent(new CustomEvent("nsx:gravity", { detail: { mode: gravityMode } }));
  }, [gravityMode]);

  useEffect(() => {
    const root = document.documentElement;
    if (xrayActive) root.setAttribute("data-ns-xray", "1");
    else root.removeAttribute("data-ns-xray");
  }, [xrayActive]);

  useEffect(() => {
    const root = document.documentElement;
    if (multiverseShift === "prime") root.removeAttribute("data-ns-shift");
    else root.setAttribute("data-ns-shift", multiverseShift);
    window.dispatchEvent(
      new CustomEvent("nsx:multiverse-shift", { detail: { shift: multiverseShift } }),
    );
  }, [multiverseShift]);

  const showEasterEgg = useCallback(
    (msg: string) => {
      setEasterEggMessage(msg);
      schedule(() => setEasterEggMessage(null), 3200);
    },
    [schedule],
  );

  const ripplePanels = useCallback(
    (originX: number, originY: number) => {
      const panels = document.querySelectorAll<HTMLElement>(".panel");
      panels.forEach((panel) => {
        const rect = panel.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dist = Math.hypot(cx - originX, cy - originY);
        const delay = Math.min(480, Math.round(dist * 0.32));
        schedule(() => {
          panel.classList.remove("ns-blast-react");
          // Force reflow so rapid surges restart cleanly
          void panel.offsetWidth;
          panel.classList.add("ns-blast-react");
          schedule(() => panel.classList.remove("ns-blast-react"), 680);
        }, delay);
      });
    },
    [schedule],
  );

  const triggerEnergyBlast = useCallback(
    (originX?: number, originY?: number, surge = false): boolean => {
      const now = Date.now();
      if (!surge && now - lastBlastRef.current < BLAST_COOLDOWN_MS) {
        return false;
      }
      lastBlastRef.current = now;
      const x = originX ?? (typeof window !== "undefined" ? window.innerWidth / 2 : 720);
      const y = originY ?? (typeof window !== "undefined" ? window.innerHeight / 2 : 450);
      blastIdRef.current += 1;
      setBlastEvent({ id: blastIdRef.current, x, y, surge });
      ripplePanels(x, y);
      window.dispatchEvent(new CustomEvent("nsx:energy-blast", { detail: { surge } }));

      if (!surge) {
        setBlastCooldown(1);
        const start = performance.now();
        const interval = window.setInterval(() => {
          const pct = 1 - (performance.now() - start) / BLAST_COOLDOWN_MS;
          if (pct <= 0) {
            setBlastCooldown(0);
            window.clearInterval(interval);
          } else {
            setBlastCooldown(pct);
          }
        }, 50);
      }

      schedule(() => setBlastEvent(null), surge ? 2000 : 1200);
      return true;
    },
    [ripplePanels, schedule],
  );

  const triggerRealityRewind = useCallback(() => {
    setRewindActive(true);
    window.dispatchEvent(new CustomEvent("nsx:rewind-pulse", { detail: { active: true } }));
    schedule(() => {
      setRewindActive(false);
      window.dispatchEvent(new CustomEvent("nsx:rewind-pulse", { detail: { active: false } }));
    }, 1800);
  }, [schedule]);

  const toggleTimeFreeze = useCallback(() => setTimeFrozen((v) => !v), []);
  const toggleXray = useCallback(() => setXrayActive((v) => !v), []);

  const cycleGravity = useCallback(() => {
    setGravityModeState((cur) => {
      const idx = GRAVITY_ORDER.indexOf(cur);
      return GRAVITY_ORDER[(idx + 1) % GRAVITY_ORDER.length];
    });
  }, []);

  const setGravityMode = useCallback((mode: GravityMode) => {
    setGravityModeState(mode);
  }, []);

  const cycleMultiverseShift = useCallback(() => {
    setMultiverseShiftState((cur) => {
      const idx = SHIFT_ORDER.indexOf(cur);
      return SHIFT_ORDER[(idx + 1) % SHIFT_ORDER.length];
    });
  }, []);

  const setMultiverseShift = useCallback((shift: MultiverseShift) => {
    setMultiverseShiftState(shift);
  }, []);

  const triggerSecretConvergence = useCallback(
    (label = "SECRET DETECTED · MULTIVERSE CONVERGENCE") => {
      showEasterEgg(label);
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      triggerEnergyBlast(cx, cy, true);
      schedule(() => triggerEnergyBlast(cx * 0.7, cy * 0.85, true), 260);
      schedule(() => triggerEnergyBlast(cx * 1.3, cy * 0.9, true), 520);
      cycleMultiverseShift();
    },
    [showEasterEgg, triggerEnergyBlast, cycleMultiverseShift, schedule],
  );

  const resetAllPowers = useCallback(() => {
    setTimeFrozen(false);
    setGravityModeState("normal");
    setXrayActive(false);
    setMultiverseShiftState("prime");
    setPortalJumpOpen(false);
    setRewindActive(false);
  }, []);

  // Secret keyboard Easter egg: typing "NEXUS" anywhere (outside inputs) triggers Convergence
  useEffect(() => {
    let buffer = "";
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") {
        setPortalJumpOpen(false);
        return;
      }
      if (e.key.length === 1) {
        buffer = (buffer + e.key.toUpperCase()).slice(-5);
        if (buffer === "NEXUS") {
          buffer = "";
          triggerSecretConvergence("CODE 'NEXUS' · DIMENSIONAL CONVERGENCE UNLOCKED");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [triggerSecretConvergence]);

  // Allow page-level triggers to invoke abilities cleanly without tight coupling
  useEffect(() => {
    const onBlast = (e: Event) => {
      const d = (e as CustomEvent<{ x?: number; y?: number; surge?: boolean }>).detail;
      triggerEnergyBlast(d?.x, d?.y, d?.surge);
    };
    const onFreeze = () => toggleTimeFreeze();
    const onGravity = () => cycleGravity();
    const onXray = () => toggleXray();
    const onShift = () => cycleMultiverseShift();
    const onRewind = () => triggerRealityRewind();
    const onPortal = () => setPortalJumpOpen(true);
    const onConvergence = (e: Event) => {
      const d = (e as CustomEvent<{ label?: string }>).detail;
      triggerSecretConvergence(d?.label);
    };

    window.addEventListener("nsx:power-blast", onBlast);
    window.addEventListener("nsx:power-freeze", onFreeze);
    window.addEventListener("nsx:power-gravity", onGravity);
    window.addEventListener("nsx:power-xray", onXray);
    window.addEventListener("nsx:power-shift", onShift);
    window.addEventListener("nsx:power-rewind", onRewind);
    window.addEventListener("nsx:power-portal", onPortal);
    window.addEventListener("nsx:secret-convergence", onConvergence);

    return () => {
      window.removeEventListener("nsx:power-blast", onBlast);
      window.removeEventListener("nsx:power-freeze", onFreeze);
      window.removeEventListener("nsx:power-gravity", onGravity);
      window.removeEventListener("nsx:power-xray", onXray);
      window.removeEventListener("nsx:power-shift", onShift);
      window.removeEventListener("nsx:power-rewind", onRewind);
      window.removeEventListener("nsx:power-portal", onPortal);
      window.removeEventListener("nsx:secret-convergence", onConvergence);
    };
  }, [
    triggerEnergyBlast,
    toggleTimeFreeze,
    cycleGravity,
    toggleXray,
    cycleMultiverseShift,
    triggerRealityRewind,
    triggerSecretConvergence,
  ]);

  const value = useMemo<PowersContextValue>(
    () => ({
      timeFrozen,
      toggleTimeFreeze,
      gravityMode,
      cycleGravity,
      setGravityMode,
      xrayActive,
      toggleXray,
      multiverseShift,
      cycleMultiverseShift,
      setMultiverseShift,
      portalJumpOpen,
      setPortalJumpOpen,
      blastEvent,
      blastCooldown,
      triggerEnergyBlast,
      rewindActive,
      triggerRealityRewind,
      easterEggMessage,
      triggerSecretConvergence,
      resetAllPowers,
      dockOpen,
      setDockOpen,
    }),
    [
      timeFrozen,
      toggleTimeFreeze,
      gravityMode,
      cycleGravity,
      setGravityMode,
      xrayActive,
      toggleXray,
      multiverseShift,
      cycleMultiverseShift,
      setMultiverseShift,
      portalJumpOpen,
      blastEvent,
      blastCooldown,
      triggerEnergyBlast,
      rewindActive,
      triggerRealityRewind,
      easterEggMessage,
      triggerSecretConvergence,
      resetAllPowers,
      dockOpen,
    ],
  );

  return (
    <PowersContext.Provider value={value}>{children}</PowersContext.Provider>
  );
}

export function usePowers(): PowersContextValue {
  const ctx = useContext(PowersContext);
  if (!ctx) {
    throw new Error("usePowers must be used within PowersProvider");
  }
  return ctx;
}
