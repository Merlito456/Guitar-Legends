import { useMemo, useState } from 'react';
import { CheckCircle2, Heart, Lock, Play, X } from 'lucide-react';
import type { AlbumSongEntry, AlbumSummary, Difficulty, LaneCount, SongBlueprint } from '../types/game';
import { compileGuitarChart } from '../engine/chartCompiler';

interface SongLaunchSheetProps {
  song: SongBlueprint;
  albumContext?: { album: AlbumSummary; entry: AlbumSongEntry } | null;
  isFavorite?: boolean;
  initialDifficulty: Difficulty;
  initialLanes: LaneCount;
  onToggleFavorite?: () => void;
  onClose: () => void;
  onLaunch: (song: SongBlueprint, difficulty: Difficulty, lanes: LaneCount) => void;
}

const LEVELS: Array<{ id: Difficulty; label: string; hint: string }> = [
  { id: 'easy', label: 'Easy', hint: 'Downbeats' },
  { id: 'medium', label: 'Medium', hint: 'Riff groove' },
  { id: 'hard', label: 'Hard', hint: 'Full riff' },
  { id: 'expert', label: 'Expert', hint: 'Lead shred' },
];

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function SongLaunchSheet({
  song,
  albumContext,
  isFavorite = false,
  initialDifficulty,
  initialLanes,
  onToggleFavorite,
  onClose,
  onLaunch,
}: SongLaunchSheetProps) {
  const isLocked = Boolean(albumContext && !albumContext.album.unlocked);
  const [difficulty, setDifficulty] = useState<Difficulty>(initialDifficulty);
  const [lanes, setLanes] = useState<LaneCount>(initialLanes);

  const previewChart = useMemo(
    () => compileGuitarChart(song, difficulty, lanes),
    [song, difficulty, lanes]
  );

  const coverSrc = song.localCover || song.thumbnailUrl;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 px-safe bg-black/70 backdrop-blur-sm animate-fade-fast">
      <button
        type="button"
        aria-label="Close sheet"
        onClick={onClose}
        className="absolute inset-0 w-full h-full cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Launch ${song.title}`}
        className="stage-panel relative z-10 w-full max-w-md bg-[#13151B] rounded-t-2xl sm:rounded-2xl border-t sm:border border-white/[0.08] pb-safe sm:pb-0 animate-sheet-up"
      >
        <div className="flex sm:hidden justify-center pt-2.5 pb-1.5">
          <div className="w-8 h-1 rounded-full bg-white/20" />
        </div>

        <div className="px-4 pt-2 sm:pt-4 pb-5 space-y-3.5 max-h-[86dvh] android-scroll">
          {/* Header Row */}
          <div className="flex items-start gap-3">
            <div className="w-12 h-12 rounded-xl overflow-hidden bg-[#1D2029] shrink-0">
              {coverSrc ? (
                <img
                  src={coverSrc}
                  alt={song.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : null}
            </div>
            <div className="min-w-0 flex-1">
              {albumContext ? (
                <p className="text-[10px] font-semibold text-[#F59E0B] flex items-center gap-1 mb-0.5 tabular-nums">
                  {albumContext.entry.completed ? (
                    <CheckCircle2 className="w-3 h-3 text-[#22C55E]" />
                  ) : isLocked ? (
                    <Lock className="w-3 h-3 text-[#9DA5B8]" />
                  ) : null}
                  {albumContext.album.title} · Track {albumContext.entry.trackNumber} of{' '}
                  {albumContext.album.totalCount}
                  {albumContext.entry.completed ? ' · Cleared' : ''}
                </p>
              ) : null}
              <h2 className="font-display text-xl font-bold tracking-tight text-[#F4F5F7] truncate leading-tight">
                {song.title}
              </h2>
              <p className="text-xs text-[#9DA5B8] truncate">{song.artist}</p>
              <p className="text-[11px] text-[#7D8599] mt-0.5 tabular-nums">
                {song.bpm} BPM · {formatDuration(song.durationSec)} · {song.musicalKey}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {onToggleFavorite ? (
                <button
                  type="button"
                  onClick={onToggleFavorite}
                  aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                  aria-pressed={isFavorite}
                  className={`stage-btn-icon w-9 h-9 rounded-full flex items-center justify-center ${
                    isFavorite
                      ? 'text-[#F43F5E] hover:bg-[#F43F5E]/15'
                      : 'text-[#8B92A5] hover:text-[#F4F5F7] hover:bg-white/[0.06]'
                  }`}
                >
                  <Heart
                    key={isFavorite ? 'on' : 'off'}
                    className={`w-4 h-4 ${isFavorite ? 'fill-current stage-heart-pop' : ''}`}
                  />
                </button>
              ) : null}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="stage-btn-icon w-9 h-9 rounded-full flex items-center justify-center text-[#8B92A5] hover:text-white hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Guitar-only summary */}
          <p className="text-[11px] leading-relaxed text-[#A3ABC0]">
            {song.analysisSummary}
          </p>

          {/* Guitar Section Timeline */}
          <div>
            <div className="flex items-center justify-between text-[11px] text-[#8B92A5] mb-1.5">
              <span>Guitar activity timeline</span>
              <span className="tabular-nums">
                {Math.round(previewChart.guitarActiveRatio * 100)}% active
              </span>
            </div>
            <div className="flex h-2.5 w-full rounded-full overflow-hidden bg-[#0B0C10] gap-px">
              {song.sections.map((sec) => {
                const widthPct = Math.max(2, ((sec.endSec - sec.startSec) / Math.max(1, song.durationSec)) * 100);
                const bg = !sec.guitarActive
                  ? 'bg-[#232734]'
                  : sec.technique === 'solo'
                  ? 'bg-[#F59E0B]'
                  : sec.technique === 'power-chords'
                  ? 'bg-[#EF4444]'
                  : sec.technique === 'arpeggio'
                  ? 'bg-[#3B82F6]'
                  : 'bg-[#22C55E]';
                return (
                  <div
                    key={sec.id}
                    title={`${sec.name} (${sec.guitarActive ? sec.technique : 'rest'})`}
                    style={{ width: `${widthPct}%`, opacity: sec.guitarActive ? 0.45 + sec.intensity * 0.55 : 0.6 }}
                    className={`h-full ${bg}`}
                  />
                );
              })}
            </div>
            <div className="flex items-center gap-2 text-[10px] text-[#7D8599] mt-1.5">
              <span>Riff</span>
              <span aria-hidden="true">·</span>
              <span>Chords</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#F59E0B]">Solo</span>
              <span aria-hidden="true">·</span>
              <span>Gray = rest</span>
            </div>
          </div>

          {/* Level Selector */}
          <div>
            <p className="text-[11px] font-medium text-[#9DA5B8] mb-1.5">Difficulty level</p>
            <div className="grid grid-cols-4 gap-1.5">
              {LEVELS.map((lvl) => {
                const active = difficulty === lvl.id;
                return (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => setDifficulty(lvl.id)}
                    className={`stage-btn-secondary py-2 px-1 rounded-lg border text-center min-h-[44px] ${
                      active
                        ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0B0C10] shadow-[0_0_16px_rgba(245,158,11,0.35)]'
                        : 'bg-[#1A1D26] border-white/[0.06] text-[#D7DCE8] hover:bg-[#232734]'
                    }`}
                  >
                    <div className="text-xs font-semibold leading-tight">{lvl.label}</div>
                    <div className={`text-[9px] mt-0.5 ${active ? 'text-[#0B0C10]/75' : 'text-[#8B92A5]'}`}>
                      {lvl.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lane Mode Selector */}
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#F4F5F7]">Fret lanes</p>
              <p className="text-[11px] text-[#8B92A5]">4 lanes recommended for thumbs</p>
            </div>
            <div className="flex items-center bg-[#0B0C10] p-0.5 rounded-lg border border-white/[0.06]">
              {([4, 5] as LaneCount[]).map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => setLanes(count)}
                  className={`stage-btn-secondary px-3 py-1.5 text-[11px] font-semibold rounded-md min-h-[34px] ${
                    lanes === count
                      ? 'bg-[#F59E0B] text-[#0B0C10] shadow-[0_0_14px_rgba(245,158,11,0.3)]'
                      : 'text-[#8B92A5] hover:text-white'
                  }`}
                >
                  {count} Lanes
                </button>
              ))}
            </div>
          </div>

          {/* Chart Summary Stats */}
          <div className="flex items-center justify-between pt-2.5 border-t border-white/[0.06] text-[11px] text-[#9DA5B8] tabular-nums">
            <span>{previewChart.notes.length} notes</span>
            <span aria-hidden="true">·</span>
            <span>Peak {previewChart.peakNotesPerSec} NPS</span>
            <span aria-hidden="true">·</span>
            <span>{song.driveFileId ? 'Drive audio' : 'Studio audio'}</span>
          </div>

          {/* Primary Play Action */}
          {isLocked ? (
            <div className="w-full py-2.5 px-3.5 rounded-xl bg-[#1A1D26] border border-white/[0.08] text-xs text-[#9DA5B8] flex items-center justify-center gap-2">
              <Lock className="w-3.5 h-3.5" />
              Complete the previous album to unlock this song
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onLaunch(song, difficulty, lanes)}
              className="stage-btn-primary w-full h-11 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#07080C] font-semibold text-sm flex items-center justify-center gap-2"
            >
              <Play className="w-4 h-4 fill-current" />
              Play Guitar Chart
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
