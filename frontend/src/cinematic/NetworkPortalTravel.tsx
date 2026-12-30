"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Compass, Navigation, Sparkles, X } from "lucide-react";
import type { NetworkNode } from "@/types/sentinel";

const STATUS_RING: Record<string, string> = {
  compromised: "#FF365F",
  suspicious: "#F59E0B",
  isolated: "#D34BFF",
  quarantined: "#D34BFF",
  recovering: "#318BFF",
  healthy: "#39E6FF",
};

/**
 * Interactive Portal Travel experience for the Network / Digital Twin page.
 * Displays actual available node telemetry inside a miniature dimensional portal
 * and triggers a visual wormhole camera jump via the existing 3D Twin handle.
 * Does NOT modify real network connections or backend state.
 */
export function NetworkPortalTravel({
  nodes,
  onTravelToNode,
}: {
  nodes: NetworkNode[];
  onTravelToNode: (nodeId: number) => void;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [jumpingTo, setJumpingTo] = useState<NetworkNode | null>(null);
  const jumpTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (jumpTimerRef.current !== null) {
        window.clearTimeout(jumpTimerRef.current);
      }
    };
  }, []);

  const featuredNodes = useMemo(() => nodes.slice(0, 8), [nodes]);
  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedId) ?? null,
    [nodes, selectedId],
  );

  if (!featuredNodes.length) return null;

  const triggerJump = (node: NetworkNode) => {
    setSelectedId(node.id);
    setJumpingTo(node);
    onTravelToNode(node.id);
    window.dispatchEvent(new CustomEvent("nsx:power-blast", { detail: { surge: false } }));
    if (jumpTimerRef.current !== null) {
      window.clearTimeout(jumpTimerRef.current);
    }
    jumpTimerRef.current = window.setTimeout(() => {
      setJumpingTo(null);
      jumpTimerRef.current = null;
    }, 900);
  };

  const ringColor = selectedNode
    ? STATUS_RING[selectedNode.status] ?? "#39E6FF"
    : "#39E6FF";

  return (
    <div className="relative rounded-lg border border-[#7545FF]/35 bg-[#0C0F24]/85 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#D34BFF]">
          <Compass className="h-3.5 w-3.5 text-[#39E6FF]" />
          <span>Portal Travel · Select a Node to Teleport Camera</span>
        </span>
        <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-[#9295B5]">
          Visual navigation only · Connections unchanged
        </span>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {featuredNodes.map((node) => {
          const active = node.id === selectedId;
          const accent = STATUS_RING[node.status] ?? "#39E6FF";
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => triggerJump(node)}
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[10px] transition ${
                active
                  ? "border-[#39E6FF] bg-[#39E6FF]/15 text-[#F3F2FF] shadow-[0_0_12px_rgba(57,230,255,0.3)]"
                  : "border-[#252A4A] bg-[#14172B] text-[#B4B7D6] hover:border-[#7545FF]/70 hover:text-[#F3F2FF]"
              }`}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: accent, boxShadow: `0 0 6px ${accent}` }}
              />
              <span>{node.code}</span>
            </button>
          );
        })}
      </div>

      {/* Miniature Dimensional Node Portal Card */}
      <AnimatePresence>
        {selectedNode && (
          <motion.div
            key={selectedNode.id}
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.25 }}
            data-testid="nsx-node-portal"
            className="mt-3 flex flex-wrap items-center gap-4 rounded-lg border border-[#39E6FF]/40 bg-[#080a1a]/90 p-3"
          >
            <div
              className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full"
              style={{
                border: `2px solid ${ringColor}`,
                boxShadow: `0 0 22px ${ringColor}66, inset 0 0 14px ${ringColor}44`,
              }}
            >
              <span
                className="nsx-spin-med absolute inset-0 rounded-full"
                style={{
                  background: `conic-gradient(from 0deg, ${ringColor}cc, transparent 40%, #7545FFcc, transparent 80%)`,
                }}
              />
              <Navigation className="relative h-4 w-4 text-white" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-[#F3F2FF]">
                  {selectedNode.code}
                </span>
                <span className="text-xs text-[#9295B5]">{selectedNode.name}</span>
                <span
                  className="rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em]"
                  style={{ borderColor: `${ringColor}80`, color: ringColor }}
                >
                  {selectedNode.status}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-[10px] text-[#9295B5]">
                <span>Zone: <strong className="text-[#E5E6FA]">{selectedNode.zone}</strong></span>
                <span>Type: <strong className="text-[#E5E6FA]">{selectedNode.node_type}</strong></span>
                <span>IP: <strong className="text-[#39E6FF]">{selectedNode.synthetic_ip}</strong></span>
                <span>Risk: <strong className="text-[#F3F2FF]">{selectedNode.risk_score}</strong></span>
                <span>Links: <strong className="text-[#F3F2FF]">{selectedNode.connection_count}</strong></span>
                <span>Incidents: <strong className="text-[#FF9BB0]">{selectedNode.open_incident_count}</strong></span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => triggerJump(selectedNode)}
                className="inline-flex items-center gap-1 rounded border border-[#7545FF]/70 bg-[#7545FF]/20 px-2.5 py-1 font-mono text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#F3F2FF] hover:border-[#39E6FF] hover:bg-[#7545FF]/35"
              >
                <Sparkles className="h-3 w-3 text-[#39E6FF]" />
                <span>Re-focus</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Close node portal"
                className="rounded p-1 text-[#9295B5] hover:bg-[#1A1E38] hover:text-[#F3F2FF]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Brief wormhole flash on node jump */}
      <AnimatePresence>
        {jumpingTo && (
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 0.9, scale: 1.4 }}
            exit={{ opacity: 0, scale: 2.2 }}
            transition={{ duration: 0.75, ease: "easeOut" }}
            className="pointer-events-none fixed inset-0 z-[65] flex items-center justify-center"
          >
            <div className="h-64 w-64 rounded-full border-2 border-[#39E6FF]/75 shadow-[0_0_90px_rgba(117,69,255,0.65),inset_0_0_50px_rgba(57,230,255,0.45)]" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
