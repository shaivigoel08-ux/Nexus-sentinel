"use client";

import React, { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

/**
 * Small, non-blocking status pill shown ONLY when the frontend is rendering
 * synthetic demo data because the backend API server is unreachable.
 */
export function DemoModeBanner() {
  const [active, setActive] = useState(false);

  useEffect(() => {
    const onDemoMode = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      setActive(Boolean(detail?.active));
    };
    window.addEventListener("nsx:demo-mode", onDemoMode);
    return () => window.removeEventListener("nsx:demo-mode", onDemoMode);
  }, []);

  if (!active) return null;

  return (
    <div
      data-testid="nsx-demo-mode-pill"
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 left-1/2 z-[74] flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#F59E0B]/55 bg-[#1a1305]/90 px-3.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#FCD34D] shadow-[0_6px_24px_rgba(0,0,0,0.5)] backdrop-blur-md"
    >
      <WifiOff className="h-3 w-3 shrink-0 text-[#F59E0B]" />
      <span>DEMO MODE · Synthetic Data (Backend Offline)</span>
    </div>
  );
}
