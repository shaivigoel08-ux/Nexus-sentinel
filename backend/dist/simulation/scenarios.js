import { auditLog } from "../services/audit.js";
import { CAMPAIGN_DEFINITIONS } from "../telemetry/generator.js";
import { AppHttpError } from "../types.js";
import { parseJsonSafe, sanitizeText, utcNowIso, verifyAnalystToken } from "../utils/security.js";
export const BUILTIN_SCENARIOS = {
    network_recon: {
        name: "Network Reconnaissance Simulation",
        description: "Simulated perimeter scanning and cross-zone service discovery probes across ingress firewalls and cloud nodes.",
        difficulty_level: "beginner",
        expected_category: "Unexpected connection patterns",
        default_target: "NS-GW-001",
        scenario_type: "multi_stage_campaign",
        intensity: 1.4,
        max_events: 16,
        initial_state: {
            entry_zone: "perimeter",
            baseline_health: "healthy",
            monitoring_mode: "standard",
            preconditions: "External perimeter gateway open on standard ingress TLS ports.",
        },
        stages: [
            {
                stage_id: "recon_port_sweep",
                tick_offset: 1,
                title: "Ingress Edge Sweep",
                vector: "network_flood",
                target_code: "NS-GW-001",
                category: "Unexpected connection patterns",
                severity: "MEDIUM",
                mitre_technique: "T1046 Network Service Discovery",
                detection_opportunity: "High connection frequency spike detected on edge gateway NS-GW-001.",
                defensive_opportunity: "Elevate telemetry sampling on perimeter gateways and validate block rules.",
            },
            {
                stage_id: "recon_cloud_enum",
                tick_offset: 2,
                title: "Cloud Fabric Service Mapping",
                vector: "packet_loss_anomaly",
                target_code: "NS-CLD-001",
                category: "Anomalous network behavior",
                severity: "MEDIUM",
                mitre_technique: "T1018 Remote System Discovery",
                detection_opportunity: "Elevated failed connections against unexposed internal ports.",
                defensive_opportunity: "Enforce segmentation restriction on anomalous cloud ingress probes.",
            },
        ],
        affected_assets: ["NS-GW-001", "NS-CLD-001"],
        detection_opportunities: [
            "Connection rate z-score spike > +3.0 on perimeter gateways.",
            "Failed connection ratio anomaly across adjacent cloud pods.",
        ],
        response_opportunities: [
            "Elevate monitoring on NS-GW-001 without service downtime.",
            "Restrict suspicious legacy cross-zone connections in Digital Twin.",
        ],
        success_criteria: [
            "Detect reconnaissance anomaly within 2 simulation ticks.",
            "Elevate monitoring or triage incident before transition to credential harvesting.",
        ],
        failure_criteria: [
            "Reconnaissance traffic proceeds unmitigated past 4 ticks.",
        ],
        ioc_observables: { destination_ip: "192.0.2.88" },
    },
    suspicious_auth: {
        name: "Suspicious Authentication Activity",
        description: "Simulated anomalous off-hours login attempts and token replay bursts originating from a workforce endpoint toward identity compute.",
        difficulty_level: "beginner",
        expected_category: "Suspicious authentication activity",
        default_target: "NS-EPT-002",
        scenario_type: "multi_stage_campaign",
        intensity: 1.5,
        max_events: 16,
        initial_state: {
            entry_zone: "workforce",
            baseline_health: "healthy",
            monitoring_mode: "standard",
            preconditions: "Corporate workstation authenticates normally against core compute servers.",
        },
        stages: [
            {
                stage_id: "auth_token_anomaly",
                tick_offset: 1,
                title: "Off-Hours Authentication Surge",
                vector: "credential_storm",
                target_code: "NS-EPT-002",
                category: "Suspicious authentication activity",
                severity: "MEDIUM",
                mitre_technique: "T1078 Valid Accounts",
                detection_opportunity: "Auth failure ratio exceeds endpoint conditioned Mahalanobis threshold.",
                defensive_opportunity: "Review endpoint telemetry and increase monitoring on NS-EPT-002.",
            },
            {
                stage_id: "auth_server_verify",
                tick_offset: 2,
                title: "Core Auth Broker Replay Attempt",
                vector: "credential_storm",
                target_code: "NS-SRV-002",
                category: "Suspicious authentication activity",
                severity: "HIGH",
                mitre_technique: "T1550 Use Alternate Authentication Material",
                detection_opportunity: "Correlated auth anomalies across endpoint and core server peers.",
                defensive_opportunity: "Contain NS-EPT-002 or suspend simulated synthetic session.",
            },
        ],
        affected_assets: ["NS-EPT-002", "NS-SRV-002"],
        detection_opportunities: [
            "Conditioned endpoint auth_failures divergence flagged by Phase 4/5 ML.",
            "AI Investigation links endpoint event to upstream auth server.",
        ],
        response_opportunities: [
            "Run disable_account or elevate monitoring on NS-EPT-002.",
            "Approve simulated containment if failures escalate to HIGH.",
        ],
        success_criteria: [
            "Flag suspicious authentication event and correlate affected server.",
            "Contain or place elevated monitoring on origin workstation.",
        ],
        failure_criteria: [
            "Repeated HIGH severity authentication bursts remain open with zero analyst action.",
        ],
        ioc_observables: { destination_ip: "198.51.100.42" },
    },
    brute_force: {
        name: "Brute-Force Detection Simulation",
        description: "Simulated high-velocity automated credential guessing storm directed at core authentication services.",
        difficulty_level: "intermediate",
        expected_category: "Suspicious authentication activity",
        default_target: "NS-SRV-003",
        scenario_type: "multi_stage_campaign",
        intensity: 1.8,
        max_events: 20,
        initial_state: {
            entry_zone: "core-services",
            baseline_health: "healthy",
            monitoring_mode: "standard",
            preconditions: "Core server NS-SRV-003 exposes synthetic SSH/HTTPS login interfaces.",
        },
        stages: [
            {
                stage_id: "bf_spray_start",
                tick_offset: 1,
                title: "Password Spray Wave",
                vector: "credential_storm",
                target_code: "NS-SRV-003",
                category: "Suspicious authentication activity",
                severity: "HIGH",
                mitre_technique: "T1110.003 Password Spraying",
                detection_opportunity: "Rapid spike in failed auth and failed TCP connections.",
                defensive_opportunity: "Quarantine source target or isolate NS-SRV-003.",
            },
            {
                stage_id: "bf_dictionary_burst",
                tick_offset: 2,
                title: "Dictionary Exhaustion Storm",
                vector: "credential_storm",
                target_code: "NS-SRV-004",
                category: "Suspicious authentication activity",
                severity: "CRITICAL",
                mitre_technique: "T1110 Brute Force",
                detection_opportunity: "Platt calibrated probability > 0.90 and IOC correlation match.",
                defensive_opportunity: "Isolate compromised node and block attacking synthetic IOC.",
            },
        ],
        affected_assets: ["NS-SRV-003", "NS-SRV-004"],
        detection_opportunities: [
            "Direct conditional residual on auth_failures and failed_connections.",
            "Active synthetic IOC match on C2 IP 198.51.100.42.",
        ],
        response_opportunities: [
            "Approve simulated isolation on affected server within 2 ticks.",
            "Block matching synthetic indicator via Response Orchestrator.",
        ],
        success_criteria: [
            "Detect CRITICAL brute-force alert and contain targeted node.",
        ],
        failure_criteria: [
            "Targeted server remains uncontained past tick 3 with critical incidents.",
        ],
        ioc_observables: { destination_ip: "198.51.100.42" },
    },
    malware_behavior: {
        name: "Malware Behaviour Simulation",
        description: "Simulated synthetic implant execution with persistent CPU hijacking and periodic C2 DNS/HTTP beacons.",
        difficulty_level: "intermediate",
        expected_category: "Abnormal resource utilization",
        default_target: "NS-EPT-014",
        scenario_type: "multi_stage_campaign",
        intensity: 1.7,
        max_events: 20,
        initial_state: {
            entry_zone: "workforce",
            baseline_health: "healthy",
            monitoring_mode: "standard",
            preconditions: "Managed endpoint NS-EPT-014 operating inside Workforce Ring.",
        },
        stages: [
            {
                stage_id: "malware_drop_compute",
                tick_offset: 1,
                title: "Payload Compute Anomaly",
                vector: "resource_hijack",
                target_code: "NS-EPT-014",
                category: "Abnormal resource utilization",
                severity: "HIGH",
                mitre_technique: "T1496 Resource Hijacking",
                detection_opportunity: "Sustained CPU & memory spike above workstation conditioned baseline.",
                defensive_opportunity: "Quarantine infected workstation in 3D Digital Twin.",
            },
            {
                stage_id: "malware_c2_beacon",
                tick_offset: 2,
                title: "Periodic C2 Beacon Traffic",
                vector: "exfiltration_surge",
                target_code: "NS-EPT-014",
                category: "Unusual data transfer",
                severity: "HIGH",
                mitre_technique: "T1071 Application Layer Protocol",
                detection_opportunity: "Beacon domain pool-sim.nexus.invalid matches active Threat Intel IOC.",
                defensive_opportunity: "Isolate NS-EPT-014 and denylist beacon domain.",
            },
        ],
        affected_assets: ["NS-EPT-014"],
        detection_opportunities: [
            "CPU + Memory co-movement flagged by Mahalanobis model.",
            "Direct IOC match against seeded domain pool-sim.nexus.invalid.",
        ],
        response_opportunities: [
            "Quarantine asset NS-EPT-014 (renders hex cage in 3D Digital Twin).",
            "Block C2 domain in Threat Intel response workflow.",
        ],
        success_criteria: [
            "Quarantine or isolate NS-EPT-014 before multi-hop C2 exfiltration persists.",
        ],
        failure_criteria: [
            "Malware C2 beacon stage continues unblocked after detection.",
        ],
        ioc_observables: { domain: "pool-sim.nexus.invalid" },
    },
    lateral_movement: {
        name: "Lateral Movement Simulation",
        description: "Simulated adversary pivoting across zones from Cloud Fabric through Core Services violating segmentation boundaries.",
        difficulty_level: "advanced",
        expected_category: "Unexpected connection patterns",
        default_target: "NS-CLD-002",
        scenario_type: "multi_stage_campaign",
        intensity: 1.8,
        max_events: 24,
        initial_state: {
            entry_zone: "cloud-fabric",
            baseline_health: "healthy",
            monitoring_mode: "standard",
            preconditions: "Cloud pod NS-CLD-002 maintains east-west mesh connectivity into core servers.",
        },
        stages: [
            {
                stage_id: "lat_cloud_foothold",
                tick_offset: 1,
                title: "Cloud Ingress Compromise",
                vector: "resource_hijack",
                target_code: "NS-CLD-002",
                category: "Abnormal resource utilization",
                severity: "HIGH",
                mitre_technique: "T1021 Remote Services",
                detection_opportunity: "Cloud pod anomaly in CPU and socket fan-out.",
                defensive_opportunity: "Inspect Digital Twin paths from NS-CLD-002 toward Data Vault.",
            },
            {
                stage_id: "lat_east_west_hop",
                tick_offset: 2,
                title: "Core Service Lateral Pivot",
                vector: "credential_storm",
                target_code: "NS-SRV-002",
                category: "Suspicious authentication activity",
                severity: "HIGH",
                mitre_technique: "T1021 Lateral Movement",
                detection_opportunity: "Cross-tier authentication failures following cloud alert.",
                defensive_opportunity: "Block transitional connection or isolate pivot server NS-SRV-002.",
            },
            {
                stage_id: "lat_vault_probing",
                tick_offset: 3,
                title: "Data Vault Direct Probe",
                vector: "network_flood",
                target_code: "NS-DB-001",
                category: "Unexpected connection patterns",
                severity: "CRITICAL",
                mitre_technique: "T1041 Lateral Data Staging",
                detection_opportunity: "Core-to-Vault anomalous flood toward restricted database tier.",
                defensive_opportunity: "Verify Data Vault isolation via Reachability Trace.",
            },
        ],
        affected_assets: ["NS-CLD-002", "NS-SRV-002", "NS-DB-001"],
        detection_opportunities: [
            "Peer-alert correlation across connected cloud -> server -> database path.",
            "Blast-radius path trace surfaced inside NEXUS AI Intelligence.",
        ],
        response_opportunities: [
            "Contain pivot host NS-CLD-002 or NS-SRV-002 prior to stage 3.",
            "Verify unreachable Data Vault path after containment.",
        ],
        success_criteria: [
            "Interrupt lateral path before Data Vault NS-DB-001 reaches compromised status.",
        ],
        failure_criteria: [
            "Data Vault target receives unmitigated CRITICAL lateral events.",
        ],
        ioc_observables: { destination_ip: "198.51.100.42", domain: "c2-sim.nexus.invalid" },
    },
    data_exfiltration: {
        name: "Data Exfiltration Simulation",
        description: "Simulated unauthorized high-volume outbound transfer from core storage toward synthetic external drop infrastructure.",
        difficulty_level: "advanced",
        expected_category: "Unusual data transfer",
        default_target: "NS-CLD-003",
        scenario_type: "multi_stage_campaign",
        intensity: 1.9,
        max_events: 20,
        initial_state: {
            entry_zone: "data-vault",
            baseline_health: "healthy",
            monitoring_mode: "standard",
            preconditions: "Database NS-DB-002 and proxy cloud pod NS-CLD-003 active on high-bandwidth links.",
        },
        stages: [
            {
                stage_id: "exfil_staging",
                tick_offset: 1,
                title: "Vault Archive Collection",
                vector: "resource_hijack",
                target_code: "NS-DB-002",
                category: "Abnormal resource utilization",
                severity: "HIGH",
                mitre_technique: "T1560 Archive Collected Data",
                detection_opportunity: "Database compute compression signature spike.",
                defensive_opportunity: "Elevate monitoring on NS-DB-002 and inspect outbound peers.",
            },
            {
                stage_id: "exfil_egress_burst",
                tick_offset: 2,
                title: "Sustained Outbound Egress Surge",
                vector: "exfiltration_surge",
                target_code: "NS-CLD-003",
                category: "Unusual data transfer",
                severity: "CRITICAL",
                mitre_technique: "T1041 Exfiltration Over C2 Channel",
                detection_opportunity: "bytes_out_ratio > 0.85 and match on exfil-drop.nexus.invalid.",
                defensive_opportunity: "Isolate egress proxy NS-CLD-003 and block 203.0.113.77.",
            },
        ],
        affected_assets: ["NS-DB-002", "NS-CLD-003"],
        detection_opportunities: [
            "Asymmetric outbound byte ratio flagged in Telemetry & ML Explainability.",
            "Direct Threat Intel match on IOC 203.0.113.77 and exfil-drop.nexus.invalid.",
        ],
        response_opportunities: [
            "Approve simulated isolation on NS-CLD-003 and block IOC indicator.",
        ],
        success_criteria: [
            "Identify exfiltration indicator match and isolate egress host.",
        ],
        failure_criteria: [
            "CRITICAL exfiltration waves persist beyond 3 ticks uncontained.",
        ],
        ioc_observables: { destination_ip: "203.0.113.77", domain: "exfil-drop.nexus.invalid" },
    },
    privilege_escalation: {
        name: "Privilege Escalation Simulation",
        description: "Simulated transition from standard workforce endpoint credentials to administrative server privileges.",
        difficulty_level: "advanced",
        expected_category: "Suspicious authentication activity",
        default_target: "NS-EPT-005",
        scenario_type: "multi_stage_campaign",
        intensity: 1.75,
        max_events: 20,
        initial_state: {
            entry_zone: "workforce",
            baseline_health: "healthy",
            monitoring_mode: "standard",
            preconditions: "Workstation NS-EPT-005 has constrained role access; legacy policy path monitored.",
        },
        stages: [
            {
                stage_id: "privesc_token_abuse",
                tick_offset: 1,
                title: "Local Credential Manipulation",
                vector: "credential_storm",
                target_code: "NS-EPT-005",
                category: "Suspicious authentication activity",
                severity: "HIGH",
                mitre_technique: "T1068 Exploitation for Privilege Escalation",
                detection_opportunity: "Authentication failure bursts paired with anomalous endpoint frequency.",
                defensive_opportunity: "Quarantine endpoint and investigate privilege escalation evidence.",
            },
            {
                stage_id: "privesc_admin_pivot",
                tick_offset: 2,
                title: "Privileged Server Takeover",
                vector: "resource_hijack",
                target_code: "NS-SRV-005",
                category: "Abnormal resource utilization",
                severity: "CRITICAL",
                mitre_technique: "T1078.003 Local/Privileged Accounts",
                detection_opportunity: "Critical core server execution spike immediately after endpoint alert.",
                defensive_opportunity: "Isolate NS-SRV-005 and validate access containment.",
            },
        ],
        affected_assets: ["NS-EPT-005", "NS-SRV-005"],
        detection_opportunities: [
            "Chronological link from Workforce endpoint to Core Server detected.",
            "MITRE ATT&CK mapping identifies Credential Access & Lateral Services.",
        ],
        response_opportunities: [
            "Quarantine origin endpoint and isolate escalated target server.",
        ],
        success_criteria: [
            "Contain compromised asset and verify unified incident transition.",
        ],
        failure_criteria: [
            "Privileged server NS-SRV-005 remains compromised without containment.",
        ],
        ioc_observables: { destination_ip: "198.51.100.42" },
    },
    ransomware_behavior: {
        name: "Ransomware Behaviour Simulation",
        description: "Simulated aggressive file encryption compute saturation, rapid east-west worm spreading, and mass telemetry disruption.",
        difficulty_level: "expert",
        expected_category: "Abnormal resource utilization",
        default_target: "NS-SRV-006",
        scenario_type: "multi_stage_campaign",
        intensity: 2.1,
        max_events: 28,
        initial_state: {
            entry_zone: "core-services",
            baseline_health: "healthy",
            monitoring_mode: "standard",
            preconditions: "Core server cluster handling normal application workload.",
        },
        stages: [
            {
                stage_id: "ransom_payload_exec",
                tick_offset: 1,
                title: "Encryption Payload Execution",
                vector: "resource_hijack",
                target_code: "NS-SRV-006",
                category: "Abnormal resource utilization",
                severity: "HIGH",
                mitre_technique: "T1486 Data Encrypted for Impact",
                detection_opportunity: "Extreme CPU/Memory encryption footprint on server tier.",
                defensive_opportunity: "Immediate simulated quarantine of patient-zero host NS-SRV-006.",
            },
            {
                stage_id: "ransom_worm_flood",
                tick_offset: 2,
                title: "East-West SMB/Mesh Spread",
                vector: "network_flood",
                target_code: "NS-SRV-007",
                category: "Unexpected connection patterns",
                severity: "CRITICAL",
                mitre_technique: "T1570 Lateral Tool Transfer",
                detection_opportunity: "Connection flood hitting peer compute and database links.",
                defensive_opportunity: "Isolate secondary server NS-SRV-007 to protect Data Vault.",
            },
            {
                stage_id: "ransom_db_impact",
                tick_offset: 3,
                title: "Database Service Disruption",
                vector: "packet_loss_anomaly",
                target_code: "NS-DB-003",
                category: "Anomalous network behavior",
                severity: "CRITICAL",
                mitre_technique: "T1489 Service Stop",
                detection_opportunity: "Severe packet loss & connection failures reaching database vault.",
                defensive_opportunity: "Execute emergency isolation before database impact completes.",
            },
        ],
        affected_assets: ["NS-SRV-006", "NS-SRV-007", "NS-DB-003"],
        detection_opportunities: [
            "Multi-vector resource + flood + packet-loss cascade triggers CRITICAL ML score.",
            "Live 3D Digital Twin renders cascading crimson attack paths.",
        ],
        response_opportunities: [
            "Contain patient zero within 1-2 ticks to halt worm spread simulation.",
            "Recover isolated services after remediation review.",
        ],
        success_criteria: [
            "Isolate patient-zero host before Data Vault NS-DB-003 is impacted.",
        ],
        failure_criteria: [
            "Propagation reaches Data Vault NS-DB-003 with zero containment actions.",
        ],
        ioc_observables: { destination_ip: "203.0.113.77", domain: "c2-sim.nexus.invalid" },
    },
    insider_threat: {
        name: "Insider Threat Simulation",
        description: "Simulated privileged user abusing authorized workstation credentials to access restricted database records over legacy direct links and stage exfiltration.",
        difficulty_level: "intermediate",
        expected_category: "Unusual data transfer",
        default_target: "NS-EPT-001",
        scenario_type: "multi_stage_campaign",
        intensity: 1.65,
        max_events: 20,
        initial_state: {
            entry_zone: "workforce",
            baseline_health: "healthy",
            monitoring_mode: "elevated",
            preconditions: "Legacy exception path connects NS-EPT-001 toward Data Vault tier.",
        },
        stages: [
            {
                stage_id: "insider_legacy_probe",
                tick_offset: 1,
                title: "Unauthorized Database Query Via Legacy Path",
                vector: "credential_storm",
                target_code: "NS-EPT-001",
                category: "Suspicious authentication activity",
                severity: "MEDIUM",
                mitre_technique: "T1078 Valid Accounts",
                detection_opportunity: "Segmentation policy violation flagged alongside auth anomaly.",
                defensive_opportunity: "Remediate legacy connection in Digital Twin Segmentation tab.",
            },
            {
                stage_id: "insider_egress_drop",
                tick_offset: 2,
                title: "External Drop Egress Spike",
                vector: "exfiltration_surge",
                target_code: "NS-EPT-001",
                category: "Unusual data transfer",
                severity: "CRITICAL",
                mitre_technique: "T1048 Exfiltration Over Alternative Protocol",
                detection_opportunity: "Outbound transfer ratio spike matching exfil-drop.nexus.invalid.",
                defensive_opportunity: "Isolate NS-EPT-001 and suspend simulated insider account.",
            },
        ],
        affected_assets: ["NS-EPT-001", "NS-DB-001"],
        detection_opportunities: [
            "Policy violation combined with high outbound byte ratio.",
        ],
        response_opportunities: [
            "Block legacy segmentation connection + isolate NS-EPT-001.",
        ],
        success_criteria: [
            "Block legacy policy path or isolate insider endpoint prior to sustained exfiltration.",
        ],
        failure_criteria: [
            "Critical exfiltration continues with active legacy path unblocked.",
        ],
        ioc_observables: { destination_ip: "203.0.113.77", domain: "exfil-drop.nexus.invalid" },
    },
    multi_stage_apt_campaign: {
        name: "Multi-Stage Advanced Persistent Threat Simulation",
        description: "End-to-end adversary kill chain: perimeter reconnaissance, credential harvest, cloud-to-core lateral movement, and Data Vault exfiltration.",
        difficulty_level: "expert",
        expected_category: "Multi-stage campaign (vault_exfiltration)",
        default_target: "NS-GW-002",
        scenario_type: "multi_stage_campaign",
        intensity: 1.9,
        max_events: 32,
        initial_state: {
            entry_zone: "perimeter",
            baseline_health: "healthy",
            monitoring_mode: "standard",
            preconditions: "Full enterprise 128-node topology online with baseline normal traffic.",
        },
        stages: [
            {
                stage_id: "apt_recon",
                tick_offset: 1,
                title: "Stage 1 · External Reconnaissance",
                vector: "network_flood",
                target_code: "NS-GW-002",
                category: "Unexpected connection patterns",
                severity: "MEDIUM",
                mitre_technique: "T1595 Active Scanning",
                detection_opportunity: "Perimeter connection burst anomaly on NS-GW-002.",
                defensive_opportunity: "Elevate monitoring across DMZ perimeter gateways.",
            },
            {
                stage_id: "apt_cred_harvest",
                tick_offset: 2,
                title: "Stage 2 · Credential Compromise",
                vector: "credential_storm",
                target_code: "NS-CLD-004",
                category: "Suspicious authentication activity",
                severity: "HIGH",
                mitre_technique: "T1110 Brute Force",
                detection_opportunity: "Credential storm and synthetic C2 IOC beacon correlation.",
                defensive_opportunity: "Quarantine cloud pod NS-CLD-004.",
            },
            {
                stage_id: "apt_lateral_core",
                tick_offset: 3,
                title: "Stage 3 · Core Compute Lateral Pivot",
                vector: "resource_hijack",
                target_code: "NS-SRV-008",
                category: "Abnormal resource utilization",
                severity: "HIGH",
                mitre_technique: "T1021 Remote Services",
                detection_opportunity: "Implant compute hijack detected on Core Compute server.",
                defensive_opportunity: "Isolate NS-SRV-008 before Data Vault access occurs.",
            },
            {
                stage_id: "apt_vault_exfil",
                tick_offset: 4,
                title: "Stage 4 · Data Vault Exfiltration",
                vector: "exfiltration_surge",
                target_code: "NS-DB-001",
                category: "Unusual data transfer",
                severity: "CRITICAL",
                mitre_technique: "T1041 Exfiltration Over C2 Channel",
                detection_opportunity: "CRITICAL outbound transfer spike on restricted DB tier.",
                defensive_opportunity: "Isolate database / revoke active connections immediately.",
            },
        ],
        affected_assets: ["NS-GW-002", "NS-CLD-004", "NS-SRV-008", "NS-DB-001"],
        detection_opportunities: [
            "Full kill-chain progression captured across 3D Digital Twin attack paths and NEXUS AI Intelligence.",
            "Platt calibrated probability + MITRE multi-stage chaining.",
        ],
        response_opportunities: [
            "Break kill chain at Stage 2 or Stage 3 via simulated quarantine/isolation.",
            "Export final evaluation & Phase 5 incident report.",
        ],
        success_criteria: [
            "Detect multi-stage intrusion across early kill-chain stages.",
            "Contain compromised foothold before Stage 4 reaches NS-DB-001.",
        ],
        failure_criteria: [
            "Stage 4 Data Vault exfiltration completes without containment on any pivot node.",
        ],
        ioc_observables: { destination_ip: "198.51.100.42", domain: "c2-sim.nexus.invalid" },
    },
    // Backwards-compatible baseline single-vector scenarios preserved for existing workflows
    credential_storm: {
        name: "Credential Storm",
        description: "Synthetic burst of authentication failures and failed connections from a target node.",
        difficulty_level: "beginner",
        expected_category: "Suspicious authentication activity",
        default_target: "NS-SRV-003",
        scenario_type: "single_vector",
        intensity: 1.6,
        max_events: 20,
        initial_state: { entry_zone: "core-services", baseline_health: "healthy", monitoring_mode: "standard", preconditions: "Standard server auth baseline." },
        stages: [{ stage_id: "cred_burst", tick_offset: 1, title: "Credential Failure Storm", vector: "credential_storm", target_code: "NS-SRV-003", category: "Suspicious authentication activity", severity: "HIGH", mitre_technique: "T1110", detection_opportunity: "auth_failures spike", defensive_opportunity: "Isolate node" }],
        affected_assets: ["NS-SRV-003"],
        detection_opportunities: ["Elevated auth_failures and failed_connections z-score."],
        response_opportunities: ["Approve simulated containment or elevate monitoring."],
        success_criteria: ["Detect credential storm event and create linked incident."],
        failure_criteria: ["Unmitigated HIGH alerts exceed 4 ticks."],
        ioc_observables: { destination_ip: "198.51.100.42" },
    },
    exfiltration_surge: {
        name: "Exfiltration Surge",
        description: "Synthetic spike in outbound byte volume and egress ratio.",
        difficulty_level: "intermediate",
        expected_category: "Unusual data transfer",
        default_target: "NS-CLD-002",
        scenario_type: "single_vector",
        intensity: 1.7,
        max_events: 20,
        initial_state: { entry_zone: "cloud-fabric", baseline_health: "healthy", monitoring_mode: "standard", preconditions: "Normal cloud egress baseline." },
        stages: [{ stage_id: "exfil_wave", tick_offset: 1, title: "Egress Ratio Surge", vector: "exfiltration_surge", target_code: "NS-CLD-002", category: "Unusual data transfer", severity: "CRITICAL", mitre_technique: "T1041", detection_opportunity: "bytes_out_ratio spike", defensive_opportunity: "Quarantine cloud pod" }],
        affected_assets: ["NS-CLD-002"],
        detection_opportunities: ["traffic_bytes and bytes_out_ratio residual divergence."],
        response_opportunities: ["Quarantine asset and block IOC exfil-drop.nexus.invalid."],
        success_criteria: ["Detect exfiltration anomaly and isolate target pod."],
        failure_criteria: ["Exfiltration continues uncontained past tick 3."],
        ioc_observables: { destination_ip: "203.0.113.77", domain: "exfil-drop.nexus.invalid" },
    },
    resource_hijack: {
        name: "Resource Hijack",
        description: "Synthetic abnormal CPU and memory utilization with elevated traffic.",
        difficulty_level: "beginner",
        expected_category: "Abnormal resource utilization",
        default_target: "NS-EPT-014",
        scenario_type: "single_vector",
        intensity: 1.6,
        max_events: 20,
        initial_state: { entry_zone: "workforce", baseline_health: "healthy", monitoring_mode: "standard", preconditions: "Normal workstation utilization baseline." },
        stages: [{ stage_id: "res_spike", tick_offset: 1, title: "Compute Resource Saturation", vector: "resource_hijack", target_code: "NS-EPT-014", category: "Abnormal resource utilization", severity: "HIGH", mitre_technique: "T1496", detection_opportunity: "CPU/memory saturation", defensive_opportunity: "Quarantine endpoint" }],
        affected_assets: ["NS-EPT-014"],
        detection_opportunities: ["Co-moving CPU & Memory anomaly."],
        response_opportunities: ["Quarantine affected workstation."],
        success_criteria: ["Flag compute spike and quarantine affected asset."],
        failure_criteria: ["Sustained compute exhaustion exceeds 4 ticks."],
        ioc_observables: { domain: "pool-sim.nexus.invalid" },
    },
    network_flood: {
        name: "Network Flood",
        description: "Synthetic unexpected connection frequency burst.",
        difficulty_level: "intermediate",
        expected_category: "Unexpected connection patterns",
        default_target: "NS-GW-001",
        scenario_type: "single_vector",
        intensity: 1.7,
        max_events: 20,
        initial_state: { entry_zone: "perimeter", baseline_health: "healthy", monitoring_mode: "standard", preconditions: "Edge gateway active." },
        stages: [{ stage_id: "flood_burst", tick_offset: 1, title: "Connection Rate Flood", vector: "network_flood", target_code: "NS-GW-001", category: "Unexpected connection patterns", severity: "HIGH", mitre_technique: "T1498", detection_opportunity: "connection_frequency spike", defensive_opportunity: "Block/restrict noisy link" }],
        affected_assets: ["NS-GW-001"],
        detection_opportunities: ["Connection rate surge + IOC match."],
        response_opportunities: ["Elevate perimeter monitoring or restrict edge."],
        success_criteria: ["Detect flood and block offending synthetic IP."],
        failure_criteria: ["Flood persists past tick 4 without mitigation."],
        ioc_observables: { destination_ip: "192.0.2.88" },
    },
    packet_loss_anomaly: {
        name: "Packet Loss Anomaly",
        description: "Synthetic elevated packet loss and failed connection rate.",
        difficulty_level: "beginner",
        expected_category: "Anomalous network behavior",
        default_target: "NS-DB-002",
        scenario_type: "single_vector",
        intensity: 1.5,
        max_events: 20,
        initial_state: { entry_zone: "data-vault", baseline_health: "healthy", monitoring_mode: "standard", preconditions: "Healthy database storage links." },
        stages: [{ stage_id: "pkt_drop", tick_offset: 1, title: "Packet Loss Degradation", vector: "packet_loss_anomaly", target_code: "NS-DB-002", category: "Anomalous network behavior", severity: "MEDIUM", mitre_technique: "T1499", detection_opportunity: "packet_loss_pct surge", defensive_opportunity: "Inspect links & elevate monitoring" }],
        affected_assets: ["NS-DB-002"],
        detection_opportunities: ["Elevated packet_loss_pct on database node."],
        response_opportunities: ["Elevate telemetry monitoring and inspect links."],
        success_criteria: ["Detect packet loss degradation."],
        failure_criteria: ["Database degradation persists unaddressed."],
        ioc_observables: {},
    },
};
export function ensureDefaultScenarios(db) {
    const existingKeys = new Set(db.prepare("SELECT scenario_key FROM simulation_scenarios").all().map((r) => r.scenario_key));
    const now = utcNowIso();
    const ins = db.prepare(`
    INSERT INTO simulation_scenarios
    (scenario_key, name, description, scenario_type, expected_category, default_target, default_seed, intensity, tick_seconds, max_events,
     difficulty_level, initial_state_json, stages_json, affected_assets_json, detection_opportunities_json, response_opportunities_json,
     success_criteria_json, failure_criteria_json, ioc_observables_json, auto_response_enabled, is_builtin, enabled, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 42, ?, 2.0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1, 'system', ?, ?)
  `);
    const updLegacy = db.prepare(`
    UPDATE simulation_scenarios
    SET difficulty_level = ?, initial_state_json = ?, stages_json = ?, affected_assets_json = ?,
        detection_opportunities_json = ?, response_opportunities_json = ?, success_criteria_json = ?, failure_criteria_json = ?
    WHERE scenario_key = ? AND is_builtin = 1 AND (initial_state_json IS NULL OR initial_state_json = '{}' OR initial_state_json = 'null')
  `);
    for (const [key, spec] of Object.entries(BUILTIN_SCENARIOS)) {
        if (existingKeys.has(key)) {
            updLegacy.run(spec.difficulty_level, JSON.stringify(spec.initial_state), JSON.stringify(spec.stages), JSON.stringify(spec.affected_assets), JSON.stringify(spec.detection_opportunities), JSON.stringify(spec.response_opportunities), JSON.stringify(spec.success_criteria), JSON.stringify(spec.failure_criteria), key);
            continue;
        }
        ins.run(key, spec.name, spec.description, spec.scenario_type, spec.expected_category, spec.default_target, spec.intensity, spec.max_events, spec.difficulty_level, JSON.stringify(spec.initial_state), JSON.stringify(spec.stages), JSON.stringify(spec.affected_assets), JSON.stringify(spec.detection_opportunities), JSON.stringify(spec.response_opportunities), JSON.stringify(spec.success_criteria), JSON.stringify(spec.failure_criteria), JSON.stringify(spec.ioc_observables), now, now);
        existingKeys.add(key);
    }
    for (const [key, defn] of Object.entries(CAMPAIGN_DEFINITIONS)) {
        if (existingKeys.has(key))
            continue;
        ins.run(key, defn.name, defn.description, "multi_stage_campaign", `Multi-stage campaign (${defn.stages[defn.stages.length - 1].stage_id})`, "NS-DB-001", 1.8, 24, "advanced", JSON.stringify({ entry_zone: "perimeter", baseline_health: "healthy", monitoring_mode: "standard" }), JSON.stringify(defn.stages), JSON.stringify(["NS-GW-001", "NS-CLD-001", "NS-SRV-002", "NS-DB-001"]), JSON.stringify(["Multi-stage correlated ML & IOC progression"]), JSON.stringify(["Break campaign chain prior to final Data Vault stage"]), JSON.stringify(["Contain foothold prior to final stage completion"]), JSON.stringify(["Unmitigated campaign reaches final stage"]), JSON.stringify({ destination_ip: "198.51.100.42", domain: "c2-sim.nexus.invalid" }), now, now);
        existingKeys.add(key);
    }
}
export function isKnownScenario(db, key) {
    if (BUILTIN_SCENARIOS[key] || CAMPAIGN_DEFINITIONS[key])
        return true;
    const row = db.prepare("SELECT id FROM simulation_scenarios WHERE scenario_key = ? AND enabled = 1").get(key);
    return Boolean(row);
}
export function formatScenarioRow(r) {
    return {
        id: Number(r.id),
        scenario_key: String(r.scenario_key),
        key: String(r.scenario_key),
        name: String(r.name),
        description: String(r.description),
        difficulty_level: String(r.difficulty_level ?? "intermediate"),
        scenario_type: String(r.scenario_type),
        expected_category: String(r.expected_category),
        default_target: r.default_target ? String(r.default_target) : "NS-SRV-003",
        default_seed: Number(r.default_seed),
        intensity: Number(r.intensity),
        tick_seconds: Number(r.tick_seconds),
        max_events: Number(r.max_events),
        initial_state_json: parseJsonSafe(r.initial_state_json, {}),
        stages_json: parseJsonSafe(r.stages_json, []),
        affected_assets_json: parseJsonSafe(r.affected_assets_json, []),
        detection_opportunities_json: parseJsonSafe(r.detection_opportunities_json, []),
        response_opportunities_json: parseJsonSafe(r.response_opportunities_json, []),
        success_criteria_json: parseJsonSafe(r.success_criteria_json, []),
        failure_criteria_json: parseJsonSafe(r.failure_criteria_json, []),
        ioc_observables_json: parseJsonSafe(r.ioc_observables_json, {}),
        auto_response_enabled: Boolean(r.auto_response_enabled),
        is_builtin: Boolean(r.is_builtin),
        enabled: Boolean(r.enabled),
        created_by: String(r.created_by),
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
        synthetic_only: true,
        simulated_sandbox_only: true,
    };
}
export function listScenariosDb(db) {
    ensureDefaultScenarios(db);
    const rows = db
        .prepare("SELECT * FROM simulation_scenarios ORDER BY is_builtin DESC, id ASC")
        .all();
    return rows.map(formatScenarioRow);
}
export function createCustomScenario(db, settings, eventBus, payload, token) {
    const actor = verifyAnalystToken(token, settings);
    const key = sanitizeText(payload.scenario_key, 64, "scenario_key").toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(key)) {
        throw new AppHttpError(422, "scenario_key must contain lowercase letters, digits, '-' or '_'");
    }
    const dup = db.prepare("SELECT id FROM simulation_scenarios WHERE scenario_key = ?").get(key);
    if (dup)
        throw new AppHttpError(409, `Scenario '${key}' already exists`);
    const target = payload.default_target ?? "NS-SRV-003";
    const now = utcNowIso();
    const info = db
        .prepare(`INSERT INTO simulation_scenarios
       (scenario_key, name, description, difficulty_level, scenario_type, expected_category, default_target, default_seed,
        intensity, tick_seconds, max_events, initial_state_json, stages_json, affected_assets_json,
        detection_opportunities_json, response_opportunities_json, success_criteria_json, failure_criteria_json,
        ioc_observables_json, auto_response_enabled, is_builtin, enabled, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`)
        .run(key, sanitizeText(payload.name, 120, "name"), sanitizeText(payload.description ?? "", 1000, "description"), payload.difficulty_level ?? "intermediate", payload.scenario_type ?? "custom", payload.expected_category ?? "Anomalous network behavior", target, payload.default_seed ?? 42, payload.intensity ?? 1.6, payload.tick_seconds ?? 2.0, payload.max_events ?? 40, JSON.stringify(payload.initial_state_json ?? { entry_zone: "core-services", baseline_health: "healthy", monitoring_mode: "standard" }), JSON.stringify(payload.stages_json ?? []), JSON.stringify(payload.affected_assets_json ?? [target]), JSON.stringify(payload.detection_opportunities_json ?? ["ML anomaly score above threshold on synthetic target"]), JSON.stringify(payload.response_opportunities_json ?? ["Isolate or quarantine target asset upon HIGH alert"]), JSON.stringify(payload.success_criteria_json ?? ["Detect and contain anomaly before tick 4"]), JSON.stringify(payload.failure_criteria_json ?? ["Target asset remains uncontained past tick 4"]), JSON.stringify(payload.ioc_observables_json ?? {}), payload.auto_response_enabled ? 1 : 0, actor, now, now);
    auditLog(db, { actor, action: "simulation.scenario_create", targetType: "simulation_scenario", targetId: key });
    eventBus.publish({
        event_type: "simulation",
        channel: "simulation",
        source_module: "scenario_registry",
        entity_type: "simulation_scenario",
        entity_id: key,
        payload: { action: "created", scenario_key: key },
    }, db);
    const row = db.prepare("SELECT * FROM simulation_scenarios WHERE id = ?").get(Number(info.lastInsertRowid));
    return formatScenarioRow(row);
}
export function updateCustomScenario(db, settings, key, payload, token) {
    const actor = verifyAnalystToken(token, settings);
    const existing = db.prepare("SELECT * FROM simulation_scenarios WHERE scenario_key = ?").get(key);
    if (!existing)
        throw new AppHttpError(404, `Scenario '${key}' not found`);
    const now = utcNowIso();
    const nextName = payload.name !== undefined ? sanitizeText(String(payload.name), 120, "name") : String(existing.name);
    const nextDesc = payload.description !== undefined ? sanitizeText(String(payload.description), 1000, "description") : String(existing.description);
    const nextDiff = payload.difficulty_level !== undefined ? String(payload.difficulty_level) : String(existing.difficulty_level ?? "intermediate");
    const nextTarget = payload.default_target !== undefined ? String(payload.default_target) : existing.default_target;
    const nextIntensity = payload.intensity !== undefined ? Number(payload.intensity) : Number(existing.intensity);
    const nextEnabled = payload.enabled !== undefined ? (payload.enabled ? 1 : 0) : Number(existing.enabled);
    const nextStages = payload.stages_json !== undefined ? JSON.stringify(payload.stages_json) : String(existing.stages_json ?? "[]");
    const nextAffected = payload.affected_assets_json !== undefined ? JSON.stringify(payload.affected_assets_json) : String(existing.affected_assets_json ?? "[]");
    const nextDetOpp = payload.detection_opportunities_json !== undefined ? JSON.stringify(payload.detection_opportunities_json) : String(existing.detection_opportunities_json ?? "[]");
    const nextRspOpp = payload.response_opportunities_json !== undefined ? JSON.stringify(payload.response_opportunities_json) : String(existing.response_opportunities_json ?? "[]");
    const nextSuccess = payload.success_criteria_json !== undefined ? JSON.stringify(payload.success_criteria_json) : String(existing.success_criteria_json ?? "[]");
    const nextFailure = payload.failure_criteria_json !== undefined ? JSON.stringify(payload.failure_criteria_json) : String(existing.failure_criteria_json ?? "[]");
    db.prepare(`UPDATE simulation_scenarios
     SET name = ?, description = ?, difficulty_level = ?, default_target = ?, intensity = ?, enabled = ?,
         stages_json = ?, affected_assets_json = ?, detection_opportunities_json = ?,
         response_opportunities_json = ?, success_criteria_json = ?, failure_criteria_json = ?, updated_at = ?
     WHERE id = ?`).run(nextName, nextDesc, nextDiff, nextTarget, nextIntensity, nextEnabled, nextStages, nextAffected, nextDetOpp, nextRspOpp, nextSuccess, nextFailure, now, existing.id);
    auditLog(db, { actor, action: "simulation.scenario_update", targetType: "simulation_scenario", targetId: key });
    const row = db.prepare("SELECT * FROM simulation_scenarios WHERE id = ?").get(existing.id);
    return formatScenarioRow(row);
}
export function deleteCustomScenario(db, settings, key, token) {
    const actor = verifyAnalystToken(token, settings);
    const row = db.prepare("SELECT * FROM simulation_scenarios WHERE scenario_key = ?").get(key);
    if (!row)
        throw new AppHttpError(404, `Scenario '${key}' not found`);
    if (row.is_builtin)
        throw new AppHttpError(409, "Built-in simulation scenarios cannot be deleted");
    db.prepare("DELETE FROM simulation_scenarios WHERE id = ?").run(row.id);
    auditLog(db, { actor, action: "simulation.scenario_delete", targetType: "simulation_scenario", targetId: key });
}
