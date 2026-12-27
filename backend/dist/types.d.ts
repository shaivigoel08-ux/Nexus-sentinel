export type NodeType = "gateway" | "cloud" | "server" | "database" | "endpoint";
export type NodeStatus = "healthy" | "suspicious" | "compromised" | "isolated" | "quarantined" | "recovering";
export type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type Phase5IncidentStatus = "NEW" | "TRIAGED" | "INVESTIGATING" | "CONTAINMENT_PENDING" | "CONTAINED" | "RECOVERY" | "RESOLVED" | "CLOSED";
export type IOCType = "ipv4" | "domain" | "url" | "sha256" | "md5";
export type PolicyAction = "allow" | "restrict" | "deny";
export type PolicyStatus = "permitted" | "restricted" | "prohibited" | "unclassified";
export type EnforcementState = "unblocked" | "restricted" | "blocked";
export type MonitoringLevel = "standard" | "elevated";
export interface TelemetryFeatures {
    traffic_bytes: number;
    connection_frequency: number;
    failed_connections: number;
    auth_failures: number;
    cpu_utilization: number;
    memory_utilization: number;
    packet_loss_pct: number;
    bytes_out_ratio: number;
}
export interface NetworkNodeOut {
    id: number;
    code: string;
    name: string;
    node_type: NodeType;
    status: NodeStatus;
    zone: string;
    criticality: number;
    exposure: number;
    synthetic_ip: string;
    risk_score: number;
    tier: number;
    updated_at: string;
    connection_count: number;
    open_incident_count: number;
    mac_address: string | null;
    hostname: string | null;
    os_name: string | null;
    service_roles: string[];
    lifecycle_status: string;
    monitoring_level: MonitoringLevel;
    compromise_indicators: string[];
    last_telemetry_at: string | null;
    owner: string | null;
    department_code: string | null;
    department_name: string | null;
    subnet_cidr: string | null;
    vlan_id: number | null;
}
export interface NetworkConnectionOut {
    id: number;
    source_id: number;
    target_id: number;
    source_code: string;
    target_code: string;
    link_type: string;
    bandwidth_mbps: number;
    latency_ms: number;
    active: boolean;
    allowed_protocols: string[];
    allowed_ports: number[];
    direction: string;
    purpose: string;
    trust_level: string;
    policy_status: PolicyStatus;
    policy_rule_id: number | null;
    violation_reason: string | null;
    is_legacy: boolean;
    enforcement_state: EnforcementState;
}
export interface DomainEventRecord {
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
export interface HttpErrorShape {
    statusCode: number;
    message: string;
}
export declare class AppHttpError extends Error {
    statusCode: number;
    constructor(statusCode: number, message: string);
}
