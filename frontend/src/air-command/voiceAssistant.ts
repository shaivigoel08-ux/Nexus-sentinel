/**
 * Browser-native contextual voice assistant for NEXUS // AIR COMMAND calibration.
 * Uses only Web Speech API (speechSynthesis) and Web Audio API — zero external APIs,
 * zero proprietary voice recordings, and graceful text-only fallback.
 */

export function isSpeechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

export class CalibrationVoiceAssistant {
  private enabled = false;
  private volume = 0.65;
  private lastPhrase = "";

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) this.stop();
  }

  setVolume(volume: number) {
    this.volume = Math.max(0, Math.min(1, volume));
  }

  getState() {
    return {
      enabled: this.enabled,
      volume: this.volume,
      supported: isSpeechSupported(),
      lastPhrase: this.lastPhrase,
    };
  }

  speak(text: string, force = false) {
    this.lastPhrase = text;
    if ((!this.enabled && !force) || !isSpeechSupported()) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 0.98;
      utter.pitch = 0.96;
      utter.volume = this.volume;
      window.speechSynthesis.speak(utter);
    } catch {
      // Fail silently — text captions remain visible as fallback
    }
  }

  replay() {
    if (this.lastPhrase) this.speak(this.lastPhrase, true);
  }

  stop() {
    if (!isSpeechSupported()) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore cancel errors
    }
  }
}

/**
 * Plays a subtle synthesized two-tone harmonic activation chime locally via Web Audio API.
 */
export function playActivationChime(volume = 0.5) {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.01, Math.min(0.18, volume * 0.16)), now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
    gain.connect(ctx.destination);

    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(523.25, now); // C5
    osc1.frequency.exponentialRampToValueAtTime(783.99, now + 0.28); // G5
    osc1.connect(gain);

    const osc2 = ctx.createOscillator();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(659.25, now + 0.14); // E5
    osc2.frequency.exponentialRampToValueAtTime(1046.5, now + 0.45); // C6
    osc2.connect(gain);

    osc1.start(now);
    osc2.start(now + 0.12);
    osc1.stop(now + 0.92);
    osc2.stop(now + 0.92);

    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1100);
  } catch {
    // Web Audio unavailable — fail gracefully
  }
}
