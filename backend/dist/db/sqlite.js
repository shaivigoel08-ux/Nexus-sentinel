import { DatabaseSync } from "node:sqlite";
export function openDatabase(dbPath) {
    const db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
        db.exec("PRAGMA journal_mode = WAL;");
    }
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
    return db;
}
export function initSchema(db) {
    db.exec(`
    CREATE TABLE IF NOT EXISTS network_zones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      security_level INTEGER NOT NULL DEFAULT 3,
      security_tier INTEGER NOT NULL DEFAULT 3,
      cidr_block TEXT NOT NULL DEFAULT '10.0.0.0/16',
      isolation_policy TEXT NOT NULL DEFAULT 'controlled',
      description TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS network_subnets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      zone_id INTEGER NOT NULL REFERENCES network_zones(id) ON DELETE CASCADE,
      cidr TEXT NOT NULL UNIQUE,
      vlan_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      gateway_ip TEXT NOT NULL,
      gateway_node_code TEXT
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      business_unit TEXT NOT NULL DEFAULT 'Core Operations',
      owner_name TEXT NOT NULL DEFAULT 'Platform Ops',
      owner_email TEXT NOT NULL DEFAULT 'secops@nexus.invalid',
      criticality_tier INTEGER NOT NULL DEFAULT 3
    );

    CREATE TABLE IF NOT EXISTS network_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      node_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'healthy',
      zone TEXT NOT NULL,
      zone_id INTEGER REFERENCES network_zones(id),
      subnet_id INTEGER REFERENCES network_subnets(id),
      department_id INTEGER REFERENCES departments(id),
      criticality INTEGER NOT NULL DEFAULT 3,
      exposure REAL NOT NULL DEFAULT 0.4,
      synthetic_ip TEXT NOT NULL,
      risk_score REAL NOT NULL DEFAULT 10.0,
      tier INTEGER NOT NULL DEFAULT 2,
      mac_address TEXT,
      hostname TEXT,
      os_name TEXT,
      service_roles_json TEXT NOT NULL DEFAULT '[]',
      lifecycle_status TEXT NOT NULL DEFAULT 'active',
      monitoring_level TEXT NOT NULL DEFAULT 'standard',
      compromise_indicators_json TEXT NOT NULL DEFAULT '[]',
      last_telemetry_at TEXT,
      owner TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_nodes_zone ON network_nodes(zone);
    CREATE INDEX IF NOT EXISTS idx_nodes_status ON network_nodes(status);
    CREATE INDEX IF NOT EXISTS idx_nodes_type ON network_nodes(node_type);

    CREATE TABLE IF NOT EXISTS network_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL REFERENCES network_nodes(id) ON DELETE CASCADE,
      target_id INTEGER NOT NULL REFERENCES network_nodes(id) ON DELETE CASCADE,
      link_type TEXT NOT NULL DEFAULT 'service',
      bandwidth_mbps INTEGER NOT NULL DEFAULT 1000,
      latency_ms REAL NOT NULL DEFAULT 2.5,
      active INTEGER NOT NULL DEFAULT 1,
      allowed_protocols_json TEXT NOT NULL DEFAULT '["TLS"]',
      allowed_ports_json TEXT NOT NULL DEFAULT '[443]',
      direction TEXT NOT NULL DEFAULT 'bidirectional',
      purpose TEXT NOT NULL DEFAULT 'service_traffic',
      trust_level TEXT NOT NULL DEFAULT 'internal',
      policy_status TEXT NOT NULL DEFAULT 'unclassified',
      policy_rule_id INTEGER,
      violation_reason TEXT,
      is_legacy INTEGER NOT NULL DEFAULT 0,
      enforcement_state TEXT NOT NULL DEFAULT 'unblocked'
    );
    CREATE INDEX IF NOT EXISTS idx_conn_src ON network_connections(source_id);
    CREATE INDEX IF NOT EXISTS idx_conn_dst ON network_connections(target_id);
    CREATE INDEX IF NOT EXISTS idx_conn_policy_status ON network_connections(policy_status);

    CREATE TABLE IF NOT EXISTS segmentation_policies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_uid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      source_zone_id INTEGER NOT NULL REFERENCES network_zones(id) ON DELETE CASCADE,
      target_zone_id INTEGER NOT NULL REFERENCES network_zones(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      allowed_protocols_json TEXT NOT NULL DEFAULT '[]',
      allowed_ports_json TEXT NOT NULL DEFAULT '[]',
      min_trust_level TEXT NOT NULL DEFAULT 'internal',
      priority INTEGER NOT NULL DEFAULT 100,
      enabled INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS topology_metadata (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT NOT NULL,
      seed INTEGER NOT NULL,
      node_count INTEGER NOT NULL,
      connection_count INTEGER NOT NULL,
      parameters_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS simulation_scenarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scenario_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      scenario_type TEXT NOT NULL DEFAULT 'single_vector',
      expected_category TEXT NOT NULL DEFAULT 'Anomalous network behavior',
      default_target TEXT,
      default_seed INTEGER NOT NULL DEFAULT 42,
      intensity REAL NOT NULL DEFAULT 1.6,
      tick_seconds REAL NOT NULL DEFAULT 2.0,
      max_events INTEGER NOT NULL DEFAULT 40,
      difficulty_level TEXT NOT NULL DEFAULT 'intermediate',
      initial_state_json TEXT NOT NULL DEFAULT '{}',
      stages_json TEXT NOT NULL DEFAULT '[]',
      affected_assets_json TEXT NOT NULL DEFAULT '[]',
      detection_opportunities_json TEXT NOT NULL DEFAULT '[]',
      response_opportunities_json TEXT NOT NULL DEFAULT '[]',
      success_criteria_json TEXT NOT NULL DEFAULT '[]',
      failure_criteria_json TEXT NOT NULL DEFAULT '[]',
      ioc_observables_json TEXT NOT NULL DEFAULT '{}',
      auto_response_enabled INTEGER NOT NULL DEFAULT 0,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS simulation_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_uid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle',
      scenario TEXT NOT NULL DEFAULT 'normal',
      target_node_code TEXT,
      seed INTEGER NOT NULL DEFAULT 42,
      intensity REAL NOT NULL DEFAULT 1.6,
      tick_seconds REAL NOT NULL DEFAULT 2.0,
      speed_multiplier REAL NOT NULL DEFAULT 1.0,
      tick_count INTEGER NOT NULL DEFAULT 0,
      events_processed INTEGER NOT NULL DEFAULT 0,
      detections_created INTEGER NOT NULL DEFAULT 0,
      incidents_created INTEGER NOT NULL DEFAULT 0,
      campaign_uid TEXT,
      campaign_next_index INTEGER NOT NULL DEFAULT 0,
      active_stage TEXT,
      config_json TEXT NOT NULL DEFAULT '{}',
      evaluation_report_json TEXT,
      started_at TEXT,
      paused_at TEXT,
      ended_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS telemetry_datasets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dataset_uid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      generator_version TEXT NOT NULL DEFAULT '3.5',
      schema_version TEXT NOT NULL DEFAULT '1.0',
      seed INTEGER NOT NULL,
      event_count INTEGER NOT NULL,
      label_distribution_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS telemetry_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_uid TEXT NOT NULL UNIQUE,
      timestamp TEXT NOT NULL,
      source_node_id INTEGER NOT NULL REFERENCES network_nodes(id) ON DELETE CASCADE,
      destination_node_id INTEGER REFERENCES network_nodes(id),
      traffic_bytes REAL NOT NULL,
      connection_frequency REAL NOT NULL,
      failed_connections REAL NOT NULL,
      auth_failures REAL NOT NULL,
      cpu_utilization REAL NOT NULL,
      memory_utilization REAL NOT NULL,
      packet_loss_pct REAL NOT NULL,
      bytes_out_ratio REAL NOT NULL,
      duration_ms REAL NOT NULL,
      protocol TEXT NOT NULL,
      destination_port INTEGER,
      source_ip TEXT,
      destination_ip TEXT,
      observable_domain TEXT,
      observable_url TEXT,
      file_hash TEXT,
      policy_status TEXT,
      simulation_session_id INTEGER REFERENCES simulation_sessions(id),
      scenario_tag TEXT NOT NULL,
      synthetic_label TEXT NOT NULL,
      campaign_uid TEXT,
      campaign_stage TEXT,
      ground_truth_category TEXT,
      is_policy_violation INTEGER NOT NULL DEFAULT 0,
      dataset_uid TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tel_ts ON telemetry_events(timestamp);
    CREATE INDEX IF NOT EXISTS idx_tel_src ON telemetry_events(source_node_id);

    CREATE TABLE IF NOT EXISTS detection_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_uid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      rule_type TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'HIGH',
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 50,
      conditions_json TEXT NOT NULL DEFAULT '{}',
      window_seconds INTEGER NOT NULL DEFAULT 300,
      suppression_window_seconds INTEGER NOT NULL DEFAULT 60,
      mitre_technique TEXT NOT NULL DEFAULT '',
      recommended_investigation TEXT NOT NULL DEFAULT '',
      hits_count INTEGER NOT NULL DEFAULT 0,
      suppressed_count INTEGER NOT NULL DEFAULT 0,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS threat_detections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      detection_uid TEXT NOT NULL UNIQUE,
      telemetry_event_id INTEGER NOT NULL REFERENCES telemetry_events(id) ON DELETE CASCADE,
      node_id INTEGER NOT NULL REFERENCES network_nodes(id) ON DELETE CASCADE,
      destination_node_id INTEGER REFERENCES network_nodes(id),
      source_ip TEXT,
      destination_ip TEXT,
      destination_port INTEGER,
      protocol TEXT,
      detected_at TEXT NOT NULL,
      last_seen_at TEXT,
      model_name TEXT NOT NULL,
      model_version TEXT NOT NULL,
      anomaly_score REAL NOT NULL,
      threshold REAL NOT NULL,
      confidence REAL NOT NULL,
      confidence_definition TEXT NOT NULL,
      is_anomaly INTEGER NOT NULL,
      threat_category TEXT NOT NULL,
      severity TEXT NOT NULL,
      risk_score REAL NOT NULL DEFAULT 50.0,
      risk_breakdown_json TEXT NOT NULL DEFAULT '{}',
      rule_uid TEXT,
      rule_name TEXT,
      rule_type TEXT,
      matched_rules_json TEXT NOT NULL DEFAULT '[]',
      explanation TEXT NOT NULL,
      classification_reason TEXT NOT NULL,
      evidence_json TEXT NOT NULL DEFAULT '{}',
      recommended_investigation TEXT NOT NULL DEFAULT '',
      feature_contributions_json TEXT NOT NULL DEFAULT '{}',
      calibrated_probability REAL,
      risk_band TEXT,
      conditioning_scope TEXT,
      conditioning_fallback_used INTEGER NOT NULL DEFAULT 0,
      is_ml_fallback INTEGER NOT NULL DEFAULT 0,
      explanation_details_json TEXT NOT NULL DEFAULT '{}',
      incident_id INTEGER,
      alert_status TEXT NOT NULL DEFAULT 'open',
      acknowledged_by TEXT,
      acknowledged_at TEXT,
      acknowledgement_note TEXT,
      suppressed_count INTEGER NOT NULL DEFAULT 0,
      originating_event_uid TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_det_ts ON threat_detections(detected_at);
    CREATE INDEX IF NOT EXISTS idx_det_node ON threat_detections(node_id);

    CREATE TABLE IF NOT EXISTS security_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_uid TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      node_id INTEGER NOT NULL REFERENCES network_nodes(id) ON DELETE CASCADE,
      detection_id INTEGER REFERENCES threat_detections(id),
      simulation_session_id INTEGER REFERENCES simulation_sessions(id),
      severity TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      risk_score REAL NOT NULL DEFAULT 50.0,
      analyst_decision TEXT,
      timeline_json TEXT NOT NULL DEFAULT '[]',
      p5_incident_uid TEXT,
      campaign_uid TEXT,
      source_type TEXT NOT NULL DEFAULT 'ml_detection',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      closed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_inc_status ON security_incidents(status);
    CREATE INDEX IF NOT EXISTS idx_inc_node ON security_incidents(node_id);

    CREATE TABLE IF NOT EXISTS risk_assessments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL REFERENCES security_incidents(id) ON DELETE CASCADE,
      node_id INTEGER NOT NULL REFERENCES network_nodes(id) ON DELETE CASCADE,
      risk_score REAL NOT NULL,
      risk_category TEXT NOT NULL,
      explanation TEXT NOT NULL,
      evidence_json TEXT NOT NULL DEFAULT '[]',
      assessed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_recommendations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL REFERENCES security_incidents(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      action_type TEXT NOT NULL,
      rationale TEXT NOT NULL,
      expected_impact TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 1,
      confidence REAL NOT NULL DEFAULT 0.85,
      approval_status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS response_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL REFERENCES security_incidents(id) ON DELETE CASCADE,
      recommendation_id INTEGER,
      action_type TEXT NOT NULL,
      status TEXT NOT NULL,
      actor TEXT NOT NULL,
      approval_note TEXT,
      requested_at TEXT NOT NULL,
      executed_at TEXT,
      details_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      outcome TEXT NOT NULL DEFAULT 'success',
      details_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS platform_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_uid TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      channel TEXT NOT NULL,
      source_module TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'INFO',
      simulation_session_id INTEGER,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    -- Phase 5 Enterprise Threat Intelligence, Incidents, Response & Append-Only Audit
    CREATE TABLE IF NOT EXISTS threat_intel_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_uid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL UNIQUE,
      source_type TEXT NOT NULL DEFAULT 'local_feed',
      reliability_score REAL NOT NULL DEFAULT 0.85,
      enabled INTEGER NOT NULL DEFAULT 1,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS threat_indicators (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      indicator_uid TEXT NOT NULL UNIQUE,
      source_id INTEGER NOT NULL REFERENCES threat_intel_sources(id) ON DELETE CASCADE,
      ioc_type TEXT NOT NULL,
      raw_value TEXT NOT NULL,
      normalized_value TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      confidence REAL NOT NULL DEFAULT 0.8,
      severity TEXT NOT NULL DEFAULT 'HIGH',
      tags_json TEXT NOT NULL DEFAULT '[]',
      provenance_json TEXT NOT NULL DEFAULT '[]',
      first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL,
      expires_at TEXT,
      UNIQUE(ioc_type, normalized_value)
    );

    CREATE TABLE IF NOT EXISTS ioc_enrichments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      enrichment_uid TEXT NOT NULL UNIQUE,
      indicator_id INTEGER NOT NULL REFERENCES threat_indicators(id) ON DELETE CASCADE,
      adapter_name TEXT NOT NULL,
      is_simulated INTEGER NOT NULL DEFAULT 1,
      normalized_confidence REAL NOT NULL,
      freshness_status TEXT NOT NULL DEFAULT 'fresh',
      related_iocs_json TEXT NOT NULL DEFAULT '[]',
      threat_actors_json TEXT NOT NULL DEFAULT '[]',
      campaigns_json TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL,
      enriched_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS threat_correlations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      correlation_uid TEXT NOT NULL UNIQUE,
      indicator_id INTEGER REFERENCES threat_indicators(id),
      telemetry_event_id INTEGER REFERENCES telemetry_events(id),
      detection_id INTEGER REFERENCES threat_detections(id),
      node_id INTEGER REFERENCES network_nodes(id),
      match_type TEXT NOT NULL,
      matched_field TEXT,
      matched_value TEXT,
      correlation_score REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      explanation TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS phase5_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_uid TEXT NOT NULL UNIQUE,
      dedupe_key TEXT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      severity TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'P2',
      risk_score REAL NOT NULL DEFAULT 60.0,
      status TEXT NOT NULL DEFAULT 'NEW',
      assigned_to TEXT,
      source_node_id INTEGER REFERENCES network_nodes(id),
      legacy_incident_id INTEGER REFERENCES security_incidents(id),
      campaign_uid TEXT,
      simulation_session_id INTEGER REFERENCES simulation_sessions(id),
      evidence_json TEXT NOT NULL DEFAULT '[]',
      notes_json TEXT NOT NULL DEFAULT '[]',
      timeline_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS phase5_assessments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assessment_uid TEXT NOT NULL UNIQUE,
      incident_id INTEGER NOT NULL REFERENCES phase5_incidents(id) ON DELETE CASCADE,
      risk_score REAL NOT NULL,
      confidence REAL NOT NULL,
      priority TEXT NOT NULL,
      summary TEXT NOT NULL,
      rationale TEXT NOT NULL,
      missing_evidence_json TEXT NOT NULL DEFAULT '[]',
      recommendations_json TEXT NOT NULL DEFAULT '[]',
      alternative_recommendations_json TEXT NOT NULL DEFAULT '[]',
      mitre_techniques_json TEXT NOT NULL DEFAULT '[]',
      is_deterministic INTEGER NOT NULL DEFAULT 1,
      llm_used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS phase5_response_executions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      execution_uid TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      incident_id INTEGER NOT NULL REFERENCES phase5_incidents(id) ON DELETE CASCADE,
      action_type TEXT NOT NULL,
      risk_level TEXT NOT NULL DEFAULT 'HIGH',
      target_ref TEXT NOT NULL,
      parameters_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
      simulated INTEGER NOT NULL DEFAULT 1,
      requires_approval INTEGER NOT NULL DEFAULT 1,
      validation_status TEXT NOT NULL DEFAULT 'validated',
      requested_by TEXT NOT NULL,
      approved_by TEXT,
      rejected_by TEXT,
      rejection_reason TEXT,
      before_state_json TEXT NOT NULL DEFAULT '{}',
      after_state_json TEXT NOT NULL DEFAULT '{}',
      state_diff_json TEXT NOT NULL DEFAULT '[]',
      timeline_json TEXT NOT NULL DEFAULT '[]',
      related_alert_uids_json TEXT NOT NULL DEFAULT '[]',
      playbook_run_uid TEXT,
      error_message TEXT,
      outcome_message TEXT,
      requested_at TEXT NOT NULL,
      decided_at TEXT,
      executed_at TEXT,
      rolled_back_at TEXT
    );

    CREATE TABLE IF NOT EXISTS soar_sandbox_controls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      control_uid TEXT NOT NULL UNIQUE,
      execution_uid TEXT NOT NULL,
      control_type TEXT NOT NULL,
      target_ref TEXT NOT NULL,
      node_id INTEGER REFERENCES network_nodes(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      rolled_back_at TEXT
    );

    CREATE TABLE IF NOT EXISTS soar_playbooks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      playbook_uid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_event_type TEXT NOT NULL DEFAULT 'detection',
      conditions_json TEXT NOT NULL DEFAULT '{}',
      steps_json TEXT NOT NULL DEFAULT '[]',
      require_approval INTEGER NOT NULL DEFAULT 1,
      auto_rollback_on_failure INTEGER NOT NULL DEFAULT 1,
      runs_count INTEGER NOT NULL DEFAULT 0,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS soar_playbook_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_uid TEXT NOT NULL UNIQUE,
      playbook_uid TEXT NOT NULL,
      playbook_name TEXT NOT NULL,
      trigger_event_uid TEXT,
      incident_id INTEGER REFERENCES phase5_incidents(id) ON DELETE CASCADE,
      detection_uid TEXT,
      target_node_code TEXT,
      status TEXT NOT NULL DEFAULT 'AWAITING_APPROVAL',
      step_results_json TEXT NOT NULL DEFAULT '[]',
      execution_uids_json TEXT NOT NULL DEFAULT '[]',
      started_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS phase5_audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_uid TEXT NOT NULL UNIQUE,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      object_type TEXT NOT NULL,
      object_id TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT 'success',
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `);
    // Idempotent column migrations when opening an existing persistent SQLite DB
    const ensureCols = [
        ["simulation_scenarios", "difficulty_level", "TEXT NOT NULL DEFAULT 'intermediate'"],
        ["simulation_scenarios", "initial_state_json", "TEXT NOT NULL DEFAULT '{}'"],
        ["simulation_scenarios", "affected_assets_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["simulation_scenarios", "detection_opportunities_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["simulation_scenarios", "response_opportunities_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["simulation_scenarios", "success_criteria_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["simulation_scenarios", "failure_criteria_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["simulation_sessions", "speed_multiplier", "REAL NOT NULL DEFAULT 1.0"],
        ["simulation_sessions", "evaluation_report_json", "TEXT"],
        ["threat_detections", "destination_node_id", "INTEGER REFERENCES network_nodes(id)"],
        ["threat_detections", "source_ip", "TEXT"],
        ["threat_detections", "destination_ip", "TEXT"],
        ["threat_detections", "destination_port", "INTEGER"],
        ["threat_detections", "protocol", "TEXT"],
        ["threat_detections", "last_seen_at", "TEXT"],
        ["threat_detections", "risk_score", "REAL NOT NULL DEFAULT 50.0"],
        ["threat_detections", "risk_breakdown_json", "TEXT NOT NULL DEFAULT '{}'"],
        ["threat_detections", "rule_uid", "TEXT"],
        ["threat_detections", "rule_name", "TEXT"],
        ["threat_detections", "rule_type", "TEXT"],
        ["threat_detections", "matched_rules_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["threat_detections", "evidence_json", "TEXT NOT NULL DEFAULT '{}'"],
        ["threat_detections", "recommended_investigation", "TEXT NOT NULL DEFAULT ''"],
        ["threat_detections", "alert_status", "TEXT NOT NULL DEFAULT 'open'"],
        ["threat_detections", "acknowledged_by", "TEXT"],
        ["threat_detections", "acknowledged_at", "TEXT"],
        ["threat_detections", "acknowledgement_note", "TEXT"],
        ["threat_detections", "suppressed_count", "INTEGER NOT NULL DEFAULT 0"],
        ["threat_detections", "originating_event_uid", "TEXT"],
        ["phase5_response_executions", "requires_approval", "INTEGER NOT NULL DEFAULT 1"],
        ["phase5_response_executions", "validation_status", "TEXT NOT NULL DEFAULT 'validated'"],
        ["phase5_response_executions", "state_diff_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["phase5_response_executions", "timeline_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["phase5_response_executions", "related_alert_uids_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["phase5_response_executions", "playbook_run_uid", "TEXT"],
        ["phase5_response_executions", "error_message", "TEXT"],
    ];
    for (const [table, col, colDef] of ensureCols) {
        const info = db.prepare(`PRAGMA table_info(${table})`).all();
        if (!info.some((c) => c.name === col)) {
            db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colDef};`);
        }
    }
    db.exec(`
    CREATE INDEX IF NOT EXISTS idx_det_status ON threat_detections(alert_status);
    CREATE INDEX IF NOT EXISTS idx_det_rule ON threat_detections(rule_uid);
  `);
}
