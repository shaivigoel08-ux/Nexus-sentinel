"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PageCinematicStrip } from "@/cinematic/PageCinematicStrip";
import { NetworkPortalTravel } from "@/cinematic/NetworkPortalTravel";
import dynamic from "next/dynamic";
import {
  Box,
  Cpu,
  Maximize2,
  Network as NetworkIcon,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { analystTokenHeader, apiGet, apiPatch, apiPost, ApiError } from "@/services/api";
import { parseReachabilityResult } from "@/services/contracts";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  PageHeader,
  Panel,
  Tabs,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type { TopologyGraphHandle } from "@/network-map/TopologyGraph";
import type { DigitalTwin3DHandle } from "@/network-map/DigitalTwin3D";
import type {
  NetworkNode,
  NetworkSummary,
  NetworkZone,
  NodeIntelligence,
  Paginated,
  ReachabilityResult,
  SegmentationPolicy,
  SegmentationViolation,
  Topology,
} from "@/types/sentinel";

const DigitalTwin3D = dynamic(
  () => import("@/network-map/DigitalTwin3D").then((m) => m.DigitalTwin3D),
  { ssr: false, loading: () => <LoadingState label="Initializing 3D WebGL Digital Twin..." /> },
);

const TopologyGraph = dynamic(
  () => import("@/network-map/TopologyGraph").then((m) => m.TopologyGraph),
  { ssr: false, loading: () => <LoadingState label="Rendering 2D topology graph..." /> },
);

const NODE_TYPES = ["all", "gateway", "cloud", "server", "database", "endpoint"];
const STATUSES = ["all", "healthy", "suspicious", "compromised", "isolated", "quarantined", "recovering"];

export default function NetworkPage() {
  const {
    refreshToken,
    refresh,
    attackPaths,
    analystToken,
    authRequired,
    setAuthModalOpen,
    pushToast,
  } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);

  const twin3DRef = useRef<DigitalTwin3DHandle | null>(null);
  const graph2DRef = useRef<TopologyGraphHandle | null>(null);

  const { data, loading, error, refetch } = useApi<Topology>("network/topology", undefined, refreshToken);
  const { data: zonesData } = useApi<{ items: NetworkZone[]; total: number }>("network/zones", undefined, refreshToken);
  const { data: summaryData } = useApi<NetworkSummary>("network/summary", undefined, refreshToken);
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

  const [viewMode, setViewMode] = useState<"3d" | "2d">("3d");
  const [vizExpanded, setVizExpanded] = useState(false);

  // Connect NEXUS // AIR COMMAND spatial two-hand gestures to the 3D Twin
  useEffect(() => {
    const onExpand = () => {
      setViewMode("3d");
      setVizExpanded(true);
    };
    const onMinimize = () => {
      setVizExpanded(false);
    };
    const onZoomIn = () => {
      twin3DRef.current?.zoomIn?.();
    };
    const onZoomOut = () => {
      twin3DRef.current?.zoomOut?.();
    };
    const onRotate = () => {
      twin3DRef.current?.reset?.();
    };
    window.addEventListener("nexus:air-viz-expand", onExpand);
    window.addEventListener("nexus:air-viz-minimize", onMinimize);
    window.addEventListener("nexus:air-viz-zoom-in", onZoomIn);
    window.addEventListener("nexus:air-viz-zoom-out", onZoomOut);
    window.addEventListener("nexus:air-viz-rotate", onRotate);
    return () => {
      window.removeEventListener("nexus:air-viz-expand", onExpand);
      window.removeEventListener("nexus:air-viz-minimize", onMinimize);
      window.removeEventListener("nexus:air-viz-zoom-in", onZoomIn);
      window.removeEventListener("nexus:air-viz-zoom-out", onZoomOut);
      window.removeEventListener("nexus:air-viz-rotate", onRotate);
    };
  }, []);
  const [nodeType, setNodeType] = useState("all");
  const [status, setStatus] = useState("all");
  const [zone, setZone] = useState("all");
  const [search, setSearch] = useState("");
  const [layout, setLayout] = useState<"hierarchy" | "force">("hierarchy");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("violations");

  const { data: assetsData } = useApi<Paginated<NetworkNode>>(
    activeTab === "assets" ? "network/assets" : null,
    { page_size: 100 },
    refreshToken,
  );

  // Reachability query state
  const [srcCode, setSrcCode] = useState("");
  const [dstCode, setDstCode] = useState("");
  const [reachMode, setReachMode] = useState<"effective" | "permitted_only" | "policy_compliant">("effective");
  const [reachResult, setReachResult] = useState<ReachabilityResult | null>(null);
  const [reachError, setReachError] = useState<string | null>(null);
  const [reachBusy, setReachBusy] = useState(false);

  // Policy evaluation quick state
  const [evalSrc, setEvalSrc] = useState("NS-EPT-001");
  const [evalDst, setEvalDst] = useState("NS-DB-001");
  const [evalOutcome, setEvalOutcome] = useState<{ policy_status: string; reason: string } | null>(null);

  // Register Asset Modal
  const [registerOpen, setRegisterOpen] = useState(false);
  const [newAsset, setNewAsset] = useState({
    code: "",
    name: "",
    node_type: "server" as NetworkNode["node_type"],
    zone: "core-services",
    criticality: 3,
    exposure: 0.45,
    monitoring_level: "standard" as "standard" | "elevated",
    owner: "Platform SecOps",
  });
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const { data: intel, loading: intelLoading, error: intelError, refetch: refetchIntel } = useApi<NodeIntelligence>(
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

  const activeReachPath = useMemo(() => {
    if (!reachResult?.reachable || !reachResult.paths?.length) return [];
    return Array.isArray(reachResult.paths[0]?.node_codes) ? reachResult.paths[0].node_codes : [];
  }, [reachResult]);

  function selectAndFocusNode(id: number) {
    setSelectedId(id);
    if (viewMode === "3d") twin3DRef.current?.focusNode(id);
  }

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

  async function toggleMonitoring(node: NetworkNode) {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    const nextLevel = node.monitoring_level === "elevated" ? "standard" : "elevated";
    setBusyAction("monitoring");
    try {
      await apiPatch(`network/assets/${node.id}`, { monitoring_level: nextLevel }, authHeaders);
      pushToast({
        tone: "success",
        title: `Monitoring ${nextLevel === "elevated" ? "elevated" : "restored"}`,
        detail: `${node.code} set to ${nextLevel} telemetry sampling`,
      });
      refresh();
      refetchIntel();
    } catch (err) {
      pushToast({ tone: "error", title: "Monitoring update failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyAction(null);
    }
  }

  async function quickContainment(node: NetworkNode, mode: "quarantine_asset" | "isolate_node") {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    const incId = intel?.associated_incidents?.[0]?.id;
    setBusyAction(mode);
    try {
      if (incId && mode === "isolate_node") {
        await apiPost(
          "response/approve",
          { incident_id: incId, approval_token: analystToken || undefined, note: `Digital Twin containment on ${node.code}` },
          authHeaders,
        );
      } else if (incId) {
        const unified = await apiGet<{ items: Array<{ id: number; legacy_incident_id: number | null }> }>("incidents/unified", { page_size: 40 });
        const p5 = unified.items?.find((u) => u.legacy_incident_id === incId);
        if (p5) {
          const reqRes = await apiPost<{ execution_uid: string }>(
            "threat-intel/response/request",
            {
              incident_id: p5.id,
              action_type: mode,
              target_ref: node.code,
              idempotency_key: `dt-${node.code}-${Date.now()}`,
            },
            authHeaders,
          );
          await apiPost(
            `threat-intel/response/${reqRes.execution_uid}/approve`,
            { reason: `Executed from Digital Twin 3D console on ${node.code}` },
            authHeaders,
          );
        } else {
          await apiPost(
            "response/approve",
            { incident_id: incId, approval_token: analystToken || undefined, note: `Digital Twin containment on ${node.code}` },
            authHeaders,
          );
        }
      } else {
        await apiPatch(
          `network/assets/${node.id}`,
          { monitoring_level: "elevated", exposure: Math.max(0.05, Number((node.exposure * 0.6).toFixed(2))) },
          authHeaders,
        );
        pushToast({
          tone: "info",
          title: "No active incident on asset",
          detail: `Applied elevated monitoring posture to ${node.code}.`,
        });
        refresh();
        refetchIntel();
        return;
      }
      pushToast({ tone: "success", title: "Containment enacted", detail: `${node.code} isolated in simulated fabric` });
      refresh();
      refetchIntel();
    } catch (err) {
      pushToast({ tone: "error", title: "Containment failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyAction(null);
    }
  }

  async function quickRecover(node: NetworkNode) {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    const incId = intel?.associated_incidents?.[0]?.id;
    if (!incId) return;
    setBusyAction("recover");
    try {
      await apiPost(
        "response/recover",
        { incident_id: incId, approval_token: analystToken || undefined, note: `Digital Twin recovery initiated for ${node.code}` },
        authHeaders,
      );
      pushToast({ tone: "success", title: "Asset recovery initiated", detail: `${node.code} connectivity restored` });
      refresh();
      refetchIntel();
    } catch (err) {
      pushToast({ tone: "error", title: "Recovery failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRemediateConnection(connId: number, action_type: "block_connection" | "restrict_connection" | "restore_connection") {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusyAction(`conn-${connId}`);
    try {
      await apiPost(
        `network/connections/${connId}/remediate`,
        {
          action_type,
          approval_token: analystToken || undefined,
          reason: "Segmentation enforcement executed from Digital Twin console",
        },
        authHeaders,
      );
      pushToast({ tone: "success", title: "Link enforcement updated", detail: `Action ${action_type} applied` });
      refresh();
    } catch (err) {
      pushToast({ tone: "error", title: "Remediation failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleClassifyConnections() {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusyAction("classify");
    try {
      const res = await apiPost<{ total_evaluated: number; prohibited: number }>("network/segmentation/classify", { batch_size: 500, reevaluate: true }, authHeaders);
      pushToast({ tone: "success", title: "Segmentation classified", detail: `Evaluated ${res.total_evaluated} links (${res.prohibited} prohibited)` });
      refresh();
    } catch (err) {
      pushToast({ tone: "error", title: "Classification failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleEvaluatePair(e: React.FormEvent) {
    e.preventDefault();
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusyAction("evaluate");
    try {
      const res = await apiPost<{ policy_status: string; reason: string }>(
        "network/policies/evaluate",
        { source_code: evalSrc.trim(), destination_code: evalDst.trim(), protocol: "TCP", destination_port: 5432, persist_audit: true },
        authHeaders,
      );
      setEvalOutcome(res);
    } catch (err) {
      pushToast({ tone: "error", title: "Evaluation failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRegisterAsset(e: React.FormEvent) {
    e.preventDefault();
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusyAction("register");
    try {
      const created = await apiPost<NetworkNode>("network/assets", newAsset as unknown as Record<string, unknown>, authHeaders);
      pushToast({ tone: "success", title: "Asset registered", detail: `${created.code} (${created.synthetic_ip})` });
      setRegisterOpen(false);
      setNewAsset({ ...newAsset, code: "", name: "" });
      setSelectedId(created.id);
      refresh();
    } catch (err) {
      pushToast({ tone: "error", title: "Registration failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyAction(null);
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
        description="Interactive 3D & 2D synthetic enterprise topology with trust segmentation boundaries, dynamic packet telemetry, attack path animation, and live asset containment."
        action={
          <>
            <button type="button" className="btn-ghost" onClick={refetch}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
            <button type="button" className="btn-ghost" onClick={() => setRegisterOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Register Asset
            </button>
            <div className="flex rounded-lg border border-border bg-elevated/40 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode("3d")}
                className={`flex items-center gap-1 rounded-md px-3 py-1.5 transition ${
                  viewMode === "3d" ? "bg-cyan-glow/15 text-cyan-glow" : "text-muted hover:text-ice"
                }`}
              >
                <Box className="h-3.5 w-3.5" /> 3D Twin
              </button>
              <button
                type="button"
                onClick={() => setViewMode("2d")}
                className={`flex items-center gap-1 rounded-md px-3 py-1.5 transition ${
                  viewMode === "2d" ? "bg-cyan-glow/15 text-cyan-glow" : "text-muted hover:text-ice"
                }`}
              >
                <NetworkIcon className="h-3.5 w-3.5" /> 2D Graph
              </button>
            </div>
            {viewMode === "2d" && (
              <div className="flex rounded-lg border border-border bg-elevated/40 p-0.5 text-[11px]">
                {(["hierarchy", "force"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setLayout(mode)}
                    className={`rounded-md px-2.5 py-1.5 capitalize transition ${
                      layout === mode ? "bg-cyan-glow/15 text-cyan-glow" : "text-muted hover:text-ice"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            )}
          </>
        }
      />

      {summaryData?.assets_by_status && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-border/70 bg-surface/70 px-3 py-2">
            <span className="font-mono text-[10px] uppercase text-muted">Assets</span>
            <p className="font-mono text-base font-semibold text-ice">{summaryData.total_assets}</p>
          </div>
          <div className="rounded-lg border border-emerald-glow/25 bg-emerald-glow/5 px-3 py-2">
            <span className="font-mono text-[10px] uppercase text-emerald-glow/80">Healthy</span>
            <p className="font-mono text-base font-semibold text-emerald-glow">{summaryData.assets_by_status.healthy ?? 0}</p>
          </div>
          <div className="rounded-lg border border-amber-glow/25 bg-amber-glow/5 px-3 py-2">
            <span className="font-mono text-[10px] uppercase text-amber-glow/80">Suspicious</span>
            <p className="font-mono text-base font-semibold text-amber-glow">{summaryData.assets_by_status.suspicious ?? 0}</p>
          </div>
          <div className="rounded-lg border border-rose-glow/30 bg-rose-glow/5 px-3 py-2">
            <span className="font-mono text-[10px] uppercase text-rose-glow/80">Compromised</span>
            <p className="font-mono text-base font-semibold text-rose-glow">{summaryData.assets_by_status.compromised ?? 0}</p>
          </div>
          <div className="rounded-lg border border-violet-glow/30 bg-violet-glow/5 px-3 py-2">
            <span className="font-mono text-[10px] uppercase text-violet-glow/80">Contained</span>
            <p className="font-mono text-base font-semibold text-violet-glow">
              {(summaryData.assets_by_status.isolated ?? 0) + (summaryData.assets_by_status.quarantined ?? 0)}
            </p>
          </div>
          <div className="rounded-lg border border-cyan-glow/30 bg-cyan-glow/5 px-3 py-2">
            <span className="font-mono text-[10px] uppercase text-cyan-glow/80">Elevated Mon</span>
            <p className="font-mono text-base font-semibold text-cyan-glow">{summaryData.monitoring_levels?.elevated ?? 0}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-4">
        <div className="space-y-5 xl:col-span-3">
          <Panel
            title={viewMode === "3d" ? "3D Interactive Cyber Twin" : "2D Topology Graph"}
            subtitle={`${filtered.nodes.length} nodes · ${filtered.connections.length} links · ${attackPaths.length} live attack vectors`}
            bodyClassName="p-3"
            action={
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-[11px]"
                  onClick={() => (viewMode === "3d" ? twin3DRef.current?.zoomIn() : graph2DRef.current?.zoomIn())}
                  title="Zoom in"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-[11px]"
                  onClick={() => (viewMode === "3d" ? twin3DRef.current?.zoomOut() : graph2DRef.current?.zoomOut())}
                  title="Zoom out"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-[11px]"
                  onClick={() => (viewMode === "3d" ? twin3DRef.current?.fit() : graph2DRef.current?.fit())}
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
                    if (viewMode === "3d") twin3DRef.current?.reset();
                    else graph2DRef.current?.reset();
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
            ) : viewMode === "3d" ? (
              <div className={vizExpanded ? "fixed inset-4 z-[70] border border-[#39E6FF]/50 bg-[#05080a] p-2 shadow-[0_0_48px_rgba(57, 230, 255,0.2)]" : ""}>
                {vizExpanded && (
                  <button
                    type="button"
                    onClick={() => setVizExpanded(false)}
                    className="mb-2 border border-[#39E6FF]/60 bg-[#071216] px-2.5 py-1 font-mono text-[10px] uppercase text-[#39E6FF] hover:bg-[#39E6FF]/15"
                  >
                    Exit Expanded 3D View
                  </button>
                )}
                <DigitalTwin3D
                  ref={twin3DRef}
                  nodes={filtered.nodes}
                  connections={filtered.connections}
                  zones={zonesData?.items}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  attackPaths={attackPaths}
                  highlightPath={activeReachPath}
                />
              </div>
            ) : (
              <TopologyGraph
                ref={graph2DRef}
                nodes={filtered.nodes}
                connections={filtered.connections}
                selectedId={selectedId}
                onSelect={setSelectedId}
                layout={layout}
              />
            )}
          </Panel>

          <Panel
            title="Segmentation, Asset Registry & Reachability"
            subtitle="Phase 2B zone policies, prohibited link remediation, asset inventory, and reachability tracing"
            action={
              <Tabs
                active={activeTab}
                onChange={setActiveTab}
                tabs={[
                  { id: "violations", label: "Violations", count: violationsData?.pagination.total },
                  { id: "policies", label: "Policies", count: policiesData?.pagination.total },
                  { id: "reachability", label: "Reachability" },
                  { id: "assets", label: "Assets", count: data.nodes.length },
                ]}
              />
            }
          >
            {activeTab === "violations" && (
              !violationsData || violationsData.items.length === 0 ? (
                <EmptyState message="No segmentation violations recorded." />
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      className="btn-ghost text-[11px]"
                      disabled={busyAction !== null}
                      onClick={handleClassifyConnections}
                    >
                      Re-classify Connections
                    </button>
                  </div>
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
                          <th className="py-2 pr-3">Reason</th>
                          <th className="py-2">Action</th>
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
                            <td className="py-2 pr-3 text-muted">{v.violation_reason ?? "—"}</td>
                            <td className="py-2">
                              <button
                                type="button"
                                className="btn-ghost px-2 py-0.5 text-[10px]"
                                disabled={busyAction !== null}
                                onClick={() =>
                                  handleRemediateConnection(
                                    v.id,
                                    v.enforcement_state === "blocked" ? "restore_connection" : "block_connection",
                                  )
                                }
                              >
                                {v.enforcement_state === "blocked" ? "Restore" : "Block"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )
            )}

            {activeTab === "policies" && (
              !policiesData || policiesData.items.length === 0 ? (
                <EmptyState message="No segmentation policies configured." />
              ) : (
                <div className="space-y-4">
                  <form onSubmit={handleEvaluatePair} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-void/40 p-3">
                    <input value={evalSrc} onChange={(e) => setEvalSrc(e.target.value)} className="input w-32 font-mono text-xs" placeholder="Source" />
                    <span className="font-mono text-xs text-muted">→</span>
                    <input value={evalDst} onChange={(e) => setEvalDst(e.target.value)} className="input w-32 font-mono text-xs" placeholder="Target" />
                    <button type="submit" className="btn-ghost text-xs" disabled={busyAction !== null}>
                      Evaluate Policy Pair
                    </button>
                    {evalOutcome && (
                      <div className="ml-auto flex items-center gap-2 text-xs">
                        <Badge value={evalOutcome.policy_status} />
                        <span className="text-muted">{evalOutcome.reason}</span>
                      </div>
                    )}
                  </form>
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

            {activeTab === "assets" && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      <th className="py-2 pr-3">Code</th>
                      <th className="py-2 pr-3">Asset</th>
                      <th className="py-2 pr-3">Zone</th>
                      <th className="py-2 pr-3">Synthetic IP</th>
                      <th className="py-2 pr-3">Monitoring</th>
                      <th className="py-2 pr-3">Risk</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {(assetsData?.items ?? filtered.nodes).slice(0, 40).map((asset) => (
                      <tr
                        key={asset.id}
                        onClick={() => selectAndFocusNode(asset.id)}
                        className="cursor-pointer hover:bg-elevated/35"
                      >
                        <td className="py-2 pr-3 font-mono text-cyan-glow">{asset.code}</td>
                        <td className="py-2 pr-3 text-ice">{asset.name}</td>
                        <td className="py-2 pr-3 font-mono text-muted">{asset.zone}</td>
                        <td className="py-2 pr-3 font-mono text-muted">{asset.synthetic_ip}</td>
                        <td className="py-2 pr-3">
                          <Badge value={asset.monitoring_level ?? "standard"} />
                        </td>
                        <td className="py-2 pr-3 font-mono text-amber-glow">{formatNumber(asset.risk_score, 1)}</td>
                        <td className="py-2">
                          <Badge value={asset.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>

        <Panel title="Node Details" subtitle={intel ? intel.node.code : "Select a node on the map"} className="xl:col-span-1">
          {!selectedId ? (
            <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-center text-muted">
              <NetworkIcon className="h-7 w-7 text-cyan-glow/50" />
              <p className="text-xs leading-relaxed">
                Click any 3D asset or node in the Digital Twin to inspect its identity, synthetic IP, segment, telemetry posture, detections, and response controls.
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
                <div>
                  <span className="text-muted">MONITORING</span>
                  <p className="text-cyan-glow">{intel.node.monitoring_level ?? "standard"}</p>
                </div>
                <div>
                  <span className="text-muted">OWNER</span>
                  <p className="truncate text-ice">{intel.node.owner || "Core Infrastructure"}</p>
                </div>
              </div>

              {/* Defensive Asset Controls */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className="btn-ghost text-[11px]"
                  disabled={busyAction !== null}
                  onClick={() => toggleMonitoring(intel.node)}
                >
                  <Cpu className="h-3 w-3 text-cyan-glow" />
                  {intel.node.monitoring_level === "elevated" ? "Std Monitor" : "Elevate Mon"}
                </button>
                {intel.node.status === "isolated" || intel.node.status === "quarantined" ? (
                  <button
                    type="button"
                    className="btn-primary text-[11px]"
                    disabled={busyAction !== null}
                    onClick={() => quickRecover(intel.node)}
                  >
                    <ShieldCheck className="h-3 w-3" /> Recover Node
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-danger text-[11px]"
                    disabled={busyAction !== null}
                    onClick={() => quickContainment(intel.node, "quarantine_asset")}
                  >
                    <ShieldOff className="h-3 w-3" /> Quarantine
                  </button>
                )}
              </div>

              <div>
                <p className="label">Connected Systems ({intel.connected_systems.length})</p>
                <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                  {intel.connected_systems.slice(0, 10).map((peer) => (
                    <button
                      key={`${peer.id}-${peer.link_type}`}
                      type="button"
                      onClick={() => selectAndFocusNode(peer.id)}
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

      <Modal
        open={registerOpen}
        title="Register Synthetic Asset"
        subtitle="Add a new synthetic enterprise asset to the central Asset Registry and 3D Digital Twin."
        onClose={() => setRegisterOpen(false)}
      >
        <form onSubmit={handleRegisterAsset} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="assetCode">Asset Code</label>
              <input
                id="assetCode"
                required
                className="input font-mono text-xs"
                value={newAsset.code}
                onChange={(e) => setNewAsset({ ...newAsset, code: e.target.value.toUpperCase() })}
                placeholder="NS-SRV-201"
              />
            </div>
            <div>
              <label className="label" htmlFor="assetType">Node Type</label>
              <select
                id="assetType"
                className="input text-xs"
                value={newAsset.node_type}
                onChange={(e) => setNewAsset({ ...newAsset, node_type: e.target.value as NetworkNode["node_type"] })}
              >
                {NODE_TYPES.filter((t) => t !== "all").map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="assetName">Display Name</label>
            <input
              id="assetName"
              required
              className="input text-xs"
              value={newAsset.name}
              onChange={(e) => setNewAsset({ ...newAsset, name: e.target.value })}
              placeholder="API Gateway East-01"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="assetZone">Security Zone</label>
              <select
                id="assetZone"
                className="input text-xs"
                value={newAsset.zone}
                onChange={(e) => setNewAsset({ ...newAsset, zone: e.target.value })}
              >
                {["perimeter", "cloud-fabric", "core-services", "data-vault", "workforce"].map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="assetCrit">Criticality (1-5)</label>
              <input
                id="assetCrit"
                type="number"
                min={1}
                max={5}
                className="input font-mono text-xs"
                value={newAsset.criticality}
                onChange={(e) => setNewAsset({ ...newAsset, criticality: Number(e.target.value) })}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost" onClick={() => setRegisterOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busyAction !== null}>
              {busyAction === "register" ? "Registering..." : "Create Asset"}
            </button>
          </div>
        </form>
      </Modal>
      <div className="mt-4 space-y-3">
        <NetworkPortalTravel
          nodes={data?.nodes ?? []}
          onTravelToNode={(id) => {
            setViewMode("3d");
            setSelectedId(id);
            twin3DRef.current?.focusNode?.(id);
          }}
        />
        <PageCinematicStrip
          title="Digital Twin Powers & FX"
          actions={[
            { kind: "gravity-well", label: "Gravity Well" },
            { kind: "gravity", label: "Gravity Control" },
            { kind: "freeze", label: "Time Freeze" },
            { kind: "xray", label: "X-Ray Vision" },
            { kind: "constellation", label: "Constellation Map" },
            { kind: "portal", label: "Portal Jump" },
            { kind: "experience", id: "multiverse", label: "Multiverse Threat Globe" },
            { kind: "shield", label: "Defense Shield" },
          ]}
        />
      </div>
    </div>
  );
}
