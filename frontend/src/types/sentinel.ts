export interface Pagination {
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface Paginated<T> {
  items: T[];
  pagination: Pagination;
}

export interface NetworkNode {
  id: number;
  code: string;
  name: string;
  node_type: "gateway" | "cloud" | "server" | "database" | "endpoint";
  status: "healthy" | "suspicious" | "compromised" | "isolated" | "quarantined" | "recovering";
  zone: string;
  criticality: number;
  exposure: number;
  synthetic_ip: string;
  risk_score: number;
  tier: number;
  updated_at: string;
  connection_count: number;
  open_incident_count: number;
  monitoring_level?: "standard" | "elevated";
  compromise_indicators?: string[];
  last_telemetry_at?: string | null;
  mac_address?: string | null;
  hostname?: string | null;
  os_name?: string | null;
  service_roles?: string[];
  lifecycle_status?: string;
  owner?: string | null;
  department_code?: string | null;
  department_name?: string | null;
  subnet_cidr?: string | null;
  vlan_id?: number | null;
}

export interface NetworkConnection {
  id: number;
  source_id: number;
  target_id: number;
  source_code: string;
  target_code: string;
  link_type: string;
  bandwidth_mbps: number;
  latency_ms: number;
  active: boolean;
  allowed_protocols?: string[];
  allowed_ports?: number[];
  direction?: string;
  purpose?: string;
  trust_level?: string;
  policy_status?: "permitted" | "restricted" | "prohibited" | "unclassified";
  policy_rule_id?: number | null;
  violation_reason?: string | null;
  is_legacy?: boolean;
  enforcement_state?: "unblocked" | "restricted" | "blocked";
}

export interface Topology {
  nodes: NetworkNode[];
  connections: NetworkConnection[];
  generated_at: string;
}

export interface TelemetryEvent {
  id: number;
  event_uid: string;
  timestamp: string;
  source_node_id: number;
  source_code: string;
  destination_node_id: number | null;
  destination_code: string | null;
  traffic_bytes: number;
  connection_frequency: number;
  failed_connections: number;
  auth_failures: number;
  cpu_utilization: number;
  memory_utilization: number;
  packet_loss_pct: number;
  bytes_out_ratio: number;
  duration_ms: number;
  protocol: string;
  destination_port?: number | null;
  source_ip?: string | null;
  destination_ip?: string | null;
  observable_domain?: string | null;
  policy_status?: string | null;
  scenario_tag: string;
  synthetic_label: string;
}

export interface TelemetryStats {
  total_events: number;
  normal_events: number;
  anomalous_scenario_events: number;
  ml_detections: number;
  synthetic_only: boolean;
}

export interface FeatureContributions {
  top_features: Array<{
    feature: string;
    label?: string;
    value?: number;
    z_score?: number;
    abs_z_score?: number;
    contribution?: number;
    direction?: string;
  }>;
  [key: string]: unknown;
}

export interface RelatedIncidentSummary {
  id: number;
  incident_uid: string;
  p5_incident_uid?: string | null;
  title: string;
  status: string;
  severity: string;
  risk_score: number;
  node_code: string;
}

export interface DetectionRuleConditionMatch {
  rule_uid: string;
  rule_name: string;
  rule_type: string;
  mitre_technique?: string;
  metric: string;
  operator: string;
  threshold: number | string | boolean;
  observed: number | string | boolean;
  explanation: string;
}

export interface DetectionRule {
  id: number;
  rule_uid: string;
  name: string;
  description: string;
  rule_type: "threshold" | "signature" | "correlation" | "anomaly";
  category: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  enabled: boolean;
  priority: number;
  conditions: Record<string, number | boolean | number[] | undefined>;
  window_seconds: number;
  suppression_window_seconds: number;
  mitre_technique: string;
  recommended_investigation: string;
  hits_count: number;
  suppressed_count: number;
  is_builtin: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ThreatDetection {
  id: number;
  detection_uid: string;
  telemetry_event_id: number;
  node_id: number;
  node_code: string;
  node_name: string;
  source_ip?: string | null;
  destination_node_id?: number | null;
  destination_node_code?: string | null;
  destination_node_name?: string | null;
  destination_ip?: string | null;
  destination_port?: number | null;
  protocol?: string | null;
  detected_at: string;
  last_seen_at?: string;
  model_name: string;
  model_version: string;
  anomaly_score: number;
  threshold: number;
  confidence: number;
  confidence_definition: string;
  signal_agreement?: string | null;
  is_anomaly: boolean;
  threat_category: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  risk_score?: number;
  risk_breakdown?: Record<string, number>;
  rule_uid?: string | null;
  rule_name?: string | null;
  rule_type?: string | null;
  matched_rules?: Array<{
    rule_uid: string;
    rule_name: string;
    rule_type: string;
    severity: string;
    mitre_technique?: string;
  }>;
  explanation: string;
  classification_reason: string;
  evidence?: {
    originating_event_uid?: string;
    telemetry_event_uid?: string;
    scenario_tag?: string;
    why_flagged?: string[];
    rule_conditions?: DetectionRuleConditionMatch[];
    correlated_event_uids?: string[];
    ioc_matches?: Array<{
      correlation_uid: string;
      match_type: string;
      matched_field: string;
      matched_value: string;
      correlation_score: number;
    }>;
    policy_status?: string | null;
    signal_agreement?: string;
    risk_breakdown?: Record<string, number>;
    [key: string]: unknown;
  };
  recommended_investigation?: string;
  feature_contributions: FeatureContributions;
  calibrated_probability?: number | null;
  risk_band?: string | null;
  conditioning_scope?: string | null;
  conditioning_fallback_used?: boolean;
  is_ml_fallback?: boolean;
  explanation_details?: Record<string, unknown>;
  incident_id: number | null;
  related_incidents?: RelatedIncidentSummary[];
  alert_status?: "open" | "acknowledged" | "investigating" | "resolved" | "dismissed";
  acknowledged_by?: string | null;
  acknowledged_at?: string | null;
  acknowledgement_note?: string | null;
  suppressed_count?: number;
  originating_event_uid?: string | null;
}

export interface IncidentTimelineEntry {
  timestamp: string;
  event: string;
  actor: string;
  detail: string;
}

export interface SecurityIncident {
  id: number;
  incident_uid: string;
  title: string;
  node_id: number;
  node_code: string;
  node_name: string;
  node_status: string;
  detection_id: number;
  simulation_session_id: number | null;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  status: "open" | "investigating" | "contained" | "recovered" | "dismissed";
  risk_score: number;
  analyst_decision: string | null;
  timeline: IncidentTimelineEntry[];
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  threat_category: string | null;
  anomaly_score: number | null;
  p5_incident_uid?: string | null;
  campaign_uid?: string | null;
  source_type?: string;
}

export interface RiskAssessment {
  id: number;
  incident_id: number;
  node_id: number;
  risk_score: number;
  risk_category: string;
  explanation: string;
  evidence: Array<Record<string, unknown>>;
  assessed_at: string;
}

export interface AIRecommendation {
  id: number;
  incident_id: number;
  title: string;
  action_type: string;
  rationale: string;
  expected_impact: string;
  priority: number;
  confidence: number;
  approval_status: string;
  created_at: string;
}

export interface IntelligenceAssessment {
  incident: SecurityIncident;
  assessment: RiskAssessment;
  summary: string;
  threat_classification: string;
  severity: string;
  risk_score: number;
  evidence: Array<Record<string, unknown>>;
  potential_business_impact: string;
  recommendations: AIRecommendation[];
  recovery_recommendations: string[];
  confidence: number;
  confidence_definition: string;
  explanation_source: "deterministic" | "llm";
  simulation_notice: string;
  approval_status: string;
}

export interface ResponseAction {
  id: number;
  incident_id: number;
  recommendation_id: number | null;
  action_type: string;
  status: string;
  actor: string;
  approval_note: string | null;
  requested_at: string;
  executed_at: string | null;
  details: Record<string, unknown>;
  result: Record<string, unknown>;
}

export interface SimulationStatus {
  id: number;
  session_uid: string;
  name: string;
  status: "idle" | "running" | "paused" | "completed" | "stopped";
  scenario: string;
  target_node_code: string | null;
  seed: number;
  started_at: string | null;
  paused_at: string | null;
  ended_at: string | null;
  events_processed: number;
  detections_created: number;
  incidents_created: number;
  tick_seconds: number;
  tick_count?: number;
  intensity?: number;
  speed_multiplier?: number;
  effective_tick_seconds?: number;
  campaign_uid?: string | null;
  campaign_next_index?: number;
  active_stage?: string | null;
  active_incidents: number;
  isolated_nodes: number;
  synthetic_environment: boolean;
  simulated_sandbox_only?: boolean;
}

export interface ScenarioTimelineStage {
  stage_id: string;
  tick_offset?: number;
  title?: string;
  vector?: string;
  target_code?: string;
  category?: string;
  severity?: string;
  mitre_technique?: string;
  detection_opportunity?: string;
  defensive_opportunity?: string;
}

export interface Scenario {
  key: string;
  scenario_key?: string;
  name?: string;
  title?: string;
  description: string;
  difficulty_level?: "beginner" | "intermediate" | "advanced" | "expert";
  scenario_type?: "single_vector" | "multi_stage_campaign" | "custom";
  default_target: string;
  default_seed?: number;
  expected_category?: string;
  category?: string;
  intensity?: number;
  tick_seconds?: number;
  max_events?: number;
  initial_state_json?: Record<string, unknown>;
  stages_json?: ScenarioTimelineStage[];
  affected_assets_json?: string[];
  detection_opportunities_json?: string[];
  response_opportunities_json?: string[];
  success_criteria_json?: string[];
  failure_criteria_json?: string[];
  ioc_observables_json?: Record<string, unknown>;
  auto_response_enabled?: boolean;
  is_builtin?: boolean;
  enabled?: boolean;
  synthetic_only: boolean;
  simulated_sandbox_only?: boolean;
}

export interface NotificationItem {
  id: string;
  event_type: string;
  severity: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  title: string;
  detail: string;
  href?: string;
  timestamp: string;
  read: boolean;
}

export interface GlobalPostureSummary {
  security_posture: "OPTIMAL" | "GUARDED" | "ELEVATED" | "CRITICAL";
  threat_exposure_score: number;
  network_health_score: number;
  critical_incidents: number;
  compromised_nodes: number;
  open_alerts: number;
  pending_approvals: number;
}

export interface DashboardOverview {
  time_range_hours?: number;
  security_posture?: "OPTIMAL" | "GUARDED" | "ELEVATED" | "CRITICAL";
  threat_exposure_score?: number;
  exposure_breakdown?: {
    attack_surface: number;
    compromised_assets: number;
    active_incidents: number;
    policy_violations: number;
    open_alerts: number;
  };
  total_nodes: number;
  healthy_nodes: number;
  compromised_nodes?: number;
  suspicious_nodes: number;
  suspicious_only_nodes?: number;
  isolated_nodes: number;
  isolated_only_nodes?: number;
  quarantined_nodes?: number;
  recovering_nodes?: number;
  active_incidents: number;
  open_incidents?: number;
  critical_incidents: number;
  high_incidents?: number;
  total_detections: number;
  total_detections_all_time?: number;
  anomalous_detections?: number;
  suppressed_duplicates?: number;
  open_alerts?: number;
  mean_detection_confidence?: number;
  mean_detection_risk?: number;
  total_telemetry_events: number;
  total_telemetry_all_time?: number;
  network_health_score: number;
  avg_risk_score?: number;
  active_connections?: number;
  blocked_connections?: number;
  policy_violations?: number;
  mttd_seconds?: number | null;
  mttd_samples?: number;
  mttr_seconds?: number | null;
  mttr_samples?: number;
  rules_total?: number;
  rules_enabled?: number;
  detections_by_rule_type?: Record<string, number>;
  category_distribution?: Array<{ category: string; count: number }>;
  response_automation?: {
    playbooks_total: number;
    playbooks_enabled: number;
    playbook_runs_total: number;
    playbooks_awaiting_approval: number;
    pending_approvals: number;
    simulated_executed: number;
    failed_actions: number;
    rejected_actions: number;
    rolled_back_actions: number;
    active_controls: number;
  };
  simulation_status: string;
  simulation_scenario?: string;
  simulation?: {
    session_uid: string | null;
    status: string;
    scenario: string;
    tick_count: number;
    speed_multiplier: number;
    events_processed: number;
    detections_created: number;
    incidents_created: number;
    active_stage: string | null;
    effective_tick_seconds: number;
  };
  model_version?: string;
  severity_distribution: Record<string, number>;
  zone_exposure?: Array<{
    zone: string;
    total_assets: number;
    healthy: number;
    compromised: number;
    suspicious: number;
    isolated: number;
    avg_risk: number;
    max_risk: number;
    open_incidents: number;
  }>;
  top_risk_nodes?: Array<{
    id: number;
    code: string;
    name: string;
    zone: string;
    node_type: string;
    status: string;
    risk_score: number;
    criticality: number;
    exposure: number;
    monitoring_level: string;
    open_incidents: number;
    detections: number;
  }>;
  recent_events: Array<{
    event_uid: string;
    timestamp: string;
    node_code: string;
    scenario_tag: string;
    traffic_bytes: number;
    synthetic_label: string;
    protocol: string;
  }>;
  recent_security_events?: Array<{
    event_uid: string;
    event_type: string;
    channel: string;
    source_module: string;
    entity_type: string;
    entity_id: string;
    severity: string;
    node_code: string | null;
    summary: string;
    timestamp: string;
  }>;
  recent_incidents: SecurityIncident[];
  threat_activity?: Array<{
    hour: string;
    events: number;
    detections: number;
    critical_detections?: number;
    suppressed?: number;
    incidents?: number;
    critical_incidents?: number;
  }>;
  executive_briefing?: {
    headline: string;
    posture: "OPTIMAL" | "GUARDED" | "ELEVATED" | "CRITICAL";
    source: string;
    generated_at: string;
    findings: string[];
    recommended_actions: Array<{ label: string; href: string; priority: "P1" | "P2" | "P3" }>;
    synthetic_notice: string;
  };
  generated_at?: string;
}

export interface AnalyticsOverview {
  time_range_hours: number;
  total_nodes: number;
  total_telemetry_events: number;
  total_detections: number;
  total_incidents: number;
  resolved_incidents: number;
  resolution_rate: number;
  network_health_score: number;
  mean_detection_confidence: number;
  data_provenance: "stored_sqlite_records_only";
  severity_distribution: Array<{ severity: string; count: number }>;
    threat_trends: Array<{ hour: string; events: number; detections: number; critical_detections?: number; suppressed?: number }>;
  incident_severity_analysis: Array<{
    severity: string;
    total: number;
    open: number;
    resolved: number;
    avg_risk_score: number;
  }>;
  detection_performance: {
    total_detections: number;
    true_positives: number;
    false_positives: number;
    precision_pct: number | null;
    detection_rate_pct: number | null;
    suppressed_duplicates: number;
    suppression_ratio_pct: number;
    mean_confidence: number;
    by_engine: Record<string, number>;
    by_rule: Array<{
      rule_uid: string;
      name: string;
      rule_type: string;
      hits: number;
      suppressed: number;
      fp_count: number;
    }>;
  };
  false_positive_analysis: {
    total_alerts: number;
    dismissed_or_rejected_alerts: number;
    normal_baseline_flagged: number;
    false_positive_rate_pct: number;
    by_category: Array<{
      category: string;
      total: number;
      false_positives: number;
      fp_rate_pct: number;
    }>;
    by_rule: Array<{
      rule_uid: string;
      name: string;
      total: number;
      false_positives: number;
      fp_rate_pct: number;
    }>;
    note: string;
  };
  top_risk_nodes: Array<{
    node_id: number;
    code: string;
    name: string;
    zone: string;
    node_type: string;
    status: string;
    risk_score: number;
    detections: number;
    open_incidents: number;
  }>;
  category_distribution: Array<{ category: string; count: number }>;
  network_health_history: Array<{
    hour: string;
    health_score: number;
    exposure_score: number;
    events: number;
    detections: number;
    critical_detections: number;
    incidents: number;
    critical_incidents: number;
  }>;
  response_performance: {
    approvals: number;
    rejections: number;
    recoveries: number;
    failed_actions: number;
    rolled_back_actions: number;
    playbook_runs: number;
    containment_success_rate_pct: number | null;
    mttd_seconds: number | null;
    mttd_samples: number;
    mttr_seconds: number | null;
    mttr_samples: number;
    mean_response_minutes: number;
    samples: number;
    audit_events: number;
  };
  simulation_runs: Array<{
    id: number;
    session_uid: string;
    scenario: string;
    status: string;
    seed: number;
    ticks: number;
    events_processed: number;
    detections_created: number;
    incidents_created: number;
    defense_score: number | null;
    outcome: string | null;
  }>;
  generated_at: string;
}

export interface AnalyticsComparisonMetric {
  metric: string;
  label_a: string | number;
  label_b: string | number;
  delta: number | null;
  pct_change?: number | null;
}

export interface AnalyticsPeriodSummary {
  start: string;
  end: string;
  telemetry_events: number;
  detections: number;
  high_critical_detections: number;
  suppressed_duplicates: number;
  incidents_opened: number;
  executed_responses: number;
  mean_confidence: number;
  false_positive_rate_pct: number;
  mttd_seconds: number | null;
}

export interface AnalyticsRunSummary {
  id: number;
  session_uid: string;
  scenario: string;
  status: string;
  seed: number;
  ticks: number;
  events_processed: number;
  detections_created: number;
  incidents_created: number;
  defense_score: number | null;
  detection_rate_pct: number | null;
  containment_coverage_pct: number | null;
  outcome: string | null;
}

export type AnalyticsComparison =
  | {
      mode: "periods";
      hours: number;
      current_period: AnalyticsPeriodSummary;
      prior_period: AnalyticsPeriodSummary;
      metrics: AnalyticsComparisonMetric[];
      generated_at: string;
      data_provenance: "stored_sqlite_records_only";
    }
  | {
      mode: "runs";
      run_a: AnalyticsRunSummary;
      run_b: AnalyticsRunSummary;
      metrics: AnalyticsComparisonMetric[];
      generated_at: string;
      data_provenance: "stored_sqlite_records_only";
    };

export interface ReportableIncident {
  id: number;
  incident_uid: string;
  p5_incident_uid: string | null;
  title: string;
  severity: string;
  status: string;
  risk_score: number;
  node_code: string;
  node_name: string;
  alerts_count: number;
  actions_count: number;
  created_at: string;
  closed_at: string | null;
}

export interface IncidentReport {
  report_uid: string;
  generated_at: string;
  data_provenance: "stored_sqlite_records_only";
  synthetic_disclaimer: string;
  incident: {
    id: number;
    incident_uid: string;
    p5_incident_uid: string | null;
    title: string;
    severity: string;
    status: string;
    p5_status: string | null;
    risk_score: number;
    created_at: string;
    updated_at: string;
    closed_at: string | null;
    analyst_decision: string | null;
  };
  executive_summary: string;
  incident_chronology: Array<{
    timestamp: string;
    source: string;
    event: string;
    actor: string;
    detail: string;
  }>;
  affected_assets: Array<{
    role: string;
    code: string;
    name: string;
    node_type: string;
    zone: string;
    criticality: number;
    exposure: number;
    synthetic_ip: string;
    current_status: string;
    risk_score: number;
    monitoring_level: string;
  }>;
  evidence: {
    detections: Array<{
      detection_uid: string;
      originating_event_uid: string | null;
      telemetry_event_uid: string | null;
      detected_at: string;
      severity: string;
      rule_uid: string | null;
      rule_name: string | null;
      risk_score: number | null;
      confidence: number;
      suppressed_count: number;
      alert_status: string;
      explanation: string;
      evidence_details: Record<string, unknown>;
    }>;
    ioc_correlations: Array<{
      correlation_uid: string;
      indicator_uid: string | null;
      match_type: string;
      matched_field: string | null;
      matched_value: string | null;
      correlation_score: number;
    }>;
  };
  attack_classification: {
    threat_category: string | null;
    severity: string;
    risk_score: number;
    source_type: string;
    scenario_tag: string | null;
    mitre_techniques: Array<{
      technique_id: string;
      name: string;
      tactic: string;
      evidence_basis: string;
    }>;
    matched_rules: Array<{
      rule_uid: string;
      rule_name: string;
      rule_type: string;
      severity: string;
    }>;
  };
  business_impact_assessment: {
    impact_level: string;
    primary_asset_criticality: number;
    primary_zone: string;
    prohibited_links_on_asset: number;
    reachable_critical_databases: Array<{
      target_code: string;
      target_name: string;
      min_hops: number;
      sample_path: string[];
    }>;
    rationale: string;
  };
  actions_performed: Array<{
    source: string;
    ref: string;
    action_type: string;
    target: string;
    status: string;
    actor: string;
    timestamp: string;
    detail: string;
    state_diff: Array<Record<string, unknown>>;
  }>;
  recovery_status: {
    incident_status: string;
    p5_status: string | null;
    node_status: string;
    active_links: number;
    blocked_links: number;
    open_alerts_remaining: number;
    closed_at: string | null;
    recovered_verified: boolean;
  };
  recommendations: Array<{
    title: string;
    action_type: string;
    rationale: string;
    expected_impact: string;
    priority: number;
    approval_status: string;
  }>;
}

export interface ComparisonReport {
  mode: "runs" | "periods";
  hours?: number;
  run_a?: Record<string, string | number | null>;
  run_b?: Record<string, string | number | null>;
  current_period?: Record<string, string | number | null>;
  prior_period?: Record<string, string | number | null>;
  metrics: Array<{ metric: string; label_a: string | number; label_b: string | number; delta: number | null; pct_change?: number | null }>;
  generated_at: string;
  data_provenance: string;
}

export interface ReportableIncidentItem {
  id: number;
  incident_uid: string;
  p5_incident_uid: string | null;
  title: string;
  severity: string;
  status: string;
  risk_score: number;
  node_code: string;
  node_name: string;
  alerts_count: number;
  actions_count: number;
  created_at: string;
  closed_at: string | null;
}

export interface IncidentReportDocument {
  report_uid: string;
  generated_at: string;
  data_provenance: string;
  synthetic_disclaimer: string;
  incident: {
    id: number;
    incident_uid: string;
    p5_incident_uid: string | null;
    title: string;
    severity: string;
    status: string;
    p5_status: string | null;
    risk_score: number;
    created_at: string;
    updated_at: string;
    closed_at: string | null;
    analyst_decision: string | null;
  };
  executive_summary: string;
  incident_chronology: Array<{ timestamp: string; source: string; event: string; actor: string; detail: string }>;
  affected_assets: Array<{ role: string; code: string; name: string; node_type: string; zone: string; criticality: number; exposure: number; synthetic_ip: string; current_status: string; risk_score: number }>;
  evidence: {
    detections: Array<{ detection_uid: string; originating_event_uid: string | null; telemetry_event_uid: string | null; detected_at: string; severity: string; rule_uid: string | null; rule_name: string | null; risk_score: number; confidence: number; suppressed_count: number; alert_status: string; explanation: string }>;
    ioc_correlations: Array<{ correlation_uid: string; indicator_uid: string | null; match_type: string; matched_field: string | null; matched_value: string | null; correlation_score: number }>;
  };
  attack_classification: {
    threat_category: string;
    severity: string;
    risk_score: number;
    source_type: string;
    scenario_tag: string | null;
    mitre_techniques: Array<{ technique_id: string; name: string; tactic: string; evidence_basis: string }>;
    matched_rules: Array<{ rule_uid: string; rule_name: string; rule_type: string; severity: string }>;
  };
  business_impact_assessment: {
    impact_level: string;
    primary_asset_criticality: number;
    primary_zone: string;
    prohibited_links_on_asset: number;
    reachable_critical_databases: Array<{ target_code: string; target_name: string; min_hops: number; sample_path: string[] }>;
    rationale: string;
  };
  actions_performed: Array<{ source: string; ref: string; action_type: string; target: string; status: string; actor: string; timestamp: string; detail: string }>;
  recovery_status: { incident_status: string; p5_status: string | null; node_status: string; active_links: number; blocked_links: number; open_alerts_remaining: number; closed_at: string | null; recovered_verified: boolean };
  recommendations: Array<{ title: string; action_type: string; rationale: string; expected_impact: string; priority: number; approval_status: string }>;
}

export interface NodeIntelligence {
  node: NetworkNode;
  connected_systems: Array<{
    id: number;
    code: string;
    name: string;
    node_type: string;
    status: string;
    risk_score: number;
    link_type: string;
    active: boolean;
  }>;
  anomaly_history: Array<{
    id: number;
    detection_uid: string;
    detected_at: string;
    anomaly_score: number;
    severity: string;
    threat_category: string;
    confidence: number;
    model_version: string;
    explanation: string;
  }>;
  recent_telemetry: Array<{
    event_uid: string;
    timestamp: string;
    traffic_bytes: number;
    auth_failures: number;
    packet_loss_pct: number;
    scenario_tag: string;
    synthetic_label: string;
  }>;
  associated_incidents: Array<{
    id: number;
    incident_uid: string;
    title: string;
    status: string;
    severity: string;
    risk_score: number;
    created_at: string;
    timeline: IncidentTimelineEntry[];
  }>;
  potential_exposure: {
    criticality: number;
    exposure: number;
    direct_connections: number;
    open_incidents: number;
    confirmed_simulation_state: boolean;
    note: string;
  };
  generated_at: string;
}

export interface WsMessage {
  type: string;
  channel?: string;
  timestamp: string;
  data?: Record<string, unknown>;
}

// --- Phase 2B Digital Twin Segmentation & Reachability ---

export interface NetworkZone {
  id: number;
  code: string;
  name: string;
  security_tier: number;
  description?: string | null;
  node_count?: number;
}

export interface SegmentationPolicy {
  id: number;
  rule_uid?: string;
  name: string;
  source_zone_id?: number;
  target_zone_id?: number;
  source_zone_code: string;
  target_zone_code: string;
  action: "allow" | "restrict" | "deny";
  allowed_protocols: string[];
  allowed_ports: number[];
  min_trust_level: string;
  priority: number;
  enabled: boolean;
  description?: string;
}

export interface SegmentationViolation {
  id: number;
  source_id?: number;
  target_id?: number;
  source_code: string;
  target_code: string;
  link_type?: string;
  active?: boolean;
  allowed_protocols: string[];
  allowed_ports: number[];
  direction?: string;
  purpose?: string;
  trust_level?: string;
  policy_status: "permitted" | "restricted" | "prohibited" | "unclassified";
  policy_rule_id?: number | null;
  enforcement_state: string;
  is_legacy: boolean;
  violation_reason: string | null;
}

export interface ReachabilityPath {
  hop_count: number;
  node_codes: string[];
  connection_ids?: number[];
  edges?: Array<Record<string, unknown>>;
}

export interface ReachabilityResult {
  source_code: string | null;
  destination_code: string | null;
  mode: "effective" | "permitted_only" | "policy_compliant";
  reachable: boolean;
  max_hops_applied?: number;
  paths: ReachabilityPath[];
  exclusions?: Array<Record<string, unknown>>;
}

// --- Phase 5 Threat Intelligence, Incidents, ML Explainability & Response ---

export type IOCType = "ipv4" | "ipv6" | "domain" | "url" | "md5" | "sha1" | "sha256";
export type IOCStatus = "active" | "inactive" | "expired" | "revoked";

export interface ThreatSource {
  id: number;
  source_uid: string;
  name: string;
  provider_type: "internal" | "osint" | "feed" | "mock_external";
  reliability_score: number;
  enabled: boolean;
  description: string | null;
  created_at: string;
}

export interface ThreatIndicator {
  id: number;
  indicator_uid: string;
  source_id: number;
  ioc_type: IOCType;
  raw_value: string;
  normalized_value: string;
  status: IOCStatus;
  confidence: number;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  tags_json: string[];
  provenance_json: Array<Record<string, unknown>>;
  first_seen: string;
  last_seen: string;
  expires_at: string | null;
}

export interface IOCEnrichment {
  enrichment_uid: string;
  adapter_name: string;
  is_simulated: boolean;
  normalized_confidence: number;
  freshness_status: "fresh" | "aging" | "stale" | "expired";
  related_iocs?: Array<Record<string, unknown>>;
  threat_actors?: string[];
  campaigns?: string[];
  summary: string;
  enriched_at: string;
}

export interface ThreatCorrelation {
  correlation_uid: string;
  match_type: "direct_ioc_match" | "simulated_intelligence" | "contextual_association" | "no_match";
  matched_field: string | null;
  matched_value: string | null;
  correlation_score: number;
  status: string;
  evidence?: Record<string, unknown>;
  explanation: string;
  created_at?: string;
}

export type Phase5IncidentStatus =
  | "NEW"
  | "TRIAGED"
  | "INVESTIGATING"
  | "CONTAINMENT_PENDING"
  | "CONTAINED"
  | "RECOVERY"
  | "RESOLVED"
  | "CLOSED";

export interface Phase5IncidentSummary {
  id: number;
  incident_uid: string;
  title: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  priority: "P1" | "P2" | "P3" | "P4";
  risk_score: number;
  status: Phase5IncidentStatus;
  assigned_to: string | null;
  created_at: string;
}

export interface Phase5IncidentDetail {
  id: number;
  incident_uid: string;
  title: string;
  description: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  priority: "P1" | "P2" | "P3" | "P4";
  risk_score: number;
  status: Phase5IncidentStatus;
  assigned_to: string | null;
  evidence: Array<Record<string, unknown>>;
  notes: Array<{ author?: string; actor?: string; note: string; created_at?: string; timestamp?: string }>;
  timeline: Array<{ event_type?: string; actor?: string; message?: string; timestamp?: string }>;
  created_at: string;
}

export interface Phase5Assessment {
  assessment_uid: string;
  risk_score: number;
  confidence: number;
  priority: "P1" | "P2" | "P3" | "P4";
  summary: string;
  rationale?: string;
  missing_evidence: string[];
  recommendations: Array<{
    action_type: string;
    target_ref: string;
    risk_level: string;
    requires_approval: boolean;
    simulated_only: boolean;
    rationale: string;
  }>;
  alternative_recommendations?: Array<{
    action_type: string;
    target_ref: string;
    risk_level: string;
    requires_approval: boolean;
    simulated_only: boolean;
    rationale: string;
  }>;
  mitre_techniques: Array<{
    technique_id: string;
    name: string;
    evidence_basis: string;
  }>;
  is_deterministic: boolean;
  llm_used: boolean;
}

export interface Phase5MLStatus {
  active_model: string;
  model_version: string;
  detector_model_version: string;
  adapter_bundle_version: string | null;
  training_dataset_id: string | null;
  training_seed: number | null;
  is_fallback: boolean;
  fallback_reason: string | null;
  calibration_method: string | null;
  calibration_split: string | null;
  risk_band_mapper: string | null;
  risk_band_reference_population: string | null;
  risk_band_sample_count: number | null;
  explainer: string;
  supported_node_types: string[];
  seed: number;
}

export interface Phase5MLAssessment {
  model_name: string;
  model_version: string;
  detector_model_version: string;
  adapter_bundle_version: string | null;
  training_dataset_id: string | null;
  training_seed: number | null;
  is_fallback: boolean;
  fallback_reason: string | null;
  conditioning_fallback_used: boolean;
  conditioning_fallback_reason: string | null;
  requested_node_type: string | null;
  requested_temporal_regime: string | null;
  selected_profile_scope: string | null;
  selected_profile_key: string | null;
  anomaly_score: number;
  threshold: number | null;
  is_anomaly: boolean | null;
  confidence: number | null;
  calibrated_probability: number | null;
  calibration_method: string | null;
  calibration_split: string | null;
  probability_epistemic_note: string | null;
  risk_band: string;
  risk_band_reference_population: string | null;
  risk_band_sample_count: number | null;
  risk_band_details: Record<string, unknown>;
  node_type_used: string | null;
  temporal_regime: string | null;
  conditioning_context: Record<string, unknown>;
  missing_features: string[];
  feature_validation_fallback: boolean;
  explanation: {
    model_name?: string;
    model_version?: string;
    baseline_profile?: string;
    explanation_method?: string;
    signed_contributions?: Record<string, number>;
    marginal_z_scores?: Record<string, number>;
    conditional_residuals?: Record<string, number>;
    direct_anomaly_drivers?: string[];
    correlated_comovers?: string[];
    top_features?: Array<{
      feature: string;
      label?: string;
      value?: number;
      marginal_z?: number;
      signed_contribution?: number;
      conditional_residual?: number;
      role?: string;
    }>;
    non_causality_disclaimer?: string;
    limitations?: string[];
    feature_contributions?: Record<string, unknown>;
  };
}

export interface PipelineProcessResult {
  status: string;
  latency_ms: number;
  anomaly_score: number;
  ml_assessment: Phase5MLAssessment;
  node_context: {
    node_id: number | null;
    node_found: boolean | null;
    node_type: string | null;
  };
  warnings: string[];
  correlations: ThreatCorrelation[];
  incidents: Phase5IncidentSummary[];
  assessments: Phase5Assessment[];
}

export interface SoarTimelineStep {
  step: string;
  status: "completed" | "pending" | "failed" | "rolled_back";
  timestamp: string;
  actor: string;
  detail: string;
}

export interface SoarStateDiffEntry {
  target: string;
  field: string;
  before: unknown;
  after: unknown;
}

export interface Phase5ResponseExecution {
  execution_uid: string;
  incident_id: number;
  action_type: string;
  risk_level?: string;
  target_ref: string;
  status: "PENDING_APPROVAL" | "SIMULATED_EXECUTED" | "REJECTED" | "FAILED" | "ROLLED_BACK";
  simulated: boolean;
  requires_approval?: boolean;
  validation_status?: string;
  requested_by?: string;
  approved_by?: string | null;
  rejected_by?: string | null;
  before_state?: Record<string, unknown>;
  after_state?: Record<string, unknown>;
  state_diff?: SoarStateDiffEntry[];
  timeline?: SoarTimelineStep[];
  related_alert_uids?: string[];
  playbook_run_uid?: string | null;
  error_message?: string | null;
  outcome_message?: string | null;
  requested_at: string;
  decided_at?: string | null;
  executed_at?: string | null;
  rolled_back_at?: string | null;
}

export interface SoarPlaybookStep {
  step_order: number;
  action_type: string;
  target_strategy: "source_node" | "destination_node" | "connection" | "observable_ip" | "synthetic_account" | "synthetic_file" | "custom";
  custom_target?: string;
  require_human_approval: boolean;
  parameters?: Record<string, unknown>;
}

export interface SoarPlaybook {
  id: number;
  playbook_uid: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger_event_type: string;
  conditions: {
    min_severity?: string;
    min_risk_score?: number;
    categories?: string[];
  };
  steps: SoarPlaybookStep[];
  require_approval: boolean;
  auto_rollback_on_failure: boolean;
  runs_count: number;
  is_builtin: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface SoarPlaybookRun {
  id: number;
  run_uid: string;
  playbook_uid: string;
  playbook_name: string;
  trigger_event_uid: string | null;
  incident_id: number | null;
  detection_uid: string | null;
  target_node_code: string | null;
  status: "AWAITING_APPROVAL" | "EXECUTING" | "COMPLETED" | "PARTIAL_FAILURE" | "ROLLED_BACK";
  step_results: Array<Record<string, unknown>>;
  execution_uids: string[];
  started_at: string;
  completed_at: string | null;
}

export interface SoarSandboxControl {
  control_uid: string;
  execution_uid: string;
  control_type: string;
  target_ref: string;
  node_code: string | null;
  status: "ACTIVE" | "ROLLED_BACK";
  details: Record<string, unknown>;
  created_at: string;
  rolled_back_at: string | null;
}

export interface Phase5AuditEvent {
  event_uid: string;
  actor: string;
  action: string;
  object_type: string;
  object_id: string;
  outcome: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface Phase5EffectivenessMetrics {
  total_incidents: number;
  incidents_by_status: Record<string, number>;
  total_response_executions: number;
  executions_by_status: Record<string, number>;
  simulated_execution_rate: number | null;
  before_after_states_captured: number;
  mean_detection_to_incident_seconds: number | null;
  mean_incident_to_approval_seconds: number | null;
  mean_approval_to_execution_seconds: number | null;
  audit_event_count: number;
  correlations_by_match_type?: Record<string, number>;
  pipeline_run_count?: number;
  incident_creation_rate?: number | null;
  simulated_only: boolean;
}

// --- Unified Platform Ecosystem Contracts ---

export interface AttackPathOverlay {
  id: string;
  nodes: string[];
  severity: string;
  stage?: string;
  scenario?: string;
  timestamp: string;
}

export interface NetworkSummary {
  total_assets: number;
  assets_by_status: Record<string, number>;
  monitoring_levels: {
    standard: number;
    elevated: number;
  };
  connections_by_policy_status: Record<string, number>;
  connections_by_enforcement: Record<string, number>;
  generated_at: string;
}

export interface SimulationRunRecord {
  id: number;
  session_uid: string;
  name: string;
  status: string;
  scenario: string;
  target_node_code: string | null;
  seed: number;
  intensity: number;
  speed_multiplier?: number;
  tick_count: number;
  events_processed: number;
  detections_created: number;
  incidents_created: number;
  campaign_uid: string | null;
  active_stage: string | null;
  outcome?: string | null;
  defense_score?: number | null;
  started_at: string | null;
  ended_at: string | null;
  synthetic_sandbox_only?: boolean;
}

export interface SimulationEvaluationReport {
  session_id: number;
  session_uid: string;
  scenario: string;
  scenario_name: string;
  difficulty_level: string;
  status: string;
  outcome: "PASSED" | "PARTIAL" | "FAILED" | "IN_PROGRESS";
  defense_score: number;
  ticks_executed: number;
  total_stages: number;
  events_generated: number;
  attack_events_generated: number;
  detections_triggered: number;
  incidents_opened: number;
  incidents_contained: number;
  assets_contained: number;
  detection_rate_pct: number;
  containment_coverage_pct: number;
  mean_risk_score: number;
  success_conditions_evaluated: Array<{ criterion: string; met: boolean; detail: string }>;
  failure_conditions_triggered: Array<{ criterion: string; triggered: boolean; detail: string }>;
  timeline_execution: Array<{
    event_uid: string;
    timestamp: string;
    node_code: string;
    scenario_tag: string;
    policy_status: string | null;
    detected: boolean;
    detection_uid: string | null;
    severity: string;
  }>;
  recommendations_summary: string[];
  generated_at: string;
  synthetic_sandbox_only: boolean;
  synthetic_disclaimer: string;
}

export interface UnifiedIncidentItem {
  id: number;
  incident_uid: string;
  legacy_incident_id: number | null;
  legacy_incident_uid: string | null;
  legacy_status: string | null;
  title: string;
  severity: string;
  priority: string;
  risk_score: number;
  status: string;
  assigned_to: string | null;
  node_id: number | null;
  node_code: string | null;
  node_status: string | null;
  campaign_uid: string | null;
  created_at: string;
}

export interface UnifiedInvestigation {
  incident: SecurityIncident;
  summary: string;
  explanation_source: string;
  risk_score: number;
  priority: string;
  confidence: number;
  severity?: string;
  evidence: Array<Record<string, unknown>>;
  missing_evidence: string[];
  suspicious_patterns?: string[];
  mitre_techniques: Array<{
    technique_id: string;
    name: string;
    tactic: string;
    evidence_basis: string;
  }>;
  blast_radius: {
    policy_violations_on_node: number;
    reachable_critical_databases: Array<{
      target_code: string;
      target_name: string;
      min_hops: number;
      sample_path: string[];
    }>;
  };
  attack_chain?: Array<{
    step: number;
    stage: string;
    timestamp: string;
    source_ref: string;
    detail: string;
    confidence: number;
    status: "observed" | "inferred_exposure" | "contained" | "unexecuted";
  }>;
  action_consequences?: Array<{
    action_type: string;
    label: string;
    already_executed: boolean;
    execution_count: number;
    consequence_summary: string;
    service_impact: string;
    blast_radius_effect: string;
    reversible: boolean;
  }>;
  related_detections?: Array<{
    detection_uid: string;
    detected_at: string;
    threat_category: string;
    severity: string;
    anomaly_score: number;
    explanation: string;
    node_code: string;
  }>;
  recent_telemetry?: Array<Record<string, unknown>>;
  investigation_timeline?: Array<{
    timestamp: string;
    event: string;
    actor: string;
    detail: string;
  }>;
  recommendations: Array<Record<string, unknown>>;
  simulation_notice: string;
}

export interface AuditLogRecord {
  uid: string;
  source: "platform" | "threat_intel";
  timestamp: string;
  actor: string;
  action: string;
  object_type: string;
  object_id: string;
  outcome: string;
  details: Record<string, unknown>;
}

export interface AuditSummary {
  total_audit_records: number;
  platform_audit_count: number;
  threat_intel_audit_count: number;
  event_bus_count: number;
  top_actions: Array<{ action: string; count: number }>;
}

export interface PlatformDomainEvent {
  event_uid: string;
  event_type: string;
  channel: string;
  source_module: string;
  entity_type: string;
  entity_id: string;
  severity: string;
  simulation_session_id?: number | null;
  payload: Record<string, unknown>;
  timestamp: string;
}
