import { API_BASE } from "@/services/api";

export type TtsProvider = "elevenlabs" | "browser" | "text_only";

export interface SpeechOutputResult {
  provider: TtsProvider;
  ok: boolean;
  error?: string;
}

/**
 * Unified speech output service:
 * 1. Calls backend ElevenLabs proxy (POST /api/v1/voice/tts) — API key never touches frontend.
 * 2. Falls back cleanly to browser Web Speech synthesis if ElevenLabs is unconfigured/unreachable.
 * 3. Single-flight lock prevents overlapping audio responses and releases object URLs immediately.
 */
export class SpeechOutputService {
  private currentAudio: HTMLAudioElement | null = null;
  private currentUrl: string | null = null;
  private abortCtrl: AbortController | null = null;
  private volume = 0.8;
  private muted = false;
  private elevenlabsAvailable: boolean | null = null;
  private levelRafId: number | null = null;
  private audioCtx: AudioContext | null = null;
  private onLevelCb: ((level: number) => void) | null = null;

  setLevelListener(cb: ((level: number) => void) | null) {
    this.onLevelCb = cb;
  }

  private stopLevelMeter() {
    if (this.levelRafId !== null) {
      cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    if (this.audioCtx) {
      try {
        void this.audioCtx.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
    }
    this.onLevelCb?.(0);
  }

  private startAudioElementMeter(audio: HTMLAudioElement) {
    this.stopLevelMeter();
    if (!this.onLevelCb || typeof window === "undefined") return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const src = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      const data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.audioCtx = ctx;
      let smoothed = 0;
      const tick = () => {
        if (!this.audioCtx) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const norm = data.length > 0 ? Math.min(1, (sum / (data.length * 255)) * 2.4) : 0;
        smoothed = smoothed * 0.6 + norm * 0.4;
        this.onLevelCb?.(smoothed);
        this.levelRafId = requestAnimationFrame(tick);
      };
      this.levelRafId = requestAnimationFrame(tick);
    } catch {
      this.stopLevelMeter();
    }
  }

  setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.currentAudio) this.currentAudio.volume = this.volume;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) this.stop();
  }

  async checkBackendStatus(): Promise<{ configured: boolean; voiceId?: string; modelId?: string }> {
    if (!API_BASE) {
      this.elevenlabsAvailable = false;
      return { configured: false };
    }
    try {
      const res = await fetch(`${API_BASE.replace(/\/+$/, "")}/voice/status`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) {
        this.elevenlabsAvailable = false;
        return { configured: false };
      }
      const data = (await res.json()) as { elevenlabs_configured?: boolean; voice_id?: string; model_id?: string };
      this.elevenlabsAvailable = Boolean(data.elevenlabs_configured);
      return {
        configured: Boolean(data.elevenlabs_configured),
        voiceId: data.voice_id,
        modelId: data.model_id,
      };
    } catch {
      this.elevenlabsAvailable = false;
      return { configured: false };
    }
  }

  stop() {
    this.stopLevelMeter();
    if (this.abortCtrl) {
      this.abortCtrl.abort();
      this.abortCtrl = null;
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.src = "";
      } catch {
        // ignore audio stop errors
      }
      this.currentAudio = null;
    }
    if (this.currentUrl) {
      URL.revokeObjectURL(this.currentUrl);
      this.currentUrl = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore cancel errors
      }
    }
  }

  private speakBrowserFallback(text: string): SpeechOutputResult {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
      return { provider: "text_only", ok: true };
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 0.98;
      utter.pitch = 0.94;
      utter.volume = this.volume;
      window.speechSynthesis.speak(utter);
      return { provider: "browser", ok: true };
    } catch {
      return { provider: "text_only", ok: false, error: "Browser speech synthesis failed." };
    }
  }

  async speak(text: string): Promise<SpeechOutputResult> {
    this.stop();
    if (this.muted || !text.trim()) return { provider: "text_only", ok: true };

    // Attempt server-side ElevenLabs synthesis first when available or untested
    if (API_BASE && this.elevenlabsAvailable !== false) {
      const ctrl = new AbortController();
      this.abortCtrl = ctrl;
      try {
        const res = await fetch(`${API_BASE.replace(/\/+$/, "")}/voice/tts`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "audio/mpeg" },
          body: JSON.stringify({ text: text.slice(0, 600) }),
          signal: ctrl.signal,
        });

        if (res.ok) {
          this.elevenlabsAvailable = true;
          const blob = await res.blob();
          if (ctrl.signal.aborted) return { provider: "text_only", ok: true };
          const url = URL.createObjectURL(blob);
          this.currentUrl = url;
          const audio = new Audio(url);
          audio.volume = this.volume;
          this.currentAudio = audio;
          audio.addEventListener("ended", () => {
            this.stopLevelMeter();
            if (this.currentUrl === url) {
              URL.revokeObjectURL(url);
              this.currentUrl = null;
              this.currentAudio = null;
            }
          });
          this.startAudioElementMeter(audio);
          await audio.play();
          return { provider: "elevenlabs", ok: true };
        }

        if (res.status === 503) {
          this.elevenlabsAvailable = false;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return { provider: "text_only", ok: true };
        }
      } finally {
        if (this.abortCtrl === ctrl) this.abortCtrl = null;
      }
    }

    // Graceful browser synthesis fallback (never claims ElevenLabs succeeded)
    return this.speakBrowserFallback(text);
  }
}
