/**
 * Procedural Web Audio Live Concert Crowd Engine for Guitar Legends.
 * Zero external audio assets — synthesizes realistic crowd ambience, on-beat claps,
 * cheers/roars, approval gasps, boos/groans, and encore applause that react live
 * to the player's gameplay, streak, Rock Meter, and Power Mode.
 */

import { synthAudio } from './synthAudio';

class CrowdAudioEngine {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous live venue murmur bed
  private bedSource: AudioBufferSourceNode | null = null;
  private bedFilter: BiquadFilterNode | null = null;
  private bedGain: GainNode | null = null;
  private active = false;

  // Cooldowns & cancellable delayed reaction timers
  private lastClapAtMs = 0;
  private lastCheerAtMs = 0;
  private lastBooAtMs = 0;
  private lastOohAtMs = 0;
  private pendingTimers: number[] = [];

  private ensureReady(): { ctx: AudioContext; bus: GainNode; noise: AudioBuffer } | null {
    const ctx = synthAudio.ensureContext();
    if (!ctx) return null;

    if (this.ctx !== ctx) {
      this.ctx = ctx;
      this.bus = ctx.createGain();
      this.bus.gain.value = 0.85;
      this.bus.connect(ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(ctx, 2.5);
      this.bedSource = null;
      this.bedFilter = null;
      this.bedGain = null;
    }

    if (!this.bus || !this.noiseBuffer) return null;
    return { ctx, bus: this.bus, noise: this.noiseBuffer };
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * durationSec);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      // Slight pink-ish smoothing so crowd noise feels warm instead of harsh static
      let b0 = 0;
      let b1 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.96 * b0 + white * 0.25;
        b1 = 0.82 * b1 + white * 0.35;
        data[i] = Math.max(-1, Math.min(1, b0 + b1 + white * 0.18));
      }
    }
    return buf;
  }

  public startBed() {
    const env = this.ensureReady();
    if (!env) return;
    if (this.active && this.bedSource) return;

    this.stopBed();
    const { ctx, bus, noise } = env;

    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.032, ctx.currentTime + 0.6);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    src.start();

    this.bedSource = src;
    this.bedFilter = filter;
    this.bedGain = gain;
    this.active = true;
  }

  public pauseBed() {
    if (!this.ctx || !this.bedGain) return;
    const now = this.ctx.currentTime;
    this.bedGain.gain.cancelScheduledValues(now);
    this.bedGain.gain.setTargetAtTime(0.0001, now, 0.08);
  }

  public resumeBed() {
    if (!this.active) {
      this.startBed();
      return;
    }
    if (!this.ctx || !this.bedGain) return;
    const now = this.ctx.currentTime;
    this.bedGain.gain.cancelScheduledValues(now);
    this.bedGain.gain.setTargetAtTime(0.032, now, 0.15);
  }

  private clearPendingTimers() {
    for (const id of this.pendingTimers) {
      window.clearTimeout(id);
    }
    this.pendingTimers = [];
  }

  public stopBed() {
    this.active = false;
    this.clearPendingTimers();
    if (this.bedSource) {
      try {
        this.bedSource.stop();
        this.bedSource.disconnect();
      } catch {
        // ignore already-stopped
      }
      this.bedSource = null;
    }
    if (this.bedFilter) {
      try {
        this.bedFilter.disconnect();
      } catch {
        // ignore
      }
      this.bedFilter = null;
    }
    if (this.bedGain) {
      try {
        this.bedGain.disconnect();
      } catch {
        // ignore
      }
      this.bedGain = null;
    }
  }

  /**
   * Smoothly steers live venue murmur loudness & warmth based on Rock Meter and Power Mode.
   */
  public setCrowdMood(energy01: number, isDanger: boolean, isPowerMode: boolean) {
    if (!this.active || !this.ctx || !this.bedGain || !this.bedFilter) return;
    const now = this.ctx.currentTime;
    const targetGain = isPowerMode
      ? 0.085
      : isDanger
      ? 0.052
      : 0.022 + Math.max(0, Math.min(1, energy01)) * 0.048;
    const targetFreq = isPowerMode ? 980 : isDanger ? 330 : 460 + energy01 * 420;
    this.bedGain.gain.setTargetAtTime(targetGain, now, 0.25);
    this.bedFilter.frequency.setTargetAtTime(targetFreq, now, 0.25);
  }

  /**
   * Layered rhythmic crowd clap (multiple slightly staggered palms) synced to the beat.
   */
  public playClap(intensity = 0.7) {
    const nowMs = performance.now();
    if (nowMs - this.lastClapAtMs < 130) return;
    this.lastClapAtMs = nowMs;

    const env = this.ensureReady();
    if (!env) return;
    const { ctx, bus, noise } = env;
    const now = ctx.currentTime;
    const voices = 5;

    for (let i = 0; i < voices; i++) {
      const delay = i * 0.008 + Math.random() * 0.016;
      const t = now + delay;
      const src = ctx.createBufferSource();
      src.buffer = noise;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150 + Math.random() * 750, t);
      bp.Q.value = 1.9;

      const g = ctx.createGain();
      const peak = (0.095 + Math.random() * 0.05) * Math.max(0.25, Math.min(1.2, intensity));
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.075 + Math.random() * 0.035);

      src.connect(bp);
      bp.connect(g);
      g.connect(bus);
      src.start(t, Math.random() * 1.4, 0.14);
      src.stop(t + 0.14);
    }
  }

  /**
   * Swelling crowd cheer + excited "woo!" harmonic sweep on streak milestones & Power Mode.
   */
  public playCheer(intensity = 0.8) {
    const nowMs = performance.now();
    if (nowMs - this.lastCheerAtMs < 900) return;
    this.lastCheerAtMs = nowMs;

    const env = this.ensureReady();
    if (!env) return;
    const { ctx, bus, noise } = env;
    const now = ctx.currentTime;
    const lvl = Math.max(0.35, Math.min(1.2, intensity));
    const dur = 1.15 + lvl * 0.65;

    // 1. Broad cheering roar
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(760, now);
    bp.frequency.exponentialRampToValueAtTime(1450, now + 0.28);
    bp.frequency.exponentialRampToValueAtTime(860, now + dur);
    bp.Q.value = 0.85;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22 * lvl, now + 0.16);
    g.gain.setValueAtTime(0.18 * lvl, now + dur * 0.45);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(bp);
    bp.connect(g);
    g.connect(bus);
    src.start(now, Math.random() * 0.6, dur + 0.05);
    src.stop(now + dur + 0.06);

    // 2. Excited crowd whistles / "woo!" formant voices
    const wooCount = lvl >= 0.85 ? 2 : 1;
    for (let i = 0; i < wooCount; i++) {
      const start = now + 0.06 + i * 0.16 + Math.random() * 0.08;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const baseF = 880 + Math.random() * 520;
      osc.frequency.setValueAtTime(baseF * 0.78, start);
      osc.frequency.exponentialRampToValueAtTime(baseF * 1.18, start + 0.18);
      osc.frequency.exponentialRampToValueAtTime(baseF * 0.94, start + 0.42);

      const wg = ctx.createGain();
      wg.gain.setValueAtTime(0.001, start);
      wg.gain.linearRampToValueAtTime(0.032 * lvl, start + 0.07);
      wg.gain.exponentialRampToValueAtTime(0.001, start + 0.46);

      osc.connect(wg);
      wg.connect(bus);
      osc.start(start);
      osc.stop(start + 0.48);
    }
  }

  /**
   * Quick approving gasp/swell when recovering from the red danger zone!
   */
  public playRecoveryOoh() {
    const nowMs = performance.now();
    if (nowMs - this.lastOohAtMs < 2000) return;
    this.lastOohAtMs = nowMs;

    const env = this.ensureReady();
    if (!env) return;
    const { ctx, bus, noise } = env;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(420, now);
    bp.frequency.exponentialRampToValueAtTime(980, now + 0.28);
    bp.frequency.exponentialRampToValueAtTime(620, now + 0.65);
    bp.Q.value = 1.6;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.7);

    src.connect(bp);
    bp.connect(g);
    g.connect(bus);
    src.start(now, Math.random() * 0.8, 0.74);
    src.stop(now + 0.75);
  }

  /**
   * Realistic low formant-filtered crowd boo / groan when the player strings mistakes or enters danger.
   */
  public playBoo(intensity = 0.7) {
    const nowMs = performance.now();
    if (nowMs - this.lastBooAtMs < 1300) return;
    this.lastBooAtMs = nowMs;

    const env = this.ensureReady();
    if (!env) return;
    const { ctx, bus, noise } = env;
    const now = ctx.currentTime;
    const lvl = Math.max(0.3, Math.min(1.2, intensity));
    const dur = 0.85 + lvl * 0.5;

    // 1. Low chesty "BOOOO" vocal formant oscillators (slightly detuned chorus)
    const freqs = [116, 134, 158];
    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(340, now);
    formant.frequency.exponentialRampToValueAtTime(245, now + dur);
    formant.Q.value = 2.6;

    const fg = ctx.createGain();
    fg.gain.setValueAtTime(0.001, now);
    fg.gain.linearRampToValueAtTime(0.13 * lvl, now + 0.14);
    fg.gain.setValueAtTime(0.11 * lvl, now + dur * 0.55);
    fg.gain.exponentialRampToValueAtTime(0.001, now + dur);

    formant.connect(fg);
    fg.connect(bus);

    freqs.forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const det = (Math.random() - 0.5) * 14;
      osc.frequency.setValueAtTime(f + det, now);
      osc.frequency.exponentialRampToValueAtTime((f + det) * 0.84, now + dur);
      osc.connect(formant);
      osc.start(now);
      osc.stop(now + dur + 0.04);
    });

    // 2. Breath murmur bed blended underneath for authentic crowd texture
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const lp = ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(290, now);
    lp.Q.value = 1.2;

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.16 * lvl, now + 0.12);
    ng.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(lp);
    lp.connect(ng);
    ng.connect(bus);
    src.start(now, Math.random() * 0.8, dur + 0.05);
    src.stop(now + dur + 0.06);
  }

  /**
   * Big disappointed crowd groan & jeers when the song fails.
   */
  public playFailBoo() {
    this.clearPendingTimers();
    this.lastBooAtMs = 0; // Always fire on fail
    this.playBoo(1.2);
    // Secondary staggered deeper groan wave
    const tid = window.setTimeout(() => {
      this.playBoo(0.9);
    }, 420);
    this.pendingTimers.push(tid);
  }

  /**
   * Rolling end-of-song stadium applause & cheers scaled by final grade.
   */
  public playEncoreApplause(grade: 'S+' | 'S' | 'A' | 'B' | 'C' | 'D' | 'F') {
    this.clearPendingTimers();
    if (grade === 'F') {
      this.playFailBoo();
      return;
    }
    const powerMap: Record<typeof grade, number> = {
      'S+': 1.2,
      S: 1.05,
      A: 0.9,
      B: 0.72,
      C: 0.55,
      D: 0.38,
    };
    const lvl = powerMap[grade] ?? 0.7;

    this.lastCheerAtMs = 0;
    this.playCheer(lvl);

    // Burst of rolling applause claps
    const clapCount = Math.round(4 + lvl * 5);
    for (let i = 0; i < clapCount; i++) {
      const tid = window.setTimeout(() => {
        this.lastClapAtMs = 0;
        this.playClap(lvl * (1 - i / (clapCount + 3)));
      }, i * 190 + Math.random() * 80);
      this.pendingTimers.push(tid);
    }
  }

  public reset() {
    this.lastClapAtMs = 0;
    this.lastCheerAtMs = 0;
    this.lastBooAtMs = 0;
    this.lastOohAtMs = 0;
    this.stopBed();
  }
}

export const crowdAudio = new CrowdAudioEngine();
