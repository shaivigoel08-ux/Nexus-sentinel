"use client";

import { useMemo, useState } from "react";
import { PageCinematicStrip } from "@/cinematic/PageCinematicStrip";
import {
  Database,
  FileSearch,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { analystTokenHeader, apiPatch, apiPost, ApiError } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  Drawer,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  Modal,
  PageHeader,
  PaginationBar,
  Panel,
  Tabs,
  UnauthorizedState,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type {
  IOCEnrichment,
  IOCStatus,
  IOCType,
  Paginated,
  ThreatCorrelation,
  ThreatIndicator,
  ThreatSource,
} from "@/types/sentinel";

const IOC_TYPES: IOCType[] = ["ipv4", "ipv6", "domain", "url", "md5", "sha1", "sha256"];
const IOC_STATUSES: IOCStatus[] = ["active", "inactive", "expired", "revoked"];

export default function ThreatIntelPage() {
  const { analystToken, authRequired, setAuthModalOpen, refreshToken, refresh, pushToast } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);
  const canAccessProtected = Boolean(analystToken || !authRequired);

  const [tab, setTab] = useState("indicators");
  const [iocTypeFilter, setIocTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [minConfidence, setMinConfidence] = useState(0);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [selectedIoc, setSelectedIoc] = useState<ThreatIndicator | null>(null);
  const [ingestOpen, setIngestOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Ingest form
  const [newType, setNewType] = useState<IOCType>("ipv4");
  const [newValue, setNewValue] = useState("");
  const [newSource, setNewSource] = useState("default-local-feed");
  const [newSeverity, setNewSeverity] = useState<"LOW" | "MEDIUM" | "HIGH" | "CRITICAL">("HIGH");
  const [newConfidence, setNewConfidence] = useState("0.85");
  const [newTags, setNewTags] = useState("");

  // Correlation probe form
  const [probeIp, setProbeIp] = useState("");
  const [probeDomain, setProbeDomain] = useState("");
  const [probeHash, setProbeHash] = useState("");
  const [probeScore, setProbeScore] = useState("0.75");
  const [matchTypeFilter, setMatchTypeFilter] = useState("");
  const [corrPage, setCorrPage] = useState(1);

  const {
    data: iocs,
    loading: iocsLoading,
    error: iocsError,
    errorStatus: iocsStatus,
    refetch: refetchIocs,
  } = useApi<Paginated<ThreatIndicator>>(
    canAccessProtected ? "threat-intel/indicators" : null,
    { ioc_type: iocTypeFilter || undefined, status: statusFilter || undefined, page, page_size: 25 },
    refreshToken,
    authHeaders,
  );

  const { data: sources } = useApi<{ items: ThreatSource[] }>(
    canAccessProtected ? "threat-intel/sources" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const {
    data: correlations,
    loading: corrLoading,
    refetch: refetchCorrs,
  } = useApi<Paginated<ThreatCorrelation>>(
    canAccessProtected ? "threat-intel/correlations" : null,
    { match_type: matchTypeFilter || undefined, page: corrPage, page_size: 25 },
    refreshToken,
    authHeaders,
  );

  const {
    data: enrichments,
    loading: enrichLoading,
    refetch: refetchEnrichments,
  } = useApi<{ items: IOCEnrichment[] }>(
    canAccessProtected && selectedIoc ? `threat-intel/indicators/${selectedIoc.indicator_uid}/enrichments` : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const filteredIocs = useMemo(() => {
    if (!iocs?.items) return [];
    const q = search.trim().toLowerCase();
    return iocs.items.filter((ind) => {
      if (ind.confidence < minConfidence) return false;
      if (
        q &&
        !ind.normalized_value.toLowerCase().includes(q) &&
        !ind.indicator_uid.toLowerCase().includes(q) &&
        !ind.tags_json.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [iocs, search, minConfidence]);

  async function handleIngest(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const tags = newTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await apiPost<{ created: boolean; indicator: ThreatIndicator }>(
        "threat-intel/indicators",
        {
          ioc_type: newType,
          value: newValue.trim(),
          source_name: newSource.trim() || "default-local-feed",
          severity: newSeverity,
          confidence: Number(newConfidence),
          tags,
        },
        authHeaders,
      );
      pushToast({
        tone: "success",
        title: res.created ? "IOC ingested" : "Existing IOC merged",
        detail: `${res.indicator.ioc_type}:${res.indicator.normalized_value}`,
      });
      setIngestOpen(false);
      setNewValue("");
      setNewTags("");
      refresh();
      refetchIocs();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "IOC ingestion failed",
        detail: err instanceof ApiError ? err.detail : "Unexpected error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleEnrich(ind: ThreatIndicator) {
    setBusy(true);
    try {
      const rec = await apiPost<IOCEnrichment>(
        `threat-intel/indicators/${ind.indicator_uid}/enrich`,
        {},
        authHeaders,
      );
      pushToast({
        tone: "info",
        title: "Simulated enrichment recorded",
        detail: `${rec.adapter_name} · freshness=${rec.freshness_status}`,
      });
      refetchEnrichments();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Enrichment failed",
        detail: err instanceof ApiError ? err.detail : "Unexpected error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusChange(ind: ThreatIndicator, nextStatus: IOCStatus) {
    setBusy(true);
    try {
      const updated = await apiPatch<ThreatIndicator>(
        `threat-intel/indicators/${ind.indicator_uid}/status`,
        { status: nextStatus },
        authHeaders,
      );
      setSelectedIoc(updated);
      pushToast({ tone: "success", title: "IOC status updated", detail: `${updated.indicator_uid} → ${updated.status}` });
      refetchIocs();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Status update failed",
        detail: err instanceof ApiError ? err.detail : "Unexpected error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCorrelate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiPost<{ items: ThreatCorrelation[] }>(
        "threat-intel/correlate",
        {
          source_ip: probeIp.trim() || undefined,
          domain: probeDomain.trim() || undefined,
          file_hash: probeHash.trim() || undefined,
          anomaly_score: Number(probeScore),
        },
        authHeaders,
      );
      pushToast({
        tone: "info",
        title: `Correlation complete (${res.items.length} outcome${res.items.length === 1 ? "" : "s"})`,
        detail: res.items[0]?.match_type ?? "no_match",
      });
      refetchCorrs();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Correlation failed",
        detail: err instanceof ApiError ? err.detail : "Unexpected error",
      });
    } finally {
      setBusy(false);
    }
  }

  if (!canAccessProtected || iocsStatus === 401 || iocsStatus === 403 || iocsStatus === 503) {
    return (
      <div>
        <PageHeader
          eyebrow="SECTOR 03 / THREAT INTELLIGENCE CENTRE"
          title="Threat Intelligence"
          description="Normalized IOC repository, simulated local enrichment, and observable correlation."
        />
        <UnauthorizedState
          message={iocsError ?? "All /api/v1/threat-intel/* endpoints require a valid X-Analyst-Token."}
          onAuthenticate={() => setAuthModalOpen(true)}
        />
      </div>
    );
  }

  const activeCount = filteredIocs.filter((i) => i.status === "active").length;
  const expiredCount = filteredIocs.filter((i) => i.status === "expired").length;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="SECTOR 03 / THREAT INTELLIGENCE CENTRE"
        title="Threat Intelligence"
        description="Manage normalized IOCs (IPv4, IPv6, Domain, URL, MD5, SHA-1, SHA-256), run simulated local enrichment, and inspect observable correlations."
        action={
          <>
            <button type="button" className="btn-ghost" onClick={refresh}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
            <button type="button" className="btn-primary" onClick={() => setIngestOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Ingest IOC
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total Indicators" value={iocs?.pagination.total ?? 0} hint="Normalized deduplicated IOCs" tone="cyan" icon={<ShieldAlert className="h-4 w-4" />} />
        <KpiCard label="Active (Page)" value={activeCount} hint={`${expiredCount} expired on current view`} tone="emerald" icon={<Sparkles className="h-4 w-4" />} />
        <KpiCard label="Intel Sources" value={sources?.items.length ?? 0} hint="Registered local & mock feeds" tone="violet" icon={<Database className="h-4 w-4" />} />
        <KpiCard label="Correlations" value={correlations?.pagination.total ?? 0} hint="Observable-to-IOC evaluations" tone="amber" icon={<FileSearch className="h-4 w-4" />} />
      </div>

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "indicators", label: "Indicators (IOCs)", count: iocs?.pagination.total },
          { id: "correlations", label: "Correlations", count: correlations?.pagination.total },
          { id: "sources", label: "Sources", count: sources?.items.length },
        ]}
      />

      {tab === "indicators" && (
        <Panel
          title="Indicator Repository"
          subtitle="Click any indicator to inspect provenance, update status, or run LocalMockEnrichmentAdapter (SIMULATED)"
          bodyClassName="p-0"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search value, UID, tag..."
                  className="input w-44 py-1.5 pl-8 text-xs"
                />
              </div>
              <select
                value={iocTypeFilter}
                onChange={(e) => {
                  setIocTypeFilter(e.target.value);
                  setPage(1);
                }}
                className="input w-28 py-1.5 text-xs"
              >
                <option value="">All types</option>
                {IOC_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="input w-28 py-1.5 text-xs"
              >
                <option value="">All statuses</option>
                {IOC_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select
                value={minConfidence}
                onChange={(e) => setMinConfidence(Number(e.target.value))}
                className="input w-32 py-1.5 text-xs"
              >
                <option value={0}>Any confidence</option>
                <option value={0.5}>Conf ≥ 0.50</option>
                <option value={0.75}>Conf ≥ 0.75</option>
                <option value={0.9}>Conf ≥ 0.90</option>
              </select>
            </div>
          }
        >
          {iocsLoading && !iocs ? (
            <LoadingState />
          ) : iocsError ? (
            <ErrorState message={iocsError} onRetry={refetchIocs} />
          ) : filteredIocs.length === 0 ? (
            <EmptyState message="No indicators match the current filters." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-4 py-2.5">UID</th>
                      <th className="px-4 py-2.5">Type</th>
                      <th className="px-4 py-2.5">Normalized Value</th>
                      <th className="px-4 py-2.5">Severity</th>
                      <th className="px-4 py-2.5">Confidence</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Expires</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {filteredIocs.map((ind) => (
                      <tr
                        key={ind.indicator_uid}
                        onClick={() => setSelectedIoc(ind)}
                        className="cursor-pointer transition hover:bg-elevated/40"
                      >
                        <td className="px-4 py-2.5 font-mono text-cyan-glow">{ind.indicator_uid}</td>
                        <td className="px-4 py-2.5 font-mono uppercase text-muted">{ind.ioc_type}</td>
                        <td className="max-w-xs truncate px-4 py-2.5 font-mono text-ice">{ind.normalized_value}</td>
                        <td className="px-4 py-2.5">
                          <Badge value={ind.severity} />
                        </td>
                        <td className="px-4 py-2.5 font-mono text-ice">{formatNumber(ind.confidence, 2)}</td>
                        <td className="px-4 py-2.5">
                          <Badge value={ind.status} />
                        </td>
                        <td className="px-4 py-2.5 text-muted">{formatTime(ind.expires_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {iocs && (
                <PaginationBar
                  page={iocs.pagination.page}
                  pages={iocs.pagination.pages}
                  total={iocs.pagination.total}
                  onPageChange={setPage}
                />
              )}
            </>
          )}
        </Panel>
      )}

      {tab === "correlations" && (
        <div className="space-y-5">
          <Panel title="Run Observable Correlation" subtitle="Matches observable fields against stored IOCs (zero Phase 3 ground-truth leakage)">
            <form onSubmit={handleCorrelate} className="grid grid-cols-1 gap-3 md:grid-cols-5">
              <input value={probeIp} onChange={(e) => setProbeIp(e.target.value)} placeholder="Source IP (e.g. 198.51.100.10)" className="input font-mono text-xs" />
              <input value={probeDomain} onChange={(e) => setProbeDomain(e.target.value)} placeholder="Domain (e.g. bad.example)" className="input font-mono text-xs" />
              <input value={probeHash} onChange={(e) => setProbeHash(e.target.value)} placeholder="File hash (MD5/SHA1/SHA256)" className="input font-mono text-xs" />
              <input type="number" step="0.05" min="0" max="1" value={probeScore} onChange={(e) => setProbeScore(e.target.value)} placeholder="Anomaly score" className="input font-mono text-xs" />
              <button type="submit" className="btn-primary" disabled={busy}>
                Correlate Observables
              </button>
            </form>
          </Panel>

          <Panel
            title="Correlation History"
            bodyClassName="p-0"
            action={
              <select
                value={matchTypeFilter}
                onChange={(e) => {
                  setMatchTypeFilter(e.target.value);
                  setCorrPage(1);
                }}
                className="input w-48 py-1.5 text-xs"
              >
                <option value="">All match types</option>
                <option value="direct_ioc_match">direct_ioc_match</option>
                <option value="simulated_intelligence">simulated_intelligence</option>
                <option value="contextual_association">contextual_association</option>
                <option value="no_match">no_match</option>
              </select>
            }
          >
            {corrLoading && !correlations ? (
              <LoadingState />
            ) : !correlations || correlations.items.length === 0 ? (
              <EmptyState message="No correlation records found." />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                      <tr>
                        <th className="px-4 py-2.5">UID</th>
                        <th className="px-4 py-2.5">Match Type</th>
                        <th className="px-4 py-2.5">Observable</th>
                        <th className="px-4 py-2.5">Score</th>
                        <th className="px-4 py-2.5">Explanation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {correlations.items.map((c) => (
                        <tr key={c.correlation_uid} className="hover:bg-elevated/30">
                          <td className="px-4 py-2.5 font-mono text-cyan-glow">{c.correlation_uid}</td>
                          <td className="px-4 py-2.5">
                            <Badge value={c.match_type} />
                          </td>
                          <td className="px-4 py-2.5 font-mono text-ice">
                            {c.matched_field ? `${c.matched_field}=${c.matched_value}` : "—"}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-ice">{formatNumber(c.correlation_score, 3)}</td>
                          <td className="px-4 py-2.5 text-muted">{c.explanation}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  page={correlations.pagination.page}
                  pages={correlations.pagination.pages}
                  total={correlations.pagination.total}
                  onPageChange={setCorrPage}
                />
              </>
            )}
          </Panel>
        </div>
      )}

      {tab === "sources" && (
        <Panel title="Threat Intelligence Sources" bodyClassName="p-0">
          {!sources || sources.items.length === 0 ? (
            <EmptyState message="No threat intelligence sources registered." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-4 py-2.5">UID</th>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Provider Type</th>
                    <th className="px-4 py-2.5">Reliability</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {sources.items.map((s) => (
                    <tr key={s.source_uid} className="hover:bg-elevated/30">
                      <td className="px-4 py-2.5 font-mono text-cyan-glow">{s.source_uid}</td>
                      <td className="px-4 py-2.5 font-medium text-ice">{s.name}</td>
                      <td className="px-4 py-2.5 font-mono text-muted">{s.provider_type}</td>
                      <td className="px-4 py-2.5 font-mono text-ice">{formatNumber(s.reliability_score, 2)}</td>
                      <td className="px-4 py-2.5">
                        <Badge value={s.enabled ? "active" : "inactive"} label={s.enabled ? "enabled" : "disabled"} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      <Drawer
        open={Boolean(selectedIoc)}
        title={selectedIoc ? `${selectedIoc.ioc_type.toUpperCase()}: ${selectedIoc.normalized_value}` : ""}
        subtitle={selectedIoc?.indicator_uid}
        onClose={() => setSelectedIoc(null)}
      >
        {selectedIoc && (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge value={selectedIoc.status} />
                <Badge value={selectedIoc.severity} />
              </div>
              <button type="button" className="btn-primary" disabled={busy} onClick={() => handleEnrich(selectedIoc)}>
                <Sparkles className="h-3.5 w-3.5" /> Run Simulated Enrichment
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-void/50 p-3 font-mono text-[11px]">
              <div>
                <span className="text-muted">CONFIDENCE</span>
                <p className="text-ice">{formatNumber(selectedIoc.confidence, 2)}</p>
              </div>
              <div>
                <span className="text-muted">EXPIRES</span>
                <p className="text-ice">{formatTime(selectedIoc.expires_at)}</p>
              </div>
              <div>
                <span className="text-muted">FIRST SEEN</span>
                <p className="text-ice">{formatTime(selectedIoc.first_seen)}</p>
              </div>
              <div>
                <span className="text-muted">LAST SEEN</span>
                <p className="text-ice">{formatTime(selectedIoc.last_seen)}</p>
              </div>
            </div>

            <div>
              <p className="label">Update Status</p>
              <div className="flex flex-wrap gap-2">
                {IOC_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    disabled={busy || selectedIoc.status === st}
                    onClick={() => handleStatusChange(selectedIoc, st)}
                    className="btn-ghost px-2.5 py-1 text-[11px] capitalize"
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="label">Provenance ({selectedIoc.provenance_json.length})</p>
              <pre className="max-h-36 overflow-auto rounded-lg border border-border bg-void/60 p-3 font-mono text-[10px] text-muted">
                {JSON.stringify(selectedIoc.provenance_json, null, 2)}
              </pre>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="label mb-0">Enrichment History</p>
                <span className="chip border-violet-glow/40 bg-violet-glow/10 text-violet-glow">
                  SIMULATED LOCAL ADAPTER
                </span>
              </div>
              {enrichLoading ? (
                <LoadingState label="Loading enrichment history..." />
              ) : !enrichments || enrichments.items.length === 0 ? (
                <EmptyState message="No enrichments recorded yet." />
              ) : (
                <div className="space-y-2">
                  {enrichments.items.map((enr) => (
                    <div key={enr.enrichment_uid} className="rounded-lg border border-border bg-void/50 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-cyan-glow">{enr.adapter_name}</span>
                        <Badge value={enr.is_simulated ? "simulated_intelligence" : "active"} label={enr.is_simulated ? "SIMULATED" : "EXTERNAL"} />
                      </div>
                      <p className="mt-1.5 text-ice/90">{enr.summary}</p>
                      <p className="mt-1 font-mono text-[10px] text-muted">
                        Freshness: {enr.freshness_status} · Normalized Confidence: {formatNumber(enr.normalized_confidence, 2)} · {formatTime(enr.enriched_at)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Drawer>

      <Modal open={ingestOpen} title="Ingest Threat Indicator" subtitle="Normalized and deduplicated via Phase 5 repository" onClose={() => setIngestOpen(false)}>
        <form onSubmit={handleIngest} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">IOC Type</label>
              <select value={newType} onChange={(e) => setNewType(e.target.value as IOCType)} className="input text-xs">
                {IOC_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Severity</label>
              <select value={newSeverity} onChange={(e) => setNewSeverity(e.target.value as typeof newSeverity)} className="input text-xs">
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
          </div>
          <div>
            <label className="label">Indicator Value</label>
            <input required value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder="e.g. 203.0.113.42 or malware.example" className="input font-mono text-xs" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Source Name</label>
              <input value={newSource} onChange={(e) => setNewSource(e.target.value)} className="input text-xs" />
            </div>
            <div>
              <label className="label">Confidence (0–1)</label>
              <input type="number" step="0.05" min="0" max="1" value={newConfidence} onChange={(e) => setNewConfidence(e.target.value)} className="input font-mono text-xs" />
            </div>
          </div>
          <div>
            <label className="label">Tags (comma-separated)</label>
            <input value={newTags} onChange={(e) => setNewTags(e.target.value)} placeholder="c2, exfil" className="input text-xs" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost" onClick={() => setIngestOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Ingesting..." : "Ingest Indicator"}
            </button>
          </div>
        </form>
      </Modal>
      <div className="mt-4">
        <PageCinematicStrip
          title="Threat Intel Powers & FX"
          actions={[
            { kind: "xray", label: "X-Ray Vision" },
            { kind: "blast", label: "Energy Blast" },
            { kind: "experience", id: "scanner", label: "Holographic Threat Scanner" },
            { kind: "experience", id: "multiverse", label: "Multiverse Threat Globe" },
          ]}
        />
      </div>
    </div>
  );
}
