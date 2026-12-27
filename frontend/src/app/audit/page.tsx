"use client";

import { useState } from "react";
import { Activity, ClipboardList, RefreshCw, ShieldCheck } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
  PaginationBar,
  Panel,
  Tabs,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type { AuditLogRecord, AuditSummary, Paginated, PlatformDomainEvent } from "@/types/sentinel";

export default function AuditLedgerPage() {
  const { refreshToken, liveEvents } = useSentinel();
  const [tab, setTab] = useState<"audit" | "events">("audit");
  const [sourceFilter, setSourceFilter] = useState<"all" | "platform" | "threat_intel">("all");
  const [actionFilter, setActionFilter] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState("");
  const [page, setPage] = useState(1);

  const { data: summary } = useApi<AuditSummary>("audit/summary", undefined, refreshToken);
  const {
    data: auditData,
    loading: auditLoading,
    error: auditError,
    refetch: refetchAudit,
  } = useApi<Paginated<AuditLogRecord>>(
    tab === "audit" ? "audit/events" : null,
    {
      source: sourceFilter,
      action: actionFilter.trim() || undefined,
      actor: actorFilter.trim() || undefined,
      outcome: outcomeFilter || undefined,
      page,
      page_size: 30,
    },
    refreshToken,
  );
  const {
    data: eventsData,
    loading: eventsLoading,
    refetch: refetchEvents,
  } = useApi<{ items: PlatformDomainEvent[]; source: string }>(
    tab === "events" ? "events/recent" : null,
    { limit: 80 },
    refreshToken,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="SECTOR 12 / UNIFIED AUDIT & EVENT LEDGER"
        title="Audit & Event Ledger"
        description="Immutable historical audit trail uniting platform operations (Asset Registry, Policies, Legacy Responses) and append-only Phase 5 Threat Intelligence logs alongside SharedEventBus domain events."
        action={
          <>
            <Tabs
              active={tab}
              onChange={(v) => setTab(v as "audit" | "events")}
              tabs={[
                { id: "audit", label: "Audit Trail", count: summary?.total_audit_records },
                { id: "events", label: "Event Bus History", count: summary?.event_bus_count },
              ]}
            />
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                refetchAudit();
                refetchEvents();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </>
        }
      />

      {summary && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label="Total Audit Records"
            value={formatNumber(summary.total_audit_records)}
            hint="Combined platform + append-only logs"
            tone="cyan"
            icon={<ClipboardList className="h-4 w-4" />}
          />
          <KpiCard
            label="Platform Audits"
            value={formatNumber(summary.platform_audit_count)}
            hint="Assets, policies & simulation control"
            tone="emerald"
            icon={<ShieldCheck className="h-4 w-4" />}
          />
          <KpiCard
            label="Threat Intel Audits"
            value={formatNumber(summary.threat_intel_audit_count)}
            hint="Append-only IOC, incident & response log"
            tone="violet"
          />
          <KpiCard
            label="Event Bus Persisted"
            value={formatNumber(summary.event_bus_count)}
            hint={`${liveEvents.length} buffered live WS frames`}
            tone="amber"
            icon={<Activity className="h-4 w-4" />}
          />
        </div>
      )}

      {tab === "audit" ? (
        <Panel
          title="Unified Audit Records"
          subtitle="Chronological actor-attributed actions across all defense and simulation subsystems"
          bodyClassName="p-0"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={sourceFilter}
                onChange={(e) => {
                  setSourceFilter(e.target.value as typeof sourceFilter);
                  setPage(1);
                }}
                className="input w-36 py-1.5 text-xs"
              >
                <option value="all">All sources</option>
                <option value="platform">Platform</option>
                <option value="threat_intel">Threat Intel (Append-only)</option>
              </select>
              <input
                value={actionFilter}
                onChange={(e) => {
                  setActionFilter(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter action..."
                className="input w-36 py-1.5 font-mono text-xs"
              />
              <input
                value={actorFilter}
                onChange={(e) => {
                  setActorFilter(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter actor..."
                className="input w-32 py-1.5 text-xs"
              />
              <select
                value={outcomeFilter}
                onChange={(e) => {
                  setOutcomeFilter(e.target.value);
                  setPage(1);
                }}
                className="input w-28 py-1.5 text-xs"
              >
                <option value="">All outcomes</option>
                <option value="success">success</option>
                <option value="rejected">rejected</option>
                <option value="failed">failed</option>
              </select>
            </div>
          }
        >
          {auditLoading && !auditData ? (
            <LoadingState label="Querying unified audit ledger..." />
          ) : auditError ? (
            <ErrorState message={auditError} onRetry={refetchAudit} />
          ) : !auditData || auditData.items.length === 0 ? (
            <EmptyState message="No audit entries match the selected filters." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-4 py-2.5">UID</th>
                      <th className="px-4 py-2.5">Source</th>
                      <th className="px-4 py-2.5">Actor</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Target</th>
                      <th className="px-4 py-2.5">Outcome</th>
                      <th className="px-4 py-2.5">Details</th>
                      <th className="px-4 py-2.5">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {auditData.items.map((row) => (
                      <tr key={`${row.source}-${row.uid}`} className="hover:bg-elevated/30">
                        <td className="px-4 py-2.5 font-mono text-[10px] text-cyan-glow">{row.uid}</td>
                        <td className="px-4 py-2.5">
                          <Badge value={row.source === "threat_intel" ? "CONTAINED" : "LOW_WATCH"} label={row.source} />
                        </td>
                        <td className="px-4 py-2.5 font-mono text-ice">{row.actor}</td>
                        <td className="px-4 py-2.5 font-mono text-ice/90">{row.action}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-muted">
                          {row.object_type}:{row.object_id}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge value={row.outcome === "success" ? "approved" : row.outcome} />
                        </td>
                        <td className="max-w-xs truncate px-4 py-2.5 font-mono text-[10px] text-muted">
                          {JSON.stringify(row.details ?? {})}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[10px] text-muted">{formatTime(row.timestamp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="p-4">
                <PaginationBar
                  page={auditData.pagination.page}
                  pages={auditData.pagination.pages}
                  total={auditData.pagination.total}
                  onPageChange={setPage}
                />
              </div>
            </>
          )}
        </Panel>
      ) : (
        <Panel
          title="SharedEventBus Historical Buffer"
          subtitle={`Source: ${eventsData?.source ?? "event_bus_buffer"} · synchronized across WebSocket channels`}
          bodyClassName="p-0"
        >
          {eventsLoading && !eventsData ? (
            <LoadingState label="Loading SharedEventBus history..." />
          ) : !eventsData || eventsData.items.length === 0 ? (
            <EmptyState message="No domain events recorded yet." />
          ) : (
            <div className="divide-y divide-border/50">
              {eventsData.items.map((ev) => (
                <div key={ev.event_uid} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
                  <div className="flex items-center gap-2">
                    <Badge value={ev.severity} label={ev.channel} />
                    <span className="font-mono text-cyan-glow">{ev.event_type}</span>
                    <span className="font-mono text-[10px] text-muted">
                      {ev.source_module} → {ev.entity_type}:{ev.entity_id}
                    </span>
                  </div>
                  <span className="max-w-md truncate font-mono text-[10px] text-ice/80">
                    {JSON.stringify(ev.payload ?? {})}
                  </span>
                  <span className="font-mono text-[10px] text-muted">{formatTime(ev.timestamp)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
