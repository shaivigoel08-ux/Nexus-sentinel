import type { Settings } from "../config.js";
import type { SqliteDb } from "../db/sqlite.js";
export declare const SIMULATION_NOTICE: string;
export interface AttackChainStage {
    step: number;
    stage: string;
    timestamp: string;
    source_ref: string;
    detail: string;
    confidence: number;
    status: "observed" | "inferred_exposure" | "contained" | "unexecuted";
}
export interface ActionConsequenceGuide {
    action_type: string;
    label: string;
    already_executed: boolean;
    execution_count: number;
    consequence_summary: string;
    service_impact: string;
    blast_radius_effect: string;
    reversible: boolean;
}
export declare function computeRiskAssessment(db: SqliteDb, params: {
    incidentId: number;
    nodeId: number;
    anomalyScore: number;
    severity: string;
    threatCategory: string;
    featureContributions?: Array<Record<string, unknown>>;
}): {
    risk_score: number;
    risk_category: string;
    explanation: string;
    evidence: {
        source: string;
        label: string;
        fact: string;
        contribution: number;
    }[];
    assessed_at: string;
};
export declare function deriveMitreTechniques(opts: {
    title: string;
    threatCategory: string;
    scenarioTag?: string | null;
}): {
    technique_id: string;
    name: string;
    tactic: string;
    evidence_basis: string;
}[];
export declare function buildBlastRadius(db: SqliteDb, nodeCode: string): {
    policy_violations_on_node: number;
    reachable_critical_databases: {
        target_code: string;
        target_name: string;
        min_hops: number;
        sample_path: string[];
    }[];
};
export declare function seedRecommendationsForIncident(db: SqliteDb, incidentId: number, threatCategory: string, nodeCode: string): void;
export declare function investigateLegacyIncident(db: SqliteDb, legacyIncidentId: number, opts?: {
    persistP5Assessment?: boolean;
}): {
    assessment: {
        risk_score: number;
        risk_category: string;
        explanation: string;
        evidence: {
            source: string;
            label: string;
            fact: string;
            contribution: number;
        }[];
        assessed_at: string;
        id: number;
        incident_id: number;
        node_id: number;
    };
    summary: string;
    explanation_source: "deterministic";
    risk_score: number;
    priority: string;
    confidence: number;
    severity: string;
    evidence: {
        source: string;
        label: string;
        fact: string;
        contribution: number;
    }[];
    missing_evidence: string[];
    suspicious_patterns: string[];
    mitre_techniques: {
        technique_id: string;
        name: string;
        tactic: string;
        evidence_basis: string;
    }[];
    blast_radius: {
        policy_violations_on_node: number;
        reachable_critical_databases: {
            target_code: string;
            target_name: string;
            min_hops: number;
            sample_path: string[];
        }[];
    };
    attack_chain: AttackChainStage[];
    action_consequences: ActionConsequenceGuide[];
    related_detections: Record<string, unknown>[];
    recent_telemetry: Record<string, unknown>[];
    correlations: Record<string, unknown>[];
    investigation_timeline: {
        timestamp: string;
        event: string;
        actor: string;
        detail: string;
    }[];
    recommendations_p5: {
        action_type: string;
        target_ref: string;
        rationale: string;
    }[];
    recovery_recommendations: string[];
    potential_business_impact: string;
    simulation_notice: string;
};
export declare function answerInvestigationQuery(db: SqliteDb, legacyIncidentId: number, question: string, settings?: Settings): Promise<{
    incident_id: number;
    question: string;
    answer: string;
    explanation_source: "deterministic" | "llm";
    confidence: number;
    severity: string;
    mitre_techniques: {
        technique_id: string;
        name: string;
        tactic: string;
        evidence_basis: string;
    }[];
    blast_radius: {
        policy_violations_on_node: number;
        reachable_critical_databases: {
            target_code: string;
            target_name: string;
            min_hops: number;
            sample_path: string[];
        }[];
    };
    attack_chain: AttackChainStage[];
    action_consequences: ActionConsequenceGuide[];
    missing_evidence: string[];
    simulation_notice: string;
}>;
