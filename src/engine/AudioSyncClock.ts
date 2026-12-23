/**
 * Dual-Gain Phase-Locked Loop (PLL) audio clock synchronizer.
 * Smoothly blends monotonic high-precision performance.now() frames with coarse
 * external media clocks (e.g. YouTube IFrame getCurrentTime polling at 4-10Hz).
 * Uses a fast lock-in gain during the first 2.5s of playback to eliminate initial
 * YouTube buffering skew, then tightens to silky low-jitter tracking at 120 FPS.
 */
export class AudioSyncClock {
  private virtualTimeSec = 0;
  private lastPerfMs = 0;
  private running = false;
  private offsetSec = 0;
  private lastExternalSampleSec: number | null = null;
  private lastExternalSamplePerfMs = 0;
  private playStartPerfMs = 0;
  private hasStartedAdvancing = false;

  public setOffsetMs(ms: number) {
    this.offsetSec = ms / 1000;
  }

  public start(initialSec = 0) {
    this.virtualTimeSec = initialSec;
    this.lastPerfMs = performance.now();
    this.playStartPerfMs = this.lastPerfMs;
    this.lastExternalSampleSec = null;
    this.lastExternalSamplePerfMs = this.lastPerfMs;
    this.hasStartedAdvancing = initialSec > 0.05;
    this.running = true;
  }

  public pause() {
    if (this.running) {
      this.advanceInternal();
      this.running = false;
    }
  }

  public seek(sec: number) {
    this.virtualTimeSec = sec;
    this.lastPerfMs = performance.now();
    this.lastExternalSampleSec = sec;
    this.lastExternalSamplePerfMs = this.lastPerfMs;
    this.hasStartedAdvancing = sec > 0.05;
  }

  private advanceInternal(): number {
    const now = performance.now();
    if (!this.running) {
      this.lastPerfMs = now;
      return this.virtualTimeSec;
    }
    const dt = Math.min(0.08, Math.max(0, (now - this.lastPerfMs) / 1000));
    this.lastPerfMs = now;
    this.virtualTimeSec += dt;
    return this.virtualTimeSec;
  }

  /**
   * Called once per animation frame with the latest raw time reported by the audio source.
   */
  public tick(externalAudioTimeSec: number | null, isAudioPlaying: boolean): number {
    const now = performance.now();
    if (!this.running || !isAudioPlaying) {
      this.lastPerfMs = now;
      return this.virtualTimeSec - this.offsetSec;
    }

    // Hold highway right at 0.00s until external media actually starts emitting frames > 0.01s
    // (fixes YouTube mobile Chrome's 300-700ms initial buffer lag!)
    if (
      !this.hasStartedAdvancing &&
      externalAudioTimeSec !== null &&
      externalAudioTimeSec <= 0.02
    ) {
      this.virtualTimeSec = 0;
      this.lastPerfMs = now;
      this.playStartPerfMs = now;
      return -this.offsetSec;
    }
    this.hasStartedAdvancing = true;

    this.advanceInternal();

    if (externalAudioTimeSec !== null && Number.isFinite(externalAudioTimeSec)) {
      // Only perform phase corrections when the external player actually emits a NEW time reading,
      // preventing saw-tooth pull-back between coarse YouTube ticks!
      const isFreshSample =
        this.lastExternalSampleSec === null ||
        Math.abs(externalAudioTimeSec - this.lastExternalSampleSec) > 0.003;

      if (isFreshSample) {
        this.lastExternalSampleSec = externalAudioTimeSec;
        this.lastExternalSamplePerfMs = now;

        const drift = externalAudioTimeSec - this.virtualTimeSec;
        const absDrift = Math.abs(drift);
        const inWarmup = now - this.playStartPerfMs < 2600;

        if (absDrift > 0.22) {
          // Hard resync on seek, ad skip, or stall
          this.virtualTimeSec = externalAudioTimeSec;
        } else if (absDrift > 0.008) {
          // Fast lock-in during startup, silky low-jitter tracking afterward
          const gain = inWarmup ? 0.36 : 0.12;
          this.virtualTimeSec += drift * gain;
        }
      } else if (now - this.lastExternalSamplePerfMs > 1200) {
        // Stalled buffer safeguard: stop advancing if player freezes
        this.virtualTimeSec = Math.min(this.virtualTimeSec, externalAudioTimeSec + 0.05);
      }
    }

    return this.virtualTimeSec - this.offsetSec;
  }

  public getRawTime(): number {
    return this.virtualTimeSec;
  }
}
