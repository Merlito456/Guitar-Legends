import type { ChartNote, CompiledChart, Difficulty, GameHudSnapshot, HitJudgment } from '../types/game';
import { LANE_META } from '../types/game';
import { AudioSyncClock } from './AudioSyncClock';
import { synthAudio } from './synthAudio';
import {
  GamepadPoller,
  triggerGamepadRumble,
  type ControllerConfig,
} from './GamepadManager';
import {
  createGuitaristShadowState,
  drawGuitaristShadow,
  notifyGuitaristPlayerHit,
  resetGuitaristShadow,
  updateGuitaristShadow,
} from './guitaristShadow';
import { crowdAudio } from './crowdAudio';
import {
  createCrowdState,
  drawCrowdSilhouettes,
  resetCrowdState,
  triggerCrowdReaction,
  updateCrowdVisuals,
} from './crowdVisuals';

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface HitRing {
  active: boolean;
  lane: number;
  life: number;
  maxLife: number;
  color: string;
}

interface FloatingText {
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface EngineCallbacks {
  getExternalTimeSec: () => number | null;
  isExternalPlaying: () => boolean;
  onHudUpdate: (snapshot: GameHudSnapshot) => void;
  onSongEnd: (finalSnapshot: GameHudSnapshot) => void;
  onActiveLanesChange?: (lanes: boolean[]) => void;
  onControllerPause?: () => void;
  onControllerConfirm?: () => void;
  onControllerBack?: () => void;
  onControllerRestart?: () => void;
  onControllerDirPress?: (dir: 'up' | 'down' | 'left' | 'right') => void;
  onCountdownComplete?: () => void;
}

const PARTICLE_POOL_SIZE = 180;
const RING_POOL_SIZE = 20;

const LANE_DARK_SHADE = ['#0B5E2E', '#7A1616', '#8C5205', '#173A85', '#4C1D95'];
const LANE_LIGHT_TINT = ['#86EFAC', '#FCA5A5', '#FDE68A', '#93C5FD', '#D8B4FE'];

const DIFFICULTY_TUNING: Record<
  Difficulty,
  {
    perfectWindow: number;
    greatWindow: number;
    goodWindow: number;
    missThreshold: number;
    speedMult: number;
    missDrain: number;
    ghostDrain: number;
    hitRecoverMult: number;
  }
> = {
  easy: {
    perfectWindow: 0.078,
    greatWindow: 0.138,
    goodWindow: 0.195,
    missThreshold: 0.215,
    speedMult: 0.84,
    missDrain: 2.8,
    ghostDrain: 1.2,
    hitRecoverMult: 1.25,
  },
  medium: {
    perfectWindow: 0.066,
    greatWindow: 0.12,
    goodWindow: 0.17,
    missThreshold: 0.19,
    speedMult: 0.96,
    missDrain: 3.8,
    ghostDrain: 1.8,
    hitRecoverMult: 1.1,
  },
  hard: {
    perfectWindow: 0.056,
    greatWindow: 0.104,
    goodWindow: 0.15,
    missThreshold: 0.17,
    speedMult: 1.08,
    missDrain: 4.8,
    ghostDrain: 2.4,
    hitRecoverMult: 1.0,
  },
  expert: {
    perfectWindow: 0.046,
    greatWindow: 0.088,
    goodWindow: 0.132,
    missThreshold: 0.152,
    speedMult: 1.2,
    missDrain: 5.8,
    ghostDrain: 3.0,
    hitRecoverMult: 0.9,
  },
};

export class GuitarGameEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private chart: CompiledChart;
  private callbacks: EngineCallbacks;
  private clock = new AudioSyncClock();
  private gamepadPoller = new GamepadPoller();

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private fpsTargetIntervalMs = 0;
  private smoothedFps = 60;
  private lastHudEmitMs = 0;

  // Dimensions
  private width = 390;
  private height = 844;
  private dpr = 1;

  // Highway geometry cached per resize
  private horizonY = 180;
  private hitLineY = 670;
  private topWidth = 110;
  private bottomWidth = 360;
  private centerX = 195;
  private isLandscapePhone = false;

  // Player tuning
  private highwaySpeed = 1.1;
  private hapticsEnabled = true;
  private hitSoundEnabled = true;
  private controllerConfig: ControllerConfig;

  // Live state
  private phase: GameHudSnapshot['phase'] = 'loading';
  private countdownValue = 5;
  private countdownEndMs = 0;
  private countdownRemainingMs = 5000;
  private pausedFromCountdown = false;
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private multiplier = 1;
  private rockMeter = 50;
  private overdrive = 0;
  private overdriveActive = false;
  private failed = false;
  private perfectCount = 0;
  private greatCount = 0;
  private goodCount = 0;
  private missCount = 0;
  private lastJudgment: HitJudgment | null = null;
  private currentSectionIdx = 0;
  private shakeTime = 0;
  private shakeIntensity = 0;
  private whammyAmount = 0;
  private animTimeSec = 0;

  // Input state
  private lanePressed: boolean[];
  private laneFlash: number[];
  private laneImpact: number[];
  private laneDepress: number[]; // smooth 3D plunger spring 0..1
  private searchStartIdx = 0;

  // Pre-allocated object pools (zero GC during solos)
  private particles: Particle[] = [];
  private particleCursor = 0;
  private hitRings: HitRing[] = [];
  private ringCursor = 0;
  private judgmentPop: FloatingText | null = null;

  // Pre-rendered brushed gunmetal texture (zero per-frame allocations)
  private metalPattern: CanvasPattern | null = null;

  // Backlit stage silhouette guitarist shadowing the song
  private guitarist = createGuitaristShadowState();

  // Live concert audience audio + silhouettes reacting to gameplay
  private crowd = createCrowdState();
  private lastBeatIndex = -1;
  private consecutiveMisses = 0;
  private wasInDanger = false;
  private lastCheerMilestone = 0;

  // Hit windows & difficulty tuning
  private perfectWindow = 0.056;
  private greatWindow = 0.104;
  private goodWindow = 0.15;
  private missThreshold = 0.17;
  private difficultySpeedMult = 1.0;
  private missDrain = 4.8;
  private ghostDrain = 2.4;
  private hitRecoverMult = 1.0;

  constructor(
    canvas: HTMLCanvasElement,
    chart: CompiledChart,
    callbacks: EngineCallbacks,
    options: {
      audioOffsetMs: number;
      highwaySpeed: number;
      hapticsEnabled: boolean;
      hitSoundEnabled: boolean;
      fpsMode: 'auto' | '120' | '60';
      controller: ControllerConfig;
    }
  ) {
    this.canvas = canvas;
    const context = canvas.getContext('2d', { alpha: true });
    if (!context) {
      throw new Error('Could not initialize 2D canvas context.');
    }
    this.ctx = context;
    this.chart = {
      ...chart,
      notes: chart.notes.map((n) => ({ ...n, state: 'pending', sustainProgress: 0 })),
    };
    this.callbacks = callbacks;
    this.controllerConfig = options.controller;

    this.clock.setOffsetMs(options.audioOffsetMs);
    this.highwaySpeed = options.highwaySpeed;
    this.hapticsEnabled = options.hapticsEnabled;
    this.hitSoundEnabled = options.hitSoundEnabled;
    this.fpsTargetIntervalMs = options.fpsMode === '60' ? 1000 / 60 : 0;

    const tuning = DIFFICULTY_TUNING[chart.difficulty];
    this.perfectWindow = tuning.perfectWindow;
    this.greatWindow = tuning.greatWindow;
    this.goodWindow = tuning.goodWindow;
    this.missThreshold = tuning.missThreshold;
    this.difficultySpeedMult = tuning.speedMult;
    this.missDrain = tuning.missDrain;
    this.ghostDrain = tuning.ghostDrain;
    this.hitRecoverMult = tuning.hitRecoverMult;

    this.lanePressed = new Array(chart.laneCount).fill(false);
    this.laneFlash = new Array(chart.laneCount).fill(0);
    this.laneImpact = new Array(chart.laneCount).fill(0);
    this.laneDepress = new Array(chart.laneCount).fill(0);

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 0.4,
        size: 3,
        color: '#F59E0B',
      });
    }
    for (let i = 0; i < RING_POOL_SIZE; i++) {
      this.hitRings.push({
        active: false,
        lane: 0,
        life: 0,
        maxLife: 0.35,
        color: '#F59E0B',
      });
    }

    this.metalPattern = this.buildBrushedMetalPattern();
    this.resize();
  }

  private buildBrushedMetalPattern(): CanvasPattern | null {
    const tex = document.createElement('canvas');
    tex.width = 160;
    tex.height = 160;
    const tctx = tex.getContext('2d');
    if (!tctx) return null;

    // Base dark titanium-gunmetal fill
    tctx.fillStyle = 'rgba(26, 32, 44, 0.34)';
    tctx.fillRect(0, 0, tex.width, tex.height);

    // Deterministic horizontal brushed steel micro-grain
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let y = 0; y < tex.height; y++) {
      const bright = rand() > 0.45;
      const alpha = 0.025 + rand() * 0.065;
      tctx.fillStyle = bright
        ? `rgba(226, 232, 240, ${alpha.toFixed(3)})`
        : `rgba(2, 6, 14, ${(alpha * 1.4).toFixed(3)})`;
      tctx.fillRect(0, y, tex.width, 1);

      if (rand() > 0.86) {
        const sx = Math.floor(rand() * tex.width * 0.6);
        const sw = 24 + Math.floor(rand() * 72);
        tctx.fillStyle = `rgba(248, 250, 252, ${(0.05 + rand() * 0.08).toFixed(3)})`;
        tctx.fillRect(sx, y, sw, 1);
      }
    }

    return this.ctx.createPattern(tex, 'repeat');
  }

  public updateSettings(opts: {
    audioOffsetMs: number;
    highwaySpeed: number;
    hapticsEnabled: boolean;
    hitSoundEnabled: boolean;
    fpsMode: 'auto' | '120' | '60';
    controller: ControllerConfig;
  }) {
    this.clock.setOffsetMs(opts.audioOffsetMs);
    this.highwaySpeed = opts.highwaySpeed;
    this.hapticsEnabled = opts.hapticsEnabled;
    this.hitSoundEnabled = opts.hitSoundEnabled;
    this.fpsTargetIntervalMs = opts.fpsMode === '60' ? 1000 / 60 : 0;
    this.controllerConfig = opts.controller;
  }

  public resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(300, rect.width || window.innerWidth);
    this.height = Math.max(260, rect.height || window.innerHeight);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const isLandscapePhone = this.width > this.height && this.height < 520;
    const isDesktop = this.width >= 1024;
    const isWide = this.width >= 640;
    this.isLandscapePhone = isLandscapePhone;
    this.centerX = this.width / 2;

    if (isLandscapePhone) {
      this.horizonY = this.height * 0.27;
      this.hitLineY = this.height - Math.max(64, this.height * 0.17);
      this.bottomWidth = Math.min(620, this.width * 0.60);
      this.topWidth = this.bottomWidth * 0.36;
    } else if (isDesktop) {
      this.horizonY = this.height * 0.38;
      this.hitLineY = this.height - Math.max(94, this.height * 0.13);
      this.bottomWidth = Math.min(640, this.width * 0.50);
      this.topWidth = this.bottomWidth * 0.42;
    } else if (isWide) {
      this.horizonY = this.height * 0.38;
      this.hitLineY = this.height - Math.max(96, this.height * 0.135);
      this.bottomWidth = Math.min(580, this.width * 0.62);
      this.topWidth = this.bottomWidth * 0.42;
    } else {
      this.horizonY = this.height * 0.38;
      this.hitLineY = this.height - Math.max(92, this.height * 0.14);
      this.bottomWidth = Math.min(560, this.width * 0.94);
      this.topWidth = this.bottomWidth * 0.44;
    }
  }

  /**
   * Starts the render loop immediately (so pre-start / controller presses animate 3D receptors live).
   */
  public startRenderIdle() {
    this.lastFrameMs = performance.now();
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  public start(skipCountdown = false, countdownDurationMs = 5000) {
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.multiplier = 1;
    this.rockMeter = 50;
    this.overdrive = 0;
    this.overdriveActive = false;
    this.failed = false;
    this.perfectCount = 0;
    this.greatCount = 0;
    this.goodCount = 0;
    this.missCount = 0;
    this.lastJudgment = null;
    this.searchStartIdx = 0;
    this.currentSectionIdx = 0;
    synthAudio.setGuitarMuted(false);
    resetGuitaristShadow(this.guitarist);
    resetCrowdState(this.crowd);
    crowdAudio.reset();
    this.lastBeatIndex = -1;
    this.consecutiveMisses = 0;
    this.wasInDanger = false;
    this.lastCheerMilestone = 0;
    this.gamepadPoller.reset();
    for (let i = 0; i < this.chart.notes.length; i++) {
      this.chart.notes[i].state = 'pending';
      this.chart.notes[i].sustainProgress = 0;
    }

    if (skipCountdown || countdownDurationMs <= 50) {
      this.pausedFromCountdown = false;
      this.countdownValue = 0;
      this.countdownRemainingMs = 0;
      this.phase = 'playing';
      this.clock.start(0);
      crowdAudio.startBed();
    } else {
      const clampedMs = Math.max(250, Math.round(countdownDurationMs));
      this.pausedFromCountdown = false;
      this.phase = 'countdown';
      this.countdownValue = Math.max(1, Math.ceil(clampedMs / 1000));
      this.countdownRemainingMs = clampedMs;
      this.countdownEndMs = performance.now() + clampedMs;
      this.clock.seek(0);
    }

    this.lastFrameMs = performance.now();
    this.emitHud(true);
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  public setPhase(phase: GameHudSnapshot['phase']): GameHudSnapshot['phase'] {
    if (phase === 'paused') {
      if (this.phase === 'countdown') {
        this.pausedFromCountdown = true;
        this.countdownRemainingMs = Math.max(0, this.countdownEndMs - performance.now());
      } else {
        this.pausedFromCountdown = false;
        this.clock.pause();
      }
      this.phase = 'paused';
      crowdAudio.pauseBed();
      this.emitHud(true);
      return this.phase;
    }

    if (phase === 'playing' && this.phase === 'paused') {
      if (this.pausedFromCountdown && this.countdownRemainingMs > 0) {
        this.pausedFromCountdown = false;
        this.countdownEndMs = performance.now() + this.countdownRemainingMs;
        this.countdownValue = Math.max(1, Math.min(5, Math.ceil(this.countdownRemainingMs / 1000)));
        this.phase = 'countdown';
        this.emitHud(true);
        return this.phase;
      }
      this.pausedFromCountdown = false;
      this.clock.start(this.clock.getRawTime());
      crowdAudio.resumeBed();
    }

    this.phase = phase;
    this.emitHud(true);
    return this.phase;
  }

  public getPhase(): GameHudSnapshot['phase'] {
    return this.phase;
  }

  public finishSong(failed = false) {
    if (this.phase === 'ended' || this.phase === 'loading') return;
    synthAudio.setGuitarMuted(false);
    this.pausedFromCountdown = false;
    this.failed = failed;
    this.phase = 'ended';
    this.countdownValue = 0;
    if (failed) {
      this.rockMeter = 0;
      this.overdriveActive = false;
      synthAudio.playFailSound();
      if (this.hapticsEnabled && navigator.vibrate) {
        navigator.vibrate([80, 40, 120]);
      }
      if (this.controllerConfig.rumbleEnabled) {
        triggerGamepadRumble(0.95, 380);
      }
    }
    const finalGrade: GameHudSnapshot['grade'] = failed ? 'F' : this.calculateGrade();
    crowdAudio.stopBed();
    crowdAudio.playEncoreApplause(finalGrade);
    if (failed) {
      triggerCrowdReaction(this.crowd, 'boo', 1.0);
    } else {
      triggerCrowdReaction(this.crowd, 'cheer', 1.0);
      triggerCrowdReaction(this.crowd, 'clap', 0.9);
    }
    const finalSnapshot: GameHudSnapshot = {
      phase: 'ended',
      countdownValue: 0,
      currentTimeSec: failed ? this.clock.getRawTime() : this.chart.durationSec,
      durationSec: this.chart.durationSec,
      score: Math.round(this.score),
      combo: this.combo,
      maxCombo: this.maxCombo,
      multiplier: this.multiplier,
      rockMeter: Math.round(this.rockMeter),
      overdrive: Math.round(this.overdrive),
      overdriveActive: false,
      perfectCount: this.perfectCount,
      greatCount: this.greatCount,
      goodCount: this.goodCount,
      missCount: this.missCount,
      accuracy: this.getAccuracy(),
      sectionName: failed ? 'Failed' : 'Complete',
      guitarActive: false,
      lastJudgment: this.lastJudgment,
      fps: Math.round(this.smoothedFps),
      grade: finalGrade,
      failed,
    };
    this.emitHud(true);
    this.callbacks.onSongEnd(finalSnapshot);
  }

  public destroy() {
    synthAudio.setGuitarMuted(false);
    crowdAudio.stopBed();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public triggerOverdrive() {
    if (this.phase !== 'playing') return;
    if (!this.overdriveActive && this.overdrive >= 100) {
      this.overdriveActive = true;
      this.shakeTime = 0.24;
      this.shakeIntensity = 3.2;
      synthAudio.playPowerModeActivate();
      crowdAudio.playCheer(1.0);
      triggerCrowdReaction(this.crowd, 'cheer', 1.0);
      triggerCrowdReaction(this.crowd, 'ooh', 0.9);
      if (this.hapticsEnabled && navigator.vibrate) {
        navigator.vibrate([25, 30, 25]);
      }
      if (this.controllerConfig.rumbleEnabled) {
        triggerGamepadRumble(0.85, 220);
      }
      this.judgmentPop = {
        text: 'POWER MODE!',
        color: '#FBBF24',
        life: 1.0,
        maxLife: 1.0,
        scale: 1.32,
      };
      this.emitHud(true);
    }
  }

  public pressLane(lane: number) {
    if (lane < 0 || lane >= this.chart.laneCount) return;
    if (this.lanePressed[lane]) return;
    this.lanePressed[lane] = true;
    this.laneFlash[lane] = 1;
    this.callbacks.onActiveLanesChange?.(this.lanePressed.slice());

    if (this.phase !== 'playing') return;

    const songTime = this.clock.tick(
      this.callbacks.getExternalTimeSec(),
      this.callbacks.isExternalPlaying()
    );

    let bestNote: ChartNote | null = null;
    let bestAbsDiff = Infinity;

    for (let i = this.searchStartIdx; i < this.chart.notes.length; i++) {
      const note = this.chart.notes[i];
      if (note.timeSec > songTime + this.missThreshold) break;
      if (note.state !== 'pending' || note.lane !== lane) continue;
      const absDiff = Math.abs(note.timeSec - songTime);
      if (absDiff < bestAbsDiff) {
        bestAbsDiff = absDiff;
        bestNote = note;
      }
    }

    if (bestNote && bestAbsDiff <= this.goodWindow) {
      let judgment: HitJudgment = 'GOOD';
      let basePoints = 50;
      if (bestAbsDiff <= this.perfectWindow) {
        judgment = 'PERFECT';
        basePoints = 100;
        this.perfectCount++;
        this.rockMeter = Math.min(
          100,
          this.rockMeter + (this.overdriveActive ? 3.7 : 2.5) * this.hitRecoverMult
        );
        this.overdrive = Math.min(100, this.overdrive + (this.overdriveActive ? 0 : 6.5));
      } else if (bestAbsDiff <= this.greatWindow) {
        judgment = 'GREAT';
        basePoints = 75;
        this.greatCount++;
        this.rockMeter = Math.min(
          100,
          this.rockMeter + (this.overdriveActive ? 2.4 : 1.6) * this.hitRecoverMult
        );
        this.overdrive = Math.min(100, this.overdrive + (this.overdriveActive ? 0 : 4.0));
      } else {
        this.goodCount++;
        this.rockMeter = Math.min(
          100,
          this.rockMeter + (this.overdriveActive ? 1.0 : 0.6) * this.hitRecoverMult
        );
        this.overdrive = Math.min(100, this.overdrive + (this.overdriveActive ? 0 : 1.5));
      }

      this.combo++;
      this.consecutiveMisses = 0;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.multiplier = Math.min(4, 1 + Math.floor(this.combo / 10));
      const odMult = this.overdriveActive ? 2 : 1;
      this.score += basePoints * this.multiplier * odMult;
      this.lastJudgment = judgment;

      // Audience celebrates streak milestones & danger-zone comebacks
      if (this.wasInDanger && this.rockMeter >= 38) {
        this.wasInDanger = false;
        crowdAudio.playRecoveryOoh();
        triggerCrowdReaction(this.crowd, 'ooh', 0.95);
      }
      if (
        this.combo >= 15 &&
        this.combo > this.lastCheerMilestone &&
        (this.combo === 15 || this.combo === 30 || this.combo === 50 || this.combo % 50 === 0)
      ) {
        this.lastCheerMilestone = this.combo;
        const cheerStrength = Math.min(1.1, 0.55 + this.combo / 120);
        crowdAudio.playCheer(cheerStrength);
        triggerCrowdReaction(this.crowd, 'cheer', cheerStrength);
      }

      if (bestNote.durationSec > 0.12) {
        bestNote.state = 'holding';
      } else {
        bestNote.state = 'hit';
      }

      // Immediately restore isolated guitar stem on the next right note
      if (synthAudio.isGuitarMuted()) {
        synthAudio.setGuitarMuted(false);
      }
      this.laneImpact[lane] = 1;
      notifyGuitaristPlayerHit(
        this.guitarist,
        lane,
        this.chart.laneCount,
        false,
        judgment === 'PERFECT',
        songTime
      );
      this.spawnHitBurst(lane, judgment);
      if (this.hapticsEnabled && navigator.vibrate) {
        navigator.vibrate(judgment === 'PERFECT' ? 14 : 9);
      }
      if (this.controllerConfig.rumbleEnabled && judgment === 'PERFECT') {
        triggerGamepadRumble(0.28, 45);
      }

      const popColor =
        judgment === 'PERFECT' ? '#FBBF24' : judgment === 'GREAT' ? '#4ADE80' : '#93C5FD';
      this.judgmentPop = {
        text: judgment,
        color: popColor,
        life: 0.48,
        maxLife: 0.48,
        scale: judgment === 'PERFECT' ? 1.18 : 1.0,
      };
    } else {
      const activeSec = this.chart.sections[this.currentSectionIdx];
      if (!activeSec || activeSec.guitarActive) {
        this.registerMiss(lane, true);
      }
    }
  }

  private finishHoldingNote(note: ChartNote, songTime: number, released: boolean) {
    const endSec = note.timeSec + note.durationSec;
    const heldSec = Math.max(0, songTime - note.timeSec);
    // Find the next note on the highway to give a little extra grace when transitioning between notes
    let hasCloseNextNote = false;
    for (let i = this.searchStartIdx; i < this.chart.notes.length; i++) {
      const cand = this.chart.notes[i];
      if (cand.timeSec <= note.timeSec + 0.02) continue;
      hasCloseNextNote = cand.timeSec - endSec <= 0.35;
      break;
    }
    const baseTailGrace = Math.min(0.28, Math.max(0.2, note.durationSec * 0.28));
    const tailGraceSec = hasCloseNextNote ? Math.max(baseTailGrace, 0.34) : baseTailGrace;
    const minHoldSec = Math.min(0.18, note.durationSec * 0.45);
    const completionCutSec = Math.max(note.timeSec + minHoldSec, endSec - tailGraceSec);
    const completed = !released || (heldSec >= minHoldSec && songTime >= completionCutSec);
    note.state = 'hit';
    if (completed) {
      note.sustainProgress = 1;
    } else if (this.phase === 'playing') {
      // Silently mute the guitar stem until the next right note (no mistake screech/SFX)
      synthAudio.setGuitarMuted(true);
    }
  }

  public releaseLane(lane: number) {
    if (lane < 0 || lane >= this.chart.laneCount) return;
    if (!this.lanePressed[lane]) return;
    this.lanePressed[lane] = false;
    this.callbacks.onActiveLanesChange?.(this.lanePressed.slice());

    const songTime = this.clock.getRawTime();
    for (let i = this.searchStartIdx; i < this.chart.notes.length; i++) {
      const note = this.chart.notes[i];
      if (note.state === 'holding' && note.lane === lane) {
        this.finishHoldingNote(note, songTime, true);
      }
      if (note.timeSec > songTime + 2) break;
    }
  }

  public releaseAllLanes() {
    let changed = false;
    const songTime = this.clock.getRawTime();
    for (let i = 0; i < this.chart.laneCount; i++) {
      if (this.lanePressed[i]) {
        this.lanePressed[i] = false;
        changed = true;
      }
    }
    if (changed) {
      if (this.phase === 'playing') {
        for (let i = this.searchStartIdx; i < this.chart.notes.length; i++) {
          const note = this.chart.notes[i];
          if (note.state === 'holding') {
            this.finishHoldingNote(note, songTime, true);
          }
          if (note.timeSec > songTime + 2) break;
        }
      }
      this.callbacks.onActiveLanesChange?.(this.lanePressed.slice());
    }
  }

  private registerMiss(lane: number, ghostTap = false) {
    if (!ghostTap) {
      this.missCount++;
      this.rockMeter = Math.max(0, this.rockMeter - this.missDrain);
    } else {
      this.rockMeter = Math.max(0, this.rockMeter - this.ghostDrain);
    }
    this.combo = 0;
    this.multiplier = 1;
    this.lastCheerMilestone = 0;
    this.consecutiveMisses++;
    this.lastJudgment = 'MISS';
    this.shakeTime = 0.1;
    this.shakeIntensity = ghostTap ? 1.2 : 2.2;
    if (this.phase === 'playing') {
      if (ghostTap) {
        synthAudio.playMistakeScreech(lane);
      }
      synthAudio.setGuitarMuted(true);

      // Audience reacts with groans/boos when entering danger zone or stringing misses
      const enteringDanger = !this.wasInDanger && this.rockMeter < 30 && this.rockMeter > 0;
      if (enteringDanger) {
        this.wasInDanger = true;
        crowdAudio.playBoo(0.9);
        triggerCrowdReaction(this.crowd, 'boo', 1.0);
      } else if (this.consecutiveMisses === 3 || (this.consecutiveMisses >= 6 && this.consecutiveMisses % 3 === 0)) {
        const strength = this.consecutiveMisses >= 6 ? 0.85 : 0.45;
        crowdAudio.playBoo(strength);
        triggerCrowdReaction(this.crowd, 'boo', strength);
      } else if (this.rockMeter < 30 && this.rockMeter > 0) {
        triggerCrowdReaction(this.crowd, 'boo', 0.45);
      }
    }
    if (this.hapticsEnabled && navigator.vibrate) {
      navigator.vibrate(24);
    }
    if (this.controllerConfig.rumbleEnabled && !ghostTap) {
      triggerGamepadRumble(0.45, 70);
    }
    this.judgmentPop = {
      text: ghostTap ? 'EARLY' : 'MISS',
      color: '#F87171',
      life: 0.42,
      maxLife: 0.42,
      scale: 0.95,
    };
    if (this.phase === 'playing' && this.rockMeter <= 0) {
      this.finishSong(true);
    }
    void lane;
  }

  private spawnHitBurst(lane: number, judgment: HitJudgment) {
    const x = this.laneCenterAtProgress(lane, 1);
    const y = this.hitLineY;
    const baseColor = this.overdriveActive ? '#FBBF24' : LANE_META[lane].glow;
    const count = judgment === 'PERFECT' ? 22 : judgment === 'GREAT' ? 14 : 7;

    // 3D Expanding hit shockwave ring
    const ring = this.hitRings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % RING_POOL_SIZE;
    ring.active = true;
    ring.lane = lane;
    ring.maxLife = judgment === 'PERFECT' ? 0.34 : 0.25;
    ring.life = ring.maxLife;
    ring.color = this.overdriveActive ? '#FDE68A' : LANE_META[lane].color;

    // Vertical flame & spark eruption (classic Guitar Hero hit flame)
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL_SIZE;
      const angle = -Math.PI * (0.14 + Math.random() * 0.72);
      const speed = 135 + Math.random() * 310;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 20;
      p.y = y - 2 + (Math.random() - 0.5) * 6;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed - 65;
      p.maxLife = 0.26 + Math.random() * 0.24;
      p.life = p.maxLife;
      p.size = 2.8 + Math.random() * 4.2;
      p.color = i % 3 === 0 ? '#FFFFFF' : i % 3 === 1 ? '#FDE68A' : baseColor;
    }
  }

  private spawnSustainSpark(lane: number) {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL_SIZE;
    p.active = true;
    const spread = 18 + this.whammyAmount * 14;
    p.x = this.laneCenterAtProgress(lane, 1) + (Math.random() - 0.5) * spread;
    p.y = this.hitLineY - 2;
    p.vx = (Math.random() - 0.5) * (95 + this.whammyAmount * 120);
    p.vy = -100 - Math.random() * 170;
    p.maxLife = 0.24;
    p.life = p.maxLife;
    p.size = 3.2 + this.whammyAmount * 1.4;
    p.color = this.overdriveActive ? '#FDE68A' : LANE_LIGHT_TINT[lane];
  }

  private getHighwayBoundsAtProgress(progress: number): { left: number; right: number; y: number } {
    const p = Math.max(0, Math.min(1.25, progress));
    const depth = 0.42 * p + 0.58 * Math.pow(p, 1.48);
    const y = this.horizonY + (this.hitLineY - this.horizonY) * depth;
    const width = this.topWidth + (this.bottomWidth - this.topWidth) * depth;
    return {
      left: this.centerX - width / 2,
      right: this.centerX + width / 2,
      y,
    };
  }

  private laneCenterAtProgress(lane: number, progress: number): number {
    const { left, right } = this.getHighwayBoundsAtProgress(progress);
    const laneW = (right - left) / this.chart.laneCount;
    return left + laneW * (lane + 0.5);
  }

  private calculateGrade(): GameHudSnapshot['grade'] {
    const acc = this.getAccuracy();
    if (acc >= 98 && this.missCount === 0) return 'S+';
    if (acc >= 94) return 'S';
    if (acc >= 86) return 'A';
    if (acc >= 75) return 'B';
    if (acc >= 60) return 'C';
    return 'D';
  }

  private getAccuracy(): number {
    const total = this.perfectCount + this.greatCount + this.goodCount + this.missCount;
    if (total === 0) return 100;
    const weighted = this.perfectCount * 1 + this.greatCount * 0.78 + this.goodCount * 0.45;
    return Number(((weighted / total) * 100).toFixed(1));
  }

  private emitHud(force = false) {
    const now = performance.now();
    if (!force && now - this.lastHudEmitMs < 85) return;
    this.lastHudEmitMs = now;

    const sec = this.chart.sections[this.currentSectionIdx];
    this.callbacks.onHudUpdate({
      phase: this.phase,
      countdownValue: this.countdownValue,
      currentTimeSec: this.clock.getRawTime(),
      durationSec: this.chart.durationSec,
      score: Math.round(this.score),
      combo: this.combo,
      maxCombo: this.maxCombo,
      multiplier: this.overdriveActive ? this.multiplier * 2 : this.multiplier,
      rockMeter: Math.round(this.rockMeter),
      overdrive: Math.round(this.overdrive),
      overdriveActive: this.overdriveActive,
      perfectCount: this.perfectCount,
      greatCount: this.greatCount,
      goodCount: this.goodCount,
      missCount: this.missCount,
      accuracy: this.getAccuracy(),
      sectionName: sec ? sec.name : 'Live Track',
      guitarActive: sec ? sec.guitarActive : true,
      lastJudgment: this.lastJudgment,
      fps: Math.round(this.smoothedFps),
      grade: this.failed ? 'F' : this.calculateGrade(),
      failed: this.failed,
    });
  }

  private loop = (nowMs: number) => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawDeltaMs = nowMs - this.lastFrameMs;
    if (this.fpsTargetIntervalMs > 0 && rawDeltaMs < this.fpsTargetIntervalMs * 0.92) {
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, rawDeltaMs / 1000));
    this.lastFrameMs = nowMs;
    this.animTimeSec += dt;
    this.smoothedFps = this.smoothedFps * 0.9 + (1 / dt) * 0.1;

    // Sub-frame controller polling inside 120 FPS game loop (zero latency!)
    this.gamepadPoller.poll(this.controllerConfig, this.chart.laneCount, {
      onLaneDown: (lane) => this.pressLane(lane),
      onLaneUp: (lane) => this.releaseLane(lane),
      onOverdrive: () => this.triggerOverdrive(),
      onPause: () => this.callbacks.onControllerPause?.(),
      onConfirm: () => this.callbacks.onControllerConfirm?.(),
      onBack: () => this.callbacks.onControllerBack?.(),
      onRestart: () => this.callbacks.onControllerRestart?.(),
      onDirPress: (dir) => this.callbacks.onControllerDirPress?.(dir),
      onWhammy: (amt) => {
        this.whammyAmount = amt;
      },
    });

    let songTime = 0;

    if (this.phase === 'countdown') {
      const remaining = this.countdownEndMs - nowMs;
      this.countdownRemainingMs = Math.max(0, remaining);
      const nextCount = Math.max(1, Math.min(5, Math.ceil(remaining / 1000)));
      if (nextCount !== this.countdownValue) {
        this.countdownValue = nextCount;
        this.emitHud(true);
      }
      if (remaining <= 0) {
        this.countdownValue = 0;
        this.phase = 'playing';
        this.clock.start(0);
        crowdAudio.startBed();
        crowdAudio.playCheer(0.45);
        triggerCrowdReaction(this.crowd, 'cheer', 0.55);
        this.callbacks.onCountdownComplete?.();
        this.emitHud(true);
      }
    } else if (this.phase === 'playing') {
      songTime = this.clock.tick(
        this.callbacks.getExternalTimeSec(),
        this.callbacks.isExternalPlaying()
      );

      // Update live audience mood & fire rhythmic on-beat claps
      const isDanger = this.rockMeter < 30;
      const energy01 = Math.max(0, Math.min(1, (this.rockMeter - 25) / 70 + (this.combo >= 15 ? 0.2 : 0)));
      crowdAudio.setCrowdMood(energy01, isDanger, this.overdriveActive);

      const bpmSafe = Number.isFinite(this.chart.bpm) && this.chart.bpm > 0 ? this.chart.bpm : 120;
      const beatDur = 60 / bpmSafe;
      const beatIdx = Math.floor((songTime - (this.chart.beatGridOffsetSec || 0)) / beatDur);
      if (beatIdx >= 0 && beatIdx !== this.lastBeatIndex) {
        this.lastBeatIndex = beatIdx;
        const secNow = this.chart.sections[this.currentSectionIdx];
        const inRest = secNow ? !secNow.guitarActive : false;
        const onBackbeat = beatIdx % 2 === 1;
        if (!isDanger) {
          if (this.overdriveActive) {
            crowdAudio.playClap(0.85);
            triggerCrowdReaction(this.crowd, 'clap', 1.0);
          } else if (onBackbeat && (this.combo >= 12 || (inRest && this.rockMeter >= 45))) {
            const clapStr = Math.min(0.95, 0.4 + energy01 * 0.45);
            crowdAudio.playClap(clapStr);
            triggerCrowdReaction(this.crowd, 'clap', 0.85);
          } else if (onBackbeat && this.rockMeter >= 70) {
            triggerCrowdReaction(this.crowd, 'clap', 0.55);
          }
        }
      }

      if (this.overdriveActive) {
        this.overdrive -= dt * 10.0;
        if (this.overdrive <= 0) {
          this.overdrive = 0;
          this.overdriveActive = false;
        }
      }

      for (let i = 0; i < this.chart.sections.length; i++) {
        const s = this.chart.sections[i];
        if (songTime >= s.startSec && songTime < s.endSec) {
          this.currentSectionIdx = i;
          break;
        }
      }

      for (let i = this.searchStartIdx; i < this.chart.notes.length; i++) {
        const note = this.chart.notes[i];
        if (note.state === 'hit' || note.state === 'missed') {
          if (i === this.searchStartIdx) this.searchStartIdx++;
          continue;
        }
        if (note.state === 'holding') {
          const endSec = note.timeSec + note.durationSec;
          if (songTime >= endSec) {
            this.finishHoldingNote(note, songTime, false);
          } else if (!this.lanePressed[note.lane]) {
            this.finishHoldingNote(note, songTime, true);
          } else {
            note.sustainProgress = Math.max(0, Math.min(1, (songTime - note.timeSec) / note.durationSec));
            this.score += dt * (120 + this.whammyAmount * 50) * (this.overdriveActive ? 2 : 1);
            if (!this.overdriveActive) {
              this.overdrive = Math.min(100, this.overdrive + dt * 10.0);
            }
            if (Math.random() < 0.52) this.spawnSustainSpark(note.lane);
          }
        } else if (note.state === 'pending' && songTime - note.timeSec > this.missThreshold) {
          note.state = 'missed';
          this.registerMiss(note.lane, false);
        }
        if (note.timeSec > songTime + 2.8) break;
      }

      const lastNoteEnd =
        this.chart.notes.length > 0
          ? this.chart.notes[this.chart.notes.length - 1].timeSec +
            this.chart.notes[this.chart.notes.length - 1].durationSec
          : 0;
      if (songTime >= Math.max(this.chart.durationSec, lastNoteEnd + 1.5)) {
        this.finishSong();
      }
    } else {
      songTime = this.clock.getRawTime();
    }

    // Spring animate 3D receptor plungers & effects
    for (let i = 0; i < this.chart.laneCount; i++) {
      this.laneFlash[i] = Math.max(0, this.laneFlash[i] - dt * 5.2);
      this.laneImpact[i] = Math.max(0, this.laneImpact[i] - dt * 4.5);
      const target = this.lanePressed[i] ? 1 : 0;
      this.laneDepress[i] += (target - this.laneDepress[i]) * Math.min(1, dt * 26);
    }

    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
    if (this.judgmentPop) {
      this.judgmentPop.life -= dt;
      if (this.judgmentPop.life <= 0) this.judgmentPop = null;
    }

    for (let i = 0; i < RING_POOL_SIZE; i++) {
      const r = this.hitRings[i];
      if (!r.active) continue;
      r.life -= dt;
      if (r.life <= 0) r.active = false;
    }

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 450 * dt;
    }

    updateGuitaristShadow(
      this.guitarist,
      dt,
      songTime,
      this.chart,
      this.phase,
      this.currentSectionIdx,
      this.overdriveActive
    );
    updateCrowdVisuals(this.crowd, dt);

    this.render(songTime);
    this.emitHud(false);
  };

  private render(songTime: number) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    ctx.save();
    if (this.shakeTime > 0) {
      const dx = (Math.random() - 0.5) * this.shakeIntensity * 2;
      const dy = (Math.random() - 0.5) * this.shakeIntensity * 1.4;
      ctx.translate(dx, dy);
    }

    const bpm = Number.isFinite(this.chart.bpm) && this.chart.bpm > 0 ? this.chart.bpm : 120;
    const tempoScale = Math.max(0.68, Math.min(1.6, bpm / 120));
    const lookAheadSec = Math.max(
      0.78,
      Math.min(3.6, 2.08 / (this.highwaySpeed * tempoScale * this.difficultySpeedMult))
    );
    const laneCount = this.chart.laneCount;
    const topBounds = this.getHighwayBoundsAtProgress(0);
    const botBounds = this.getHighwayBoundsAtProgress(1.18);
    const hitBounds = this.getHighwayBoundsAtProgress(1.0);

    const activeSection = this.chart.sections[this.currentSectionIdx];

    // 0a. Live Concert Audience Silhouettes flanking both sides behind the fretboard horizon
    drawCrowdSilhouettes(ctx, this.crowd, {
      centerX: this.centerX,
      horizonY: this.horizonY,
      width: this.width,
      isLandscapePhone: this.isLandscapePhone,
      bpm,
      songTime,
      animTimeSec: this.animTimeSec,
      phase: this.phase,
      rockMeter: this.rockMeter,
      combo: this.combo,
      guitarActive: activeSection ? activeSection.guitarActive : true,
      overdriveActive: this.overdriveActive,
    });

    // 0b. Backlit Stage Silhouette Guitarist shadowing the song above the fretboard
    drawGuitaristShadow(ctx, this.guitarist, {
      centerX: this.centerX,
      horizonY: this.horizonY,
      width: this.width,
      isLandscapePhone: this.isLandscapePhone,
      songTime,
      bpm,
      beatGridOffsetSec: this.chart.beatGridOffsetSec || 0,
      phase: this.phase,
      guitarActive: activeSection ? activeSection.guitarActive : true,
      sectionIntensity: activeSection ? activeSection.intensity : 0.5,
      isSolo: activeSection ? activeSection.technique === 'solo' : false,
      overdriveActive: this.overdriveActive,
      guitarMuted: synthAudio.isGuitarMuted(),
      animTimeSec: this.animTimeSec,
    });

    // Subtle pulsing red danger vignette on screen edges when Rock Meter is critical (< 30)
    if (this.phase === 'playing' && this.rockMeter < 30) {
      const pulse = 0.55 + 0.45 * Math.sin(this.animTimeSec * 9.5);
      const urgency = (1 - this.rockMeter / 30) * 0.34 * pulse;
      const leftGlow = ctx.createLinearGradient(0, 0, this.width * 0.22, 0);
      leftGlow.addColorStop(0, `rgba(239, 68, 68, ${urgency.toFixed(3)})`);
      leftGlow.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = leftGlow;
      ctx.fillRect(0, 0, this.width * 0.22, this.height);

      const rightGlow = ctx.createLinearGradient(this.width, 0, this.width * 0.78, 0);
      rightGlow.addColorStop(0, `rgba(239, 68, 68, ${urgency.toFixed(3)})`);
      rightGlow.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = rightGlow;
      ctx.fillRect(this.width * 0.78, 0, this.width * 0.22, this.height);
    }

    // 1. Brushed Metallic Gunmetal & Titanium Fretboard Surface
    ctx.beginPath();
    ctx.moveTo(topBounds.left, topBounds.y);
    ctx.lineTo(topBounds.right, topBounds.y);
    ctx.lineTo(botBounds.right, botBounds.y);
    ctx.lineTo(botBounds.left, botBounds.y);
    ctx.closePath();

    const deckGrad = ctx.createLinearGradient(0, this.horizonY, 0, this.height);
    if (this.overdriveActive) {
      deckGrad.addColorStop(0, 'rgba(54, 40, 14, 0.78)');
      deckGrad.addColorStop(0.28, 'rgba(66, 48, 18, 0.94)');
      deckGrad.addColorStop(0.68, 'rgba(38, 28, 12, 0.98)');
      deckGrad.addColorStop(1, 'rgba(18, 14, 7, 1)');
    } else {
      deckGrad.addColorStop(0, 'rgba(26, 33, 46, 0.68)');
      deckGrad.addColorStop(0.24, 'rgba(42, 50, 66, 0.92)');
      deckGrad.addColorStop(0.55, 'rgba(27, 34, 46, 0.97)');
      deckGrad.addColorStop(1, 'rgba(14, 18, 26, 1)');
    }
    ctx.fillStyle = deckGrad;
    ctx.fill();

    // Clip brushed grain, specular bands & diamond inlays strictly inside the neck
    ctx.save();
    ctx.clip();

    if (this.metalPattern) {
      ctx.globalAlpha = this.overdriveActive ? 0.52 : 0.75;
      ctx.fillStyle = this.metalPattern;
      ctx.fillRect(botBounds.left - 8, topBounds.y, botBounds.right - botBounds.left + 16, botBounds.y - topBounds.y);
      ctx.globalAlpha = 1;
    }

    // Longitudinal anisotropic chrome sheen across the metallic deck
    const sheenGrad = ctx.createLinearGradient(botBounds.left, 0, botBounds.right, 0);
    sheenGrad.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
    sheenGrad.addColorStop(0.14, 'rgba(226, 232, 240, 0.12)');
    sheenGrad.addColorStop(0.28, 'rgba(15, 23, 42, 0.08)');
    sheenGrad.addColorStop(0.48, this.overdriveActive ? 'rgba(253, 224, 71, 0.22)' : 'rgba(241, 245, 249, 0.18)');
    sheenGrad.addColorStop(0.62, 'rgba(15, 23, 42, 0.08)');
    sheenGrad.addColorStop(0.84, 'rgba(226, 232, 240, 0.14)');
    sheenGrad.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(botBounds.left - 4, topBounds.y, botBounds.right - botBounds.left + 8, botBounds.y - topBounds.y);

    // Subtle alternating metallic lane channel reflections
    for (let lane = 0; lane < laneCount; lane++) {
      if (lane % 2 === 1) continue;
      const t0 = lane / laneCount;
      const t1 = (lane + 1) / laneCount;
      ctx.beginPath();
      ctx.moveTo(topBounds.left + (topBounds.right - topBounds.left) * t0, topBounds.y);
      ctx.lineTo(topBounds.left + (topBounds.right - topBounds.left) * t1, topBounds.y);
      ctx.lineTo(botBounds.left + (botBounds.right - botBounds.left) * t1, botBounds.y);
      ctx.lineTo(botBounds.left + (botBounds.right - botBounds.left) * t0, botBounds.y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(226, 232, 240, 0.04)';
      ctx.fill();
    }

    // Diagonal overhead stage light sweep reflecting off brushed metal
    const sweepGrad = ctx.createLinearGradient(
      this.centerX - this.bottomWidth * 0.45,
      topBounds.y,
      this.centerX + this.bottomWidth * 0.45,
      hitBounds.y
    );
    sweepGrad.addColorStop(0, 'rgba(255,255,255,0)');
    sweepGrad.addColorStop(0.45, 'rgba(255,255,255,0.03)');
    sweepGrad.addColorStop(0.5, this.overdriveActive ? 'rgba(251,191,36,0.14)' : 'rgba(226,232,240,0.09)');
    sweepGrad.addColorStop(0.56, 'rgba(255,255,255,0)');
    ctx.fillStyle = sweepGrad;
    ctx.fillRect(botBounds.left - 8, topBounds.y, botBounds.right - botBounds.left + 16, botBounds.y - topBounds.y);

    // 2. Brushed Steel Fret Position Diamond Inlays on odd measures (1,3,5,7,9...)
    const beatDur = 60 / Math.max(55, this.chart.bpm);
    const gridOrigin = this.chart.beatGridOffsetSec || 0;
    const firstBeat = Math.floor((songTime - gridOrigin) / beatDur);
    const lastBeat = Math.ceil((songTime + lookAheadSec - gridOrigin) / beatDur);

    for (let b = firstBeat; b <= lastBeat; b++) {
      if (b < 0 || ((b % 4) + 4) % 4 !== 2) continue;
      const measureIdx = Math.floor(b / 4) % 12;
      if (measureIdx % 2 !== 0 && measureIdx !== 0) continue;
      const bTime = gridOrigin + b * beatDur;
      const prog = 1 - (bTime - songTime) / lookAheadSec;
      if (prog < 0.04 || prog > 1.04) continue;
      const bounds = this.getHighwayBoundsAtProgress(prog);
      const iw = (bounds.right - bounds.left) * 0.075;
      const ih = iw * 0.44;
      const drawDiamond = (ix: number, iy: number, dw: number, dh: number) => {
        ctx.beginPath();
        ctx.moveTo(ix, iy - dh);
        ctx.lineTo(ix + dw, iy);
        ctx.lineTo(ix, iy + dh);
        ctx.lineTo(ix - dw, iy);
        ctx.closePath();
        const ig = ctx.createLinearGradient(ix - dw, iy - dh, ix + dw, iy + dh);
        ig.addColorStop(0, this.overdriveActive ? 'rgba(254, 240, 138, 0.34)' : 'rgba(241, 245, 249, 0.24)');
        ig.addColorStop(0.5, this.overdriveActive ? 'rgba(217, 119, 6, 0.14)' : 'rgba(148, 163, 184, 0.12)');
        ig.addColorStop(1, 'rgba(255, 255, 255, 0.22)');
        ctx.fillStyle = ig;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.lineWidth = Math.max(0.6, prog * 1.1);
        ctx.stroke();
      };
      if (measureIdx === 0) {
        drawDiamond(this.centerX - (bounds.right - bounds.left) * 0.17, bounds.y, iw * 0.85, ih * 0.85);
        drawDiamond(this.centerX + (bounds.right - bounds.left) * 0.17, bounds.y, iw * 0.85, ih * 0.85);
      } else {
        drawDiamond(this.centerX, bounds.y, iw, ih);
      }
    }

    ctx.restore(); // end fretboard clip

    // Chamfered Dual-Tone Brushed Aluminum Side Truss Rails
    const drawRail = (x1: number, y1: number, x2: number, y2: number, side: -1 | 1) => {
      // Deep outer cast drop shadow
      ctx.strokeStyle = 'rgba(0,0,0,0.9)';
      ctx.lineWidth = 13;
      ctx.beginPath();
      ctx.moveTo(x1 + side * 4, y1);
      ctx.lineTo(x2 + side * 7, y2);
      ctx.stroke();

      // Brushed titanium outer flange
      ctx.strokeStyle = this.overdriveActive ? '#92400E' : '#334155';
      ctx.lineWidth = 8.5;
      ctx.beginPath();
      ctx.moveTo(x1 + side * 1.5, y1);
      ctx.lineTo(x2 + side * 3, y2);
      ctx.stroke();

      // Machined aluminum mid-bevel
      ctx.strokeStyle = this.overdriveActive ? '#F59E0B' : '#94A3B8';
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Specular chrome ridge crown
      ctx.strokeStyle = this.overdriveActive ? '#FEF08A' : '#F8FAFC';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x1 - side * 0.8, y1);
      ctx.lineTo(x2 - side * 1.2, y2);
      ctx.stroke();
    };
    drawRail(topBounds.left, topBounds.y, botBounds.left, botBounds.y, -1);
    drawRail(topBounds.right, topBounds.y, botBounds.right, botBounds.y, 1);

    // 3. Machined Steel Guitar Strings (lane dividers with dual highlight)
    for (let i = 1; i < laneCount; i++) {
      const t = i / laneCount;
      const x1 = topBounds.left + (topBounds.right - topBounds.left) * t;
      const x2 = botBounds.left + (botBounds.right - botBounds.left) * t;
      // Recessed groove shadow
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(x1 + 1, topBounds.y);
      ctx.lineTo(x2 + 1.8, botBounds.y);
      ctx.stroke();

      // Brushed steel wire body
      ctx.strokeStyle = this.overdriveActive ? 'rgba(253, 224, 71, 0.38)' : 'rgba(203, 213, 225, 0.32)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x1, topBounds.y);
      ctx.lineTo(x2, botBounds.y);
      ctx.stroke();

      // Bright top filament
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(x1 - 0.5, topBounds.y);
      ctx.lineTo(x2 - 0.8, botBounds.y);
      ctx.stroke();
    }

    // 4. Raised Nickel-Chrome 3D Fret Wires locked strictly to BPM + beat-grid phase
    for (let b = firstBeat; b <= lastBeat; b++) {
      const bTime = gridOrigin + b * beatDur;
      const prog = 1 - (bTime - songTime) / lookAheadSec;
      if (prog < 0 || prog > 1.08) continue;
      const bounds = this.getHighwayBoundsAtProgress(prog);
      const isMeasure = ((b % 4) + 4) % 4 === 0;
      const scaleW = 0.65 + prog * 1.45;

      // Dark bottom shadow lip
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.lineWidth = (isMeasure ? 3.2 : 1.9) * scaleW;
      ctx.beginPath();
      ctx.moveTo(bounds.left, bounds.y + 2.4);
      ctx.lineTo(bounds.right, bounds.y + 2.4);
      ctx.stroke();

      // Nickel-silver fret crown body
      ctx.strokeStyle = isMeasure
        ? this.overdriveActive
          ? 'rgba(251, 191, 36, 0.85)'
          : 'rgba(226, 232, 240, 0.58)'
        : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = (isMeasure ? 2.0 : 1.1) * scaleW;
      ctx.beginPath();
      ctx.moveTo(bounds.left, bounds.y);
      ctx.lineTo(bounds.right, bounds.y);
      ctx.stroke();

      // Razor chrome glint on measure bars
      if (isMeasure) {
        ctx.strokeStyle = 'rgba(255,255,255,0.68)';
        ctx.lineWidth = Math.max(0.7, 0.85 * scaleW);
        ctx.beginPath();
        ctx.moveTo(bounds.left, bounds.y - 0.6);
        ctx.lineTo(bounds.right, bounds.y - 0.6);
        ctx.stroke();
      }
    }

    // 5. Pressed Lane Spotlight Beams
    for (let lane = 0; lane < laneCount; lane++) {
      if (!this.lanePressed[lane] && this.laneFlash[lane] <= 0.02) continue;
      const alpha = this.lanePressed[lane] ? 0.24 : this.laneFlash[lane] * 0.18;
      const t0 = lane / laneCount;
      const t1 = (lane + 1) / laneCount;
      const lGrad = ctx.createLinearGradient(0, hitBounds.y, 0, topBounds.y);
      const beamColor = this.overdriveActive ? '#FBBF24' : LANE_META[lane].color;
      lGrad.addColorStop(0, beamColor);
      lGrad.addColorStop(1, 'rgba(0,0,0,0)');

      ctx.beginPath();
      ctx.moveTo(topBounds.left + (topBounds.right - topBounds.left) * t0, topBounds.y);
      ctx.lineTo(topBounds.left + (topBounds.right - topBounds.left) * t1, topBounds.y);
      ctx.lineTo(hitBounds.left + (hitBounds.right - hitBounds.left) * t1, hitBounds.y);
      ctx.lineTo(hitBounds.left + (hitBounds.right - hitBounds.left) * t0, hitBounds.y);
      ctx.closePath();
      ctx.fillStyle = lGrad;
      ctx.globalAlpha = alpha;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // 6. Heavy Bolted 3D Chrome Bridge / Strike Plate anchoring the receptors
    const plateH = 18;
    const plateGrad = ctx.createLinearGradient(0, hitBounds.y - 8, 0, hitBounds.y + plateH - 8);
    plateGrad.addColorStop(0, '#E2E8F0');
    plateGrad.addColorStop(0.18, '#64748B');
    plateGrad.addColorStop(0.55, '#1E293B');
    plateGrad.addColorStop(0.88, '#475569');
    plateGrad.addColorStop(1, '#090C12');
    ctx.fillStyle = plateGrad;
    ctx.fillRect(hitBounds.left - 8, hitBounds.y - 8, hitBounds.right - hitBounds.left + 16, plateH);

    // Top razor chrome lip on bridge plate
    ctx.fillStyle = this.overdriveActive ? 'rgba(253,224,71,0.8)' : 'rgba(255,255,255,0.6)';
    ctx.fillRect(hitBounds.left - 8, hitBounds.y - 8, hitBounds.right - hitBounds.left + 16, 1.8);

    // Machined recessed Allen screw heads between lanes and at both ends
    const hitLaneW = (hitBounds.right - hitBounds.left) / laneCount;
    for (let s = 0; s <= laneCount; s++) {
      const bx = hitBounds.left + hitLaneW * s;
      const by = hitBounds.y + 1;
      ctx.beginPath();
      ctx.arc(bx, by, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#0F172A';
      ctx.fill();
      ctx.strokeStyle = 'rgba(226,232,240,0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(bx - 1.6, by - 0.8);
      ctx.lineTo(bx + 1.6, by + 0.8);
      ctx.stroke();
    }

    for (let lane = 0; lane < laneCount; lane++) {
      const cx = hitBounds.left + hitLaneW * (lane + 0.5);
      const radius = Math.min(24, hitLaneW * 0.31);
      this.draw3DReceptor(ctx, cx, this.hitLineY, radius, lane, this.laneDepress[lane], this.laneImpact[lane]);
    }

    // 7. Active Guitar Rest notice (placed above the fretboard horizon, never over notes)
    const activeSec = this.chart.sections[this.currentSectionIdx];
    const judgmentYBase = this.isLandscapePhone
      ? Math.max(28, this.horizonY * 0.40)
      : Math.max(76, Math.min(this.horizonY - 92, this.height * 0.13));
    const comboY = this.isLandscapePhone
      ? Math.min(this.horizonY - 22, judgmentYBase + 22)
      : Math.min(this.horizonY - 30, judgmentYBase + 44);
    if (activeSec && !activeSec.guitarActive && this.phase === 'playing') {
      const restY = this.isLandscapePhone
        ? Math.min(this.horizonY - 6, comboY + 17)
        : Math.min(
            this.horizonY - 10,
            this.combo >= 5 ? comboY + 32 : judgmentYBase + 18
          );
      ctx.save();
      ctx.font = this.isLandscapePhone
        ? '600 11px "Plus Jakarta Sans", sans-serif'
        : '600 12px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(7, 8, 12, 0.78)';
      ctx.strokeText(`Guitar Rest · ${activeSec.name}`, this.centerX, restY);
      ctx.fillStyle = 'rgba(244, 245, 247, 0.85)';
      ctx.fillText(`Guitar Rest · ${activeSec.name}`, this.centerX, restY);
      ctx.restore();
    }

    // 8. 3D Cylindrical Sustain Tubes + Rounded Glowing End-Cap Jewel Beads
    for (let i = this.searchStartIdx; i < this.chart.notes.length; i++) {
      const note = this.chart.notes[i];
      if (note.durationSec <= 0.08 || note.state === 'hit' || note.state === 'missed') continue;
      if (note.timeSec > songTime + lookAheadSec) break;
      const headTime = note.state === 'holding' ? songTime : note.timeSec;
      const tailTime = note.timeSec + note.durationSec;
      if (tailTime < songTime) continue;

      const pHead = Math.min(1.0, 1 - (headTime - songTime) / lookAheadSec);
      const pTail = Math.max(0, 1 - (tailTime - songTime) / lookAheadSec);
      if (pHead <= 0) continue;

      const hx = this.laneCenterAtProgress(note.lane, pHead);
      const hy = this.getHighwayBoundsAtProgress(pHead).y;
      const tx = this.laneCenterAtProgress(note.lane, pTail);
      const ty = this.getHighwayBoundsAtProgress(pTail).y;
      const wobble = note.state === 'holding' ? Math.sin(this.animTimeSec * 36) * (1.2 + this.whammyAmount * 5) : 0;

      const headW = 7 + pHead * 11;
      const tailW = 3.5 + pTail * 8;
      const color = this.overdriveActive ? '#F59E0B' : LANE_META[note.lane].color;
      const dark = this.overdriveActive ? '#78350F' : LANE_DARK_SHADE[note.lane];
      const tint = this.overdriveActive ? '#FEF08A' : LANE_LIGHT_TINT[note.lane];

      // Deep grounded tube drop shadow
      ctx.beginPath();
      ctx.moveTo(tx - tailW / 2 - 3 + wobble * 0.4, ty + 2);
      ctx.lineTo(tx + tailW / 2 + 3 + wobble * 0.4, ty + 2);
      ctx.lineTo(hx + headW / 2 + 3, hy + 2.5);
      ctx.lineTo(hx - headW / 2 - 3, hy + 2.5);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.fill();

      // Chrome beveled metallic edge rails around tube
      ctx.beginPath();
      ctx.moveTo(tx - tailW / 2 - 1.2 + wobble * 0.4, ty);
      ctx.lineTo(tx + tailW / 2 + 1.2 + wobble * 0.4, ty);
      ctx.lineTo(hx + headW / 2 + 1.5, hy);
      ctx.lineTo(hx - headW / 2 - 1.5, hy);
      ctx.closePath();
      ctx.fillStyle = note.state === 'holding' ? '#FFFFFF' : 'rgba(226,232,240,0.42)';
      ctx.fill();

      // Colored 3D cylindrical glass tube gradient
      const tubeGrad = ctx.createLinearGradient(hx - headW / 2, hy, hx + headW / 2, hy);
      tubeGrad.addColorStop(0, dark);
      tubeGrad.addColorStop(0.28, color);
      tubeGrad.addColorStop(0.5, note.state === 'holding' ? '#FFFFFF' : tint);
      tubeGrad.addColorStop(0.72, color);
      tubeGrad.addColorStop(1, dark);

      ctx.beginPath();
      ctx.moveTo(tx - tailW / 2 + wobble * 0.4, ty);
      ctx.lineTo(tx + tailW / 2 + wobble * 0.4, ty);
      ctx.lineTo(hx + headW / 2, hy);
      ctx.lineTo(hx - headW / 2, hy);
      ctx.closePath();
      ctx.fillStyle = tubeGrad;
      ctx.globalAlpha = note.state === 'holding' ? 0.98 : 0.88;
      ctx.fill();
      ctx.globalAlpha = 1;

      // Gleaming center wire core
      ctx.strokeStyle = note.state === 'holding' ? '#FFFFFF' : 'rgba(255,255,255,0.72)';
      ctx.lineWidth = note.state === 'holding' ? 3.4 : 1.7;
      ctx.beginPath();
      ctx.moveTo(tx + wobble * 0.4, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();

      // 3D Rounded End-Cap Jewel Bead (makes exact sustain release point unmistakably clear)
      if (pTail > 0.015) {
        const capR = Math.max(2.8, tailW * 0.58);
        const capRy = capR * 0.58;
        const capX = tx + wobble * 0.4;
        ctx.beginPath();
        ctx.ellipse(capX, ty, capR, capRy, 0, 0, Math.PI * 2);
        const capGrad = ctx.createRadialGradient(capX - capR * 0.25, ty - capRy * 0.3, 0.5, capX, ty, capR);
        capGrad.addColorStop(0, '#FFFFFF');
        capGrad.addColorStop(0.45, tint);
        capGrad.addColorStop(1, dark);
        ctx.fillStyle = capGrad;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = Math.max(0.8, pTail * 1.4);
        ctx.stroke();
      }

      // Active radial contact flare where held sustain enters receptor
      if (note.state === 'holding') {
        const flareR = 20 + Math.sin(this.animTimeSec * 42) * 4;
        const contactGrad = ctx.createRadialGradient(hx, hy - 3, 2, hx, hy - 3, flareR);
        contactGrad.addColorStop(0, '#FFFFFF');
        contactGrad.addColorStop(0.45, color);
        contactGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = contactGrad;
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.ellipse(hx, hy - 3, flareR, flareR * 0.58, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    // Collect visible notes sorted BACK-TO-FRONT so closer 3D gems properly overlap farther ones
    const visibleNotes: Array<{ note: ChartNote; progress: number; cx: number; cy: number; radius: number }> = [];
    for (let i = this.searchStartIdx; i < this.chart.notes.length; i++) {
      const note = this.chart.notes[i];
      if (note.state === 'hit' || note.state === 'holding') continue;
      const timeUntil = note.timeSec - songTime;
      if (timeUntil > lookAheadSec) break;
      if (timeUntil < -this.missThreshold - 0.1) continue;

      const progress = 1 - timeUntil / lookAheadSec;
      if (progress < 0) continue;

      const bounds = this.getHighwayBoundsAtProgress(progress);
      const laneW = (bounds.right - bounds.left) / laneCount;
      const cx = bounds.left + laneW * (note.lane + 0.5);
      const radius = Math.max(5.5, Math.min(24, laneW * 0.29));
      visibleNotes.push({ note, progress, cx, cy: bounds.y, radius });
    }

    // Draw Forged 3D Steel Chord Bridge Bars with end-collar sockets
    const chordGroups = new Map<number, typeof visibleNotes>();
    for (const vn of visibleNotes) {
      if (vn.note.state === 'missed') continue;
      const arr = chordGroups.get(vn.note.chordGroupId);
      if (arr) arr.push(vn);
      else chordGroups.set(vn.note.chordGroupId, [vn]);
    }
    chordGroups.forEach((group) => {
      if (group.length < 2) return;
      group.sort((a, b) => a.cx - b.cx);
      const first = group[0];
      const last = group[group.length - 1];
      const barH = Math.max(4.5, first.radius * 0.34);
      const liftY = first.radius * 0.24;
      const by = first.cy - liftY - barH / 2;

      // Cast shadow on metallic fretboard
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.fillRect(first.cx, first.cy - barH / 2 + 2.5, last.cx - first.cx, barH + 1);

      // Machined 3D steel bar gradient
      const barGrad = ctx.createLinearGradient(0, by, 0, by + barH);
      barGrad.addColorStop(0, this.overdriveActive ? '#FEF08A' : '#F8FAFC');
      barGrad.addColorStop(0.35, this.overdriveActive ? '#F59E0B' : '#94A3B8');
      barGrad.addColorStop(0.75, this.overdriveActive ? '#78350F' : '#334155');
      barGrad.addColorStop(1, '#0F172A');
      ctx.fillStyle = barGrad;
      ctx.fillRect(first.cx, by, last.cx - first.cx, barH);

      // Top razor bevel line
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.fillRect(first.cx, by, last.cx - first.cx, Math.max(1, barH * 0.22));

      // Forged steel end-collar sockets linking bar cleanly into each gem wall
      const collarR = Math.max(3, barH * 0.8);
      for (const endNote of [first, last]) {
        ctx.beginPath();
        ctx.ellipse(endNote.cx, by + barH * 0.5, collarR, collarR * 0.62, 0, 0, Math.PI * 2);
        ctx.fillStyle = this.overdriveActive ? '#F59E0B' : '#CBD5E1';
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    });

    // 9. Draw ULTRA-3D Sculpted Guitar Hero Note Gems (back to front)
    for (let i = 0; i < visibleNotes.length; i++) {
      const { note, progress, cx, cy, radius } = visibleNotes[i];
      this.draw3DNoteGem(ctx, cx, cy, radius, note, progress);
    }

    // 9. Expanding 3D Shockwave Rings
    for (let i = 0; i < RING_POOL_SIZE; i++) {
      const r = this.hitRings[i];
      if (!r.active) continue;
      const t = 1 - r.life / r.maxLife;
      const cx = this.laneCenterAtProgress(r.lane, 1);
      const hitLaneW = (hitBounds.right - hitBounds.left) / laneCount;
      const baseR = Math.min(24, hitLaneW * 0.31);

      ctx.save();
      ctx.translate(cx, this.hitLineY - 2);
      ctx.scale(1 + t * 0.72, (1 + t * 0.72) * 0.56);
      ctx.beginPath();
      ctx.arc(0, 0, baseR, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = (1 - t) * 7;
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.stroke();
      ctx.restore();
    }

    // 10. Flame & Spark Particles
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.45 + alpha * 0.55), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 11. Floating Judgment Pop (positioned cleanly above the fretboard)
    if (this.judgmentPop) {
      const t = this.judgmentPop.life / this.judgmentPop.maxLife;
      const baseFont = this.isLandscapePhone ? 24 : 34;
      const yRise = this.isLandscapePhone ? 6 : 12;
      const y = judgmentYBase - (1 - t) * yRise;
      ctx.save();
      ctx.globalAlpha = Math.min(1, t * 1.4);
      ctx.font = `800 ${Math.round(baseFont * this.judgmentPop.scale)}px "Barlow Condensed", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = this.isLandscapePhone ? 3.5 : 4.5;
      ctx.strokeStyle = 'rgba(7,8,12,0.86)';
      ctx.strokeText(this.judgmentPop.text, this.centerX, y);
      ctx.fillStyle = this.judgmentPop.color;
      ctx.shadowColor = 'rgba(0,0,0,0.88)';
      ctx.shadowBlur = 12;
      ctx.fillText(this.judgmentPop.text, this.centerX, y);
      ctx.restore();
    }

    // 12. Combo / Streak callout (placed strictly above the fretboard horizon)
    if (this.combo >= 5 && this.phase === 'playing') {
      const mult = this.overdriveActive ? this.multiplier * 2 : this.multiplier;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      if (this.isLandscapePhone) {
        const text = `${this.combo}  ·  ${mult}× STREAK`;
        ctx.font = '800 17px "Barlow Condensed", sans-serif';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(7,8,12,0.82)';
        ctx.strokeText(text, this.centerX, comboY);
        ctx.fillStyle = this.overdriveActive ? 'rgba(251,191,36,0.96)' : 'rgba(244,245,247,0.9)';
        ctx.shadowColor = 'rgba(0,0,0,0.75)';
        ctx.shadowBlur = 8;
        ctx.fillText(text, this.centerX, comboY);
      } else {
        ctx.font = '800 40px "Barlow Condensed", sans-serif';
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(7,8,12,0.82)';
        ctx.strokeText(`${this.combo}`, this.centerX, comboY);
        ctx.fillStyle = this.overdriveActive ? 'rgba(251,191,36,0.96)' : 'rgba(244,245,247,0.92)';
        ctx.shadowColor = 'rgba(0,0,0,0.75)';
        ctx.shadowBlur = 10;
        ctx.fillText(`${this.combo}`, this.centerX, comboY);

        ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(7,8,12,0.78)';
        ctx.strokeText(`${mult}× STREAK`, this.centerX, comboY + 14);
        ctx.fillStyle = 'rgba(244,245,247,0.75)';
        ctx.fillText(`${mult}× STREAK`, this.centerX, comboY + 14);
      }
      ctx.restore();
    }

    // 13. 5-Second Countdown Overlay (anchored in the stage area above the fretboard)
    if (this.phase === 'countdown') {
      const secProgress = 1 - (this.countdownRemainingMs % 1000) / 1000;
      const totalProgress = Math.max(0, Math.min(1, 1 - this.countdownRemainingMs / 5000));
      const pop = 1 + Math.max(0, 0.2 * (1 - Math.min(1, secProgress * 3.5)));
      const ringR = this.isLandscapePhone
        ? Math.min(26, Math.max(20, this.horizonY * 0.29))
        : Math.min(54, Math.max(34, this.horizonY * 0.22));
      const cy = this.isLandscapePhone
        ? Math.max(ringR + 6, this.horizonY * 0.42)
        : Math.max(ringR + 54, this.horizonY * 0.52);
      const scrimR = Math.max(this.isLandscapePhone ? 46 : 86, ringR * 2.15);

      ctx.save();
      // Subtle radial backdrop scrim for legibility over bright stage art
      const scrim = ctx.createRadialGradient(this.centerX, cy, 8, this.centerX, cy, scrimR);
      scrim.addColorStop(0, 'rgba(7,8,12,0.76)');
      scrim.addColorStop(1, 'rgba(7,8,12,0)');
      ctx.fillStyle = scrim;
      ctx.beginPath();
      ctx.arc(this.centerX, cy, scrimR, 0, Math.PI * 2);
      ctx.fill();

      // Track ring
      ctx.lineWidth = this.isLandscapePhone ? 3 : 4;
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.beginPath();
      ctx.arc(this.centerX, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // Countdown progress arc
      ctx.strokeStyle = '#F59E0B';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(
        this.centerX,
        cy,
        ringR,
        -Math.PI / 2,
        -Math.PI / 2 + totalProgress * Math.PI * 2
      );
      ctx.stroke();

      // Large tabular countdown digit
      const digitFontPx = Math.round(ringR * 1.32);
      ctx.save();
      ctx.translate(this.centerX, cy + 2);
      ctx.scale(pop, pop);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${digitFontPx}px "Barlow Condensed", sans-serif`;
      ctx.fillStyle = '#F4F5F7';
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 18;
      ctx.fillText(`${this.countdownValue}`, 0, 0);
      ctx.restore();

      const labelY = Math.min(this.horizonY - 6, cy + ringR + (this.isLandscapePhone ? 13 : 24));
      ctx.textAlign = 'center';
      ctx.font = this.isLandscapePhone
        ? '600 10px "Plus Jakarta Sans", sans-serif'
        : '600 12px "Plus Jakarta Sans", sans-serif';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(7,8,12,0.8)';
      ctx.strokeText('Starting in…', this.centerX, labelY);
      ctx.fillStyle = 'rgba(244,245,247,0.88)';
      ctx.fillText('Starting in…', this.centerX, labelY);
      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Renders a recessed 3D metallic Guitar Hero fret receptor with physical spring plunger.
   */
  private draw3DReceptor(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    lane: number,
    depress: number, // 0 = up, 1 = fully pressed
    impact: number // 0..1 hit glow pulse
  ) {
    const meta = LANE_META[lane];
    const color = this.overdriveActive ? '#FBBF24' : meta.color;
    const dark = this.overdriveActive ? '#78350F' : LANE_DARK_SHADE[lane];
    const squashY = 0.48;
    const wallH = Math.max(4, radius * 0.34);
    const plungerDrop = depress * (wallH * 0.55);

    ctx.save();
    ctx.translate(cx, cy);

    // Outer ambient hit flare
    if (impact > 0.02 || depress > 0.3) {
      const flare = ctx.createRadialGradient(0, -2, radius * 0.2, 0, -2, radius * 1.65);
      flare.addColorStop(0, color);
      flare.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = Math.max(impact * 0.55, depress * 0.25);
      ctx.fillStyle = flare;
      ctx.beginPath();
      ctx.arc(0, -2, radius * 1.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Ground socket drop shadow
    ctx.save();
    ctx.scale(1, squashY);
    ctx.beginPath();
    ctx.arc(0, wallH * 1.1, radius * 1.12, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    ctx.fill();
    ctx.restore();

    // 3D Outer Chrome Socket Sidewall
    ctx.save();
    const sockGrad = ctx.createLinearGradient(-radius * 1.05, 0, radius * 1.05, 0);
    sockGrad.addColorStop(0, '#1E293B');
    sockGrad.addColorStop(0.28, '#CBD5E1');
    sockGrad.addColorStop(0.55, '#475569');
    sockGrad.addColorStop(0.85, '#94A3B8');
    sockGrad.addColorStop(1, '#0F172A');

    ctx.fillStyle = sockGrad;
    ctx.beginPath();
    ctx.ellipse(0, wallH * 0.45, radius * 1.04, radius * 1.04 * squashY, 0, 0, Math.PI);
    ctx.lineTo(-radius * 1.04, -wallH * 0.25);
    ctx.ellipse(0, -wallH * 0.25, radius * 1.04, radius * 1.04 * squashY, 0, Math.PI, 0, true);
    ctx.closePath();
    ctx.fill();

    // Top Chrome Socket Ring
    ctx.beginPath();
    ctx.ellipse(0, -wallH * 0.25, radius * 1.04, radius * 1.04 * squashY, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = depress > 0.2 ? '#FFFFFF' : '#CBD5E1';
    ctx.stroke();

    // Dark interior recessed cavity
    ctx.beginPath();
    ctx.ellipse(0, -wallH * 0.2, radius * 0.84, radius * 0.84 * squashY, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#090A0F';
    ctx.fill();

    // Inner Movable 3D Colored Fret Plunger
    const py = -wallH * 0.35 + plungerDrop;
    ctx.beginPath();
    ctx.ellipse(0, py + 3, radius * 0.78, radius * 0.78 * squashY, 0, 0, Math.PI * 2);
    ctx.fillStyle = dark;
    ctx.fill();

    const capGrad = ctx.createRadialGradient(-radius * 0.22, py - radius * 0.16, radius * 0.08, 0, py, radius * 0.82);
    if (depress > 0.35 || impact > 0.3) {
      capGrad.addColorStop(0, '#FFFFFF');
      capGrad.addColorStop(0.45, this.overdriveActive ? '#FDE68A' : LANE_LIGHT_TINT[lane]);
      capGrad.addColorStop(1, color);
    } else {
      capGrad.addColorStop(0, color);
      capGrad.addColorStop(0.6, dark);
      capGrad.addColorStop(1, '#0B0C10');
    }
    ctx.beginPath();
    ctx.ellipse(0, py, radius * 0.78, radius * 0.78 * squashY, 0, 0, Math.PI * 2);
    ctx.fillStyle = capGrad;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();

    // Crisp accessibility glyph inside plunger
    ctx.save();
    ctx.translate(0, py);
    ctx.scale(1, squashY);
    this.drawLaneGlyph(
      ctx,
      meta.shape,
      radius * 0.34,
      depress > 0.4 ? '#0B0C10' : 'rgba(255,255,255,0.62)'
    );
    ctx.restore();

    ctx.restore();
    ctx.restore();
  }

  /**
   * Renders an ultra-3D sculpted Guitar Hero beveled jewel gem:
   * directional cast shadow -> extruded tall puck wall -> bottom chrome skirt lip ->
   * stepped dual-tone titanium collar -> raised enamel dome with internal caustic glow ->
   * recessed beveled well (or blazing raised pearl HOPO crown) -> dual overhead specular arcs.
   */
  private draw3DNoteGem(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    note: ChartNote,
    progress: number
  ) {
    const meta = LANE_META[note.lane];
    const isStar = this.overdriveActive;
    const baseColor = isStar ? '#F59E0B' : meta.color;
    const darkColor = isStar ? '#78350F' : LANE_DARK_SHADE[note.lane];
    const tintColor = isStar ? '#FEF08A' : LANE_LIGHT_TINT[note.lane];

    const squashY = 0.48;
    const ry = radius * squashY;
    // Balanced physical extrusion height keeps 3D puck depth clear without crowding stacked notes
    const height3D = Math.max(4.5, radius * (0.5 + progress * 0.18));
    const topY = -height3D;

    ctx.save();
    ctx.translate(cx, cy);
    if (note.state === 'missed') {
      ctx.globalAlpha = 0.24;
    }

    // 1. Directional grounded drop shadow onto the brushed metal fretboard
    const shadowGrad = ctx.createRadialGradient(radius * 0.08, 6.5, radius * 0.1, radius * 0.08, 6.5, radius * 1.24);
    shadowGrad.addColorStop(0, 'rgba(0,0,0,0.88)');
    shadowGrad.addColorStop(0.65, 'rgba(0,0,0,0.52)');
    shadowGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.ellipse(radius * 0.08, 6.5, radius * 1.24, ry * 1.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. Lower Chrome Skirt Flange (sits flush against the metal neck)
    const skirtGrad = ctx.createLinearGradient(-radius * 1.05, 0, radius * 1.05, 0);
    skirtGrad.addColorStop(0, '#0F172A');
    skirtGrad.addColorStop(0.22, '#CBD5E1');
    skirtGrad.addColorStop(0.52, '#475569');
    skirtGrad.addColorStop(0.84, '#F8FAFC');
    skirtGrad.addColorStop(1, '#0F172A');
    ctx.fillStyle = skirtGrad;
    ctx.beginPath();
    ctx.ellipse(0, 2.5, radius * 1.06, ry * 1.04, 0, 0, Math.PI * 2);
    ctx.fill();

    // 3. Tall Extruded 3D Cylindrical Puck Wall
    const wallGrad = ctx.createLinearGradient(-radius, 0, radius, 0);
    wallGrad.addColorStop(0, '#04060A');
    wallGrad.addColorStop(0.16, darkColor);
    wallGrad.addColorStop(0.32, baseColor);
    wallGrad.addColorStop(0.46, tintColor);
    wallGrad.addColorStop(0.62, baseColor);
    wallGrad.addColorStop(0.84, darkColor);
    wallGrad.addColorStop(1, '#04060A');

    ctx.beginPath();
    ctx.ellipse(0, 1.2, radius * 1.01, ry * 1.01, 0, 0, Math.PI);
    ctx.lineTo(-radius * 1.01, topY);
    ctx.ellipse(0, topY, radius * 1.01, ry * 1.01, 0, Math.PI, 0, true);
    ctx.closePath();
    ctx.fillStyle = wallGrad;
    ctx.fill();

    // Horizontal machined chrome belt groove around middle of 3D wall
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.lineWidth = Math.max(0.9, radius * 0.055);
    ctx.beginPath();
    ctx.ellipse(0, topY * 0.42, radius * 1.01, ry * 1.01, 0, 0.14, Math.PI - 0.14);
    ctx.stroke();

    // Crisp rim reflection along bottom edge of colored wall
    ctx.strokeStyle = 'rgba(255,255,255,0.62)';
    ctx.lineWidth = Math.max(1.1, radius * 0.075);
    ctx.beginPath();
    ctx.ellipse(0, 1.2, radius, ry, 0, 0.12, Math.PI - 0.12);
    ctx.stroke();

    // 4. Stepped Dual-Tone Titanium & Chrome Collar Bevel
    const outerCollarGrad = ctx.createLinearGradient(-radius, topY - ry, radius, topY + ry);
    outerCollarGrad.addColorStop(0, '#FFFFFF');
    outerCollarGrad.addColorStop(0.28, '#94A3B8');
    outerCollarGrad.addColorStop(0.55, '#F8FAFC');
    outerCollarGrad.addColorStop(0.8, '#334155');
    outerCollarGrad.addColorStop(1, '#E2E8F0');
    ctx.beginPath();
    ctx.ellipse(0, topY, radius * 1.02, ry * 1.02, 0, 0, Math.PI * 2);
    ctx.fillStyle = outerCollarGrad;
    ctx.fill();

    // Inner dark titanium chamfer ring
    ctx.beginPath();
    ctx.ellipse(0, topY - 0.6, radius * 0.91, ry * 0.91, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#0B1120';
    ctx.fill();

    // 5. High-Gloss Raised Enamel Dome Cap with Internal Caustic Bounce Glow
    const innerR = radius * 0.85;
    const innerRy = ry * 0.85;
    const domeGrad = ctx.createRadialGradient(
      -innerR * 0.24,
      topY - innerRy * 0.44,
      innerR * 0.06,
      0,
      topY - 0.8,
      innerR
    );
    domeGrad.addColorStop(0, '#FFFFFF');
    domeGrad.addColorStop(0.24, tintColor);
    domeGrad.addColorStop(0.62, baseColor);
    domeGrad.addColorStop(1, darkColor);

    ctx.beginPath();
    ctx.ellipse(0, topY - 1.5, innerR, innerRy, 0, 0, Math.PI * 2);
    ctx.fillStyle = domeGrad;
    ctx.fill();

    // Lower internal caustic crescent bounce (makes dome look thick & jewel-like)
    ctx.save();
    ctx.strokeStyle = tintColor;
    ctx.globalAlpha = note.state === 'missed' ? 0.14 : 0.65;
    ctx.lineWidth = Math.max(1.4, radius * 0.1);
    ctx.beginPath();
    ctx.ellipse(0, topY - 1.2, innerR * 0.78, innerRy * 0.74, 0, Math.PI * 0.16, Math.PI * 0.84);
    ctx.stroke();
    ctx.restore();

    // 6. Recessed Center Beveled Well — OR blazing raised pearl-white 3D HOPO Crown
    const coreR = radius * 0.46;
    const coreRy = ry * 0.48;
    if (note.isHopo) {
      // Soft pulsing white-gold aura around HOPO cap
      const hopoAura = ctx.createRadialGradient(0, topY - 4, coreR * 0.4, 0, topY - 4, coreR * 1.65);
      hopoAura.addColorStop(0, 'rgba(255,255,255,0.85)');
      hopoAura.addColorStop(0.55, tintColor);
      hopoAura.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save();
      ctx.globalAlpha = note.state === 'missed' ? 0.15 : 0.55 + Math.sin(this.animTimeSec * 14) * 0.18;
      ctx.fillStyle = hopoAura;
      ctx.beginPath();
      ctx.ellipse(0, topY - 4, coreR * 1.65, coreRy * 1.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Extruded pearl-white HOPO dome sidewall
      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.ellipse(0, topY - 1.5, coreR * 1.12, coreRy * 1.12, 0, 0, Math.PI);
      ctx.lineTo(-coreR * 1.12, topY - 5.2);
      ctx.ellipse(0, topY - 5.2, coreR * 1.12, coreRy * 1.12, 0, Math.PI, 0, true);
      ctx.closePath();
      ctx.fill();

      // Blazing pearl-white top crown
      const hopoGrad = ctx.createRadialGradient(-coreR * 0.2, topY - 6.8, 0.8, 0, topY - 5.2, coreR * 1.2);
      hopoGrad.addColorStop(0, '#FFFFFF');
      hopoGrad.addColorStop(0.68, '#F1F5F9');
      hopoGrad.addColorStop(1, tintColor);
      ctx.beginPath();
      ctx.ellipse(0, topY - 5.2, coreR * 1.12, coreRy * 1.12, 0, 0, Math.PI * 2);
      ctx.fillStyle = hopoGrad;
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, radius * 0.065);
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
    } else {
      // Recessed metallic cavity
      ctx.beginPath();
      ctx.ellipse(0, topY - 1.5, coreR * 1.04, coreRy * 1.04, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#070A10';
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, radius * 0.065);
      ctx.strokeStyle = 'rgba(255,255,255,0.68)';
      ctx.stroke();

      // Inner jewel pedestal & geometric lane glyph
      ctx.save();
      ctx.translate(0, topY - 1.5);
      ctx.scale(1, squashY);
      this.drawLaneGlyph(ctx, meta.shape, radius * 0.28, tintColor);
      ctx.restore();
    }

    // 7. Dual-Rim Overhead Concert Specular Highlights
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = Math.max(1.6, radius * 0.1);
    ctx.beginPath();
    ctx.ellipse(0, topY - 2.2, innerR * 0.84, innerRy * 0.78, 0, Math.PI * 1.16, Math.PI * 1.78);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = Math.max(0.8, radius * 0.045);
    ctx.beginPath();
    ctx.ellipse(0, topY - 0.5, radius * 0.96, ry * 0.95, 0, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();

    ctx.restore();
  }

  private drawLaneGlyph(
    ctx: CanvasRenderingContext2D,
    shape: 'circle' | 'triangle' | 'diamond' | 'square' | 'star',
    r: number,
    color: string
  ) {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (shape === 'circle') {
      ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
    } else if (shape === 'triangle') {
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.95, r * 0.76);
      ctx.lineTo(-r * 0.95, r * 0.76);
      ctx.closePath();
    } else if (shape === 'diamond') {
      ctx.moveTo(0, -r);
      ctx.lineTo(r, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r, 0);
      ctx.closePath();
    } else if (shape === 'square') {
      ctx.rect(-r * 0.74, -r * 0.74, r * 1.48, r * 1.48);
    } else {
      for (let i = 0; i < 10; i++) {
        const ang = (i * Math.PI) / 5 - Math.PI / 2;
        const rad = i % 2 === 0 ? r * 1.05 : r * 0.45;
        const x = Math.cos(ang) * rad;
        const y = Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
    ctx.fill();
  }
}
