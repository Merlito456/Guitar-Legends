import type {
  AlbumSongEntry,
  AlbumSummary,
  DriveTrack,
  SongBlueprint,
} from '../types/game';
import {
  COVER_ACOUSTIC,
  COVER_ROCK,
  COVER_SOLO,
  HERO_BG_ACOUSTIC,
  HERO_BG_ARENA,
  HERO_BG_STUDIO,
  STAGE_BG_IMAGE,
} from '../data/library';

export const SONGS_PER_ALBUM = 12;
export const ALBUM_6_FOLDER_ID = '13GYXO0CZI78WXwBmcYOfUvkDuYCDq489';

const ALBUM_COVERS = [COVER_ROCK, COVER_SOLO, COVER_ACOUSTIC, STAGE_BG_IMAGE];
const ALBUM_HEROES = [HERO_BG_ARENA, HERO_BG_STUDIO, HERO_BG_ACOUSTIC, STAGE_BG_IMAGE];

export function driveSongKey(driveFileId: string): string {
  return `drive-${driveFileId}-electric`;
}

export function isSongEntryCompleted(
  key: string,
  completedIds: ReadonlySet<string>,
  driveFileId?: string
): boolean {
  if (completedIds.has(key)) return true;
  if (driveFileId && completedIds.has(driveSongKey(driveFileId))) return true;
  return false;
}

/**
 * Automatically groups the base catalog into sequential albums of 12 songs each,
 * and appends the dedicated Album 6 Google Drive folder as Album 6.
 * Album 1 is always unlocked. Album N unlocks once every song in Album N - 1 is played.
 */
export function buildAlbums(params: {
  driveTracks: DriveTrack[];
  customSongs: SongBlueprint[];
  studioSongs: SongBlueprint[];
  completedSongIds: string[];
}): AlbumSummary[] {
  const { driveTracks, customSongs, studioSongs, completedSongIds } = params;
  const completedSet = new Set(completedSongIds);

  // Index analyzed custom charts by both exact id and driveFileId for instant matching
  const blueprintById = new Map<string, SongBlueprint>();
  const blueprintByDriveId = new Map<string, SongBlueprint>();
  for (const song of customSongs) {
    if (song.source === 'youtube') continue;
    blueprintById.set(song.id, song);
    if (song.driveFileId) {
      blueprintByDriveId.set(song.driveFileId, song);
    }
  }

  const seenKeys = new Set<string>();
  const rawEntries: Array<Omit<AlbumSongEntry, 'trackNumber' | 'completed'>> = [];
  const album6Entries: Array<Omit<AlbumSongEntry, 'trackNumber' | 'completed'>> = [];

  const toDriveEntry = (
    track: DriveTrack,
    coverIdx: number
  ): Omit<AlbumSongEntry, 'trackNumber' | 'completed'> => {
    const key = driveSongKey(track.id);
    const analyzed = blueprintByDriveId.get(track.id) ?? blueprintById.get(key);
    return {
      key,
      title: track.title,
      artist: track.folderTitle || 'Google Drive',
      source: 'drive',
      coverUrl: analyzed?.localCover || ALBUM_COVERS[coverIdx % 3],
      durationSec: analyzed?.durationSec,
      bpm: analyzed?.bpm,
      ext: track.ext,
      driveTrack: track,
      blueprint: analyzed,
    };
  };

  // 1. All Google Drive tracks sorted deterministically by title so album slots never shuffle.
  // Dedicated Album 6 folder tracks are kept separate so Albums 1–5 keep their exact tracklists.
  const sortedDrive = driveTracks
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));

  for (const track of sortedDrive) {
    const key = driveSongKey(track.id);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    if (track.folderId === ALBUM_6_FOLDER_ID) {
      album6Entries.push(toDriveEntry(track, album6Entries.length));
    } else {
      rawEntries.push(toDriveEntry(track, rawEntries.length));
    }
  }

  // 2. Any analyzed custom charts not already listed from the current Drive folders
  for (const song of customSongs) {
    if (song.source === 'youtube') continue;
    const key = song.driveFileId ? driveSongKey(song.driveFileId) : song.id;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    rawEntries.push({
      key,
      title: song.title,
      artist: song.artist,
      source: song.driveFileId ? 'drive' : 'custom',
      coverUrl: song.localCover || song.thumbnailUrl || COVER_SOLO,
      durationSec: song.durationSec,
      bpm: song.bpm,
      blueprint: song,
    });
  }

  // 3. Built-in instant-play Studio synth tracks
  for (const song of studioSongs) {
    if (song.source === 'youtube') continue;
    if (seenKeys.has(song.id)) continue;
    seenKeys.add(song.id);
    rawEntries.push({
      key: song.id,
      title: song.title,
      artist: song.artist,
      source: 'studio',
      coverUrl: song.localCover || song.thumbnailUrl || COVER_ROCK,
      durationSec: song.durationSec,
      bpm: song.bpm,
      blueprint: song,
    });
  }

  if (rawEntries.length === 0 && album6Entries.length === 0) return [];

  const albums: AlbumSummary[] = [];
  const totalAlbums = Math.ceil(rawEntries.length / SONGS_PER_ALBUM);

  for (let i = 0; i < totalAlbums; i++) {
    const start = i * SONGS_PER_ALBUM;
    const slice = rawEntries.slice(start, start + SONGS_PER_ALBUM);

    const songs: AlbumSongEntry[] = slice.map((entry, idx) => ({
      ...entry,
      trackNumber: idx + 1,
      completed: isSongEntryCompleted(entry.key, completedSet, entry.driveTrack?.id),
    }));

    const completedCount = songs.filter((s) => s.completed).length;
    const totalCount = songs.length;
    const cleared = totalCount > 0 && completedCount >= totalCount;
    const prevAlbum = i > 0 ? albums[i - 1] : null;
    const unlocked = i === 0 || Boolean(prevAlbum?.cleared);

    albums.push({
      id: `album-${i + 1}`,
      index: i,
      title: `Album ${i + 1}`,
      coverUrl: ALBUM_COVERS[i % ALBUM_COVERS.length],
      heroUrl: ALBUM_HEROES[i % ALBUM_HEROES.length],
      songs,
      completedCount,
      totalCount,
      unlocked,
      cleared,
    });
  }

  // Append the dedicated Album 6 Google Drive folder as a single cohesive album
  if (album6Entries.length > 0) {
    const i = albums.length;
    const songs: AlbumSongEntry[] = album6Entries.map((entry, idx) => ({
      ...entry,
      trackNumber: idx + 1,
      completed: isSongEntryCompleted(entry.key, completedSet, entry.driveTrack?.id),
    }));
    const completedCount = songs.filter((s) => s.completed).length;
    const totalCount = songs.length;
    const cleared = totalCount > 0 && completedCount >= totalCount;
    const prevAlbum = i > 0 ? albums[i - 1] : null;
    const unlocked = i === 0 || Boolean(prevAlbum?.cleared);

    albums.push({
      id: 'album-6',
      index: i,
      title: 'Album 6',
      coverUrl: ALBUM_COVERS[i % ALBUM_COVERS.length],
      heroUrl: ALBUM_HEROES[i % ALBUM_HEROES.length],
      songs,
      completedCount,
      totalCount,
      unlocked,
      cleared,
    });
  }

  return albums;
}

export function findSongAlbumContext(
  albums: AlbumSummary[],
  song: SongBlueprint
): { album: AlbumSummary; entry: AlbumSongEntry } | null {
  const targetKey = song.driveFileId ? driveSongKey(song.driveFileId) : song.id;
  for (const album of albums) {
    const entry = album.songs.find(
      (s) => s.key === targetKey || s.key === song.id || (song.driveFileId && s.driveTrack?.id === song.driveFileId)
    );
    if (entry) return { album, entry };
  }
  return null;
}
