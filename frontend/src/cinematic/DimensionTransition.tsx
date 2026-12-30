"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  type DimensionConfig,
  getDimensionForPath,
} from "./MultiverseUniverseCanvas";

function PortalEffect({ dim }: { dim: DimensionConfig }) {
  // Unique signature arrival choreography per dimensional identity
  if (dim.id === "network") {
    // DIGITAL TWIN — Assembling perspective astral grid
    return (
      <>
        <motion.div
          initial={{ opacity: 0.72, scale: 1.18 }}
          animate={{ opacity: 0, scale: 1 }}
          transition={{ duration: 0.95, ease: [0.16, 1, 0.3, 1] }}
          className="absolute inset-0"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(57,230,255,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(49,139,255,0.26) 1px, transparent 1px)",
            backgroundSize: "52px 52px",
            maskImage:
              "radial-gradient(ellipse 75% 75% at 50% 50%, #000 35%, transparent 95%)",
            WebkitMaskImage:
              "radial-gradient(ellipse 75% 75% at 50% 50%, #000 35%, transparent 95%)",
          }}
        />
        <motion.div
          initial={{ top: "-6%", opacity: 0.95 }}
          animate={{ top: "106%", opacity: 0 }}
          transition={{ duration: 0.85, ease: "easeInOut" }}
          className="absolute inset-x-0 h-[3px]"
          style={{
            background:
              "linear-gradient(90deg, transparent, #318BFF, #39E6FF, #318BFF, transparent)",
            boxShadow: "0 0 28px rgba(57, 230, 255, 0.9)",
          }}
        />
      </>
    );
  }

  if (dim.id === "timeline") {
    // SIMULATION STUDIO — Reality fracture prism split & branching energy lines
    return (
      <>
        {[
          { rotate: -26, color: "#D34BFF", delay: 0 },
          { rotate: 18, color: "#39E6FF", delay: 0.06 },
          { rotate: -58, color: "#7545FF", delay: 0.1 },
          { rotate: 52, color: "#D34BFF", delay: 0.04 },
        ].map((shard, idx) => (
          <motion.div
            key={idx}
            initial={{ scaleX: 0, opacity: 0.95 }}
            animate={{ scaleX: 1.5, opacity: 0 }}
            transition={{
              delay: shard.delay,
              duration: 0.78,
              ease: [0.16, 1, 0.3, 1],
            }}
            className="absolute left-1/2 top-1/2 h-[2.5px] w-[110vw] origin-center"
            style={{
              marginLeft: "-55vw",
              marginTop: "-1px",
              rotate: `${shard.rotate}deg`,
              background: `linear-gradient(90deg, transparent, ${shard.color}, #FFFFFF, ${shard.color}, transparent)`,
              boxShadow: `0 0 24px ${shard.color}`,
            }}
          />
        ))}
        <motion.div
          initial={{ scale: 0.25, opacity: 0.85, rotate: 0 }}
          animate={{ scale: 2.3, opacity: 0, rotate: 45 }}
          transition={{ duration: 0.9, ease: "easeOut" }}
          className="absolute inset-0 m-auto h-[320px] w-[320px] border-2 border-[#D34BFF]/80"
          style={{ boxShadow: "0 0 55px rgba(211,75,255,0.55)" }}
        />
      </>
    );
  }

  if (dim.id === "anomaly") {
    // THREAT INTEL / DETECTION / INCIDENTS / RESPONSE — Dark-space red anomaly radar sweep
    return (
      <>
        <motion.div
          initial={{ opacity: 0.55 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 0.95, ease: "easeOut" }}
          className="absolute inset-0"
          style={{
            boxShadow: "inset 0 0 160px rgba(255, 54, 95, 0.55)",
          }}
        />
        {[0, 0.14].map((delay, i) => (
          <motion.div
            key={i}
            initial={{ scale: 0.2, opacity: 0.9 }}
            animate={{ scale: 2.5, opacity: 0 }}
            transition={{ delay, duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
            className="absolute inset-0 m-auto h-[420px] w-[420px] rounded-full border-2 border-[#FF365F]/80"
            style={{ boxShadow: "0 0 48px rgba(255,54,95,0.45)" }}
          />
        ))}
        <motion.div
          initial={{ rotate: 0, opacity: 0.65 }}
          animate={{ rotate: 180, opacity: 0 }}
          transition={{ duration: 0.9, ease: "easeOut" }}
          className="absolute inset-0 m-auto h-[900px] w-[900px] rounded-full"
          style={{
            background:
              "conic-gradient(from 0deg, rgba(255,54,95,0.34) 0deg, transparent 42deg, transparent 360deg)",
          }}
        />
      </>
    );
  }

  if (dim.id === "quantum") {
    // AI INTELLIGENCE / ML EXPLAINABILITY — Violet/Blue Quantum Tunnel rush
    return (
      <>
        {[
          { delay: 0, color: "#7545FF", size: 320 },
          { delay: 0.08, color: "#39E6FF", size: 380 },
          { delay: 0.16, color: "#D34BFF", size: 440 },
          { delay: 0.24, color: "#318BFF", size: 500 },
        ].map((ring, idx) => (
          <motion.div
            key={idx}
            initial={{ scale: 0.12, opacity: 0.92 }}
            animate={{ scale: 3.1, opacity: 0 }}
            transition={{
              delay: ring.delay,
              duration: 0.85,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="absolute inset-0 m-auto rounded-full border-2"
            style={{
              width: `${ring.size}px`,
              height: `${ring.size}px`,
              borderColor: ring.color,
              boxShadow: `0 0 40px ${ring.color}88, inset 0 0 28px ${ring.color}44`,
            }}
          />
        ))}
      </>
    );
  }

  if (dim.id === "archive") {
    // REPORTS / ANALYTICS / TELEMETRY / AUDIT — Holographic archive scanlines
    return (
      <>
        {[0, 0.12, 0.24].map((delay, i) => (
          <motion.div
            key={i}
            initial={{ top: "-4%", opacity: 0.9 }}
            animate={{ top: "104%", opacity: 0 }}
            transition={{ delay, duration: 0.72, ease: "easeOut" }}
            className="absolute inset-x-0 h-[2px]"
            style={{
              background:
                "linear-gradient(90deg, transparent, #318BFF, #39E6FF, #7545FF, transparent)",
              boxShadow: "0 0 22px rgba(57,230,255,0.7)",
            }}
          />
        ))}
      </>
    );
  }

  // DEFAULT / COMMAND CENTER — Central Cosmic Gateway expanding rings
  return (
    <>
      <motion.div
        initial={{ scale: 0.18, opacity: 0.95, rotate: -30 }}
        animate={{ scale: 2.6, opacity: 0, rotate: 60 }}
        transition={{ duration: 0.98, ease: [0.16, 1, 0.3, 1] }}
        className="absolute inset-0 m-auto h-[460px] w-[460px] rounded-full border-2 border-[#39E6FF]/85"
        style={{
          boxShadow:
            "0 0 85px rgba(117, 69, 255, 0.58), inset 0 0 65px rgba(57, 230, 255, 0.38)",
        }}
      />
      <motion.div
        initial={{ scale: 0.12, opacity: 0.9, rotate: 30 }}
        animate={{ scale: 2.1, opacity: 0, rotate: -60 }}
        transition={{ delay: 0.08, duration: 0.95, ease: [0.16, 1, 0.3, 1] }}
        className="absolute inset-0 m-auto h-[420px] w-[420px] rounded-full border-2 border-[#7545FF]/80 border-dashed"
      />
    </>
  );
}

/**
 * Non-blocking signature dimensional portal transitions across every route.
 * Interruptible on rapid clicks, leaves zero overlay blocking clicks after completion,
 * and triggers staggered holographic materialisation on the incoming route's panels.
 */
export function DimensionTransition({
  animationsEnabled,
}: {
  animationsEnabled: boolean;
}) {
  const pathname = usePathname() || "/";
  const prevPathRef = useRef<string | null>(null);
  const [pulseKey, setPulseKey] = useState(0);
  const [activeDim, setActiveDim] = useState(() => getDimensionForPath(pathname));
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!animationsEnabled) return;
    if (prevPathRef.current === null) {
      prevPathRef.current = pathname;
      return;
    }
    if (prevPathRef.current === pathname) return;
    prevPathRef.current = pathname;

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    const dim = getDimensionForPath(pathname);

    // Trigger staggered materialization class on incoming page content
    document.documentElement.classList.remove("ns-dim-enter");
    // Force reflow via micro-timer so rapid back/forward replays cleanly
    const startTimer = window.setTimeout(() => {
      document.documentElement.classList.add("ns-dim-enter");
      setActiveDim(dim);
      setPulseKey((k) => k + 1);
      setVisible(true);
    }, 0);

    const endEnterTimer = window.setTimeout(() => {
      document.documentElement.classList.remove("ns-dim-enter");
    }, 950);

    const hideTimer = window.setTimeout(() => {
      setVisible(false);
    }, 1150);

    return () => {
      window.clearTimeout(startTimer);
      window.clearTimeout(endEnterTimer);
      window.clearTimeout(hideTimer);
      document.documentElement.classList.remove("ns-dim-enter");
    };
  }, [pathname, animationsEnabled]);

  if (!animationsEnabled) return null;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key={`dim-${pulseKey}`}
          data-testid="nsx-dimension-transition"
          data-dimension={activeDim.id}
          aria-hidden="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24 }}
          className="pointer-events-none fixed inset-0 z-[58] overflow-hidden"
        >
          {/* Subtle brief cosmic dim-and-bloom */}
          <motion.div
            initial={{ opacity: 0.34 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.72, ease: "easeOut" }}
            className="absolute inset-0 bg-[#050510]"
          />

          {/* Signature arrival choreography */}
          <PortalEffect dim={activeDim} />

          {/* Luminous top dimensional sweep beam */}
          <motion.div
            initial={{ scaleX: 0, opacity: 1 }}
            animate={{ scaleX: 1, opacity: 0 }}
            transition={{ duration: 0.85, ease: "easeOut" }}
            className="absolute inset-x-0 top-0 h-[2px] origin-center bg-gradient-to-r from-[#7545FF] via-[#39E6FF] to-[#D34BFF]"
          />

          {/* Dimension identification HUD badge */}
          <motion.div
            initial={{ y: -14, opacity: 0, scale: 0.94 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: -10, opacity: 0 }}
            transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
            className="absolute left-1/2 top-[62px] -translate-x-1/2 rounded border border-[#7545FF]/65 bg-[#0b0d1f]/90 px-4 py-1.5 text-center shadow-[0_0_32px_rgba(117,69,255,0.45)] backdrop-blur-md"
          >
            <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.24em] text-[#39E6FF]">
              {activeDim.label}
            </p>
            <p className="text-[9px] text-[#9295B5]">{activeDim.subtitle}</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
