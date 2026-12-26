import { useEffect, useMemo, useState } from 'react';
import { Loader2, Music2, RotateCcw, Subtitles } from 'lucide-react';
import type { SongLyrics } from '../types/game';
import {
  findActiveLyricIndex,
  findUpcomingLyric,
  getLyricOffsetSec,
  subscribeLyricOffset,
} from '../utils/lyrics';

interface LyricsCaptionBarProps {
  variant: 'game' | 'player' | 'radio';
  lyrics: SongLyrics | null;
  currentTimeSec: number;
  loading: boolean;
  autoCaptioning?: boolean;
  error: string | null;
  isPlaying?: boolean;
  isStudioSynth?: boolean;
  ledTone?: 'normal' | 'overdrive' | 'danger';
  onRetry?: () => void;
}

export function LyricsCaptionBar({
  variant,
  lyrics,
  currentTimeSec,
  loading,
  autoCaptioning = false,
  error,
  isPlaying = true,
  isStudioSynth = false,
  ledTone = 'normal',
  onRetry,
}: LyricsCaptionBarProps) {
  const trackId = lyrics?.trackId ?? null;
  const [offsetSec, setOffsetSec] = useState<number>(() => getLyricOffsetSec(trackId));

  useEffect(() => {
    setOffsetSec(getLyricOffsetSec(trackId));
    if (!trackId) return;
    return subscribeLyricOffset((changedId, nextOffset) => {
      if (changedId === trackId) setOffsetSec(nextOffset);
    });
  }, [trackId]);

  const isGenerating =
    loading || autoCaptioning || Boolean(lyrics?.missing && lyrics?.autoCaptionStatus === 'generating');

  const { activeIdx, activeLine, nextLine } = useMemo(() => {
    if (!lyrics || lyrics.instrumental || lyrics.lines.length === 0) {
      return { activeIdx: -1, activeLine: null, nextLine: null };
    }
    const adjustedTime = currentTimeSec + offsetSec;
    const idx = findActiveLyricIndex(lyrics.lines, adjustedTime);
    const active = idx >= 0 ? lyrics.lines[idx] : null;
    const next = findUpcomingLyric(
      lyrics.lines,
      adjustedTime,
      idx,
      variant === 'game' ? 6 : 8
    );
    return { activeIdx: idx, activeLine: active, nextLine: next };
  }, [lyrics, currentTimeSec, offsetSec, variant]);

  // GAME VARIANT — integrated LED dot-matrix stage jumbotron behind the highway
  if (variant === 'game') {
    if (isStudioSynth || (lyrics && (lyrics.instrumental || (lyrics.missing && !isGenerating)))) return null;
    if (error) return null;

    const ledColor =
      ledTone === 'danger' ? '#EF4444' : ledTone === 'overdrive' ? '#FDE047' : '#F59E0B';

    if (isGenerating) {
      return (
        <div
          style={{ '--led-color': ledColor } as React.CSSProperties}
          className="pointer-events-none w-full flex justify-center px-6"
        >
          <div className="led-stage-wall relative w-full max-w-4xl py-2 sm:py-3 px-4 overflow-hidden">
            <div className="led-pixel-grid absolute inset-0 pointer-events-none" aria-hidden="true" />
            <div className="relative z-10 flex items-center justify-center gap-2 font-mono-num text-[10px] sm:text-xs uppercase tracking-[0.26em] text-[#FDE68A]/75">
              <Loader2 className="w-3 h-3 animate-spin" style={{ color: ledColor }} />
              <span>Syncing LED lyrics</span>
            </div>
          </div>
        </div>
      );
    }

    if (!activeLine && !nextLine) return null;

    return (
      <div
        aria-live="polite"
        aria-atomic="true"
        style={{ '--led-color': ledColor } as React.CSSProperties}
        className="pointer-events-none w-full flex justify-center select-none"
      >
        <div
          key={`led-wrap-${activeIdx >= 0 ? activeIdx : nextLine?.startSec ?? 0}`}
          className={`led-stage-wall ${activeLine ? 'led-scan-sweep' : ''} relative w-full py-2 sm:py-3.5 md:py-4 px-5 sm:px-10 overflow-hidden text-center`}
        >
          {/* Ambient dot-matrix pixel grid across the whole LED screen */}
          <div className="led-pixel-grid absolute inset-0 pointer-events-none" aria-hidden="true" />

          {/* Subtle LED side pillar accents */}
          <span
            aria-hidden="true"
            className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r-full opacity-75"
            style={{ backgroundColor: ledColor, boxShadow: `0 0 12px ${ledColor}` }}
          />
          <span
            aria-hidden="true"
            className="absolute right-0 top-1 bottom-1 w-[3px] rounded-l-full opacity-75"
            style={{ backgroundColor: ledColor, boxShadow: `0 0 12px ${ledColor}` }}
          />

          <div className="relative z-10 max-w-4xl mx-auto">
            {activeLine ? (
              <p
                key={`game-l-${activeIdx}`}
                className="led-landscape-title animate-led-in led-matrix-text font-display uppercase font-extrabold text-[22px] sm:text-4xl md:text-[46px] lg:text-[54px] tracking-[0.06em] sm:tracking-[0.09em] leading-[1.02] line-clamp-2"
              >
                {activeLine.text}
              </p>
            ) : null}
            {nextLine ? (
              <p
                key={`game-n-${nextLine.startSec}`}
                className={`led-landscape-next animate-lyric-soft led-matrix-text-next font-display uppercase font-bold tracking-[0.14em] truncate ${
                  activeLine
                    ? 'text-[11px] sm:text-sm md:text-base mt-0.5 sm:mt-1 opacity-70'
                    : 'text-sm sm:text-2xl md:text-3xl opacity-85'
                }`}
              >
                {!activeLine ? '• ' : ''}
                {nextLine.text}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  // PLAYER & RADIO VARIANT — compact caption strip inside the floating player dock
  const isRadio = variant === 'radio';

  if (isStudioSynth) {
    return (
      <div
        className={`flex items-center gap-1.5 text-white/45 ${
          isRadio ? 'pt-1.5 mt-1.5 border-t border-white/[0.06] text-[10px]' : 'pt-2 border-t border-white/[0.07] text-[11px]'
        }`}
      >
        <Music2 className="w-3 h-3 shrink-0" />
        <span className="truncate">Instrumental studio preview</span>
      </div>
    );
  }

  if (isGenerating) {
    return (
      <div
        className={`flex items-center gap-1.5 text-white/65 ${
          isRadio ? 'pt-1.5 mt-1.5 border-t border-white/[0.06] text-[10px]' : 'pt-2 border-t border-white/[0.07] text-[11px]'
        }`}
      >
        <Loader2 className="w-3 h-3 animate-spin text-[#F59E0B] shrink-0" />
        <span className="truncate">Finding lyrics…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className={`flex items-center justify-between gap-2 text-[#FCA5A5] ${
          isRadio ? 'pt-1.5 mt-1.5 border-t border-white/[0.06] text-[10px]' : 'pt-2 border-t border-white/[0.07] text-[11px]'
        }`}
      >
        <span className="truncate">{error}</span>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            aria-label="Retry lyrics caption"
            className="stage-btn-icon inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-white/85 shrink-0"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>Retry</span>
          </button>
        ) : null}
      </div>
    );
  }

  if (lyrics && lyrics.instrumental) {
    return (
      <div
        className={`flex items-center gap-1.5 text-white/45 ${
          isRadio ? 'pt-1.5 mt-1.5 border-t border-white/[0.06] text-[10px]' : 'pt-2 border-t border-white/[0.07] text-[11px]'
        }`}
      >
        <Music2 className="w-3 h-3 shrink-0" />
        <span className="truncate">Instrumental track</span>
      </div>
    );
  }

  if (lyrics && lyrics.missing) {
    return (
      <div
        className={`flex items-center gap-1.5 text-white/45 ${
          isRadio
            ? 'pt-1.5 mt-1.5 border-t border-white/[0.06] text-[10px]'
            : 'pt-2 border-t border-white/[0.07] text-[11px] justify-center'
        }`}
      >
        <Subtitles className="w-3 h-3 shrink-0 text-[#F59E0B]/70" />
        <span className="truncate">
          {isRadio ? 'No lyrics yet · Tap to add .lrc or paste' : 'No synced lyrics yet'}
        </span>
      </div>
    );
  }

  if (!lyrics) return null;

  return (
    <div
      aria-live="polite"
      className={
        isRadio
          ? 'pt-1.5 mt-1.5 border-t border-white/[0.06] space-y-0.5'
          : 'pt-2 border-t border-white/[0.07] space-y-0.5 text-center'
      }
    >
      {activeLine ? (
        <p
          key={`pl-a-${activeIdx}`}
          className={`animate-lyric-in font-semibold leading-snug text-[#FDE68A] truncate ${
            isRadio ? 'text-[11px]' : 'text-xs sm:text-[13px]'
          }`}
        >
          {activeLine.text}
        </p>
      ) : nextLine ? (
        <p
          key={`pl-w-${nextLine.startSec}`}
          className={`animate-lyric-soft text-white/55 truncate flex items-center gap-1.5 ${
            isRadio ? 'text-[10px]' : 'text-[11px] justify-center'
          }`}
        >
          <Subtitles className="w-3 h-3 text-[#F59E0B]/75 shrink-0" />
          <span className="truncate">Up next: {nextLine.text}</span>
        </p>
      ) : (
        <p
          className={`text-white/45 truncate flex items-center gap-1.5 ${
            isRadio ? 'text-[10px]' : 'text-[11px] justify-center'
          }`}
        >
          <Subtitles className="w-3 h-3 text-white/35 shrink-0" />
          <span>{isPlaying ? '♪ Instrumental break' : 'Captions ready'}</span>
        </p>
      )}
      {activeLine && nextLine && !isRadio ? (
        <p
          key={`pl-n-${nextLine.startSec}`}
          className="animate-lyric-soft text-[11px] text-white/45 truncate"
        >
          {nextLine.text}
        </p>
      ) : null}
    </div>
  );
}
