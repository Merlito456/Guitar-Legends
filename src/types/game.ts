import type { ControllerConfig } from '../engine/GamepadManager';

export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert';
export type LaneCount = 4 | 5;
export type InstrumentMode = 'electric' | 'bass';
export type ChartSourceStem = 'electric' | 'other-guitar' | 'bass';
export type TrackSource = 'youtube' | 'synth' | 'local';
export type GuitarTechnique =
  | 'riff'
  | 'power-chords'
  | 'solo'
  | 'arpeggio'
  | 'palm-mute'
  | 'strum'
  | 'rest';

export type HitJudgment = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS';
export type FpsMode = 'auto' | '120' | '60';
export type AppTab = 'play' | 'songs' | 'master' | 'band' | 'multi' | 'history';

export type BandEmblem = 'guitar' | 'flame' | 'zap' | 'crown' | 'music' | 'disc';

export interface BandProfile {
  name: string;
  tagline: string;
  genre: string;
  accentColor: string;
  emblem: BandEmblem;
  formedAt: number;
}

export type RhythmSubdivision = 'quarter' | 'eighth' | 'sixteenth' | 'triplet';

export interface YouTubeSearchResult {
  videoId: string;
  title: string;
  songTitle: string;
  artist: string;
  durationSec: number;
  durationLabel: string;
  thumbnailUrl: string;
}

export interface DriveTrack {
  id: string;
  name: string;
  title: string;
  ext: string;
  modified: string;
  folderId?: string;
  folderTitle?: string;
}

export interface DriveFolderSummary {
  id: string;
  title: string;
  count: number;
}

export interface GuitarPhraseNote {
  beatOffset: number; // Beat offset inside one 4-beat or 8-beat repeating bar (e.g. 0, 1.5, 2.0, 3.0)
  lane: number; // 0 (lowest pitch) to 4 (highest pitch)
  sustainBeats: number; // 0 = staccato/short pluck, >0 = real sustained ringout in beats
  isChord?: boolean;
  isHopo?: boolean;
}

export interface GuitarSection {
  id: string;
  name: string;
  startSec: number;
  endSec: number;
  guitarActive: boolean;
  technique: GuitarTechnique;
  intensity: number; // 0.0 to 1.0
  notesPerBeat: number; // Base medium/hard density
  motif: number[]; // Lane contour hints 0-4
  subdivision?: RhythmSubdivision;
  rhythmPattern?: number[]; // 0 = rest, 1 = pick/note, 2 = accent/chord/sustain
  phraseBeats?: number; // Repeating bar length in beats (typically 4 or 8)
  phraseNotes?: GuitarPhraseNote[]; // Real pitched guitar phrase with exact sustain durations
  primaryStem?: ChartSourceStem | 'rest'; // Dominant detected stem for this time range
}

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface SongBlueprint {
  id: string;
  source: TrackSource;
  videoId?: string;
  title: string;
  artist: string;
  thumbnailUrl?: string;
  localCover?: string;
  bpm: number;
  beatGridOffsetSec?: number; // Exact downbeat #1 inside this audio/video
  timeSignature: string;
  musicalKey: string;
  guitarTuning: string;
  guitarStyle: string;
  firstGuitarBeatSec: number;
  durationSec: number;
  analysisSummary: string;
  sections: GuitarSection[];
  sources?: GroundedSource[];
  previewUrl?: string;
  genre?: string;
  instrument?: InstrumentMode;
  analyzedAt?: number;
  isFeatured?: boolean;
  // Used for local file & Google Drive analysis re-charting (real HPSS pitch MIDI, power-chord flag & measured sustain!)
  localAudioUrl?: string;
  driveFileId?: string;
  rawOnsets?: Array<{
    timeSec: number;
    strength: number;
    brightness: number;
    pitchMidi?: number;
    sustainSec?: number;
    isChord?: boolean;
    isSustainChange?: boolean;
    sustainChangeKind?: 'slide' | 'bend' | 'swell';
    isScream?: boolean;
    screamScore?: number;
    sourceStem?: ChartSourceStem;
  }>;
  // Used for instant Web Audio synth guitar backing tracks
  synthPreset?: 'drive' | 'metal' | 'indie';
}

export interface ChartNote {
  id: number;
  timeSec: number;
  lane: number;
  durationSec: number; // > 0 means sustain note
  isHopo: boolean;
  chordGroupId: number;
  sectionIndex: number;
  // Runtime mutable state for zero-GC engine loop
  state: 'pending' | 'holding' | 'hit' | 'missed';
  sustainProgress: number; // 0 to 1
}

export interface CompiledChart {
  songId: string;
  difficulty: Difficulty;
  laneCount: LaneCount;
  bpm: number;
  beatGridOffsetSec: number;
  durationSec: number;
  notes: ChartNote[];
  sections: GuitarSection[];
  guitarActiveRatio: number; // fraction of song where guitar plays
  peakNotesPerSec: number;
}

export interface GameHudSnapshot {
  phase: 'loading' | 'countdown' | 'playing' | 'paused' | 'ended';
  countdownValue: number;
  currentTimeSec: number;
  durationSec: number;
  score: number;
  combo: number;
  maxCombo: number;
  multiplier: number;
  rockMeter: number; // 0 to 100
  overdrive: number; // 0 to 100
  overdriveActive: boolean;
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  missCount: number;
  accuracy: number;
  sectionName: string;
  guitarActive: boolean;
  lastJudgment: HitJudgment | null;
  fps: number;
  grade: 'S+' | 'S' | 'A' | 'B' | 'C' | 'D' | 'F';
  failed?: boolean;
}

export interface PlayRecord {
  id: string;
  songId: string;
  title: string;
  artist: string;
  source: TrackSource;
  difficulty: Difficulty;
  laneCount: LaneCount;
  bpm: number;
  score: number;
  accuracy: number;
  maxCombo: number;
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  missCount: number;
  grade: 'S+' | 'S' | 'A' | 'B' | 'C' | 'D' | 'F';
  failed?: boolean;
  playedAt: number;
}

export interface LyricLine {
  startSec: number;
  endSec: number;
  text: string;
}

export interface SongLyrics {
  trackId: string;
  lines: LyricLine[];
  instrumental: boolean;
  generatedAt: number;
  source: 'gemini' | 'lrc' | 'lrclib' | 'embedded' | 'manual' | 'none';
  missing?: boolean;
  estimatedTiming?: boolean;
  autoCaptionStatus?: 'generating' | 'error' | 'unavailable';
  autoCaptionError?: string;
}

export interface AppSettings {
  audioOffsetMs: number; // -250 to +250
  defaultDifficulty: Difficulty;
  defaultLanes: LaneCount;
  defaultInstrument: InstrumentMode;
  highwaySpeed: number; // 0.8 to 1.6
  hapticsEnabled: boolean;
  hitSoundEnabled: boolean;
  captionsEnabled: boolean;
  fpsMode: FpsMode;
  controller: ControllerConfig;
}

export interface AlbumSongEntry {
  key: string; // Stable canonical id used for completion & unlock tracking
  trackNumber: number; // 1-based position inside the album
  title: string;
  artist: string;
  source: 'drive' | 'studio' | 'custom';
  coverUrl?: string;
  durationSec?: number;
  bpm?: number;
  ext?: string;
  driveTrack?: DriveTrack;
  blueprint?: SongBlueprint; // Present when already analyzed or built-in studio track
  completed: boolean;
}

export interface AlbumSummary {
  id: string;
  index: number; // 0-based album index
  title: string;
  coverUrl: string;
  heroUrl: string;
  songs: AlbumSongEntry[];
  completedCount: number;
  totalCount: number;
  unlocked: boolean;
  cleared: boolean;
}

export const LANE_META = [
  { name: 'Green', color: '#22C55E', glow: '#4ADE80', dim: '#14532D', shape: 'circle' as const, key4: 'D', key5: 'A' },
  { name: 'Red', color: '#EF4444', glow: '#F87171', dim: '#7F1D1D', shape: 'triangle' as const, key4: 'F', key5: 'S' },
  { name: 'Amber', color: '#F59E0B', glow: '#FBBF24', dim: '#78350F', shape: 'diamond' as const, key4: 'J', key5: 'D' },
  { name: 'Cobalt', color: '#3B82F6', glow: '#60A5FA', dim: '#1E3A8A', shape: 'square' as const, key4: 'K', key5: 'F' },
  { name: 'Violet', color: '#A855F7', glow: '#C084FC', dim: '#581C87', shape: 'star' as const, key4: 'L', key5: 'G' },
];
