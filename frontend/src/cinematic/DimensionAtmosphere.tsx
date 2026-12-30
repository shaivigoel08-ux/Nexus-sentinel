"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { getDimensionForPath } from "./MultiverseUniverseCanvas";

/**
 * Subtle route-aware floating dimensional atmosphere badge anchored unobtrusively
 * inside the bottom-left edge of the workspace pane so every single route feels
 * unmistakably like its own distinct universe. Strictly pointer-events-none.
 */
export function DimensionAtmosphere() {
  const pathname = usePathname() || "/";
  const dim = getDimensionForPath(pathname);

  const primaryHex = `#${dim.primary.toString(16).padStart(6, "0")}`;
  const secondaryHex = `#${dim.secondary.toString(16).padStart(6, "0")}`;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed bottom-4 left-[254px] z-[18] hidden items-center gap-2 rounded-full border bg-[#070718]/75 px-3 py-1 backdrop-blur-md lg:flex"
      style={{
        borderColor: `${primaryHex}55`,
        boxShadow: `0 0 18px ${primaryHex}22`,
      }}
    >
      <span
        className="nsx-spin-med h-2.5 w-2.5 rounded-full"
        style={{
          background: `conic-gradient(from 0deg, ${primaryHex}, ${secondaryHex}, transparent 75%)`,
        }}
      />
      <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.16em]" style={{ color: secondaryHex }}>
        {dim.label}
      </span>
    </div>
  );
}
