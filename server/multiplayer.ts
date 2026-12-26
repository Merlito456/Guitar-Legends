import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import type { AuthService, AccountPublic } from './auth.ts';

export type MpDifficulty = 'easy' | 'medium' | 'hard' | 'expert';
export type MpLaneCount = 4 | 5;
export type MpMode = 'versus' | 'coop';
export type MpGrade = 'S+' | 'S' | 'A' | 'B' | 'C' | 'D' | 'F';
export type MpRoomStatus = 'lobby' | 'preparing' | 'countdown' | 'playing' | 'ended';

export interface MpSongRef {
  key: string;
  title: string;
  artist: string;
  source: 'drive' | 'studio';
  driveId?: string;
  ext?: string;
}

export interface MpPlayer {
  id: string;
  name: string;
  accentColor: string;
  isHost: boolean;
  ready: boolean;
  prepared: boolean;
  connected: boolean;
  difficulty: MpDifficulty;
  lanes: MpLaneCount;
  score: number;
  combo: number;
  maxCombo: number;
  accuracy: number;
  rockMeter: number;
  progressPct: number;
  grade: MpGrade;
  finished: boolean;
  failed: boolean;
  left?: boolean;
  isBot?: boolean;
}

export interface MpRoom {
  code: string;
  mode: MpMode;
  isMatchmade: boolean;
  status: MpRoomStatus;
  song: MpSongRef | null;
  startAtMs: number | null;
  hostId: string;
  players: MpPlayer[];
  createdAt: number;
  winnerIds: string[];
  matchSaved?: boolean;
}

export interface MpMatchRecord {
  id: string;
  roomCode: string;
  mode: MpMode;
  isMatchmade: boolean;
  songKey: string;
  songTitle: string;
  playedAt: number;
  totalScore: number;
  winnerName: string;
  players: Array<{
    id: string;
    name: string;
    accentColor: string;
    difficulty: MpDifficulty;
    lanes: MpLaneCount;
    score: number;
    accuracy: number;
    maxCombo: number;
    grade: MpGrade;
    failed: boolean;
    isBot?: boolean;
  }>;
}

export interface MpLeaderboardRow {
  name: string;
  accentColor: string;
  matches: number;
  wins: number;
  bestScore: number;
  avgAccuracy: number;
}

interface ClientSession {
  ws: WebSocket;
  clientId: string;
  name: string;
  accentColor: string;
  roomCode: string | null;
  lastPongAt: number;
  authenticatedUser: AccountPublic | null;
}

interface QueueEntry {
  clientId: string;
  name: string;
  accentColor: string;
  mode: MpMode;
  difficulty: MpDifficulty;
  lanes: MpLaneCount;
  songPool: MpSongRef[];
  joinedAt: number;
}

interface SongMeta {
  durationSec: number;
  bpm: number;
  totalNotes: number;
}

interface BotSimState {
  notesProcessed: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  overdrive: number;
  overdriveActive: boolean;
  overdriveRemainingSec: number;
  lastTickMs: number;
  elapsedSec: number;
  totalNotes: number;
}

interface InternalRoom extends MpRoom {
  prepareTimer: NodeJS.Timeout | null;
  countdownTimer: NodeJS.Timeout | null;
  botTimer: NodeJS.Timeout | null;
  botStates: Map<string, BotSimState>;
  songMeta: SongMeta;
  cleanupTimers: Map<string, NodeJS.Timeout>;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ROOM_PLAYERS = 4;
const MAX_SAVED_MATCHES = 100;
const COUNTDOWN_LEAD_MS = 4500;
const PREPARE_TIMEOUT_MS = 28000;
const DISCONNECT_GRACE_MS = 25000;
const BOT_TICK_MS = 500;
const ALLOWED_COLORS = new Set(['#F59E0B', '#F43F5E', '#22C55E', '#3B82F6', '#A855F7', '#EC4899']);
const COLOR_LIST = ['#3B82F6', '#22C55E', '#F43F5E', '#A855F7', '#EC4899', '#F59E0B'];
const BOT_NAMES = ['AmpBot', 'RiffRunner', 'FretAI', 'SoloCircuit', 'ShredCore', 'VoltString'];
const VALID_DIFFS = new Set<MpDifficulty>(['easy', 'medium', 'hard', 'expert']);
const VALID_GRADES = new Set<MpGrade>(['S+', 'S', 'A', 'B', 'C', 'D', 'F']);

const BOT_PROFILES: Record<
  MpDifficulty,
  { pPerf: number; pGreat: number; pGood: number; notesPerSecBase: number; usesOverdrive: boolean }
> = {
  easy: { pPerf: 0.45, pGreat: 0.32, pGood: 0.13, notesPerSecBase: 1.45, usesOverdrive: false },
  medium: { pPerf: 0.60, pGreat: 0.26, pGood: 0.08, notesPerSecBase: 2.15, usesOverdrive: true },
  hard: { pPerf: 0.74, pGreat: 0.19, pGood: 0.04, notesPerSecBase: 2.95, usesOverdrive: true },
  expert: { pPerf: 0.86, pGreat: 0.11, pGood: 0.02, notesPerSecBase: 3.75, usesOverdrive: true },
};

const DEFAULT_SONG_META: SongMeta = {
  durationSec: 180,
  bpm: 120,
  totalNotes: 400,
};

const CACHE_FILE = path.resolve(process.cwd(), '.cache', 'multiplayer-matches.json');

function sanitizeName(input: unknown, fallback = 'Guitarist'): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 24);
  return cleaned || fallback;
}

function sanitizeColor(input: unknown): string {
  if (typeof input === 'string' && ALLOWED_COLORS.has(input.toUpperCase())) {
    return input.toUpperCase();
  }
  return '#F59E0B';
}

function sanitizeDifficulty(input: unknown): MpDifficulty {
  if (typeof input === 'string' && VALID_DIFFS.has(input as MpDifficulty)) {
    return input as MpDifficulty;
  }
  return 'medium';
}

function sanitizeLanes(input: unknown): MpLaneCount {
  return Number(input) === 5 ? 5 : 4;
}

function sanitizeMode(input: unknown): MpMode {
  return input === 'coop' ? 'coop' : 'versus';
}

function sanitizeSongRef(input: unknown): MpSongRef | null {
  if (!input || typeof input !== 'object') return null;
  const r = input as Record<string, unknown>;
  const key = typeof r.key === 'string' ? r.key.trim().slice(0, 120) : '';
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, 120) : '';
  if (!key || !title) return null;
  const source: 'drive' | 'studio' = r.source === 'studio' ? 'studio' : 'drive';
  const driveId = typeof r.driveId === 'string' && /^[a-zA-Z0-9_-]{15,80}$/.test(r.driveId)
    ? r.driveId
    : undefined;
  const ext = typeof r.ext === 'string' ? r.ext.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8) : undefined;
  return {
    key,
    title,
    artist: 'Guitar Legends',
    source,
    driveId,
    ext,
  };
}

function sanitizeSongPool(raw: unknown): MpSongRef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: MpSongRef[] = [];
  for (const item of raw) {
    const ref = sanitizeSongRef(item);
    if (!ref || seen.has(ref.key)) continue;
    seen.add(ref.key);
    out.push(ref);
    if (out.length >= 120) break;
  }
  return out;
}

function loadSavedMatches(): MpMatchRecord[] {
  try {
    if (!fs.existsSync(CACHE_FILE)) return [];
    const raw = fs.readFileSync(CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MpMatchRecord[]).slice(0, MAX_SAVED_MATCHES) : [];
  } catch {
    return [];
  }
}

function saveMatchesToDisk(matches: MpMatchRecord[]) {
  try {
    const dir = path.dirname(CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(matches.slice(0, MAX_SAVED_MATCHES)), 'utf8');
  } catch {
    // ignore fs errors
  }
}

function getSupabaseConfig(): { url: string; key: string } | null {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !key) return null;
  return { url, key };
}

async function pushMatchToSupabase(record: MpMatchRecord): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg) return;
  try {
    const res = await fetch(`${cfg.url}/rest/v1/mp_matches`, {
      method: 'POST',
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        id: record.id,
        room_code: record.roomCode,
        mode: record.mode,
        is_matchmade: record.isMatchmade,
        song_key: record.songKey,
        song_title: record.songTitle,
        played_at: new Date(record.playedAt).toISOString(),
        total_score: record.totalScore,
        winner_name: record.winnerName,
        players: record.players,
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok && res.status !== 409) {
      // Silently ignore missing table (404 / PGRST205) so local cache continues smoothly
    }
  } catch {
    // ignore transient network errors
  }
}

async function fetchMatchesFromSupabase(): Promise<MpMatchRecord[] | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(
      `${cfg.url}/rest/v1/mp_matches?select=*&order=played_at.desc&limit=50`,
      {
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return rows.map((r) => ({
      id: String(r.id || ''),
      roomCode: String(r.room_code || ''),
      mode: r.mode === 'coop' ? 'coop' : 'versus',
      isMatchmade: Boolean(r.is_matchmade),
      songKey: String(r.song_key || ''),
      songTitle: String(r.song_title || ''),
      playedAt: r.played_at ? Date.parse(String(r.played_at)) || Date.now() : Date.now(),
      totalScore: Number(r.total_score || 0),
      winnerName: String(r.winner_name || ''),
      players: Array.isArray(r.players) ? (r.players as MpMatchRecord['players']) : [],
    }));
  } catch {
    return null;
  }
}

function buildLeaderboard(matches: MpMatchRecord[]): MpLeaderboardRow[] {
  const byName = new Map<
    string,
    { name: string; accentColor: string; matches: number; wins: number; bestScore: number; accSum: number }
  >();
  for (const m of matches) {
    for (const p of m.players) {
      if (!p.name || p.isBot) continue;
      const key = p.name.toLowerCase();
      const cur = byName.get(key) ?? {
        name: p.name,
        accentColor: p.accentColor || '#F59E0B',
        matches: 0,
        wins: 0,
        bestScore: 0,
        accSum: 0,
      };
      cur.matches += 1;
      cur.accentColor = p.accentColor || cur.accentColor;
      if (m.mode === 'coop') {
        if (!p.failed) cur.wins += 1;
      } else if (m.winnerName && m.winnerName.toLowerCase() === key) {
        cur.wins += 1;
      }
      if (p.score > cur.bestScore) cur.bestScore = p.score;
      cur.accSum += p.accuracy || 0;
      byName.set(key, cur);
    }
  }
  return Array.from(byName.values())
    .map((r) => ({
      name: r.name,
      accentColor: r.accentColor,
      matches: r.matches,
      wins: r.wins,
      bestScore: r.bestScore,
      avgAccuracy: r.matches > 0 ? Math.round((r.accSum / r.matches) * 10) / 10 : 0,
    }))
    .sort((a, b) => b.wins - a.wins || b.bestScore - a.bestScore)
    .slice(0, 25);
}

function serializeRoom(room: InternalRoom): MpRoom {
  return {
    code: room.code,
    mode: room.mode,
    isMatchmade: room.isMatchmade,
    status: room.status,
    song: room.song,
    startAtMs: room.startAtMs,
    hostId: room.hostId,
    players: room.players.map((p) => ({ ...p })),
    createdAt: room.createdAt,
    winnerIds: room.winnerIds.slice(),
    matchSaved: room.matchSaved,
  };
}

function generateRoomCode(existing: Set<string>): string {
  for (let tries = 0; tries < 100; tries++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
    }
    if (!existing.has(code)) return code;
  }
  return String(Date.now()).slice(-5);
}

function pickRandomSong(poolA: MpSongRef[], poolB: MpSongRef[]): MpSongRef | null {
  const keysB = new Set(poolB.map((s) => s.key));
  const shared = poolA.filter((s) => keysB.has(s.key));
  const source = shared.length > 0 ? shared : poolA.length > 0 ? poolA : poolB;
  if (source.length === 0) return null;
  // Prefer Google Drive tracks when available so both players hear real audio
  const driveOnly = source.filter((s) => s.source === 'drive' && s.driveId);
  const pickPool = driveOnly.length > 0 ? driveOnly : source;
  return pickPool[Math.floor(Math.random() * pickPool.length)] ?? null;
}

function sendJson(ws: WebSocket, msg: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

export function attachMultiplayerServer(
  httpServer: HttpServer,
  app: Express,
  getDefaultCatalog?: () => MpSongRef[],
  authService?: AuthService
) {
  const savedMatches = loadSavedMatches();
  const sessions = new Map<string, ClientSession>();
  const rooms = new Map<string, InternalRoom>();
  const queues: Record<MpMode, QueueEntry[]> = {
    versus: [],
    coop: [],
  };

  // HTTP Endpoints for persisted leaderboard & recent matches
  app.get('/api/multiplayer/matches', async (_req: Request, res: Response) => {
    const cloud = await fetchMatchesFromSupabase();
    const list = cloud && cloud.length > 0 ? cloud : savedMatches;
    res.json({
      matches: list.slice(0, 30),
      source: cloud && cloud.length > 0 ? 'supabase' : 'server',
    });
  });

  app.get('/api/multiplayer/leaderboard', async (_req: Request, res: Response) => {
    const cloud = await fetchMatchesFromSupabase();
    const list = cloud && cloud.length > 0 ? cloud : savedMatches;
    res.json({
      leaderboard: buildLeaderboard(list),
      recentMatches: list.slice(0, 15),
      source: cloud && cloud.length > 0 ? 'supabase' : 'server',
    });
  });

  const wss = new WebSocketServer({ server: httpServer, path: '/ws/multiplayer' });

  const getPresence = () => ({
    onlineCount: sessions.size,
    searchingVersus: queues.versus.length,
    searchingCoop: queues.coop.length,
    activeRooms: rooms.size,
  });

  const broadcastPresence = () => {
    const payload = JSON.stringify({ type: 'presence', presence: getPresence() });
    for (const s of sessions.values()) {
      if (s.ws.readyState === WebSocket.OPEN) s.ws.send(payload);
    }
  };

  const broadcastRoom = (room: InternalRoom, extra: Record<string, unknown> = {}) => {
    const payload = JSON.stringify({
      type: 'room:state',
      room: serializeRoom(room),
      serverNowMs: Date.now(),
      ...extra,
    });
    for (const p of room.players) {
      if (p.left || p.isBot) continue;
      const s = sessions.get(p.id);
      if (s && s.ws.readyState === WebSocket.OPEN) {
        s.ws.send(payload);
      }
    }
  };

  const broadcastPlayerDelta = (room: InternalRoom, p: MpPlayer) => {
    const delta = JSON.stringify({
      type: 'match:player_update',
      code: room.code,
      player: {
        id: p.id,
        score: p.score,
        combo: p.combo,
        maxCombo: p.maxCombo,
        accuracy: p.accuracy,
        rockMeter: p.rockMeter,
        progressPct: p.progressPct,
        grade: p.grade,
        failed: p.failed,
        finished: p.finished,
      },
    });
    for (const pl of room.players) {
      if (pl.left || pl.isBot) continue;
      const s = sessions.get(pl.id);
      if (s && s.ws.readyState === WebSocket.OPEN) s.ws.send(delta);
    }
  };

  const removeFromQueues = (clientId: string) => {
    const vIdx = queues.versus.findIndex((q) => q.clientId === clientId);
    if (vIdx >= 0) queues.versus.splice(vIdx, 1);
    const cIdx = queues.coop.findIndex((q) => q.clientId === clientId);
    if (cIdx >= 0) queues.coop.splice(cIdx, 1);
  };

  const clearRoomTimers = (room: InternalRoom) => {
    if (room.prepareTimer) {
      clearTimeout(room.prepareTimer);
      room.prepareTimer = null;
    }
    if (room.countdownTimer) {
      clearTimeout(room.countdownTimer);
      room.countdownTimer = null;
    }
    if (room.botTimer) {
      clearInterval(room.botTimer);
      room.botTimer = null;
    }
  };

  const pickBotIdentity = (room: InternalRoom): { name: string; accentColor: string } => {
    const usedNames = new Set(room.players.filter((p) => !p.left).map((p) => p.name));
    const usedColors = new Set(room.players.filter((p) => !p.left).map((p) => p.accentColor));
    const name = BOT_NAMES.find((n) => !usedNames.has(n)) ?? `Bot ${Math.floor(Math.random() * 90 + 10)}`;
    const accentColor = COLOR_LIST.find((c) => !usedColors.has(c)) ?? '#3B82F6';
    return { name, accentColor };
  };

  const createBotPlayer = (room: InternalRoom, difficulty: MpDifficulty, lanes: MpLaneCount): MpPlayer => {
    const { name, accentColor } = pickBotIdentity(room);
    return {
      id: `bot_${Math.random().toString(36).slice(2, 10)}`,
      name,
      accentColor,
      isHost: false,
      ready: true,
      prepared: true,
      connected: true,
      difficulty,
      lanes,
      score: 0,
      combo: 0,
      maxCombo: 0,
      accuracy: 100,
      rockMeter: 55,
      progressPct: 0,
      grade: 'S',
      finished: false,
      failed: false,
      isBot: true,
    };
  };

  const estimateBotTotalNotes = (difficulty: MpDifficulty, meta: SongMeta): number => {
    const profile = BOT_PROFILES[difficulty];
    const bpmScale = Math.max(0.75, Math.min(1.45, meta.bpm / 120));
    const byBpm = Math.round(meta.durationSec * profile.notesPerSecBase * bpmScale);
    if (meta.totalNotes >= 40) {
      const diffFactor =
        difficulty === 'easy' ? 0.55 : difficulty === 'medium' ? 0.78 : difficulty === 'hard' ? 1.0 : 1.2;
      const byChart = Math.round(meta.totalNotes * diffFactor);
      return Math.max(40, Math.min(2400, Math.round((byChart + byBpm) * 0.5)));
    }
    return Math.max(60, Math.min(2400, byBpm));
  };

  const initBotSimState = (player: MpPlayer, meta: SongMeta, nowMs: number): BotSimState => ({
    notesProcessed: 0,
    perfect: 0,
    great: 0,
    good: 0,
    miss: 0,
    overdrive: 0,
    overdriveActive: false,
    overdriveRemainingSec: 0,
    lastTickMs: nowMs,
    elapsedSec: 0,
    totalNotes: estimateBotTotalNotes(player.difficulty, meta),
  });

  const computeGrade = (perfect: number, great: number, good: number, miss: number): { accuracy: number; grade: MpGrade } => {
    const total = perfect + great + good + miss;
    if (total === 0) return { accuracy: 100, grade: 'S' };
    const weighted = perfect * 1 + great * 0.78 + good * 0.45;
    const accuracy = Math.round((weighted / total) * 1000) / 10;
    let grade: MpGrade = 'D';
    if (accuracy >= 98 && miss === 0) grade = 'S+';
    else if (accuracy >= 94) grade = 'S';
    else if (accuracy >= 86) grade = 'A';
    else if (accuracy >= 75) grade = 'B';
    else if (accuracy >= 60) grade = 'C';
    return { accuracy, grade };
  };

  const advanceBotToElapsed = (player: MpPlayer, sim: BotSimState, elapsedSec: number, durationSec: number) => {
    const clampedElapsed = Math.max(0, Math.min(durationSec, elapsedSec));
    const dt = Math.max(0, clampedElapsed - sim.elapsedSec);
    sim.elapsedSec = clampedElapsed;
    if (sim.overdriveActive && dt > 0) {
      sim.overdriveRemainingSec -= dt;
      if (sim.overdriveRemainingSec <= 0) {
        sim.overdriveActive = false;
        sim.overdriveRemainingSec = 0;
      }
    }

    const profile = BOT_PROFILES[player.difficulty];
    const progress01 = durationSec > 0 ? clampedElapsed / durationSec : 1;
    const targetNotes = Math.min(sim.totalNotes, Math.round(sim.totalNotes * progress01));
    const toProcess = Math.max(0, targetNotes - sim.notesProcessed);

    for (let i = 0; i < toProcess; i++) {
      sim.notesProcessed += 1;
      const r = Math.random();
      if (r < profile.pPerf) {
        sim.perfect += 1;
        player.combo += 1;
        player.rockMeter = Math.min(100, player.rockMeter + 2.2);
        if (profile.usesOverdrive && !sim.overdriveActive) sim.overdrive = Math.min(100, sim.overdrive + 6.5);
        const mult = Math.min(4, 1 + Math.floor(player.combo / 10));
        player.score += 100 * mult * (sim.overdriveActive ? 2 : 1);
      } else if (r < profile.pPerf + profile.pGreat) {
        sim.great += 1;
        player.combo += 1;
        player.rockMeter = Math.min(100, player.rockMeter + 1.4);
        if (profile.usesOverdrive && !sim.overdriveActive) sim.overdrive = Math.min(100, sim.overdrive + 4.0);
        const mult = Math.min(4, 1 + Math.floor(player.combo / 10));
        player.score += 75 * mult * (sim.overdriveActive ? 2 : 1);
      } else if (r < profile.pPerf + profile.pGreat + profile.pGood) {
        sim.good += 1;
        player.combo += 1;
        player.rockMeter = Math.min(100, player.rockMeter + 0.5);
        if (profile.usesOverdrive && !sim.overdriveActive) sim.overdrive = Math.min(100, sim.overdrive + 1.5);
        const mult = Math.min(4, 1 + Math.floor(player.combo / 10));
        player.score += 50 * mult * (sim.overdriveActive ? 2 : 1);
      } else {
        sim.miss += 1;
        player.combo = 0;
        // Keep bots alive through the song so Versus/Co-op races stay exciting
        player.rockMeter = Math.max(18, player.rockMeter - 5);
      }

      if (player.combo > player.maxCombo) player.maxCombo = player.combo;

      if (profile.usesOverdrive && !sim.overdriveActive && sim.overdrive >= 100) {
        sim.overdrive = 0;
        sim.overdriveActive = true;
        sim.overdriveRemainingSec = 8.5;
      }
    }

    const { accuracy, grade } = computeGrade(sim.perfect, sim.great, sim.good, sim.miss);
    player.accuracy = accuracy;
    player.grade = grade;
    player.rockMeter = Math.round(player.rockMeter);
    player.progressPct = Math.min(100, Math.round(progress01 * 100));
    player.score = Math.round(player.score);
  };

  const resetPlayerMatchStats = (p: MpPlayer) => {
    p.prepared = Boolean(p.isBot);
    p.score = 0;
    p.combo = 0;
    p.maxCombo = 0;
    p.accuracy = 100;
    p.rockMeter = p.isBot ? 55 : 60;
    p.progressPct = 0;
    p.grade = 'S';
    p.finished = false;
    p.failed = false;
  };

  const startBotSimulation = (room: InternalRoom) => {
    if (room.botTimer) {
      clearInterval(room.botTimer);
      room.botTimer = null;
    }
    const bots = room.players.filter((p) => p.isBot && !p.left);
    if (bots.length === 0) return;

    const now = Date.now();
    room.botStates.clear();
    for (const bot of bots) {
      room.botStates.set(bot.id, initBotSimState(bot, room.songMeta, now));
    }

    room.botTimer = setInterval(() => {
      if (room.status !== 'playing' || !room.startAtMs) {
        if (room.botTimer) {
          clearInterval(room.botTimer);
          room.botTimer = null;
        }
        return;
      }
      const elapsedSec = Math.max(0, (Date.now() - room.startAtMs) / 1000);
      const dur = Math.max(15, room.songMeta.durationSec);
      let allBotsDone = true;

      for (const bot of room.players) {
        if (!bot.isBot || bot.left || bot.finished) continue;
        let sim = room.botStates.get(bot.id);
        if (!sim) {
          sim = initBotSimState(bot, room.songMeta, Date.now());
          room.botStates.set(bot.id, sim);
        }
        advanceBotToElapsed(bot, sim, elapsedSec, dur);
        if (elapsedSec >= dur) {
          bot.progressPct = 100;
          bot.finished = true;
          bot.failed = false;
        } else {
          allBotsDone = false;
        }
        broadcastPlayerDelta(room, bot);
      }

      if (allBotsDone) {
        if (room.botTimer) {
          clearInterval(room.botTimer);
          room.botTimer = null;
        }
        finalizeMatchIfComplete(room);
      }
    }, BOT_TICK_MS);
  };

  const startSynchronizedCountdown = (room: InternalRoom) => {
    if (room.status !== 'preparing') return;
    if (room.prepareTimer) {
      clearTimeout(room.prepareTimer);
      room.prepareTimer = null;
    }
    room.status = 'countdown';
    room.startAtMs = Date.now() + COUNTDOWN_LEAD_MS;
    broadcastRoom(room, { event: 'match:start' });

    if (room.countdownTimer) clearTimeout(room.countdownTimer);
    room.countdownTimer = setTimeout(() => {
      if (room.status === 'countdown') {
        room.status = 'playing';
        broadcastRoom(room);
        startBotSimulation(room);
      }
    }, COUNTDOWN_LEAD_MS);
  };

  const beginPreparingMatch = (room: InternalRoom) => {
    if (!room.song) return;
    clearRoomTimers(room);
    room.status = 'preparing';
    room.startAtMs = null;
    room.winnerIds = [];
    room.matchSaved = false;
    room.botStates.clear();
    room.songMeta = { ...DEFAULT_SONG_META };
    for (const p of room.players) {
      if (p.left) continue;
      resetPlayerMatchStats(p);
    }
    broadcastRoom(room);

    room.prepareTimer = setTimeout(() => {
      if (room.status === 'preparing') {
        startSynchronizedCountdown(room);
      }
    }, PREPARE_TIMEOUT_MS);
  };

  const finalizeBotsWhenHumansDone = (room: InternalRoom) => {
    const activeHumans = room.players.filter((p) => !p.left && !p.isBot && p.connected);
    if (activeHumans.length === 0 || activeHumans.some((p) => !p.finished)) return;

    const anyHumanCompleted = activeHumans.some((p) => !p.failed);
    const dur = Math.max(15, room.songMeta.durationSec);
    for (const bot of room.players) {
      if (!bot.isBot || bot.left || bot.finished) continue;
      let sim = room.botStates.get(bot.id);
      if (!sim) {
        sim = initBotSimState(bot, room.songMeta, Date.now());
        room.botStates.set(bot.id, sim);
      }
      if (anyHumanCompleted) {
        // Fast-forward bot to the end of the song so final comparison is full-song score
        advanceBotToElapsed(bot, sim, dur, dur);
        bot.progressPct = 100;
      } else {
        // Humans all failed early — stop bot at current elapsed position
        const elapsedSec = room.startAtMs ? Math.max(0, (Date.now() - room.startAtMs) / 1000) : sim.elapsedSec;
        advanceBotToElapsed(bot, sim, Math.min(dur, elapsedSec), dur);
      }
      bot.finished = true;
      bot.failed = false;
    }
    if (room.botTimer) {
      clearInterval(room.botTimer);
      room.botTimer = null;
    }
  };

  const finalizeMatchIfComplete = (room: InternalRoom) => {
    if (room.status !== 'playing' && room.status !== 'countdown' && room.status !== 'preparing') return;
    finalizeBotsWhenHumansDone(room);
    const activePlayers = room.players.filter((p) => !p.left && p.connected);
    const unfinished = activePlayers.filter((p) => !p.finished);
    if (unfinished.length > 0) return;

    clearRoomTimers(room);
    room.status = 'ended';
    room.startAtMs = null;

    const participants = room.players.filter((p) => !p.left);
    if (room.mode === 'coop') {
      const anyPassed = participants.some((p) => !p.failed);
      room.winnerIds = anyPassed ? participants.map((p) => p.id) : [];
    } else {
      const eligible = participants.filter((p) => !p.failed);
      const rankingPool = eligible.length > 0 ? eligible : participants;
      const topScore = Math.max(...rankingPool.map((p) => p.score), 0);
      room.winnerIds = rankingPool.filter((p) => p.score === topScore).map((p) => p.id);
    }

    if (!room.matchSaved && participants.length >= 2 && room.song) {
      room.matchSaved = true;
      const winnerObj = participants.find((p) => room.winnerIds.includes(p.id));
      const record: MpMatchRecord = {
        id: `mp-${Date.now()}-${room.code}`,
        roomCode: room.code,
        mode: room.mode,
        isMatchmade: room.isMatchmade,
        songKey: room.song.key,
        songTitle: room.song.title,
        playedAt: Date.now(),
        totalScore: participants.reduce((acc, p) => acc + p.score, 0),
        winnerName:
          room.mode === 'coop'
            ? room.winnerIds.length > 0
              ? 'Co-op Band'
              : 'Failed'
            : room.winnerIds.length > 1
            ? 'Tie'
            : winnerObj?.name ?? '',
        players: participants.map((p) => ({
          id: p.id,
          name: p.name,
          accentColor: p.accentColor,
          difficulty: p.difficulty,
          lanes: p.lanes,
          score: p.score,
          accuracy: p.accuracy,
          maxCombo: p.maxCombo,
          grade: p.grade,
          failed: p.failed,
          isBot: Boolean(p.isBot),
        })),
      };
      savedMatches.unshift(record);
      if (savedMatches.length > MAX_SAVED_MATCHES) savedMatches.length = MAX_SAVED_MATCHES;
      saveMatchesToDisk(savedMatches);
      void pushMatchToSupabase(record);
    }

    broadcastRoom(room);
  };

  const leaveRoom = (clientId: string, explicitLeave = true) => {
    const session = sessions.get(clientId);
    if (session) session.roomCode = null;

    for (const room of rooms.values()) {
      const idx = room.players.findIndex((p) => p.id === clientId);
      if (idx < 0) continue;

      const timer = room.cleanupTimers.get(clientId);
      if (timer) {
        clearTimeout(timer);
        room.cleanupTimers.delete(clientId);
      }

      if (explicitLeave) {
        const player = room.players[idx];
        if (room.status === 'playing' || room.status === 'countdown' || room.status === 'preparing') {
          player.connected = false;
          player.finished = true;
          player.failed = true;
          player.left = true;
          finalizeMatchIfComplete(room);
        } else {
          room.players.splice(idx, 1);
        }

        const remaining = room.players.filter((p) => !p.left);
        const remainingHumans = remaining.filter((p) => !p.isBot);
        if (remainingHumans.length === 0) {
          clearRoomTimers(room);
          rooms.delete(room.code);
        } else {
          if (room.hostId === clientId) {
            const nextHost =
              remainingHumans.find((p) => p.connected) ?? remainingHumans[0];
            if (nextHost) {
              room.hostId = nextHost.id;
              for (const p of room.players) p.isHost = p.id === nextHost.id;
            }
          }
          broadcastRoom(room);
        }
      } else {
        // Temporary disconnect — mark offline and give grace window to reconnect
        const player = room.players[idx];
        player.connected = false;
        broadcastRoom(room);

        const cleanupTimer = setTimeout(() => {
          room.cleanupTimers.delete(clientId);
          if (!player.connected) {
            leaveRoom(clientId, true);
            broadcastPresence();
          }
        }, DISCONNECT_GRACE_MS);
        room.cleanupTimers.set(clientId, cleanupTimer);
      }
      break;
    }
  };

  const tryPairQueue = (mode: MpMode) => {
    const queue = queues[mode];
    // Prune stale disconnected queue entries
    for (let i = queue.length - 1; i >= 0; i--) {
      const s = sessions.get(queue[i].clientId);
      if (!s || s.ws.readyState !== WebSocket.OPEN) {
        queue.splice(i, 1);
      }
    }
    while (queue.length >= 2) {
      const a = queue.shift()!;
      const b = queue.shift()!;
      const sessA = sessions.get(a.clientId);
      const sessB = sessions.get(b.clientId);
      if (!sessA || !sessB) continue;

      const defaultPool = getDefaultCatalog ? getDefaultCatalog() : [];
      const chosenSong =
        pickRandomSong(
          a.songPool.length > 0 ? a.songPool : defaultPool,
          b.songPool.length > 0 ? b.songPool : defaultPool
        ) ?? defaultPool[0] ?? null;

      if (!chosenSong) {
        sendJson(sessA.ws, { type: 'error', message: 'No shared songs available for matchmaking.' });
        sendJson(sessB.ws, { type: 'error', message: 'No shared songs available for matchmaking.' });
        continue;
      }

      const code = generateRoomCode(new Set(rooms.keys()));
      const room: InternalRoom = {
        code,
        mode,
        isMatchmade: true,
        status: 'preparing',
        song: chosenSong,
        startAtMs: null,
        hostId: a.clientId,
        createdAt: Date.now(),
        winnerIds: [],
        prepareTimer: null,
        countdownTimer: null,
        botTimer: null,
        botStates: new Map(),
        songMeta: { ...DEFAULT_SONG_META },
        cleanupTimers: new Map(),
        players: [
          {
            id: a.clientId,
            name: a.name,
            accentColor: a.accentColor,
            isHost: true,
            ready: true,
            prepared: false,
            connected: true,
            difficulty: a.difficulty,
            lanes: a.lanes,
            score: 0,
            combo: 0,
            maxCombo: 0,
            accuracy: 100,
            rockMeter: 60,
            progressPct: 0,
            grade: 'S',
            finished: false,
            failed: false,
          },
          {
            id: b.clientId,
            name: b.name,
            accentColor: b.accentColor,
            isHost: false,
            ready: true,
            prepared: false,
            connected: true,
            difficulty: b.difficulty,
            lanes: b.lanes,
            score: 0,
            combo: 0,
            maxCombo: 0,
            accuracy: 100,
            rockMeter: 60,
            progressPct: 0,
            grade: 'S',
            finished: false,
            failed: false,
          },
        ],
      };

      rooms.set(code, room);
      sessA.roomCode = code;
      sessB.roomCode = code;

      sendJson(sessA.ws, { type: 'queue:matched', code });
      sendJson(sessB.ws, { type: 'queue:matched', code });
      beginPreparingMatch(room);
    }
  };

  // Heartbeat to prune dead mobile sockets gracefully
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const [id, s] of sessions.entries()) {
      if (now - s.lastPongAt > 45000) {
        s.ws.terminate();
        removeFromQueues(id);
        leaveRoom(id, false);
        sessions.delete(id);
        continue;
      }
      if (s.ws.readyState === WebSocket.OPEN) {
        s.ws.ping();
      }
    }
  }, 20000);

  wss.on('close', () => clearInterval(heartbeat));

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    let boundId = '';
    const upgradeUser = authService ? authService.resolveUserFromUpgrade(req) : null;

    ws.on('pong', () => {
      const s = sessions.get(boundId);
      if (s) s.lastPongAt = Date.now();
    });

    ws.on('message', (rawBuf) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawBuf.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'hello') {
        const tokenUser =
          authService && typeof msg.authToken === 'string'
            ? authService.resolveUserFromToken(msg.authToken)
            : null;
        const verifiedUser = tokenUser ?? upgradeUser;

        const rawId = typeof msg.clientId === 'string' ? msg.clientId.trim() : '';
        const clientId = verifiedUser
          ? verifiedUser.id
          : /^[a-zA-Z0-9_-]{6,64}$/.test(rawId)
          ? rawId
          : `p_${Math.random().toString(36).slice(2, 12)}`;
        boundId = clientId;

        const name = verifiedUser
          ? sanitizeName(verifiedUser.displayName, verifiedUser.username)
          : sanitizeName(msg.name);
        const accentColor = verifiedUser
          ? sanitizeColor(verifiedUser.accentColor)
          : sanitizeColor(msg.accentColor);

        // Cleanly replace any prior socket for the same clientId
        const prev = sessions.get(clientId);
        if (prev && prev.ws !== ws && prev.ws.readyState === WebSocket.OPEN) {
          prev.ws.close(1000, 'replaced');
        }

        const session: ClientSession = {
          ws,
          clientId,
          name,
          accentColor,
          roomCode: prev?.roomCode ?? null,
          lastPongAt: Date.now(),
          authenticatedUser: verifiedUser,
        };
        sessions.set(clientId, session);

        // Reattach to active room if reconnecting within grace window
        let restoredRoom: MpRoom | null = null;
        for (const room of rooms.values()) {
          const p = room.players.find((pl) => pl.id === clientId && !pl.left);
          if (!p) continue;
          const t = room.cleanupTimers.get(clientId);
          if (t) {
            clearTimeout(t);
            room.cleanupTimers.delete(clientId);
          }
          p.connected = true;
          p.name = name;
          p.accentColor = accentColor;
          session.roomCode = room.code;
          restoredRoom = serializeRoom(room);
          broadcastRoom(room);
          break;
        }

        sendJson(ws, {
          type: 'welcome',
          clientId,
          serverNowMs: Date.now(),
          presence: getPresence(),
          room: restoredRoom,
        });
        broadcastPresence();
        return;
      }

      const session = sessions.get(boundId);
      if (!session) {
        sendJson(ws, { type: 'error', message: 'Reconnect required.' });
        return;
      }
      session.lastPongAt = Date.now();

      if (type === 'profile:update') {
        session.name = sanitizeName(msg.name, session.name);
        session.accentColor = sanitizeColor(msg.accentColor);
        if (session.roomCode) {
          const room = rooms.get(session.roomCode);
          const p = room?.players.find((pl) => pl.id === boundId);
          if (room && p) {
            p.name = session.name;
            p.accentColor = session.accentColor;
            broadcastRoom(room);
          }
        }
        return;
      }

      if (type === 'queue:join') {
        if (authService && !session.authenticatedUser) {
          sendJson(ws, { type: 'error', message: 'Please log in or create an account to enter Online Mode.' });
          return;
        }
        removeFromQueues(boundId);
        if (session.roomCode) leaveRoom(boundId, true);

        const mode = sanitizeMode(msg.mode);
        const entry: QueueEntry = {
          clientId: boundId,
          name: session.authenticatedUser
            ? sanitizeName(session.authenticatedUser.displayName, session.name)
            : sanitizeName(msg.name, session.name),
          accentColor: session.authenticatedUser
            ? sanitizeColor(session.authenticatedUser.accentColor)
            : sanitizeColor(msg.accentColor),
          mode,
          difficulty: sanitizeDifficulty(msg.difficulty),
          lanes: sanitizeLanes(msg.lanes),
          songPool: sanitizeSongPool(msg.songPool),
          joinedAt: Date.now(),
        };
        session.name = entry.name;
        session.accentColor = entry.accentColor;

        queues[mode].push(entry);
        sendJson(ws, { type: 'queue:joined', mode, joinedAt: entry.joinedAt });
        tryPairQueue(mode);
        broadcastPresence();
        return;
      }

      if (type === 'queue:leave') {
        removeFromQueues(boundId);
        sendJson(ws, { type: 'queue:left' });
        broadcastPresence();
        return;
      }

      if (type === 'room:create') {
        if (authService && !session.authenticatedUser) {
          sendJson(ws, { type: 'error', message: 'Please log in or create an account to enter Online Mode.' });
          return;
        }
        removeFromQueues(boundId);
        if (session.roomCode) leaveRoom(boundId, true);

        session.name = session.authenticatedUser
          ? sanitizeName(session.authenticatedUser.displayName, session.name)
          : sanitizeName(msg.name, session.name);
        session.accentColor = session.authenticatedUser
          ? sanitizeColor(session.authenticatedUser.accentColor)
          : sanitizeColor(msg.accentColor);
        const mode = sanitizeMode(msg.mode);
        const difficulty = sanitizeDifficulty(msg.difficulty);
        const lanes = sanitizeLanes(msg.lanes);
        const song = sanitizeSongRef(msg.song);

        const code = generateRoomCode(new Set(rooms.keys()));
        const room: InternalRoom = {
          code,
          mode,
          isMatchmade: false,
          status: 'lobby',
          song,
          startAtMs: null,
          hostId: boundId,
          createdAt: Date.now(),
          winnerIds: [],
          prepareTimer: null,
          countdownTimer: null,
          botTimer: null,
          botStates: new Map(),
          songMeta: { ...DEFAULT_SONG_META },
          cleanupTimers: new Map(),
          players: [
            {
              id: boundId,
              name: session.name,
              accentColor: session.accentColor,
              isHost: true,
              ready: true,
              prepared: false,
              connected: true,
              difficulty,
              lanes,
              score: 0,
              combo: 0,
              maxCombo: 0,
              accuracy: 100,
              rockMeter: 60,
              progressPct: 0,
              grade: 'S',
              finished: false,
              failed: false,
            },
          ],
        };
        rooms.set(code, room);
        session.roomCode = code;
        broadcastRoom(room);
        broadcastPresence();
        return;
      }

      if (type === 'room:create_with_bot') {
        if (authService && !session.authenticatedUser) {
          sendJson(ws, { type: 'error', message: 'Please log in or create an account to enter Online Mode.' });
          return;
        }
        removeFromQueues(boundId);
        if (session.roomCode) leaveRoom(boundId, true);

        session.name = session.authenticatedUser
          ? sanitizeName(session.authenticatedUser.displayName, session.name)
          : sanitizeName(msg.name, session.name);
        session.accentColor = session.authenticatedUser
          ? sanitizeColor(session.authenticatedUser.accentColor)
          : sanitizeColor(msg.accentColor);
        const mode = sanitizeMode(msg.mode);
        const difficulty = sanitizeDifficulty(msg.difficulty);
        const botDifficulty = sanitizeDifficulty(msg.botDifficulty ?? difficulty);
        const lanes = sanitizeLanes(msg.lanes);
        const requestedSong = sanitizeSongRef(msg.song);
        const defaultPool = getDefaultCatalog ? getDefaultCatalog() : [];
        const chosenSong = requestedSong ?? pickRandomSong(defaultPool, defaultPool) ?? defaultPool[0] ?? null;

        if (!chosenSong) {
          sendJson(ws, { type: 'error', message: 'No songs available yet — wait for library to load.' });
          return;
        }

        const code = generateRoomCode(new Set(rooms.keys()));
        const room: InternalRoom = {
          code,
          mode,
          isMatchmade: true,
          status: 'lobby',
          song: chosenSong,
          startAtMs: null,
          hostId: boundId,
          createdAt: Date.now(),
          winnerIds: [],
          prepareTimer: null,
          countdownTimer: null,
          botTimer: null,
          botStates: new Map(),
          songMeta: { ...DEFAULT_SONG_META },
          cleanupTimers: new Map(),
          players: [
            {
              id: boundId,
              name: session.name,
              accentColor: session.accentColor,
              isHost: true,
              ready: true,
              prepared: false,
              connected: true,
              difficulty,
              lanes,
              score: 0,
              combo: 0,
              maxCombo: 0,
              accuracy: 100,
              rockMeter: 60,
              progressPct: 0,
              grade: 'S',
              finished: false,
              failed: false,
            },
          ],
        };
        const bot = createBotPlayer(room, botDifficulty, lanes);
        room.players.push(bot);
        rooms.set(code, room);
        session.roomCode = code;
        beginPreparingMatch(room);
        broadcastPresence();
        return;
      }

      if (type === 'room:join') {
        if (authService && !session.authenticatedUser) {
          sendJson(ws, { type: 'error', message: 'Please log in or create an account to enter Online Mode.' });
          return;
        }
        removeFromQueues(boundId);
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'error', message: `Room ${code || '?'} was not found.` });
          return;
        }
        if (room.status !== 'lobby' && !room.players.some((p) => p.id === boundId)) {
          sendJson(ws, { type: 'error', message: 'That match has already started.' });
          return;
        }
        if (session.roomCode && session.roomCode !== code) {
          leaveRoom(boundId, true);
        }

        session.name = session.authenticatedUser
          ? sanitizeName(session.authenticatedUser.displayName, session.name)
          : sanitizeName(msg.name, session.name);
        session.accentColor = session.authenticatedUser
          ? sanitizeColor(session.authenticatedUser.accentColor)
          : sanitizeColor(msg.accentColor);
        const difficulty = sanitizeDifficulty(msg.difficulty);
        const lanes = sanitizeLanes(msg.lanes);

        const existing = room.players.find((p) => p.id === boundId);
        if (existing) {
          existing.connected = true;
          existing.left = false;
          existing.name = session.name;
          existing.accentColor = session.accentColor;
          existing.difficulty = difficulty;
          existing.lanes = lanes;
        } else {
          if (room.players.filter((p) => !p.left).length >= MAX_ROOM_PLAYERS) {
            sendJson(ws, { type: 'error', message: 'That room is full (max 4 players).' });
            return;
          }
          room.players.push({
            id: boundId,
            name: session.name,
            accentColor: session.accentColor,
            isHost: false,
            ready: false,
            prepared: false,
            connected: true,
            difficulty,
            lanes,
            score: 0,
            combo: 0,
            maxCombo: 0,
            accuracy: 100,
            rockMeter: 60,
            progressPct: 0,
            grade: 'S',
            finished: false,
            failed: false,
          });
        }

        session.roomCode = code;
        broadcastRoom(room);
        broadcastPresence();
        return;
      }

      if (type === 'room:leave') {
        leaveRoom(boundId, true);
        sendJson(ws, { type: 'room:left' });
        broadcastPresence();
        return;
      }

      const activeRoom = session.roomCode ? rooms.get(session.roomCode) : null;
      if (!activeRoom) return;
      const player = activeRoom.players.find((p) => p.id === boundId);
      if (!player) return;

      if (type === 'room:set_song' && activeRoom.hostId === boundId && activeRoom.status === 'lobby') {
        const song = sanitizeSongRef(msg.song);
        if (song) {
          activeRoom.song = song;
          broadcastRoom(activeRoom);
        }
        return;
      }

      if (type === 'room:set_mode' && activeRoom.hostId === boundId && activeRoom.status === 'lobby') {
        activeRoom.mode = sanitizeMode(msg.mode);
        broadcastRoom(activeRoom);
        return;
      }

      if (type === 'room:set_settings' && activeRoom.status === 'lobby') {
        player.difficulty = sanitizeDifficulty(msg.difficulty);
        player.lanes = sanitizeLanes(msg.lanes);
        broadcastRoom(activeRoom);
        return;
      }

      if (type === 'room:ready' && activeRoom.status === 'lobby') {
        player.ready = Boolean(msg.ready);
        broadcastRoom(activeRoom);
        return;
      }

      if (type === 'room:add_bot' && activeRoom.hostId === boundId && activeRoom.status === 'lobby') {
        const activeCount = activeRoom.players.filter((p) => !p.left).length;
        if (activeCount >= MAX_ROOM_PLAYERS) {
          sendJson(ws, { type: 'error', message: 'Room is full (max 4 players).' });
          return;
        }
        const botDifficulty = sanitizeDifficulty(msg.difficulty ?? player.difficulty);
        const bot = createBotPlayer(activeRoom, botDifficulty, player.lanes);
        activeRoom.players.push(bot);
        broadcastRoom(activeRoom);
        return;
      }

      if (type === 'room:remove_bot' && activeRoom.hostId === boundId && activeRoom.status === 'lobby') {
        const botId = typeof msg.botId === 'string' ? msg.botId : '';
        const idx = activeRoom.players.findIndex((p) => p.id === botId && p.isBot);
        if (idx >= 0) {
          activeRoom.players.splice(idx, 1);
          broadcastRoom(activeRoom);
        }
        return;
      }

      if (type === 'room:set_bot_difficulty' && activeRoom.hostId === boundId && activeRoom.status === 'lobby') {
        const botId = typeof msg.botId === 'string' ? msg.botId : '';
        const bot = activeRoom.players.find((p) => p.id === botId && p.isBot);
        if (bot) {
          bot.difficulty = sanitizeDifficulty(msg.difficulty);
          broadcastRoom(activeRoom);
        }
        return;
      }

      if (type === 'room:start' && activeRoom.hostId === boundId && activeRoom.status === 'lobby') {
        if (!activeRoom.song) {
          sendJson(ws, { type: 'error', message: 'Pick a song before starting.' });
          return;
        }
        const activePlayers = activeRoom.players.filter((p) => !p.left && p.connected);
        if (activePlayers.length < 2) {
          sendJson(ws, { type: 'error', message: 'Wait for at least 2 players or add a Bot.' });
          return;
        }
        beginPreparingMatch(activeRoom);
        return;
      }

      if (type === 'match:prepared' && activeRoom.status === 'preparing') {
        player.prepared = true;
        if (typeof msg.durationSec === 'number' && Number.isFinite(msg.durationSec) && msg.durationSec >= 15) {
          activeRoom.songMeta.durationSec = Math.min(900, Math.round(msg.durationSec));
        }
        if (typeof msg.bpm === 'number' && Number.isFinite(msg.bpm) && msg.bpm >= 40) {
          activeRoom.songMeta.bpm = Math.min(260, Math.round(msg.bpm));
        }
        if (typeof msg.totalNotes === 'number' && Number.isFinite(msg.totalNotes) && msg.totalNotes >= 20) {
          activeRoom.songMeta.totalNotes = Math.min(4000, Math.round(msg.totalNotes));
        }
        const activePlayers = activeRoom.players.filter((p) => !p.left && p.connected);
        if (activePlayers.every((p) => p.isBot || p.prepared)) {
          startSynchronizedCountdown(activeRoom);
        } else {
          broadcastRoom(activeRoom);
        }
        return;
      }

      if (type === 'match:progress' && (activeRoom.status === 'playing' || activeRoom.status === 'countdown')) {
        player.score = Math.max(0, Math.round(Number(msg.score) || 0));
        player.combo = Math.max(0, Math.round(Number(msg.combo) || 0));
        player.maxCombo = Math.max(player.maxCombo, Math.round(Number(msg.maxCombo) || 0));
        player.accuracy = Math.max(0, Math.min(100, Math.round((Number(msg.accuracy) || 0) * 10) / 10));
        player.rockMeter = Math.max(0, Math.min(100, Math.round(Number(msg.rockMeter) || 0)));
        player.progressPct = Math.max(0, Math.min(100, Math.round(Number(msg.progressPct) || 0)));
        player.failed = Boolean(msg.failed);
        if (typeof msg.grade === 'string' && VALID_GRADES.has(msg.grade as MpGrade)) {
          player.grade = msg.grade as MpGrade;
        }

        const delta = JSON.stringify({
          type: 'match:player_update',
          code: activeRoom.code,
          player: {
            id: player.id,
            score: player.score,
            combo: player.combo,
            maxCombo: player.maxCombo,
            accuracy: player.accuracy,
            rockMeter: player.rockMeter,
            progressPct: player.progressPct,
            grade: player.grade,
            failed: player.failed,
          },
        });
        for (const p of activeRoom.players) {
          if (p.left) continue;
          const s = sessions.get(p.id);
          if (s && s.ws.readyState === WebSocket.OPEN) s.ws.send(delta);
        }
        return;
      }

      if (type === 'match:finish') {
        player.score = Math.max(0, Math.round(Number(msg.score) || player.score));
        player.combo = Math.max(0, Math.round(Number(msg.combo) || 0));
        player.maxCombo = Math.max(player.maxCombo, Math.round(Number(msg.maxCombo) || 0));
        player.accuracy = Math.max(0, Math.min(100, Math.round((Number(msg.accuracy) || player.accuracy) * 10) / 10));
        player.rockMeter = Math.max(0, Math.min(100, Math.round(Number(msg.rockMeter) || 0)));
        player.progressPct = Boolean(msg.failed) ? player.progressPct : 100;
        player.failed = Boolean(msg.failed);
        if (typeof msg.grade === 'string' && VALID_GRADES.has(msg.grade as MpGrade)) {
          player.grade = msg.grade as MpGrade;
        }
        player.finished = true;
        broadcastRoom(activeRoom);
        finalizeMatchIfComplete(activeRoom);
        return;
      }

      if (type === 'room:rematch' && activeRoom.status === 'ended') {
        clearRoomTimers(activeRoom);
        activeRoom.status = 'lobby';
        activeRoom.startAtMs = null;
        activeRoom.winnerIds = [];
        activeRoom.matchSaved = false;
        activeRoom.botStates.clear();
        activeRoom.players = activeRoom.players.filter((p) => !p.left);
        for (const p of activeRoom.players) {
          resetPlayerMatchStats(p);
          p.ready = p.id === activeRoom.hostId || Boolean(p.isBot);
        }
        broadcastRoom(activeRoom);
      }
    });

    ws.on('close', () => {
      if (!boundId) return;
      const current = sessions.get(boundId);
      if (current && current.ws === ws) {
        removeFromQueues(boundId);
        leaveRoom(boundId, false);
        sessions.delete(boundId);
        broadcastPresence();
      }
    });
  });
}
