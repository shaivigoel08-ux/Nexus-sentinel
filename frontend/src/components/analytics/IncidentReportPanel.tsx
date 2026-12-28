"use client";

import { useMemo, useState } from "react";
import { Download, FileSpreadsheet, FileText, ShieldCheck } from "lucide-react";
import { buildApiUrl } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { Badge, EmptyState, ErrorState, LoadingState, formatTime } from "@/components/ui";
import type { IncidentReportDocument, ReportableIncidentItem } from "@/types/sentinel";

export function IncidentReportPanel({ refreshToken }: { refreshToken: number }) {
  const { data: listData, loading: listLoading } = useApi<{ items: ReportableIncidentItem[] }>(
    "reports/incidents",
    undefined,
    refreshToken,
  );
  const items = useMemo(() => listData?.items ?? [], [listData]);
  const [selectedUid, setSelectedUid] = useState<string>("");
  const activeUid = selectedUid || items[0]?.incident_uid || "";

  const {
    data: report,
    loading: repLoading,
    error: repError,
    refetch,
  } = useApi<IncidentReportDocument>(
    activeUid ? `reports/incidents/${encodeURIComponent(activeUid)}` : null,
    { format: "json" },
    refreshToken,
  );

  function triggerDownload(format: "pdf" | "csv" | "json") {
    if (!activeUid) return;
    const url = buildApiUrl(`reports/incidents/${encodeURIComponent(activeUid)}`, { format });
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      {/* Left incident picker */}
      <section className="panel xl:col-span-4">
        <div className="panel-header">
          <h2 className="panel-title">Stored Incidents ({items.length})</h2>
        </div>
        {listLoading && items.length === 0 ? (
          <LoadingState />
        ) : items.length === 0 ? (
          <EmptyState message="No incidents available to generate reports." />
        ) : (
          <div className="max-h-[720px] divide-y divide-border/50 overflow-y-auto">
            {items.map((inc) => {
              const selected = inc.incident_uid === activeUid;
              return (
                <button
                  key={inc.incident_uid}
                  type="button"
                  onClick={() => setSelectedUid(inc.incident_uid)}
                  className={`block w-full px-3.5 py-2.5 text-left transition-colors ${
                    selected ? "bg-cyan-glow/10" : "hover:bg-elevated/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-cyan-glow">{inc.incident_uid}</span>
                    <Badge value={inc.severity} />
                  </div>
                  <p className="mt-0.5 truncate text-xs text-ice">{inc.title}</p>
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-muted">
                    <span>{inc.node_code} · {inc.alerts_count} alert(s)</span>
                    <Badge value={inc.status} />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Right full 9-section incident report preview + PDF/CSV export */}
      <section className="panel xl:col-span-8">
        <div className="panel-header flex-wrap">
          <div>
            <h2 className="panel-title">
              {report ? `Executive Incident Report · ${report.report_uid}` : "Incident Report Preview"}
            </h2>
            <p className="mt-0.5 font-mono text-[10px] text-muted">
              Provenance: stored_sqlite_records_only · zero fabricated narrative
            </p>
          </div>
          {report && (
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => triggerDownload("pdf")} className="btn-primary px-2.5 py-1 text-[11px]">
                <FileText className="h-3.5 w-3.5" /> Export PDF
              </button>
              <button type="button" onClick={() => triggerDownload("csv")} className="btn-ghost px-2.5 py-1 text-[11px]">
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-glow" /> Export CSV
              </button>
              <button type="button" onClick={() => triggerDownload("json")} className="btn-ghost px-2.5 py-1 text-[11px]">
                <Download className="h-3.5 w-3.5" /> JSON
              </button>
            </div>
          )}
        </div>

        <div className="space-y-4 p-4 text-xs">
          {repLoading && !report ? (
            <LoadingState label="Assembling incident report from SQLite records..." />
          ) : repError ? (
            <ErrorState message={repError} onRetry={refetch} />
          ) : !report ? (
            <EmptyState message="Select an incident to generate its executive report." />
          ) : (
            <>
              {/* 1. Executive Summary */}
              <div className="rounded border border-border bg-void/50 p-3.5">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-glow">
                    1. Executive Summary
                  </span>
                  <div className="flex gap-1.5">
                    <Badge value={report.incident.severity} />
                    <Badge value={report.incident.status} />
                  </div>
                </div>
                <p className="leading-relaxed text-ice/90">{report.executive_summary}</p>
                <p className="mt-1.5 font-mono text-[9px] text-muted">{report.synthetic_disclaimer}</p>
              </div>

              {/* 2. Attack Classification & 4. Business Impact */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded border border-border/70 bg-void/40 p-3">
                  <p className="label">2. Attack Classification</p>
                  <p className="font-semibold text-ice">{report.attack_classification.threat_category}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-muted">
                    source: {report.attack_classification.source_type} · risk: {report.attack_classification.risk_score}/100
                  </p>
                  <div className="mt-2 space-y-1">
                    {report.attack_classification.mitre_techniques.map((m) => (
                      <div key={m.technique_id} className="rounded border border-border/60 bg-panel px-2 py-1 font-mono text-[10px]">
                        <span className="text-amber-glow">{m.technique_id}</span> · {m.name} ({m.tactic})
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded border border-border/70 bg-void/40 p-3">
                  <div className="mb-1 flex items-center justify-between">
                    <p className="label mb-0">4. Business Impact Assessment</p>
                    <Badge value={report.business_impact_assessment.impact_level === "SEVERE" ? "CRITICAL" : report.business_impact_assessment.impact_level === "HIGH" ? "HIGH" : "MEDIUM"} label={report.business_impact_assessment.impact_level} />
                  </div>
                  <p className="text-[11px] leading-relaxed text-ice/85">{report.business_impact_assessment.rationale}</p>
                  {report.business_impact_assessment.reachable_critical_databases.length > 0 && (
                    <p className="mt-2 font-mono text-[10px] text-rose-glow">
                      Reachable DBs:{" "}
                      {report.business_impact_assessment.reachable_critical_databases
                        .map((d) => `${d.target_code} (${d.min_hops} hops)`)
                        .join(", ")}
                    </p>
                  )}
                </div>
              </div>

              {/* 3. Affected Assets */}
              <div>
                <p className="label">3. Affected Assets ({report.affected_assets.length})</p>
                <div className="overflow-x-auto rounded border border-border/70">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Role</th>
                        <th>Asset</th>
                        <th>Zone</th>
                        <th>Crit</th>
                        <th>Risk</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono text-[11px] tabular">
                      {report.affected_assets.map((a) => (
                        <tr key={a.code}>
                          <td className="text-[10px] text-muted">{a.role}</td>
                          <td className="text-cyan-glow">{a.code}</td>
                          <td className="text-[10px] uppercase text-muted">{a.zone}</td>
                          <td>{a.criticality}/5</td>
                          <td className="text-amber-glow">{a.risk_score}</td>
                          <td><Badge value={a.current_status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 5. Incident Chronology */}
              <div>
                <p className="label">5. Incident Chronology ({report.incident_chronology.length} events)</p>
                <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                  {report.incident_chronology.map((c, idx) => (
                    <div key={idx} className="rounded border border-border/60 bg-void/40 px-3 py-1.5 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                        <span className="text-cyan-glow">{c.source} · {c.event}</span>
                        <span className="text-muted">{formatTime(c.timestamp)}</span>
                      </div>
                      <p className="mt-0.5 text-ice/85">{c.detail}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* 6. Evidence */}
              <div>
                <p className="label">6. Evidence ({report.evidence.detections.length} alert(s), {report.evidence.ioc_correlations.length} IOC match(es))</p>
                <div className="space-y-1.5">
                  {report.evidence.detections.map((d) => (
                    <div key={d.detection_uid} className="rounded border border-border/60 bg-void/40 p-2.5 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-ice">{d.detection_uid} ({d.rule_name ?? "ML"})</span>
                        <div className="flex items-center gap-1.5">
                          <Badge value={d.severity} />
                          <span className="font-mono text-[10px] text-cyan-glow">conf {Math.round(d.confidence * 100)}%</span>
                        </div>
                      </div>
                      <p className="mt-1 text-ice/80">{d.explanation}</p>
                      {d.originating_event_uid && (
                        <p className="mt-0.5 font-mono text-[9px] text-muted">Event Engine Origin: {d.originating_event_uid}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* 7. Actions Performed & 8. Recovery Status */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded border border-border/70 bg-void/40 p-3">
                  <p className="label">7. Actions Performed ({report.actions_performed.length})</p>
                  {report.actions_performed.length === 0 ? (
                    <p className="text-[11px] text-muted">No defensive actions executed against this incident yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {report.actions_performed.map((a, i) => (
                        <div key={i} className="rounded border border-border/60 bg-panel p-2 text-[10px]">
                          <div className="flex items-center justify-between font-mono">
                            <span className="text-cyan-glow">{a.action_type}</span>
                            <Badge value={a.status} />
                          </div>
                          <p className="mt-0.5 text-ice/80">{a.detail}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded border border-border/70 bg-void/40 p-3">
                  <div className="mb-1 flex items-center justify-between">
                    <p className="label mb-0">8. Recovery Status</p>
                    <span className={`inline-flex items-center gap-1 font-mono text-[10px] ${report.recovery_status.recovered_verified ? "text-emerald-glow" : "text-amber-glow"}`}>
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {report.recovery_status.recovered_verified ? "VERIFIED" : "IN PROGRESS"}
                    </span>
                  </div>
                  <div className="space-y-1 font-mono text-[11px] tabular">
                    <p>Node status: <span className="text-ice">{report.recovery_status.node_status}</span></p>
                    <p>Links: <span className="text-emerald-glow">{report.recovery_status.active_links} active</span> · <span className="text-rose-glow">{report.recovery_status.blocked_links} blocked</span></p>
                    <p>Open alerts remaining: <span className="text-amber-glow">{report.recovery_status.open_alerts_remaining}</span></p>
                    <p>Closed at: <span className="text-muted">{report.recovery_status.closed_at ? formatTime(report.recovery_status.closed_at) : "Still open"}</span></p>
                  </div>
                </div>
              </div>

              {/* 9. Recommendations */}
              <div className="rounded border border-emerald-glow/25 bg-emerald-glow/5 p-3">
                <p className="label text-emerald-glow">9. Recommendations ({report.recommendations.length})</p>
                {report.recommendations.length === 0 ? (
                  <p className="text-[11px] text-muted">No pending recommendations.</p>
                ) : (
                  <ul className="space-y-1.5 text-[11px]">
                    {report.recommendations.map((r, idx) => (
                      <li key={idx} className="flex items-start justify-between gap-2">
                        <div>
                          <span className="font-mono text-emerald-glow">P{r.priority}</span>{" "}
                          <strong className="text-ice">{r.title}</strong> — <span className="text-muted">{r.rationale}</span>
                        </div>
                        <Badge value={r.approval_status} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
