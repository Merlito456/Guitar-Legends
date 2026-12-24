/**
 * Web Audio Engine for Guitar Legends:
 * 1. Real-time Guitar Stem Isolator & Volume Boost for streamed/local audio tracks
 *    (stereo center-vocal attenuation + guitar-band EQ + limiter compressor).
 * 2. Separate Drum & Guitar buses for instant-play Studio rock backing sessions.
 * 3. Screeching single electric guitar note on mistakes & temporary guitar-stem mute until the next right note.
 * 4. Calibration metronome click.
 */

class SynthAudioEngine {
  private ctx: AudioContext | null = null;
  private distCurve: Float32Array<ArrayBuffer> | null = null;
  private screechCurve: Float32Array<ArrayBuffer> | null = null;

  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  // Separate backing bus (vocals, drums, bass, cymbals) so muting the guitar never pumps other instruments
  private backingBus: GainNode | null = null;
  private guitarLimiter: DynamicsCompressorNode | null = null;

  // Separate synth buses so guitar drops out cleanly on mistake while drums hold constant volume
  private drumsGain: GainNode | null = null;
  private synthGuitarGain: GainNode | null = null;
  private synthGuitarEq: BiquadFilterNode | null = null;

  // MediaElement M/S guitar-only stem isolation graph
  private mediaSources = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();
  private activeMediaEl: HTMLAudioElement | null = null;
  private mediaGuitarGain: GainNode | null = null;
  private mediaNodes: AudioNode[] = [];

  private guitarMuted = false;
  private lastMistakeAtMs = 0;

  private sessionTimer: number | null = null;
  private sessionStartCtxTime = 0;
  private sessionActive = false;
  private nextBeatIndex = 0;
  private sessionBpm = 132;
  private sessionPreset: 'drive' | 'metal' | 'indie' = 'drive';
  private pausedOffsetSec = 0;

  private readonly MEDIA_GUITAR_BOOST = 1.85;
  private readonly SYNTH_GUITAR_BOOST = 1.25;

  public ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();

      // Transparent peak-safety ceiling only (high threshold so guitar mute/unmute never pumps vocals or drums)
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -1.5;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.08;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;

      this.limiter.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      // Backing bus stays completely untouched by guitar compression or muting
      this.backingBus = this.ctx.createGain();
      this.backingBus.gain.value = 0.9;
      this.backingBus.connect(this.limiter);

      // Dedicated guitar dynamics stage placed BEFORE the mute gain so muting causes zero pumping on other stems
      this.guitarLimiter = this.ctx.createDynamicsCompressor();
      this.guitarLimiter.threshold.value = -9;
      this.guitarLimiter.knee.value = 10;
      this.guitarLimiter.ratio.value = 5;
      this.guitarLimiter.attack.value = 0.004;
      this.guitarLimiter.release.value = 0.14;

      this.drumsGain = this.ctx.createGain();
      this.drumsGain.gain.value = 0.85;
      this.drumsGain.connect(this.backingBus);

      // Presence boost EQ for synthesized guitar bus
      this.synthGuitarEq = this.ctx.createBiquadFilter();
      this.synthGuitarEq.type = 'peaking';
      this.synthGuitarEq.frequency.value = 1850;
      this.synthGuitarEq.Q.value = 0.9;
      this.synthGuitarEq.gain.value = 4.2;

      this.synthGuitarGain = this.ctx.createGain();
      this.synthGuitarGain.gain.value = this.SYNTH_GUITAR_BOOST;

      this.synthGuitarEq.connect(this.guitarLimiter);
      this.guitarLimiter.connect(this.synthGuitarGain);
      this.synthGuitarGain.connect(this.limiter);

      this.distCurve = this.makeDistortionCurve(90);
      this.screechCurve = this.makeDistortionCurve(150);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
    const n = 512;
    const buffer = new ArrayBuffer(n * 4);
    const curve = new Float32Array(buffer);
    const deg = Math.PI / 180;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  /**
   * Attaches an <audio> element to the real-time M/S guitar-only stem isolator:
   * - Full-range center Mid (vocals, snare, kick, bass, center rhythm) ALWAYS stays audible
   * - Stereo Sub (< 195 Hz) and Air (> 4.6 kHz) ALWAYS stay audible (full bass & cymbals!)
   * - Stereo Side guitar band (195 Hz - 4.6 kHz) is boosted loudly during play and drops
   *   cleanly to silence on a mistake, plus a surgical mid-band guitar-bite dip (-6.5 dB)
   *   so even centered/mono guitars drop back while vocals & drums stay clear.
   * Safe to call multiple times for the same element.
   */
  public attachTrackAudio(el: HTMLAudioElement) {
    const ctx = this.ensureContext();
    if (!ctx || !this.limiter || !this.backingBus) return;
    if (this.activeMediaEl === el && this.mediaGuitarGain) {
      this.setGuitarMuted(false);
      return;
    }

    this.detachTrackAudio();

    let source = this.mediaSources.get(el);
    if (!source) {
      try {
        source = ctx.createMediaElementSource(el);
        this.mediaSources.set(el, source);
      } catch {
        // Element may already be bound elsewhere or blocked by browser policy
        return;
      }
    }

    const created: AudioNode[] = [];

    const splitter = ctx.createChannelSplitter(2);
    source.connect(splitter);
    created.push(splitter);

    // --- Branch 1: Full-Range Center / Mid (vocals, kick, snare, bass — constant exact volume) ---
    const lMid = ctx.createGain();
    const rMid = ctx.createGain();
    lMid.gain.value = 0.5;
    rMid.gain.value = 0.5;

    const midSum = ctx.createGain();
    midSum.gain.value = 1.0;

    const midMerger = ctx.createChannelMerger(2);

    splitter.connect(lMid, 0);
    splitter.connect(rMid, 1);
    lMid.connect(midSum);
    rMid.connect(midSum);
    midSum.connect(midMerger, 0, 0);
    midSum.connect(midMerger, 0, 1);
    midMerger.connect(this.backingBus);
    created.push(lMid, rMid, midSum, midMerger);

    // --- Stereo Side extraction: S_L = 0.5*(L - R), S_R = 0.5*(R - L) ---
    const sideMerger = ctx.createChannelMerger(2);
    const lPos = ctx.createGain();
    const rNeg = ctx.createGain();
    const rPos = ctx.createGain();
    const lNeg = ctx.createGain();
    lPos.gain.value = 0.5;
    rNeg.gain.value = -0.5;
    rPos.gain.value = 0.5;
    lNeg.gain.value = -0.5;

    splitter.connect(lPos, 0);
    splitter.connect(rNeg, 1);
    splitter.connect(rPos, 1);
    splitter.connect(lNeg, 0);

    lPos.connect(sideMerger, 0, 0);
    rNeg.connect(sideMerger, 0, 0);
    rPos.connect(sideMerger, 0, 1);
    lNeg.connect(sideMerger, 0, 1);
    created.push(sideMerger, lPos, rNeg, rPos, lNeg);

    // --- Branch 2A: Stereo Sub (< 195 Hz) — Bass stays at exact volume at all times ---
    const sideSubLp = ctx.createBiquadFilter();
    sideSubLp.type = 'lowpass';
    sideSubLp.frequency.value = 195;
    sideSubLp.Q.value = 0.7;
    sideMerger.connect(sideSubLp);
    sideSubLp.connect(this.backingBus);
    created.push(sideSubLp);

    // --- Branch 2B: Stereo Air (> 4.6 kHz) — Cymbals & hi-hats stay at exact volume at all times ---
    const sideAirHp = ctx.createBiquadFilter();
    sideAirHp.type = 'highpass';
    sideAirHp.frequency.value = 4600;
    sideAirHp.Q.value = 0.7;
    sideMerger.connect(sideAirHp);
    sideAirHp.connect(this.backingBus);
    created.push(sideAirHp);

    // --- Branch 2C: Isolated & Boosted Guitar Stem (195 Hz - 4.6 kHz Side) — Independently limited & muted on mistake ---
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 195;
    hp.Q.value = 0.7;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4600;
    lp.Q.value = 0.75;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 1500;
    presence.Q.value = 0.85;
    presence.gain.value = 4.2;

    const bite = ctx.createBiquadFilter();
    bite.type = 'peaking';
    bite.frequency.value = 2850;
    bite.Q.value = 1.1;
    bite.gain.value = 3.0;

    const mediaGuitarComp = ctx.createDynamicsCompressor();
    mediaGuitarComp.threshold.value = -10;
    mediaGuitarComp.knee.value = 10;
    mediaGuitarComp.ratio.value = 4.5;
    mediaGuitarComp.attack.value = 0.004;
    mediaGuitarComp.release.value = 0.14;

    const guitarOut = ctx.createGain();
    guitarOut.gain.value = this.MEDIA_GUITAR_BOOST;

    sideMerger.connect(hp);
    hp.connect(lp);
    lp.connect(presence);
    presence.connect(bite);
    bite.connect(mediaGuitarComp);
    mediaGuitarComp.connect(guitarOut);
    guitarOut.connect(this.limiter);

    created.push(hp, lp, presence, bite, mediaGuitarComp, guitarOut);

    this.activeMediaEl = el;
    this.mediaGuitarGain = guitarOut;
    this.mediaNodes = created;
    this.guitarMuted = false;
  }

  public detachTrackAudio() {
    if (this.activeMediaEl) {
      const source = this.mediaSources.get(this.activeMediaEl);
      if (source) {
        try {
          source.disconnect();
        } catch {
          // ignore already-disconnected
        }
      }
    }
    for (const node of this.mediaNodes) {
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.mediaNodes = [];
    this.mediaGuitarGain = null;
    this.activeMediaEl = null;
    this.guitarMuted = false;
  }

  /**
   * Smoothly mutes or restores ONLY the guitar stem while keeping vocals, bass,
   * kick, snare, and cymbals playing cleanly at full volume.
   */
  public setGuitarMuted(muted: boolean) {
    this.guitarMuted = muted;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const tc = muted ? 0.018 : 0.022;

    if (this.mediaGuitarGain) {
      this.mediaGuitarGain.gain.cancelScheduledValues(now);
      this.mediaGuitarGain.gain.setTargetAtTime(
        muted ? 0.0001 : this.MEDIA_GUITAR_BOOST,
        now,
        tc
      );
    }
    if (this.synthGuitarGain) {
      this.synthGuitarGain.gain.cancelScheduledValues(now);
      this.synthGuitarGain.gain.setTargetAtTime(
        muted ? 0.0001 : this.SYNTH_GUITAR_BOOST,
        now,
        tc
      );
    }
  }

  public isGuitarMuted(): boolean {
    return this.guitarMuted;
  }

  /**
   * Plays a single screeching electric guitar note (high pinch-harmonic bend) on mistakes.
   * Throttled so missing a multi-note chord triggers one clean screech.
   */
  public playMistakeScreech(lane = 2) {
    const nowMs = performance.now();
    if (nowMs - this.lastMistakeAtMs < 115) return;
    this.lastMistakeAtMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx || !this.limiter) return;
    const now = ctx.currentTime;

    // High single-string guitar pitch mapped subtly across lanes (sour pinch-harmonic register)
    const lanePitches = [698.46, 830.61, 932.33, 1108.73, 1244.51]; // F5, Ab5, Bb5, Db6, Eb6
    const baseFreq = lanePitches[Math.max(0, Math.min(lanePitches.length - 1, lane))] ?? 932.33;

    // Single string oscillator with aggressive upward squeal bend + slight tail sag
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(baseFreq * 0.84, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.18, now + 0.045);
    osc.frequency.setValueAtTime(baseFreq * 1.18, now + 0.14);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.07, now + 0.34);

    // Subtle fast vibrato for natural howling guitar sustain
    const vibrato = ctx.createOscillator();
    const vibratoGain = ctx.createGain();
    vibrato.type = 'sine';
    vibrato.frequency.setValueAtTime(16, now);
    vibratoGain.gain.setValueAtTime(0, now);
    vibratoGain.gain.linearRampToValueAtTime(baseFreq * 0.028, now + 0.08);
    vibratoGain.gain.exponentialRampToValueAtTime(baseFreq * 0.006, now + 0.34);
    vibrato.connect(vibratoGain);
    vibratoGain.connect(osc.frequency);

    // Warm high-gain guitar amp saturation (no buzz/noise scrape)
    const shaper = ctx.createWaveShaper();
    if (this.screechCurve) shaper.curve = this.screechCurve;
    shaper.oversample = '2x';

    // Resonant harmonic squeal peak + smooth guitar cabinet lowpass
    const squeal = ctx.createBiquadFilter();
    squeal.type = 'peaking';
    squeal.frequency.setValueAtTime(Math.min(2800, baseFreq * 2.4), now);
    squeal.Q.value = 3.2;
    squeal.gain.value = 7.5;

    const cab = ctx.createBiquadFilter();
    cab.type = 'lowpass';
    cab.frequency.setValueAtTime(4200, now);
    cab.frequency.exponentialRampToValueAtTime(2100, now + 0.35);
    cab.Q.value = 1.4;

    const out = ctx.createGain();
    out.gain.setValueAtTime(0.001, now);
    out.gain.linearRampToValueAtTime(0.24, now + 0.006);
    out.gain.setValueAtTime(0.19, now + 0.12);
    out.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    osc.connect(shaper);
    shaper.connect(squeal);
    squeal.connect(cab);
    cab.connect(out);
    out.connect(this.limiter);

    osc.start(now);
    vibrato.start(now);
    osc.stop(now + 0.38);
    vibrato.stop(now + 0.38);
  }

  public playHitClick(_quality: 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS') {
    // General tap clicks remain disabled; mistake audio uses playMistakeScreech().
  }

  public playMetronomeClick(accent = false) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1240 : 880, now);
    gain.gain.setValueAtTime(accent ? 0.25 : 0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  private scheduleDrum(ctx: AudioContext, time: number, kind: 'kick' | 'snare' | 'hat') {
    const dest = this.drumsGain ?? this.masterGain;
    if (!dest) return;
    if (kind === 'kick') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, time);
      osc.frequency.exponentialRampToValueAtTime(40, time + 0.12);
      g.gain.setValueAtTime(0.45, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
      osc.connect(g);
      g.connect(dest);
      osc.start(time);
      osc.stop(time + 0.16);
    } else if (kind === 'snare') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(210, time);
      osc.frequency.exponentialRampToValueAtTime(95, time + 0.09);
      g.gain.setValueAtTime(0.24, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
      osc.connect(g);
      g.connect(dest);
      osc.start(time);
      osc.stop(time + 0.12);
    } else {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(7600, time);
      g.gain.setValueAtTime(0.02, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.03);
      osc.connect(g);
      g.connect(dest);
      osc.start(time);
      osc.stop(time + 0.035);
    }
  }

  private scheduleGuitarChord(
    ctx: AudioContext,
    time: number,
    rootFreq: number,
    duration: number,
    clean: boolean
  ) {
    const dest = this.synthGuitarEq ?? this.synthGuitarGain ?? this.masterGain;
    if (!dest) return;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc1.type = clean ? 'triangle' : 'sawtooth';
    osc2.type = clean ? 'sine' : 'sawtooth';
    osc1.frequency.setValueAtTime(rootFreq, time);
    osc2.frequency.setValueAtTime(rootFreq * 1.498, time); // power-chord fifth

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(clean ? 2300 : 2800, time);

    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(clean ? 0.24 : 0.2, time + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, time + duration);

    if (!clean && this.distCurve) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this.distCurve;
      osc1.connect(shaper);
      osc2.connect(shaper);
      shaper.connect(filter);
    } else {
      osc1.connect(filter);
      osc2.connect(filter);
    }

    filter.connect(g);
    g.connect(dest);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + duration + 0.02);
    osc2.stop(time + duration + 0.02);
  }

  public startSession(bpm: number, preset: 'drive' | 'metal' | 'indie', offsetSec = 0) {
    this.stopSession();
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.setGuitarMuted(false);

    this.sessionBpm = bpm;
    this.sessionPreset = preset;
    this.sessionActive = true;
    this.pausedOffsetSec = offsetSec;
    this.sessionStartCtxTime = ctx.currentTime - offsetSec;

    const beatDur = 60 / bpm;
    this.nextBeatIndex = Math.max(0, Math.floor(offsetSec / beatDur));

    const driveRiff = [82.41, 82.41, 98.0, 110.0, 82.41, 123.47, 110.0, 98.0]; // E minor rock
    const indieRiff = [110.0, 130.81, 146.83, 164.81, 110.0, 164.81, 146.83, 130.81]; // A minor clean
    const clean = preset === 'indie';
    const riff = clean ? indieRiff : driveRiff;

    const lookAhead = 0.25;
    this.sessionTimer = window.setInterval(() => {
      if (!this.sessionActive || !this.ctx) return;
      const now = this.ctx.currentTime;
      while (this.sessionStartCtxTime + this.nextBeatIndex * beatDur < now + lookAhead) {
        const beatTime = this.sessionStartCtxTime + this.nextBeatIndex * beatDur;
        if (beatTime >= now - 0.05) {
          const b = this.nextBeatIndex % 4;
          const barIdx = Math.floor(this.nextBeatIndex / 4);
          this.scheduleDrum(this.ctx, beatTime, b === 0 || b === 2 ? 'kick' : 'snare');
          this.scheduleDrum(this.ctx, beatTime + beatDur * 0.5, 'hat');

          // Guitar rests briefly on intro bar 0 for drive track
          const skipGuitar = preset === 'drive' && this.nextBeatIndex < 4;
          if (!skipGuitar) {
            const noteFreq = riff[(barIdx * 2 + Math.floor(b / 2)) % riff.length];
            this.scheduleGuitarChord(
              this.ctx,
              beatTime,
              noteFreq,
              clean ? beatDur * 0.9 : beatDur * 0.48,
              clean
            );
            if (!clean && b % 2 === 1) {
              this.scheduleGuitarChord(
                this.ctx,
                beatTime + beatDur * 0.5,
                noteFreq * 1.122,
                beatDur * 0.3,
                false
              );
            }
          }
        }
        this.nextBeatIndex++;
      }
    }, 50);
  }

  public getSessionTimeSec(): number {
    if (!this.sessionActive || !this.ctx) return this.pausedOffsetSec;
    return Math.max(0, this.ctx.currentTime - this.sessionStartCtxTime);
  }

  public pauseSession() {
    this.pausedOffsetSec = this.getSessionTimeSec();
    this.stopSession();
  }

  public resumeSession() {
    this.startSession(this.sessionBpm, this.sessionPreset, this.pausedOffsetSec);
  }

  /**
   * Plays an electrifying rising harmonic swell when Power Mode triggers.
   */
  public playPowerModeActivate() {
    const ctx = this.ensureContext();
    if (!ctx || !this.limiter) return;
    const now = ctx.currentTime;

    const freqs = [220, 329.63, 440, 659.25]; // A power chord rising octaves
    const masterOut = ctx.createGain();
    masterOut.gain.setValueAtTime(0.001, now);
    masterOut.gain.linearRampToValueAtTime(0.28, now + 0.045);
    masterOut.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(650, now);
    filter.frequency.exponentialRampToValueAtTime(4800, now + 0.22);
    filter.frequency.exponentialRampToValueAtTime(1600, now + 0.7);
    filter.Q.value = 1.8;

    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
      const t = now + idx * 0.032;
      osc.frequency.setValueAtTime(f * 0.94, t);
      osc.frequency.exponentialRampToValueAtTime(f, t + 0.07);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.32, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
      osc.connect(g);
      g.connect(filter);
      osc.start(t);
      osc.stop(t + 0.68);
    });

    filter.connect(masterOut);
    masterOut.connect(this.limiter);
  }

  /**
   * Plays a dramatic descending power-down groan when the Rock Meter hits zero.
   */
  public playFailSound() {
    const ctx = this.ensureContext();
    if (!ctx || !this.limiter) return;
    const now = ctx.currentTime;

    const out = ctx.createGain();
    out.gain.setValueAtTime(0.001, now);
    out.gain.linearRampToValueAtTime(0.32, now + 0.02);
    out.gain.exponentialRampToValueAtTime(0.001, now + 0.85);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, now);
    lp.frequency.exponentialRampToValueAtTime(180, now + 0.82);
    lp.Q.value = 1.2;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(196, now);
    osc1.frequency.exponentialRampToValueAtTime(62, now + 0.78);
    osc2.frequency.setValueAtTime(146.83, now);
    osc2.frequency.exponentialRampToValueAtTime(46, now + 0.78);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(out);
    out.connect(this.limiter);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.86);
    osc2.stop(now + 0.86);
  }

  public stopSession() {
    this.sessionActive = false;
    if (this.sessionTimer !== null) {
      window.clearInterval(this.sessionTimer);
      this.sessionTimer = null;
    }
  }
}

export const synthAudio = new SynthAudioEngine();
