import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, ArrowLeft, Zap, Gamepad2 } from 'lucide-react';
import type {
  AppSettings,
  Difficulty,
  GameHudSnapshot,
  LaneCount,
  PlayRecord,
  SongBlueprint,
} from '../types/game';
import { LANE_META } from '../types/game';
import { compileGuitarChart } from '../engine/chartCompiler';
import { GuitarGameEngine } from '../engine/GameEngine';
import { synthAudio } from '../engine/synthAudio';
import {
  getButtonLabel,
  getLaneBindingLabel,
  getPresetBinding,
  listConnectedControllers,
  type ConnectedControllerInfo,
} from '../engine/GamepadManager';
import { STAGE_BG_IMAGE } from '../data/library';
import { YouTubeStage, type YouTubePlayerHandle } from './YouTubeStage';

interface GameplayViewProps {
  song: SongBlueprint;
  difficulty: Difficulty;
  laneCount: LaneCount;
  settings: AppSettings;
  albumLabel?: string;
  unlockBanner?: string | null;
  onUpdateOffset: (offsetMs: number) => void;
  onExit: () => void;
  onRecordComplete: (record: PlayRecord) => void;
}

const INITIAL_HUD: GameHudSnapshot = {
  phase: 'loading',
  countdownValue: 5,
  currentTimeSec: 0,
  durationSec: 180,
  score: 0,
  combo: 0,
  maxCombo: 0,
  multiplier: 1,
  rockMeter: 60,
  overdrive: 0,
  overdriveActive: false,
  perfectCount: 0,
  greatCount: 0,
  goodCount: 0,
  missCount: 0,
  accuracy: 100,
  sectionName: 'Intro',
  guitarActive: true,
  lastJudgment: null,
  fps: 60,
  grade: 'S',
  failed: false,
};

const KEY_MAP_4: Record<string, number> = {
  d: 0,
  f: 1,
  j: 2,
  k: 3,
  ArrowLeft: 0,
  ArrowDown: 1,
  ArrowUp: 2,
  ArrowRight: 3,
};
const KEY_MAP_5: Record<string, number> = {
  a: 0,
  s: 1,
  d: 2,
  f: 3,
  g: 4,
  j: 2,
  k: 3,
  l: 4,
};

export function GameplayView({
  song,
  difficulty,
  laneCount,
  settings,
  albumLabel,
  unlockBanner,
  onUpdateOffset,
  onExit,
  onRecordComplete,
}: GameplayViewProps) {
  const chart = useMemo(
    () => compileGuitarChart(song, difficulty, laneCount),
    [song, difficulty, laneCount]
  );

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const padGridRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<GuitarGameEngine | null>(null);
  const ytRef = useRef<YouTubePlayerHandle>(null);
  const localAudioRef = useRef<HTMLAudioElement | null>(null);
  const pointerLanesRef = useRef<Map<number, number>>(new Map());
  const recordedRef = useRef(false);

  const [hud, setHud] = useState<GameHudSnapshot>(INITIAL_HUD);
  const [activeLanesUi, setActiveLanesUi] = useState<boolean[]>(() => new Array(laneCount).fill(false));
  const [ytReady, setYtReady] = useState(song.source !== 'youtube');
  const [ytError, setYtError] = useState<string | null>(null);
  const [usingSynthFallback, setUsingSynthFallback] = useState(song.source === 'synth');
  const [startedByUser, setStartedByUser] = useState(false);
  const [controllerInfo, setControllerInfo] = useState<ConnectedControllerInfo | null>(null);

  const sourceModeRef = useRef<'youtube' | 'synth' | 'local'>(song.source);
  sourceModeRef.current = usingSynthFallback ? 'synth' : song.source;

  const hudPhaseRef = useRef<GameHudSnapshot['phase']>(hud.phase);
  hudPhaseRef.current = hud.phase;
  const startedRef = useRef(startedByUser);
  startedRef.current = startedByUser;
  const ytReadyRef = useRef(ytReady);
  ytReadyRef.current = ytReady;
  const ytErrorRef = useRef(ytError);
  ytErrorRef.current = ytError;
  const pendingUseSynthRef = useRef(song.source === 'synth');
  const startGenRef = useRef(0);

  // Keep latest callbacks in refs so engine never goes stale on pause/confirm/back/restart
  const togglePauseRef = useRef<() => void>(() => {});
  const startPlaybackRef = useRef<(forceSynth?: boolean) => void>(() => {});
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const offsetRef = useRef(settings.audioOffsetMs);
  offsetRef.current = settings.audioOffsetMs;
  const updateOffsetRef = useRef(onUpdateOffset);
  updateOffsetRef.current = onUpdateOffset;
  const retryRef = useRef<() => void>(() => {});
  const recordCompleteRef = useRef(onRecordComplete);
  recordCompleteRef.current = onRecordComplete;

  // Detect connected gamepads live
  useEffect(() => {
    const sync = () => {
      const pads = listConnectedControllers();
      setControllerInfo(pads[0] ?? null);
    };
    sync();
    window.addEventListener('gamepadconnected', sync);
    window.addEventListener('gamepaddisconnected', sync);
    const id = window.setInterval(sync, 1800);
    return () => {
      window.removeEventListener('gamepadconnected', sync);
      window.removeEventListener('gamepaddisconnected', sync);
      window.clearInterval(id);
    };
  }, []);

  // Initialize high-FPS 3D Canvas Engine
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    recordedRef.current = false;

    const engine = new GuitarGameEngine(
      canvas,
      chart,
      {
        getExternalTimeSec: () => {
          if (sourceModeRef.current === 'youtube') {
            return ytRef.current?.getCurrentTime() ?? null;
          }
          if (sourceModeRef.current === 'local') {
            const el = localAudioRef.current;
            return el && Number.isFinite(el.currentTime) ? el.currentTime : null;
          }
          return synthAudio.getSessionTimeSec();
        },
        isExternalPlaying: () => {
          if (sourceModeRef.current === 'youtube') {
            return ytRef.current?.isPlaying() ?? false;
          }
          if (sourceModeRef.current === 'local') {
            const el = localAudioRef.current;
            return el ? !el.paused && !el.ended : false;
          }
          return true;
        },
        onHudUpdate: (snapshot) => setHud(snapshot),
        onActiveLanesChange: (lanes) => setActiveLanesUi(lanes),
        onControllerPause: () => {
          const curPhase = engineRef.current?.getPhase() ?? hudPhaseRef.current;
          if (
            startedRef.current &&
            (curPhase === 'playing' || curPhase === 'countdown' || curPhase === 'paused')
          ) {
            togglePauseRef.current();
          }
        },
        onControllerConfirm: () => {
          const curPhase = engineRef.current?.getPhase() ?? hudPhaseRef.current;
          if (!startedRef.current) {
            if (ytErrorRef.current && song.source === 'youtube') startPlaybackRef.current(true);
            else if (ytReadyRef.current || song.source !== 'youtube') startPlaybackRef.current(false);
          } else if (curPhase === 'paused') {
            togglePauseRef.current();
          } else if (curPhase === 'ended') {
            retryRef.current();
          }
        },
        onControllerBack: () => {
          const curPhase = engineRef.current?.getPhase() ?? hudPhaseRef.current;
          if (!startedRef.current || curPhase === 'paused' || curPhase === 'ended') {
            exitRef.current();
          }
        },
        onControllerRestart: () => {
          const curPhase = engineRef.current?.getPhase() ?? hudPhaseRef.current;
          if (curPhase === 'paused' || curPhase === 'ended') {
            retryRef.current();
          }
        },
        onControllerDirPress: (dir) => {
          const curPhase = engineRef.current?.getPhase() ?? hudPhaseRef.current;
          if (curPhase !== 'paused') return;
          if (dir === 'left') {
            updateOffsetRef.current(Math.max(-250, offsetRef.current - 10));
          } else if (dir === 'right') {
            updateOffsetRef.current(Math.min(250, offsetRef.current + 10));
          }
        },
        onCountdownComplete: () => {
          synthAudio.ensureContext();
          const useSynth = pendingUseSynthRef.current;
          if (useSynth) {
            synthAudio.startSession(song.bpm, song.synthPreset || 'drive', 0);
          } else if (song.source === 'local' && localAudioRef.current) {
            const el = localAudioRef.current;
            synthAudio.attachTrackAudio(el);
            el.muted = false;
            el.currentTime = 0;
            el.play().catch(() => {});
          } else if (song.source === 'youtube') {
            ytRef.current?.seekTo(0);
            ytRef.current?.play();
          }
        },
        onSongEnd: (finalSnap) => {
          if (sourceModeRef.current === 'youtube') ytRef.current?.pause();
          if (sourceModeRef.current === 'local') localAudioRef.current?.pause();
          if (sourceModeRef.current === 'synth') synthAudio.stopSession();

          if (!recordedRef.current) {
            recordedRef.current = true;
            recordCompleteRef.current({
              id: `run-${Date.now()}`,
              songId: song.id,
              title: song.title,
              artist: song.artist,
              source: song.source,
              difficulty,
              laneCount,
              bpm: song.bpm,
              score: finalSnap.score,
              accuracy: finalSnap.accuracy,
              maxCombo: finalSnap.maxCombo,
              perfectCount: finalSnap.perfectCount,
              greatCount: finalSnap.greatCount,
              goodCount: finalSnap.goodCount,
              missCount: finalSnap.missCount,
              grade: finalSnap.grade,
              failed: Boolean(finalSnap.failed),
              playedAt: Date.now(),
            });
          }
        },
      },
      {
        audioOffsetMs: settings.audioOffsetMs,
        highwaySpeed: settings.highwaySpeed,
        hapticsEnabled: settings.hapticsEnabled,
        hitSoundEnabled: settings.hitSoundEnabled,
        fpsMode: settings.fpsMode,
        controller: settings.controller,
      }
    );

    engineRef.current = engine;
    engine.startRenderIdle(); // Render live 3D receptors immediately!

    let orientTimer = 0;
    const handleResize = () => engine.resize();
    const handleOrientation = () => {
      engine.resize();
      window.clearTimeout(orientTimer);
      orientTimer = window.setTimeout(() => engine.resize(), 120);
    };
    const handleBlur = () => {
      pointerLanesRef.current.clear();
      engine.releaseAllLanes();
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleOrientation);
    window.addEventListener('blur', handleBlur);

    return () => {
      window.clearTimeout(orientTimer);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleOrientation);
      window.removeEventListener('blur', handleBlur);
      engine.destroy();
      engineRef.current = null;
      synthAudio.stopSession();
      synthAudio.detachTrackAudio();
      localAudioRef.current?.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chart, difficulty, laneCount, song.id, song.title, song.artist, song.source, song.bpm]);

  // Live-update settings & controller bindings without resetting song!
  useEffect(() => {
    engineRef.current?.updateSettings({
      audioOffsetMs: settings.audioOffsetMs,
      highwaySpeed: settings.highwaySpeed,
      hapticsEnabled: settings.hapticsEnabled,
      hitSoundEnabled: settings.hitSoundEnabled,
      fpsMode: settings.fpsMode,
      controller: settings.controller,
    });
  }, [settings]);

  const startPlayback = (forceSynth = false) => {
    const gen = ++startGenRef.current;
    synthAudio.ensureContext();
    setStartedByUser(true);
    recordedRef.current = false;

    const useSynth = forceSynth || usingSynthFallback;
    pendingUseSynthRef.current = useSynth;
    if (forceSynth) {
      setUsingSynthFallback(true);
      setYtError(null);
    }

    // Stop and rewind any existing audio so the 5-second countdown plays in silence
    synthAudio.stopSession();
    if (song.source === 'youtube') {
      ytRef.current?.pause();
      ytRef.current?.seekTo(0);
    }

    const el = localAudioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
      if (!useSynth && song.source === 'local') {
        el.volume = 1.0;
        synthAudio.attachTrackAudio(el);
        // Silently unlock <audio> inside the user gesture so mobile browsers allow playback after 5s
        el.muted = true;
        const playPromise = el.play();
        if (playPromise) {
          playPromise
            .then(() => {
              if (startGenRef.current !== gen) return;
              const phase = engineRef.current?.getPhase();
              if (phase === 'countdown' || phase === 'paused' || phase === 'loading') {
                el.pause();
                el.currentTime = 0;
              }
              el.muted = false;
            })
            .catch(() => {
              if (startGenRef.current === gen) {
                el.muted = false;
              }
            });
        } else {
          el.muted = false;
        }
      }
    }

    engineRef.current?.start(false);
  };
  startPlaybackRef.current = startPlayback;

  const handleTogglePause = () => {
    const phase = engineRef.current?.getPhase() ?? hudPhaseRef.current;
    if (phase === 'playing') {
      engineRef.current?.setPhase('paused');
      if (sourceModeRef.current === 'youtube') ytRef.current?.pause();
      if (sourceModeRef.current === 'local') localAudioRef.current?.pause();
      if (sourceModeRef.current === 'synth') synthAudio.pauseSession();
    } else if (phase === 'countdown') {
      engineRef.current?.setPhase('paused');
      localAudioRef.current?.pause();
    } else if (phase === 'paused') {
      synthAudio.ensureContext();
      const nextPhase = engineRef.current?.setPhase('playing');
      if (nextPhase === 'playing') {
        if (sourceModeRef.current === 'youtube') ytRef.current?.play();
        if (sourceModeRef.current === 'local' && localAudioRef.current) {
          const el = localAudioRef.current;
          synthAudio.attachTrackAudio(el);
          el.muted = false;
          el.play().catch(() => {});
        }
        if (sourceModeRef.current === 'synth') synthAudio.resumeSession();
      }
    }
  };
  togglePauseRef.current = handleTogglePause;

  // Desktop keyboard controls (press any key to start + live play controls)
  useEffect(() => {
    const map = laneCount === 5 ? KEY_MAP_5 : KEY_MAP_4;
    const IGNORED_START_KEYS = new Set([
      'Shift',
      'Control',
      'Alt',
      'Meta',
      'CapsLock',
      'NumLock',
      'ScrollLock',
      'Dead',
      'Process',
    ]);
    const down = (e: KeyboardEvent) => {
      if (e.repeat) return;

      if (!startedRef.current) {
        if (e.metaKey || e.ctrlKey || e.altKey || IGNORED_START_KEYS.has(e.key)) return;
        if (song.source === 'youtube' && !ytReadyRef.current && !ytErrorRef.current) return;
        e.preventDefault();
        startPlaybackRef.current(Boolean(ytErrorRef.current && song.source === 'youtube'));
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        engineRef.current?.triggerOverdrive();
        return;
      }
      if (e.key === 'Escape') {
        handleTogglePause();
        return;
      }
      const lane = map[e.key] ?? map[e.key.toLowerCase()];
      if (lane !== undefined) {
        engineRef.current?.pressLane(lane);
      }
    };
    const up = (e: KeyboardEvent) => {
      const lane = map[e.key] ?? map[e.key.toLowerCase()];
      if (lane !== undefined) {
        engineRef.current?.releaseLane(lane);
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laneCount, song.source]);

  const handleRetry = () => {
    engineRef.current?.releaseAllLanes();
    pointerLanesRef.current.clear();
    startPlayback(usingSynthFallback);
  };
  retryRef.current = handleRetry;

  // Accurate lane resolver using actual visual pad grid bounds (fixes tablet/desktop misalignment!)
  const resolveLaneFromPointer = (clientX: number): number => {
    const gridEl = padGridRef.current;
    const rect = gridEl ? gridEl.getBoundingClientRect() : null;
    if (!rect || rect.width <= 0) {
      return Math.floor(Math.max(0, Math.min(0.9999, clientX / window.innerWidth)) * laneCount);
    }
    const rel = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
    return Math.floor(rel * laneCount);
  };

  const handleTouchDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events without active pointer
    }
    const lane = resolveLaneFromPointer(e.clientX);
    pointerLanesRef.current.set(e.pointerId, lane);
    engineRef.current?.pressLane(lane);
  };

  const handleTouchMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerLanesRef.current.has(e.pointerId)) return;
    const prevLane = pointerLanesRef.current.get(e.pointerId)!;
    const nextLane = resolveLaneFromPointer(e.clientX);
    if (nextLane !== prevLane) {
      pointerLanesRef.current.set(e.pointerId, nextLane);
      const stillHeld = Array.from(pointerLanesRef.current.values()).includes(prevLane);
      if (!stillHeld) engineRef.current?.releaseLane(prevLane);
      engineRef.current?.pressLane(nextLane);
    }
  };

  const handleTouchUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const prevLane = pointerLanesRef.current.get(e.pointerId);
    if (prevLane === undefined) return;
    pointerLanesRef.current.delete(e.pointerId);
    const stillHeld = Array.from(pointerLanesRef.current.values()).includes(prevLane);
    if (!stillHeld) engineRef.current?.releaseLane(prevLane);
  };

  // Compute dynamic button hint labels (shows Xbox/PS/Nintendo/Guitar button labels when controller connected!)
  const activeLabels = useMemo(() => {
    if (!controllerInfo) {
      return LANE_META.slice(0, laneCount).map((m) => (laneCount === 5 ? m.key5 : m.key4));
    }
    const binding =
      settings.controller.customBinding ??
      getPresetBinding(settings.controller.preset, controllerInfo.brand, laneCount);
    return LANE_META.slice(0, laneCount).map((_, i) =>
      getLaneBindingLabel(binding, i, controllerInfo.brand)
    );
  }, [controllerInfo, laneCount, settings.controller]);

  const ctrlHints = useMemo(() => {
    if (!controllerInfo) return null;
    const binding =
      settings.controller.customBinding ??
      getPresetBinding(settings.controller.preset, controllerInfo.brand, laneCount);
    const brand = controllerInfo.brand;
    return {
      confirm: getButtonLabel(binding.confirm ?? (brand === 'nintendo' ? 1 : 0), brand),
      back: getButtonLabel(binding.back ?? (brand === 'nintendo' ? 0 : 1), brand),
      restart: getButtonLabel(binding.restart ?? 3, brand),
      power: getButtonLabel(binding.overdrive ?? 8, brand),
    };
  }, [controllerInfo, laneCount, settings.controller]);

  const progressPct = Math.min(100, Math.max(0, (hud.currentTimeSec / Math.max(1, hud.durationSec)) * 100));

  return (
    <div className="fixed inset-0 z-50 bg-[#0B0C10] overflow-hidden select-none touch-none">
      {song.source === 'local' && song.localAudioUrl ? (
        <audio
          ref={localAudioRef}
          src={song.localAudioUrl}
          preload="auto"
          onEnded={() => {
            if ((engineRef.current?.getPhase() ?? hudPhaseRef.current) === 'playing') {
              engineRef.current?.finishSong();
            }
          }}
        />
      ) : null}

      {/* Upper Concert Stage Video Wall */}
      <div className="gp-stage absolute top-0 left-0 right-0 overflow-hidden">
        {song.source === 'youtube' && song.videoId && !usingSynthFallback ? (
          <YouTubeStage
            ref={ytRef}
            videoId={song.videoId}
            onReady={() => setYtReady(true)}
            onStateChange={(state) => {
              if (state === 0 && (engineRef.current?.getPhase() ?? hudPhaseRef.current) === 'playing') {
                engineRef.current?.finishSong();
              }
            }}
            onError={(code) => {
              if (code === 101 || code === 150 || code === 100 || code === 2) {
                setYtError('This YouTube video blocks in-app playback. You can switch to Studio Backing Audio or pick another video.');
              } else {
                setYtError('Could not stream audio from YouTube right now.');
              }
              setYtReady(false);
            }}
          />
        ) : (
          <div className="relative w-full h-full">
            <img
              src={STAGE_BG_IMAGE}
              alt="Concert stage"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-65"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#0B0C10]/30 via-[#0B0C10]/60 to-[#0B0C10]" />
          </div>
        )}
      </div>

      {/* Subtle ambient background glow below video wall */}
      <div className="gp-stage-bg absolute inset-x-0 bottom-0 bg-gradient-to-b from-[#0B0C10] via-[#0E1017] to-[#0B0C10] pointer-events-none" />

      {/* Song Progress Hairline */}
      <div className="absolute top-0 left-0 right-0 h-[3px] bg-white/[0.08] z-30">
        <div
          className="h-full bg-[#F59E0B] transition-[width] duration-150"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* 60-120 FPS 3D Canvas Guitar Highway */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full z-10 pointer-events-none"
      />

      {/* Compact Top Floating HUD */}
      <div className="absolute top-0 left-0 right-0 z-30 pt-safe px-safe pointer-events-none">
        <div className="px-2.5 pt-1.5 flex items-start justify-between">
        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={handleTogglePause}
            aria-label="Pause"
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#0B0C10]/75 backdrop-blur-md border border-white/[0.12] flex items-center justify-center text-[#F4F5F7] active:scale-95 transition-transform"
          >
            <Pause className="w-4 h-4" />
          </button>
          <div className="hidden sm:block max-w-[180px]">
            <p className="text-[11px] font-semibold text-[#F4F5F7] truncate">{song.title}</p>
            <p className="text-[10px] text-[#A3ABC0] truncate">
              {hud.sectionName} · {song.bpm} BPM
            </p>
          </div>
          {controllerInfo ? (
            <div className="flex items-center gap-1 text-[10px] text-[#F59E0B] pl-0.5">
              <Gamepad2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{controllerInfo.brandLabel}</span>
            </div>
          ) : null}
        </div>

        <div className="text-right pr-0.5">
          <div className="font-display text-3xl sm:text-4xl font-extrabold leading-none text-[#F4F5F7] tabular-nums drop-shadow">
            {hud.score.toLocaleString()}
          </div>
          <div className="text-[10px] font-mono-num text-[#F59E0B] mt-0.5">
            {hud.multiplier}× · {hud.accuracy.toFixed(0)}%
          </div>
        </div>
        </div>
      </div>

      {/* Left Edge Power Mode Energy Gauge (tap, Space, or Controller button/tilt when 100% full) */}
      <button
        type="button"
        onClick={() => engineRef.current?.triggerOverdrive()}
        onPointerDown={(e) => {
          e.stopPropagation();
          engineRef.current?.triggerOverdrive();
        }}
        disabled={hud.overdrive < 100 && !hud.overdriveActive}
        aria-label="Activate Power Mode"
        className={`gp-overdrive-pos fixed top-1/2 -translate-y-1/2 z-30 w-11 py-2 px-1 rounded-xl border backdrop-blur-sm flex flex-col items-center gap-1 transition-all ${
          hud.overdriveActive
            ? 'bg-[#F59E0B]/35 border-[#FEF08A] text-[#FEF08A] shadow-[0_0_20px_rgba(251,191,36,0.55)]'
            : hud.overdrive >= 100
            ? 'bg-[#F59E0B]/25 border-[#FBBF24] text-[#FDE68A] shadow-[0_0_18px_rgba(245,158,11,0.55)] animate-pulse'
            : 'bg-[#0B0C10]/65 border-white/[0.1] text-[#8B92A5]'
        }`}
      >
        <Zap className={`w-3.5 h-3.5 ${hud.overdrive >= 100 || hud.overdriveActive ? 'fill-current' : ''}`} />
        <span className="text-[7px] font-bold tracking-wider uppercase leading-none">
          {hud.overdriveActive ? 'ON' : hud.overdrive >= 100 ? 'READY' : 'PWR'}
        </span>
        <div className="gp-side-bar-od w-2.5 rounded-full bg-black/60 border border-white/[0.1] overflow-hidden flex flex-col justify-end p-[1px]">
          <div
            className={`w-full rounded-full transition-[height] duration-100 ${
              hud.overdriveActive
                ? 'bg-gradient-to-t from-[#F59E0B] via-[#FDE047] to-white'
                : hud.overdrive >= 100
                ? 'bg-gradient-to-t from-[#F59E0B] to-[#FEF08A]'
                : 'bg-[#38BDF8]'
            }`}
            style={{ height: `${Math.min(100, Math.max(0, hud.overdrive))}%` }}
          />
        </div>
        <span className="text-[8px] font-mono-num leading-none text-white/80 max-w-full truncate">
          {hud.overdriveActive
            ? '2×'
            : hud.overdrive >= 100
            ? ctrlHints
              ? ctrlHints.power.split(' ')[0]
              : 'SPC'
            : `${hud.overdrive}%`}
        </span>
      </button>

      {/* Right Edge Classic 3-Zone Guitar Hero Rock Meter (Red = Fail, Amber = Steady, Green = Rocking) */}
      <div
        className={`gp-rock-pos fixed top-1/2 -translate-y-1/2 z-20 pointer-events-none flex flex-col items-center gap-1 px-1.5 py-2 rounded-xl bg-[#0B0C10]/65 backdrop-blur-sm border transition-all ${
          hud.rockMeter < 30 && hud.phase === 'playing'
            ? 'border-[#EF4444]/85 shadow-[0_0_16px_rgba(239,68,68,0.55)] animate-pulse'
            : 'border-white/[0.1]'
        }`}
      >
        <span
          className={`text-[7px] font-bold tracking-wider uppercase leading-none ${
            hud.rockMeter < 30 && hud.phase === 'playing'
              ? 'text-[#F87171]'
              : hud.rockMeter >= 66
              ? 'text-[#4ADE80]'
              : 'text-white/65'
          }`}
        >
          {hud.rockMeter < 30 && hud.phase === 'playing' ? 'FAIL' : 'ROCK'}
        </span>
        <div className="gp-side-bar-rock relative w-3 rounded-full overflow-hidden border border-white/[0.18] flex flex-col">
          {/* Top Green Zone (66 - 100) */}
          <div className="h-[34%] w-full bg-gradient-to-b from-[#22C55E] to-[#16A34A]" />
          {/* Middle Amber Zone (30 - 66) */}
          <div className="h-[36%] w-full bg-gradient-to-b from-[#FBBF24] to-[#D97706] border-y border-black/40" />
          {/* Bottom Red Danger Zone (0 - 30) */}
          <div className="h-[30%] w-full bg-gradient-to-b from-[#EF4444] to-[#991B1B]" />
          {/* Darkened mask above current rock level */}
          <div
            className="absolute inset-x-0 top-0 bg-black/55 transition-[height] duration-120"
            style={{ height: `${Math.max(0, 100 - Math.min(100, Math.max(0, hud.rockMeter)))}%` }}
          />
          {/* Crisp white moving indicator needle */}
          <div
            className="absolute -left-[2px] -right-[2px] h-[3px] -translate-y-1/2 rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.95)] transition-[top] duration-120"
            style={{ top: `${100 - Math.min(100, Math.max(0, hud.rockMeter))}%` }}
          />
        </div>
        <span className="text-[8px] font-mono-num leading-none text-white/75">
          {hud.rockMeter}
        </span>
      </div>

      {/* Multi-Touch 3D Thumb Fret Buttons (exact bounding-box aligned across phone/tablet/desktop) */}
      <div
        onPointerDown={handleTouchDown}
        onPointerMove={handleTouchMove}
        onPointerUp={handleTouchUp}
        onPointerCancel={handleTouchUp}
        onPointerLeave={handleTouchUp}
        className="absolute bottom-0 left-0 right-0 h-[28%] z-20 touch-none flex items-end justify-center pb-safe px-safe cursor-pointer"
      >
        <div
          ref={padGridRef}
          className="gp-fret-grid px-2 pb-1.5 sm:pb-2 grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${laneCount}, minmax(0, 1fr))` }}
        >
          {LANE_META.slice(0, laneCount).map((meta, laneIdx) => {
            const pressed = activeLanesUi[laneIdx];
            return (
              <div
                key={meta.name}
                style={{
                  borderColor: pressed ? '#FFFFFF' : meta.color,
                  background: pressed
                    ? `linear-gradient(180deg, #FFFFFF 0%, ${meta.glow} 25%, ${meta.color} 100%)`
                    : `linear-gradient(180deg, #252A36 0%, #14171F 72%, #0D0F14 100%)`,
                  boxShadow: pressed
                    ? `0 1px 0 ${meta.dim}, 0 0 18px ${meta.color}99`
                    : `0 4px 0 ${meta.dim}, 0 6px 12px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.22)`,
                  transform: pressed ? 'translateY(3px) scale(0.97)' : 'translateY(0)',
                }}
                className="gp-fret-btn rounded-xl border-2 flex flex-col items-center justify-center transition-all duration-[55ms] pointer-events-none"
              >
                <span
                  style={{ backgroundColor: pressed ? '#0B0C10' : meta.color }}
                  className="w-3.5 h-1 rounded-full mb-1 opacity-90"
                />
                <span
                  className={`text-[10px] font-mono font-semibold truncate max-w-full px-1 ${
                    pressed ? 'text-[#0B0C10]' : 'text-white/75'
                  }`}
                >
                  {activeLabels[laneIdx]}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Pre-Start Tap or Press Any Key Overlay */}
      {!startedByUser ? (
        <div className="fixed inset-0 z-40 bg-[#07080C]/80 backdrop-blur-md flex items-end sm:items-center justify-center p-3 pb-safe px-safe">
          <div className="w-full max-w-sm max-h-[92dvh] android-scroll rounded-2xl bg-[#0B0C10]/92 border border-white/[0.1] p-4 space-y-3 shadow-2xl shadow-black/50">
            <div>
              <p className="text-[10px] font-medium text-[#F59E0B] capitalize">
                {albumLabel ? `${albumLabel} · ` : ''}
                {difficulty} · {laneCount} lanes · {song.bpm} BPM
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-[#F4F5F7] mt-0.5 leading-tight">
                {song.title}
              </h2>
              <p className="text-xs text-white/60">{song.artist}</p>
            </div>

            {controllerInfo ? (
              <div className="flex items-center gap-1.5 text-[11px] text-[#F59E0B] bg-[#F59E0B]/10 px-2.5 py-1.5 rounded-lg border border-[#F59E0B]/25">
                <Gamepad2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {controllerInfo.name} ready ({activeLabels.join(' · ')})
                </span>
              </div>
            ) : null}

            {ytError ? (
              <div className="rounded-xl bg-[#2A1519]/90 border border-[#EF4444]/35 p-2.5 text-[11px] text-[#FCA5A5] leading-relaxed">
                {ytError}
              </div>
            ) : (
              <p className="text-[11px] text-white/55 leading-relaxed">
                Tap or press any key to begin a 5-second countdown. Hit the bottom fret buttons as notes cross the receptors.
              </p>
            )}

            <div className="space-y-2 pt-0.5">
              {!ytError ? (
                <button
                  type="button"
                  disabled={!ytReady && song.source === 'youtube'}
                  onClick={() => startPlayback(false)}
                  className="w-full h-11 rounded-xl bg-[#F4F5F7] hover:bg-white text-[#07080C] font-semibold text-sm flex items-center justify-center gap-1.5 disabled:opacity-50 transition-transform active:scale-[0.98]"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {song.source === 'youtube' && !ytReady ? 'Loading YouTube player...' : 'Tap or Press Any Key'}
                </button>
              ) : null}

              {song.source === 'youtube' && ytError ? (
                <button
                  type="button"
                  onClick={() => startPlayback(true)}
                  className="w-full h-11 rounded-xl bg-[#F4F5F7] hover:bg-white text-[#07080C] font-semibold text-sm flex items-center justify-center gap-1.5 transition-transform active:scale-[0.98]"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Play With Studio Backing
                </button>
              ) : null}

              <button
                type="button"
                onClick={onExit}
                className="w-full h-9 rounded-lg text-xs font-medium text-white/60 hover:text-white transition-colors"
              >
                Return to List{ctrlHints ? ` (${ctrlHints.back})` : ''}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Pause Sheet */}
      {hud.phase === 'paused' ? (
        <div className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 pb-safe px-safe">
          <div className="w-full max-w-xs max-h-[92dvh] android-scroll rounded-2xl bg-[#13151B] border border-white/[0.08] p-4 space-y-2.5 animate-sheet-up">
            <h2 className="font-display text-2xl font-extrabold text-[#F4F5F7]">Paused</h2>
            <p className="text-[11px] text-[#8B92A5] tabular-nums truncate">
              {song.title} · {hud.accuracy}% · {hud.combo} streak
            </p>
            <div className="flex items-center justify-between gap-2 bg-[#1A1D26] rounded-xl px-2.5 py-1.5">
              <span className="text-[11px] text-[#9DA5B8]">Audio sync</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onUpdateOffset(Math.max(-250, settings.audioOffsetMs - 10))}
                  className="h-8 px-2 rounded-md bg-[#252A36] text-[11px] font-mono-num text-[#F4F5F7] active:scale-95"
                >
                  -10ms
                </button>
                <span className="text-[11px] font-mono-num text-[#F59E0B] w-12 text-center">
                  {settings.audioOffsetMs >= 0 ? `+${settings.audioOffsetMs}` : settings.audioOffsetMs}ms
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateOffset(Math.min(250, settings.audioOffsetMs + 10))}
                  className="h-8 px-2 rounded-md bg-[#252A36] text-[11px] font-mono-num text-[#F4F5F7] active:scale-95"
                >
                  +10ms
                </button>
              </div>
            </div>
            <div className="space-y-1.5 pt-1">
              <button
                type="button"
                onClick={handleTogglePause}
                className="w-full h-10 rounded-xl bg-[#F59E0B] text-[#0B0C10] font-semibold text-xs flex items-center justify-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Resume{ctrlHints ? ` (${ctrlHints.confirm})` : ''}
              </button>
              <button
                type="button"
                onClick={handleRetry}
                className="w-full h-10 rounded-xl bg-[#1F2430] text-[#F4F5F7] font-semibold text-xs flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restart Song{ctrlHints ? ` (${ctrlHints.restart})` : ''}
              </button>
              <button
                type="button"
                onClick={onExit}
                className="w-full h-9 rounded-xl text-[#9DA5B8] font-medium text-xs flex items-center justify-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Return to List{ctrlHints ? ` (${ctrlHints.back})` : ''}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Song Complete Results / Score Screen */}
      {hud.phase === 'ended' ? (
        <div className="fixed inset-0 z-40 bg-[#07080C]/85 backdrop-blur-lg flex items-end sm:items-center justify-center p-3 pb-safe px-safe">
          <div className="w-full max-w-sm max-h-[92dvh] android-scroll rounded-2xl bg-[#0B0C10]/92 border border-white/[0.1] p-4 space-y-3 shadow-2xl shadow-black/60 animate-sheet-up">
            <div className="flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <p
                  className={`text-[10px] font-semibold capitalize ${
                    hud.failed ? 'text-[#F87171]' : 'text-[#F59E0B]'
                  }`}
                >
                  {hud.failed
                    ? `Song Failed at ${Math.round(progressPct)}% · Rock Meter Empty`
                    : `${albumLabel ? `${albumLabel} · ` : ''}${difficulty} · ${laneCount} lanes`}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-[#F4F5F7] truncate leading-tight">
                  {song.title}
                </h2>
                <p className="text-[11px] text-white/55 truncate">{song.artist}</p>
              </div>
              <div
                className={`w-12 h-12 sm:w-14 sm:h-14 rounded-xl border flex items-center justify-center font-display text-3xl font-extrabold shrink-0 ${
                  hud.failed
                    ? 'bg-[#EF4444]/15 border-[#EF4444]/45 text-[#EF4444]'
                    : 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]'
                }`}
              >
                {hud.grade}
              </div>
            </div>

            {!hud.failed && unlockBanner ? (
              <div className="rounded-xl bg-[#22C55E]/15 border border-[#22C55E]/35 px-3 py-2 text-[11px] font-semibold text-[#86EFAC] text-center">
                {unlockBanner}
              </div>
            ) : null}

            <div className="grid grid-cols-3 gap-1.5 py-2.5 border-y border-white/[0.08] text-center">
              <div>
                <div className="font-mono-num text-base sm:text-lg font-bold text-[#F4F5F7]">
                  {hud.score.toLocaleString()}
                </div>
                <div className="text-[10px] text-white/55">Score</div>
              </div>
              <div>
                <div className="font-mono-num text-base sm:text-lg font-bold text-[#F59E0B]">
                  {hud.accuracy}%
                </div>
                <div className="text-[10px] text-white/55">Accuracy</div>
              </div>
              <div>
                <div className="font-mono-num text-base sm:text-lg font-bold text-[#F4F5F7]">
                  {hud.maxCombo}
                </div>
                <div className="text-[10px] text-white/55">Max Streak</div>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1.5 text-center text-[11px] tabular-nums">
              <div>
                <div className="font-semibold text-[#FBBF24]">{hud.perfectCount}</div>
                <div className="text-[10px] text-white/50">Perfect</div>
              </div>
              <div>
                <div className="font-semibold text-[#4ADE80]">{hud.greatCount}</div>
                <div className="text-[10px] text-white/50">Great</div>
              </div>
              <div>
                <div className="font-semibold text-[#93C5FD]">{hud.goodCount}</div>
                <div className="text-[10px] text-white/50">Good</div>
              </div>
              <div>
                <div className="font-semibold text-[#F87171]">{hud.missCount}</div>
                <div className="text-[10px] text-white/50">Miss</div>
              </div>
            </div>

            <div className="space-y-2 pt-0.5">
              <button
                type="button"
                onClick={handleRetry}
                className="w-full h-10 rounded-xl bg-[#F4F5F7] hover:bg-white text-[#07080C] font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-transform active:scale-[0.98]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {hud.failed ? 'Try Again' : 'Play Again'}{ctrlHints ? ` (${ctrlHints.confirm})` : ''}
              </button>
              <button
                type="button"
                onClick={onExit}
                className="w-full h-10 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-[#F4F5F7] font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors active:scale-[0.98]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Return to List{ctrlHints ? ` (${ctrlHints.back})` : ''}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
