import { describe, expect, it, beforeEach } from "vitest";
import { buildApp } from "../src/app.js";
import { resetVoiceRateLimits } from "../src/routes/voice.js";

describe("DOOM INTELLIGENCE voice backend routes", () => {
  beforeEach(() => {
    resetVoiceRateLimits();
  });

  it("reports voice status without leaking any API key", async () => {
    const built = buildApp({ databasePath: ":memory:", elevenlabsApiKey: "super-secret-test-key" });
    try {
      const res = await built.app.inject({ method: "GET", url: "/api/v1/voice/status" });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.elevenlabs_configured).toBe(true);
      expect(body.voice_id).toBe("UgBBYS2sOqTuMpoF3BR0");
      expect(body.model_id).toBe("eleven_multilingual_v2");
      expect(res.body).not.toContain("super-secret-test-key");
    } finally {
      await built.shutdown();
    }
  });

  it("returns 503 when ELEVENLABS_API_KEY is missing and validates empty text", async () => {
    const built = buildApp({ databasePath: ":memory:", elevenlabsApiKey: "" });
    try {
      const bad = await built.app.inject({ method: "POST", url: "/api/v1/voice/tts", payload: { text: "   " } });
      expect(bad.statusCode).toBe(422);

      const unconfigured = await built.app.inject({
        method: "POST",
        url: "/api/v1/voice/tts",
        payload: { text: "Nexus system online." },
      });
      expect(unconfigured.statusCode).toBe(503);
    } finally {
      await built.shutdown();
    }
  });

  it("rejects oversized text payloads cleanly", async () => {
    const built = buildApp({ databasePath: ":memory:", elevenlabsApiKey: "test-key" });
    try {
      const res = await built.app.inject({
        method: "POST",
        url: "/api/v1/voice/tts",
        payload: { text: "a".repeat(650) },
      });
      expect(res.statusCode).toBe(422);
    } finally {
      await built.shutdown();
    }
  });

  it("validates STT missing key, empty payload, and short audio cleanly", async () => {
    const unconfigured = buildApp({ databasePath: ":memory:", elevenlabsApiKey: "" });
    try {
      const res = await unconfigured.app.inject({
        method: "POST",
        url: "/api/v1/voice/stt",
        payload: { audio_base64: Buffer.alloc(256).toString("base64"), mime_type: "audio/webm" },
      });
      expect(res.statusCode).toBe(503);
    } finally {
      await unconfigured.shutdown();
    }

    const built = buildApp({ databasePath: ":memory:", elevenlabsApiKey: "test-key" });
    try {
      const empty = await built.app.inject({
        method: "POST",
        url: "/api/v1/voice/stt",
        payload: { audio_base64: "   ", mime_type: "audio/webm" },
      });
      expect(empty.statusCode).toBe(422);

      const tooShort = await built.app.inject({
        method: "POST",
        url: "/api/v1/voice/stt",
        payload: { audio_base64: Buffer.alloc(16).toString("base64"), mime_type: "audio/webm" },
      });
      expect(tooShort.statusCode).toBe(422);
    } finally {
      await built.shutdown();
    }
  });
});
