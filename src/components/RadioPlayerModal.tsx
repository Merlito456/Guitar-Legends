import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  Loader2,
  Music2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipBack,
  SkipForward,
  Subtitles,
  Timer,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { DriveTrack, LyricLine, SongLyrics } from '../types/game';
import {
  findActiveLyricIndex,
  getLyricOffsetSec,
  setLyricOffsetSec,
  subscribeLyricOffset,
} from '../utils/lyrics';
import { CHAR_BG_STAGE } from '../data/library';

interface RadioPlayerModalProps {
  track: DriveTrack | null;
  tracksCount: number;
  isPlaying: boolean;
  autoplayBlocked: boolean;
  muted: boolean;
  volume: number;
  currentTimeSec: number;
  durationSec: number;
  canGoBack: boolean;
  lyrics: SongLyrics | null;
  lyricsLoading: boolean;
  autoCaptioning?: boolean;
  lyricsError: string | null;
  onRetryLyrics: () => void;
  onAutoCaptionLyrics?: () => void;
  onResyncLyrics?: () => void;
  onSaveLyrics: (params: {
    trackId: string;
    text?: string;
    lines?: LyricLine[];
    durationSec?: number;
    instrumental?: boolean;
    estimatedTiming?: boolean;
  }) => Promise<void>;
  onDeleteLyrics: (trackId: string) => Promise<void>;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onToggleMute: () => void;
  onChangeVolume: (vol: number) => void;
  onClose: () => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatLrcStamp(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;
}

function sourceBadgeLabel(lyrics: SongLyrics): string {
  switch (lyrics.source) {
    case 'lrc':
      return lyrics.estimatedTiming ? 'Drive TXT' : 'Drive LRC';
    case 'lrclib':
      return lyrics.estimatedTiming ? 'LRCLIB (est.)' : 'LRCLIB Sync';
    case 'embedded':
      return 'File Tags';
    case 'manual':
      return lyrics.estimatedTiming ? 'Saved (est.)' : 'Saved LRC';
    case 'gemini':
      return 'Auto-Synced';
    default:
      return '';
  }
}

function linesToEditorText(lyrics: SongLyrics | null): string {
  if (!lyrics || lyrics.instrumental || lyrics.missing || lyrics.lines.length === 0) return '';
  if (lyrics.estimatedTiming) {
    return lyrics.lines.map((l) => l.text).join('\n');
  }
  return lyrics.lines.map((l) => `${formatLrcStamp(l.startSec)} ${l.text}`).join('\n');
}

export function RadioPlayerModal({
  track,
  tracksCount,
  isPlaying,
  autoplayBlocked,
  muted,
  volume,
  currentTimeSec,
  durationSec,
  canGoBack,
  lyrics,
  lyricsLoading,
  autoCaptioning = false,
  lyricsError,
  onRetryLyrics,
  onAutoCaptionLyrics,
  onResyncLyrics,
  onSaveLyrics,
  onDeleteLyrics,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleMute,
  onChangeVolume,
  onClose,
}: RadioPlayerModalProps) {
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'paste' | 'sync'>('paste');
  const [draftText, setDraftText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Tap-to-sync state
  const [syncLines, setSyncLines] = useState<Array<{ text: string; startSec: number | null }>>([]);
  const [syncCursor, setSyncCursor] = useState(0);

  // Per-song sync offset (persisted in localStorage and shared with Gameplay & Radio dock)
  const [offsetSec, setOffsetSec] = useState<number>(() => getLyricOffsetSec(track?.id));

  useEffect(() => {
    const id = track?.id ?? null;
    setOffsetSec(getLyricOffsetSec(id));
    if (!id) return;
    return subscribeLyricOffset((changedId, nextOffset) => {
      if (changedId === id) setOffsetSec(nextOffset);
    });
  }, [track?.id]);

  const nudgeOffset = (delta: number) => {
    if (!track?.id) return;
    const next = setLyricOffsetSec(track.id, offsetSec + delta);
    setOffsetSec(next);
  };

  const resetOffset = () => {
    if (!track?.id) return;
    const next = setLyricOffsetSec(track.id, 0);
    setOffsetSec(next);
  };

  // Reset editor when switching tracks
  useEffect(() => {
    setEditorOpen(false);
    setEditorMode('paste');
    setSaveError(null);
    setSyncLines([]);
    setSyncCursor(0);
  }, [track?.id]);

  const activeIdx = useMemo(() => {
    if (!lyrics || lyrics.instrumental || lyrics.missing || lyrics.lines.length === 0) return -1;
    return findActiveLyricIndex(lyrics.lines, currentTimeSec + offsetSec);
  }, [lyrics, currentTimeSec, offsetSec]);

  useEffect(() => {
    if (editorOpen || activeIdx < 0) return;
    const el = activeLineRef.current;
    const container = lyricsScrollRef.current;
    if (!el || !container) return;
    const targetTop =
      el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [activeIdx, track?.id, editorOpen]);

  // Close on Escape (and Space to stamp during Tap-to-Sync!)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (editorOpen) {
          setEditorOpen(false);
        } else {
          onClose();
        }
        return;
      }
      if (
        editorOpen &&
        editorMode === 'sync' &&
        e.key === ' ' &&
        (e.target as HTMLElement | null)?.tagName !== 'TEXTAREA' &&
        (e.target as HTMLElement | null)?.tagName !== 'INPUT'
      ) {
        e.preventDefault();
        setSyncLines((prev) => {
          if (syncCursor >= prev.length) return prev;
          const next = prev.slice();
          next[syncCursor] = {
            ...next[syncCursor],
            startSec: Math.round(currentTimeSec * 100) / 100,
          };
          return next;
        });
        setSyncCursor((c) => c + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, editorOpen, editorMode, syncCursor, currentTimeSec]);

  const openEditor = () => {
    setDraftText(linesToEditorText(lyrics));
    setEditorMode('paste');
    setSaveError(null);
    setEditorOpen(true);
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 500_000) {
      setSaveError('Lyrics file is too large (max 500 KB).');
      return;
    }
    try {
      const text = await file.text();
      setDraftText(text);
      setSaveError(null);
    } catch {
      setSaveError('Could not read that file.');
    }
  };

  const handleStartTapSync = () => {
    const cleaned = draftText
      .split(/\r?\n/)
      .map((line) => line.replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, '').replace(/\s+/g, ' ').trim())
      .filter((line) => line && !/^\[[^\]]{1,40}\]$/.test(line));
    if (cleaned.length === 0) {
      setSaveError('Paste at least one line of lyrics first.');
      return;
    }
    setSaveError(null);
    setSyncLines(cleaned.map((text) => ({ text, startSec: null })));
    setSyncCursor(0);
    setEditorMode('sync');
    if (!isPlaying || autoplayBlocked) {
      onTogglePlay();
    }
  };

  const handleStampLine = () => {
    if (syncCursor >= syncLines.length) return;
    setSyncLines((prev) => {
      const next = prev.slice();
      next[syncCursor] = {
        ...next[syncCursor],
        startSec: Math.round(currentTimeSec * 100) / 100,
      };
      return next;
    });
    setSyncCursor((c) => c + 1);
  };

  const handleUndoStamp = () => {
    if (syncCursor <= 0) return;
    const prevIdx = syncCursor - 1;
    setSyncLines((prev) => {
      const next = prev.slice();
      next[prevIdx] = { ...next[prevIdx], startSec: null };
      return next;
    });
    setSyncCursor(prevIdx);
  };

  const handleSavePaste = async () => {
    if (!track) return;
    if (!draftText.trim()) {
      setSaveError('Paste lyrics or upload a .lrc / .txt file first.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await onSaveLyrics({
        trackId: track.id,
        text: draftText,
        durationSec: durationSec || 180,
      });
      setEditorOpen(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save lyrics.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSynced = async () => {
    if (!track) return;
    const stamped = syncLines.filter((l): l is { text: string; startSec: number } => l.startSec !== null);
    if (stamped.length === 0) {
      setSaveError('Tap "Stamp Line" at least once before saving.');
      return;
    }
    const builtLines: LyricLine[] = stamped.map((l, idx) => {
      const nextStart = stamped[idx + 1]?.startSec;
      const endSec =
        typeof nextStart === 'number' && nextStart > l.startSec
          ? Math.max(l.startSec + 0.3, Math.min(nextStart, l.startSec + 10))
          : l.startSec + 4;
      return {
        startSec: Math.round(l.startSec * 100) / 100,
        endSec: Math.round(endSec * 100) / 100,
        text: l.text,
      };
    });
    setSaving(true);
    setSaveError(null);
    try {
      await onSaveLyrics({
        trackId: track.id,
        lines: builtLines,
        durationSec: durationSec || 180,
        estimatedTiming: false,
      });
      setEditorOpen(false);
      setEditorMode('paste');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save synced lyrics.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSaved = async () => {
    if (!track) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onDeleteLyrics(track.id);
      setEditorOpen(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not remove saved lyrics.');
    } finally {
      setSaving(false);
    }
  };

  const effectiveVol = muted ? 0 : volume;
  const maxDur = durationSec > 0 ? durationSec : 1;
  const hasRealLyrics = Boolean(lyrics && !lyrics.missing && !lyrics.instrumental && lyrics.lines.length > 0);
  const isGenerating =
    lyricsLoading ||
    autoCaptioning ||
    Boolean(lyrics?.missing && lyrics?.autoCaptionStatus === 'generating');
  const badge = lyrics && !lyrics.missing ? sourceBadgeLabel(lyrics) : '';
  const offsetLabel = `${offsetSec > 0 ? '+' : ''}${offsetSec.toFixed(1)}s`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Radio music player and full lyrics"
      className="fixed inset-0 z-50 bg-[#05060A]/80 backdrop-blur-xl flex items-end sm:items-center justify-center p-0 sm:p-4 pt-safe px-safe pb-safe animate-fade-fast"
      onClick={onClose}
    >
      <div
        className="stage-panel relative w-full max-w-4xl h-[92dvh] sm:h-[min(660px,90dvh)] rounded-t-3xl sm:rounded-3xl bg-[#0B0C10]/95 border border-white/[0.12] overflow-hidden flex flex-col shadow-2xl shadow-black/75 animate-sheet-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle ambient concert backdrop behind the modal */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-cover bg-center opacity-20 blur-2xl scale-110 pointer-events-none"
          style={{ backgroundImage: `url(${CHAR_BG_STAGE})` }}
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[#0B0C10]/70 via-[#0B0C10]/88 to-[#07080C] pointer-events-none"
        />

        {/* Modal Top Header */}
        <div className="relative z-10 flex items-center justify-between px-5 sm:px-6 pt-4 pb-3 border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/40 flex items-center justify-center shrink-0">
              <Radio className="w-4 h-4 text-[#FBBF24]" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#F59E0B]">
                Guitar Legends Radio
              </p>
              <p className="text-xs text-white/55 truncate">
                {tracksCount} tracks · Free lyrics (LRC, tags, LRCLIB &amp; tap-sync)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close music player"
            className="stage-btn-icon w-9 h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.1] flex items-center justify-center text-white/80 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body Split: Left Player Controls / Right Full Synced Lyrics */}
        <div className="relative z-10 flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 landscape:grid-cols-12 overflow-hidden">
          {/* Player Deck */}
          <div className="radio-modal-deck md:col-span-5 landscape:col-span-5 flex flex-col justify-between gap-4 p-5 sm:p-6 md:border-r landscape:border-r border-b md:border-b-0 landscape:border-b-0 border-white/[0.08] shrink-0">
            {/* Compact Album Art + Track Title */}
            <div className="flex md:flex-col items-center md:items-start gap-4">
              <div className="radio-modal-art relative w-16 h-16 md:w-full md:aspect-[16/10] rounded-2xl overflow-hidden border border-white/[0.12] bg-[#13161E] shrink-0 shadow-lg shadow-black/50">
                <img
                  src={CHAR_BG_STAGE}
                  alt=""
                  className={`w-full h-full object-cover transition-transform duration-700 ${
                    isPlaying ? 'scale-105' : 'scale-100 opacity-75'
                  }`}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                {isPlaying && !muted ? (
                  <div
                    aria-hidden="true"
                    className="absolute bottom-2.5 left-2.5 flex items-end gap-[3px] h-5"
                  >
                    <span className="w-[3px] h-full rounded-full bg-[#FBBF24] animate-eq-bar" style={{ '--eq-dur': '0.58s' } as React.CSSProperties} />
                    <span className="w-[3px] h-full rounded-full bg-[#F59E0B] animate-eq-bar" style={{ '--eq-dur': '0.44s', animationDelay: '110ms' } as React.CSSProperties} />
                    <span className="w-[3px] h-full rounded-full bg-[#FBBF24] animate-eq-bar" style={{ '--eq-dur': '0.7s', animationDelay: '220ms' } as React.CSSProperties} />
                    <span className="w-[3px] h-full rounded-full bg-[#F59E0B] animate-eq-bar" style={{ '--eq-dur': '0.52s', animationDelay: '300ms' } as React.CSSProperties} />
                  </div>
                ) : null}
              </div>

              <div className="min-w-0 flex-1 md:w-full">
                <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#F4F5F7] leading-tight line-clamp-2">
                  {track ? track.title : 'Ready to Play'}
                </h2>
                <p className="text-xs sm:text-sm text-white/60 mt-0.5 truncate">
                  Guitar Legends
                </p>
              </div>
            </div>

            {/* Seek Bar + Transport Controls */}
            <div className="space-y-4">
              <div className="space-y-1.5">
                <input
                  type="range"
                  min={0}
                  max={maxDur}
                  step={0.1}
                  value={Math.min(currentTimeSec, maxDur)}
                  disabled={!track || durationSec <= 0}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  aria-label="Seek track position"
                  className="m3-slider"
                />
                <div className="flex items-center justify-between text-[11px] font-mono-num text-white/55">
                  <span>{formatTime(currentTimeSec)}</span>
                  <span>{formatTime(durationSec)}</span>
                </div>
              </div>

              <div className="flex items-center justify-center gap-4">
                <button
                  type="button"
                  disabled={!canGoBack}
                  onClick={onPrev}
                  aria-label="Previous track"
                  className="stage-btn-icon w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] flex items-center justify-center text-white/85 disabled:opacity-35"
                >
                  <SkipBack className="w-4.5 h-4.5" />
                </button>
                <button
                  type="button"
                  disabled={tracksCount === 0}
                  onClick={onTogglePlay}
                  aria-label={isPlaying && !autoplayBlocked ? 'Pause' : 'Play'}
                  className="radio-modal-play stage-btn-primary w-14 h-14 rounded-full bg-[#F59E0B] hover:bg-[#FBBF24] text-[#07080C] flex items-center justify-center disabled:opacity-40"
                >
                  {isPlaying && !autoplayBlocked ? (
                    <Pause className="w-6 h-6 fill-current" />
                  ) : (
                    <Play className="w-6 h-6 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  disabled={tracksCount === 0}
                  onClick={onNext}
                  aria-label="Next random track"
                  className="stage-btn-icon w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] flex items-center justify-center text-white/85 disabled:opacity-35"
                >
                  <SkipForward className="w-4.5 h-4.5" />
                </button>
              </div>

              {/* Volume */}
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  className="stage-btn-icon w-8 h-8 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/[0.08] shrink-0"
                >
                  {muted || volume <= 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={effectiveVol}
                  onChange={(e) => onChangeVolume(Number(e.target.value))}
                  aria-label="Volume"
                  className="m3-slider flex-1"
                />
                <span className="w-8 text-right text-[11px] font-mono-num text-white/50">
                  {Math.round(effectiveVol * 100)}%
                </span>
              </div>
            </div>
          </div>

          {/* Full Scrollable Synchronized Lyrics / Free Lyrics Editor */}
          <div className="md:col-span-7 landscape:col-span-7 flex flex-col min-h-0">
            <div className="px-5 sm:px-6 pt-4 pb-2 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/50 shrink-0">
                  {editorOpen ? (editorMode === 'sync' ? 'Tap-to-Sync' : 'Add / Edit Lyrics') : 'Full Lyrics'}
                </h3>
                {!editorOpen && badge ? (
                  <span className="text-[10px] font-mono-num text-[#FBBF24]/80 truncate">
                    {badge}
                  </span>
                ) : null}
              </div>

              {track ? (
                <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                  {!editorOpen && hasRealLyrics ? (
                    <div
                      role="group"
                      aria-label="Adjust lyric sync timing"
                      className="inline-flex items-center rounded-lg bg-white/[0.06] border border-white/[0.1] overflow-hidden h-7"
                    >
                      <button
                        type="button"
                        onClick={() => nudgeOffset(-0.5)}
                        title="Delay lyrics 0.5s"
                        aria-label="Delay lyrics by 0.5 seconds"
                        className="h-full px-1.5 text-[10px] font-mono-num text-white/75 hover:text-white hover:bg-white/[0.1]"
                      >
                        -0.5
                      </button>
                      <button
                        type="button"
                        onClick={resetOffset}
                        disabled={Math.abs(offsetSec) < 0.05}
                        title="Reset lyric sync offset"
                        aria-label={`Current lyric offset ${offsetLabel}, click to reset`}
                        className={`h-full px-1.5 text-[10px] font-mono-num border-x border-white/[0.08] ${
                          Math.abs(offsetSec) >= 0.05
                            ? 'text-[#FBBF24] hover:bg-white/[0.1]'
                            : 'text-white/45 cursor-default'
                        }`}
                      >
                        {offsetLabel}
                      </button>
                      <button
                        type="button"
                        onClick={() => nudgeOffset(0.5)}
                        title="Advance lyrics 0.5s"
                        aria-label="Advance lyrics by 0.5 seconds"
                        className="h-full px-1.5 text-[10px] font-mono-num text-white/75 hover:text-white hover:bg-white/[0.1]"
                      >
                        +0.5
                      </button>
                    </div>
                  ) : null}
                  {editorOpen ? (
                    <button
                      type="button"
                      onClick={() => setEditorOpen(false)}
                      className="stage-btn-icon h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-white/80"
                    >
                      Cancel
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={openEditor}
                      className="stage-btn-icon h-7 px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.1] inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#F4F5F7]"
                    >
                      <Edit3 className="w-3 h-3 text-[#FBBF24]" />
                      {hasRealLyrics ? 'Edit' : 'Add Lyrics'}
                    </button>
                  )}
                </div>
              ) : null}
            </div>

            {editorOpen && track ? (
              <div className="android-scroll flex-1 min-h-0 px-5 sm:px-6 pb-6 pt-1 flex flex-col gap-3">
                {saveError ? (
                  <div className="rounded-xl bg-[#2A1519]/90 border border-[#EF4444]/40 px-3 py-2 text-xs text-[#FCA5A5]">
                    {saveError}
                  </div>
                ) : null}

                {editorMode === 'paste' ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] text-white/60">
                        Paste plain lyrics, <span className="font-mono-num text-white/80">.lrc</span>, <span className="font-mono-num text-white/80">.srt</span>, or <span className="font-mono-num text-white/80">.vtt</span>.
                      </p>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".lrc,.srt,.vtt,.txt,text/plain"
                        onChange={(e) => void handleUploadFile(e)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="stage-btn-icon h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#F4F5F7]"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#FBBF24]" />
                        Upload File
                      </button>
                    </div>

                    <textarea
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      placeholder={'[00:12.50] First lyric line\n[00:16.20] Second lyric line\n\n— or paste plain lyrics and tap Sync —'}
                      className="flex-1 min-h-[180px] w-full rounded-2xl bg-black/45 border border-white/[0.12] p-3.5 text-xs sm:text-sm font-mono-num text-[#F4F5F7] leading-relaxed focus:outline-none focus:border-[#F59E0B] resize-none"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSavePaste()}
                        className="stage-btn-primary h-10 px-4 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#07080C] font-extrabold text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        Save Lyrics
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleStartTapSync}
                        className="stage-btn-secondary h-10 px-4 rounded-xl bg-white/[0.08] border border-white/[0.14] text-[#F4F5F7] font-semibold text-xs inline-flex items-center gap-1.5"
                      >
                        <Timer className="w-3.5 h-3.5 text-[#FBBF24]" />
                        Tap-to-Sync
                      </button>
                      {lyrics?.source === 'manual' ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDeleteSaved()}
                          aria-label="Delete saved lyrics"
                          className="ml-auto stage-btn-icon h-10 px-3 rounded-xl bg-[#2A1519]/80 border border-[#EF4444]/35 text-[#FCA5A5] text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#FDE68A]">
                          Tap Stamp (or Spacebar) as each line starts
                        </p>
                        <p className="text-[11px] font-mono-num text-white/60">
                          {Math.min(syncCursor, syncLines.length)} / {syncLines.length} stamped · at {formatTime(currentTimeSec)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEditorMode('paste')}
                        className="text-[11px] font-semibold text-white/70 hover:text-white shrink-0"
                      >
                        Back
                      </button>
                    </div>

                    <div className="flex-1 min-h-[140px] android-scroll space-y-1 pr-1">
                      {syncLines.map((line, idx) => {
                        const isNext = idx === syncCursor;
                        const isDone = line.startSec !== null;
                        return (
                          <div
                            key={`${idx}-${line.text.slice(0, 12)}`}
                            className={`rounded-xl px-3 py-2 text-xs sm:text-sm flex items-baseline gap-2.5 border ${
                              isNext
                                ? 'bg-[#F59E0B]/16 border-[#F59E0B]/50 text-[#FEF3C7] font-bold'
                                : isDone
                                ? 'bg-white/[0.04] border-white/[0.06] text-white/70'
                                : 'border-transparent text-white/40'
                            }`}
                          >
                            <span className="w-11 text-[10px] font-mono-num shrink-0 text-[#FBBF24]">
                              {line.startSec !== null ? formatTime(line.startSec) : '—'}
                            </span>
                            <span className="flex-1">{line.text}</span>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={syncCursor >= syncLines.length}
                        onClick={handleStampLine}
                        className="stage-btn-primary flex-1 h-11 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#07080C] font-extrabold text-xs sm:text-sm disabled:opacity-45"
                      >
                        {syncCursor >= syncLines.length
                          ? 'All Lines Stamped'
                          : `Stamp Line (${formatTime(currentTimeSec)})`}
                      </button>
                      <button
                        type="button"
                        disabled={syncCursor <= 0}
                        onClick={handleUndoStamp}
                        className="stage-btn-secondary h-11 px-3 rounded-xl bg-white/[0.08] border border-white/[0.14] text-xs font-semibold text-white/80 disabled:opacity-35"
                      >
                        Undo
                      </button>
                      <button
                        type="button"
                        disabled={saving || syncCursor === 0}
                        onClick={() => void handleSaveSynced()}
                        className="stage-btn-secondary h-11 px-4 rounded-xl bg-[#16A34A]/25 border border-[#4ADE80]/45 text-xs font-bold text-[#86EFAC] disabled:opacity-35"
                      >
                        {saving ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div
                ref={lyricsScrollRef}
                className="android-scroll relative flex-1 min-h-0 px-5 sm:px-7 pb-10 pt-2"
              >
                {!track ? (
                  <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-white/45 py-12">
                    <Music2 className="w-7 h-7 opacity-60" />
                    <p className="text-sm">No track selected yet.</p>
                  </div>
                ) : isGenerating ? (
                  <div className="h-full flex flex-col items-center justify-center text-center gap-3 text-white/70 py-12">
                    <Loader2 className="w-7 h-7 animate-spin text-[#F59E0B]" />
                    <div>
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        Searching lyrics…
                      </p>
                      <p className="text-xs text-white/50 mt-1 max-w-xs">
                        Checking local cache, database, Drive .lrc, tags &amp; LRCLIB in parallel
                      </p>
                    </div>
                  </div>
                ) : lyricsError ? (
                  <div className="h-full flex flex-col items-center justify-center text-center gap-3 py-12">
                    <p className="text-sm text-[#FCA5A5] max-w-xs">{lyricsError}</p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={onRetryLyrics}
                        className="stage-btn-secondary h-9 px-4 rounded-xl inline-flex items-center gap-2 text-xs font-semibold text-[#F4F5F7] bg-white/[0.08] border border-white/[0.14]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Retry
                      </button>
                      <button
                        type="button"
                        onClick={openEditor}
                        className="stage-btn-primary h-9 px-4 rounded-xl inline-flex items-center gap-2 text-xs font-bold bg-[#F59E0B] text-[#07080C]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Add Lyrics
                      </button>
                    </div>
                  </div>
                ) : lyrics?.instrumental ? (
                  <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-white/55 py-12">
                    <Music2 className="w-8 h-8 text-[#F59E0B]/70" />
                    <p className="text-sm font-semibold text-[#F4F5F7]">Instrumental Track</p>
                    <p className="text-xs text-white/45">No sung lyrics for this recording.</p>
                  </div>
                ) : hasRealLyrics && lyrics ? (
                  <div className="space-y-1.5 py-4">
                    {lyrics.lines.map((line, idx) => {
                      const isActive = idx === activeIdx;
                      const isPast = activeIdx >= 0 && idx < activeIdx;
                      return (
                        <button
                          key={`${idx}-${line.startSec}`}
                          ref={isActive ? activeLineRef : undefined}
                          type="button"
                          onClick={() => onSeek(Math.max(0, line.startSec - offsetSec))}
                          className={`w-full text-left rounded-xl px-3 py-2 transition-all duration-200 flex items-baseline gap-3 group ${
                            isActive
                              ? 'bg-[#F59E0B]/14 border border-[#F59E0B]/35'
                              : 'border border-transparent hover:bg-white/[0.05]'
                          }`}
                        >
                          <span
                            className={`text-[10px] font-mono-num shrink-0 transition-colors ${
                              isActive
                                ? 'text-[#FBBF24]'
                                : 'text-white/30 group-hover:text-white/55'
                            }`}
                          >
                            {formatTime(line.startSec)}
                          </span>
                          <span
                            className={`font-display tracking-wide leading-snug transition-all duration-200 ${
                              isActive
                                ? 'text-xl sm:text-2xl font-extrabold text-[#FEF3C7] [text-shadow:0_0_18px_rgba(245,158,11,0.45)]'
                                : isPast
                                ? 'text-base sm:text-lg font-semibold text-white/45 group-hover:text-white/80'
                                : 'text-base sm:text-lg font-semibold text-white/75 group-hover:text-white'
                            }`}
                          >
                            {line.text}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-center gap-3.5 py-12 px-4">
                    <Music2 className="w-8 h-8 text-[#F59E0B]/65" />
                    <div className="space-y-1 max-w-sm">
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        No lyrics found yet for &ldquo;{track.title}&rdquo;
                      </p>
                      <p className="text-xs text-white/50">
                        Paste lyrics, upload a <span className="font-mono-num text-white/75">.lrc</span> / <span className="font-mono-num text-white/75">.srt</span> / <span className="font-mono-num text-white/75">.vtt</span> / <span className="font-mono-num text-white/75">.txt</span> file, or use Tap-to-Sync to save them permanently.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={openEditor}
                        className="stage-btn-primary h-10 px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 bg-[#F59E0B] hover:bg-[#FBBF24] text-[#07080C]"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Add / Upload Lyrics
                      </button>
                      <button
                        type="button"
                        onClick={onRetryLyrics}
                        className="stage-btn-secondary h-10 px-3.5 rounded-xl bg-white/[0.07] border border-white/[0.12] text-xs font-semibold text-white/80 inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Re-check
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
