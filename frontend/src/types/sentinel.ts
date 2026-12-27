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
  status: "healthy" | "suspicious" | "isolated" | "recovering";
  zone: string;
  criticality: number;
  exposure: number;
  synthetic_ip: string;
  risk_score: number;
  tier: number;
  updated_at: string;
  connection_count: number;
  open_incident_count: number;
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

export interface ThreatDetection {
  id: number;
  detection_uid: string;
  telemetry_event_id: number;
  node_id: number;
  node_code: string;
  node_name: string;
  detected_at: string;
  model_name: string;
  model_version: string;
  anomaly_score: number;
  threshold: number;
  confidence: number;
  confidence_definition: string;
  is_anomaly: boolean;
  threat_category: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  explanation: string;
  classification_reason: string;
  feature_contributions: FeatureContributions;
  incident_id: number | null;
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
  status: "idle" | "running" | "paused" | "completed";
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
  active_incidents: number;
  isolated_nodes: number;
  synthetic_environment: boolean;
}

export interface Scenario {
  key: string;
  name?: string;
  title?: string;
  description: string;
  default_target: string;
  expected_category?: string;
  category?: string;
  synthetic_only: boolean;
}

export interface DashboardOverview {
  total_nodes: number;
  healthy_nodes: number;
  suspicious_nodes: number;
  isolated_nodes: number;
  recovering_nodes: number;
  active_incidents: number;
  critical_incidents: number;
  total_detections: number;
  anomalous_detections: number;
  total_telemetry_events: number;
  network_health_score: number;
  avg_risk_score: number;
  simulation_status: string;
  simulation_scenario: string;
  model_version: string;
  severity_distribution: Record<string, number>;
  recent_events: Array<{
    event_uid: string;
    timestamp: string;
    node_code: string;
    scenario_tag: string;
    traffic_bytes: number;
    synthetic_label: string;
    protocol: string;
  }>;
  recent_incidents: SecurityIncident[];
  threat_activity: Array<{ hour: string; events: number; detections: number }>;
  generated_at: string;
}

export interface AnalyticsOverview {
  total_nodes: number;
  total_telemetry_events: number;
  total_detections: number;
  total_incidents: number;
  resolved_incidents: number;
  resolution_rate: number;
  network_health_score: number;
  mean_detection_confidence: number;
  severity_distribution: Array<{ severity: string; count: number }>;
  threat_trends: Array<{ hour: string; events: number; detections: number }>;
  top_risk_nodes: Array<{
    node_id: number;
    code: string;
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
    events: number;
    detections: number;
  }>;
  response_performance: {
    approvals: number;
    rejections: number;
    recoveries: number;
    mean_response_minutes: number;
    samples: number;
    audit_events: number;
  };
  generated_at: string;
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

export interface Phase5ResponseExecution {
  execution_uid: string;
  incident_id: number;
  action_type: string;
  target_ref: string;
  status: "PENDING_APPROVAL" | "SIMULATED_EXECUTED" | "REJECTED" | "FAILED" | "ROLLED_BACK";
  simulated: boolean;
  requested_at: string;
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
