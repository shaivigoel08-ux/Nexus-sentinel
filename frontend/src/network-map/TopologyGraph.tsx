"use client";

import { useEffect, useRef } from "react";
import type cytoscape from "cytoscape";
import type { NetworkConnection, NetworkNode } from "@/types/sentinel";

interface Props {
  nodes: NetworkNode[];
  connections: NetworkConnection[];
  selectedId: number | null;
  onSelect: (nodeId: number) => void;
  layout: "hierarchy" | "force";
}

const STATUS_COLORS: Record<string, string> = {
  healthy: "#34d399",
  suspicious: "#fbbf24",
  isolated: "#fb7185",
  recovering: "#22d3ee",
};

function computeHierarchyPositions(nodes: NetworkNode[]): Record<number, { x: number; y: number }> {
  const byTier = new Map<number, NetworkNode[]>();
  for (const node of nodes) {
    const list = byTier.get(node.tier) ?? [];
    list.push(node);
    byTier.set(node.tier, list);
  }
  const positions: Record<number, { x: number; y: number }> = {};
  const tierY = [80, 230, 380, 530, 690, 850];
  for (const [tier, list] of byTier.entries()) {
    // Endpoints (tier 4) are spread over two rows for readability.
    const rows = tier === 4 ? 2 : 1;
    const perRow = Math.ceil(list.length / rows);
    list.forEach((node, idx) => {
      const row = Math.floor(idx / perRow);
      const col = idx % perRow;
      positions[node.id] = {
        x: 60 + (col + 0.5) * (1120 / perRow),
        y: (tierY[tier] ?? 700) + row * 110,
      };
    });
  }
  return positions;
}

export function TopologyGraph({ nodes, connections, selectedId, onSelect, layout }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    let disposed = false;
    let instance: cytoscape.Core | null = null;

    void import("cytoscape").then(({ default: cytoscape }) => {
      if (disposed || !containerRef.current) return;
      const positions = computeHierarchyPositions(nodes);
      instance = cytoscape({
        container: containerRef.current,
        elements: [
          ...nodes.map((node) => ({
            data: {
              id: String(node.id),
              code: node.code,
              name: node.name,
              node_type: node.node_type,
              status: node.status,
              risk_score: node.risk_score,
              label: node.code.replace("NS-", ""),
              color: STATUS_COLORS[node.status] ?? "#7d90a9",
            },
            position: positions[node.id] ?? { x: 0, y: 0 },
          })),
          ...connections.map((conn) => ({
            data: {
              id: `e${conn.id}`,
              source: String(conn.source_id),
              target: String(conn.target_id),
              active: conn.active,
              link_type: conn.link_type,
            },
          })),
        ],
        style: [
          {
            selector: "node",
            style: {
              "background-color": "data(color)",
              "background-opacity": 0.85,
              "border-color": "#0a101b",
              "border-width": 1.5,
              "label": "data(label)",
              "font-family": "monospace",
              "font-size": 7,
              "color": "#c7d7ef",
              "text-valign": "bottom",
              "text-margin-y": 3,
              "text-outline-color": "#05080f",
              "text-outline-width": 2,
              width: (ele: cytoscape.NodeSingular) => (ele.data("node_type") === "gateway" ? 20 : 13),
              height: (ele: cytoscape.NodeSingular) => (ele.data("node_type") === "gateway" ? 20 : 13),
            },
          },
          {
            selector: "node:selected",
            style: {
              "border-color": "#22d3ee",
              "border-width": 3,
              "background-opacity": 1,
              "font-size": 9,
              "color": "#e6f0ff",
              "z-index": 20,
            },
          },
          {
            selector: "edge",
            style: {
              "width": 0.7,
              "line-color": "#1d2c44",
              "target-arrow-color": "#1d2c44",
              "target-arrow-shape": "triangle",
              "arrow-scale": 0.5,
              "curve-style": "straight",
              opacity: 0.55,
            },
          },
          {
            selector: "edge[active = false]",
            style: {
              "line-color": "#fb7185",
              "line-style": "dashed",
              "line-dash-pattern": [3, 4],
              opacity: 0.7,
            },
          },
        ],
        layout: {
          name: layout === "force" ? "cose" : "preset",
          animate: false,
          fit: true,
          padding: 36,
          ...(layout === "force" ? { nodeRepulsion: 12000, idealEdgeLength: 60 } : {}),
        } as cytoscape.LayoutOptions,
        minZoom: 0.25,
        maxZoom: 3,
        wheelSensitivity: 0.25,
        autoungrabify: false,
      });

      instance.on("tap", "node", (evt) => {
        const id = Number(evt.target.id());
        if (!Number.isNaN(id)) onSelectRef.current(id);
      });
      cyRef.current = instance;
    });

    return () => {
      disposed = true;
      instance?.destroy();
      cyRef.current = null;
    };
    // Recreate only when topology or layout mode changes.
  }, [nodes, connections, layout]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || selectedId === null) return;
    cy.nodes().unselect();
    const node = cy.getElementById(String(selectedId));
    if (node.nonempty()) node.select();
  }, [selectedId]);

  return (
    <div
      ref={containerRef}
      className="h-[620px] w-full rounded-lg border border-border/60 bg-void/70"
      aria-label="Interactive synthetic network topology graph"
    />
  );
}
