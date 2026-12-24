"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BrainCircuit, Clock, ShieldAlert } from "lucide-react";
import { apiPatch, ApiError } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Panel,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type { Paginated, SecurityIncident } from "@/types/sentinel";

const STATUSES = ["", "open", "investigating", "contained", "recovered", "dismissed"];
const SEVERITIES = ["", "LOW", "MEDIUM", "HIGH", "CRITICAL"];

export default function IncidentsPage() {
  const { refreshToken, refresh } = useSentinel();
  const [status, setStatus] = useState("");
  const [severity, setSeverity] = useState("");
  const [selected, setSelected] = useState<SecurityIncident | null>(null);
  const [patching, setPatching] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [decision, setDecision] = useState("");

  const {
    data: incidents,
    loading,
    error,
    refetch,
  } = useApi<Paginated<SecurityIncident>>(
    "incidents",
    { status: status || undefined, severity: severity || undefined, page_size: 50 },
    refreshToken,
  );

  async function patchIncident(id: number, payload: { status?: string; analyst_decision?: string }) {
    setPatching(true);
    setActionError(null);
    try {
      const updated = await apiPatch<SecurityIncident>(`incidents/${id}`, payload);
      setSelected(updated);
      setDecision("");
      refresh();
      refetch();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.detail : "Unable to update incident");
    } finally {
      setPatching(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="SECTOR 05 / INCIDENT RESPONSE"
        title="Incident Command"
        description="Review correlated security incidents, inspect audit timelines, and record analyst triage decisions. Containment and recovery require explicit token-gated approval in AI Intelligence."
        action={
          <Link href="/intelligence" className="btn-primary">
            <BrainCircuit className="h-3.5 w-3.5" /> Approved Response Console
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Panel
          title="Incident Queue"
          subtitle="Sorted by most recently updated"
          className="xl:col-span-2"
          bodyClassName="p-0"
          action={
            <div className="flex gap-2">
              <select value={status} onChange={(e) => setStatus(e.target.value)} className="input w-32 text-[11px]">
                {STATUSES.map((s) => (
                  <option key={s || "all"} value={s}>{s || "All statuses"}</option>
                ))}
              </select>
              <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="input w-32 text-[11px]">
                {SEVERITIES.map((s) => (
                  <option key={s || "all"} value={s}>{s || "All severities"}</option>
                ))}
              </select>
            </div>
          }
        >
          {loading && !incidents ? (
            <LoadingState />
          ) : error ? (
            <ErrorState message={error} onRetry={refetch} />
          ) : !incidents || incidents.items.length === 0 ? (
            <EmptyState message="No incidents match the current filter." />
          ) : (
            <div className="divide-y divide-border/40">
              {incidents.items.map((inc) => (
                <button
                  type="button"
                  key={inc.id}
                  onClick={() => {
                    setSelected(inc);
                    setActionError(null);
                  }}
                  className={`flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition hover:bg-elevated/40 ${
                    selected?.id === inc.id ? "bg-cyan-glow/10" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className={`h-3.5 w-3.5 ${inc.severity === "CRITICAL" ? "text-rose-glow" : "text-amber-glow"}`} />
                      <p className="truncate text-xs font-semibold text-ice">{inc.title}</p>
                    </div>
                    <p className="mt-1 font-mono text-[10px] text-muted">
                      {inc.incident_uid} · {inc.node_code} · risk {formatNumber(inc.risk_score, 1)} ·{" "}
                      {formatTime(inc.created_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge value={inc.severity} />
                    <Badge value={inc.status} />
                  </div>
                </button>
              ))}
            </div>
          )}
        </Panel>

        <div className="space-y-5">
          <Panel title="Incident Detail" subtitle="Timeline and analyst triage">
            {selected ? (
              <div className="space-y-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-[10px] text-cyan-glow">{selected.incident_uid}</p>
                      <h3 className="mt-1 text-sm font-semibold text-ice">{selected.title}</h3>
                    </div>
                    <Badge value={selected.status} />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge value={selected.severity} />
                    <span className="chip border-border bg-elevated/50 text-muted">{selected.node_code}</span>
                    {selected.threat_category && (
                      <span className="chip border-border bg-elevated/50 text-muted">
                        {selected.threat_category.replaceAll("_", " ")}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                    <p className="text-[10px] uppercase tracking-wider text-muted">Risk Score</p>
                    <p className="mt-1 font-mono text-lg text-amber-glow">{formatNumber(selected.risk_score, 1)}</p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                    <p className="text-[10px] uppercase tracking-wider text-muted">Node State</p>
                    <p className="mt-1"><Badge value={selected.node_status} /></p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Link href={`/intelligence?incident=${selected.id}`} className="btn-primary flex-1">
                    <BrainCircuit className="h-3.5 w-3.5" /> AI Assessment <ArrowUpRight className="h-3 w-3" />
                  </Link>
                  {(selected.status === "open" || selected.status === "investigating") && (
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={patching}
                      onClick={() => patchIncident(selected.id, { status: "investigating" })}
                    >
                      <Clock className="h-3.5 w-3.5" /> Triage
                    </button>
                  )}
                </div>

                <div>
                  <label className="label" htmlFor="analystDecision">Analyst Decision Note</label>
                  <div className="flex gap-2">
                    <input
                      id="analystDecision"
                      value={decision}
                      onChange={(e) => setDecision(e.target.value)}
                      placeholder="Add triage note..."
                      className="input text-xs"
                      maxLength={200}
                    />
                    <button
                      type="button"
                      className="btn-ghost shrink-0"
                      disabled={patching || !decision.trim()}
                      onClick={() => patchIncident(selected.id, { analyst_decision: decision })}
                    >
                      Save
                    </button>
                  </div>
                  {selected.analyst_decision && (
                    <p className="mt-1.5 text-[11px] text-muted">Saved: {selected.analyst_decision}</p>
                  )}
                  {actionError && <p className="mt-2 text-[11px] text-rose-glow">{actionError}</p>}
                </div>

                <div>
                  <p className="label">Audit Timeline ({selected.timeline.length})</p>
                  <div className="max-h-[300px] space-y-2 overflow-y-auto border-l border-border/70 pl-3">
                    {selected.timeline.map((entry, idx) => (
                      <div key={`${entry.timestamp}-${idx}`} className="relative">
                        <span className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full border border-void bg-cyan-glow" />
                        <p className="font-mono text-[10px] text-cyan-glow/90">
                          {entry.event} <span className="text-muted">· {entry.actor}</span>
                        </p>
                        <p className="mt-0.5 text-[11px] text-ice/80">{entry.detail}</p>
                        <p className="mt-0.5 font-mono text-[9px] text-muted">{formatTime(entry.timestamp)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <EmptyState message="Select an incident from the queue to inspect its timeline." />
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
