import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import {
  Pause,
  Play,
  Radio,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { DriveTrack } from '../types/game';

export interface ConsoleRadioHandle {
  skipNext: () => void;
  toggleMute: () => void;
  togglePlay: () => void;
}

interface ConsoleRadioProps {
  ref?: Ref<ConsoleRadioHandle>;
  tracks: DriveTrack[];
  loading: boolean;
  enabled: boolean;
  dockOpen: boolean;
  suspended: boolean; // true during active gameplay so radio never overlaps game audio
  onToggleEnabled: () => void;
  onCloseDock: () => void;
  onStatusChange?: (status: { isPlaying: boolean; currentTitle: string | null }) => void;
}

const STORAGE_KEYS = {
  muted: 'fretline_radio_muted_v1',
};

function shuffleTracks(list: DriveTrack[], avoidId?: string): DriveTrack[] {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  if (avoidId && copy.length > 1 && copy[0].id === avoidId) {
    const swapIdx = 1 + Math.floor(Math.random() * (copy.length - 1));
    [copy[0], copy[swapIdx]] = [copy[swapIdx], copy[0]];
  }
  return copy;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function ConsoleRadio({
  ref,
  tracks,
  loading,
  enabled,
  dockOpen,
  suspended,
  onToggleEnabled,
  onCloseDock,
  onStatusChange,
}: ConsoleRadioProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const queueRef = useRef<DriveTrack[]>([]);
  const errorStreakRef = useRef(0);
  const userPausedRef = useRef(!enabled);
  userPausedRef.current = !enabled;

  const [currentTrack, setCurrentTrack] = useState<DriveTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [progress, setProgress] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.muted) === '1';
    } catch {
      return false;
    }
  });
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.muted, muted ? '1' : '0');
    } catch {
      // ignore storage quota
    }
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
  }, [muted]);

  useEffect(() => {
    onStatusChange?.({
      isPlaying: isPlaying && enabled && !suspended,
      currentTitle: currentTrack?.title ?? null,
    });
  }, [isPlaying, enabled, suspended, currentTrack, onStatusChange]);

  const pullNextTrack = useCallback(
    (avoidId?: string): DriveTrack | null => {
      if (tracks.length === 0) return null;
      const validIds = new Set(tracks.map((t) => t.id));
      queueRef.current = queueRef.current.filter((t) => validIds.has(t.id));
      if (queueRef.current.length === 0) {
        queueRef.current = shuffleTracks(tracks, avoidId);
      }
      return queueRef.current.shift() ?? null;
    },
    [tracks]
  );

  const attemptPlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !el.src || suspended || userPausedRef.current) return;
    el.volume = 0.55;
    el.muted = mutedRef.current;
    const p = el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        setAutoplayBlocked(false);
        setLoadError(false);
        setIsPlaying(true);
      }).catch((err: unknown) => {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError') {
          setAutoplayBlocked(true);
          setIsPlaying(false);
        }
      });
    }
  }, [suspended]);

  const playNextRandom = useCallback(() => {
    setLoadError(false);
    setProgress(0);
    setCurrentTimeSec(0);
    setDurationSec(0);
    const next = pullNextTrack(currentTrack?.id);
    if (!next) {
      setCurrentTrack(null);
      setIsPlaying(false);
      return;
    }
    setCurrentTrack(next);
  }, [pullNextTrack, currentTrack?.id]);

  // Seed a random first track once Drive tracks arrive
  useEffect(() => {
    if (tracks.length === 0) return;
    if (currentTrack && tracks.some((t) => t.id === currentTrack.id)) return;
    errorStreakRef.current = 0;
    const first = pullNextTrack();
    setCurrentTrack(first);
  }, [tracks, currentTrack, pullNextTrack]);

  // Synchronize <audio> source & autoplay behavior whenever track/enabled/suspended changes
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    if (!currentTrack) {
      el.pause();
      el.removeAttribute('src');
      setIsPlaying(false);
      return;
    }

    const nextSrc = `/api/drive/audio?id=${encodeURIComponent(currentTrack.id)}&ext=${encodeURIComponent(currentTrack.ext)}`;
    if (el.getAttribute('data-track-id') !== currentTrack.id) {
      el.setAttribute('data-track-id', currentTrack.id);
      el.src = nextSrc;
      el.load();
    }

    if (suspended || !enabled) {
      el.pause();
      setIsPlaying(false);
      return;
    }

    attemptPlay();
  }, [currentTrack, enabled, suspended, attemptPlay]);

  // Unlock browser autoplay seamlessly on the user's very first pointer/key interaction
  useEffect(() => {
    if (!autoplayBlocked || !enabled || suspended) return;
    const unlock = () => {
      attemptPlay();
    };
    window.addEventListener('pointerdown', unlock, { passive: true, once: true });
    window.addEventListener('keydown', unlock, { passive: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [autoplayBlocked, enabled, suspended, attemptPlay]);

  const handleEnded = () => {
    errorStreakRef.current = 0;
    playNextRandom();
  };

  const handleError = () => {
    if (suspended || !enabled || !currentTrack || tracks.length === 0) return;
    errorStreakRef.current += 1;
    if (errorStreakRef.current >= Math.min(tracks.length, 5)) {
      setLoadError(true);
      setIsPlaying(false);
      return;
    }
    playNextRandom();
  };

  const handleTimeUpdate = () => {
    const el = audioRef.current;
    if (!el) return;
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    const cur = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    setDurationSec(dur);
    setCurrentTimeSec(cur);
    setProgress(dur > 0 ? Math.min(100, (cur / dur) * 100) : 0);
  };

  const handleSkip = () => {
    errorStreakRef.current = 0;
    if (!enabled) onToggleEnabled();
    playNextRandom();
  };

  const handlePlayPause = () => {
    if (autoplayBlocked && enabled) {
      attemptPlay();
      return;
    }
    onToggleEnabled();
  };

  useImperativeHandle(ref, () => ({
    skipNext: handleSkip,
    toggleMute: () => setMuted((prev) => !prev),
    togglePlay: handlePlayPause,
  }));

  const subtitle = loading && !currentTrack
    ? 'Loading random radio…'
    : tracks.length === 0
    ? 'No tracks available'
    : loadError
    ? 'Stream error — tap skip'
    : autoplayBlocked && enabled
    ? 'Tap to start radio'
    : !enabled
    ? 'Radio paused'
    : currentTrack
    ? `${currentTrack.folderTitle || 'Shuffle Radio'}${durationSec > 0 ? ` · ${formatTime(currentTimeSec)} / ${formatTime(durationSec)}` : ''}`
    : 'Ready';

  return (
    <>
      <audio
        ref={audioRef}
        preload="auto"
        onPlay={() => {
          errorStreakRef.current = 0;
          setIsPlaying(true);
          setAutoplayBlocked(false);
          setLoadError(false);
        }}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleTimeUpdate}
        onEnded={handleEnded}
        onError={handleError}
      />

      {dockOpen && !suspended ? (
        <aside
          aria-label="Random radio player"
          className="fixed bottom-2.5 right-2.5 left-2.5 sm:bottom-4 sm:right-4 sm:left-auto sm:w-[336px] z-30 pb-safe px-safe pointer-events-auto"
        >
          <div className="relative overflow-hidden rounded-xl bg-[#0B0C10]/85 backdrop-blur-xl border border-white/[0.1] px-2.5 py-2 shadow-[0_12px_30px_rgba(0,0,0,0.55)]">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                  isPlaying && !muted
                    ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]'
                    : 'bg-white/[0.06] border-white/[0.08] text-white/65'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
              </div>

              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[#F4F5F7] truncate leading-tight">
                  {currentTrack ? currentTrack.title : 'Guitar Legends Radio'}
                </p>
                <p className="text-[10px] text-white/55 truncate tabular-nums mt-0.5 leading-tight">
                  {subtitle}
                </p>
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  disabled={tracks.length === 0}
                  onClick={handlePlayPause}
                  aria-label={isPlaying && !autoplayBlocked ? 'Pause radio' : 'Play radio'}
                  className="w-7 h-7 rounded-full flex items-center justify-center bg-[#F4F5F7] hover:bg-white text-[#07080C] transition-transform active:scale-95 disabled:opacity-40"
                >
                  {isPlaying && !autoplayBlocked ? (
                    <Pause className="w-3 h-3 fill-current" />
                  ) : (
                    <Play className="w-3 h-3 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  disabled={tracks.length === 0}
                  onClick={handleSkip}
                  aria-label="Next random track"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/[0.1] transition-colors disabled:opacity-40"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setMuted((prev) => !prev)}
                  aria-label={muted ? 'Unmute radio' : 'Mute radio'}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-white/65 hover:text-white hover:bg-white/[0.1] transition-colors"
                >
                  {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={onCloseDock}
                  aria-label="Hide radio bar"
                  className="w-6 h-6 rounded-full flex items-center justify-center text-white/45 hover:text-white hover:bg-white/[0.1] transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>

            {/* Subtle playback progress hairline */}
            <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/[0.06]">
              <div
                className="h-full bg-[#F59E0B] transition-[width] duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        </aside>
      ) : null}
    </>
  );
}
