-- ============================================================================
-- NEXUS SENTINEL — Supabase PostgreSQL Schema Migration (0001)
-- Non-destructive mirror of all 30 existing SQLite tables plus Auth profiles,
-- notifications, integration health, and system settings.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. ANALYST PROFILES & RBAC (linked to Supabase Auth auth.users)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null,
  role text not null default 'viewer' check (role in ('admin', 'analyst', 'viewer')),
  clearance_level text not null default 'STANDARD',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_role on public.profiles(role);

-- Auto-create viewer profile on new Auth user (never grants admin publicly)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, role)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(coalesce(new.email, 'operator'), '@', 1)),
    'viewer'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. TOPOLOGY & ASSET REGISTRY (7 tables)
-- ----------------------------------------------------------------------------
create table if not exists public.network_zones (
  id bigserial primary key,
  code text not null unique,
  name text not null,
  security_level integer not null default 3,
  security_tier integer not null default 3,
  cidr_block text not null default '10.0.0.0/16',
  isolation_policy text not null default 'controlled',
  description text not null default ''
);

create table if not exists public.network_subnets (
  id bigserial primary key,
  zone_id bigint not null references public.network_zones(id) on delete cascade,
  cidr text not null unique,
  vlan_id integer not null,
  name text not null,
  gateway_ip text not null,
  gateway_node_code text
);

create table if not exists public.departments (
  id bigserial primary key,
  code text not null unique,
  name text not null,
  business_unit text not null default 'Core Operations',
  owner_name text not null default 'Platform Ops',
  owner_email text not null default 'secops@nexus.invalid',
  criticality_tier integer not null default 3
);

create table if not exists public.network_nodes (
  id bigserial primary key,
  code text not null unique,
  name text not null,
  node_type text not null,
  status text not null default 'healthy',
  zone text not null,
  zone_id bigint references public.network_zones(id),
  subnet_id bigint references public.network_subnets(id),
  department_id bigint references public.departments(id),
  criticality integer not null default 3,
  exposure double precision not null default 0.4,
  synthetic_ip text not null,
  risk_score double precision not null default 10.0,
  tier integer not null default 2,
  mac_address text,
  hostname text,
  os_name text,
  service_roles_json jsonb not null default '[]'::jsonb,
  lifecycle_status text not null default 'active',
  monitoring_level text not null default 'standard',
  compromise_indicators_json jsonb not null default '[]'::jsonb,
  last_telemetry_at timestamptz,
  owner text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_nodes_zone on public.network_nodes(zone);
create index if not exists idx_nodes_status on public.network_nodes(status);
create index if not exists idx_nodes_type on public.network_nodes(node_type);

create table if not exists public.network_connections (
  id bigserial primary key,
  source_id bigint not null references public.network_nodes(id) on delete cascade,
  target_id bigint not null references public.network_nodes(id) on delete cascade,
  link_type text not null default 'service',
  bandwidth_mbps integer not null default 1000,
  latency_ms double precision not null default 2.5,
  active boolean not null default true,
  allowed_protocols_json jsonb not null default '["TLS"]'::jsonb,
  allowed_ports_json jsonb not null default '[443]'::jsonb,
  direction text not null default 'bidirectional',
  purpose text not null default 'service_traffic',
  trust_level text not null default 'internal',
  policy_status text not null default 'unclassified',
  policy_rule_id bigint,
  violation_reason text,
  is_legacy boolean not null default false,
  enforcement_state text not null default 'unblocked'
);
create index if not exists idx_conn_src on public.network_connections(source_id);
create index if not exists idx_conn_dst on public.network_connections(target_id);
create index if not exists idx_conn_policy_status on public.network_connections(policy_status);

create table if not exists public.segmentation_policies (
  id bigserial primary key,
  rule_uid text not null unique,
  name text not null,
  source_zone_id bigint not null references public.network_zones(id) on delete cascade,
  target_zone_id bigint not null references public.network_zones(id) on delete cascade,
  action text not null,
  allowed_protocols_json jsonb not null default '[]'::jsonb,
  allowed_ports_json jsonb not null default '[]'::jsonb,
  min_trust_level text not null default 'internal',
  priority integer not null default 100,
  enabled boolean not null default true,
  description text not null default ''
);

create table if not exists public.topology_metadata (
  id bigserial primary key,
  version text not null,
  seed integer not null,
  node_count integer not null,
  connection_count integer not null,
  parameters_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 3. SIMULATION & TELEMETRY (4 tables)
-- ----------------------------------------------------------------------------
create table if not exists public.simulation_scenarios (
  id bigserial primary key,
  scenario_key text not null unique,
  name text not null,
  description text not null default '',
  scenario_type text not null default 'single_vector',
  expected_category text not null default 'Anomalous network behavior',
  default_target text,
  default_seed integer not null default 42,
  intensity double precision not null default 1.6,
  tick_seconds double precision not null default 2.0,
  max_events integer not null default 40,
  difficulty_level text not null default 'intermediate',
  initial_state_json jsonb not null default '{}'::jsonb,
  stages_json jsonb not null default '[]'::jsonb,
  affected_assets_json jsonb not null default '[]'::jsonb,
  detection_opportunities_json jsonb not null default '[]'::jsonb,
  response_opportunities_json jsonb not null default '[]'::jsonb,
  success_criteria_json jsonb not null default '[]'::jsonb,
  failure_criteria_json jsonb not null default '[]'::jsonb,
  ioc_observables_json jsonb not null default '{}'::jsonb,
  auto_response_enabled boolean not null default false,
  is_builtin boolean not null default false,
  enabled boolean not null default true,
  created_by text not null default 'system',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.simulation_sessions (
  id bigserial primary key,
  session_uid text not null unique,
  name text not null,
  status text not null default 'idle',
  scenario text not null default 'normal',
  target_node_code text,
  seed integer not null default 42,
  intensity double precision not null default 1.6,
  tick_seconds double precision not null default 2.0,
  speed_multiplier double precision not null default 1.0,
  tick_count integer not null default 0,
  events_processed integer not null default 0,
  detections_created integer not null default 0,
  incidents_created integer not null default 0,
  campaign_uid text,
  campaign_next_index integer not null default 0,
  active_stage text,
  config_json jsonb not null default '{}'::jsonb,
  evaluation_report_json jsonb,
  started_at timestamptz,
  paused_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.telemetry_datasets (
  id bigserial primary key,
  dataset_uid text not null unique,
  name text not null,
  scenario text not null,
  seed integer not null default 42,
  event_count integer not null default 0,
  anomalous_count integer not null default 0,
  parameters_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.telemetry_events (
  id bigserial primary key,
  event_uid text not null unique,
  timestamp timestamptz not null default now(),
  node_id bigint references public.network_nodes(id) on delete set null,
  node_code text not null,
  destination_node_code text,
  event_type text not null,
  severity text not null default 'LOW',
  is_synthetic boolean not null default true,
  source_ip text,
  destination_ip text,
  payload_json jsonb not null default '{}'::jsonb,
  dataset_id bigint references public.telemetry_datasets(id) on delete set null,
  simulation_session_id bigint references public.simulation_sessions(id) on delete set null
);
create index if not exists idx_telemetry_ts on public.telemetry_events(timestamp desc);
create index if not exists idx_telemetry_node on public.telemetry_events(node_code);

-- ----------------------------------------------------------------------------
-- 4. DETECTION, INCIDENTS, AI & RESPONSE (7 tables)
-- ----------------------------------------------------------------------------
create table if not exists public.detection_rules (
  id bigserial primary key,
  rule_uid text not null unique,
  name text not null,
  category text not null,
  severity text not null default 'MEDIUM',
  enabled boolean not null default true,
  threshold double precision not null default 0.7,
  description text not null default '',
  conditions_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.threat_detections (
  id bigserial primary key,
  detection_uid text not null unique,
  timestamp timestamptz not null default now(),
  node_code text not null,
  destination_node_code text,
  rule_name text not null,
  threat_category text not null,
  severity text not null,
  confidence double precision not null default 0.5,
  risk_score double precision not null default 50.0,
  status text not null default 'open',
  evidence_json jsonb not null default '{}'::jsonb,
  recommended_action text,
  acknowledged_by text,
  acknowledged_at timestamptz,
  incident_id bigint,
  is_duplicate boolean not null default false
);
create index if not exists idx_detections_ts on public.threat_detections(timestamp desc);
create index if not exists idx_detections_status on public.threat_detections(status);

create table if not exists public.security_incidents (
  id bigserial primary key,
  incident_uid text not null unique,
  title text not null,
  severity text not null,
  status text not null default 'detected',
  node_code text not null,
  summary text not null default '',
  mitre_techniques_json jsonb not null default '[]'::jsonb,
  assigned_to text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists idx_incidents_status on public.security_incidents(status);

create table if not exists public.risk_assessments (
  id bigserial primary key,
  incident_id bigint references public.security_incidents(id) on delete cascade,
  score double precision not null,
  band text not null,
  factors_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.ai_recommendations (
  id bigserial primary key,
  incident_id bigint references public.security_incidents(id) on delete cascade,
  recommendation text not null,
  rationale text not null default '',
  confidence double precision not null default 0.5,
  provider text not null default 'deterministic',
  created_at timestamptz not null default now()
);

create table if not exists public.response_actions (
  id bigserial primary key,
  action_uid text not null unique,
  incident_id bigint references public.security_incidents(id) on delete set null,
  action_type text not null,
  target_node_code text,
  status text not null default 'pending',
  actor text not null default 'system',
  result_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  executed_at timestamptz
);

create table if not exists public.platform_events (
  id bigserial primary key,
  event_uid text not null unique,
  event_type text not null,
  channel text not null default 'system',
  severity text not null default 'INFO',
  is_synthetic boolean not null default true,
  payload_json jsonb not null default '{}'::jsonb,
  timestamp timestamptz not null default now()
);
create index if not exists idx_platform_events_ts on public.platform_events(timestamp desc);

create table if not exists public.audit_logs (
  id bigserial primary key,
  timestamp timestamptz not null default now(),
  actor text not null,
  action text not null,
  target_type text not null,
  target_id text,
  outcome text not null default 'success',
  details_json jsonb not null default '{}'::jsonb
);
create index if not exists idx_audit_ts on public.audit_logs(timestamp desc);

-- ----------------------------------------------------------------------------
-- 5. PHASE 5 THREAT INTELLIGENCE, SOAR & AUDIT (11 tables)
-- ----------------------------------------------------------------------------
create table if not exists public.threat_intel_sources (
  id bigserial primary key,
  source_key text not null unique,
  name text not null,
  source_type text not null,
  enabled boolean not null default true,
  is_synthetic boolean not null default true,
  config_json jsonb not null default '{}'::jsonb,
  last_sync_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.threat_indicators (
  id bigserial primary key,
  indicator_uid text not null unique,
  ioc_type text not null,
  value text not null,
  severity text not null default 'MEDIUM',
  confidence double precision not null default 0.5,
  source text not null default 'internal',
  tags_json jsonb not null default '[]'::jsonb,
  metadata_json jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  active boolean not null default true,
  unique (ioc_type, value)
);
create index if not exists idx_indicators_value on public.threat_indicators(value);

create table if not exists public.ioc_enrichments (
  id bigserial primary key,
  indicator_id bigint not null references public.threat_indicators(id) on delete cascade,
  provider text not null,
  reputation_score double precision not null default 0,
  verdict text not null default 'unknown',
  data_json jsonb not null default '{}'::jsonb,
  enriched_at timestamptz not null default now()
);

create table if not exists public.threat_correlations (
  id bigserial primary key,
  correlation_uid text not null unique,
  indicator_id bigint references public.threat_indicators(id) on delete set null,
  node_code text,
  event_ref text,
  confidence double precision not null default 0.5,
  details_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.phase5_incidents (
  id bigserial primary key,
  incident_uid text not null unique,
  title text not null,
  status text not null default 'detected',
  severity text not null default 'MEDIUM',
  assigned_to text,
  node_code text,
  summary text not null default '',
  notes_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.phase5_assessments (
  id bigserial primary key,
  incident_id bigint not null references public.phase5_incidents(id) on delete cascade,
  risk_score double precision not null default 0,
  mitre_json jsonb not null default '[]'::jsonb,
  explanation text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.phase5_response_executions (
  id bigserial primary key,
  execution_uid text not null unique,
  action_key text not null,
  target text not null,
  status text not null default 'pending_approval',
  requested_by text not null,
  approved_by text,
  result_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.soar_sandbox_controls (
  id bigserial primary key,
  control_uid text not null unique,
  control_type text not null,
  target text not null,
  status text not null default 'active',
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.soar_playbooks (
  id bigserial primary key,
  playbook_uid text not null unique,
  name text not null,
  description text not null default '',
  enabled boolean not null default true,
  requires_approval boolean not null default true,
  trigger_json jsonb not null default '{}'::jsonb,
  steps_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.soar_playbook_runs (
  id bigserial primary key,
  run_uid text not null unique,
  playbook_id bigint not null references public.soar_playbooks(id) on delete cascade,
  status text not null default 'pending',
  triggered_by text not null,
  log_json jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

create table if not exists public.phase5_audit_events (
  id bigserial primary key,
  event_uid text not null unique,
  actor text not null,
  action text not null,
  object_type text not null,
  object_id text not null,
  outcome text not null default 'success',
  details_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 6. NOTIFICATIONS, INTEGRATION HEALTH & SYSTEM SETTINGS (3 tables)
-- ----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  event_type text not null,
  severity text not null default 'INFO',
  title text not null,
  detail text not null default '',
  href text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.integration_health (
  id bigserial primary key,
  service_key text not null unique,
  status text not null default 'unknown',
  latency_ms integer,
  last_checked_at timestamptz not null default now(),
  details_json jsonb not null default '{}'::jsonb
);

create table if not exists public.system_settings (
  key text primary key,
  value_json jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
