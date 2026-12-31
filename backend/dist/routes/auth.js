import crypto from "node:crypto";
import { auditLog } from "../services/audit.js";
import { checkSupabaseHealth, isSupabaseConfigured } from "../services/supabase.js";
import { AppHttpError } from "../types.js";
import { sanitizeText, uid, utcNowIso } from "../utils/security.js";
const AUTH_RATE_LIMIT_MAX = 10;
const AUTH_RATE_LIMIT_WINDOW_MS = 60_000;
const authBuckets = new Map();
function checkAuthRateLimit(ip, now = Date.now()) {
    const prev = authBuckets.get(ip) ?? [];
    const fresh = prev.filter((ts) => now - ts < AUTH_RATE_LIMIT_WINDOW_MS);
    if (fresh.length >= AUTH_RATE_LIMIT_MAX) {
        authBuckets.set(ip, fresh);
        return false;
    }
    fresh.push(now);
    authBuckets.set(ip, fresh);
    return true;
}
export function resetAuthRateLimits() {
    authBuckets.clear();
}
export function registerAuthRoutes(app, ctx) {
    const { settings, db } = ctx;
    /**
     * Public auth capability probe — never leaks ANALYST_API_KEY, SUPABASE_SECRET_KEY, or credentials.
     */
    app.get("/api/v1/auth/status", async () => ({
        auth_required: Boolean(settings.analystApiKey || isSupabaseConfigured(settings)),
        mode: isSupabaseConfigured(settings)
            ? "supabase_jwt"
            : settings.analystApiKey
                ? "token_required"
                : "local_sandbox",
        supabase_configured: isSupabaseConfigured(settings),
        rate_limit_per_minute: AUTH_RATE_LIMIT_MAX,
    }));
    /** Real Supabase PostgreSQL connectivity probe (never fakes healthy status). */
    app.get("/api/v1/auth/supabase/health", async () => checkSupabaseHealth(settings));
    /**
     * Server-side Operator Authorization endpoint.
     * - Rate-limited per IP (10/min)
     * - Validates access_code with constant-time timingSafeEqual against ANALYST_API_KEY
     * - Never logs, stores, or echoes secret access codes
     * - Explicitly marks open sandbox mode when ANALYST_API_KEY is unset
     */
    app.post("/api/v1/auth/verify", async (req) => {
        const clientIp = req.ip || "unknown";
        if (!checkAuthRateLimit(clientIp)) {
            throw new AppHttpError(429, "Too many authorization attempts. Please wait one minute.");
        }
        const body = (req.body ?? {});
        if (typeof body.operator_name !== "string" || !body.operator_name.trim()) {
            throw new AppHttpError(422, "Operator name is required.");
        }
        const operatorName = sanitizeText(body.operator_name, 80, "operator_name");
        const rawCode = typeof body.access_code === "string" ? body.access_code.trim() : "";
        const configured = settings.analystApiKey;
        const configuredOperator = settings.operatorId;
        if (configuredOperator) {
            const providedOp = Buffer.from(operatorName.toLowerCase());
            const expectedOp = Buffer.from(configuredOperator.toLowerCase());
            const opMatch = providedOp.length === expectedOp.length &&
                crypto.timingSafeEqual(providedOp, expectedOp);
            if (!opMatch) {
                auditLog(db, {
                    actor: "unknown-operator",
                    action: "operator_auth_denied",
                    targetType: "auth_session",
                    outcome: "denied",
                    details: { reason: "invalid_operator_id", mode: "token_required" },
                });
                throw new AppHttpError(403, "Invalid authorization credentials.");
            }
        }
        if (configured) {
            if (!rawCode) {
                auditLog(db, {
                    actor: operatorName,
                    action: "operator_auth_denied",
                    targetType: "auth_session",
                    outcome: "denied",
                    details: { reason: "missing_access_code", mode: "token_required" },
                });
                throw new AppHttpError(403, "Authorization code is required.");
            }
            const providedBuf = Buffer.from(rawCode);
            const expectedBuf = Buffer.from(configured);
            const match = providedBuf.length === expectedBuf.length &&
                crypto.timingSafeEqual(providedBuf, expectedBuf);
            if (!match) {
                auditLog(db, {
                    actor: operatorName,
                    action: "operator_auth_denied",
                    targetType: "auth_session",
                    outcome: "denied",
                    details: { reason: "invalid_access_code", mode: "token_required" },
                });
                throw new AppHttpError(403, "Invalid authorization credentials.");
            }
            const sessionId = uid("SES");
            auditLog(db, {
                actor: operatorName,
                action: "operator_auth_verified",
                targetType: "auth_session",
                targetId: sessionId,
                outcome: "success",
                details: { mode: "token_required", clearance: "AUTHORIZED_ANALYST" },
            });
            return {
                verified: true,
                operator: operatorName,
                role: "soc-analyst",
                mode: "token_required",
                clearance: "AUTHORIZED_ANALYST",
                session_id: sessionId,
                checked_at: utcNowIso(),
            };
        }
        // Open local sandbox mode (when ANALYST_API_KEY is NOT configured)
        const sessionId = uid("SES");
        auditLog(db, {
            actor: operatorName,
            action: "operator_auth_verified",
            targetType: "auth_session",
            targetId: sessionId,
            outcome: "success",
            details: { mode: "local_sandbox", clearance: "SANDBOX_ANALYST" },
        });
        return {
            verified: true,
            operator: operatorName,
            role: "local-sandbox-analyst",
            mode: "local_sandbox",
            clearance: "SANDBOX_ANALYST",
            session_id: sessionId,
            checked_at: utcNowIso(),
        };
    });
}
