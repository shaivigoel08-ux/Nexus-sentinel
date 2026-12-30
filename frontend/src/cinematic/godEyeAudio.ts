/**
 * Procedural cinematic audio engine for PROJECT GOD EYE — ACT 01: THE AWAKENING.
 * Synthesizes deep sub-bass rumble, rising reactor harmonic hum, electrical arcs,
 * mechanical ring locks, and the maximum-power energy flash impact entirely via
 * Web Audio API — zero external audio file dependencies.
 */
export class GodEyeAudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bassOsc: OscillatorNode | null = null;
  private humOsc: OscillatorNode | null = null;
  private humFilter: BiquadFilterNode | null = null;
  private running = false;

  start(volume = 0.36): boolean {
    if (this.running || typeof window === "undefined") return this.running;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, ctx.currentTime);
      master.gain.exponentialRampToValueAtTime(Math.max(0.01, volume), ctx.currentTime + 0.8);
      master.connect(ctx.destination);

      // Deep sub-bass foundation
      const bass = ctx.createOscillator();
      const bassGain = ctx.createGain();
      bass.type = "sine";
      bass.frequency.setValueAtTime(38, ctx.currentTime);
      bass.frequency.exponentialRampToValueAtTime(64, ctx.currentTime + 8.2);
      bassGain.gain.setValueAtTime(0.55, ctx.currentTime);
      bass.connect(bassGain);
      bassGain.connect(master);
      bass.start();

      // Mechanical harmonic reactor hum
      const hum = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const humGain = ctx.createGain();
      hum.type = "sawtooth";
      hum.frequency.setValueAtTime(76, ctx.currentTime);
      hum.frequency.exponentialRampToValueAtTime(192, ctx.currentTime + 8.4);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(140, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(980, ctx.currentTime + 8.0);
      filter.Q.setValueAtTime(3.2, ctx.currentTime);
      humGain.gain.setValueAtTime(0.09, ctx.currentTime);
      hum.connect(filter);
      filter.connect(humGain);
      humGain.connect(master);
      hum.start();

      this.ctx = ctx;
      this.master = master;
      this.bassOsc = bass;
      this.humOsc = hum;
      this.humFilter = filter;
      this.running = true;
      return true;
    } catch {
      this.dispose();
      return false;
    }
  }

  /** Plays a short mechanical ring-lock servo chime. */
  triggerLock(pitch = 420) {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.45, now + 0.14);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  /** Plays a subtle electric arc spark burst. */
  triggerSpark() {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * 0.12);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.22));
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.setValueAtTime(2400, now);
    hp.Q.setValueAtTime(1.8, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    noise.connect(hp);
    hp.connect(g);
    g.connect(this.master);
    noise.start(now);
  }

  /** Plays the cinematic maximum-power blue energy flash release. */
  triggerFlashImpact() {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;

    const drop = this.ctx.createOscillator();
    const dropGain = this.ctx.createGain();
    drop.type = "sine";
    drop.frequency.setValueAtTime(220, now);
    drop.frequency.exponentialRampToValueAtTime(34, now + 0.9);
    dropGain.gain.setValueAtTime(0.95, now);
    dropGain.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
    drop.connect(dropGain);
    dropGain.connect(this.master);
    drop.start(now);
    drop.stop(now + 1.05);

    this.triggerSpark();
  }

  setIntensity(level: number) {
    if (!this.ctx || !this.humFilter) return;
    const target = 140 + Math.max(0, Math.min(1, level)) * 1200;
    this.humFilter.frequency.setTargetAtTime(target, this.ctx.currentTime, 0.15);
  }

  dispose() {
    this.running = false;
    try {
      this.bassOsc?.stop();
    } catch {
      // ignore
    }
    try {
      this.humOsc?.stop();
    } catch {
      // ignore
    }
    this.bassOsc = null;
    this.humOsc = null;
    this.humFilter = null;
    this.master = null;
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
