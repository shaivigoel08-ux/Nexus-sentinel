"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { geoMercator, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { FeatureCollection, Geometry } from "geojson";
import worldAtlas from "world-atlas/countries-110m.json";

const worldTopo = worldAtlas as unknown as Topology<{ countries: GeometryCollection }>;
const countriesFc: FeatureCollection<Geometry> = feature(worldTopo, worldTopo.objects.countries);

// Numeric ISO country codes for crisp regional inset outlines
const AFRICA_CODES = new Set([
  "012", "024", "204", "072", "854", "108", "120", "140", "148", "178",
  "180", "384", "262", "818", "226", "232", "231", "748", "266", "270",
  "288", "324", "624", "404", "426", "430", "434", "450", "454", "466",
  "478", "504", "508", "516", "562", "566", "646", "686", "694", "706",
  "710", "728", "729", "834", "768", "788", "800", "894", "716", "732",
]);

function RegionalInsetMap({ region }: { region: "usa" | "africa" }) {
  const { paths, target } = useMemo(() => {
    const features =
      region === "usa"
        ? countriesFc.features.filter((f) => String(f.id) === "840")
        : countriesFc.features.filter((f) => AFRICA_CODES.has(String(f.id)));
    const collection: FeatureCollection<Geometry> = { type: "FeatureCollection", features };
    const proj =
      region === "usa"
        ? geoMercator().fitExtent([[6, 6], [154, 78]], collection)
        : geoMercator().fitExtent([[18, 4], [122, 92]], collection);
    const pg = geoPath(proj);
    const targetLonLat: [number, number] = region === "usa" ? [-105, 39] : [18, 2];
    const tp = proj(targetLonLat);
    return {
      paths: features.map((f, idx) => ({ k: String(f.id ?? idx), d: pg(f) ?? "" })),
      target: tp ? { x: tp[0], y: tp[1] } : null,
    };
  }, [region]);

  const vb = region === "usa" ? "0 0 160 84" : "0 0 140 96";

  return (
    <svg viewBox={vb} className="mb-2 h-[72px] w-full max-w-[165px]" aria-hidden="true">
      {paths.map((p) =>
        p.d ? (
          <path
            key={p.k}
            d={p.d}
            fill="#1f1f1f"
            stroke="#737373"
            strokeWidth="0.65"
            strokeLinejoin="round"
          />
        ) : null,
      )}
      {target && (
        <g>
          <circle cx={target.x} cy={target.y} r="6.5" fill="none" stroke="#cf4a3a" strokeWidth="1" />
          <circle cx={target.x} cy={target.y} r="1.8" fill="#cf4a3a" />
          <line x1={target.x - 10} y1={target.y} x2={target.x + 10} y2={target.y} stroke="#cf4a3a" strokeWidth="0.7" />
          <line x1={target.x} y1={target.y - 10} x2={target.x} y2={target.y + 10} stroke="#cf4a3a" strokeWidth="0.7" />
        </g>
      )}
    </svg>
  );
}

const TOOLTIP_STYLE = {
  contentStyle: {
    backgroundColor: "#0a0a0a",
    border: "1px solid #333333",
    borderRadius: "0px",
    fontSize: "10px",
    fontFamily: "var(--font-mono)",
    color: "#f0f0f0",
    padding: "5px 8px",
  },
};

function BlockMeter({ ratio, hot }: { ratio: number; hot?: boolean }) {
  const filled = Math.max(0, Math.min(10, Math.round(ratio * 10)));
  return (
    <div className="grid grid-cols-5 gap-1" aria-hidden="true">
      {Array.from({ length: 10 }).map((_, idx) => {
        const active = idx < filled;
        return (
          <span
            key={idx}
            className={`h-2 w-2 border ${
              active
                ? hot
                  ? "border-[#cf4a3a] bg-[#cf4a3a]/85"
                  : "border-[#999999] bg-[#999999]/80"
                : "border-[#2a2a2a] bg-transparent"
            }`}
          />
        );
      })}
    </div>
  );
}

export function RiskMatrixRows({ distribution }: { distribution: Record<string, number> }) {
  const highCount = (distribution.CRITICAL ?? 0) + (distribution.HIGH ?? 0);
  const mediumCount = distribution.MEDIUM ?? 0;
  const lowCount = distribution.LOW ?? 0;
  const maxVal = Math.max(1, highCount, mediumCount, lowCount);

  const rows = [
    { key: "HIGH", label: "HIGH RISK", count: highCount, ratio: highCount / maxVal, hot: true, href: "/detection?severity=HIGH" },
    { key: "MEDIUM", label: "MEDIUM RISK", count: mediumCount, ratio: mediumCount / maxVal, hot: false, href: "/detection?severity=MEDIUM" },
    { key: "LOW", label: "LOW RISK", count: lowCount, ratio: lowCount / maxVal, hot: false, href: "/detection?severity=LOW" },
  ];

  return (
    <div className="space-y-2">
      {rows.map((row) => (
        <Link
          key={row.key}
          href={row.href}
          className="flex items-center justify-between gap-2 transition-colors hover:bg-[#161616]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span
              className={`inline-flex h-6 w-8 shrink-0 items-center justify-center border font-mono text-[10px] font-bold tabular ${
                row.hot && row.count > 0
                  ? "border-[#cf4a3a]/70 text-[#e06152]"
                  : "border-[#383838] text-[#e5e5e5]"
              }`}
            >
              {String(row.count).padStart(2, "0")}
            </span>
            <span className="flex h-6 flex-1 items-center border border-[#303030] bg-[#0d0d0d] px-2 font-mono text-[9px] uppercase tracking-[0.12em] text-[#d4d4d4]">
              {row.label}
            </span>
          </div>
          <BlockMeter ratio={row.ratio} hot={row.hot && row.count > 0} />
        </Link>
      ))}
    </div>
  );
}

export function OrbitalBriefingDiagram({
  exposureScore,
  healthScore,
  assets,
  alerts,
}: {
  exposureScore: number | null;
  healthScore: number;
  assets: number;
  alerts: number;
}) {
  return (
    <div className="flex items-center gap-3 pt-1">
      <svg viewBox="0 0 110 110" className="h-[104px] w-[104px] shrink-0" aria-hidden="true">
        <circle cx="44" cy="40" r="24" fill="none" stroke="#6b6b6b" strokeWidth="0.9" />
        <circle cx="52" cy="64" r="30" fill="none" stroke="#999999" strokeWidth="0.9" />
        <circle cx="72" cy="52" r="18" fill="none" stroke="#525252" strokeWidth="0.8" />
        <circle cx="40" cy="86" r="13" fill="none" stroke="#454545" strokeWidth="0.8" />
        <circle cx="76" cy="82" r="4" fill="none" stroke="#cf4a3a" strokeWidth="1" />
        <circle cx="76" cy="82" r="1.4" fill="#cf4a3a" />
      </svg>
      <div className="min-w-0 flex-1 space-y-1 font-mono text-[9px] text-[#9a9a9a] tabular">
        <p className="text-[#e5e5e5]">
          HLT <span className="text-white">{healthScore.toFixed(1)}%</span>
        </p>
        <p>
          EXP{" "}
          <span className="text-[#cf4a3a]">
            {exposureScore !== null ? `${exposureScore.toFixed(1)}/100` : "—"}
          </span>
        </p>
        <p>
          AST <span className="text-[#d4d4d4]">{assets}</span>
        </p>
        <p>
          ALT <span className="text-[#d4d4d4]">{alerts}</span>
        </p>
      </div>
    </div>
  );
}

export function TacticalBarTimeline({
  data,
  windowLabel,
}: {
  data: Array<{ hour: string; events: number; detections: number }>;
  windowLabel: string;
}) {
  return (
    <div className="border-t border-[#242424] pt-2">
      <div className="mb-1 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.12em] text-[#8a8a8a]">
        <span>Threat Activity Timeline · Window {windowLabel}</span>
        <span>
          <span className="mr-3 inline-flex items-center gap-1">
            <span className="inline-block h-1.5 w-1.5 bg-[#5a5a5a]" /> Events
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-1.5 w-1.5 bg-[#cf4a3a]" /> Detections
          </span>
        </span>
      </div>
      <div className="h-[68px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 4, left: 4, bottom: 0 }} barGap={1}>
            <XAxis
              dataKey="hour"
              tick={{ fill: "#737373", fontSize: 9, fontFamily: "var(--font-mono)" }}
              axisLine={{ stroke: "#333333" }}
              tickLine={{ stroke: "#333333" }}
              interval="preserveStartEnd"
            />
            <Tooltip {...TOOLTIP_STYLE} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
            <Bar dataKey="events" name="Events" fill="#4a4a4a" radius={[0, 0, 0, 0]} />
            <Bar dataKey="detections" name="Detections" fill="#cf4a3a" radius={[0, 0, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function TargetOperationCallout({
  kicker,
  title,
  detail,
  href,
  region,
  align = "left",
}: {
  kicker: string;
  title: string;
  detail: string;
  href: string;
  region?: "usa" | "africa";
  align?: "left" | "right";
}) {
  return (
    <Link
      href={href}
      className={`group block max-w-[235px] border border-[#2a2a2a] bg-[#0a0a0a]/90 p-2.5 transition-colors hover:border-[#cf4a3a]/70 ${
        align === "right" ? "ml-auto text-right" : ""
      }`}
    >
      <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[#b8b8b8]">{kicker}</p>
      {region && (
        <div className={`mt-1.5 flex ${align === "right" ? "justify-end" : "justify-start"}`}>
          <RegionalInsetMap region={region} />
        </div>
      )}
      <p className="mt-0.5 truncate font-mono text-xs font-bold uppercase tracking-[0.06em] text-[#cf4a3a]">
        {title}
      </p>
      <p className="mt-1 line-clamp-3 font-mono text-[10px] leading-relaxed text-[#b3b3b3]">
        {detail}
      </p>
    </Link>
  );
}
