import { AppHttpError } from "../types.js";
import { sanitizeText } from "../utils/security.js";
const MAX_TTS_CHARS = 600;
const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const PREMADE_FALLBACK_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb"; // George (premade, free-tier accessible)
const ipBuckets = new Map();
async function extractElevenLabsError(res) {
    try {
        const json = (await res.json());
        if (typeof json.detail === "string")
            return json.detail;
        if (json.detail?.status === "missing_permissions") {
            return json.detail.message || "ElevenLabs API key is missing a required permission.";
        }
        if (json.detail?.message)
            return json.detail.message;
    }
    catch {
        // ignore non-JSON body
    }
    return "";
}
function checkTtsRateLimit(ip, now = Date.now()) {
    const prev = ipBuckets.get(ip) ?? [];
    const fresh = prev.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (fresh.length >= RATE_LIMIT_MAX) {
        ipBuckets.set(ip, fresh);
        return false;
    }
    fresh.push(now);
    ipBuckets.set(ip, fresh);
    return true;
}
export function resetVoiceRateLimits() {
    ipBuckets.clear();
}
export function registerVoiceRoutes(app, ctx) {
    const { settings } = ctx;
    /**
     * Public capability probe — never exposes ELEVENLABS_API_KEY or any secret.
     */
    app.get("/api/v1/voice/status", async () => ({
        elevenlabs_configured: Boolean(settings.elevenlabsApiKey),
        voice_id: settings.elevenlabsVoiceId,
        model_id: settings.elevenlabsModelId,
        max_chars: MAX_TTS_CHARS,
        rate_limit_per_minute: RATE_LIMIT_MAX,
    }));
    /**
     * Server-side ElevenLabs TTS proxy.
     * API key stays strictly on the backend and is never sent to browsers.
     */
    app.post("/api/v1/voice/tts", async (req, reply) => {
        const clientIp = req.ip || "unknown";
        if (!checkTtsRateLimit(clientIp)) {
            throw new AppHttpError(429, "Voice synthesis rate limit exceeded. Please wait briefly.");
        }
        const body = (req.body ?? {});
        if (typeof body.text !== "string" || !body.text.trim()) {
            throw new AppHttpError(422, "Request body must include non-empty 'text'.");
        }
        const text = sanitizeText(body.text, MAX_TTS_CHARS, "text");
        if (!settings.elevenlabsApiKey) {
            throw new AppHttpError(503, "ElevenLabs TTS is not configured on this server (missing ELEVENLABS_API_KEY). Use browser speech fallback.");
        }
        const callTts = (targetVoiceId) => fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(targetVoiceId)}`, {
            method: "POST",
            headers: {
                "xi-api-key": settings.elevenlabsApiKey,
                "Content-Type": "application/json",
                Accept: "audio/mpeg",
            },
            body: JSON.stringify({
                text,
                model_id: settings.elevenlabsModelId,
                voice_settings: {
                    stability: 0.48,
                    similarity_boost: 0.78,
                },
            }),
            signal: AbortSignal.timeout(15_000),
        });
        let upstream;
        let usedFallbackVoice = false;
        try {
            upstream = await callTts(settings.elevenlabsVoiceId);
            // Free-tier ElevenLabs keys cannot invoke Voice Library voices (HTTP 402).
            // Retry once with premade voice 'George' so real ElevenLabs TTS still works.
            if (upstream.status === 402 && settings.elevenlabsVoiceId !== PREMADE_FALLBACK_VOICE_ID) {
                usedFallbackVoice = true;
                upstream = await callTts(PREMADE_FALLBACK_VOICE_ID);
            }
        }
        catch {
            throw new AppHttpError(502, "Failed to reach ElevenLabs synthesis service.");
        }
        if (!upstream.ok) {
            const reason = await extractElevenLabsError(upstream);
            throw new AppHttpError(upstream.status === 401 || upstream.status === 403 ? 502 : upstream.status, reason
                ? `ElevenLabs synthesis failed (HTTP ${upstream.status}): ${reason}`
                : `ElevenLabs synthesis failed (HTTP ${upstream.status}).`);
        }
        const audioBuffer = Buffer.from(await upstream.arrayBuffer());
        return reply
            .header("Content-Type", "audio/mpeg")
            .header("Cache-Control", "no-store")
            .header("X-Voice-Fallback", usedFallbackVoice ? "premade-george" : "none")
            .send(audioBuffer);
    });
    /**
     * Server-side ElevenLabs Speech-to-Text proxy (scribe_v1).
     * Works in Brave, Firefox, Edge, and Chrome even when Google Web Speech API is blocked.
     * Audio is forwarded in-memory only and never stored on disk.
     */
    app.post("/api/v1/voice/stt", async (req) => {
        const clientIp = req.ip || "unknown";
        if (!checkTtsRateLimit(clientIp)) {
            throw new AppHttpError(429, "Voice transcription rate limit exceeded. Please wait briefly.");
        }
        if (!settings.elevenlabsApiKey) {
            throw new AppHttpError(503, "ElevenLabs STT is not configured on this server (missing ELEVENLABS_API_KEY).");
        }
        const body = (req.body ?? {});
        if (typeof body.audio_base64 !== "string" || !body.audio_base64.trim()) {
            throw new AppHttpError(422, "Request body must include non-empty 'audio_base64'.");
        }
        const mimeType = typeof body.mime_type === "string" && body.mime_type.startsWith("audio/")
            ? body.mime_type
            : "audio/webm";
        const ext = mimeType.includes("mp4") ? "mp4" : mimeType.includes("ogg") ? "ogg" : "webm";
        const audioBuf = Buffer.from(body.audio_base64, "base64");
        if (audioBuf.length < 128) {
            throw new AppHttpError(422, "Audio recording is too short to transcribe.");
        }
        if (audioBuf.length > 4 * 1024 * 1024) {
            throw new AppHttpError(413, "Audio recording exceeds 4MB limit.");
        }
        const form = new FormData();
        form.append("model_id", "scribe_v1");
        form.append("file", new Blob([audioBuf], { type: mimeType }), `command.${ext}`);
        let upstream;
        try {
            upstream = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
                method: "POST",
                headers: {
                    "xi-api-key": settings.elevenlabsApiKey,
                },
                body: form,
                signal: AbortSignal.timeout(20_000),
            });
        }
        catch {
            throw new AppHttpError(502, "Failed to reach ElevenLabs transcription service.");
        }
        if (!upstream.ok) {
            const reason = await extractElevenLabsError(upstream);
            const hint = upstream.status === 401
                ? " Enable 'speech_to_text' on your ElevenLabs API key (Settings -> API Keys), or use text/quick commands below."
                : "";
            const detail = reason
                ? `ElevenLabs STT failed (HTTP ${upstream.status}): ${reason}${hint}`
                : `ElevenLabs STT failed (HTTP ${upstream.status}).${hint}`;
            throw new AppHttpError(upstream.status === 401 || upstream.status === 403 ? 502 : upstream.status, detail);
        }
        const data = (await upstream.json());
        return {
            text: (data.text ?? "").trim(),
            provider: "elevenlabs_scribe",
        };
    });
}
