"use client";

import React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useCinematic } from "./CinematicContext";

const PORTALS = [
  { href: "/", name: "Command Nexus", ring: "#7545FF", core: "#39E6FF" },
  { href: "/network", name: "Cosmic Network", ring: "#318BFF", core: "#39E6FF" },
  { href: "/intelligence", name: "Quantum AI Core", ring: "#D34BFF", core: "#7545FF" },
  { href: "/threat-intel", name: "Anomaly Chamber", ring: "#FF365F", core: "#7545FF" },
  { href: "/simulation", name: "Parallel Realities", ring: "#D34BFF", core: "#39E6FF" },
  { href: "/reports", name: "Holo Archive", ring: "#39E6FF", core: "#318BFF" },
];

/**
 * Interactive rotating miniature dimensional portals letting users leap
 * smoothly across all 6 Nexus Sentinel dimensions.
 */
export function DimensionalPortalSwitcher() {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const { setHubOpen } = useCinematic();

  return (
    <div className="mt-3 border-t border-[#252A4A] pt-3">
      <p className="mb-2 font-mono text-[9.5px] font-semibold uppercase tracking-[0.18em] text-[#9295B5]">
        Dimensional Portals
      </p>
      <div className="grid grid-cols-3 gap-1.5">
        {PORTALS.map((portal) => {
          const active = pathname === portal.href;
          return (
            <button
              key={portal.href}
              type="button"
              onClick={() => {
                router.push(portal.href);
                setHubOpen(false);
              }}
              className={`group flex flex-col items-center gap-1 rounded-md border px-1.5 py-2 transition ${
                active
                  ? "border-[#39E6FF]/75 bg-[#191E3D]/90"
                  : "border-[#252A4A] bg-[#0B0D1D]/75 hover:border-[#7545FF]/75 hover:bg-[#191E3D]/80"
              }`}
            >
              <span
                className="relative flex h-7 w-7 items-center justify-center rounded-full"
                style={{
                  border: `1.5px solid ${portal.ring}`,
                  boxShadow: `0 0 12px ${portal.ring}66, inset 0 0 10px ${portal.core}55`,
                }}
              >
                <span
                  className="nsx-spin-med absolute inset-0 rounded-full"
                  style={{
                    background: `conic-gradient(from 0deg, ${portal.core}99, transparent 40%, ${portal.ring}99, transparent 85%)`,
                  }}
                />
                <span className="relative h-2 w-2 rounded-full bg-white/90" />
              </span>
              <span className="w-full truncate text-center font-mono text-[8.5px] uppercase tracking-[0.06em] text-[#F3F2FF]">
                {portal.name}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
