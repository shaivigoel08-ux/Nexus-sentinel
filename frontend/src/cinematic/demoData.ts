/* Nexus Sentinel — Frontend-Only Synthetic Demo Dataset
 * Used ONLY when the backend API server is unreachable (network error / timeout).
 * All records are explicitly synthetic demonstration data, never live intelligence.
 */

import type {
  DashboardOverview,
  NetworkConnection,
  NetworkNode,
  SecurityIncident,
  SimulationStatus,
} from "@/types/sentinel";

const NOW = new Date("2026-12-30T08:30:00Z").getTime();
const isoAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const DEMO_NODES: NetworkNode[] = [
  {
    id: 1,
    code: "GW-EDGE-01",
    name: "Latveria Perimeter Gateway",
    node_type: "gateway",
    status: "suspicious",
    zone: "DMZ",
    criticality: 9.2,
    exposure: 8.6,
    synthetic_ip: "10.0.1.10",
    risk_score: 74.5,
    tier: 1,
    updated_at: isoAgo(2),
    connection_count: 5,
    open_incident_count: 1,
    monitoring_level: "elevated",
    hostname: "gw-edge-01.sandbox.local",
    os_name: "Hardened Linux 6.8",
    service_roles: ["ingress-proxy", "tls-termination"],
  },
  {
    id: 2,
    code: "IAM-CORE-01",
    name: "Identity & Token Authority",
    node_type: "server",
    status: "compromised",
    zone: "CORE",
    criticality: 9.8,
    exposure: 4.5,
    synthetic_ip: "10.0.2.21",
    risk_score: 88.2,
    tier: 2,
    updated_at: isoAgo(1),
    connection_count: 4,
    open_incident_count: 2,
    monitoring_level: "elevated",
    hostname: "iam-core-01.sandbox.local",
    os_name: "Hardened Linux 6.8",
    service_roles: ["oauth", "rbac"],
  },
  {
    id: 3,
    code: "APP-NEXUS-01",
    name: "Sentinel Analytics Engine",
    node_type: "server",
    status: "healthy",
    zone: "APP",
    criticality: 8.0,
    exposure: 3.1,
    synthetic_ip: "10.0.3.32",
    risk_score: 26.4,
    tier: 2,
    updated_at: isoAgo(4),
    connection_count: 4,
    open_incident_count: 0,
    monitoring_level: "standard",
    hostname: "app-nexus-01.sandbox.local",
    os_name: "Hardened Linux 6.8",
    service_roles: ["api", "ml-scoring"],
  },
  {
    id: 4,
    code: "DB-VAULT-01",
    name: "Encrypted Telemetry Vault",
    node_type: "database",
    status: "healthy",
    zone: "DATA",
    criticality: 10.0,
    exposure: 1.4,
    synthetic_ip: "10.0.4.40",
    risk_score: 18.8,
    tier: 3,
    updated_at: isoAgo(3),
    connection_count: 2,
    open_incident_count: 0,
    monitoring_level: "elevated",
    hostname: "db-vault-01.sandbox.local",
    os_name: "PostgreSQL Appliance",
    service_roles: ["primary-db", "audit-ledger"],
  },
  {
    id: 5,
    code: "CLOUD-RELAY-02",
    name: "Multiverse Ingress Relay",
    node_type: "cloud",
    status: "suspicious",
    zone: "CLOUD",
    criticality: 7.6,
    exposure: 7.8,
    synthetic_ip: "10.0.5.14",
    risk_score: 62.1,
    tier: 1,
    updated_at: isoAgo(5),
    connection_count: 3,
    open_incident_count: 1,
    monitoring_level: "elevated",
    hostname: "cloud-relay-02.sandbox.local",
    os_name: "Container OS",
    service_roles: ["edge-mesh", "telemetry-ingest"],
  },
  {
    id: 6,
    code: "WKS-SOC-07",
    name: "Analyst Command Console",
    node_type: "endpoint",
    status: "healthy",
    zone: "CORP",
    criticality: 5.5,
    exposure: 2.2,
    synthetic_ip: "10.0.6.107",
    risk_score: 14.0,
    tier: 3,
    updated_at: isoAgo(6),
    connection_count: 2,
    open_incident_count: 0,
    monitoring_level: "standard",
    hostname: "wks-soc-07.sandbox.local",
    os_name: "Workstation OS",
    service_roles: ["operator-ui"],
  },
  {
    id: 7,
    code: "API-MESH-04",
    name: "Service Mesh Broker",
    node_type: "server",
    status: "isolated",
    zone: "DMZ",
    criticality: 7.4,
    exposure: 5.8,
    synthetic_ip: "10.0.1.44",
    risk_score: 48.0,
    tier: 2,
    updated_at: isoAgo(7),
    connection_count: 3,
    open_incident_count: 0,
    monitoring_level: "elevated",
    hostname: "api-mesh-04.sandbox.local",
    os_name: "Container OS",
    service_roles: ["grpc-gateway"],
  },
  {
    id: 8,
    code: "DB-REP-02",
    name: "Replica Archive Store",
    node_type: "database",
    status: "healthy",
    zone: "DATA",
    criticality: 8.8,
    exposure: 1.8,
    synthetic_ip: "10.0.4.42",
    risk_score: 12.6,
    tier: 3,
    updated_at: isoAgo(8),
    connection_count: 2,
    open_incident_count: 0,
    monitoring_level: "standard",
    hostname: "db-rep-02.sandbox.local",
    os_name: "PostgreSQL Appliance",
    service_roles: ["replica-db"],
  },
];

const DEMO_CONNECTIONS: NetworkConnection[] = [
  { id: 1, source_id: 1, target_id: 2, source_code: "GW-EDGE-01", target_code: "IAM-CORE-01", link_type: "https", bandwidth_mbps: 1000, latency_ms: 4.2, active: true, policy_status: "restricted", enforcement_state: "unblocked" },
  { id: 2, source_id: 1, target_id: 3, source_code: "GW-EDGE-01", target_code: "APP-NEXUS-01", link_type: "grpc", bandwidth_mbps: 1000, latency_ms: 3.1, active: true, policy_status: "permitted", enforcement_state: "unblocked" },
  { id: 3, source_id: 2, target_id: 4, source_code: "IAM-CORE-01", target_code: "DB-VAULT-01", link_type: "postgres", bandwidth_mbps: 2500, latency_ms: 1.9, active: true, policy_status: "prohibited", enforcement_state: "restricted", violation_reason: "Direct IAM-to-Vault session outside policy window (synthetic)" },
  { id: 4, source_id: 3, target_id: 4, source_code: "APP-NEXUS-01", target_code: "DB-VAULT-01", link_type: "postgres", bandwidth_mbps: 2500, latency_ms: 1.6, active: true, policy_status: "permitted", enforcement_state: "unblocked" },
  { id: 5, source_id: 5, target_id: 1, source_code: "CLOUD-RELAY-02", target_code: "GW-EDGE-01", link_type: "mtls", bandwidth_mbps: 800, latency_ms: 8.4, active: true, policy_status: "permitted", enforcement_state: "unblocked" },
  { id: 6, source_id: 5, target_id: 7, source_code: "CLOUD-RELAY-02", target_code: "API-MESH-04", link_type: "grpc", bandwidth_mbps: 600, latency_ms: 5.5, active: false, policy_status: "prohibited", enforcement_state: "blocked", violation_reason: "Quarantined lateral link (synthetic)" },
  { id: 7, source_id: 6, target_id: 3, source_code: "WKS-SOC-07", target_code: "APP-NEXUS-01", link_type: "https", bandwidth_mbps: 1000, latency_ms: 2.3, active: true, policy_status: "permitted", enforcement_state: "unblocked" },
  { id: 8, source_id: 4, target_id: 8, source_code: "DB-VAULT-01", target_code: "DB-REP-02", link_type: "replication", bandwidth_mbps: 5000, latency_ms: 0.9, active: true, policy_status: "permitted", enforcement_state: "unblocked" },
];

const DEMO_INCIDENTS: SecurityIncident[] = [
  {
    id: 1,
    incident_uid: "DEMO-INC-101",
    title: "[DEMO] Credential Relay Spike on IAM-CORE-01",
    severity: "CRITICAL",
    status: "open",
    risk_score: 88.2,
    node_id: 2,
    node_code: "IAM-CORE-01",
    node_name: "Identity & Token Authority",
    node_status: "compromised",
    detection_id: 11,
    simulation_session_id: 1,
    analyst_decision: null,
    threat_category: "credential_abuse",
    anomaly_score: 0.94,
    p5_incident_uid: "DEMO-INC-101",
    campaign_uid: "DEMO-CMP-1",
    source_type: "synthetic_demo",
    created_at: isoAgo(28),
    updated_at: isoAgo(2),
    closed_at: null,
    timeline: [
      { timestamp: isoAgo(28), event: "Detection Triggered", actor: "demo-ml", detail: "Auth entropy score exceeded baseline (synthetic)" },
      { timestamp: isoAgo(19), event: "Incident Opened", actor: "demo-soar", detail: "Correlated with GW-EDGE-01 ingress spike (synthetic)" },
      { timestamp: isoAgo(6), event: "Playbook Proposed", actor: "demo-soar", detail: "Awaiting operator approval for sandbox isolation" },
    ],
  },
  {
    id: 2,
    incident_uid: "DEMO-INC-102",
    title: "[DEMO] Lateral Recon Probe via GW-EDGE-01",
    severity: "HIGH",
    status: "investigating",
    risk_score: 74.5,
    node_id: 1,
    node_code: "GW-EDGE-01",
    node_name: "Latveria Perimeter Gateway",
    node_status: "suspicious",
    detection_id: 12,
    simulation_session_id: 1,
    analyst_decision: null,
    threat_category: "lateral_movement",
    anomaly_score: 0.81,
    p5_incident_uid: "DEMO-INC-102",
    campaign_uid: "DEMO-CMP-1",
    source_type: "synthetic_demo",
    created_at: isoAgo(52),
    updated_at: isoAgo(11),
    closed_at: null,
    timeline: [
      { timestamp: isoAgo(52), event: "Anomaly Detected", actor: "demo-rule", detail: "Unusual connection fan-out (synthetic)" },
      { timestamp: isoAgo(30), event: "Analyst Triage", actor: "demo-analyst", detail: "Assigned to SOC demo queue" },
    ],
  },
  {
    id: 3,
    incident_uid: "DEMO-INC-103",
    title: "[DEMO] Cloud Relay Exfiltration Drift",
    severity: "MEDIUM",
    status: "contained",
    risk_score: 54.0,
    node_id: 5,
    node_code: "CLOUD-RELAY-02",
    node_name: "Multiverse Ingress Relay",
    node_status: "suspicious",
    detection_id: 13,
    simulation_session_id: 1,
    analyst_decision: "contain",
    threat_category: "exfiltration",
    anomaly_score: 0.72,
    p5_incident_uid: "DEMO-INC-103",
    campaign_uid: "DEMO-CMP-1",
    source_type: "synthetic_demo",
    created_at: isoAgo(95),
    updated_at: isoAgo(40),
    closed_at: null,
    timeline: [
      { timestamp: isoAgo(95), event: "Egress Alert", actor: "demo-ml", detail: "Outbound packet burst flagged (synthetic)" },
      { timestamp: isoAgo(42), event: "Link Blocked", actor: "demo-soar", detail: "Automated sandbox control applied" },
    ],
  },
];

export const DEMO_SIMULATION_STATUS: SimulationStatus = {
  id: 1,
  session_uid: "DEMO-SIM-01",
  name: "Lateral Movement (Demo)",
  status: "idle",
  scenario: "lateral_movement_demo",
  target_node_code: "IAM-CORE-01",
  seed: 42,
  tick_seconds: 2,
  tick_count: 14,
  intensity: 0.7,
  speed_multiplier: 1,
  effective_tick_seconds: 2,
  started_at: isoAgo(25),
  paused_at: null,
  ended_at: null,
  active_stage: "Stage 2 · Credential Discovery (Synthetic Demo)",
  events_processed: 420,
  detections_created: 18,
  incidents_created: 3,
  active_incidents: 2,
  isolated_nodes: 1,
  synthetic_environment: true,
  simulated_sandbox_only: true,
};

export const DEMO_DASHBOARD_OVERVIEW: DashboardOverview = {
  time_range_hours: 24,
  security_posture: "ELEVATED",
  threat_exposure_score: 58.4,
  exposure_breakdown: {
    attack_surface: 16.2,
    compromised_assets: 14.0,
    active_incidents: 15.2,
    policy_violations: 7.0,
    open_alerts: 6.0,
  },
  total_nodes: DEMO_NODES.length,
  healthy_nodes: 4,
  compromised_nodes: 1,
  suspicious_nodes: 2,
  suspicious_only_nodes: 2,
  isolated_nodes: 1,
  quarantined_nodes: 0,
  recovering_nodes: 0,
  active_incidents: 2,
  open_incidents: 2,
  critical_incidents: 1,
  high_incidents: 1,
  total_detections: 18,
  anomalous_detections: 11,
  suppressed_duplicates: 5,
  open_alerts: 6,
  mean_detection_confidence: 0.89,
  mean_detection_risk: 67.4,
  total_telemetry_events: 12480,
  network_health_score: 86.5,
  avg_risk_score: 43.1,
  active_connections: 7,
  blocked_connections: 1,
  policy_violations: 2,
  mttd_seconds: 1.8,
  mttd_samples: 18,
  mttr_seconds: 14.2,
  mttr_samples: 6,
  rules_total: 8,
  rules_enabled: 8,
  response_automation: {
    playbooks_total: 4,
    playbooks_enabled: 4,
    playbook_runs_total: 9,
    playbooks_awaiting_approval: 1,
    pending_approvals: 1,
    simulated_executed: 6,
    failed_actions: 0,
    rejected_actions: 1,
    rolled_back_actions: 1,
    active_controls: 3,
  },
  simulation_status: "idle",
  simulation_scenario: "lateral_movement_demo",
  simulation: {
    session_uid: "DEMO-SIM-01",
    status: "idle",
    scenario: "lateral_movement_demo",
    tick_count: 14,
    speed_multiplier: 1,
    events_processed: 420,
    detections_created: 18,
    incidents_created: 3,
    active_stage: "Credential Discovery",
    effective_tick_seconds: 2,
  },
  model_version: "conditioned-mahalanobis-demo-v1",
  severity_distribution: { LOW: 4, MEDIUM: 6, HIGH: 5, CRITICAL: 3 },
  zone_exposure: [
    { zone: "DMZ", total_assets: 2, healthy: 0, compromised: 0, suspicious: 1, isolated: 1, avg_risk: 61.3, max_risk: 74.5, open_incidents: 1 },
    { zone: "CORE", total_assets: 1, healthy: 0, compromised: 1, suspicious: 0, isolated: 0, avg_risk: 88.2, max_risk: 88.2, open_incidents: 2 },
    { zone: "APP", total_assets: 1, healthy: 1, compromised: 0, suspicious: 0, isolated: 0, avg_risk: 26.4, max_risk: 26.4, open_incidents: 0 },
    { zone: "DATA", total_assets: 2, healthy: 2, compromised: 0, suspicious: 0, isolated: 0, avg_risk: 15.7, max_risk: 18.8, open_incidents: 0 },
    { zone: "CLOUD", total_assets: 1, healthy: 0, compromised: 0, suspicious: 1, isolated: 0, avg_risk: 62.1, max_risk: 62.1, open_incidents: 1 },
    { zone: "CORP", total_assets: 1, healthy: 1, compromised: 0, suspicious: 0, isolated: 0, avg_risk: 14.0, max_risk: 14.0, open_incidents: 0 },
  ],
  top_risk_nodes: DEMO_NODES.slice(0, 5).map((n) => ({
    id: n.id,
    code: n.code,
    name: n.name,
    zone: n.zone,
    node_type: n.node_type,
    status: n.status,
    risk_score: n.risk_score,
    criticality: n.criticality,
    exposure: n.exposure,
    monitoring_level: n.monitoring_level ?? "standard",
    open_incidents: n.open_incident_count,
    detections: n.id <= 2 ? 6 : 2,
  })),
  recent_events: [
    { event_uid: "DEMO-EV-01", timestamp: isoAgo(1), node_code: "IAM-CORE-01", scenario_tag: "demo_auth_spike", traffic_bytes: 94210, synthetic_label: "DEMO", protocol: "HTTPS" },
    { event_uid: "DEMO-EV-02", timestamp: isoAgo(3), node_code: "GW-EDGE-01", scenario_tag: "demo_recon", traffic_bytes: 48120, synthetic_label: "DEMO", protocol: "gRPC" },
    { event_uid: "DEMO-EV-03", timestamp: isoAgo(5), node_code: "CLOUD-RELAY-02", scenario_tag: "demo_egress", traffic_bytes: 120400, synthetic_label: "DEMO", protocol: "mTLS" },
  ],
  recent_security_events: [
    { event_uid: "DEMO-SEC-01", event_type: "detection", channel: "detection", source_module: "demo", entity_type: "detection", entity_id: "DEMO-DET-11", severity: "CRITICAL", node_code: "IAM-CORE-01", summary: "[DEMO] Abnormal token refresh entropy detected", timestamp: isoAgo(2) },
    { event_uid: "DEMO-SEC-02", event_type: "response", channel: "response", source_module: "demo", entity_type: "control", entity_id: "DEMO-CTL-03", severity: "MEDIUM", node_code: "API-MESH-04", summary: "[DEMO] Sandbox quarantine applied to lateral link", timestamp: isoAgo(12) },
  ],
  recent_incidents: DEMO_INCIDENTS,
  threat_activity: [
    { hour: "00:00", events: 820, detections: 1, critical_detections: 0, suppressed: 0 },
    { hour: "04:00", events: 940, detections: 2, critical_detections: 0, suppressed: 1 },
    { hour: "08:00", events: 1480, detections: 4, critical_detections: 1, suppressed: 1 },
    { hour: "12:00", events: 1790, detections: 3, critical_detections: 0, suppressed: 1 },
    { hour: "16:00", events: 2140, detections: 5, critical_detections: 2, suppressed: 1 },
    { hour: "20:00", events: 1620, detections: 3, critical_detections: 0, suppressed: 1 },
  ],
  executive_briefing: {
    headline: "[DEMO MODE] Backend offline — rendering synthetic cyber defense overview with 2 active demo incidents.",
    posture: "ELEVATED",
    source: "frontend-demo-fixture",
    generated_at: isoAgo(0),
    findings: [
      "Synthetic credential relay anomaly concentrated on IAM-CORE-01 (risk 88.2).",
      "GW-EDGE-01 shows simulated lateral recon fan-out across the DMZ zone.",
      "API-MESH-04 has been placed in simulated sandbox isolation to demonstrate containment.",
    ],
    recommended_actions: [
      { label: "Inspect IAM-CORE-01 in AI Intelligence", href: "/intelligence?incident=DEMO-INC-101", priority: "P1" },
      { label: "Review Digital Twin blast radius", href: "/network", priority: "P2" },
    ],
    synthetic_notice: "Frontend-only demonstration data. Connect the backend API to view live server records.",
  },
  generated_at: isoAgo(0),
};

export const DEMO_LIVE_EVENTS = [
  { id: "demo-ev-1", type: "detection", channel: "detection", timestamp: isoAgo(1), data: { severity: "CRITICAL", node_code: "IAM-CORE-01", rule_name: "Demo Auth Entropy Surge" } },
  { id: "demo-ev-2", type: "incident", channel: "incident", timestamp: isoAgo(4), data: { severity: "HIGH", node_code: "GW-EDGE-01", incident_uid: "DEMO-INC-102" } },
  { id: "demo-ev-3", type: "response", channel: "response", timestamp: isoAgo(9), data: { severity: "MEDIUM", action_type: "block_connection", target_ref: "API-MESH-04" } },
  { id: "demo-ev-4", type: "telemetry", channel: "telemetry", timestamp: isoAgo(11), data: { severity: "LOW", node_code: "CLOUD-RELAY-02" } },
];

export const DEMO_ATTACK_PATHS = [
  {
    id: "demo-atk-1",
    nodes: ["CLOUD-RELAY-02", "GW-EDGE-01", "IAM-CORE-01", "DB-VAULT-01"],
    severity: "CRITICAL",
    stage: "lateral_movement_demo",
    scenario: "Synthetic Lateral Movement",
    timestamp: isoAgo(3),
  },
];

function paginate<T>(items: T[], page = 1, pageSize = 20) {
  return {
    items,
    pagination: {
      total: items.length,
      page,
      page_size: pageSize,
      pages: Math.max(1, Math.ceil(items.length / pageSize)),
    },
  };
}

export function getDemoResponse<T>(rawPath: string): T | null {
  const path = rawPath.split("?")[0].replace(/^\/+/, "");

  if (path === "dashboard/overview") return DEMO_DASHBOARD_OVERVIEW as unknown as T;
  if (path === "simulation/status") return DEMO_SIMULATION_STATUS as unknown as T;
  if (path === "status") return { status: "demo_offline", analyst_auth_required: false } as unknown as T;

  if (path === "network/topology") {
    return { nodes: DEMO_NODES, connections: DEMO_CONNECTIONS, generated_at: isoAgo(0) } as unknown as T;
  }
  if (path === "network/zones") {
    return {
      total: 6,
      items: (DEMO_DASHBOARD_OVERVIEW.zone_exposure ?? []).map((z, idx) => ({
        id: idx + 1,
        code: z.zone,
        name: `${z.zone} Security Zone (Demo)`,
        trust_tier: idx + 1,
        asset_count: z.total_assets,
        compromised_count: z.compromised,
        description: `Synthetic demo zone ${z.zone}.`,
      })),
    } as unknown as T;
  }
  if (path === "network/summary") {
    return {
      total_assets: DEMO_NODES.length,
      assets_by_status: { healthy: 4, suspicious: 2, compromised: 1, isolated: 1 },
      monitoring_levels: { standard: 3, elevated: 5 },
      connections_by_policy_status: { permitted: 5, restricted: 1, prohibited: 2 },
      connections_by_enforcement: { unblocked: 6, restricted: 1, blocked: 1 },
      generated_at: isoAgo(0),
    } as unknown as T;
  }
  if (path === "network/assets") return paginate(DEMO_NODES) as unknown as T;
  if (path === "network/policies") {
    return paginate([
      {
        id: 1,
        rule_uid: "DEMO-POL-01",
        name: "Block Direct DMZ-to-DATA",
        source_zone: "DMZ",
        target_zone: "DATA",
        source_zone_code: "DMZ",
        target_zone_code: "DATA",
        action: "deny",
        min_trust_level: "high",
        allowed_protocols: ["https"],
        allowed_ports: [443],
        enabled: true,
        priority: 10,
        description: "Synthetic segmentation policy.",
      },
      {
        id: 2,
        rule_uid: "DEMO-POL-02",
        name: "Restrict IAM Vault Access",
        source_zone: "CORE",
        target_zone: "DATA",
        source_zone_code: "CORE",
        target_zone_code: "DATA",
        action: "restrict",
        min_trust_level: "verified",
        allowed_protocols: ["postgres", "tls"],
        allowed_ports: [5432],
        enabled: true,
        priority: 20,
        description: "Synthetic zero-trust window rule.",
      },
    ]) as unknown as T;
  }
  if (path === "network/segmentation/violations") {
    return paginate([
      { id: 1, connection_id: 3, source_code: "IAM-CORE-01", target_code: "DB-VAULT-01", source_zone: "CORE", target_zone: "DATA", policy_status: "prohibited", enforcement_state: "restricted", severity: "HIGH", allowed_protocols: ["postgres"], allowed_ports: [5432], direction: "egress", reason: "Synthetic demo violation outside approved maintenance window." },
      { id: 2, connection_id: 6, source_code: "CLOUD-RELAY-02", target_code: "API-MESH-04", source_zone: "CLOUD", target_zone: "DMZ", policy_status: "prohibited", enforcement_state: "blocked", severity: "MEDIUM", allowed_protocols: ["grpc", "mtls"], allowed_ports: [443, 8443], direction: "ingress", reason: "Quarantined lateral link (demo)." },
    ]) as unknown as T;
  }
  if (/^network\/nodes\/\d+\/intelligence$/.test(path)) {
    const id = Number(path.split("/")[2]) || 1;
    const node = DEMO_NODES.find((n) => n.id === id) ?? DEMO_NODES[0];
    const relatedIncidents = DEMO_INCIDENTS.filter((i) => i.node_id === node.id);
    return {
      node,
      connected_systems: DEMO_NODES.filter((n) => n.id !== node.id).slice(0, 3).map((n) => ({
        id: n.id, code: n.code, name: n.name, node_type: n.node_type, status: n.status, risk_score: n.risk_score, link_type: "https", active: true,
      })),
      anomaly_history: relatedIncidents.map((inc, idx) => ({
        id: idx + 1,
        detection_uid: `DEMO-DET-${idx + 1}`,
        detected_at: isoAgo(12 + idx * 5),
        anomaly_score: 0.84,
        severity: inc.severity,
        threat_category: inc.threat_category ?? "synthetic_anomaly",
        confidence: 0.82,
        model_version: "demo-zscore-v1",
        explanation: `[DEMO] Synthetic anomaly correlated with ${node.code}.`,
      })),
      recent_telemetry: [],
      associated_incidents: relatedIncidents.map((inc) => ({
        id: inc.id,
        incident_uid: inc.incident_uid,
        title: inc.title,
        status: inc.status,
        severity: inc.severity,
        risk_score: inc.risk_score,
        created_at: inc.created_at,
        timeline: [],
      })),
      potential_exposure: {
        criticality: node.criticality,
        exposure: node.exposure,
        direct_connections: node.connection_count,
        open_incidents: node.open_incident_count,
        confirmed_simulation_state: false,
        note: "Synthetic demo intelligence only — backend offline. No live containment actions occur.",
      },
      generated_at: isoAgo(0),
    } as unknown as T;
  }

  if (path === "simulation/scenarios") {
    return {
      scenarios: [
        { id: "lateral_movement_demo", key: "lateral_movement_demo", name: "Lateral Movement (Demo)", category: "lateral_movement", difficulty: "HIGH", default_target: "IAM-CORE-01", affected_assets_json: ["GW-EDGE-01", "IAM-CORE-01", "DB-VAULT-01"], description: "Synthetic east-west pivot across DMZ, CORE, and DATA zones.", duration_ticks: 20, stages: [{ stage: 1, name: "Recon", description: "Simulated port fan-out." }, { stage: 2, name: "Pivot", description: "Simulated credential relay." }] },
        { id: "credential_abuse_demo", key: "credential_abuse_demo", name: "Credential Abuse (Demo)", category: "credential_abuse", difficulty: "MEDIUM", default_target: "IAM-CORE-01", affected_assets_json: ["IAM-CORE-01", "APP-NEXUS-01"], description: "Synthetic token replay campaign against IAM-CORE-01.", duration_ticks: 16, stages: [{ stage: 1, name: "Spray", description: "Simulated login bursts." }] },
        { id: "ddos_shield_demo", key: "ddos_shield_demo", name: "Edge Surge & Shield (Demo)", category: "ddos", difficulty: "CRITICAL", default_target: "GW-EDGE-01", affected_assets_json: ["GW-EDGE-01", "CLOUD-RELAY-02"], description: "Synthetic traffic spike for testing Defense Shield FX.", duration_ticks: 18, stages: [{ stage: 1, name: "Ingress Flood", description: "Simulated edge saturation." }] },
      ],
    } as unknown as T;
  }
  if (path === "simulation/runs") {
    return {
      items: [
        { id: 1, session_uid: "DEMO-SIM-01", name: "Demo Run · Lateral Movement", status: "completed", scenario: "lateral_movement_demo", target_node_code: "IAM-CORE-01", seed: 42, intensity: 0.7, tick_count: 14, events_processed: 420, detections_created: 18, incidents_created: 3, campaign_uid: "DEMO-CMP-1", active_stage: "Complete", outcome: "PASSED", defense_score: 88, started_at: isoAgo(90), ended_at: isoAgo(65), synthetic_sandbox_only: true },
      ],
    } as unknown as T;
  }

  if (path === "incidents") return paginate(DEMO_INCIDENTS) as unknown as T;
  if (path === "threat-intel/incidents") {
    return paginate(DEMO_INCIDENTS.map((i) => ({
      id: i.id, incident_uid: i.incident_uid, title: i.title, severity: i.severity, priority: i.severity === "CRITICAL" ? "P1" : i.severity === "HIGH" ? "P2" : "P3", risk_score: i.risk_score, status: i.status === "contained" ? "CONTAINED" : "INVESTIGATING", assigned_to: "demo-analyst", created_at: i.created_at,
    }))) as unknown as T;
  }
  if (/^threat-intel\/incidents\//.test(path)) {
    const uid = path.split("/")[2];
    const inc = DEMO_INCIDENTS.find((i) => i.incident_uid === uid) ?? DEMO_INCIDENTS[0];
    return {
      id: inc.id, incident_uid: inc.incident_uid, title: inc.title, description: `Synthetic demo incident on ${inc.node_code} (${inc.threat_category}).`, severity: inc.severity, priority: "P1", risk_score: inc.risk_score, status: "INVESTIGATING", assigned_to: "demo-analyst", evidence: [{ type: "telemetry", ref: "DEMO-EV-01" }], notes: [{ author: "demo-analyst", note: "Synthetic investigation note (backend offline).", timestamp: isoAgo(5) }], timeline: inc.timeline.map((t) => ({ event_type: t.event, actor: "demo", message: t.detail, timestamp: t.timestamp })), created_at: inc.created_at,
    } as unknown as T;
  }
  if (path === "incidents/unified") {
    return paginate(DEMO_INCIDENTS.map((i) => ({
      id: i.id, incident_uid: i.incident_uid, legacy_incident_id: i.id, legacy_incident_uid: i.incident_uid, legacy_status: i.status, title: i.title, severity: i.severity, priority: i.severity === "CRITICAL" ? "P1" : "P2", risk_score: i.risk_score, status: "INVESTIGATING", assigned_to: "demo-analyst", node_id: i.node_id, node_code: i.node_code, node_status: "compromised", campaign_uid: "DEMO-CMP-1", created_at: i.created_at,
    }))) as unknown as T;
  }

  if (path === "threat-intel/sources") {
    return { items: [{ id: 1, source_uid: "DEMO-SRC-1", name: "Synthetic Demo Feed", provider_type: "mock_external", reliability_score: 0.9, enabled: true, description: "Frontend-only demonstration IOC feed.", created_at: isoAgo(300) }] } as unknown as T;
  }
  if (path === "threat-intel/indicators") {
    return paginate([
      { id: 1, indicator_uid: "DEMO-IOC-01", source_id: 1, ioc_type: "ipv4", raw_value: "198.51.100.42", normalized_value: "198.51.100.42", status: "active", confidence: 0.91, severity: "CRITICAL", tags_json: ["demo", "c2"], provenance_json: [], first_seen: isoAgo(180), last_seen: isoAgo(4), expires_at: null },
      { id: 2, indicator_uid: "DEMO-IOC-02", source_id: 1, ioc_type: "domain", raw_value: "relay.example.invalid", normalized_value: "relay.example.invalid", status: "active", confidence: 0.78, severity: "HIGH", tags_json: ["demo", "dns"], provenance_json: [], first_seen: isoAgo(240), last_seen: isoAgo(14), expires_at: null },
      { id: 3, indicator_uid: "DEMO-IOC-03", source_id: 1, ioc_type: "sha256", raw_value: "0000demo0000hash", normalized_value: "0000demo0000hash", status: "active", confidence: 0.65, severity: "MEDIUM", tags_json: ["demo", "artifact"], provenance_json: [], first_seen: isoAgo(420), last_seen: isoAgo(30), expires_at: null },
    ]) as unknown as T;
  }
  if (path === "threat-intel/correlations") {
    return paginate([
      { correlation_uid: "DEMO-COR-01", match_type: "simulated_intelligence", matched_field: "synthetic_ip", matched_value: "198.51.100.42", correlation_score: 0.88, status: "active", explanation: "Synthetic demo match linking indicator to GW-EDGE-01 egress.", created_at: isoAgo(9) },
    ]) as unknown as T;
  }
  if (/enrichments$/.test(path)) return { items: [{ enrichment_uid: "DEMO-ENR-01", adapter_name: "demo-mock-adapter", is_simulated: true, normalized_confidence: 0.85, freshness_status: "fresh", threat_actors: ["Synthetic Actor"], campaigns: ["DEMO-CMP-1"], summary: "Frontend-only simulated enrichment record.", enriched_at: isoAgo(5) }] } as unknown as T;
  if (path === "threat-intel/effectiveness") {
    return {
      total_incidents: 3, incidents_by_status: { INVESTIGATING: 2, CONTAINED: 1 }, total_response_executions: 6, executions_by_status: { SIMULATED_EXECUTED: 4, PENDING_APPROVAL: 1, ROLLED_BACK: 1 }, simulated_execution_rate: 0.8, before_after_states_captured: 4, mean_detection_to_incident_seconds: 2.1, mean_incident_to_approval_seconds: 18.4, mean_approval_to_execution_seconds: 1.2, audit_event_count: 24, simulated_only: true,
    } as unknown as T;
  }
  if (path === "threat-intel/ml/status") {
    return {
      active_model: "conditioned-mahalanobis-demo", model_version: "demo-1.0", detector_model_version: "demo-1.0", adapter_bundle_version: "demo-bundle", training_dataset_id: "synthetic-demo-dataset", training_seed: 42, is_fallback: true, fallback_reason: "Backend offline — displaying frontend demo metadata.", calibration_method: "isotonic-demo", calibration_split: "validation", risk_band_mapper: "quantile-demo", risk_band_reference_population: "synthetic-baseline", risk_band_sample_count: 2400, explainer: "feature-contribution-demo", supported_node_types: ["gateway", "cloud", "server", "database", "endpoint"], seed: 42,
    } as unknown as T;
  }
  if (path === "threat-intel/audit") {
    return paginate([
      { event_uid: "DEMO-AUD-01", actor: "demo-system", action: "DEMO_FALLBACK_ACTIVE", object_type: "frontend", object_id: "UI", outcome: "success", details: { notice: "Synthetic demo mode" }, created_at: isoAgo(1) },
    ]) as unknown as T;
  }
  if (path === "threat-intel/response/catalogue") {
    return {
      simulated_only: true,
      actions: {
        isolate_node: { label: "Isolate Node (Demo)", description: "Simulated quarantine of target asset.", risk_level: "MEDIUM", requires_approval: true },
        block_connection: { label: "Block Connection (Demo)", description: "Simulated policy block on suspicious link.", risk_level: "LOW", requires_approval: false },
      },
    } as unknown as T;
  }
  if (path === "threat-intel/response/executions" || path === "response/actions") {
    return paginate([
      { id: 1, execution_uid: "DEMO-EXE-01", action_type: "block_connection", target_ref: "API-MESH-04", status: "SIMULATED_EXECUTED", actor: "demo-soar", requested_at: isoAgo(42), executed_at: isoAgo(41), rationale: "Synthetic automated containment demo." },
      { id: 2, execution_uid: "DEMO-EXE-02", action_type: "isolate_node", target_ref: "IAM-CORE-01", status: "PENDING_APPROVAL", actor: "demo-soar", requested_at: isoAgo(6), executed_at: null, rationale: "Synthetic proposal awaiting operator approval." },
    ]) as unknown as T;
  }
  if (path === "soar/playbooks") {
    return {
      items: [
        { id: 1, playbook_uid: "DEMO-PB-01", name: "Isolate Compromised Core Node", description: "Synthetic SOAR playbook for demo mode.", enabled: true, trigger_event_type: "incident", conditions: { min_severity: "HIGH", min_risk_score: 70 }, steps: [{ step_order: 1, action_type: "isolate_node", target_strategy: "source_node", require_human_approval: true }], require_approval: true, auto_rollback_on_failure: true, runs_count: 4, is_builtin: true, created_by: "demo", created_at: isoAgo(500), updated_at: isoAgo(15) },
      ],
    } as unknown as T;
  }
  if (path === "soar/playbook-runs") {
    return {
      items: [
        { id: 1, run_uid: "DEMO-RUN-01", playbook_uid: "DEMO-PB-01", playbook_name: "Isolate Compromised Core Node", trigger_event_uid: "DEMO-SEC-01", incident_id: 1, detection_uid: "DEMO-DET-11", target_node_code: "IAM-CORE-01", status: "AWAITING_APPROVAL", step_results: [], execution_uids: ["DEMO-EXE-02"], started_at: isoAgo(6), completed_at: null },
      ],
    } as unknown as T;
  }
  if (path === "soar/controls") {
    return {
      items: [
        { control_uid: "DEMO-CTL-01", execution_uid: "DEMO-EXE-01", control_type: "block_connection", target_ref: "CLOUD-RELAY-02 -> API-MESH-04", node_code: "API-MESH-04", status: "ACTIVE", details: { demo: true }, created_at: isoAgo(41), rolled_back_at: null },
      ],
    } as unknown as T;
  }

  if (path === "detection/stats") {
    return { total_detections: 18, critical: 3, high: 5, medium: 6, low: 4, open_alerts: 6, suppressed_duplicates: 5, mean_confidence: 0.89 } as unknown as T;
  }
  if (path === "detection/rules") {
    return {
      items: [
        { id: 1, rule_uid: "DEMO-RULE-01", name: "Credential Entropy Spike", rule_type: "ml_conditioned", severity: "CRITICAL", enabled: true, description: "Synthetic demo rule monitoring auth anomaly scores.", threshold: 0.82, hit_count: 6 },
        { id: 2, rule_uid: "DEMO-RULE-02", name: "East-West Recon Fan-Out", rule_type: "heuristic", severity: "HIGH", enabled: true, description: "Synthetic demo rule detecting unusual DMZ fan-out.", threshold: 0.7, hit_count: 5 },
      ],
    } as unknown as T;
  }
  if (path === "detection/threats" || path === "detection/alerts" || path === "detection/detections") {
    return paginate([
      { id: 1, detection_uid: "DEMO-DET-11", timestamp: isoAgo(2), detected_at: isoAgo(2), node_id: 2, node_code: "IAM-CORE-01", node_name: "Identity & Token Authority", threat_category: "credential_abuse", severity: "CRITICAL", anomaly_score: 0.94, confidence: 0.91, risk_score: 88.2, alert_status: "open", explanation: "Synthetic demo anomaly: auth token refresh burst.", rule_name: "Credential Entropy Spike", rule_type: "ml_conditioned", suppressed_count: 2 },
      { id: 2, detection_uid: "DEMO-DET-12", timestamp: isoAgo(15), detected_at: isoAgo(15), node_id: 1, node_code: "GW-EDGE-01", node_name: "Latveria Perimeter Gateway", threat_category: "lateral_movement", severity: "HIGH", anomaly_score: 0.81, confidence: 0.86, risk_score: 74.5, alert_status: "open", explanation: "Synthetic demo anomaly: multi-port probe from edge.", rule_name: "East-West Recon Fan-Out", rule_type: "heuristic", suppressed_count: 1 },
    ]) as unknown as T;
  }

  if (path === "telemetry/stats") {
    return { total_events: 12480, events_per_minute: 42.5, unique_sources: 8, anomalous_ratio: 0.04, avg_traffic_bytes: 58400, protocols: { HTTPS: 6200, gRPC: 3100, mTLS: 2100, SQL: 1080 } } as unknown as T;
  }
  if (path === "telemetry/events") {
    return paginate([
      { id: 1, event_uid: "DEMO-TEL-01", timestamp: isoAgo(1), source_node_id: 2, source_code: "IAM-CORE-01", destination_node_id: 4, destination_code: "DB-VAULT-01", traffic_bytes: 94210, connection_frequency: 18, protocol: "HTTPS", auth_failures: 4, scenario_tag: "demo_auth_spike", anomaly_label: true, risk_hint: 0.92 },
      { id: 2, event_uid: "DEMO-TEL-02", timestamp: isoAgo(3), source_node_id: 1, source_code: "GW-EDGE-01", destination_node_id: 3, destination_code: "APP-NEXUS-01", traffic_bytes: 48120, connection_frequency: 9, protocol: "gRPC", auth_failures: 0, scenario_tag: "demo_normal", anomaly_label: false, risk_hint: 0.14 },
      { id: 3, event_uid: "DEMO-TEL-03", timestamp: isoAgo(6), source_node_id: 5, source_code: "CLOUD-RELAY-02", destination_node_id: 1, destination_code: "GW-EDGE-01", traffic_bytes: 120400, connection_frequency: 24, protocol: "mTLS", auth_failures: 1, scenario_tag: "demo_egress", anomaly_label: true, risk_hint: 0.71 },
    ]) as unknown as T;
  }

  if (path === "analytics/overview") {
    return {
      time_range_hours: 24, total_nodes: 8, total_telemetry_events: 12480, total_detections: 18, total_incidents: 3, resolved_incidents: 1, resolution_rate: 33.3, network_health_score: 86.5, mean_detection_confidence: 0.89, data_provenance: "stored_sqlite_records_only",
      severity_distribution: [{ severity: "CRITICAL", count: 3 }, { severity: "HIGH", count: 5 }, { severity: "MEDIUM", count: 6 }, { severity: "LOW", count: 4 }],
      threat_trends: DEMO_DASHBOARD_OVERVIEW.threat_activity ?? [],
      incident_severity_analysis: [{ severity: "CRITICAL", total: 1, open: 1, resolved: 0, avg_risk_score: 88.2 }, { severity: "HIGH", total: 1, open: 1, resolved: 0, avg_risk_score: 74.5 }, { severity: "MEDIUM", total: 1, open: 0, resolved: 1, avg_risk_score: 54.0 }],
      detection_performance: { total_detections: 18, true_positives: 14, false_positives: 2, precision_pct: 87.5, detection_rate_pct: 91.2, suppressed_duplicates: 5, suppression_ratio_pct: 21.7, mean_confidence: 0.89, by_engine: { ml_conditioned: 11, heuristic: 7 }, by_rule: [] },
      false_positive_analysis: { total_alerts: 18, dismissed_or_rejected_alerts: 2, normal_baseline_flagged: 1, false_positive_rate_pct: 11.1, by_category: [{ category: "credential_abuse", total: 6, false_positives: 0, fp_rate_pct: 0 }], by_rule: [], note: "Synthetic frontend demo statistics." },
      top_risk_nodes: DEMO_NODES.slice(0, 5).map((n) => ({ node_id: n.id, code: n.code, name: n.name, zone: n.zone, node_type: n.node_type, status: n.status, risk_score: n.risk_score, detections: n.id <= 2 ? 6 : 2, open_incidents: n.open_incident_count })),
      category_distribution: [{ category: "credential_abuse", count: 6 }, { category: "lateral_movement", count: 5 }, { category: "exfiltration", count: 4 }],
      network_health_history: [
        { hour: "00:00", health_score: 94, exposure_score: 28, events: 820, detections: 1, critical_detections: 0, incidents: 0, critical_incidents: 0 },
        { hour: "08:00", health_score: 89, exposure_score: 48, events: 1480, detections: 4, critical_detections: 1, incidents: 1, critical_incidents: 0 },
        { hour: "16:00", health_score: 86.5, exposure_score: 58.4, events: 2140, detections: 5, critical_detections: 2, incidents: 2, critical_incidents: 1 },
      ],
      response_performance: { approvals: 6, rejections: 1, recoveries: 1, failed_actions: 0, rolled_back_actions: 1, playbook_runs: 9, containment_success_rate_pct: 85.7, mttd_seconds: 1.8, mttd_samples: 18, mttr_seconds: 14.2, mttr_samples: 6, mean_response_minutes: 2.4, samples: 6, audit_events: 24 },
      simulation_runs: [{ id: 1, session_uid: "DEMO-SIM-01", scenario: "lateral_movement_demo", status: "completed", seed: 42, ticks: 14, events_processed: 420, detections_created: 18, incidents_created: 3, defense_score: 88, outcome: "PASSED" }],
      generated_at: isoAgo(0),
    } as unknown as T;
  }
  if (path === "analytics/comparison") {
    return {
      mode: "periods", hours: 24,
      metrics: [
        { metric: "Detections", label_a: 18, label_b: 14, delta: 4, pct_change: 28.6 },
        { metric: "Incidents", label_a: 3, label_b: 2, delta: 1, pct_change: 50.0 },
        { metric: "Health Score", label_a: 86.5, label_b: 91.2, delta: -4.7, pct_change: -5.2 },
      ],
      generated_at: isoAgo(0), data_provenance: "frontend_demo_fixture",
    } as unknown as T;
  }

  if (path === "reports/incidents") {
    return {
      items: DEMO_INCIDENTS.map((i) => ({
        id: i.id, incident_uid: i.incident_uid, p5_incident_uid: i.incident_uid, title: i.title, severity: i.severity, status: i.status, risk_score: i.risk_score, node_code: i.node_code, node_name: i.node_code, alerts_count: 2, actions_count: 1, created_at: i.created_at, closed_at: null,
      })),
    } as unknown as T;
  }
  if (/^reports\/incidents\//.test(path)) {
    const inc = DEMO_INCIDENTS[0];
    return {
      report_uid: "DEMO-RPT-101", generated_at: isoAgo(0), data_provenance: "stored_sqlite_records_only", synthetic_disclaimer: "Frontend-only synthetic demo report (backend offline).",
      incident: { id: inc.id, incident_uid: inc.incident_uid, p5_incident_uid: inc.incident_uid, title: inc.title, severity: inc.severity, status: inc.status, p5_status: "INVESTIGATING", risk_score: inc.risk_score, created_at: inc.created_at, updated_at: inc.updated_at, closed_at: null, analyst_decision: null },
      executive_summary: "Synthetic executive summary demonstrating full incident reporting while disconnected from the backend API.",
      incident_chronology: inc.timeline.map((t) => ({ timestamp: t.timestamp, source: "demo", event: t.event, actor: "demo-system", detail: t.detail })),
      affected_assets: [{ role: "primary", code: "IAM-CORE-01", name: "Identity & Token Authority", node_type: "server", zone: "CORE", criticality: 9.8, exposure: 4.5, synthetic_ip: "10.0.2.21", current_status: "compromised", risk_score: 88.2, monitoring_level: "elevated" }],
      evidence: { detections: [], ioc_correlations: [] },
      attack_classification: { threat_category: "credential_abuse", severity: "CRITICAL", risk_score: 88.2, source_type: "demo", scenario_tag: "demo", mitre_techniques: [{ technique_id: "T1078", name: "Valid Accounts", tactic: "Defense Evasion", evidence_basis: "Synthetic demo pattern" }], matched_rules: [] },
      business_impact_assessment: { impact_level: "HIGH", primary_asset_criticality: 9.8, primary_zone: "CORE", prohibited_links_on_asset: 1, reachable_critical_databases: [{ target_code: "DB-VAULT-01", target_name: "Encrypted Telemetry Vault", min_hops: 1, sample_path: ["IAM-CORE-01", "DB-VAULT-01"] }], rationale: "Synthetic blast radius illustration." },
      actions_performed: [],
      recovery_status: { incident_status: "open", p5_status: "INVESTIGATING", node_status: "compromised", active_links: 3, blocked_links: 1, open_alerts_remaining: 2, closed_at: null, recovered_verified: false },
      recommendations: [{ title: "Isolate IAM-CORE-01 (Demo)", action_type: "isolate_node", rationale: "Contain synthetic credential relay spike.", expected_impact: "Stops simulated pivot.", priority: 1, approval_status: "pending" }],
    } as unknown as T;
  }

  if (/^intelligence\/assessment\//.test(path)) {
    const inc = DEMO_INCIDENTS[0];
    return {
      incident: inc,
      assessment: { id: 1, incident_id: inc.id, node_id: inc.node_id, risk_score: inc.risk_score, risk_category: "CRITICAL", explanation: "Synthetic demo assessment generated because backend API is offline.", evidence: [{ ref: "DEMO-EV-01", note: "Abnormal token refresh entropy (synthetic)" }], assessed_at: isoAgo(1) },
      summary: "[DEMO] Synthetic AI assessment showing probable credential relay spike from GW-EDGE-01 to IAM-CORE-01.",
      threat_classification: "credential_abuse",
      severity: "CRITICAL",
      risk_score: 88.2,
      evidence: [{ ref: "DEMO-EV-01", detail: "Synthetic auth entropy spike" }],
      potential_business_impact: "Simulated risk of unauthorized access to DB-VAULT-01 if uncontained.",
      recommendations: [{ id: 1, incident_id: inc.id, title: "Isolate IAM-CORE-01", action_type: "isolate_node", rationale: "Contains synthetic lateral path.", expected_impact: "Halts simulated pivot.", priority: 1, confidence: 0.9, approval_status: "pending", created_at: isoAgo(1) }],
      recovery_recommendations: ["Rotate synthetic session tokens", "Restore policy link once verified"],
      confidence: 0.89,
      confidence_definition: "Synthetic demo fixture confidence",
      explanation_source: "deterministic",
      simulation_notice: "Frontend-only demonstration data. Connect the backend API for live AI assessment.",
      approval_status: "pending",
    } as unknown as T;
  }
  if (/^intelligence\/investigation\//.test(path)) {
    const inc = DEMO_INCIDENTS[0];
    return {
      incident: inc, summary: "[DEMO] Unified synthetic investigation graph and consequence forecast (backend offline).", explanation_source: "frontend-demo-fixture", risk_score: 88.2, priority: "P1", confidence: 0.89, severity: "CRITICAL", evidence: [], missing_evidence: ["Live backend packet capture (offline)"], suspicious_patterns: ["Anomalous token refresh burst (synthetic)"],
      mitre_techniques: [{ technique_id: "T1078", name: "Valid Accounts", tactic: "Defense Evasion", evidence_basis: "Synthetic demo pattern" }],
      blast_radius: { policy_violations_on_node: 1, reachable_critical_databases: [{ target_code: "DB-VAULT-01", target_name: "Encrypted Telemetry Vault", min_hops: 1, sample_path: ["IAM-CORE-01", "DB-VAULT-01"] }] },
      attack_chain: [
        { step: 1, stage: "Initial Access", timestamp: isoAgo(28), source_ref: "GW-EDGE-01", detail: "Synthetic ingress probe", confidence: 0.84, status: "observed" },
        { step: 2, stage: "Privilege Relay", timestamp: isoAgo(16), source_ref: "IAM-CORE-01", detail: "Synthetic token burst", confidence: 0.91, status: "observed" },
      ],
      action_consequences: [],
      recommendations: [{ title: "Isolate IAM-CORE-01", action_type: "isolate_node", rationale: "Blocks simulated reachability to DB-VAULT-01." }],
      simulation_notice: "Frontend-only demonstration data. Connect the backend API for live investigation.",
    } as unknown as T;
  }

  if (path === "audit/summary") {
    return { total_audit_records: 24, platform_audit_count: 16, threat_intel_audit_count: 8, event_bus_count: 42, top_actions: [{ action: "DEMO_MODE_ENGAGED", count: 1 }, { action: "SIMULATED_CONTAINMENT", count: 6 }, { action: "RULE_TRIGGERED", count: 11 }] } as unknown as T;
  }
  if (path === "audit/events" || path === "audit/logs") {
    return paginate([
      { uid: "DEMO-LOG-01", source: "platform", timestamp: isoAgo(1), actor: "demo-frontend", action: "DEMO_MODE_ENGAGED", object_type: "ui", object_id: "console", outcome: "success", details: { synthetic: true }, created_at: isoAgo(1) },
      { uid: "DEMO-LOG-02", source: "threat_intel", timestamp: isoAgo(12), actor: "demo-soar", action: "BLOCK_CONNECTION", object_type: "connection", object_id: "API-MESH-04", outcome: "success", details: { synthetic: true }, created_at: isoAgo(12) },
    ]) as unknown as T;
  }
  if (path === "events/recent") {
    return { source: "frontend_demo_fixture", items: DEMO_LIVE_EVENTS.map((e) => ({ event_uid: e.id, event_type: e.type, channel: e.channel, source_module: "demo", entity_type: e.type, entity_id: e.id, severity: String(e.data.severity), payload: e.data, timestamp: e.timestamp })) } as unknown as T;
  }

  return null;
}
