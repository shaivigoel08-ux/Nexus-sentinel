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
