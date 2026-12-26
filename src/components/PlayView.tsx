import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Disc3,
  Heart,
  ListMusic,
  Lock,
  Play,
  RefreshCw,
} from 'lucide-react';
import type {
  AlbumSongEntry,
  AlbumSummary,
  PlayRecord,
  SongBlueprint,
} from '../types/game';
import { analyzeLocalGuitarFile } from '../engine/localAudioAnalyzer';
import { DEFAULT_ARTIST, driveSongKey } from '../utils/albums';
import { AnimatedCharacterBackdrop } from './AnimatedCharacterBackdrop';

interface PlayViewProps {
  albums: AlbumSummary[];
  history: PlayRecord[];
  favoriteSongIds: string[];
  driveLoading: boolean;
  driveError: string | null;
  onRefreshDrive: () => void;
  onToggleFavorite: (key: string) => void;
  onSongAnalyzed: (song: SongBlueprint) => void;
  onSelectSong: (song: SongBlueprint) => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function PlayView({
  albums,
  history,
  favoriteSongIds,
  driveLoading,
  driveError,
  onRefreshDrive,
  onToggleFavorite,
  onSongAnalyzed,
  onSelectSong,
}: PlayViewProps) {
  const [selectedAlbumId, setSelectedAlbumId] = useState<string>('');
  const [tracklistMode, setTracklistMode] = useState<'album' | 'favorites'>('album');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [busyStatus, setBusyStatus] = useState('');
  const [busyProgress, setBusyProgress] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);

  const favoriteSet = useMemo(() => new Set(favoriteSongIds), [favoriteSongIds]);
  const favoriteEntries = useMemo(() => {
    const list: Array<{ album: AlbumSummary; entry: AlbumSongEntry }> = [];
    for (const album of albums) {
      for (const entry of album.songs) {
        if (favoriteSet.has(entry.key)) {
          list.push({ album, entry });
        }
      }
    }
    return list;
  }, [albums, favoriteSet]);

  const tracklistRef = useRef<HTMLDivElement>(null);

  // Default to the latest unlocked album that isn't cleared yet (or Album 1)
  useEffect(() => {
    if (albums.length === 0) return;
    const stillExists = albums.some((a) => a.id === selectedAlbumId);
    if (stillExists) return;
    const activeAlbum =
      albums.find((a) => a.unlocked && !a.cleared) ??
      albums.filter((a) => a.unlocked).slice(-1)[0] ??
      albums[0];
    setSelectedAlbumId(activeAlbum.id);
  }, [albums, selectedAlbumId]);

  const selectedAlbum = albums.find((a) => a.id === selectedAlbumId) ?? albums[0] ?? null;
  const totalSongs = albums.reduce((sum, a) => sum + a.totalCount, 0);
  const totalCleared = albums.reduce((sum, a) => sum + a.completedCount, 0);
  const unlockedCount = albums.filter((a) => a.unlocked).length;

  // Authentic console keyboard browsing across the horizontal album ribbon
  useEffect(() => {
    if (albums.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const curIdx = albums.findIndex((a) => a.id === selectedAlbumId);
      if (curIdx < 0) return;
      e.preventDefault();
      const nextIdx =
        e.key === 'ArrowRight'
          ? Math.min(albums.length - 1, curIdx + 1)
          : Math.max(0, curIdx - 1);
      setSelectedAlbumId(albums[nextIdx].id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [albums, selectedAlbumId]);

  const bestScoreFor = (entry: AlbumSongEntry) => {
    let best: PlayRecord | null = null;
    for (const r of history) {
      const match =
        r.songId === entry.key ||
        (entry.blueprint && r.songId === entry.blueprint.id);
      if (match && (!best || r.score > best.score)) {
        best = r;
      }
    }
    return best;
  };

  const handleOpenEntry = async (album: AlbumSummary, entry: AlbumSongEntry) => {
    if (!album.unlocked || busyKey) return;
    setActionError(null);

    if (entry.blueprint) {
      onSelectSong(entry.blueprint);
      return;
    }

    if (!entry.driveTrack) return;

    const track = entry.driveTrack;
    setBusyKey(entry.key);
    setBusyProgress(0.05);
    setBusyStatus(`Downloading "${track.title}"`);

    try {
      const res = await fetch(
        `/api/drive/audio?id=${encodeURIComponent(track.id)}&ext=${encodeURIComponent(track.ext)}`
      );
      if (!res.ok) {
        let message = 'Could not download audio from Google Drive.';
        try {
          const data = (await res.json()) as { error?: string };
          if (data.error) message = data.error;
        } catch {
          // keep fallback message
        }
        throw new Error(message);
      }

      const blob = await res.blob();
      const mime = blob.type && blob.type.startsWith('audio/') ? blob.type : 'audio/mpeg';
      const file = new File([blob], track.name, { type: mime });

      const result = await analyzeLocalGuitarFile(
        file,
        0.68,
        (p) => {
          setBusyStatus(p.stage);
          setBusyProgress(p.progress);
        },
        'electric'
      );

      if (!result.blueprint.rawOnsets || result.blueprint.rawOnsets.length === 0) {
        setActionError(`No clear guitar or bass notes found in "${track.title}". Try a different track.`);
        return;
      }

      const blueprint: SongBlueprint = {
        ...result.blueprint,
        id: driveSongKey(track.id),
        title: track.title,
        artist: DEFAULT_ARTIST,
        driveFileId: track.id,
      };
      onSongAnalyzed(blueprint);
      onSelectSong(blueprint);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not prepare this track.');
    } finally {
      setBusyKey(null);
      setBusyStatus('');
      setBusyProgress(0);
    }
  };

  const nextUnplayed = selectedAlbum?.unlocked
    ? selectedAlbum.songs.find((s) => !s.completed) ?? null
    : null;
  const nextAlbum = selectedAlbum ? albums[selectedAlbum.index + 1] ?? null : null;
  const prevAlbum = selectedAlbum && selectedAlbum.index > 0 ? albums[selectedAlbum.index - 1] : null;
  const albumPct = selectedAlbum
    ? Math.round((selectedAlbum.completedCount / Math.max(1, selectedAlbum.totalCount)) * 100)
    : 0;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#07080C]">
      {/* Full-bleed cross-fading animated character stage backdrop */}
      <AnimatedCharacterBackdrop
        layers={albums.map((album) => ({
          id: album.id,
          src: album.heroUrl,
          active: selectedAlbum?.id === album.id,
          dimmed: !album.unlocked,
        }))}
        scrim="hero"
        intensity={selectedAlbum?.unlocked ? 'groove' : 'calm'}
      />

      {/* Scrollable full-viewport PS5 canvas (compact Android proportions) */}
      <div className="relative z-10 h-full android-scroll px-safe">
        <div className="page-scroll-pad mx-auto w-full max-w-[1440px] px-3.5 sm:px-6 space-y-4 sm:space-y-8">
          {/* Upper Horizontal Album Tile Ribbon */}
          {albums.length > 0 ? (
            <div className="flex items-center gap-2.5 sm:gap-3.5 overflow-x-auto pb-1.5 pt-1 -mx-3.5 px-3.5 sm:mx-0 sm:px-0 no-scrollbar snap-x snap-mandatory">
              {albums.map((album) => {
                const isSelected = selectedAlbum?.id === album.id;
                return (
                  <button
                    key={album.id}
                    type="button"
                    onClick={() => {
                      setSelectedAlbumId(album.id);
                      setTracklistMode('album');
                    }}
                    aria-label={`${album.title}${album.unlocked ? '' : ' (Locked)'}`}
                    className="stage-album-tile snap-start shrink-0 flex flex-col items-start gap-1.5 text-left group focus-visible:outline-none"
                  >
                    <div
                      className={`stage-album-art relative rounded-xl bg-[#13151B] transition-all duration-200 ${
                        isSelected
                          ? 'w-[62px] h-[62px] sm:w-[86px] sm:h-[86px] ring-2 ring-[#F59E0B] shadow-[0_12px_28px_rgba(245,158,11,0.28)] scale-[1.03]'
                          : 'w-[52px] h-[52px] sm:w-[72px] sm:h-[72px] ring-1 ring-white/[0.12] opacity-65 group-hover:opacity-95 group-hover:ring-[#F59E0B]/45'
                      }`}
                    >
                      <img
                        src={album.coverUrl}
                        alt={album.title}
                        referrerPolicy="no-referrer"
                        className={`w-full h-full object-cover ${
                          album.unlocked ? '' : 'grayscale opacity-40'
                        }`}
                      />
                      {!album.unlocked ? (
                        <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                          <Lock className="w-3.5 h-3.5 text-white/85" />
                        </div>
                      ) : album.cleared ? (
                        <div className="absolute top-1 right-1">
                          <span className="w-4 h-4 rounded-full bg-[#22C55E] text-[#07080C] flex items-center justify-center shadow">
                            <CheckCircle2 className="w-3 h-3" />
                          </span>
                        </div>
                      ) : null}
                    </div>
                    <span
                      className={`text-[10px] sm:text-xs font-medium whitespace-nowrap transition-colors ${
                        isSelected ? 'text-[#F4F5F7]' : 'text-white/45 group-hover:text-white/75'
                      }`}
                    >
                      {album.title}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {driveError ? (
            <div className="max-w-xl rounded-xl bg-[#2A1519]/85 backdrop-blur-md border border-[#EF4444]/35 px-3 py-2 text-[11px] text-[#FCA5A5]">
              {driveError}
            </div>
          ) : null}

          {actionError ? (
            <div className="max-w-xl rounded-xl bg-[#2A1519]/85 backdrop-blur-md border border-[#EF4444]/35 px-3 py-2 text-[11px] text-[#FCA5A5]">
              {actionError}
            </div>
          ) : null}

          {albums.length === 0 ? (
            <div className="min-h-[48dvh] flex flex-col items-center justify-center text-center gap-2.5">
              <Disc3 className="w-7 h-7 text-[#F59E0B] opacity-85" />
              <p className="text-xs text-white/75">
                {driveLoading ? 'Loading albums from Google Drive...' : 'No songs found yet.'}
              </p>
              <button
                type="button"
                disabled={driveLoading}
                onClick={onRefreshDrive}
                className="h-9 px-4 rounded-full bg-[#F4F5F7] text-[#07080C] text-xs font-semibold active:scale-95 transition-transform disabled:opacity-50"
              >
                Refresh Library
              </button>
            </div>
          ) : selectedAlbum ? (
            <>
              {/* Hero Stage (compact Android scale, asymmetric on desktop) */}
              <section
                key={selectedAlbum.id}
                className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-6 lg:gap-8 items-end min-h-[180px] sm:min-h-[240px] lg:min-h-[290px] animate-hero-reveal"
              >
                {/* Left Focal Zone: Title, Metadata & Primary Action */}
                <div className="md:col-span-7 space-y-2 sm:space-y-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-white/70 tabular-nums">
                    <span>
                      {selectedAlbum.cleared
                        ? 'Cleared'
                        : selectedAlbum.unlocked
                        ? 'Unlocked'
                        : 'Locked'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {selectedAlbum.completedCount} of {selectedAlbum.totalCount} played
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {unlockedCount}/{albums.length} unlocked
                    </span>
                  </div>

                  <h1 className="font-display text-4xl sm:text-6xl lg:text-7xl font-extrabold leading-[0.94] tracking-tight text-[#F4F5F7] text-balance">
                    {selectedAlbum.title}
                  </h1>

                  <p className="text-xs sm:text-sm text-white/75 max-w-lg leading-relaxed">
                    {selectedAlbum.cleared
                      ? nextAlbum
                        ? `Every track cleared. ${nextAlbum.title} is unlocked.`
                        : `Every song cleared (${totalCleared}/${totalSongs} total).`
                      : selectedAlbum.unlocked
                      ? nextAlbum
                        ? `Play all ${selectedAlbum.totalCount} songs to unlock ${nextAlbum.title}.`
                        : `Play all ${selectedAlbum.totalCount} songs to complete the final album.`
                      : `Finish ${prevAlbum?.title ?? 'the previous album'} (${prevAlbum?.completedCount ?? 0}/${prevAlbum?.totalCount ?? 12} cleared) to unlock.`}
                  </p>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {!selectedAlbum.unlocked && prevAlbum ? (
                      <button
                        type="button"
                        onClick={() => setSelectedAlbumId(prevAlbum.id)}
                        className="stage-btn-primary h-9 sm:h-10 px-4 sm:px-5 rounded-full bg-[#F59E0B] text-[#07080C] font-semibold text-xs sm:text-sm flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        Go to {prevAlbum.title}
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    ) : selectedAlbum.cleared && nextAlbum ? (
                      <button
                        type="button"
                        onClick={() => setSelectedAlbumId(nextAlbum.id)}
                        className="stage-btn-primary h-9 sm:h-10 px-4 sm:px-5 rounded-full bg-[#22C55E] text-[#07080C] font-semibold text-xs sm:text-sm flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        style={{ '--stage-accent': '#22C55E' } as CSSProperties}
                      >
                        Open {nextAlbum.title}
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    ) : nextUnplayed ? (
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleOpenEntry(selectedAlbum, nextUnplayed)}
                        className="stage-btn-primary h-9 sm:h-10 px-4 sm:px-5 rounded-full bg-[#F59E0B] text-[#07080C] font-semibold text-xs sm:text-sm flex items-center gap-1.5 disabled:opacity-55 whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        {busyKey === nextUnplayed.key
                          ? `Preparing ${Math.round(busyProgress * 100)}%`
                          : `Play Track ${nextUnplayed.trackNumber}`}
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() =>
                        tracklistRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                      }
                      className="stage-btn-secondary h-9 sm:h-10 px-3.5 sm:px-4 rounded-full bg-white/[0.11] hover:bg-white/[0.17] backdrop-blur-md text-[#F4F5F7] border border-white/[0.14] font-medium text-xs sm:text-sm flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <ListMusic className="w-3.5 h-3.5" />
                      Tracklist
                    </button>

                    <button
                      type="button"
                      disabled={driveLoading || Boolean(busyKey)}
                      onClick={onRefreshDrive}
                      aria-label="Refresh Drive library"
                      className="stage-btn-icon w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.15] backdrop-blur-md text-white/85 border border-white/[0.12] flex items-center justify-center disabled:opacity-40 shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${driveLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  {/* Inline progress readout if Play Next is currently analyzing a Drive track */}
                  {busyKey && nextUnplayed && busyKey === nextUnplayed.key ? (
                    <div className="max-w-sm space-y-1 pt-0.5">
                      <div className="flex justify-between text-[11px] text-white/80 tabular-nums">
                        <span className="truncate pr-2">{busyStatus}</span>
                        <span className="font-mono-num shrink-0">{Math.round(busyProgress * 100)}%</span>
                      </div>
                      <div className="h-1 rounded-full bg-white/15 overflow-hidden">
                        <div
                          className="h-full bg-[#F59E0B] transition-all duration-150"
                          style={{ width: `${Math.round(busyProgress * 100)}%` }}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Right Frosted Activity Card */}
                <div className="md:col-span-5">
                  <div className="stage-panel rounded-2xl bg-[#0B0C10]/62 backdrop-blur-xl border border-white/[0.11] p-3.5 sm:p-5 space-y-3">
                    <div className="flex items-end justify-between gap-3">
                      <div>
                        <p className="text-[11px] font-medium text-white/60">Progress</p>
                        <p className="font-display text-2xl sm:text-3xl font-extrabold text-[#F4F5F7] leading-none mt-0.5 tabular-nums">
                          {selectedAlbum.completedCount} / {selectedAlbum.totalCount}
                        </p>
                      </div>
                      <span className="font-mono-num text-xs font-semibold text-white/85">
                        {albumPct}%
                      </span>
                    </div>

                    <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          selectedAlbum.cleared ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'
                        }`}
                        style={{ width: `${albumPct}%` }}
                      />
                    </div>

                    <div className="pt-2.5 border-t border-white/[0.10]">
                      {nextUnplayed ? (
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleOpenEntry(selectedAlbum, nextUnplayed)}
                          className="w-full flex items-center justify-between gap-2.5 text-left group disabled:opacity-50"
                        >
                          <div className="min-w-0">
                            <p className="text-[10px] sm:text-[11px] text-white/60">
                              Up next · Track {nextUnplayed.trackNumber}
                            </p>
                            <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate mt-0.5 group-hover:text-white">
                              {nextUnplayed.title}
                            </p>
                          </div>
                          <span className="w-8 h-8 rounded-full bg-white/[0.12] group-hover:bg-white/[0.20] flex items-center justify-center text-[#F4F5F7] shrink-0 transition-colors">
                            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                          </span>
                        </button>
                      ) : selectedAlbum.cleared ? (
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="min-w-0">
                            <p className="text-[10px] sm:text-[11px] text-white/60">Milestone</p>
                            <p className="text-xs sm:text-sm font-semibold text-[#4ADE80] truncate mt-0.5">
                              {nextAlbum ? `${nextAlbum.title} unlocked` : 'All albums cleared'}
                            </p>
                          </div>
                          <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0" />
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="min-w-0">
                            <p className="text-[10px] sm:text-[11px] text-white/60">Requirement</p>
                            <p className="text-xs sm:text-sm font-medium text-white/80 truncate mt-0.5">
                              Complete {prevAlbum?.title ?? 'previous album'} to unlock
                            </p>
                          </div>
                          <Lock className="w-3.5 h-3.5 text-white/60 shrink-0" />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {/* Frosted Tracklist Panel */}
              <section
                ref={tracklistRef}
                className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08]"
              >
                <div className="px-3.5 sm:px-4 py-2.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <h2 className="font-display text-lg sm:text-xl font-bold text-[#F4F5F7] truncate">
                      {tracklistMode === 'favorites' ? 'Favorite Songs' : `${selectedAlbum.title} Tracklist`}
                    </h2>
                    <span className="text-[11px] text-white/60 tabular-nums shrink-0">
                      {tracklistMode === 'favorites'
                        ? `${favoriteEntries.length} saved`
                        : `${selectedAlbum.completedCount}/${selectedAlbum.totalCount} played`}
                    </span>
                  </div>

                  <div className="flex items-center bg-black/35 p-0.5 rounded-lg border border-white/[0.08] shrink-0">
                    <button
                      type="button"
                      onClick={() => setTracklistMode('album')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                        tracklistMode === 'album'
                          ? 'bg-white/[0.14] text-[#F4F5F7]'
                          : 'text-white/55 hover:text-white/85'
                      }`}
                    >
                      Album
                    </button>
                    <button
                      type="button"
                      onClick={() => setTracklistMode('favorites')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors tabular-nums ${
                        tracklistMode === 'favorites'
                          ? 'bg-[#F43F5E]/20 text-[#FDA4AF]'
                          : 'text-white/55 hover:text-white/85'
                      }`}
                    >
                      <Heart
                        className={`w-3 h-3 ${
                          favoriteEntries.length > 0 ? 'fill-[#F43F5E] text-[#F43F5E]' : ''
                        }`}
                      />
                      Favorites
                      {favoriteEntries.length > 0 ? ` (${favoriteEntries.length})` : ''}
                    </button>
                  </div>
                </div>

                {tracklistMode === 'favorites' && favoriteEntries.length === 0 ? (
                  <div className="px-4 py-10 text-center space-y-1.5">
                    <Heart className="w-6 h-6 text-white/25 mx-auto" />
                    <p className="text-xs font-medium text-white/70">No favorite songs yet</p>
                    <p className="text-[11px] text-white/45">
                      Tap the heart on any song to save it here.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {(tracklistMode === 'favorites'
                      ? favoriteEntries
                      : selectedAlbum.songs.map((entry) => ({ album: selectedAlbum, entry }))
                    ).map(({ album, entry }, idx) => {
                      const best = bestScoreFor(entry);
                      const isBusy = busyKey === entry.key;
                      const locked = !album.unlocked;
                      const isFav = favoriteSet.has(entry.key);
                      return (
                        <div
                          key={`${album.id}-${tracklistMode}-${entry.key}`}
                          style={{ '--row-i': idx } as CSSProperties}
                          className={`stage-row group flex items-center pr-2 sm:pr-2.5 ${
                            locked ? 'opacity-50' : ''
                          }`}
                        >
                          <button
                            type="button"
                            disabled={locked || Boolean(busyKey)}
                            onClick={() => void handleOpenEntry(album, entry)}
                            className={`relative z-10 flex-1 min-w-0 pl-3.5 sm:pl-4 pr-2 py-2.5 flex items-center gap-3 text-left min-h-[52px] ${
                              locked ? 'cursor-not-allowed' : ''
                            }`}
                          >
                            <div className="w-6 text-center shrink-0">
                              {locked ? (
                                <Lock className="w-3.5 h-3.5 text-white/45 mx-auto" />
                              ) : (
                                <>
                                  <span className="group-hover:hidden">
                                    {entry.completed ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] mx-auto" />
                                    ) : (
                                      <span className="font-mono-num text-[11px] text-white/50">
                                        {String(entry.trackNumber).padStart(2, '0')}
                                      </span>
                                    )}
                                  </span>
                                  <Play className="hidden group-hover:block w-3.5 h-3.5 text-[#F59E0B] fill-current mx-auto" />
                                </>
                              )}
                            </div>

                            <div className="min-w-0 flex-1 space-y-0.5">
                              <p className="text-[13px] sm:text-sm font-semibold text-[#F4F5F7] group-hover:text-white truncate transition-colors">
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
                                  {tracklistMode === 'favorites' ? `${album.title} · ` : ''}
                                  {entry.artist}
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
                              {locked ? (
                                <span className="text-[11px] text-white/40">Locked</span>
                              ) : best ? (
                                <>
                                  <div className="stage-grade-badge font-display text-lg font-bold text-[#F59E0B] leading-none">
                                    {best.grade}
                                  </div>
                                  <div className="text-[10px] text-white/60 font-mono-num mt-0.5">
                                    {best.accuracy}%
                                  </div>
                                </>
                              ) : entry.completed ? (
                                <span className="text-[11px] font-semibold text-[#4ADE80]">Cleared</span>
                              ) : entry.blueprint ? (
                                <span className="text-[11px] font-semibold text-[#F4F5F7] group-hover:text-[#FBBF24] transition-colors">Ready</span>
                              ) : (
                                <span className="text-[11px] font-medium text-white/65 group-hover:text-[#FBBF24] transition-colors">Play</span>
                              )}
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => onToggleFavorite(entry.key)}
                            aria-label={isFav ? `Remove ${entry.title} from favorites` : `Add ${entry.title} to favorites`}
                            aria-pressed={isFav}
                            className={`stage-btn-icon relative z-10 w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                              isFav
                                ? 'text-[#F43F5E] hover:bg-[#F43F5E]/15'
                                : 'text-white/40 hover:text-white/85 hover:bg-white/[0.08]'
                            }`}
                          >
                            <Heart key={isFav ? 'on' : 'off'} className={`w-4 h-4 ${isFav ? 'fill-current stage-heart-pop' : ''}`} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
