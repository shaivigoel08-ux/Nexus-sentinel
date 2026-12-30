"use client";

import React from "react";
import {
  AlertTriangle,
  Compass,
  Cpu,
  Fingerprint,
  GitBranch,
  Globe,
  Orbit,
  Play,
  Radar,
  RotateCcw,
  Scan,
  Shield,
  Snowflake,
  Sparkles,
  Waypoints,
  Zap,
} from "lucide-react";
import type { CinematicExperienceId } from "./CinematicContext";

export type PageFxAction =
  | { kind: "experience"; id: CinematicExperienceId; label: string }
  | { kind: "shield"; label: string }
  | { kind: "zero-hour"; label: string }
  | { kind: "intro"; label: string }
  | { kind: "blast"; label: string }
  | { kind: "freeze"; label: string }
  | { kind: "gravity"; label: string }
  | { kind: "xray"; label: string }
  | { kind: "shift"; label: string }
  | { kind: "rewind"; label: string }
  | { kind: "portal"; label: string }
  | { kind: "gravity-well"; label: string }
  | { kind: "split"; label: string }
  | { kind: "constellation"; label: string };

const ICON_MAP = {
  guardian: Zap,
  multiverse: Globe,
  timeline: GitBranch,
  core: Cpu,
  scanner: Radar,
  biometric: Fingerprint,
};

const POWER_ICON_MAP = {
  blast: Zap,
  freeze: Snowflake,
  gravity: Orbit,
  xray: Scan,
  shift: Sparkles,
  rewind: RotateCcw,
  portal: Compass,
  "gravity-well": Orbit,
  split: GitBranch,
  constellation: Waypoints,
};

/**
 * Compact, additive visual experience & power bar embedded unobtrusively on existing pages
 * so users can launch each page's related animation or dimensional ability in one click.
 */
export function PageCinematicStrip({
  title = "Interactive Visual FX",
  actions,
}: {
  title?: string;
  actions: PageFxAction[];
}) {
  const trigger = (action: PageFxAction, e: React.MouseEvent<HTMLButtonElement>) => {
    if (typeof window === "undefined") return;
    if (action.kind === "experience") {
      window.dispatchEvent(new CustomEvent("nsx:open-fx", { detail: { id: action.id } }));
    } else if (action.kind === "shield") {
      window.dispatchEvent(new CustomEvent("nsx:toggle-shield"));
    } else if (action.kind === "zero-hour") {
      window.dispatchEvent(new CustomEvent("nsx:toggle-zero-hour"));
    } else if (action.kind === "intro") {
      window.dispatchEvent(new CustomEvent("nsx:replay-intro"));
    } else if (action.kind === "blast") {
      const rect = e.currentTarget.getBoundingClientRect();
      window.dispatchEvent(
        new CustomEvent("nsx:power-blast", {
          detail: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        }),
      );
    } else if (action.kind === "freeze") {
      window.dispatchEvent(new CustomEvent("nsx:power-freeze"));
    } else if (action.kind === "gravity") {
      window.dispatchEvent(new CustomEvent("nsx:power-gravity"));
    } else if (action.kind === "xray") {
      window.dispatchEvent(new CustomEvent("nsx:power-xray"));
    } else if (action.kind === "shift") {
      window.dispatchEvent(new CustomEvent("nsx:power-shift"));
    } else if (action.kind === "rewind") {
      window.dispatchEvent(new CustomEvent("nsx:power-rewind"));
    } else if (action.kind === "portal") {
      window.dispatchEvent(new CustomEvent("nsx:power-portal"));
    } else if (action.kind === "gravity-well") {
      window.dispatchEvent(new CustomEvent("nsx:power-gravity-well"));
    } else if (action.kind === "split") {
      window.dispatchEvent(new CustomEvent("nsx:power-split"));
    } else if (action.kind === "constellation") {
      window.dispatchEvent(new CustomEvent("nsx:power-constellation"));
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#39E6FF]/25 bg-[#0E1126]/80 px-3.5 py-2">
      <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#39E6FF]">
        <Sparkles className="h-3 w-3" />
        <span>{title}</span>
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {actions.map((action, idx) => {
          const Icon =
            action.kind === "experience"
              ? ICON_MAP[action.id]
              : action.kind === "shield"
                ? Shield
                : action.kind === "zero-hour"
                  ? AlertTriangle
                  : action.kind === "intro"
                    ? Play
                    : POWER_ICON_MAP[action.kind];
          const danger = action.kind === "zero-hour" || action.kind === "xray";
          const cosmic =
            action.kind === "portal" ||
            action.kind === "gravity" ||
            action.kind === "gravity-well" ||
            action.kind === "split" ||
            action.kind === "constellation" ||
            action.kind === "rewind" ||
            action.kind === "shift";
          return (
            <button
              key={`${action.kind}-${idx}`}
              type="button"
              onClick={(e) => trigger(action, e)}
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] transition ${
                danger
                  ? "border-[#FF365F]/40 bg-[#FF365F]/10 text-[#FF9BB0] hover:border-[#FF365F]/80 hover:bg-[#FF365F]/20"
                  : cosmic
                    ? "border-[#D34BFF]/40 bg-[#D34BFF]/10 text-[#E9B8FF] hover:border-[#D34BFF]/80 hover:bg-[#D34BFF]/20"
                    : "border-[#252A4A] bg-[#14172B] text-[#E5E6FA] hover:border-[#39E6FF]/60 hover:text-[#39E6FF]"
              }`}
            >
              <Icon className="h-3 w-3" />
              <span>{action.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
