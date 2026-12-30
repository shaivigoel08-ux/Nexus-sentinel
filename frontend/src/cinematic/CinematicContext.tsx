"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export type CinematicExperienceId =
  | "guardian"
  | "multiverse"
  | "timeline"
  | "core"
  | "scanner"
  | "biometric";

const FX_ENABLED_KEY = "nsx_cinematic_enabled_v1";
const INTRO_AUTOPLAY_KEY = "nsx_intro_autoplay_v1";
const INTRO_SEEN_KEY = "nsx_intro_seen_v1";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

interface CinematicContextValue {
  animationsEnabled: boolean;
  setAnimationsEnabled: (enabled: boolean) => void;
  introAutoplay: boolean;
  setIntroAutoplay: (enabled: boolean) => void;
  introVisible: boolean;
  introRunId: number;
  skipIntro: () => void;
  completeIntro: () => void;
  replayIntro: () => void;
  activeExperience: CinematicExperienceId | null;
  openExperience: (id: CinematicExperienceId) => void;
  closeExperience: () => void;
  shieldActive: boolean;
  toggleShield: () => void;
  setShieldActive: (active: boolean) => void;
  zeroHourActive: boolean;
  toggleZeroHour: () => void;
  setZeroHourActive: (active: boolean) => void;
  hubOpen: boolean;
  setHubOpen: (open: boolean) => void;
}

const CinematicContext = createContext<CinematicContextValue | null>(null);

export function CinematicProvider({ children }: { children: React.ReactNode }) {
  const [animationsEnabled, setAnimationsEnabledState] = useState(true);
  const [introAutoplay, setIntroAutoplayState] = useState(true);
  const [introVisible, setIntroVisible] = useState(false);
  const [introRunId, setIntroRunId] = useState(0);
  const [activeExperience, setActiveExperience] =
    useState<CinematicExperienceId | null>(null);
  const [shieldActive, setShieldActive] = useState(false);
  const [zeroHourActive, setZeroHourActive] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);

  // Hydrate persisted master FX toggle and auto-play intro on each fresh load
  // unless the user explicitly disabled FX or turned off intro autoplay.
  useEffect(() => {
    if (typeof window === "undefined") return;
    let enabled = true;
    try {
      const saved = window.localStorage.getItem(FX_ENABLED_KEY);
      if (saved === "0" || saved === "false") {
        enabled = false;
      }
    } catch {
      // ignore storage errors
    }

    let autoplay = true;
    try {
      const savedAuto = window.localStorage.getItem(INTRO_AUTOPLAY_KEY);
      if (savedAuto === "0" || savedAuto === "false") {
        autoplay = false;
      }
    } catch {
      // ignore storage errors
    }

    let seenThisSession = false;
    try {
      seenThisSession = window.sessionStorage.getItem(INTRO_SEEN_KEY) === "1";
    } catch {
      // ignore storage errors
    }

    const reduced = prefersReducedMotion();

    const timer = window.setTimeout(() => {
      setAnimationsEnabledState(enabled);
      setIntroAutoplayState(autoplay);
      if (enabled && autoplay && !seenThisSession && !reduced) {
        setIntroRunId((id) => id + 1);
        setIntroVisible(true);
      }
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  const markIntroSeen = useCallback(() => {
    try {
      window.sessionStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // ignore storage errors
    }
  }, []);

  const setAnimationsEnabled = useCallback((enabled: boolean) => {
    setAnimationsEnabledState(enabled);
    try {
      window.localStorage.setItem(FX_ENABLED_KEY, enabled ? "1" : "0");
    } catch {
      // ignore storage errors
    }
    if (!enabled) {
      setIntroVisible(false);
      setActiveExperience(null);
      setShieldActive(false);
      setZeroHourActive(false);
    }
  }, []);

  const setIntroAutoplay = useCallback((enabled: boolean) => {
    setIntroAutoplayState(enabled);
    try {
      window.localStorage.setItem(INTRO_AUTOPLAY_KEY, enabled ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, []);

  const skipIntro = useCallback(() => {
    markIntroSeen();
    setIntroVisible(false);
  }, [markIntroSeen]);

  const completeIntro = useCallback(() => {
    markIntroSeen();
    setIntroVisible(false);
  }, [markIntroSeen]);

  const replayIntro = useCallback(() => {
    if (!animationsEnabled) {
      setAnimationsEnabled(true);
    }
    setActiveExperience(null);
    setHubOpen(false);
    setIntroRunId((id) => id + 1);
    setIntroVisible(true);
  }, [animationsEnabled, setAnimationsEnabled]);

  const openExperience = useCallback(
    (id: CinematicExperienceId) => {
      if (!animationsEnabled) {
        setAnimationsEnabled(true);
      }
      setHubOpen(false);
      setActiveExperience(id);
    },
    [animationsEnabled, setAnimationsEnabled],
  );

  const closeExperience = useCallback(() => {
    setActiveExperience(null);
  }, []);

  const toggleShield = useCallback(() => {
    if (!animationsEnabled) {
      setAnimationsEnabled(true);
      setShieldActive(true);
      return;
    }
    setShieldActive((v) => !v);
  }, [animationsEnabled, setAnimationsEnabled]);

  const toggleZeroHour = useCallback(() => {
    if (!animationsEnabled) {
      setAnimationsEnabled(true);
      setZeroHourActive(true);
      return;
    }
    setZeroHourActive((v) => !v);
  }, [animationsEnabled, setAnimationsEnabled]);

  // Allow page-level visual FX strips to trigger isolated experiences without coupling
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ id?: CinematicExperienceId }>).detail?.id;
      if (id) openExperience(id);
    };
    const onShield = () => toggleShield();
    const onZeroHour = () => toggleZeroHour();
    const onIntro = () => replayIntro();
    window.addEventListener("nsx:open-fx", onOpen);
    window.addEventListener("nsx:toggle-shield", onShield);
    window.addEventListener("nsx:toggle-zero-hour", onZeroHour);
    window.addEventListener("nsx:replay-intro", onIntro);
    return () => {
      window.removeEventListener("nsx:open-fx", onOpen);
      window.removeEventListener("nsx:toggle-shield", onShield);
      window.removeEventListener("nsx:toggle-zero-hour", onZeroHour);
      window.removeEventListener("nsx:replay-intro", onIntro);
    };
  }, [openExperience, toggleShield, toggleZeroHour, replayIntro]);

  const value = useMemo<CinematicContextValue>(
    () => ({
      animationsEnabled,
      setAnimationsEnabled,
      introAutoplay,
      setIntroAutoplay,
      introVisible,
      introRunId,
      skipIntro,
      completeIntro,
      replayIntro,
      activeExperience,
      openExperience,
      closeExperience,
      shieldActive,
      toggleShield,
      setShieldActive,
      zeroHourActive,
      toggleZeroHour,
      setZeroHourActive,
      hubOpen,
      setHubOpen,
    }),
    [
      animationsEnabled,
      setAnimationsEnabled,
      introAutoplay,
      setIntroAutoplay,
      introVisible,
      introRunId,
      skipIntro,
      completeIntro,
      replayIntro,
      activeExperience,
      openExperience,
      closeExperience,
      shieldActive,
      toggleShield,
      zeroHourActive,
      toggleZeroHour,
      hubOpen,
    ],
  );

  return (
    <CinematicContext.Provider value={value}>
      {children}
    </CinematicContext.Provider>
  );
}

export function useCinematic(): CinematicContextValue {
  const ctx = useContext(CinematicContext);
  if (!ctx) {
    throw new Error("useCinematic must be used within CinematicProvider");
  }
  return ctx;
}
