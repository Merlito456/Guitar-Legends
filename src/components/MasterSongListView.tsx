import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  CheckCircle2,
  Disc3,
  Heart,
  Lock,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Search,
  SkipBack,
  SkipForward,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AlbumSongEntry,
  AlbumSummary,
  SongBlueprint,
} from '../types/game';
import { CHAR_BG_PRODUCER } from '../data/library';
import { driveSongKey } from '../utils/albums';
import { synthAudio } from '../engine/synthAudio';
import { prepareEntryBlueprint } from '../utils/prepareEntry';
import { AnimatedCharacterBackdrop } from './AnimatedCharacterBackdrop';
import { LyricsCaptionBar } from './LyricsCaptionBar';
import { useSongLyrics } from '../hooks/useSongLyrics';

interface MasterSongListViewProps {
  albums: AlbumSummary[];
  playedSongIds: ReadonlySet<string>;
  favoriteSongIds: string[];
  driveLoading: boolean;
  driveError: string | null;
  captionsEnabled: boolean;
  onRefreshDrive: () => void;
  onToggleFavorite: (key: string) => void;
  onToggleCaptions: () => void;
  onSongAnalyzed: (song: SongBlueprint) => void;
  onSelectSong: (song: SongBlueprint) => void;
  onPreviewActiveChange: (active: boolean) => void;
}

interface MasterItem {
  album: AlbumSummary;
  entry: AlbumSongEntry;
  isPlayed: boolean;
  canLaunchChart: boolean;
}

type PreviewSourceKind = 'audio' | 'synth';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MasterSongListView({
  albums,
  playedSongIds,
  favoriteSongIds,
  driveLoading,
  driveError,
  captionsEnabled,
  onRefreshDrive,
  onToggleFavorite,
  onToggleCaptions,
  onSongAnalyzed,
  onSelectSong,
  onPreviewActiveChange,
}: MasterSongListViewProps) {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'unlocked' | 'favorites'>('all');

  // Preview audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const synthTimerRef = useRef<number | null>(null);
  const synthActiveKeyRef = useRef<string | null>(null);

  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [activeKind, setActiveKind] = useState<PreviewSourceKind>('audio');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [muted, setMuted] = useState(false);

  // Chart preparation state when launching an unlocked song directly
  const [chartBusyKey, setChartBusyKey] = useState<string | null>(null);
  const [chartBusyProgress, setChartBusyProgress] = useState(0);
  const [chartError, setChartError] = useState<string | null>(null);

  const favoriteSet = useMemo(() => new Set(favoriteSongIds), [favoriteSongIds]);

  const masterItems = useMemo<MasterItem[]>(() => {
    const list: MasterItem[] = [];
    for (const album of albums) {
      for (const entry of album.songs) {
        const isPlayed =
          entry.completed ||
          playedSongIds.has(entry.key) ||
          Boolean(entry.blueprint && playedSongIds.has(entry.blueprint.id)) ||
          Boolean(entry.driveTrack && playedSongIds.has(driveSongKey(entry.driveTrack.id)));
        list.push({
          album,
          entry,
          isPlayed,
          canLaunchChart: album.unlocked || isPlayed,
        });
      }
    }
    return list;
  }, [albums, playedSongIds]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return masterItems.filter(({ album, entry, isPlayed }) => {
      if (filterMode === 'unlocked' && !isPlayed) return false;
      if (filterMode === 'favorites' && !favoriteSet.has(entry.key)) return false;
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.artist.toLowerCase().includes(q) ||
        album.title.toLowerCase().includes(q)
      );
    });
  }, [masterItems, filterMode, favoriteSet, query]);

  const activeItem = useMemo(
    () => (activeKey ? masterItems.find((i) => i.entry.key === activeKey) ?? null : null),
    [masterItems, activeKey]
  );

  const activeDriveId = activeItem?.entry.driveTrack?.id ?? activeItem?.entry.blueprint?.driveFileId ?? null;
  const lyricsState = useSongLyrics({
    trackId: activeDriveId,
    ext: activeItem?.entry.driveTrack?.ext ?? activeItem?.entry.ext ?? 'mp3',
    title: activeItem?.entry.title,
    durationSec: durationSec || activeItem?.entry.durationSec,
    enabled: Boolean(activeItem && captionsEnabled && activeDriveId),
    autoCaption: false,
  });

  const clearSynthTimer = useCallback(() => {
    if (synthTimerRef.current !== null) {
      window.clearInterval(synthTimerRef.current);
      synthTimerRef.current = null;
    }
  }, []);

  const stopAllPreview = useCallback(() => {
    clearSynthTimer();
    if (synthActiveKeyRef.current) {
      synthAudio.stopSession();
      synthActiveKeyRef.current = null;
    }
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.removeAttribute('data-preview-key');
    }
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTimeSec(0);
    setDurationSec(0);
  }, [clearSynthTimer]);

  useEffect(() => {
    onPreviewActiveChange(Boolean(activeKey));
  }, [activeKey, onPreviewActiveChange]);

  useEffect(() => {
    return () => {
      clearSynthTimer();
      if (synthActiveKeyRef.current) {
        synthAudio.stopSession();
        synthActiveKeyRef.current = null;
      }
      onPreviewActiveChange(false);
    };
  }, [clearSynthTimer, onPreviewActiveChange]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
    if (synthActiveKeyRef.current) {
      synthAudio.setGuitarMuted(muted);
    }
  }, [muted]);

  const startSynthPreview = useCallback(
    (entry: AlbumSongEntry, offsetSec = 0) => {
      const bp = entry.blueprint;
      if (!bp) return;
      const totalDur = bp.durationSec || 60;
      const preset = bp.synthPreset || 'drive';

      const el = audioRef.current;
      if (el) {
        el.pause();
        el.removeAttribute('src');
        el.removeAttribute('data-preview-key');
      }

      clearSynthTimer();
      synthActiveKeyRef.current = entry.key;
      setActiveKind('synth');
      setDurationSec(totalDur);
      setCurrentTimeSec(offsetSec);
      setPreviewError(null);
      setIsBuffering(false);

      synthAudio.startSession(bp.bpm || 120, preset, offsetSec);
      if (muted) synthAudio.setGuitarMuted(true);
      setIsPlaying(true);

      synthTimerRef.current = window.setInterval(() => {
        const t = synthAudio.getSessionTimeSec();
        if (t >= totalDur) {
          clearSynthTimer();
          synthAudio.stopSession();
          synthActiveKeyRef.current = null;
          setIsPlaying(false);
          setCurrentTimeSec(totalDur);
        } else {
          setCurrentTimeSec(t);
        }
      }, 150);
    },
    [clearSynthTimer, muted]
  );

  const playEntry = useCallback(
    (entry: AlbumSongEntry) => {
      setPreviewError(null);

      // Toggle pause/resume if clicking the already active track
      if (activeKey === entry.key) {
        if (activeKind === 'synth') {
          if (isPlaying) {
            clearSynthTimer();
            synthAudio.pauseSession();
            setIsPlaying(false);
          } else {
            startSynthPreview(entry, currentTimeSec >= durationSec - 0.5 ? 0 : currentTimeSec);
          }
          return;
        }
        const el = audioRef.current;
        if (!el) return;
        if (isPlaying) {
          el.pause();
          setIsPlaying(false);
        } else {
          el.muted = muted;
          setIsBuffering(true);
          void el
            .play()
            .then(() => {
              setIsPlaying(true);
              setIsBuffering(false);
            })
            .catch(() => {
              setPreviewError('Could not start playback. Tap play again.');
              setIsBuffering(false);
            });
        }
        return;
      }

      // Switching to a new song
      clearSynthTimer();
      if (synthActiveKeyRef.current) {
        synthAudio.stopSession();
        synthActiveKeyRef.current = null;
      }

      setActiveKey(entry.key);
      setCurrentTimeSec(0);
      setDurationSec(entry.durationSec ?? 0);

      // Determine playable audio source
      const audioSrc = entry.driveTrack
        ? `/api/drive/audio?id=${encodeURIComponent(entry.driveTrack.id)}&ext=${encodeURIComponent(entry.driveTrack.ext)}`
        : entry.blueprint?.localAudioUrl || entry.blueprint?.previewUrl || null;

      if (audioSrc) {
        const el = audioRef.current;
        if (!el) return;
        setActiveKind('audio');
        setIsBuffering(true);
        setIsPlaying(false);
        el.setAttribute('data-preview-key', entry.key);
        el.src = audioSrc;
        el.muted = muted;
        el.volume = 0.85;
        el.load();
        void el
          .play()
          .then(() => {
            setIsPlaying(true);
            setIsBuffering(false);
          })
          .catch((err: unknown) => {
            const name = err instanceof Error ? err.name : '';
            if (name !== 'AbortError') {
              setPreviewError('Could not stream this track.');
              setIsBuffering(false);
            }
          });
      } else if (entry.source === 'studio' && entry.blueprint) {
        startSynthPreview(entry, 0);
      } else {
        setPreviewError('No preview audio available for this track.');
        setIsPlaying(false);
        setIsBuffering(false);
      }
    },
    [
      activeKey,
      activeKind,
      isPlaying,
      currentTimeSec,
      durationSec,
      muted,
      clearSynthTimer,
      startSynthPreview,
    ]
  );

  const handleStepTrack = useCallback(
    (dir: -1 | 1) => {
      const pool = filteredItems.length > 0 ? filteredItems : masterItems;
      if (pool.length === 0) return;
      const curIdx = activeKey ? pool.findIndex((i) => i.entry.key === activeKey) : -1;
      const nextIdx =
        curIdx < 0
          ? 0
          : (curIdx + dir + pool.length) % pool.length;
      playEntry(pool[nextIdx].entry);
    },
    [filteredItems, masterItems, activeKey, playEntry]
  );

  const handleSeek = (nextSec: number) => {
    const clamped = Math.max(0, Math.min(durationSec || 0, nextSec));
    setCurrentTimeSec(clamped);
    if (activeKind === 'synth' && activeItem) {
      if (isPlaying) {
        startSynthPreview(activeItem.entry, clamped);
      }
      return;
    }
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
  };

  const handleClosePlayer = () => {
    stopAllPreview();
    setPreviewError(null);
    setActiveKey(null);
  };

  const handleLaunchChart = async (item: MasterItem) => {
    if (!item.canLaunchChart || chartBusyKey) return;
    setChartError(null);

    if (item.entry.blueprint) {
      handleClosePlayer();
      onSelectSong(item.entry.blueprint);
      return;
    }

    setChartBusyKey(item.entry.key);
    setChartBusyProgress(0.05);

    try {
      const bp = await prepareEntryBlueprint(item.entry, (p) => {
        setChartBusyProgress(p.progress);
      });
      if (!bp) {
        setChartError('Chart audio is unavailable for this track.');
        return;
      }
      handleClosePlayer();
      onSongAnalyzed(bp);
      onSelectSong(bp);
    } catch (err) {
      setChartError(err instanceof Error ? err.message : 'Could not prepare this chart.');
    } finally {
      setChartBusyKey(null);
      setChartBusyProgress(0);
    }
  };

  const unlockedCount = masterItems.filter((i) => i.isPlayed).length;
  const favoriteCount = masterItems.filter((i) => favoriteSet.has(i.entry.key)).length;
  const progressPct = durationSec > 0 ? Math.min(100, (currentTimeSec / durationSec) * 100) : 0;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#07080C]">
      <audio
        ref={audioRef}
        preload="none"
        onPlay={() => {
          setIsPlaying(true);
          setIsBuffering(false);
          setPreviewError(null);
        }}
        onPause={() => setIsPlaying(false)}
        onWaiting={() => setIsBuffering(true)}
        onCanPlay={() => setIsBuffering(false)}
        onLoadedMetadata={() => {
          const el = audioRef.current;
          if (el && Number.isFinite(el.duration) && el.duration > 0) {
            setDurationSec(el.duration);
          }
        }}
        onTimeUpdate={() => {
          const el = audioRef.current;
          if (!el) return;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDurationSec(el.duration);
          }
          if (Number.isFinite(el.currentTime)) {
            setCurrentTimeSec(el.currentTime);
          }
        }}
        onEnded={() => handleStepTrack(1)}
        onError={() => {
          if (!activeKey || activeKind !== 'audio') return;
          setIsPlaying(false);
          setIsBuffering(false);
          setPreviewError('Could not load audio preview.');
        }}
      />

      <AnimatedCharacterBackdrop
        imageSrc={CHAR_BG_PRODUCER}
        scrim="list"
        showEq
        eqActive={isPlaying}
        intensity={isPlaying ? 'groove' : 'calm'}
      />

      <div className="relative z-10 h-full android-scroll px-safe">
        <div
          className={`page-scroll-pad mx-auto w-full max-w-[1440px] px-3.5 sm:px-6 space-y-4 sm:space-y-5 ${
            activeItem ? '!pb-40 sm:!pb-36' : ''
          }`}
        >
          {/* Header & Filters */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium text-[#F59E0B] uppercase tracking-wider">
                Full Catalog · Listen & Preview
              </p>
              <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-[#F4F5F7] leading-none mt-1">
                Master Song List
              </h1>
              <p className="text-xs sm:text-sm text-white/65 mt-1.5 tabular-nums">
                {masterItems.length} total songs · {unlockedCount} unlocked by playing
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial sm:w-64">
                <Search className="w-3.5 h-3.5 text-white/45 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search title, artist, album..."
                  className="w-full h-9 pl-8 pr-8 rounded-xl bg-white/[0.08] border border-white/[0.1] text-xs text-[#F4F5F7] placeholder:text-white/40 focus:outline-none focus:border-[#F59E0B]/60"
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                    className="w-6 h-6 rounded-full flex items-center justify-center text-white/50 hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2"
                  >
                    <X className="w-3 h-3" />
                  </button>
                ) : null}
              </div>

              <div className="flex items-center bg-black/35 p-0.5 rounded-lg border border-white/[0.08] shrink-0">
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors tabular-nums ${
                    filterMode === 'all'
                      ? 'bg-white/[0.14] text-[#F4F5F7]'
                      : 'text-white/55 hover:text-white/85'
                  }`}
                >
                  All ({masterItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('unlocked')}
                  className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors tabular-nums ${
                    filterMode === 'unlocked'
                      ? 'bg-[#22C55E]/20 text-[#86EFAC]'
                      : 'text-white/55 hover:text-white/85'
                  }`}
                >
                  Unlocked ({unlockedCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('favorites')}
                  className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors tabular-nums ${
                    filterMode === 'favorites'
                      ? 'bg-[#F43F5E]/20 text-[#FDA4AF]'
                      : 'text-white/55 hover:text-white/85'
                  }`}
                >
                  <Heart
                    className={`w-3 h-3 ${
                      favoriteCount > 0 ? 'fill-[#F43F5E] text-[#F43F5E]' : ''
                    }`}
                  />
                  {favoriteCount}
                </button>
              </div>

              <button
                type="button"
                disabled={driveLoading}
                onClick={onRefreshDrive}
                aria-label="Refresh Drive library"
                className="stage-btn-icon w-9 h-9 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.1] text-white/80 flex items-center justify-center shrink-0 disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${driveLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {driveError ? (
            <div className="max-w-xl rounded-xl bg-[#2A1519]/85 backdrop-blur-md border border-[#EF4444]/35 px-3 py-2 text-[11px] text-[#FCA5A5]">
              {driveError}
            </div>
          ) : null}

          {chartError ? (
            <div className="max-w-xl rounded-xl bg-[#2A1519]/85 backdrop-blur-md border border-[#EF4444]/35 px-3 py-2 text-[11px] text-[#FCA5A5]">
              {chartError}
            </div>
          ) : null}

          {masterItems.length === 0 ? (
            <div className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08] px-6 py-14 text-center space-y-2.5">
              <Music2 className="w-8 h-8 text-[#F59E0B]/80 mx-auto" />
              <p className="text-xs text-white/75">
                {driveLoading ? 'Loading songs from Google Drive...' : 'No songs available yet.'}
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08] px-6 py-12 text-center space-y-1.5">
              <p className="text-sm font-medium text-white/80">No songs match this filter</p>
              <p className="text-xs text-white/45">
                Try clearing your search or switching tabs.
              </p>
            </div>
          ) : (
            <section className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08]">
              <div className="divide-y divide-white/[0.06]">
                {filteredItems.map((item, idx) => {
                  const { album, entry, isPlayed, canLaunchChart } = item;
                  const isActive = activeKey === entry.key;
                  const isTrackPlaying = isActive && isPlaying;
                  const isFav = favoriteSet.has(entry.key);
                  const isBusyChart = chartBusyKey === entry.key;

                  return (
                    <div
                      key={`${album.id}-${entry.key}`}
                      style={{ '--row-i': idx } as CSSProperties}
                      className={`stage-row group flex items-center px-2.5 sm:px-3.5 py-1.5 gap-2 ${
                        isActive ? 'stage-row-playing' : ''
                      }`}
                    >
                      {/* Listen / Preview button */}
                      <button
                        type="button"
                        onClick={() => playEntry(entry)}
                        aria-label={
                          isTrackPlaying
                            ? `Pause ${entry.title}`
                            : `Listen to ${entry.title}`
                        }
                        className={`stage-btn-icon relative z-10 w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-[#F59E0B] text-[#07080C] shadow-[0_0_18px_rgba(245,158,11,0.45)]'
                            : 'bg-white/[0.08] text-white/85 hover:bg-white/[0.16]'
                        }`}
                      >
                        {isActive && isBuffering ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : isTrackPlaying ? (
                          <Pause className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </button>

                      {/* Main info button (tapping also previews) */}
                      <button
                        type="button"
                        onClick={() => playEntry(entry)}
                        className="relative z-10 flex-1 min-w-0 py-1.5 flex items-center gap-3 text-left"
                      >
                        <div className="hidden sm:flex w-9 h-9 rounded-lg overflow-hidden bg-[#1A1D26] shrink-0 items-center justify-center">
                          {entry.coverUrl ? (
                            <img
                              src={entry.coverUrl}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="stage-cover-zoom w-full h-full object-cover"
                            />
                          ) : (
                            <Disc3 className="w-4 h-4 text-white/40" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p
                              className={`text-[13px] sm:text-sm font-semibold truncate transition-colors ${
                                isActive
                                  ? 'text-[#FBBF24]'
                                  : 'text-[#F4F5F7] group-hover:text-[#FDE68A]'
                              }`}
                            >
                              {entry.title}
                            </p>
                            {isTrackPlaying ? (
                              <span
                                aria-hidden="true"
                                className="inline-flex items-end gap-[2px] h-3 shrink-0"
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
                            ) : null}
                            {entry.completed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                            ) : null}
                          </div>
                          <p className="text-[11px] text-white/55 truncate tabular-nums">
                            {entry.artist} · {album.title}
                            {entry.source === 'studio' ? ' · Studio synth' : ''}
                            {entry.bpm
                              ? ` · ${entry.bpm} BPM`
                              : entry.ext
                              ? ` · ${entry.ext.toUpperCase()}`
                              : ''}
                            {entry.durationSec ? ` · ${formatTime(entry.durationSec)}` : ''}
                          </p>
                        </div>
                      </button>

                      {/* Status / quick play chart action */}
                      <div className="relative z-10 flex items-center gap-1 shrink-0">
                        {canLaunchChart ? (
                          <button
                            type="button"
                            disabled={Boolean(chartBusyKey)}
                            onClick={() => void handleLaunchChart(item)}
                            className="stage-btn-secondary h-8 px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.1] text-[11px] font-medium text-[#F4F5F7] whitespace-nowrap disabled:opacity-45"
                          >
                            {isBusyChart
                              ? `${Math.round(chartBusyProgress * 100)}%`
                              : isPlayed
                              ? 'Replay'
                              : 'Play'}
                          </button>
                        ) : (
                          <span
                            title="Complete previous album to unlock chart"
                            className="hidden sm:inline-flex items-center gap-1 px-2 text-[10px] text-white/40 whitespace-nowrap"
                          >
                            <Lock className="w-3 h-3" />
                            Locked
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => onToggleFavorite(entry.key)}
                          aria-label={
                            isFav
                              ? `Remove ${entry.title} from favorites`
                              : `Add ${entry.title} to favorites`
                          }
                          aria-pressed={isFav}
                          className={`stage-btn-icon w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                            isFav
                              ? 'text-[#F43F5E] hover:bg-[#F43F5E]/15'
                              : 'text-white/40 hover:text-white/85 hover:bg-white/[0.08]'
                          }`}
                        >
                          <Heart
                            key={isFav ? 'on' : 'off'}
                            className={`w-4 h-4 ${isFav ? 'fill-current stage-heart-pop' : ''}`}
                          />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Fixed Bottom Preview Player Bar */}
      {activeItem ? (
        <aside
          aria-label="Song preview player"
          className="fixed bottom-2.5 left-2.5 right-2.5 sm:bottom-4 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-2xl z-30 pb-safe px-safe"
        >
          <div className="stage-panel rounded-2xl bg-[#0B0C10]/92 backdrop-blur-xl border border-[#F59E0B]/25 px-3.5 py-2.5 shadow-[0_14px_40px_rgba(0,0,0,0.65)] space-y-2">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg overflow-hidden bg-[#1A1D26] shrink-0 flex items-center justify-center">
                {activeItem.entry.coverUrl ? (
                  <img
                    src={activeItem.entry.coverUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Music2 className="w-4 h-4 text-[#F59E0B]" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate leading-tight">
                  {activeItem.entry.title}
                </p>
                <p
                  className={`text-[10px] sm:text-[11px] truncate tabular-nums mt-0.5 leading-tight ${
                    previewError ? 'text-[#FCA5A5]' : 'text-white/60'
                  }`}
                >
                  {previewError
                    ? previewError
                    : `${activeItem.entry.artist} · ${activeItem.album.title}${
                        activeKind === 'synth' ? ' · Studio preview' : ''
                      }`}
                </p>
              </div>

              <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleStepTrack(-1)}
                  aria-label="Previous song"
                  className="stage-btn-icon w-8 h-8 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/[0.1]"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => playEntry(activeItem.entry)}
                  aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                  className="stage-btn-primary w-9 h-9 rounded-full flex items-center justify-center bg-[#F59E0B] hover:bg-[#FBBF24] text-[#07080C]"
                >
                  {isBuffering ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="w-3.5 h-3.5 fill-current" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleStepTrack(1)}
                  aria-label="Next song"
                  className="stage-btn-icon w-8 h-8 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/[0.1]"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onToggleCaptions}
                  aria-label={captionsEnabled ? 'Hide lyrics captions' : 'Show lyrics captions'}
                  aria-pressed={captionsEnabled}
                  className={`stage-btn-icon w-8 h-8 rounded-full flex items-center justify-center ${
                    captionsEnabled
                      ? 'text-[#FBBF24] bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25'
                      : 'text-white/55 hover:text-white hover:bg-white/[0.1]'
                  }`}
                >
                  <Subtitles className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setMuted((prev) => !prev)}
                  aria-label={muted ? 'Unmute preview' : 'Mute preview'}
                  className="stage-btn-icon w-8 h-8 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/[0.1]"
                >
                  {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={handleClosePlayer}
                  aria-label="Close preview player"
                  className="stage-btn-icon w-7 h-7 rounded-full flex items-center justify-center text-white/50 hover:text-white hover:bg-white/[0.1]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2.5 text-[10px] text-white/55 font-mono-num tabular-nums">
              <span className="w-9 text-right shrink-0">{formatTime(currentTimeSec)}</span>
              <div className="relative flex-1 h-4 flex items-center">
                <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-[#F59E0B] transition-[width] duration-150"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={durationSec > 0 ? durationSec : 1}
                  step={0.5}
                  value={durationSec > 0 ? Math.min(durationSec, currentTimeSec) : 0}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                  aria-label="Seek preview playback"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
              </div>
              <span className="w-9 shrink-0">{formatTime(durationSec)}</span>
            </div>

            {captionsEnabled ? (
              <LyricsCaptionBar
                variant="player"
                lyrics={lyricsState.lyrics}
                currentTimeSec={currentTimeSec}
                loading={lyricsState.loading}
                autoCaptioning={lyricsState.autoCaptioning}
                error={lyricsState.error}
                isPlaying={isPlaying}
                isStudioSynth={activeKind === 'synth' && !activeDriveId}
                onRetry={lyricsState.retry}
              />
            ) : null}
          </div>
        </aside>
      ) : null}
    </div>
  );
}
