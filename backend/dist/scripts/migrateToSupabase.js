import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createClient } from "@supabase/supabase-js";
import { loadSettings } from "../config.js";
/**
 * Non-destructive, repeatable SQLite -> Supabase PostgreSQL migration script.
 * 1. Opens nexus_sentinel.db in READ-ONLY mode (never modifies or deletes SQLite).
 * 2. Writes a timestamped JSON backup snapshot to backups/ before migrating.
 * 3. Upserts rows into Supabase Postgres in strict foreign-key order.
 *
 * Usage:
 *   node --env-file=..\\.env.local dist/scripts/migrateToSupabase.js
 */
const MIGRATION_TABLES = [
    "network_zones",
    "network_subnets",
    "departments",
    "network_nodes",
    "network_connections",
    "segmentation_policies",
    "topology_metadata",
    "simulation_scenarios",
    "simulation_sessions",
    "telemetry_datasets",
    "telemetry_events",
    "detection_rules",
    "threat_detections",
    "security_incidents",
    "risk_assessments",
    "ai_recommendations",
    "response_actions",
    "platform_events",
    "audit_logs",
    "threat_intel_sources",
    "threat_indicators",
    "ioc_enrichments",
    "threat_correlations",
    "phase5_incidents",
    "phase5_assessments",
    "phase5_response_executions",
    "soar_sandbox_controls",
    "soar_playbooks",
    "soar_playbook_runs",
    "phase5_audit_events",
];
async function main() {
    const settings = loadSettings();
    if (!settings.supabaseUrl || !settings.supabaseSecretKey) {
        console.error("Missing SUPABASE_URL or SUPABASE_SECRET_KEY. Aborting without touching any database.");
        process.exit(1);
    }
    if (!fs.existsSync(settings.databasePath)) {
        console.error(`SQLite database not found at ${settings.databasePath}`);
        process.exit(1);
    }
    const db = new DatabaseSync(settings.databasePath, { readOnly: true });
    const supabase = createClient(settings.supabaseUrl, settings.supabaseSecretKey, {
        auth: { persistSession: false, autoRefreshToken: false },
    });
    // 1. Write full JSON backup snapshot first
    const backupDir = path.resolve("./backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `sqlite-backup-${Date.now()}.json`);
    const snapshot = {};
    for (const table of MIGRATION_TABLES) {
        try {
            snapshot[table] = db.prepare(`SELECT * FROM ${table}`).all();
        }
        catch {
            snapshot[table] = [];
        }
    }
    fs.writeFileSync(backupPath, JSON.stringify(snapshot, null, 2), "utf8");
    console.log(`Backup written safely to ${backupPath}`);
    // 2. Upsert into Supabase Postgres in batches
    for (const table of MIGRATION_TABLES) {
        const rows = snapshot[table];
        if (!rows.length) {
            console.log(`[skip] ${table}: 0 rows`);
            continue;
        }
        const batchSize = 250;
        let migrated = 0;
        for (let i = 0; i < rows.length; i += batchSize) {
            const chunk = rows.slice(i, i + batchSize);
            const { error } = await supabase.from(table).upsert(chunk);
            if (error) {
                console.error(`[error] ${table} batch ${i}: ${error.message}`);
                process.exit(1);
            }
            migrated += chunk.length;
        }
        console.log(`[ok] ${table}: ${migrated}/${rows.length} rows migrated`);
    }
    db.close();
    console.log("Migration complete. Original SQLite database was NOT modified or deleted.");
}
main().catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
});
