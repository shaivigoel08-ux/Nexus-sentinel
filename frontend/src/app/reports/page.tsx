"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, FileText, ShieldAlert } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { API_BASE } from "@/services/api";
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader, Panel, formatNumber, formatTime } from "@/components/ui";
import type { IncidentReport, ReportableIncident } from "@/types/sentinel";

export default function ExecutiveReportsPage() {
  const { refreshToken } = useSentinel();
  const [selectedId, setSelectedId] = useState("");
  const { data: reportList, loading: listLoading, error: listError, refetch } = useApi<{
    items: ReportableIncident[];
    data_provenance: string;
  }>("reports/incidents", undefined, refreshToken);
  const incidents = reportList?.items ?? [];
  const selected = useMemo(
    () => incidents.find((incident) => String(incident.id) === selectedId) ?? incidents[0] ?? null,
    [incidents, selectedId],
  );
  const reportPath = selected ? `reports/incidents/${encodeURIComponent(String(selected.id))}` : null;
  const { data: report, loading: reportLoading, error: reportError, refetch: refetchReport } = useApi<IncidentReport>(
    reportPath,
    undefined,
    refreshToken,
  );

  useEffect(() => {
    if (!selectedId && incidents.length > 0) setSelectedId(String(incidents[0].id));
  }, [incidents, selectedId]);

  const reportUrl = (format: "pdf" | "csv") =>
    selected && API_BASE
      ? `${API_BASE}/reports/incidents/${encodeURIComponent(String(selected.id))}?format=${format}`
      : "#";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="SECTOR 11 / EXECUTIVE REPORTING"
        title="Incident Reports"
        description="Record-backed incident dossiers. Every summary, timeline, asset, evidence item, response action, and recovery state is compiled from stored sandbox records."
        action={
          report && (
            <div className="flex gap-2">
              <a
                href={reportUrl("csv")}
                aria-disabled={!API_BASE}
                onClick={(event) => {
                  if (!API_BASE) event.preventDefault();
                }}
                className="btn-ghost"
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </a>
              <a
                href={reportUrl("pdf")}
                aria-disabled={!API_BASE}
                onClick={(event) => {
                  if (!API_BASE) event.preventDefault();
                }}
                className="btn-primary"
              >
                <FileText className="h-3.5 w-3.5" /> PDF report
              </a>
            </div>
          )
        }
      />

      {listLoading && !reportList ? (
        <LoadingState label="Loading stored incident records..." />
      ) : listError ? (
        <ErrorState message={listError} onRetry={refetch} />
      ) : incidents.length === 0 ? (
        <EmptyState message="No stored incidents are available to report. Generate synthetic telemetry or run a simulation first." />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <Panel title="Incident Register" subtitle={`${incidents.length} stored incidents · newest first`} className="xl:col-span-4" bodyClassName="p-0">
              <div className="max-h-[720px] divide-y divide-border/60 overflow-y-auto">
                {incidents.map((incident) => {
                  const active = String(incident.id) === String(selected?.id);
                  return (
                    <button
                      key={incident.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedId(String(incident.id))}
                      className={`block w-full border-l-2 px-4 py-3 text-left transition-colors ${
                        active
                          ? "border-cyan-glow bg-cyan-glow/[0.07]"
                          : "border-transparent hover:bg-elevated/45"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <span className="font-mono text-[10px] text-cyan-glow">{incident.incident_uid}</span>
                          <p className="mt-1 truncate text-xs font-medium text-ice">{incident.title}</p>
                        </div>
                        <Badge value={incident.severity} />
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[9px] text-muted">
                        <span>{incident.node_code} · risk {formatNumber(incident.risk_score, 1)}</span>
                        <span>{formatTime(incident.created_at)}</span>
                      </div>
                      <div className="mt-2 flex items-center gap-3 font-mono text-[9px] text-muted">
                        <span className="uppercase">{incident.status}</span>
                        <span>{incident.alerts_count} evidence alerts</span>
                        <span>{incident.actions_count} actions</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </Panel>

            <div className="space-y-4 xl:col-span-8">
              {reportLoading && !report ? (
                <LoadingState label="Compiling incident evidence..." />
              ) : reportError ? (
                <ErrorState message={reportError} onRetry={refetchReport} />
              ) : !report ? (
                <EmptyState message="Select a stored incident to build its report." />
              ) : (
                <>
                  <Panel
                    title="Executive Summary"
                    subtitle={`${report.report_uid} · generated ${formatTime(report.generated_at)}`}
                    action={<Badge value={report.incident.status} />}
                  >
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <ShieldAlert className="h-4 w-4 text-rose-glow" />
                        <span className="font-mono text-[11px] font-semibold text-ice">{report.incident.incident_uid}</span>
                        <Badge value={report.incident.severity} />
                        <span className="font-mono text-[10px] text-muted">Risk {formatNumber(report.incident.risk_score, 1)}/100</span>
                      </div>
                      <p className="text-sm font-medium text-ice">{report.incident.title}</p>
                      <p className="text-xs leading-relaxed text-ice/80">{report.executive_summary}</p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/70 pt-2 font-mono text-[9px] text-muted">
                        <span>Created {formatTime(report.incident.created_at)}</span>
                        <span>{report.affected_assets.length} affected assets</span>
                        <span>{report.evidence.detections.length} detections · {report.evidence.ioc_correlations.length} IOC correlations</span>
                        <span>{report.actions_performed.length} recorded actions</span>
                      </div>
                      <p className="rounded border border-cyan-glow/20 bg-cyan-glow/[0.04] px-3 py-2 text-[10px] leading-relaxed text-muted">
                        Provenance: {report.data_provenance}. {report.synthetic_disclaimer}
                      </p>
                    </div>
                  </Panel>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <Panel title="Attack Classification" subtitle="Linked detection classification and stored rule matches">
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-xs">
                        <dt className="text-muted">Category</dt>
                        <dd className="text-ice">{report.attack_classification.threat_category ?? "No linked category recorded"}</dd>
                        <dt className="text-muted">Scenario</dt>
                        <dd className="font-mono text-ice">{report.attack_classification.scenario_tag ?? "Not recorded"}</dd>
                        <dt className="text-muted">Source</dt>
                        <dd className="font-mono text-ice">{report.attack_classification.source_type}</dd>
                        <dt className="text-muted">Matched rules</dt>
                        <dd className="text-ice">
                          {report.attack_classification.matched_rules.length
                            ? report.attack_classification.matched_rules.map((rule) => rule.rule_name).join(", ")
                            : "No rule matches recorded"}
                        </dd>
                      </dl>
                      {report.attack_classification.mitre_techniques.length > 0 && (
                        <div className="mt-3 border-t border-border/60 pt-2">
                          <p className="label">Mapped ATT&amp;CK techniques</p>
                          <ul className="space-y-1 text-[10px] text-muted">
                            {report.attack_classification.mitre_techniques.map((technique) => (
                              <li key={technique.technique_id}>
                                <span className="font-mono text-cyan-glow">{technique.technique_id}</span> {technique.name}
                                <span className="ml-1 text-muted/70">· {technique.evidence_basis}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </Panel>

                    <Panel title="Business Impact" subtitle="Current digital-twin reachability and asset criticality">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-muted">Assessed impact</span>
                        <Badge value={report.business_impact_assessment.impact_level} />
                      </div>
                      <p className="mt-3 text-xs leading-relaxed text-ice/80">{report.business_impact_assessment.rationale}</p>
                      <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[10px]">
                        <div className="rounded border border-border/60 bg-void/40 p-2">
                          <span className="text-muted">Primary zone</span>
                          <p className="mt-1 text-ice">{report.business_impact_assessment.primary_zone}</p>
                        </div>
                        <div className="rounded border border-border/60 bg-void/40 p-2">
                          <span className="text-muted">Prohibited links</span>
                          <p className="mt-1 text-amber-glow">{report.business_impact_assessment.prohibited_links_on_asset}</p>
                        </div>
                      </div>
                    </Panel>
                  </div>

                  <Panel title="Affected Assets" subtitle="Primary incident asset and recorded detection destinations" bodyClassName="p-0">
                    <div className="overflow-x-auto">
                      <table className="data-table">
                        <thead><tr><th>Asset</th><th>Role</th><th>Zone</th><th>Status</th><th>Criticality</th><th>Risk</th></tr></thead>
                        <tbody>
                          {report.affected_assets.map((asset) => (
                            <tr key={asset.code}>
                              <td>
                                <Link href={`/network?search=${encodeURIComponent(asset.code)}`} className="font-mono text-cyan-glow hover:underline">{asset.code}</Link>
                                <span className="block text-[10px] text-muted">{asset.name}</span>
                              </td>
                              <td className="text-[10px]">{asset.role.replaceAll("_", " ")}</td>
                              <td className="text-[10px]">{asset.zone}</td>
                              <td><Badge value={asset.current_status} /></td>
                              <td className="font-mono">{asset.criticality}/5</td>
                              <td className="font-mono text-amber-glow">{formatNumber(asset.risk_score, 1)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Panel>

                  <Panel title="Incident Chronology" subtitle={`${report.incident_chronology.length} stored event and response records`}>
                    {report.incident_chronology.length ? (
                      <ol className="max-h-[360px] space-y-0 overflow-y-auto">
                        {report.incident_chronology.map((entry, index) => (
                          <li key={`${entry.timestamp}-${entry.event}-${index}`} className="grid grid-cols-[116px_1fr] gap-3 border-l border-border py-2 pl-3 first:pt-0 last:pb-0">
                            <span className="font-mono text-[9px] tabular text-muted">{formatTime(entry.timestamp)}</span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[9px] uppercase text-cyan-glow">{entry.source.replaceAll("_", " ")}</span>
                                <span className="font-mono text-[9px] text-muted">{entry.actor}</span>
                              </div>
                              <p className="mt-0.5 text-[11px] leading-relaxed text-ice/85">{entry.detail}</p>
                            </div>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="py-4 text-xs text-muted">No linked chronology records were stored for this incident.</p>
                    )}
                  </Panel>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <Panel title="Evidence" subtitle={`${report.evidence.detections.length} detection records · ${report.evidence.ioc_correlations.length} correlations`}>
                      <div className="space-y-3">
                        {report.evidence.detections.length === 0 && report.evidence.ioc_correlations.length === 0 ? (
                          <p className="text-xs text-muted">No linked detection or IOC evidence was stored.</p>
                        ) : (
                          <>
                            {report.evidence.detections.map((detection) => (
                              <div key={detection.detection_uid} className="border-b border-border/60 pb-2 last:border-b-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Link href="/detection" className="font-mono text-[10px] text-cyan-glow hover:underline">{detection.detection_uid}</Link>
                                  <Badge value={detection.severity} />
                                  <span className="font-mono text-[9px] text-muted">{detection.alert_status}</span>
                                </div>
                                <p className="mt-1 text-[11px] leading-relaxed text-ice/80">{detection.explanation}</p>
                                <p className="mt-1 font-mono text-[9px] text-muted">
                                  {detection.telemetry_event_uid ?? "No telemetry UID"} · risk {detection.risk_score ?? "N/A"} · confidence {formatNumber(detection.confidence * 100, 1)}%
                                </p>
                              </div>
                            ))}
                            {report.evidence.ioc_correlations.map((correlation) => (
                              <div key={correlation.correlation_uid} className="rounded border border-border/60 bg-void/40 px-2.5 py-2 text-[10px]">
                                <span className="font-mono text-amber-glow">{correlation.indicator_uid ?? correlation.correlation_uid}</span>
                                <span className="ml-2 text-muted">{correlation.match_type} · {correlation.matched_field ?? "field not recorded"} = {correlation.matched_value ?? "value not recorded"}</span>
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    </Panel>

                    <Panel title="Actions & Recovery" subtitle="Recorded defensive actions and current recovery verification">
                      <div className="space-y-2">
                        {report.actions_performed.length ? report.actions_performed.map((action) => (
                          <div key={`${action.source}-${action.ref}`} className="rounded border border-border/60 bg-void/40 px-3 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-[10px] text-ice">{action.action_type} · {action.target}</span>
                              <Badge value={action.status} />
                            </div>
                            <p className="mt-1 text-[10px] text-muted">{action.actor} · {formatTime(action.timestamp)}{action.detail ? ` · ${action.detail}` : ""}</p>
                          </div>
                        )) : <p className="text-xs text-muted">No response action records are linked to this incident.</p>}
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border/60 pt-3 font-mono text-[10px]">
                        <div><span className="text-muted">Incident</span><p className="mt-1 text-ice">{report.recovery_status.incident_status}</p></div>
                        <div><span className="text-muted">Asset</span><p className="mt-1 text-ice">{report.recovery_status.node_status}</p></div>
                        <div><span className="text-muted">Active / blocked links</span><p className="mt-1 text-ice">{report.recovery_status.active_links} / {report.recovery_status.blocked_links}</p></div>
                        <div><span className="text-muted">Open alerts</span><p className="mt-1 text-amber-glow">{report.recovery_status.open_alerts_remaining}</p></div>
                      </div>
                      <p className={`mt-3 text-[10px] font-semibold ${report.recovery_status.recovered_verified ? "text-emerald-glow" : "text-amber-glow"}`}>
                        Recovery {report.recovery_status.recovered_verified ? "verified in stored state" : "not verified in stored state"}
                      </p>
                    </Panel>
                  </div>

                  <Panel title="Recommendations" subtitle="Persisted analyst or AI recommendation records">
                    {report.recommendations.length ? (
                      <ul className="space-y-2">
                        {report.recommendations.map((recommendation, index) => (
                          <li key={`${recommendation.action_type}-${index}`} className="border-l-2 border-amber-glow/60 pl-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[9px] text-amber-glow">P{recommendation.priority}</span>
                              <span className="text-xs font-medium text-ice">{recommendation.title}</span>
                              <Badge value={recommendation.approval_status} />
                            </div>
                            <p className="mt-1 text-[10px] text-muted">{recommendation.rationale}</p>
                            <p className="mt-1 text-[10px] text-muted">Expected impact on record: {recommendation.expected_impact}</p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted">No recommendation records are attached to this incident; none have been inferred for this report.</p>
                    )}
                  </Panel>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
