import { useMemo, useState, type CSSProperties } from 'react';
import {
  CheckCircle2,
  Disc3,
  Heart,
  Play,
  Search,
  X,
} from 'lucide-react';
import type {
  AlbumSongEntry,
  AlbumSummary,
  PlayRecord,
  SongBlueprint,
} from '../types/game';
import { CHAR_BG_REHEARSAL } from '../data/library';
import { driveSongKey } from '../utils/albums';
import { prepareEntryBlueprint } from '../utils/prepareEntry';
import { AnimatedCharacterBackdrop } from './AnimatedCharacterBackdrop';

interface UnlockedSongsViewProps {
  albums: AlbumSummary[];
  history: PlayRecord[];
  playedSongIds: ReadonlySet<string>;
  favoriteSongIds: string[];
  onToggleFavorite: (key: string) => void;
  onSongAnalyzed: (song: SongBlueprint) => void;
  onSelectSong: (song: SongBlueprint) => void;
  onGoToAlbums: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function UnlockedSongsView({
  albums,
  history,
  playedSongIds,
  favoriteSongIds,
  onToggleFavorite,
  onSongAnalyzed,
  onSelectSong,
  onGoToAlbums,
}: UnlockedSongsViewProps) {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'favorites'>('all');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [busyStatus, setBusyStatus] = useState('');
  const [busyProgress, setBusyProgress] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);

  const favoriteSet = useMemo(() => new Set(favoriteSongIds), [favoriteSongIds]);

  const unlockedItems = useMemo(() => {
    const list: Array<{
      album: AlbumSummary;
      entry: AlbumSongEntry;
      best: PlayRecord | null;
      plays: number;
      lastPlayedAt: number;
    }> = [];

    for (const album of albums) {
      for (const entry of album.songs) {
        const isPlayed =
          entry.completed ||
          playedSongIds.has(entry.key) ||
          Boolean(entry.blueprint && playedSongIds.has(entry.blueprint.id)) ||
          Boolean(entry.driveTrack && playedSongIds.has(driveSongKey(entry.driveTrack.id)));

        if (!isPlayed) continue;

        let best: PlayRecord | null = null;
        let plays = 0;
        let lastPlayedAt = 0;
        for (const r of history) {
          const match =
            r.songId === entry.key ||
            (entry.blueprint && r.songId === entry.blueprint.id) ||
            (entry.driveTrack && r.songId === driveSongKey(entry.driveTrack.id));
          if (!match) continue;
          plays += 1;
          if (r.playedAt > lastPlayedAt) lastPlayedAt = r.playedAt;
          if (!best || r.score > best.score) best = r;
        }

        list.push({ album, entry, best, plays, lastPlayedAt });
      }
    }

    // Most recently played first, then alphabetical
    list.sort(
      (a, b) =>
        b.lastPlayedAt - a.lastPlayedAt ||
        a.entry.title.localeCompare(b.entry.title)
    );
    return list;
  }, [albums, history, playedSongIds]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return unlockedItems.filter(({ album, entry }) => {
      if (filterMode === 'favorites' && !favoriteSet.has(entry.key)) return false;
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.artist.toLowerCase().includes(q) ||
        album.title.toLowerCase().includes(q)
      );
    });
  }, [unlockedItems, filterMode, favoriteSet, query]);

  const handleOpen = async (entry: AlbumSongEntry) => {
    if (busyKey) return;
    setActionError(null);

    if (entry.blueprint) {
      onSelectSong(entry.blueprint);
      return;
    }

    setBusyKey(entry.key);
    setBusyStatus('Preparing track...');
    setBusyProgress(0.05);

    try {
      const bp = await prepareEntryBlueprint(entry, (p) => {
        setBusyStatus(p.stage);
        setBusyProgress(p.progress);
      });
      if (!bp) {
        setActionError('Audio source is unavailable for this track.');
        return;
      }
      onSongAnalyzed(bp);
      onSelectSong(bp);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not prepare this track.');
    } finally {
      setBusyKey(null);
      setBusyStatus('');
      setBusyProgress(0);
    }
  };

  const favoriteCount = unlockedItems.filter((i) => favoriteSet.has(i.entry.key)).length;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#07080C]">
      <AnimatedCharacterBackdrop
        imageSrc={CHAR_BG_REHEARSAL}
        scrim="list"
        intensity="calm"
      />

      <div className="relative z-10 h-full android-scroll px-safe">
        <div className="page-scroll-pad mx-auto w-full max-w-[1440px] px-3.5 sm:px-6 space-y-4 sm:space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium text-[#F59E0B] uppercase tracking-wider">
                Your Library
              </p>
              <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-[#F4F5F7] leading-none mt-1">
                Unlocked Songs
              </h1>
              <p className="text-xs sm:text-sm text-white/65 mt-1.5 tabular-nums">
                {unlockedItems.length} {unlockedItems.length === 1 ? 'song' : 'songs'} unlocked by playing
              </p>
            </div>

            {unlockedItems.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:flex-initial sm:w-64">
                  <Search className="w-3.5 h-3.5 text-white/45 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search unlocked songs..."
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
                    className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors ${
                      filterMode === 'all'
                        ? 'bg-white/[0.14] text-[#F4F5F7]'
                        : 'text-white/55 hover:text-white/85'
                    }`}
                  >
                    All ({unlockedItems.length})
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
                    Favorites{favoriteCount > 0 ? ` (${favoriteCount})` : ''}
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {actionError ? (
            <div className="max-w-xl rounded-xl bg-[#2A1519]/85 backdrop-blur-md border border-[#EF4444]/35 px-3 py-2 text-[11px] text-[#FCA5A5]">
              {actionError}
            </div>
          ) : null}

          {unlockedItems.length === 0 ? (
            <div className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08] px-6 py-14 text-center space-y-3">
              <Disc3 className="w-8 h-8 text-[#F59E0B]/80 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#F4F5F7]">No unlocked songs yet</p>
                <p className="text-xs text-white/55 max-w-sm mx-auto">
                  Play any song from Albums to unlock it here for quick replay anytime.
                </p>
              </div>
              <button
                type="button"
                onClick={onGoToAlbums}
                className="stage-btn-primary h-9 px-4 rounded-full bg-[#F59E0B] hover:bg-[#FBBF24] text-[#07080C] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Browse Albums
              </button>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08] px-6 py-12 text-center space-y-1.5">
              <p className="text-sm font-medium text-white/80">No matching songs</p>
              <p className="text-xs text-white/45">
                {filterMode === 'favorites'
                  ? 'You have not favorited any unlocked songs yet.'
                  : 'Try a different search term.'}
              </p>
            </div>
          ) : (
            <section className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08]">
              <div className="divide-y divide-white/[0.06]">
                {filteredItems.map(({ album, entry, best, plays }, idx) => {
                  const isBusy = busyKey === entry.key;
                  const isFav = favoriteSet.has(entry.key);
                  return (
                    <div
                      key={`${album.id}-${entry.key}`}
                      style={{ '--row-i': idx } as CSSProperties}
                      className="stage-row group flex items-center pr-2 sm:pr-2.5"
                    >
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleOpen(entry)}
                        className="relative z-10 flex-1 min-w-0 pl-3.5 sm:pl-4 pr-2 py-2.5 flex items-center gap-3 text-left min-h-[56px]"
                      >
                        <div className="relative w-10 h-10 rounded-lg overflow-hidden bg-[#1A1D26] shrink-0">
                          {entry.coverUrl ? (
                            <img
                              src={entry.coverUrl}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="stage-cover-zoom w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-white/40">
                              <Disc3 className="w-4 h-4" />
                            </div>
                          )}
                          <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                            <Play className="w-4 h-4 text-[#FBBF24] fill-current ml-0.5" />
                          </span>
                          {entry.completed ? (
                            <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-[#22C55E] text-[#07080C] flex items-center justify-center shadow">
                              <CheckCircle2 className="w-2.5 h-2.5" />
                            </span>
                          ) : null}
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-[13px] sm:text-sm font-semibold text-[#F4F5F7] group-hover:text-[#FDE68A] transition-colors truncate">
                            {entry.title}
                          </p>
                          {isBusy ? (
                            <div className="space-y-1 max-w-sm">
                              <div className="flex justify-between text-[10px] text-[#F59E0B] tabular-nums">
                                <span className="truncate pr-2">{busyStatus}</span>
                                <span className="font-mono-num shrink-0">
                                  {Math.round(busyProgress * 100)}%
                                </span>
                              </div>
                              <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                                <div
                                  className="h-full bg-[#F59E0B] transition-all duration-150"
                                  style={{ width: `${Math.round(busyProgress * 100)}%` }}
                                />
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-white/55 truncate tabular-nums">
                              {entry.artist} · {album.title}
                              {plays > 0 ? ` · ${plays} ${plays === 1 ? 'play' : 'plays'}` : ''}
                              {entry.bpm
                                ? ` · ${entry.bpm} BPM`
                                : entry.ext
                                ? ` · ${entry.ext.toUpperCase()}`
                                : ''}
                              {entry.durationSec ? ` · ${formatDuration(entry.durationSec)}` : ''}
                            </p>
                          )}
                        </div>

                        <div className="text-right shrink-0 pl-1.5">
                          {best ? (
                            <>
                              <div
                                className={`stage-grade-badge font-display text-lg font-bold leading-none ${
                                  best.failed || best.grade === 'F'
                                    ? 'text-[#F87171]'
                                    : 'text-[#F59E0B]'
                                }`}
                              >
                                {best.grade}
                              </div>
                              <div className="text-[10px] text-white/60 font-mono-num mt-0.5">
                                {best.accuracy}%
                              </div>
                            </>
                          ) : entry.completed ? (
                            <span className="text-[11px] font-semibold text-[#4ADE80]">Cleared</span>
                          ) : (
                            <span className="text-[11px] font-medium text-white/70">Played</span>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleFavorite(entry.key)}
                        aria-label={
                          isFav
                            ? `Remove ${entry.title} from favorites`
                            : `Add ${entry.title} to favorites`
                        }
                        aria-pressed={isFav}
                        className={`stage-btn-icon relative z-10 w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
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
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
