"use client";

import { useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Maximize2,
  Network as NetworkIcon,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  ShieldAlert,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { apiGet, ApiError } from "@/services/api";
import { parseReachabilityResult } from "@/services/contracts";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Panel,
  Tabs,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type { TopologyGraphHandle } from "@/network-map/TopologyGraph";
import type {
  NetworkZone,
  NodeIntelligence,
  Paginated,
  ReachabilityResult,
  SegmentationPolicy,
  SegmentationViolation,
  Topology,
} from "@/types/sentinel";

const TopologyGraph = dynamic(
  () => import("@/network-map/TopologyGraph").then((m) => m.TopologyGraph),
  { ssr: false, loading: () => <LoadingState label="Rendering topology graph..." /> },
);

const NODE_TYPES = ["all", "gateway", "cloud", "server", "database", "endpoint"];
const STATUSES = ["all", "healthy", "suspicious", "isolated", "recovering"];

export default function NetworkPage() {
  const { refreshToken } = useSentinel();
  const graphRef = useRef<TopologyGraphHandle | null>(null);
  const { data, loading, error, refetch } = useApi<Topology>("network/topology", undefined, refreshToken);
  const { data: zonesData } = useApi<{ items: NetworkZone[]; total: number }>("network/zones", undefined, refreshToken);
  const { data: violationsData } = useApi<Paginated<SegmentationViolation>>(
    "network/segmentation/violations",
    { page_size: 50 },
    refreshToken,
  );
  const { data: policiesData } = useApi<Paginated<SegmentationPolicy>>(
    "network/policies",
    { page_size: 50 },
    refreshToken,
  );

  const [nodeType, setNodeType] = useState("all");
  const [status, setStatus] = useState("all");
  const [zone, setZone] = useState("all");
  const [search, setSearch] = useState("");
  const [layout, setLayout] = useState<"hierarchy" | "force">("hierarchy");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("violations");

  // Reachability query state
  const [srcCode, setSrcCode] = useState("");
  const [dstCode, setDstCode] = useState("");
  const [reachMode, setReachMode] = useState<"effective" | "permitted_only" | "policy_compliant">("effective");
  const [reachResult, setReachResult] = useState<ReachabilityResult | null>(null);
  const [reachError, setReachError] = useState<string | null>(null);
  const [reachBusy, setReachBusy] = useState(false);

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
      if (zone !== "all" && n.zone !== zone) return false;
      if (
        q &&
        !n.code.toLowerCase().includes(q) &&
        !n.name.toLowerCase().includes(q) &&
        !n.synthetic_ip.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    const allowed = new Set(nodes.map((n) => n.id));
    const connections = data.connections.filter((c) => allowed.has(c.source_id) && allowed.has(c.target_id));
    return { nodes, connections };
  }, [data, nodeType, status, zone, search]);

  const zoneOptions = useMemo(() => {
    if (zonesData?.items?.length) return zonesData.items.map((z) => z.code);
    if (!data) return [];
    return Array.from(new Set(data.nodes.map((n) => n.zone))).sort();
  }, [zonesData, data]);

  async function runReachability(e: React.FormEvent) {
    e.preventDefault();
    if (!srcCode.trim() || !dstCode.trim()) return;
    setReachBusy(true);
    setReachError(null);
    try {
      const raw = await apiGet<unknown>("network/reachability", {
        source: srcCode.trim(),
        destination: dstCode.trim(),
        mode: reachMode,
      });
      setReachResult(parseReachabilityResult(raw));
    } catch (err) {
      if (err instanceof ApiError) {
        setReachError(err.detail);
      } else if (err instanceof Error) {
        setReachError(err.message);
      } else {
        setReachError("Unable to compute reachability");
      }
      setReachResult(null);
    } finally {
      setReachBusy(false);
    }
  }

  if (loading && !data) return <LoadingState label="Loading Enterprise Digital Twin topology..." />;
  if (error && !data) return <ErrorState message={error} onRetry={refetch} />;
  if (!data) return <EmptyState />;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="SECTOR 02 / DIGITAL TWIN VISUALIZATION CENTRE"
        title="Enterprise Digital Twin"
        description="Interactive synthetic enterprise topology with zone segmentation, policy violation inspection, and bounded reachability analysis."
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
            subtitle={`${filtered.nodes.length} nodes · ${filtered.connections.length} links · dashed red links indicate inactive/isolated paths`}
            bodyClassName="p-3"
            action={
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-[11px]"
                  onClick={() => graphRef.current?.zoomIn()}
                  title="Zoom in"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-[11px]"
                  onClick={() => graphRef.current?.zoomOut()}
                  title="Zoom out"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-[11px]"
                  onClick={() => graphRef.current?.fit()}
                  title="Fit to screen"
                  aria-label="Fit to screen"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-[11px]"
                  onClick={() => {
                    setSelectedId(null);
                    setNodeType("all");
                    setStatus("all");
                    setZone("all");
                    setSearch("");
                    graphRef.current?.reset();
                  }}
                  title="Reset view and filters"
                  aria-label="Reset view"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset
                </button>
              </div>
            }
          >
            <div className="mb-3 flex flex-wrap items-center gap-2 px-1">
              <div className="relative min-w-[180px] flex-1">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by code, name, or synthetic IP..."
                  className="input pl-8 text-xs"
                  aria-label="Search topology nodes"
                />
              </div>
              <select value={zone} onChange={(e) => setZone(e.target.value)} className="input w-auto text-xs" aria-label="Filter by segment">
                <option value="all">All segments</option>
                {zoneOptions.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
              <select value={nodeType} onChange={(e) => setNodeType(e.target.value)} className="input w-auto text-xs" aria-label="Filter by node type">
                {NODE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t === "all" ? "All types" : `${t}s`}
                  </option>
                ))}
              </select>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className="input w-auto text-xs" aria-label="Filter by health">
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s === "all" ? "All health states" : s}
                  </option>
                ))}
              </select>
            </div>

            {filtered.nodes.length === 0 ? (
              <EmptyState message="No nodes match the active topology filters." />
            ) : (
              <TopologyGraph
                ref={graphRef}
                nodes={filtered.nodes}
                connections={filtered.connections}
                selectedId={selectedId}
                onSelect={setSelectedId}
                layout={layout}
              />
            )}
          </Panel>

          <Panel
            title="Segmentation & Reachability"
            subtitle="Phase 2B zone policies, legacy/prohibited edge classifications, and bounded path reachability"
            action={
              <Tabs
                active={activeTab}
                onChange={setActiveTab}
                tabs={[
                  { id: "violations", label: "Violations", count: violationsData?.pagination.total },
                  { id: "policies", label: "Policies", count: policiesData?.pagination.total },
                  { id: "reachability", label: "Reachability" },
                ]}
              />
            }
          >
            {activeTab === "violations" && (
              !violationsData || violationsData.items.length === 0 ? (
                <EmptyState message="No segmentation violations recorded." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                      <tr>
                        <th className="py-2 pr-3">Source</th>
                        <th className="py-2 pr-3">Target</th>
                        <th className="py-2 pr-3">Allowed Protocols</th>
                        <th className="py-2 pr-3">Allowed Ports</th>
                        <th className="py-2 pr-3">Policy Status</th>
                        <th className="py-2 pr-3">Enforcement</th>
                        <th className="py-2">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {violationsData.items.slice(0, 20).map((v) => (
                        <tr key={v.id} className="hover:bg-elevated/30">
                          <td className="py-2 pr-3 font-mono text-ice">{v.source_code}</td>
                          <td className="py-2 pr-3 font-mono text-ice">{v.target_code}</td>
                          <td className="py-2 pr-3 font-mono text-muted">
                            {v.allowed_protocols.length > 0 ? v.allowed_protocols.join(", ") : "None specified"}
                          </td>
                          <td className="py-2 pr-3 font-mono text-muted">
                            {v.allowed_ports.length > 0 ? v.allowed_ports.join(", ") : "None specified"}
                          </td>
                          <td className="py-2 pr-3">
                            <Badge value={v.policy_status} />
                          </td>
                          <td className="py-2 pr-3 font-mono text-muted">{v.enforcement_state}</td>
                          <td className="py-2 text-muted">{v.violation_reason ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {activeTab === "policies" && (
              !policiesData || policiesData.items.length === 0 ? (
                <EmptyState message="No segmentation policies configured." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                      <tr>
                        <th className="py-2 pr-3">Priority</th>
                        <th className="py-2 pr-3">Name</th>
                        <th className="py-2 pr-3">Zones</th>
                        <th className="py-2 pr-3">Action</th>
                        <th className="py-2 pr-3">Min Trust</th>
                        <th className="py-2 pr-3">Protocols</th>
                        <th className="py-2">Ports</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {policiesData.items.map((p) => (
                        <tr key={p.id} className="hover:bg-elevated/30">
                          <td className="py-2 pr-3 font-mono text-muted">#{p.priority}</td>
                          <td className="py-2 pr-3 text-ice">{p.name}</td>
                          <td className="py-2 pr-3 font-mono text-cyan-glow">
                            {p.source_zone_code || "Unavailable"} → {p.target_zone_code || "Unavailable"}
                          </td>
                          <td className="py-2 pr-3">
                            <Badge value={p.action === "deny" ? "prohibited" : p.action === "restrict" ? "restricted" : "permitted"} label={p.action} />
                          </td>
                          <td className="py-2 pr-3 font-mono text-muted">{p.min_trust_level || "Unavailable"}</td>
                          <td className="py-2 pr-3 font-mono text-muted">
                            {p.allowed_protocols.length > 0 ? p.allowed_protocols.join(", ") : "None specified"}
                          </td>
                          <td className="py-2 font-mono text-muted">
                            {p.allowed_ports.length > 0 ? p.allowed_ports.join(", ") : "None specified"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {activeTab === "reachability" && (
              <div className="space-y-4">
                <form onSubmit={runReachability} className="grid grid-cols-1 gap-3 md:grid-cols-4">
                  <input
                    value={srcCode}
                    onChange={(e) => setSrcCode(e.target.value)}
                    placeholder="Source node code (e.g. NS-EPT-001)"
                    className="input font-mono text-xs"
                  />
                  <input
                    value={dstCode}
                    onChange={(e) => setDstCode(e.target.value)}
                    placeholder="Destination code (e.g. NS-DB-001)"
                    className="input font-mono text-xs"
                  />
                  <select
                    value={reachMode}
                    onChange={(e) => setReachMode(e.target.value as typeof reachMode)}
                    className="input text-xs"
                  >
                    <option value="effective">effective (active simulated edges)</option>
                    <option value="permitted_only">permitted_only</option>
                    <option value="policy_compliant">policy_compliant</option>
                  </select>
                  <button type="submit" className="btn-primary" disabled={reachBusy || !srcCode.trim() || !dstCode.trim()}>
                    <Route className="h-3.5 w-3.5" /> {reachBusy ? "Checking..." : "Trace Path"}
                  </button>
                </form>
                {reachError && <ErrorState message={reachError} />}
                {reachResult && (
                  <div className="rounded-lg border border-border bg-void/60 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-ice">
                        {reachResult.source_code ?? "Unavailable"} → {reachResult.destination_code ?? "Unavailable"} ({reachResult.mode})
                      </span>
                      <Badge
                        value={reachResult.reachable ? "suspicious" : "healthy"}
                        label={reachResult.reachable ? `REACHABLE (${reachResult.paths.length} paths)` : "UNREACHABLE"}
                      />
                    </div>
                    {reachResult.paths.length === 0 ? (
                      <p className="mt-2 text-[11px] text-muted">No paths returned for the selected reachability mode.</p>
                    ) : (
                      <ul className="mt-3 space-y-1.5 font-mono text-[11px] text-cyan-glow">
                        {reachResult.paths.map((p, idx) => (
                          <li key={idx}>
                            {(Array.isArray(p.node_codes) ? p.node_codes : []).join(" → ") || "Unavailable"} ({p.hop_count} hops)
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
          </Panel>
        </div>

        <Panel title="Node Details" subtitle={intel ? intel.node.code : "Select a node on the map"} className="xl:col-span-1">
          {!selectedId ? (
            <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-center text-muted">
              <NetworkIcon className="h-7 w-7 text-cyan-glow/50" />
              <p className="text-xs leading-relaxed">
                Click any node in the Digital Twin graph to inspect its identity, synthetic IP, segment, health, detections, and incidents.
              </p>
            </div>
          ) : intelLoading ? (
            <LoadingState label="Inspecting node intelligence..." />
          ) : intelError ? (
            <ErrorState message={intelError} />
          ) : intel ? (
            <div className="space-y-4 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-[11px] text-cyan-glow">{intel.node.code}</p>
                  <p className="text-sm font-semibold text-ice">{intel.node.name}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">{intel.node.synthetic_ip}</p>
                </div>
                <Badge value={intel.node.status} />
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-lg border border-border/70 bg-void/50 p-3 font-mono text-[11px]">
                <div>
                  <span className="text-muted">TYPE</span>
                  <p className="text-ice">{intel.node.node_type}</p>
                </div>
                <div>
                  <span className="text-muted">SEGMENT</span>
                  <p className="text-ice">{intel.node.zone}</p>
                </div>
                <div>
                  <span className="text-muted">CRITICALITY</span>
                  <p className="text-ice">{intel.node.criticality}/5</p>
                </div>
                <div>
                  <span className="text-muted">RISK SCORE</span>
                  <p className="text-amber-glow">{formatNumber(intel.node.risk_score, 1)}</p>
                </div>
              </div>

              <div>
                <p className="label">Connected Systems ({intel.connected_systems.length})</p>
                <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                  {intel.connected_systems.slice(0, 10).map((peer) => (
                    <button
                      key={`${peer.id}-${peer.link_type}`}
                      type="button"
                      onClick={() => setSelectedId(peer.id)}
                      className="flex w-full items-center justify-between rounded-md border border-border/60 bg-elevated/40 px-2.5 py-1.5 text-left hover:border-cyan-glow/40"
                    >
                      <span className="font-mono text-[11px] text-ice">{peer.code}</span>
                      <Badge value={peer.active ? peer.status : "isolated"} label={peer.active ? peer.link_type : "blocked"} />
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="label">Associated Detections ({intel.anomaly_history.length})</p>
                {intel.anomaly_history.length === 0 ? (
                  <p className="text-[11px] text-muted">No ML detections on this asset.</p>
                ) : (
                  <div className="space-y-1.5">
                    {intel.anomaly_history.slice(0, 4).map((det) => (
                      <div key={det.id} className="rounded-md border border-border/60 bg-void/50 p-2">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[10px] text-muted">{det.threat_category}</span>
                          <Badge value={det.severity} />
                        </div>
                        <p className="mt-1 text-[11px] text-ice/90">{det.explanation}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <p className="label">Associated Incidents ({intel.associated_incidents.length})</p>
                {intel.associated_incidents.length === 0 ? (
                  <p className="text-[11px] text-muted">No incidents linked to this node.</p>
                ) : (
                  <div className="space-y-1.5">
                    {intel.associated_incidents.slice(0, 4).map((inc) => (
                      <div key={inc.id} className="rounded-md border border-border/60 bg-void/50 p-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] text-cyan-glow">{inc.incident_uid}</span>
                          <Badge value={inc.status} />
                        </div>
                        <p className="mt-1 text-[11px] text-ice">{inc.title}</p>
                        <p className="mt-0.5 text-[10px] text-muted">{formatTime(inc.created_at)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-cyan-glow/20 bg-cyan-glow/5 p-2.5 text-[10px] text-muted">
                <ShieldAlert className="mb-1 inline h-3 w-3 text-cyan-glow" /> {intel.potential_exposure.note}
              </div>
            </div>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}
