/**
 * Real browser Web Speech API (SpeechRecognition / webkitSpeechRecognition) wrapper.
 * Does NOT claim background wake-word detection — wake phrase ("nexus, awaken")
 * is matched only while an explicit user-started recognition session is active.
 */

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechCtor() !== null;
}

export interface VoiceRecognitionCallbacks {
  onInterim?: (text: string) => void;
  onFinal?: (text: string, confidence: number) => void;
  onStateChange?: (active: boolean) => void;
  onError?: (error: string) => void;
}

export class VoiceRecognitionService {
  private recognition: SpeechRecognitionLike | null = null;
  private active = false;
  private paused = false;
  private callbacks: VoiceRecognitionCallbacks = {};

  start(callbacks: VoiceRecognitionCallbacks): { ok: boolean; error?: string } {
    this.callbacks = callbacks;
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      return {
        ok: false,
        error: "Browser speech recognition is unavailable. Use text input or Chromium/Edge/Chrome.",
      };
    }

    this.stop();

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";

      rec.onstart = () => {
        this.active = true;
        this.paused = false;
        this.callbacks.onStateChange?.(true);
      };

      rec.onresult = (ev) => {
        if (this.paused) return;
        let interim = "";
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const res = ev.results[i];
          const text = res[0]?.transcript ?? "";
          if (res.isFinal) {
            this.callbacks.onFinal?.(text.trim(), res[0]?.confidence ?? 0.85);
          } else {
            interim += text;
          }
        }
        if (interim.trim()) {
          this.callbacks.onInterim?.(interim.trim());
        }
      };

      rec.onerror = (ev) => {
        const msg =
          ev.error === "not-allowed"
            ? "Microphone permission denied. Enable microphone access to use voice control."
            : ev.error === "network"
              ? "Browser speech-to-text service blocked or unreachable (common in Brave/offline/firewalled networks). Use Chrome/Edge or the quick commands & text input below — ElevenLabs voice output still works."
              : ev.error === "no-speech"
                ? ""
                : ev.error === "audio-capture"
                  ? "No microphone detected. Check your input device settings."
                  : `Speech recognition error: ${ev.error}`;
        if (msg) this.callbacks.onError?.(msg);
      };

      rec.onend = () => {
        this.active = false;
        this.callbacks.onStateChange?.(false);
      };

      this.recognition = rec;
      rec.start();
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to start microphone recognition.",
      };
    }
  }

  pause() {
    this.paused = true;
  }

  resume() {
    this.paused = false;
  }

  cancel() {
    if (!this.recognition) return;
    try {
      this.recognition.abort();
    } catch {
      // ignore abort errors
    }
    this.recognition = null;
    this.active = false;
    this.paused = false;
    this.callbacks.onStateChange?.(false);
  }

  stop() {
    if (!this.recognition) return;
    try {
      this.recognition.stop();
    } catch {
      // ignore stop errors
    }
    this.recognition = null;
    this.active = false;
    this.paused = false;
    this.callbacks.onStateChange?.(false);
  }

  isActive(): boolean {
    return this.active;
  }
}
