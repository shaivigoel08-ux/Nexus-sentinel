import type { SqliteDb } from "../db/sqlite.js";
import { type buildAnalyticsOverview } from "./dashboardAndAnalytics.js";
export declare function toCsv(headers: string[], rows: Array<Array<unknown>>): string;
export interface PdfSection {
    heading: string;
    lines: string[];
}
/**
 * Pure TypeScript PDF 1.4 generator with proper xref byte offsets, multi-page layout,
 * Helvetica / Helvetica-Bold fonts, and zero external native dependencies.
 */
export declare function buildPdfDocument(opts: {
    title: string;
    subtitle: string;
    meta: string[];
    sections: PdfSection[];
}): Buffer;
export declare function listReportableIncidents(db: SqliteDb): {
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
}[];
export declare function buildIncidentReport(db: SqliteDb, idOrUid: string): {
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
    incident_chronology: {
        timestamp: string;
        source: string;
        event: string;
        actor: string;
        detail: string;
    }[];
    affected_assets: Record<string, unknown>[];
    evidence: {
        detections: {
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
        }[];
        ioc_correlations: {
            correlation_uid: string;
            indicator_uid: string | null;
            match_type: string;
            matched_field: string | null;
            matched_value: string | null;
            correlation_score: number;
        }[];
    };
    attack_classification: {
        threat_category: string | null;
        severity: string;
        risk_score: number;
        source_type: string;
        scenario_tag: string | null;
        mitre_techniques: {
            technique_id: string;
            name: string;
            tactic: string;
            evidence_basis: string;
        }[];
        matched_rules: {
            rule_uid: string;
            rule_name: string;
            rule_type: string;
            severity: string;
        }[];
    };
    business_impact_assessment: {
        impact_level: string;
        primary_asset_criticality: number;
        primary_zone: string;
        prohibited_links_on_asset: number;
        reachable_critical_databases: {
            target_code: string;
            target_name: string;
            min_hops: number;
            sample_path: string[];
        }[];
        rationale: string;
    };
    actions_performed: {
        source: string;
        ref: string;
        action_type: string;
        target: string;
        status: string;
        actor: string;
        timestamp: string;
        detail: string;
        state_diff: Array<Record<string, unknown>>;
    }[];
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
    recommendations: {
        title: string;
        action_type: string;
        rationale: string;
        expected_impact: string;
        priority: number;
        approval_status: string;
    }[];
};
export declare function incidentReportToCsv(report: ReturnType<typeof buildIncidentReport>): string;
export declare function incidentReportToPdf(report: ReturnType<typeof buildIncidentReport>): Buffer;
export declare function analyticsOverviewToCsv(data: ReturnType<typeof buildAnalyticsOverview>): string;
export declare function analyticsOverviewToPdf(data: ReturnType<typeof buildAnalyticsOverview>): Buffer;
export declare function buildComparisonReport(db: SqliteDb, opts: {
    mode: "runs" | "periods";
    runA?: number;
    runB?: number;
    hours?: number;
}): {
    mode: string;
    run_a: {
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
    };
    run_b: {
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
    };
    metrics: {
        metric: string;
        label_a: string | number;
        label_b: string | number;
        delta: number | null;
    }[];
    generated_at: string;
    data_provenance: string;
    hours?: undefined;
    current_period?: undefined;
    prior_period?: undefined;
} | {
    mode: string;
    hours: number;
    current_period: {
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
    };
    prior_period: {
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
    };
    metrics: {
        metric: string;
        label_a: number;
        label_b: number;
        delta: number;
        pct_change: number | null;
    }[];
    generated_at: string;
    data_provenance: string;
    run_a?: undefined;
    run_b?: undefined;
};
