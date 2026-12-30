"use client";

import React, { useEffect, useRef } from "react";

type CursorMode = "default" | "button" | "link" | "card" | "nav" | "portal" | "drag" | "native";

interface TrailPoint {
  x: number;
  y: number;
  age: number;
  vx: number;
  vy: number;
  drag: boolean;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  diamond: boolean;
}

interface PulseRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
  dashed: boolean;
  diamond: boolean;
}

interface AmbientMote {
  x: number;
  y: number;
  baseX: number;
  baseY: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  color: string;
}

const MODE_CODES: Record<CursorMode, string> = {
  default: "NAV",
  button: "LOCK",
  link: "LINK",
  card: "SCAN",
  nav: "JUMP",
  portal: "RIFT",
  drag: "VECT",
  native: "",
};

/**
 * Intergalactic Quantum Navigation Instrument Cursor.
 * Multi-layered vector astrolabe featuring:
 *  - Exact-pointer icy white-blue faceted star core + 4 precision targeting brackets
 *  - Inertia-smoothed outer calibrated dial with 3D-tilted multi-axis orbital ellipses
 *  - Orbiting geometric diamond micro-satellites & subtle dimensional coordinate readout
 *  - Velocity-reactive tapered energy ribbon trail + gentle proximity mote repulsion
 *  - Context reactions: button reticle lock, link energy beam, nav corner frame,
 *    card holographic scan wave, drag directional chevron trail, click multi-ring pulse
 * Strictly desktop fine-pointer only; preserves native cursor on touch, text inputs,
 * resize handles, prefers-reduced-motion, or when disabled.
 */
export function MultiverseCursor({ enabled }: { enabled: boolean }) {
  const coreRef = useRef<HTMLDivElement | null>(null);
  const astroRef = useRef<HTMLDivElement | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);
  const coordRef = useRef<HTMLSpanElement | null>(null);
  const navFrameRef = useRef<HTMLDivElement | null>(null);
  const linkBeamRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      document.documentElement.removeAttribute("data-ns-cursor");
      return;
    }

    const canHover =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!canHover || reduced) {
      document.documentElement.removeAttribute("data-ns-cursor");
      return;
    }

    document.documentElement.setAttribute("data-ns-cursor", "1");

    let w = window.innerWidth;
    let h = window.innerHeight;
    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      const c = canvasRef.current;
      if (c) {
        c.width = w;
        c.height = h;
      }
    };
    resize();

    const pointer = { x: w / 2, y: h / 2, prevX: w / 2, prevY: h / 2, vx: 0, vy: 0, visible: false, down: false };
    const astro = { x: pointer.x, y: pointer.y };
    let mode: CursorMode = "default";
    let lastCard: HTMLElement | null = null;
    let lastCoordTick = 0;

    const trail: TrailPoint[] = [];
    const sparks: Spark[] = [];
    const rings: PulseRing[] = [];

    // Subtle floating ambient dust motes repelled gently by fast cursor movement
    const motes: AmbientMote[] = Array.from({ length: 28 }, (_, i) => {
      const mx = Math.random() * w;
      const my = Math.random() * h;
      return {
        x: mx,
        y: my,
        baseX: mx,
        baseY: my,
        vx: 0,
        vy: 0,
        size: 0.9 + Math.random() * 1.1,
        phase: Math.random() * Math.PI * 2,
        color: i % 3 === 0 ? "#39E6FF" : i % 3 === 1 ? "#7545FF" : "#D34BFF",
      };
    });

    const hideFrames = () => {
      if (navFrameRef.current) navFrameRef.current.style.opacity = "0";
      if (linkBeamRef.current) linkBeamRef.current.style.opacity = "0";
    };

    const setMode = (next: CursorMode) => {
      if (mode === next) return;
      mode = next;
      if (coreRef.current) coreRef.current.dataset.mode = next;
      if (astroRef.current) astroRef.current.dataset.mode = next;
      if (next === "native") {
        document.documentElement.removeAttribute("data-ns-cursor");
        hideFrames();
      } else {
        document.documentElement.setAttribute("data-ns-cursor", "1");
      }
    };

    const positionNavFrame = (el: HTMLElement) => {
      const frame = navFrameRef.current;
      if (!frame) return;
      const r = el.getBoundingClientRect();
      frame.style.transform = `translate3d(${r.left - 3}px, ${r.top - 2}px, 0)`;
      frame.style.width = `${r.width + 6}px`;
      frame.style.height = `${r.height + 4}px`;
      frame.style.opacity = "1";
    };

    const positionLinkBeam = (el: HTMLElement) => {
      const beam = linkBeamRef.current;
      if (!beam) return;
      const r = el.getBoundingClientRect();
      beam.style.transform = `translate3d(${r.left}px, ${r.bottom - 1}px, 0)`;
      beam.style.width = `${Math.max(16, r.width)}px`;
      beam.style.opacity = "1";
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;

      pointer.prevX = pointer.x;
      pointer.prevY = pointer.y;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.vx = pointer.x - pointer.prevX;
      pointer.vy = pointer.y - pointer.prevY;
      pointer.visible = true;

      if (coreRef.current) {
        coreRef.current.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0)`;
        coreRef.current.style.opacity = "1";
      }
      if (glowRef.current) {
        glowRef.current.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0)`;
        glowRef.current.style.opacity = mode === "native" ? "0" : "1";
      }

      // Append trail segment when moving meaningfully
      const speed = Math.hypot(pointer.vx, pointer.vy);
      if (speed > 2.2) {
        trail.push({
          x: pointer.x,
          y: pointer.y,
          age: 0,
          vx: pointer.vx,
          vy: pointer.vy,
          drag: pointer.down,
        });
        if (trail.length > 26) trail.shift();
      }

      // Context detection (strictly read-only, never blocks interactions)
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const updateCoordLabel = () => {
        const now = performance.now();
        if (coordRef.current && now - lastCoordTick > 60) {
          lastCoordTick = now;
          const hx = Math.round(pointer.x).toString(16).toUpperCase().padStart(3, "0");
          const hy = Math.round(pointer.y).toString(16).toUpperCase().padStart(3, "0");
          coordRef.current.textContent = `${MODE_CODES[mode]}·${hx}:${hy}`;
        }
      };

      const isTextControl = Boolean(
        target.closest(
          "input:not([type='button']):not([type='submit']):not([type='checkbox']):not([type='radio']), textarea, select, [contenteditable='true']",
        ),
      );
      if (isTextControl) {
        setMode("native");
        return;
      }

      // Respect dragging state
      if (pointer.down && speed > 1.5) {
        setMode("drag");
        hideFrames();
        return;
      }

      const portalEl = target.closest(
        "[data-ns-portal='1'], button[aria-label*='Portal'], button[aria-label*='Quantum Energy Orb'], button[aria-label*='cosmic rift']",
      ) as HTMLElement | null;
      if (portalEl) {
        setMode("portal");
        hideFrames();
        updateCoordLabel();
        return;
      }

      const navEl = target.closest("aside a, nav a") as HTMLElement | null;
      if (navEl) {
        setMode("nav");
        positionNavFrame(navEl);
        if (linkBeamRef.current) linkBeamRef.current.style.opacity = "0";
        updateCoordLabel();
        return;
      }

      const btnEl = target.closest("button, [role='button']") as HTMLElement | null;
      if (btnEl) {
        setMode("button");
        hideFrames();
        updateCoordLabel();
        return;
      }

      const linkEl = target.closest("a") as HTMLElement | null;
      if (linkEl) {
        setMode("link");
        positionLinkBeam(linkEl);
        if (navFrameRef.current) navFrameRef.current.style.opacity = "0";
        updateCoordLabel();
        return;
      }

      hideFrames();

      const cardEl = target.closest(".panel") as HTMLElement | null;
      if (cardEl) {
        setMode("card");
        updateCoordLabel();
        if (cardEl !== lastCard) {
          lastCard = cardEl;
          rings.push({
            x: pointer.x,
            y: pointer.y,
            radius: 10,
            maxRadius: 68,
            alpha: 0.42,
            color: "#39E6FF",
            dashed: true,
            diamond: false,
          });
        }
        return;
      }

      lastCard = null;
      setMode("default");
      updateCoordLabel();
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      pointer.down = true;
      const isPortal = mode === "portal";
      const primary = isPortal ? "#D34BFF" : "#39E6FF";

      // Multi-ring dimensional click pulse
      rings.push({
        x: e.clientX,
        y: e.clientY,
        radius: 6,
        maxRadius: isPortal ? 84 : 52,
        alpha: 0.9,
        color: primary,
        dashed: false,
        diamond: true,
      });
      rings.push({
        x: e.clientX,
        y: e.clientY,
        radius: 10,
        maxRadius: isPortal ? 116 : 74,
        alpha: 0.55,
        color: isPortal ? "#39E6FF" : "#7545FF",
        dashed: true,
        diamond: false,
      });

      // Restrained precision geometric sparks
      const count = isPortal ? 12 : 8;
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
        const spd = (isPortal ? 3.2 : 2.3) + Math.random() * 1.4;
        sparks.push({
          x: e.clientX,
          y: e.clientY,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          life: 1,
          maxLife: 22 + Math.random() * 14,
          size: 2.2 + Math.random() * 1.6,
          color: i % 2 === 0 ? primary : "#E0F7FF",
          diamond: i % 2 === 0,
        });
      }
    };

    const onUp = () => {
      pointer.down = false;
      if (mode === "drag") setMode("default");
    };

    const onLeave = () => {
      pointer.visible = false;
      pointer.down = false;
      if (coreRef.current) coreRef.current.style.opacity = "0";
      if (astroRef.current) astroRef.current.style.opacity = "0";
      if (glowRef.current) glowRef.current.style.opacity = "0";
      hideFrames();
    };

    let rafId = 0;
    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);

      // Smooth inertia-damped astrolabe follow
      const lag = pointer.down ? 0.28 : 0.17;
      astro.x += (pointer.x - astro.x) * lag;
      astro.y += (pointer.y - astro.y) * lag;

      if (astroRef.current) {
        const tiltX = Math.max(-14, Math.min(14, -pointer.vy * 0.65));
        const tiltY = Math.max(-14, Math.min(14, pointer.vx * 0.65));
        astroRef.current.style.transform = `translate3d(${astro.x}px, ${astro.y}px, 0) perspective(240px) rotateX(${tiltX.toFixed(1)}deg) rotateY(${tiltY.toFixed(1)}deg)`;
        astroRef.current.style.opacity = pointer.visible && mode !== "native" ? "1" : "0";
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);

      // 1. Proximity-reactive ambient micro-motes gently deflected by cursor
      for (const m of motes) {
        const dx = m.x - pointer.x;
        const dy = m.y - pointer.y;
        const d = Math.hypot(dx, dy);
        if (pointer.visible && d < 120 && d > 0.5) {
          const push = ((120 - d) / 120) * 0.55;
          m.vx += (dx / d) * push;
          m.vy += (dy / d) * push;
        }
        // Gentle spring back to drift home
        m.vx += (m.baseX + Math.sin(now * 0.0005 + m.phase) * 18 - m.x) * 0.006;
        m.vy += (m.baseY + Math.cos(now * 0.0004 + m.phase) * 16 - m.y) * 0.006;
        m.vx *= 0.92;
        m.vy *= 0.92;
        m.x += m.vx;
        m.y += m.vy;

        const nearGlow = d < 160 ? 0.55 : 0.14;
        ctx.globalAlpha = nearGlow * (0.5 + 0.5 * Math.sin(now * 0.002 + m.phase));
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Tapered velocity-reactive energy ribbon trail (or directional drag chevrons)
      for (let i = trail.length - 1; i >= 0; i--) {
        trail[i].age += 1;
        if (trail[i].age > 20) trail.splice(i, 1);
      }

      if (trail.length > 1) {
        for (let i = 1; i < trail.length; i++) {
          const p0 = trail[i - 1];
          const p1 = trail[i];
          const t = 1 - p1.age / 20;
          const speed = Math.hypot(p1.vx, p1.vy);
          const alpha = Math.min(0.68, t * (0.2 + speed * 0.025));

          ctx.globalAlpha = alpha;
          ctx.strokeStyle = p1.drag
            ? "#D34BFF"
            : i % 2 === 0
              ? "#39E6FF"
              : "#7545FF";
          ctx.lineWidth = Math.max(0.6, t * (p1.drag ? 2.6 : 1.7));
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();

          // Subtle directional chevron ticks while dragging
          if (p1.drag && i % 4 === 0) {
            const ang = Math.atan2(p1.vy, p1.vx);
            ctx.save();
            ctx.translate(p1.x, p1.y);
            ctx.rotate(ang);
            ctx.strokeStyle = "#E0F7FF";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(-4, -3.5);
            ctx.lineTo(2, 0);
            ctx.lineTo(-4, 3.5);
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      // 3. Dimensional click & card scan rings
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        r.radius += (r.maxRadius - r.radius) * 0.14 + 0.55;
        r.alpha *= 0.9;
        if (r.alpha < 0.03 || r.radius >= r.maxRadius) {
          rings.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = r.alpha;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = r.diamond ? 1.2 : 1;
        if (r.dashed) ctx.setLineDash([4, 4]);
        ctx.translate(r.x, r.y);
        if (r.diamond) {
          ctx.rotate(Math.PI / 4);
          const s = r.radius * 0.85;
          ctx.strokeRect(-s, -s, s * 2, s * 2);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, r.radius, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Precision geometric diamond sparks
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx;
        s.y += s.vy;
        s.vx *= 0.93;
        s.vy *= 0.93;
        s.life -= 1 / s.maxLife;
        if (s.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = s.life * 0.85;
        ctx.fillStyle = s.color;
        ctx.translate(s.x, s.y);
        if (s.diamond) {
          ctx.rotate(Math.PI / 4);
          const sz = s.size * s.life;
          ctx.fillRect(-sz, -sz, sz * 2, sz * 2);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, s.size * 0.65 * s.life, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      ctx.globalAlpha = 1;
      pointer.vx *= 0.85;
      pointer.vy *= 0.85;
    };
    rafId = window.requestAnimationFrame(tick);

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    document.addEventListener("mouseleave", onLeave);
    window.addEventListener("resize", resize);

    return () => {
      window.cancelAnimationFrame(rafId);
      document.documentElement.removeAttribute("data-ns-cursor");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      document.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("resize", resize);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[140] overflow-hidden">
      {/* Dynamic canvas: proximity motes, ribbon trail, drag chevrons, scan/click rings */}
      <canvas ref={canvasRef} className="fixed inset-0 h-full w-full" />

      {/* Subtle local chromatic ambient glow pool following pointer */}
      <div
        ref={glowRef}
        className="nsx-cursor-glow fixed left-0 top-0 opacity-0 will-change-transform"
      />

      {/* Navigation targeting corner frame snapped to hovered sidebar/nav item */}
      <div ref={navFrameRef} className="nsx-cursor-nav-frame fixed left-0 top-0 opacity-0">
        <span className="nsx-cursor-nf-c nsx-cursor-nf-tl" />
        <span className="nsx-cursor-nf-c nsx-cursor-nf-tr" />
        <span className="nsx-cursor-nf-c nsx-cursor-nf-bl" />
        <span className="nsx-cursor-nf-c nsx-cursor-nf-br" />
      </div>

      {/* Fine horizontal energy beam highlighting hovered links */}
      <div ref={linkBeamRef} className="nsx-cursor-link-beam fixed left-0 top-0 opacity-0" />

      {/* Outer inertia-smoothed 3D Gyroscopic Astrolabe */}
      <div
        ref={astroRef}
        data-mode="default"
        className="nsx-cursor-astro fixed left-0 top-0 opacity-0 will-change-transform"
      >
        {/* Calibrated concentric SVG holographic dial + micro-markings */}
        <svg viewBox="0 0 80 80" className="nsx-cursor-dial h-full w-full">
          <defs>
            <linearGradient id="nsxDialGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#39E6FF" stopOpacity="0.9" />
              <stop offset="52%" stopColor="#7545FF" stopOpacity="0.7" />
              <stop offset="100%" stopColor="#D34BFF" stopOpacity="0.8" />
            </linearGradient>
          </defs>
          {/* Outer segmented arc dial */}
          <circle
            cx="40"
            cy="40"
            r="28"
            fill="none"
            stroke="url(#nsxDialGrad)"
            strokeWidth="0.7"
            strokeDasharray="12 6 3 6"
            opacity="0.72"
          />
          {/* Inner precision ring */}
          <circle
            cx="40"
            cy="40"
            r="19"
            fill="none"
            stroke="#39E6FF"
            strokeWidth="0.55"
            strokeDasharray="2 4"
            opacity="0.55"
          />
          {/* 4 cardinal calibration ticks */}
          <line x1="40" y1="6" x2="40" y2="13" stroke="#BAE6FD" strokeWidth="0.9" opacity="0.85" />
          <line x1="40" y1="67" x2="40" y2="74" stroke="#BAE6FD" strokeWidth="0.9" opacity="0.85" />
          <line x1="6" y1="40" x2="13" y2="40" stroke="#BAE6FD" strokeWidth="0.9" opacity="0.85" />
          <line x1="67" y1="40" x2="74" y2="40" stroke="#BAE6FD" strokeWidth="0.9" opacity="0.85" />
        </svg>

        {/* Three tilted multi-axis 3D orbital rings + diamond micro-satellites */}
        <span className="nsx-cursor-orbit nsx-cursor-orbit-a">
          <i className="nsx-cursor-sat nsx-cursor-sat-cyan" />
        </span>
        <span className="nsx-cursor-orbit nsx-cursor-orbit-b">
          <i className="nsx-cursor-sat nsx-cursor-sat-violet" />
        </span>
        <span className="nsx-cursor-orbit nsx-cursor-orbit-c">
          <i className="nsx-cursor-sat nsx-cursor-sat-magenta" />
        </span>

        {/* Delicate whisper-soft dimensional coordinate tag */}
        <span ref={coordRef} className="nsx-cursor-coord">
          NAV·000:000
        </span>
      </div>

      {/* Exact-pointer Star Core + 4 Precision Targeting Brackets */}
      <div
        ref={coreRef}
        data-mode="default"
        className="nsx-cursor-reticle fixed left-0 top-0 opacity-0 will-change-transform"
      >
        <span className="nsx-cursor-b nsx-cursor-b-tl" />
        <span className="nsx-cursor-b nsx-cursor-b-tr" />
        <span className="nsx-cursor-b nsx-cursor-b-bl" />
        <span className="nsx-cursor-b nsx-cursor-b-br" />
        <span className="nsx-cursor-star" />
      </div>
    </div>
  );
}
