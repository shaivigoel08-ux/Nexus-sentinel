"use client";

import React, { useEffect } from "react";

/**
 * Zero-overhead global spatial UI engine:
 * - Applies smooth cursor-responsive 3D perspective tilt (--ns-rx / --ns-ry)
 *   and moving holographic specular light (--ns-gx / --ns-gy) to hovered .panel cards.
 * - Triggers smooth staggered viewport entrance reveals via IntersectionObserver.
 * - Uses zero React re-renders, zero extra WebGL canvases, and full cleanup.
 * - Strictly honours prefers-reduced-motion and animationsEnabled toggle.
 */
export function SpatialHudEngine({
  animationsEnabled,
}: {
  animationsEnabled: boolean;
}) {
  useEffect(() => {
    if (!animationsEnabled) {
      document.documentElement.classList.add("ns-fx-off");
      return () => {
        document.documentElement.classList.remove("ns-fx-off");
      };
    }

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    let activePanel: HTMLElement | null = null;
    let rafPending = false;
    let lastClientX = 0;
    let lastClientY = 0;

    const resetPanel = (el: HTMLElement | null) => {
      if (!el) return;
      el.style.removeProperty("--ns-rx");
      el.style.removeProperty("--ns-ry");
      el.style.removeProperty("--ns-gx");
      el.style.removeProperty("--ns-gy");
      el.removeAttribute("data-ns-tilting");
    };

    const updateTilt = () => {
      rafPending = false;
      const target = document.elementFromPoint(lastClientX, lastClientY) as HTMLElement | null;
      const panel = target?.closest?.(".panel") as HTMLElement | null;

      if (activePanel && activePanel !== panel) {
        resetPanel(activePanel);
        activePanel = null;
      }
      if (!panel) return;

      // Skip tilting full-width forms/tables aggressively — keep subtle for crisp reading
      const isLarge =
        panel.offsetWidth > 760 ||
        Boolean(panel.querySelector("table")) ||
        Boolean(panel.querySelector("form"));
      const maxDeg = isLarge ? 1.15 : 2.8;

      const rect = panel.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const px = Math.max(0, Math.min(1, (lastClientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (lastClientY - rect.top) / rect.height));
      const ry = (px - 0.5) * 2 * maxDeg;
      const rx = (0.5 - py) * 2 * maxDeg;

      panel.style.setProperty("--ns-rx", `${rx.toFixed(2)}deg`);
      panel.style.setProperty("--ns-ry", `${ry.toFixed(2)}deg`);
      panel.style.setProperty("--ns-gx", `${(px * 100).toFixed(1)}%`);
      panel.style.setProperty("--ns-gy", `${(py * 100).toFixed(1)}%`);
      panel.setAttribute("data-ns-tilting", "1");
      activePanel = panel;
    };

    const onPointerMove = (e: PointerEvent) => {
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      if (!rafPending) {
        rafPending = true;
        window.requestAnimationFrame(updateTilt);
      }
    };

    const onPointerLeave = () => {
      resetPanel(activePanel);
      activePanel = null;
    };

    // Subtle viewport reveal tracking
    let io: IntersectionObserver | null = null;
    const observePanels = () => {
      if (typeof IntersectionObserver === "undefined") return;
      if (!io) {
        io = new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (entry.isIntersecting) {
                entry.target.classList.add("ns-revealed");
                io?.unobserve(entry.target);
              }
            });
          },
          { threshold: 0.06 },
        );
      }
      document.querySelectorAll(".panel:not(.ns-revealed)").forEach((el) => {
        io?.observe(el);
      });
    };

    observePanels();
    const mo = new MutationObserver(() => {
      observePanels();
    });
    mo.observe(document.body, { childList: true, subtree: true });

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("mouseleave", onPointerLeave);

    return () => {
      resetPanel(activePanel);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("mouseleave", onPointerLeave);
      mo.disconnect();
      io?.disconnect();
    };
  }, [animationsEnabled]);

  if (!animationsEnabled) return null;

  return (
    /* Subtle viewport-edge holographic framing reticles (strictly pointer-events-none) */
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[5] overflow-hidden"
    >
      {/* Slowly rotating orbital hairline arcs anchored deep behind UI */}
      <svg
        viewBox="0 0 600 600"
        className="nsx-spin-slow fixed -right-56 -top-56 h-[560px] w-[560px] opacity-[0.14]"
      >
        <circle
          cx="300"
          cy="300"
          r="260"
          fill="none"
          stroke="#39E6FF"
          strokeWidth="0.8"
          strokeDasharray="18 24 4 18"
        />
        <circle
          cx="300"
          cy="300"
          r="210"
          fill="none"
          stroke="#7545FF"
          strokeWidth="1"
          strokeDasharray="60 40"
        />
      </svg>

      <svg
        viewBox="0 0 500 500"
        className="nsx-spin-ccw-slow fixed -bottom-52 left-48 h-[460px] w-[460px] opacity-[0.12]"
      >
        <circle
          cx="250"
          cy="250"
          r="220"
          fill="none"
          stroke="#D34BFF"
          strokeWidth="0.8"
          strokeDasharray="14 28"
        />
        <circle
          cx="250"
          cy="250"
          r="175"
          fill="none"
          stroke="#318BFF"
          strokeWidth="0.9"
          strokeDasharray="42 30"
        />
      </svg>

      {/* Thin top dimensional horizon energy line */}
      <div className="ns-horizon-beam fixed inset-x-0 top-0 h-[1.5px]" />
    </div>
  );
}
