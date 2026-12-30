"use client";

import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { GitBranch } from "lucide-react";

/**
 * Parallel Reality Split effect.
 * Briefly refracts the viewport into 3 offset parallel dimensional planes
 * (Alpha Prime cyan, Beta Drift magenta, Gamma Flare amber) with shimmering
 * fracture lines before smoothly converging back into one unified reality.
 */
export function ParallelRealitySplit({ active }: { active: boolean }) {
  return (
    <AnimatePresence>
      {active && (
        <motion.div
          data-testid="nsx-reality-split"
          aria-hidden="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="pointer-events-none fixed inset-0 z-[92] overflow-hidden"
        >
          {/* Plane 1: Alpha Prime (Cyan offset left) */}
          <motion.div
            initial={{ x: 0, opacity: 0 }}
            animate={{ x: [-28, -42, -16, 0], opacity: [0.32, 0.44, 0.25, 0] }}
            transition={{ duration: 2.2, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0 border-2 border-[#39E6FF]/75"
            style={{
              background:
                "linear-gradient(125deg, rgba(57,230,255,0.16) 0%, transparent 45%, rgba(49,139,255,0.12) 100%)",
              clipPath: "polygon(0 0, 52% 0, 44% 100%, 0 100%)",
            }}
          />

          {/* Plane 2: Beta Drift (Quantum Magenta offset right) */}
          <motion.div
            initial={{ x: 0, opacity: 0 }}
            animate={{ x: [28, 44, 18, 0], opacity: [0.32, 0.46, 0.24, 0] }}
            transition={{ duration: 2.2, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0 border-2 border-[#D34BFF]/75"
            style={{
              background:
                "linear-gradient(305deg, rgba(211,75,255,0.18) 0%, transparent 48%, rgba(117,69,255,0.14) 100%)",
              clipPath: "polygon(52% 0, 100% 0, 100% 100%, 44% 100%)",
            }}
          />

          {/* Plane 3: Gamma Flare (Solar amber vertical refraction slice) */}
          <motion.div
            initial={{ y: 0, opacity: 0 }}
            animate={{ y: [-24, 22, 0], opacity: [0, 0.34, 0] }}
            transition={{ duration: 2.1, ease: "easeInOut" }}
            className="absolute inset-0 border-y border-[#F59E0B]/70"
            style={{
              background:
                "linear-gradient(90deg, transparent, rgba(245,158,11,0.12), transparent)",
              clipPath: "polygon(28% 18%, 74% 10%, 68% 82%, 22% 90%)",
            }}
          />

          {/* Glowing fracture seam */}
          <motion.div
            initial={{ opacity: 0, scaleY: 0.4 }}
            animate={{ opacity: [0, 1, 0.8, 0], scaleY: [0.4, 1.05, 1, 1] }}
            transition={{ duration: 2.15, ease: "easeOut" }}
            className="absolute inset-y-0 left-1/2 w-[3px] -rotate-6 bg-gradient-to-b from-transparent via-white to-transparent shadow-[0_0_28px_#39E6FF,0_0_52px_#D34BFF]"
          />

          {/* Branch telemetry label */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: [0, 1, 1, 0], y: [14, 0, 0, -10] }}
            transition={{ duration: 2.2, times: [0, 0.2, 0.78, 1] }}
            className="fixed inset-x-0 bottom-[56px] mx-auto flex w-fit items-center gap-2 rounded-full border border-[#D34BFF]/80 bg-[#140826]/90 px-4 py-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.22em] text-[#F3F2FF] shadow-[0_0_32px_rgba(211,75,255,0.5)] backdrop-blur-md"
          >
            <GitBranch className="h-3.5 w-3.5 text-[#39E6FF]" />
            <span>Parallel Reality Divergence · Converging 3 Branches</span>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
