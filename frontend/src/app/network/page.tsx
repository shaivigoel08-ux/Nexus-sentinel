"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Filter, Network as NetworkIcon, RefreshCw, Search } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader, Panel, formatNumber, formatTime } from "@/components/ui";
import type { NodeIntelligence, Topology } from "@/types/sentinel";

const TopologyGraph = dynamic(
  () => import("@/network-map/TopologyGraph").then((m) => m.TopologyGraph),
  { ssr: false, loading: () => <LoadingState label="Rendering topology graph..." /> },
);

const NODE_TYPES = ["all", "gateway", "cloud", "server", "database", "endpoint"];
const STATUSES = ["all", "healthy", "suspicious", "isolated", "recovering"];

export default function NetworkPage() {
  const { refreshToken } = useSentinel();
  const { data, loading, error, refetch } = useApi<Topology>("network/topology", undefined, refreshToken);
  const [nodeType, setNodeType] = useState("all");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [layout, setLayout] = useState<"hierarchy" | "force">("hierarchy");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const { data: intel, loading: intelLoading, error: intelError } = useApi<NodeIntelligence>(
    selectedId ? `network/nodes/${selectedId}/intelligence` : null,
    undefined,
    refreshToken,
  );

  const filtered = useMemo(() => {
    if (!data) return { nodes: [], connections: [] };
    const q = search.trim().toLowerCase();
    const nodes = data.nodes.filter((n) => {
      if (nodeType !== "all" && n.node_type !== nodeType) return false;
      if (status !== "all" && n.status !== status) return false;
      if (q && !n.code.toLowerCase().includes(q) && !n.name.toLowerCase().includes(q)) return false;
      return true;
    });
    const allowed = new Set(nodes.map((n) => n.id));
    const connections = data.connections.filter((c) => allowed.has(c.source_id) && allowed.has(c.target_id));
    return { nodes, connections };
  }, [data, nodeType, status, search]);

  if (loading && !data) return <LoadingState label="Loading 128-node synthetic topology..." />;
  if (error && !data) return <ErrorState message={error} onRetry={refetch} />;
  if (!data) return <EmptyState />;

  return (
    <div>
      <PageHeader
        eyebrow="SECTOR 02 / TOPOLOGY INTELLIGENCE"
        title="Network Topology"
        description="Interactive synthetic network map with 128 assets and real connection state. Select any node to inspect correlated anomalies, telemetry, exposure and incident history."
        action={
          <>
            <button type="button" className="btn-ghost" onClick={refetch}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
            <div className="flex rounded-lg border border-border bg-elevated/40 p-0.5 text-[11px]">
              {(["hierarchy", "force"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setLayout(mode)}
                  className={`rounded-md px-3 py-1.5 capitalize transition ${
                    layout === mode ? "bg-cyan-glow/15 text-cyan-glow" : "text-muted hover:text-ice"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-4">
        <div className="space-y-5 xl:col-span-3">
          <Panel
            title="Topology Graph"
            subtitle={`${filtered.nodes.length} nodes · ${filtered.connections.length} links · dashed red links represent simulated isolation`}
            bodyClassName="p-3"
          >
            <div className="mb-3 flex flex-wrap items-center gap-2 px-1">
              <div className="relative min-w-[180px] flex-1">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by code or name..."
                  className="input pl-8 text-xs"
                />
              </div>
              <select value={nodeType} onChange={(e) => setNodeType(e.target.value)} className="input w-auto text-xs">
                {NODE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t === "all" ? "All types" : `${t}s`}
                  </option>
                ))}
              </select>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className="input w-auto text-xs">
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s === "all" ? "All statuses" : s}
                  </option>
                ))}
              </select>
              {selectedId !== null && (
                <button type="button" className="btn-ghost text-xs" onClick={() => setSelectedId(null)}>
                  Clear selection
                </button>
              )}
            </div>
            {filtered.nodes.length === 0 ? (
              <EmptyState message="No nodes match the active filters." />
            ) : (
              <TopologyGraph
                nodes={filtered.nodes}
                connections={filtered.connections}
                selectedId={selectedId}
                onSelect={setSelectedId}
                layout={layout}
              />
            )}
            <div className="mt-3 flex flex-wrap items-center gap-4 px-2 text-[10px] text-muted">
              {Object.entries({
                healthy: "#34d399",
                suspicious: "#fbbf24",
                isolated: "#fb7185",
                recovering: "#22d3ee",
              }).map(([label, color]) => (
                <span key={label} className="flex items-center gap-1.5 capitalize">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} /> {label}
                </span>
              ))}
              <span className="ml-auto flex items-center gap-1.5">
                <Filter className="h-3 w-3" /> Click a node for detailed intelligence
              </span>
            </div>
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel title="Node Intelligence" subtitle="Live backend correlation">
            {selectedId === null ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 text-center text-muted">
                <NetworkIcon className="h-6 w-6 text-cyan-glow/60" />
                <p className="text-xs">Select a node in the topology to inspect its intelligence report.</p>
              </div>
            ) : intelLoading && !intel ? (
              <LoadingState label="Loading node intelligence..." />
            ) : intelError ? (
              <ErrorState message={intelError} />
            ) : intel ? (
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-sm font-semibold text-ice">{intel.node.code}</p>
                    <Badge value={intel.node.status} />
                  </div>
                  <p className="mt-1 text-xs text-muted">{intel.node.name}</p>
                  <p className="mt-1 font-mono text-[10px] text-muted">
                    {intel.node.node_type} · {intel.node.zone} · {intel.node.synthetic_ip}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                    <p className="text-[10px] uppercase tracking-wider text-muted">Risk Score</p>
                    <p className="mt-1 font-mono text-base text-amber-glow">{formatNumber(intel.node.risk_score, 1)}</p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                    <p className="text-[10px] uppercase tracking-wider text-muted">Connections</p>
                    <p className="mt-1 font-mono text-base text-cyan-glow">{intel.connected_systems.length}</p>
                  </div>
                </div>

                <div>
                  <p className="label">Exposure Assessment</p>
                  <p className="text-[11px] leading-relaxed text-muted">{intel.potential_exposure.note}</p>
                  <p className="mt-1.5 font-mono text-[10px] text-ice/75">
                    Criticality {intel.potential_exposure.criticality}/5 · Exposure{" "}
                    {formatNumber(intel.potential_exposure.exposure * 100, 0)}% · Open incidents{" "}
                    {intel.potential_exposure.open_incidents}
                  </p>
                </div>

                <div>
                  <p className="label">Connected Systems ({intel.connected_systems.length})</p>
                  <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                    {intel.connected_systems.map((c) => (
                      <div
                        key={`${c.id}-${c.link_type}`}
                        className="flex items-center justify-between rounded border border-border/50 bg-void/40 px-2 py-1.5 font-mono text-[10px]"
                      >
                        <span className="text-cyan-glow/90">{c.code}</span>
                        <span className="text-muted">{c.link_type}</span>
                        <span className={c.active ? "text-emerald-glow" : "text-rose-glow"}>
                          {c.active ? "active" : "isolated"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="label">Anomaly History ({intel.anomaly_history.length})</p>
                  {intel.anomaly_history.length === 0 ? (
                    <p className="text-[11px] text-muted">No ML anomalies recorded for this asset.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {intel.anomaly_history.slice(0, 5).map((a) => (
                        <div key={a.id} className="rounded border border-border/50 bg-void/40 p-2">
                          <div className="flex items-center justify-between gap-2">
                            <Badge value={a.severity} />
                            <span className="font-mono text-[10px] text-amber-glow">
                              {formatNumber(a.anomaly_score, 3)}
                            </span>
                          </div>
                          <p className="mt-1 text-[10px] text-muted">
                            {a.threat_category} · {formatTime(a.detected_at)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <p className="label">Recent Telemetry ({intel.recent_telemetry.length})</p>
                  <div className="max-h-36 space-y-1 overflow-y-auto pr-1 font-mono text-[10px]">
                    {intel.recent_telemetry.slice(0, 6).map((e) => (
                      <div key={e.event_uid} className="flex items-center justify-between text-muted">
                        <span>{e.scenario_tag}</span>
                        <span className="text-ice/80">{formatNumber(e.traffic_bytes, 0)} B</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </Panel>
        </div>
      </div>
    </div>
  );
}
