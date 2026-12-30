"use client";

import { useEffect, useImperativeHandle, useRef, forwardRef } from "react";
import type cytoscape from "cytoscape";
import type { NetworkConnection, NetworkNode } from "@/types/sentinel";

export interface TopologyGraphHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  reset: () => void;
}

interface Props {
  nodes: NetworkNode[];
  connections: NetworkConnection[];
  selectedId: number | null;
  onSelect: (nodeId: number) => void;
  layout: "hierarchy" | "force";
  heightClassName?: string;
}

const STATUS_COLORS: Record<string, string> = {
  healthy: "#39E6FF",
  suspicious: "#fbbf24",
  isolated: "#FF6E8E",
  recovering: "#39E6FF",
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

function buildNodeData(node: NetworkNode) {
  return {
    id: String(node.id),
    code: node.code,
    name: node.name,
    node_type: node.node_type,
    status: node.status,
    risk_score: node.risk_score,
    label: node.code.replace("NS-", ""),
    color: STATUS_COLORS[node.status] ?? "#7d90a9",
  };
}

function buildEdgeData(conn: NetworkConnection) {
  return {
    id: `e${conn.id}`,
    source: String(conn.source_id),
    target: String(conn.target_id),
    active: conn.active,
    link_type: conn.link_type,
  };
}

export const TopologyGraph = forwardRef<TopologyGraphHandle, Props>(function TopologyGraph(
  { nodes, connections, selectedId, onSelect, layout, heightClassName = "h-[560px]" },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const connectionsRef = useRef(connections);
  connectionsRef.current = connections;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  useImperativeHandle(ref, () => ({
    zoomIn: () => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.zoom({ level: cy.zoom() * 1.25, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    },
    zoomOut: () => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.zoom({ level: cy.zoom() * 0.8, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    },
    fit: () => {
      cyRef.current?.fit(undefined, 32);
    },
    reset: () => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.elements().unselect();
      cy.fit(undefined, 28);
    },
  }));

  // Initialize Cytoscape once per layout mode, then update elements incrementally via cy.batch().
  useEffect(() => {
    let disposed = false;
    let instance: cytoscape.Core | null = null;

    void import("cytoscape").then(({ default: cytoscape }) => {
      if (disposed || !containerRef.current) return;
      const curNodes = nodesRef.current;
      const curConns = connectionsRef.current;
      const positions = computeHierarchyPositions(curNodes);
      instance = cytoscape({
        container: containerRef.current,
        elements: [
          ...curNodes.map((node) => ({
            data: buildNodeData(node),
            position: positions[node.id] ?? { x: 0, y: 0 },
          })),
          ...curConns.map((conn) => ({
            data: buildEdgeData(conn),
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
              label: "data(label)",
              "font-family": "monospace",
              "font-size": 7,
              color: "#c7d7ef",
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
              "border-color": "#39E6FF",
              "border-width": 3,
              "background-opacity": 1,
              "font-size": 9,
              color: "#e6f0ff",
              "z-index": 20,
            },
          },
          {
            selector: "edge",
            style: {
              width: 0.7,
              "line-color": (ele: cytoscape.EdgeSingular) => (ele.data("active") ? "#1d2c44" : "#FF6E8E"),
              "line-style": (ele: cytoscape.EdgeSingular) => (ele.data("active") ? "solid" : "dashed"),
              opacity: 0.6,
              "curve-style": "bezier",
            },
          },
          {
            selector: "edge.highlighted",
            style: {
              width: 1.8,
              "line-color": "#39E6FF",
              opacity: 0.95,
              "z-index": 15,
            },
          },
        ],
        layout:
          layout === "force"
            ? {
                name: "cose",
                animate: false,
                nodeRepulsion: () => 5200,
                idealEdgeLength: () => 70,
                padding: 30,
              }
            : { name: "preset", padding: 28 },
        wheelSensitivity: 0.2,
      });

      instance.on("tap", "node", (evt) => {
        const id = Number(evt.target.id());
        if (Number.isFinite(id)) onSelectRef.current(id);
      });

      cyRef.current = instance;
    });

    return () => {
      disposed = true;
      cyRef.current = null;
      if (instance) instance.destroy();
    };
  }, [layout]);

  // Incremental element synchronization preserving zoom/pan and selection.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    const positions = computeHierarchyPositions(nodes);
    const nextNodeIds = new Set(nodes.map((n) => String(n.id)));
    const nextEdgeIds = new Set(connections.map((c) => `e${c.id}`));

    cy.batch(() => {
      cy.edges().forEach((edge) => {
        if (!nextEdgeIds.has(edge.id())) edge.remove();
      });
      cy.nodes().forEach((node) => {
        if (!nextNodeIds.has(node.id())) node.remove();
      });

      for (const node of nodes) {
        const idStr = String(node.id);
        const existing = cy.$id(idStr);
        const data = buildNodeData(node);
        if (existing.length > 0) {
          existing.data(data);
          if (layout === "hierarchy" && positions[node.id]) {
            existing.position(positions[node.id]);
          }
        } else {
          cy.add({
            group: "nodes",
            data,
            position: positions[node.id] ?? { x: 0, y: 0 },
          });
        }
      }

      for (const conn of connections) {
        const idStr = `e${conn.id}`;
        const existing = cy.$id(idStr);
        const data = buildEdgeData(conn);
        if (existing.length > 0) {
          existing.data(data);
        } else if (nextNodeIds.has(String(conn.source_id)) && nextNodeIds.has(String(conn.target_id))) {
          cy.add({ group: "edges", data });
        }
      }
    });

    if (selectedIdRef.current !== null) {
      const target = cy.$id(String(selectedIdRef.current));
      if (target.length > 0) {
        target.select();
        target.connectedEdges().addClass("highlighted");
      }
    }
  }, [nodes, connections, layout]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements().unselect();
    cy.edges().removeClass("highlighted");
    if (selectedId !== null) {
      const target = cy.$id(String(selectedId));
      target.select();
      target.connectedEdges().addClass("highlighted");
    }
  }, [selectedId]);

  return (
    <div
      ref={containerRef}
      className={`${heightClassName} w-full rounded-lg border border-border/70 bg-void/70`}
      aria-label="Enterprise Digital Twin network topology graph"
    />
  );
});
