-- ============================================================================
-- NEXUS SENTINEL — Row Level Security (RLS), RBAC & Storage Migration (0002)
-- Default-deny on EVERY exposed table. Service-role key bypasses RLS only on
-- the backend server — NEVER expose SUPABASE_SECRET_KEY to browser bundles.
-- ============================================================================

-- Helper: authoritative role from public.profiles (never trusts JWT metadata)
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select role from public.profiles where id = auth.uid() and active = true),
    'anonymous'
  );
$$;

create or replace function public.is_analyst_or_admin()
returns boolean
language sql
stable
as $$
  select public.current_user_role() in ('analyst', 'admin');
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
as $$
  select public.current_user_role() = 'admin';
$$;

-- Enable RLS across ALL tables
do $$
declare
  tbl text;
  tables text[] := array[
    'profiles',
    'network_zones', 'network_subnets', 'departments',
    'network_nodes', 'network_connections', 'segmentation_policies', 'topology_metadata',
    'simulation_scenarios', 'simulation_sessions',
    'telemetry_datasets', 'telemetry_events',
    'detection_rules', 'threat_detections',
    'security_incidents', 'risk_assessments', 'ai_recommendations', 'response_actions',
    'platform_events', 'audit_logs',
    'threat_intel_sources', 'threat_indicators', 'ioc_enrichments', 'threat_correlations',
    'phase5_incidents', 'phase5_assessments', 'phase5_response_executions',
    'soar_sandbox_controls', 'soar_playbooks', 'soar_playbook_runs', 'phase5_audit_events',
    'notifications', 'integration_health', 'system_settings'
  ];
begin
  foreach tbl in array tables loop
    execute format('alter table public.%I enable row level security;', tbl);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- PROFILES POLICIES
-- ----------------------------------------------------------------------------
create policy "Users can read own profile"
  on public.profiles for select
  using (auth.uid() = id or public.is_admin());

create policy "Admins manage profiles"
  on public.profiles for all
  using (public.is_admin())
  with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- READ POLICIES (Authenticated viewers, analysts, and admins)
-- ----------------------------------------------------------------------------
do $$
declare
  tbl text;
  read_tables text[] := array[
    'network_zones', 'network_subnets', 'departments',
    'network_nodes', 'network_connections', 'segmentation_policies', 'topology_metadata',
    'simulation_scenarios', 'simulation_sessions',
    'telemetry_datasets', 'telemetry_events',
    'detection_rules', 'threat_detections',
    'security_incidents', 'risk_assessments', 'ai_recommendations', 'response_actions',
    'platform_events', 'audit_logs',
    'threat_intel_sources', 'threat_indicators', 'ioc_enrichments', 'threat_correlations',
    'phase5_incidents', 'phase5_assessments', 'phase5_response_executions',
    'soar_sandbox_controls', 'soar_playbooks', 'soar_playbook_runs', 'phase5_audit_events',
    'integration_health', 'system_settings'
  ];
begin
  foreach tbl in array read_tables loop
    execute format(
      'create policy "Authenticated read on %1$I" on public.%1$I for select using (public.current_user_role() in (''viewer'', ''analyst'', ''admin''));',
      tbl
    );
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- ANALYST / ADMIN WRITE POLICIES
-- ----------------------------------------------------------------------------
do $$
declare
  tbl text;
  analyst_tables text[] := array[
    'threat_detections', 'security_incidents', 'detection_rules',
    'threat_indicators', 'ioc_enrichments', 'threat_correlations',
    'phase5_incidents', 'phase5_assessments'
  ];
begin
  foreach tbl in array analyst_tables loop
    execute format(
      'create policy "Analysts write %1$I" on public.%1$I for insert with check (public.is_analyst_or_admin());',
      tbl
    );
    execute format(
      'create policy "Analysts update %1$I" on public.%1$I for update using (public.is_analyst_or_admin()) with check (public.is_analyst_or_admin());',
      tbl
    );
  end loop;
end $$;

-- Admin-only configuration & SOAR mutations
create policy "Admins manage system_settings"
  on public.system_settings for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admins manage soar_playbooks"
  on public.soar_playbooks for all
  using (public.is_admin())
  with check (public.is_admin());

-- Immutable append-only audit logs (NO UPDATE/DELETE policies for clients)
create policy "Authenticated insert audit_logs"
  on public.audit_logs for insert
  with check (public.is_analyst_or_admin());

create policy "Authenticated insert phase5_audit_events"
  on public.phase5_audit_events for insert
  with check (public.is_analyst_or_admin());

-- Notifications scoped to user or broadcast (user_id is null)
create policy "Users read own or broadcast notifications"
  on public.notifications for select
  using (user_id = auth.uid() or (user_id is null and public.current_user_role() in ('viewer', 'analyst', 'admin')));

create policy "Users mark own notifications read"
  on public.notifications for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- PRIVATE STORAGE BUCKETS (incident-reports, exports)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('incident-reports', 'incident-reports', false),
       ('exports', 'exports', false)
on conflict (id) do nothing;

create policy "Analysts read authorized storage"
  on storage.objects for select
  using (bucket_id in ('incident-reports', 'exports') and public.is_analyst_or_admin());

create policy "Analysts upload authorized storage"
  on storage.objects for insert
  with check (bucket_id in ('incident-reports', 'exports') and public.is_analyst_or_admin());
