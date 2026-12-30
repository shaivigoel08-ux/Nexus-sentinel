/**
 * Lightweight Web Audio AnalyserNode level meter.
 * Drives the audio-reactive holographic AI core from real microphone streams
 * or ElevenLabs speech playback, with deterministic cleanup.
 */
export class AudioLevelMonitor {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private data: Uint8Array<ArrayBuffer> | null = null;
  private rafId: number | null = null;
  private smoothed = 0;

  startFromStream(stream: MediaStream, onLevel: (level: number) => void) {
    this.stop();
    if (typeof window === "undefined") return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.78;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);

      this.ctx = ctx;
      this.analyser = analyser;
      this.source = source;
      this.data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      const tick = () => {
        if (!this.analyser || !this.data) return;
        this.analyser.getByteFrequencyData(this.data);
        let sum = 0;
        for (let i = 0; i < this.data.length; i += 1) {
          sum += this.data[i];
        }
        const raw = this.data.length > 0 ? sum / (this.data.length * 255) : 0;
        const normalized = Math.min(1, raw * 2.2);
        this.smoothed = this.smoothed * 0.65 + normalized * 0.35;
        onLevel(this.smoothed);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    } catch {
      this.stop();
    }
  }

  stop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.source) {
      try {
        this.source.disconnect();
      } catch {
        // ignore
      }
      this.source = null;
    }
    this.analyser = null;
    this.data = null;
    this.smoothed = 0;
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
    }
  }
}
