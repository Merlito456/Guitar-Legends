import type { Difficulty, LaneCount } from './game';

export type MultiplayerMode = 'versus' | 'coop';

export type MultiplayerRoomStatus = 'lobby' | 'preparing' | 'countdown' | 'playing' | 'ended';

export type GradeLetter = 'S+' | 'S' | 'A' | 'B' | 'C' | 'D' | 'F';

export interface MultiplayerSongRef {
  key: string;
  title: string;
  artist: string;
  source: 'drive' | 'studio';
  driveId?: string;
  ext?: string;
}

export interface MultiplayerPlayer {
  id: string;
  name: string;
  accentColor: string;
  isHost: boolean;
  ready: boolean;
  prepared: boolean;
  connected: boolean;
  difficulty: Difficulty;
  lanes: LaneCount;
  score: number;
  combo: number;
  maxCombo: number;
  accuracy: number;
  rockMeter: number;
  progressPct: number;
  grade: GradeLetter;
  finished: boolean;
  failed: boolean;
  left?: boolean;
  isBot?: boolean;
}

export interface MultiplayerRoom {
  code: string;
  mode: MultiplayerMode;
  isMatchmade: boolean;
  status: MultiplayerRoomStatus;
  song: MultiplayerSongRef | null;
  startAtMs: number | null;
  hostId: string;
  players: MultiplayerPlayer[];
  createdAt: number;
  winnerIds: string[];
  matchSaved?: boolean;
}

export interface MultiplayerPresence {
  onlineCount: number;
  searchingVersus: number;
  searchingCoop: number;
  activeRooms: number;
}

export interface MultiplayerMatchRecord {
  id: string;
  roomCode: string;
  mode: MultiplayerMode;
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
    difficulty: Difficulty;
    lanes: LaneCount;
    score: number;
    accuracy: number;
    maxCombo: number;
    grade: GradeLetter;
    failed: boolean;
    isBot?: boolean;
  }>;
}

export interface MultiplayerLeaderboardRow {
  name: string;
  accentColor: string;
  matches: number;
  wins: number;
  bestScore: number;
  avgAccuracy: number;
}

export interface MatchProgressPayload {
  score: number;
  combo: number;
  maxCombo: number;
  accuracy: number;
  rockMeter: number;
  progressPct: number;
  grade: GradeLetter;
  failed: boolean;
}
