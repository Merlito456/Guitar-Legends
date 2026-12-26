import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Crown,
  Dices,
  Loader2,
  LogOut,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { AlbumSummary, Difficulty, LaneCount } from '../types/game';
import type { MultiplayerMode, MultiplayerSongRef } from '../types/multiplayer';
import type { MultiplayerController } from '../hooks/useMultiplayer';
import type { AuthController } from '../hooks/useAuth';
import { CHAR_BG_STAGE } from '../data/library';
import { AnimatedCharacterBackdrop } from './AnimatedCharacterBackdrop';
import { AuthFormCard } from './AuthModal';

interface MultiplayerViewProps {
  mp: MultiplayerController;
  auth: AuthController;
  onLogin: (username: string, password: string) => Promise<boolean>;
  onRegister: (params: {
    username: string;
    password: string;
    displayName: string;
    accentColor: string;
  }) => Promise<boolean>;
  onOpenAuth: () => void;
  playerName: string;
  accentColor: string;
  defaultDifficulty: Difficulty;
  defaultLanes: LaneCount;
  albums: AlbumSummary[];
  songPool: MultiplayerSongRef[];
  prepareStatus: string | null;
  prepareProgress: number;
  prepareError: string | null;
  onClearPrepareError: () => void;
}

const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard', 'expert'];

function formatElapsed(startedAt: number | null, nowMs: number): string {
  if (!startedAt) return '0:00';
  const totalSec = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MultiplayerView({
  mp,
  auth,
  onLogin,
  onRegister,
  onOpenAuth,
  accentColor,
  defaultDifficulty,
  defaultLanes,
  albums,
  songPool,
  prepareStatus,
  prepareProgress,
  prepareError,
  onClearPrepareError,
}: MultiplayerViewProps) {
  const [selectedMode, setSelectedMode] = useState<MultiplayerMode>('versus');
  const [difficulty, setDifficulty] = useState<Difficulty>(defaultDifficulty);
  const [botDifficulty, setBotDifficulty] = useState<Difficulty>('medium');
  const [lanes, setLanes] = useState<LaneCount>(defaultLanes);
  const [joinCode, setJoinCode] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [songQuery, setSongQuery] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!mp.searchingMode) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [mp.searchingMode]);

  const flatSongs = useMemo(() => {
    const q = songQuery.trim().toLowerCase();
    const list: Array<{ ref: MultiplayerSongRef; albumTitle: string; trackNumber: number }> = [];
    const seen = new Set<string>();
    for (const album of albums) {
      for (const entry of album.songs) {
        if (seen.has(entry.key)) continue;
        seen.add(entry.key);
        const ref: MultiplayerSongRef = {
          key: entry.key,
          title: entry.title,
          artist: entry.artist,
          source: entry.driveTrack ? 'drive' : 'studio',
          driveId: entry.driveTrack?.id,
          ext: entry.ext ?? entry.driveTrack?.ext,
        };
        if (q && !entry.title.toLowerCase().includes(q) && !album.title.toLowerCase().includes(q)) {
          continue;
        }
        list.push({ ref, albumTitle: album.title, trackNumber: entry.trackNumber });
      }
    }
    return list;
  }, [albums, songQuery]);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // clipboard blocked in some iframes
    }
  };

  const handlePickRandomSong = () => {
    if (songPool.length === 0) return;
    const drivePool = songPool.filter((s) => s.source === 'drive' && s.driveId);
    const pool = drivePool.length > 0 ? drivePool : songPool;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    if (picked) mp.setRoomSong(picked);
  };

  const pickRandomPlayableSong = (): MultiplayerSongRef | null => {
    const drivePool = songPool.filter((s) => s.source === 'drive' && s.driveId);
    const pool = drivePool.length > 0 ? drivePool : songPool;
    return pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : null;
  };

  const handleCreateRoom = () => {
    mp.createRoom({
      mode: selectedMode,
      difficulty,
      lanes,
      song: pickRandomPlayableSong(),
    });
  };

  const handleStartBotMatch = (modeOverride?: MultiplayerMode) => {
    const modeToUse = modeOverride ?? selectedMode;
    mp.startBotMatch({
      mode: modeToUse,
      difficulty,
      botDifficulty,
      lanes,
      song: pickRandomPlayableSong(),
    });
  };

  const activeError = mp.error || prepareError;
  const room = mp.room;
  const selfPlayer = room?.players.find((p) => p.id === mp.clientId) ?? null;
  const isHost = room ? room.hostId === mp.clientId : false;
  const activePlayers = room ? room.players.filter((p) => !p.left) : [];
  const hasOtherHumans = activePlayers.some((p) => !p.isBot && p.id !== mp.clientId);

  if (auth.loading) {
    return (
      <div className="relative h-full w-full overflow-hidden">
        <AnimatedCharacterBackdrop
          imageSrc={CHAR_BG_STAGE}
          scrim="list"
          accentColor={accentColor}
          intensity="calm"
        />
        <div className="relative z-10 h-full w-full flex items-center justify-center p-6">
          <div className="inline-flex items-center gap-2.5 text-sm text-white/75">
            <Loader2 className="w-4 h-4 animate-spin text-[#F59E0B]" />
            <span>Checking account session…</span>
          </div>
        </div>
      </div>
    );
  }

  if (!auth.user) {
    return (
      <div className="relative h-full w-full overflow-hidden">
        <AnimatedCharacterBackdrop
          imageSrc={CHAR_BG_STAGE}
          scrim="list"
          accentColor={accentColor}
          intensity="calm"
        />
        <div className="relative z-10 h-full w-full android-scroll page-scroll-pad px-3.5 sm:px-6 px-safe flex items-center justify-center">
          <div className="my-auto w-full flex justify-center">
            <AuthFormCard
              auth={auth}
              title="Enter Online Mode"
              subtitle="Log in or create an account to save your progress, search matches, and join private rooms."
              onLogin={onLogin}
              onRegister={onRegister}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden">
      <AnimatedCharacterBackdrop
        imageSrc={CHAR_BG_STAGE}
        scrim="list"
        accentColor={accentColor}
        intensity={mp.searchingMode || room?.status === 'preparing' ? 'groove' : 'calm'}
      />

      <div className="relative z-10 h-full w-full android-scroll page-scroll-pad px-3.5 sm:px-6 px-safe">
        <div className="mx-auto max-w-5xl space-y-5">
        {/* Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#F59E0B]">
              Live Arena
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#F4F5F7]">
              Online Multiplayer
            </h1>
            <p className="text-xs sm:text-sm text-white/60 mt-1">
              {mp.presence.onlineCount} online · {mp.presence.searchingVersus + mp.presence.searchingCoop}{' '}
              searching · {mp.presence.activeRooms} active{' '}
              {mp.presence.activeRooms === 1 ? 'room' : 'rooms'}
            </p>
          </div>

          {/* Verified Account Badge */}
          <button
            type="button"
            onClick={onOpenAuth}
            className="stage-panel rounded-2xl px-3.5 py-2 flex items-center gap-3 hover:bg-white/[0.08] transition-colors text-left"
          >
            <span
              className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold text-[#07080C] shrink-0"
              style={{ backgroundColor: auth.user.accentColor }}
            >
              {(auth.user.displayName || auth.user.username).slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#F4F5F7] truncate">{auth.user.displayName}</p>
              <p className="text-[10px] text-white/50 truncate">
                @{auth.user.username} · Edit profile
              </p>
            </div>
          </button>
        </div>

        {activeError ? (
          <div className="rounded-xl bg-[#2A1519]/90 border border-[#EF4444]/40 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-[#FCA5A5]">
            <span>{activeError}</span>
            <button
              type="button"
              onClick={() => {
                mp.clearError();
                onClearPrepareError();
              }}
              className="text-white/70 hover:text-white shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : null}

        {/* ROOM VIEW */}
        {room ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Room Header + Roster */}
            <div className="lg:col-span-7 stage-panel rounded-2xl p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#F59E0B]">
                    <span>{room.isMatchmade ? 'Quick Match' : 'Private Room'}</span>
                    <span className="text-white/30">·</span>
                    <span>{room.mode === 'coop' ? 'Co-op Band' : 'Versus Race'}</span>
                  </div>
                  <div className="flex items-center gap-2.5 mt-1">
                    <span className="font-mono-num text-3xl font-extrabold tracking-[0.14em] text-[#F4F5F7]">
                      {room.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(room.code)}
                      className="stage-btn-secondary h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-[11px] font-semibold text-white/80"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={mp.leaveRoom}
                  className="stage-btn-secondary h-9 px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold text-white/75 hover:text-[#FCA5A5]"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Leave
                </button>
              </div>

              {/* Selected Track Banner */}
              <div className="rounded-xl bg-black/35 border border-white/10 p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-[#F59E0B]/18 border border-[#F59E0B]/40 flex items-center justify-center shrink-0">
                    <Music2 className="w-5 h-5 text-[#FBBF24]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-white/45 font-semibold">
                      {room.isMatchmade ? 'Randomly Chosen Track' : 'Match Track'}
                    </p>
                    <p className="text-sm sm:text-base font-bold text-[#F4F5F7] truncate">
                      {room.song ? room.song.title : 'Pick a song'}
                    </p>
                    {room.song ? (
                      <p className="text-[11px] text-white/55 truncate">{room.song.artist}</p>
                    ) : null}
                  </div>
                </div>
                {isHost && room.status === 'lobby' ? (
                  <button
                    type="button"
                    onClick={handlePickRandomSong}
                    className="stage-btn-secondary h-9 px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold text-[#FBBF24] shrink-0"
                  >
                    <Dices className="w-3.5 h-3.5" />
                    Random
                  </button>
                ) : null}
              </div>

              {/* Host Mode Switch */}
              {isHost && room.status === 'lobby' ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => mp.setRoomMode('versus')}
                    className={`flex-1 h-9 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-colors ${
                      room.mode === 'versus'
                        ? 'bg-[#F59E0B]/20 border-[#F59E0B]/60 text-[#FBBF24]'
                        : 'bg-white/[0.04] border-white/10 text-white/60 hover:text-white'
                    }`}
                  >
                    <Swords className="w-3.5 h-3.5" />
                    Versus Race
                  </button>
                  <button
                    type="button"
                    onClick={() => mp.setRoomMode('coop')}
                    className={`flex-1 h-9 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-colors ${
                      room.mode === 'coop'
                        ? 'bg-[#F59E0B]/20 border-[#F59E0B]/60 text-[#FBBF24]'
                        : 'bg-white/[0.04] border-white/10 text-white/60 hover:text-white'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    Co-op Band
                  </button>
                </div>
              ) : null}

              {/* Player Roster */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/50">
                    Lineup ({activePlayers.length}/4)
                  </p>
                  {isHost && room.status === 'lobby' && activePlayers.length < 4 ? (
                    <button
                      type="button"
                      onClick={() => mp.addBot(botDifficulty)}
                      className="h-7 px-2.5 rounded-lg bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/40 text-[#FBBF24] text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Plus className="w-3 h-3" />
                      <Bot className="w-3 h-3" />
                      Add Bot
                    </button>
                  ) : null}
                </div>
                {activePlayers.map((p) => {
                  const isSelf = p.id === mp.clientId;
                  const canManageBot = Boolean(p.isBot && isHost && room.status === 'lobby');
                  const nextDiff =
                    DIFFICULTIES[(DIFFICULTIES.indexOf(p.difficulty) + 1) % DIFFICULTIES.length];
                  return (
                    <div
                      key={p.id}
                      className="stage-row rounded-xl bg-white/[0.04] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: p.accentColor }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-semibold text-[#F4F5F7] truncate">
                              {p.name}
                              {isSelf ? ' (You)' : ''}
                            </span>
                            {p.isBot ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]/90 shrink-0">
                                <Bot className="w-3 h-3" />
                                Bot
                              </span>
                            ) : null}
                            {p.isHost ? <Crown className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" /> : null}
                          </div>
                          <p className="text-[11px] text-white/50 capitalize">
                            {p.difficulty} · {p.lanes} lanes
                            {!p.connected && !p.isBot ? ' · reconnecting' : ''}
                          </p>
                        </div>
                      </div>

                      {canManageBot ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => mp.setBotDifficulty(p.id, nextDiff)}
                            title="Cycle bot difficulty"
                            className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-[11px] font-semibold capitalize text-white/85"
                          >
                            {p.difficulty}
                          </button>
                          <button
                            type="button"
                            onClick={() => mp.removeBot(p.id)}
                            aria-label={`Remove ${p.name}`}
                            className="h-7 w-7 rounded-lg bg-white/[0.04] hover:bg-[#EF4444]/20 border border-white/10 hover:border-[#EF4444]/40 text-white/60 hover:text-[#FCA5A5] flex items-center justify-center"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            room.status === 'preparing'
                              ? p.prepared || p.isBot
                                ? 'text-[#4ADE80]'
                                : 'text-[#FBBF24]'
                              : p.ready || p.isHost || p.isBot
                              ? 'text-[#4ADE80]'
                              : 'text-white/45'
                          }`}
                        >
                          {room.status === 'preparing'
                            ? p.prepared || p.isBot
                              ? 'Ready to play'
                              : 'Loading track...'
                            : p.isHost
                            ? 'Host'
                            : p.isBot
                            ? 'Bot Ready'
                            : p.ready
                            ? 'Ready'
                            : 'Waiting'}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Own Difficulty / Lanes in Lobby */}
              {room.status === 'lobby' && selfPlayer ? (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {DIFFICULTIES.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => {
                          setDifficulty(d);
                          mp.setRoomSettings(d, selfPlayer.lanes);
                        }}
                        className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold capitalize border transition-colors ${
                          selfPlayer.difficulty === d
                            ? 'bg-white/15 border-white/35 text-white'
                            : 'bg-white/[0.03] border-white/10 text-white/55 hover:text-white'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {([4, 5] as LaneCount[]).map((l) => (
                      <button
                        key={l}
                        type="button"
                        onClick={() => {
                          setLanes(l);
                          mp.setRoomSettings(selfPlayer.difficulty, l);
                        }}
                        className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                          selfPlayer.lanes === l
                            ? 'bg-white/15 border-white/35 text-white'
                            : 'bg-white/[0.03] border-white/10 text-white/55 hover:text-white'
                        }`}
                      >
                        {l} Lanes
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Preparing Progress Bar */}
              {room.status === 'preparing' ? (
                <div className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/35 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#FBBF24]">
                    <span className="inline-flex items-center gap-2 truncate">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      {selfPlayer?.prepared
                        ? hasOtherHumans
                          ? 'Waiting for other player to finish loading...'
                          : 'Starting match...'
                        : prepareStatus || 'Preparing track audio & chart...'}
                    </span>
                    <span className="font-mono-num shrink-0">
                      {selfPlayer?.prepared ? '100%' : `${Math.round(prepareProgress * 100)}%`}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-black/45 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#F59E0B] to-[#FEF08A] transition-[width] duration-200"
                      style={{
                        width: `${selfPlayer?.prepared ? 100 : Math.max(6, Math.round(prepareProgress * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              ) : room.status === 'lobby' ? (
                <div className="flex items-center gap-2.5 pt-1">
                  {isHost ? (
                    <button
                      type="button"
                      disabled={activePlayers.length < 2 || !room.song}
                      onClick={mp.startRoomMatch}
                      className="stage-btn-primary flex-1 h-11 rounded-xl inline-flex items-center justify-center gap-2 text-sm font-bold disabled:opacity-45"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      {activePlayers.length < 2 ? 'Add a Bot or Wait for Player' : 'Start Match'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => mp.toggleReady(!selfPlayer?.ready)}
                      className={`flex-1 h-11 rounded-xl inline-flex items-center justify-center gap-2 text-sm font-bold transition-colors ${
                        selfPlayer?.ready
                          ? 'stage-btn-secondary text-[#4ADE80] border-[#4ADE80]/40'
                          : 'stage-btn-primary'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                      {selfPlayer?.ready ? 'Ready — Tap to Unready' : 'Ready Up'}
                    </button>
                  )}
                </div>
              ) : null}
            </div>

            {/* Right: Host Song Picker */}
            <div className="lg:col-span-5 stage-panel rounded-2xl p-5 flex flex-col max-h-[520px]">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="font-display text-lg font-bold text-[#F4F5F7]">
                  {isHost && room.status === 'lobby' ? 'Choose Track' : 'Setlist'}
                </h2>
                <span className="text-[11px] text-white/50">{flatSongs.length} tracks</span>
              </div>

              <div className="relative mb-3">
                <Search className="w-3.5 h-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={songQuery}
                  onChange={(e) => setSongQuery(e.target.value)}
                  placeholder="Filter songs..."
                  className="w-full h-9 pl-8 pr-3 rounded-xl bg-black/40 border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#F59E0B]"
                />
              </div>

              <div className="flex-1 overflow-y-auto space-y-1 pr-1">
                {flatSongs.map(({ ref, albumTitle, trackNumber }) => {
                  const selected = room.song?.key === ref.key;
                  const canPick = isHost && room.status === 'lobby';
                  return (
                    <button
                      key={ref.key}
                      type="button"
                      disabled={!canPick}
                      onClick={() => canPick && mp.setRoomSong(ref)}
                      className={`w-full stage-row rounded-xl px-3 py-2 text-left flex items-center justify-between gap-2 border transition-colors ${
                        selected
                          ? 'bg-[#F59E0B]/18 border-[#F59E0B]/55 text-[#FBBF24]'
                          : 'bg-white/[0.02] border-transparent text-white/80 hover:bg-white/[0.06]'
                      } ${!canPick ? 'cursor-default opacity-80' : ''}`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{ref.title}</p>
                        <p className="text-[10px] text-white/45 truncate">
                          {albumTitle} · Track {trackNumber}
                        </p>
                      </div>
                      {selected ? (
                        <Check className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          /* LOBBY HOME VIEW (Search Match + Private Room + Leaderboard) */
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Search Match Card */}
              <div className="lg:col-span-7 stage-panel rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-extrabold text-[#F4F5F7]">
                      Search Match
                    </h2>
                    <p className="text-xs text-white/60 mt-0.5">
                      Match with another player online or jam instantly with a Bot on a random track.
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-xs font-mono-num font-bold text-[#FBBF24]">
                      {selectedMode === 'versus'
                        ? mp.presence.searchingVersus
                        : mp.presence.searchingCoop}{' '}
                      in queue
                    </span>
                  </div>
                </div>

                {/* Mode Toggle */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={Boolean(mp.searchingMode)}
                    onClick={() => setSelectedMode('versus')}
                    className={`h-11 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 border transition-colors ${
                      selectedMode === 'versus'
                        ? 'bg-[#F59E0B]/20 border-[#F59E0B]/60 text-[#FBBF24]'
                        : 'bg-white/[0.04] border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    <Swords className="w-4 h-4" />
                    Versus Race
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(mp.searchingMode)}
                    onClick={() => setSelectedMode('coop')}
                    className={`h-11 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 border transition-colors ${
                      selectedMode === 'coop'
                        ? 'bg-[#F59E0B]/20 border-[#F59E0B]/60 text-[#FBBF24]'
                        : 'bg-white/[0.04] border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    <Users className="w-4 h-4" />
                    Co-op Band
                  </button>
                </div>

                {/* Difficulty & Lanes */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {DIFFICULTIES.map((d) => (
                      <button
                        key={d}
                        type="button"
                        disabled={Boolean(mp.searchingMode)}
                        onClick={() => setDifficulty(d)}
                        className={`h-8 px-3 rounded-lg text-xs font-semibold capitalize border transition-colors ${
                          difficulty === d
                            ? 'bg-white/15 border-white/35 text-white'
                            : 'bg-white/[0.03] border-white/10 text-white/55 hover:text-white'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {([4, 5] as LaneCount[]).map((l) => (
                      <button
                        key={l}
                        type="button"
                        disabled={Boolean(mp.searchingMode)}
                        onClick={() => setLanes(l)}
                        className={`h-8 px-3 rounded-lg text-xs font-semibold border transition-colors ${
                          lanes === l
                            ? 'bg-white/15 border-white/35 text-white'
                            : 'bg-white/[0.03] border-white/10 text-white/55 hover:text-white'
                        }`}
                      >
                        {l} Lanes
                      </button>
                    ))}
                  </div>
                </div>

                {/* Bot Skill Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/25 border border-white/[0.08] px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/55">
                    <Bot className="w-3.5 h-3.5 text-[#FBBF24]" />
                    Bot Skill
                  </span>
                  <div className="flex items-center gap-1">
                    {DIFFICULTIES.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setBotDifficulty(d)}
                        className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold capitalize border transition-colors ${
                          botDifficulty === d
                            ? 'bg-[#F59E0B]/20 border-[#F59E0B]/55 text-[#FBBF24]'
                            : 'bg-white/[0.02] border-transparent text-white/50 hover:text-white/80'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                {mp.searchingMode ? (
                  <div className="space-y-3 pt-1">
                    <div className="rounded-xl bg-[#F59E0B]/12 border border-[#F59E0B]/40 px-4 py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Loader2 className="w-5 h-5 text-[#FBBF24] animate-spin shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#FBBF24]">
                            Searching for {mp.searchingMode === 'coop' ? 'Co-op' : 'Versus'} opponent...
                          </p>
                          <p className="text-[11px] text-white/60">
                            Wait for another player or jump in with a Bot right away.
                          </p>
                        </div>
                      </div>
                      <span className="font-mono-num text-sm font-bold text-[#F4F5F7] shrink-0">
                        {formatElapsed(mp.searchStartedAt, nowMs)}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleStartBotMatch(mp.searchingMode ?? selectedMode)}
                        className="stage-btn-primary h-11 rounded-xl inline-flex items-center justify-center gap-2 text-sm font-bold"
                      >
                        <Bot className="w-4 h-4" />
                        {mp.searchingMode === 'coop' ? 'Co-op with Bot' : 'Play vs Bot'}
                      </button>
                      <button
                        type="button"
                        onClick={mp.cancelSearch}
                        className="stage-btn-secondary h-11 rounded-xl text-sm font-semibold text-white/85"
                      >
                        Cancel Search
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={!mp.connected}
                      onClick={() =>
                        mp.searchMatch({
                          mode: selectedMode,
                          difficulty,
                          lanes,
                          songPool,
                        })
                      }
                      className="stage-btn-primary h-12 rounded-xl inline-flex items-center justify-center gap-2 text-sm sm:text-base font-extrabold disabled:opacity-50"
                    >
                      <Dices className="w-4.5 h-4.5" />
                      {mp.connected ? 'Search Match' : 'Connecting...'}
                    </button>
                    <button
                      type="button"
                      disabled={!mp.connected}
                      onClick={() => handleStartBotMatch()}
                      className="stage-btn-secondary h-12 rounded-xl inline-flex items-center justify-center gap-2 text-sm sm:text-base font-bold text-[#FBBF24] border-[#F59E0B]/40 hover:bg-[#F59E0B]/15 disabled:opacity-50"
                    >
                      <Bot className="w-4.5 h-4.5" />
                      {selectedMode === 'coop' ? 'Co-op with Bot' : 'Play vs Bot'}
                    </button>
                  </div>
                )}
              </div>

              {/* Private Room Card */}
              <div className="lg:col-span-5 stage-panel rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="font-display text-2xl font-extrabold text-[#F4F5F7]">
                    Private Room
                  </h2>
                  <p className="text-xs text-white/60">
                    Share a 5-letter room code with friends to pick songs and jam up to 4 players.
                  </p>
                </div>

                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={!mp.connected}
                    onClick={handleCreateRoom}
                    className="stage-btn-secondary w-full h-11 rounded-xl inline-flex items-center justify-center gap-2 text-sm font-bold text-[#F4F5F7] disabled:opacity-50"
                  >
                    <Users className="w-4 h-4 text-[#FBBF24]" />
                    Create Room
                  </button>

                  <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-white/35">
                    <span className="h-px flex-1 bg-white/10" />
                    <span>or join with code</span>
                    <span className="h-px flex-1 bg-white/10" />
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      mp.joinRoom({ code: joinCode, difficulty, lanes });
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={joinCode}
                      maxLength={5}
                      onChange={(e) =>
                        setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                      }
                      placeholder="CODE5"
                      className="flex-1 h-11 px-3 rounded-xl bg-black/45 border border-white/15 font-mono-num text-base font-bold tracking-[0.2em] uppercase text-center text-[#F4F5F7] focus:outline-none focus:border-[#F59E0B]"
                    />
                    <button
                      type="submit"
                      disabled={!mp.connected || joinCode.length < 4}
                      className="stage-btn-primary h-11 px-5 rounded-xl text-sm font-bold disabled:opacity-45"
                    >
                      Join
                    </button>
                  </form>
                </div>
              </div>
            </div>

            {/* Leaderboard & Recent Matches */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 stage-panel rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-[#FBBF24]" />
                    <h3 className="font-display text-lg font-bold text-[#F4F5F7]">Leaderboard</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => void mp.refreshLeaderboard()}
                    aria-label="Refresh leaderboard"
                    className="stage-btn-icon w-8 h-8 rounded-full flex items-center justify-center text-white/60 hover:text-white"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${mp.leaderboardLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                {mp.leaderboard.length === 0 ? (
                  <p className="text-xs text-white/45 py-6 text-center">
                    No multiplayer matches recorded yet. Finish a match to claim #1.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {mp.leaderboard.slice(0, 10).map((row, idx) => (
                      <div
                        key={row.name}
                        className="stage-row rounded-xl bg-white/[0.03] border border-white/[0.06] px-3 py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-5 font-mono-num font-bold text-white/45">
                            #{idx + 1}
                          </span>
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: row.accentColor }}
                          />
                          <span className="font-semibold text-[#F4F5F7] truncate">{row.name}</span>
                        </div>
                        <div className="flex items-center gap-3 font-mono-num shrink-0">
                          <span className="text-[#FBBF24]">{row.wins}W</span>
                          <span className="text-white/60">{row.bestScore.toLocaleString()}</span>
                          <span className="text-white/45 hidden sm:inline">{row.avgAccuracy}%</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 stage-panel rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-lg font-bold text-[#F4F5F7]">Recent Matches</h3>
                {mp.recentMatches.length === 0 ? (
                  <p className="text-xs text-white/45 py-6 text-center">
                    Completed Versus and Co-op matches will appear here.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {mp.recentMatches.slice(0, 8).map((m) => (
                      <div
                        key={m.id}
                        className="stage-row rounded-xl bg-white/[0.03] border border-white/[0.06] px-3 py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#F4F5F7] truncate">{m.songTitle}</p>
                          <p className="text-[10px] text-white/50 truncate">
                            {m.mode === 'coop' ? 'Co-op Band' : 'Versus'} ·{' '}
                            {m.players.map((p) => (p.isBot ? `${p.name} (Bot)` : p.name)).join(' vs ')}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-semibold text-[#FBBF24]">{m.winnerName}</p>
                          <p className="text-[10px] font-mono-num text-white/45">
                            {m.totalScore.toLocaleString()} pts
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
