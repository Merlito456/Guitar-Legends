import { useCallback, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from 'react';
import {
  Maximize2,
  Pause,
  Play,
  Radio,
  SkipForward,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { DriveTrack } from '../types/game';
import { useSongLyrics } from '../hooks/useSongLyrics';
import { deleteSongLyrics, saveSongLyrics } from '../utils/lyrics';
import { LyricsCaptionBar } from './LyricsCaptionBar';
import { RadioPlayerModal } from './RadioPlayerModal';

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
  captionsEnabled: boolean;
  onToggleEnabled: () => void;
  onToggleCaptions: () => void;
  onCloseDock: () => void;
  onStatusChange?: (status: { isPlaying: boolean; currentTitle: string | null }) => void;
}

const STORAGE_KEYS = {
  muted: 'fretline_radio_muted_v1',
  volume: 'fretline_radio_volume_v1',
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
  captionsEnabled,
  onToggleEnabled,
  onToggleCaptions,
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
  const [modalOpen, setModalOpen] = useState(false);
  const historyRef = useRef<DriveTrack[]>([]);
  const [historyLen, setHistoryLen] = useState(0);
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.muted) === '1';
    } catch {
      return false;
    }
  });
  const [volume, setVolume] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEYS.volume));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 1) return saved;
    } catch {
      // ignore storage quota
    }
    return 0.55;
  });
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;

  const lyricsState = useSongLyrics({
    trackId: currentTrack?.id ?? null,
    ext: currentTrack?.ext,
    title: currentTrack?.title,
    durationSec,
    enabled: Boolean(
      currentTrack && !suspended && ((dockOpen && enabled && captionsEnabled && isPlaying) || modalOpen)
    ),
    autoCaption: false,
  });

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
    try {
      localStorage.setItem(STORAGE_KEYS.volume, String(volume));
    } catch {
      // ignore storage quota
    }
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
  }, [volume]);

  // Close player modal automatically when gameplay starts
  useEffect(() => {
    if (suspended && modalOpen) setModalOpen(false);
  }, [suspended, modalOpen]);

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
    el.volume = volumeRef.current;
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
    if (currentTrack) {
      historyRef.current = [...historyRef.current.slice(-19), currentTrack];
      setHistoryLen(historyRef.current.length);
    }
    setCurrentTrack(next);
  }, [pullNextTrack, currentTrack]);

  const playPrevious = useCallback(() => {
    if (historyRef.current.length === 0) return;
    const prev = historyRef.current[historyRef.current.length - 1];
    historyRef.current = historyRef.current.slice(0, -1);
    setHistoryLen(historyRef.current.length);
    setLoadError(false);
    setProgress(0);
    setCurrentTimeSec(0);
    setDurationSec(0);
    if (!enabled) onToggleEnabled();
    setCurrentTrack(prev);
  }, [enabled, onToggleEnabled]);

  const handleSeek = useCallback((sec: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(sec)) return;
    const clamped = Math.max(0, el.duration ? Math.min(el.duration, sec) : sec);
    el.currentTime = clamped;
    setCurrentTimeSec(clamped);
    if (el.duration > 0) {
      setProgress(Math.min(100, (clamped / el.duration) * 100));
    }
  }, []);

  const handleChangeVolume = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolume(clamped);
    if (clamped > 0 && mutedRef.current) setMuted(false);
    if (clamped === 0 && !mutedRef.current) setMuted(true);
  }, []);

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
    ? `Guitar Legends${durationSec > 0 ? ` · ${formatTime(currentTimeSec)} / ${formatTime(durationSec)}` : ''}`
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
          <div className="stage-panel rounded-xl bg-[#0B0C10]/85 backdrop-blur-xl border border-white/[0.1] px-2.5 py-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                aria-label="Open full music player and lyrics"
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left rounded-lg py-0.5 -ml-0.5 pl-0.5 hover:bg-white/[0.05] transition-colors group"
              >
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                    isPlaying && !muted
                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]'
                      : 'bg-white/[0.06] border-white/[0.08] text-white/65'
                  }`}
                >
                  {isPlaying && !muted ? (
                    <span
                      aria-hidden="true"
                      className="inline-flex items-end gap-[2px] h-3.5"
                    >
                      <span
                        className="w-[2.5px] h-full rounded-full bg-[#FBBF24] animate-eq-bar"
                        style={{ '--eq-dur': '0.62s' } as CSSProperties}
                      />
                      <span
                        className="w-[2.5px] h-full rounded-full bg-[#F59E0B] animate-eq-bar"
                        style={{ '--eq-dur': '0.48s', animationDelay: '120ms' } as CSSProperties}
                      />
                      <span
                        className="w-[2.5px] h-full rounded-full bg-[#FBBF24] animate-eq-bar"
                        style={{ '--eq-dur': '0.72s', animationDelay: '240ms' } as CSSProperties}
                      />
                    </span>
                  ) : (
                    <Radio className="w-3.5 h-3.5" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#F4F5F7] group-hover:text-[#FEF3C7] truncate leading-tight flex items-center gap-1.5">
                    <span className="truncate">
                      {currentTrack ? currentTrack.title : 'Guitar Legends Radio'}
                    </span>
                    <Maximize2 className="w-2.5 h-2.5 text-white/35 group-hover:text-[#FBBF24] shrink-0 transition-colors" />
                  </p>
                  <p className="text-[10px] text-white/55 truncate tabular-nums mt-0.5 leading-tight">
                    {subtitle}
                  </p>
                </div>
              </button>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  disabled={tracks.length === 0}
                  onClick={handlePlayPause}
                  aria-label={isPlaying && !autoplayBlocked ? 'Pause radio' : 'Play radio'}
                  className="stage-btn-primary w-7 h-7 rounded-full flex items-center justify-center bg-[#F59E0B] hover:bg-[#FBBF24] text-[#07080C] disabled:opacity-40"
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
                  className="stage-btn-icon w-7 h-7 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/[0.1] disabled:opacity-40"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onToggleCaptions}
                  aria-label={captionsEnabled ? 'Hide lyrics captions' : 'Show lyrics captions'}
                  aria-pressed={captionsEnabled}
                  className={`stage-btn-icon w-7 h-7 rounded-full flex items-center justify-center ${
                    captionsEnabled
                      ? 'text-[#FBBF24] bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25'
                      : 'text-white/50 hover:text-white hover:bg-white/[0.1]'
                  }`}
                >
                  <Subtitles className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setMuted((prev) => !prev)}
                  aria-label={muted ? 'Unmute radio' : 'Mute radio'}
                  className="stage-btn-icon w-7 h-7 rounded-full flex items-center justify-center text-white/65 hover:text-white hover:bg-white/[0.1]"
                >
                  {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={onCloseDock}
                  aria-label="Hide radio bar"
                  className="stage-btn-icon w-6 h-6 rounded-full flex items-center justify-center text-white/45 hover:text-white hover:bg-white/[0.1]"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>

            {captionsEnabled && currentTrack ? (
              <div
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return;
                  setModalOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setModalOpen(true);
                  }
                }}
                aria-label="Open full lyrics"
                className="cursor-pointer rounded-md hover:bg-white/[0.04] transition-colors"
              >
                <LyricsCaptionBar
                  variant="radio"
                  lyrics={lyricsState.lyrics}
                  currentTimeSec={currentTimeSec}
                  loading={lyricsState.loading}
                  autoCaptioning={lyricsState.autoCaptioning}
                  error={lyricsState.error}
                  isPlaying={isPlaying}
                  onRetry={lyricsState.retry}
                />
              </div>
            ) : null}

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

      {modalOpen && !suspended ? (
        <RadioPlayerModal
          track={currentTrack}
          tracksCount={tracks.length}
          isPlaying={isPlaying}
          autoplayBlocked={autoplayBlocked}
          muted={muted}
          volume={volume}
          currentTimeSec={currentTimeSec}
          durationSec={durationSec}
          canGoBack={historyLen > 0}
          lyrics={lyricsState.lyrics}
          lyricsLoading={lyricsState.loading}
          autoCaptioning={false}
          lyricsError={lyricsState.error}
          onRetryLyrics={lyricsState.retry}
          onSaveLyrics={async (params) => {
            const saved = await saveSongLyrics(params);
            lyricsState.setLyricsData(saved);
          }}
          onDeleteLyrics={async (trackId) => {
            await deleteSongLyrics(trackId);
            lyricsState.setLyricsData({
              trackId,
              lines: [],
              instrumental: false,
              missing: true,
              generatedAt: Date.now(),
              source: 'none',
            });
          }}
          onTogglePlay={handlePlayPause}
          onPrev={playPrevious}
          onNext={handleSkip}
          onSeek={handleSeek}
          onToggleMute={() => setMuted((prev) => !prev)}
          onChangeVolume={handleChangeVolume}
          onClose={() => setModalOpen(false)}
        />
      ) : null}
    </>
  );
}
