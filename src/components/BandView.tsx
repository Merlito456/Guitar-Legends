import { useMemo, useState, type ComponentType, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Crown,
  Disc3,
  Flame,
  Guitar,
  Heart,
  Lock,
  Music2,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  AlbumSongEntry,
  AlbumSummary,
  BandEmblem,
  BandProfile,
  PlayRecord,
  SongBlueprint,
} from '../types/game';
import { CHAR_BG_BAND } from '../data/library';
import { driveSongKey } from '../utils/albums';
import { prepareEntryBlueprint } from '../utils/prepareEntry';
import { AnimatedCharacterBackdrop } from './AnimatedCharacterBackdrop';

interface BandViewProps {
  band: BandProfile | null;
  albums: AlbumSummary[];
  history: PlayRecord[];
  playedSongIds: ReadonlySet<string>;
  favoriteSongIds: string[];
  onSaveBand: (band: BandProfile) => void;
  onDeleteBand: () => void;
  onToggleFavorite: (key: string) => void;
  onMoveFavorite: (key: string, dir: -1 | 1) => void;
  onSongAnalyzed: (song: SongBlueprint) => void;
  onSelectSong: (song: SongBlueprint) => void;
  onBrowseSongs: (tab: 'play' | 'master') => void;
}

const GENRES = [
  'Classic Rock',
  'Hard Rock',
  'Metal',
  'Alt Rock',
  'Indie',
  'Punk',
  'Blues',
  'Pop Rock',
];

const ACCENT_COLORS = [
  { id: '#F59E0B', label: 'Amber' },
  { id: '#F43F5E', label: 'Rose' },
  { id: '#22C55E', label: 'Emerald' },
  { id: '#3B82F6', label: 'Cobalt' },
  { id: '#A855F7', label: 'Violet' },
  { id: '#EC4899', label: 'Magenta' },
];

const EMBLEMS: Array<{
  id: BandEmblem;
  label: string;
  Icon: ComponentType<{ className?: string }>;
}> = [
  { id: 'guitar', label: 'Guitar', Icon: Guitar },
  { id: 'flame', label: 'Flame', Icon: Flame },
  { id: 'zap', label: 'Lightning', Icon: Zap },
  { id: 'crown', label: 'Crown', Icon: Crown },
  { id: 'music', label: 'Notes', Icon: Music2 },
  { id: 'disc', label: 'Vinyl', Icon: Disc3 },
];

function getEmblemIcon(id: BandEmblem): ComponentType<{ className?: string }> {
  return EMBLEMS.find((e) => e.id === id)?.Icon ?? Guitar;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatFormedDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    year: 'numeric',
  });
}

interface SetlistItem {
  album: AlbumSummary;
  entry: AlbumSongEntry;
  best: PlayRecord | null;
  plays: number;
  isPlayed: boolean;
  canLaunch: boolean;
}

export function BandView({
  band,
  albums,
  history,
  playedSongIds,
  favoriteSongIds,
  onSaveBand,
  onDeleteBand,
  onToggleFavorite,
  onMoveFavorite,
  onSongAnalyzed,
  onSelectSong,
  onBrowseSongs,
}: BandViewProps) {
  const [editing, setEditing] = useState(false);
  const [confirmDisband, setConfirmDisband] = useState(false);

  // Form state for create / edit
  const [name, setName] = useState(band?.name ?? '');
  const [tagline, setTagline] = useState(band?.tagline ?? '');
  const [genre, setGenre] = useState(band?.genre ?? GENRES[0]);
  const [accentColor, setAccentColor] = useState(band?.accentColor ?? ACCENT_COLORS[0].id);
  const [emblem, setEmblem] = useState<BandEmblem>(band?.emblem ?? 'guitar');
  const [formError, setFormError] = useState<string | null>(null);

  // Song preparation state
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [busyStatus, setBusyStatus] = useState('');
  const [busyProgress, setBusyProgress] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);

  const openEditor = () => {
    setName(band?.name ?? '');
    setTagline(band?.tagline ?? '');
    setGenre(band?.genre ?? GENRES[0]);
    setAccentColor(band?.accentColor ?? ACCENT_COLORS[0].id);
    setEmblem(band?.emblem ?? 'guitar');
    setFormError(null);
    setConfirmDisband(false);
    setEditing(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setFormError('Enter a name for your band.');
      return;
    }
    setFormError(null);
    onSaveBand({
      name: cleanName.slice(0, 36),
      tagline: tagline.trim().slice(0, 60),
      genre,
      accentColor,
      emblem,
      formedAt: band?.formedAt ?? Date.now(),
    });
    setEditing(false);
  };

  // Preserve exact favoriteSongIds ordering as the band's setlist order
  const setlistItems = useMemo<SetlistItem[]>(() => {
    const entryMap = new Map<string, { album: AlbumSummary; entry: AlbumSongEntry }>();
    for (const album of albums) {
      for (const entry of album.songs) {
        entryMap.set(entry.key, { album, entry });
      }
    }

    const items: SetlistItem[] = [];
    for (const key of favoriteSongIds) {
      const found = entryMap.get(key);
      if (!found) continue;
      const { album, entry } = found;
      const isPlayed =
        entry.completed ||
        playedSongIds.has(entry.key) ||
        Boolean(entry.blueprint && playedSongIds.has(entry.blueprint.id)) ||
        Boolean(entry.driveTrack && playedSongIds.has(driveSongKey(entry.driveTrack.id)));

      let best: PlayRecord | null = null;
      let plays = 0;
      for (const r of history) {
        const match =
          r.songId === entry.key ||
          (entry.blueprint && r.songId === entry.blueprint.id) ||
          (entry.driveTrack && r.songId === driveSongKey(entry.driveTrack.id));
        if (!match) continue;
        plays += 1;
        if (!best || r.score > best.score) best = r;
      }

      items.push({
        album,
        entry,
        best,
        plays,
        isPlayed,
        canLaunch: album.unlocked || isPlayed,
      });
    }
    return items;
  }, [albums, favoriteSongIds, playedSongIds, history]);

  const handleOpenItem = async (item: SetlistItem) => {
    if (!item.canLaunch || busyKey) return;
    setActionError(null);

    if (item.entry.blueprint) {
      onSelectSong(item.entry.blueprint);
      return;
    }

    setBusyKey(item.entry.key);
    setBusyStatus('Preparing song...');
    setBusyProgress(0.05);

    try {
      const bp = await prepareEntryBlueprint(item.entry, (p) => {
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
      setActionError(err instanceof Error ? err.message : 'Could not prepare this song.');
    } finally {
      setBusyKey(null);
      setBusyStatus('');
      setBusyProgress(0);
    }
  };

  const clearedCount = setlistItems.filter((i) => i.entry.completed).length;
  const totalSetlistPlays = setlistItems.reduce((sum, i) => sum + i.plays, 0);
  const nextPlayable =
    setlistItems.find((i) => i.canLaunch && !i.entry.completed) ??
    setlistItems.find((i) => i.canLaunch) ??
    null;

  const showForm = !band || editing;
  const ActiveEmblemIcon = getEmblemIcon(band?.emblem ?? emblem);
  const PreviewEmblemIcon = getEmblemIcon(emblem);
  const stageAccent = band?.accentColor ?? accentColor;

  return (
    <div
      style={{ '--stage-accent': stageAccent } as CSSProperties}
      className="relative h-full w-full overflow-hidden bg-[#07080C]"
    >
      {/* Dynamic animated band stage backdrop tinted with the band's chosen stage color */}
      <AnimatedCharacterBackdrop
        imageSrc={CHAR_BG_BAND}
        accentColor={stageAccent}
        scrim="list"
        intensity={showForm ? 'calm' : 'groove'}
      />

      <div className="relative z-10 h-full android-scroll px-safe">
        <div className="page-scroll-pad mx-auto w-full max-w-[1440px] px-3.5 sm:px-6 space-y-5 sm:space-y-6">
          {showForm ? (
            <div className="stage-panel max-w-xl mx-auto rounded-2xl bg-[#0B0C10]/84 backdrop-blur-xl border border-white/[0.1] p-5 sm:p-7 space-y-5 shadow-[0_20px_50px_rgba(0,0,0,0.55)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className="w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 border transition-colors"
                    style={{
                      backgroundColor: `${accentColor}22`,
                      borderColor: `${accentColor}66`,
                      color: accentColor,
                    }}
                  >
                    <PreviewEmblemIcon className="w-7 h-7" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-white/55">
                      {band ? 'Edit Band' : 'Form Your Band'}
                    </p>
                    <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#F4F5F7] truncate leading-tight">
                      {name.trim() || 'Your Band Name'}
                    </h1>
                    <p className="text-xs text-white/55 truncate mt-0.5">
                      {tagline.trim() || `${genre} · ${setlistItems.length} favorite ${setlistItems.length === 1 ? 'song' : 'songs'}`}
                    </p>
                  </div>
                </div>
                {band ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setConfirmDisband(false);
                    }}
                    aria-label="Cancel editing"
                    className="stage-btn-icon w-9 h-9 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/[0.08] shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : null}
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="band-name" className="block text-xs font-medium text-white/80">
                    Band name
                  </label>
                  <input
                    id="band-name"
                    type="text"
                    maxLength={36}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="e.g., Midnight Overdrive"
                    className="w-full h-10 px-3.5 rounded-xl bg-white/[0.07] border border-white/[0.12] text-sm text-[#F4F5F7] placeholder:text-white/35 focus:outline-none focus:border-[#F59E0B]/70"
                  />
                  {formError ? (
                    <p className="text-[11px] text-[#FCA5A5]">{formError}</p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="band-tagline" className="block text-xs font-medium text-white/80">
                    Tagline <span className="text-white/40">(optional)</span>
                  </label>
                  <input
                    id="band-tagline"
                    type="text"
                    maxLength={60}
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    placeholder="e.g., Loud riffs, late nights"
                    className="w-full h-10 px-3.5 rounded-xl bg-white/[0.07] border border-white/[0.12] text-sm text-[#F4F5F7] placeholder:text-white/35 focus:outline-none focus:border-[#F59E0B]/70"
                  />
                </div>

                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-white/80">Genre</p>
                  <div className="flex flex-wrap gap-1.5">
                    {GENRES.map((g) => {
                      const active = genre === g;
                      return (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setGenre(g)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                            active
                              ? 'text-[#07080C] border-transparent font-semibold'
                              : 'bg-white/[0.05] border-white/[0.08] text-white/70 hover:text-white hover:bg-white/[0.1]'
                          }`}
                          style={active ? { backgroundColor: accentColor } : undefined}
                        >
                          {g}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-white/80">Emblem</p>
                    <div className="grid grid-cols-6 gap-1.5">
                      {EMBLEMS.map(({ id, label, Icon }) => {
                        const active = emblem === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setEmblem(id)}
                            aria-label={label}
                            aria-pressed={active}
                            className={`h-10 rounded-xl flex items-center justify-center border transition-colors ${
                              active
                                ? 'bg-white/[0.16] border-white/60 text-[#F4F5F7]'
                                : 'bg-white/[0.05] border-white/[0.08] text-white/55 hover:text-white'
                            }`}
                            style={active ? { color: accentColor, borderColor: accentColor } : undefined}
                          >
                            <Icon className="w-4 h-4" />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-white/80">Stage color</p>
                    <div className="grid grid-cols-6 gap-1.5">
                      {ACCENT_COLORS.map((c) => {
                        const active = accentColor === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setAccentColor(c.id)}
                            aria-label={c.label}
                            aria-pressed={active}
                            className={`h-10 rounded-xl flex items-center justify-center border transition-transform active:scale-95 ${
                              active ? 'border-white ring-1 ring-white/70' : 'border-white/[0.12]'
                            }`}
                            style={{ backgroundColor: c.id }}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>

                <p className="text-[11px] text-white/55 bg-white/[0.04] border border-white/[0.07] rounded-xl px-3 py-2 flex items-center gap-2">
                  <Heart className="w-3.5 h-3.5 text-[#F43F5E] fill-[#F43F5E] shrink-0" />
                  <span>
                    Your band&apos;s setlist automatically pulls from your favorite songs ({favoriteSongIds.length} saved right now).
                  </span>
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {band ? (
                    confirmDisband ? (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[#FCA5A5]">Disband?</span>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteBand();
                            setEditing(false);
                            setConfirmDisband(false);
                          }}
                          className="h-9 px-3 rounded-lg bg-[#EF4444] hover:bg-[#F87171] text-white text-xs font-semibold"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDisband(false)}
                          className="h-9 px-2.5 rounded-lg bg-white/[0.08] text-white/80 text-xs"
                        >
                          Keep
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDisband(true)}
                        className="h-9 px-3 rounded-lg text-xs text-[#FCA5A5]/85 hover:text-[#FCA5A5] hover:bg-[#EF4444]/12 inline-flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Disband
                      </button>
                    )
                  ) : (
                    <span />
                  )}

                  <button
                    type="submit"
                    className="stage-btn-primary h-10 px-5 rounded-full text-[#07080C] font-semibold text-sm"
                    style={{ backgroundColor: accentColor }}
                  >
                    {band ? 'Save Band' : 'Create Band'}
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <>
              {/* Band Hero Header */}
              <section className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.09] p-4 sm:p-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start sm:items-center gap-4 min-w-0">
                    <div
                      className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl flex items-center justify-center shrink-0 border shadow-[0_12px_30px_rgba(0,0,0,0.45)]"
                      style={{
                        backgroundColor: `${band.accentColor}22`,
                        borderColor: `${band.accentColor}66`,
                        color: band.accentColor,
                      }}
                    >
                      <ActiveEmblemIcon className="w-8 h-8 sm:w-10 sm:h-10" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-white/60 tabular-nums">
                        <span style={{ color: band.accentColor }} className="font-semibold">
                          {band.genre}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Formed {formatFormedDate(band.formedAt)}</span>
                      </div>
                      <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-[#F4F5F7] leading-none truncate">
                        {band.name}
                      </h1>
                      {band.tagline ? (
                        <p className="text-xs sm:text-sm text-white/65 truncate">{band.tagline}</p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {nextPlayable ? (
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleOpenItem(nextPlayable)}
                        className="stage-btn-primary h-9 sm:h-10 px-4 sm:px-5 rounded-full text-[#07080C] font-semibold text-xs sm:text-sm inline-flex items-center gap-1.5 disabled:opacity-50"
                        style={{ backgroundColor: band.accentColor }}
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        {busyKey === nextPlayable.entry.key
                          ? `Preparing ${Math.round(busyProgress * 100)}%`
                          : 'Play Setlist'}
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => onBrowseSongs('master')}
                      className="stage-btn-secondary h-9 sm:h-10 px-3.5 rounded-full bg-white/[0.1] hover:bg-white/[0.17] border border-white/[0.12] text-[#F4F5F7] text-xs sm:text-sm font-medium inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Songs
                    </button>

                    <button
                      type="button"
                      onClick={openEditor}
                      aria-label="Edit band"
                      className="stage-btn-icon w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] text-white/85 flex items-center justify-center"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Compact Band Stats */}
                <div className="grid grid-cols-3 gap-3 mt-4 pt-4 border-t border-white/[0.08]">
                  <div>
                    <p className="text-[10px] sm:text-[11px] text-white/50">Setlist Songs</p>
                    <p className="font-display text-xl sm:text-2xl font-bold text-[#F4F5F7] tabular-nums">
                      {setlistItems.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] sm:text-[11px] text-white/50">Cleared</p>
                    <p className="font-display text-xl sm:text-2xl font-bold text-[#4ADE80] tabular-nums">
                      {clearedCount} / {setlistItems.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] sm:text-[11px] text-white/50">Setlist Plays</p>
                    <p className="font-display text-xl sm:text-2xl font-bold text-[#F4F5F7] tabular-nums">
                      {totalSetlistPlays}
                    </p>
                  </div>
                </div>
              </section>

              {actionError ? (
                <div className="max-w-xl rounded-xl bg-[#2A1519]/85 backdrop-blur-md border border-[#EF4444]/35 px-3 py-2 text-[11px] text-[#FCA5A5]">
                  {actionError}
                </div>
              ) : null}

              {/* Band Setlist Panel (Favorite Songs) */}
              <section className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08]">
                <div className="px-3.5 sm:px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Heart className="w-4 h-4 text-[#F43F5E] fill-[#F43F5E] shrink-0" />
                    <h2 className="font-display text-lg sm:text-xl font-bold text-[#F4F5F7] truncate">
                      {band.name} Setlist
                    </h2>
                  </div>
                  <span className="text-[11px] text-white/55 tabular-nums shrink-0">
                    Favorite songs · {setlistItems.length}
                  </span>
                </div>

                {setlistItems.length === 0 ? (
                  <div className="px-6 py-12 text-center space-y-3">
                    <Heart className="w-7 h-7 text-white/25 mx-auto" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[#F4F5F7]">Your setlist is empty</p>
                      <p className="text-xs text-white/55 max-w-sm mx-auto">
                        Tap the heart button on any song in Albums, Songs, or Master List to add it to {band.name}&apos;s setlist.
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => onBrowseSongs('play')}
                        className="stage-btn-primary h-9 px-4 rounded-full text-[#07080C] text-xs font-semibold"
                        style={{ backgroundColor: band.accentColor }}
                      >
                        Browse Albums
                      </button>
                      <button
                        type="button"
                        onClick={() => onBrowseSongs('master')}
                        className="stage-btn-secondary h-9 px-4 rounded-full bg-white/[0.1] border border-white/[0.12] text-[#F4F5F7] text-xs font-medium"
                      >
                        Open Master List
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {setlistItems.map((item, idx) => {
                      const { album, entry, best, canLaunch } = item;
                      const isBusy = busyKey === entry.key;
                      return (
                        <div
                          key={entry.key}
                          style={{ '--row-i': idx } as CSSProperties}
                          className={`stage-row group flex items-center pr-2 sm:pr-2.5 ${
                            canLaunch ? '' : 'opacity-55'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={!canLaunch || Boolean(busyKey)}
                            onClick={() => void handleOpenItem(item)}
                            className={`relative z-10 flex-1 min-w-0 pl-3.5 sm:pl-4 pr-2 py-2.5 flex items-center gap-3 text-left min-h-[56px] ${
                              canLaunch ? '' : 'cursor-not-allowed'
                            }`}
                          >
                            <div className="w-6 text-center shrink-0">
                              {!canLaunch ? (
                                <Lock className="w-3.5 h-3.5 text-white/45 mx-auto" />
                              ) : (
                                <>
                                  <span className="group-hover:hidden flex items-center justify-center">
                                    {entry.completed ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] mx-auto" />
                                    ) : (
                                      <span className="font-mono-num text-[11px] text-white/55">
                                        {String(idx + 1).padStart(2, '0')}
                                      </span>
                                    )}
                                  </span>
                                  <Play
                                    className="hidden group-hover:inline-block w-3.5 h-3.5 fill-current mx-auto"
                                    style={{ color: band.accentColor }}
                                  />
                                </>
                              )}
                            </div>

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
                              <p className="text-[13px] sm:text-sm font-semibold text-[#F4F5F7] group-hover:text-white transition-colors truncate">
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
                              {!canLaunch ? (
                                <span className="text-[11px] text-white/40">Locked</span>
                              ) : best ? (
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
                                <span className="text-[11px] font-medium text-white/65">Play</span>
                              )}
                            </div>
                          </button>

                          {setlistItems.length > 1 ? (
                            <div className="relative z-10 flex flex-col shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => onMoveFavorite(entry.key, -1)}
                                aria-label={`Move ${entry.title} up in setlist`}
                                className="w-7 h-5 flex items-center justify-center text-white/40 hover:text-white active:scale-90 transition-all disabled:opacity-20"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === setlistItems.length - 1}
                                onClick={() => onMoveFavorite(entry.key, 1)}
                                aria-label={`Move ${entry.title} down in setlist`}
                                className="w-7 h-5 flex items-center justify-center text-white/40 hover:text-white active:scale-90 transition-all disabled:opacity-20"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </div>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => onToggleFavorite(entry.key)}
                            aria-label={`Remove ${entry.title} from band setlist`}
                            aria-pressed={true}
                            className="stage-btn-icon relative z-10 w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-[#F43F5E] hover:bg-[#F43F5E]/15"
                          >
                            <Heart className="w-4 h-4 fill-current stage-heart-pop" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
