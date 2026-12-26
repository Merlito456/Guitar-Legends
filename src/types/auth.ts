import type { BandProfile, Difficulty, FpsMode, LaneCount, PlayRecord } from './game';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  accentColor: string;
  createdAt: number;
  updatedAt: number;
}

export interface SyncedSettings {
  audioOffsetMs: number;
  defaultDifficulty: Difficulty;
  defaultLanes: LaneCount;
  highwaySpeed: number;
  hapticsEnabled: boolean;
  captionsEnabled: boolean;
  fpsMode: FpsMode;
}

export interface SyncedProgressPayload {
  completedSongIds: string[];
  favoriteSongIds: string[];
  history: PlayRecord[];
  band: BandProfile | null;
  settings: SyncedSettings | null;
  updatedAt?: number;
}
