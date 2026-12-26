import type {
  AlbumSongEntry,
  AlbumSummary,
  DriveTrack,
  SongBlueprint,
} from '../types/game';
import {
  CHAR_BG_BAND,
  CHAR_BG_ENCORE,
  CHAR_BG_LEAD_GUITARIST,
  CHAR_BG_PRODUCER,
  CHAR_BG_REHEARSAL,
  CHAR_BG_STAGE,
  COVER_ACOUSTIC,
  COVER_ROCK,
  COVER_SOLO,
  STAGE_BG_IMAGE,
} from '../data/library';

export const DEFAULT_ARTIST = 'Guitar Legends';
export const SONGS_PER_ALBUM = 12;

export interface FixedAlbumDefinition {
  id: string;
  title: string;
  trackKeys: readonly string[];
}

export interface DedicatedAlbumFolderDefinition {
  id: string;
  title: string;
  folderId: string;
}

/**
 * Albums 1–5 are permanently pinned so their tracklists and unlock order never shift.
 */
export const FIXED_ALBUMS: readonly FixedAlbumDefinition[] = [
  {
    id: 'album-1',
    title: 'Album 1',
    trackKeys: [
      'drive-12LTAPV52Lq6zI_8YNoLcyqa2ZXb8B8wm-electric', // Against the Glass
      'drive-1gebIxUhILY0SlWOnPvOJc9UTvitHz2y3-electric', // Asphalt Anchor (V2)
      'drive-1uC-0ZaEnDkvSxM8H_5gB7_GM7uEIG0E1-electric', // Bitter Truth (Take 2)
      'drive-1eJ-B80oVoZeKnLAkYxRQfES07k0Tn1lW-electric', // Blood and Gasoline (V1)
      'drive-1aiUoCmPWGHFQ_GQe-cnlnaXSVTOU0eVW-electric', // Broken Promises (V2)
      'drive-1_6ZekurkvqeJ2N873zPE53nUO7JEre3_-electric', // Buried in the Clay (V1)
      'drive-1OE7Wu5UG87L4tYOP3ICE8mmCMDvXsbsm-electric', // Calm Down (Version 2)
      'drive-1PUJCGKc7Xe517BeIMyzCUop1QAFSCULr-electric', // Canyon Flood (V1)
      'drive-1adxyzu5frIqg7iJlEOv3duwxvdXu8-F4-electric', // Don't Leave Me Dancing Alone
      'drive-1MHYLotpjbkKyS8dpgp0jE-brMboObkIz-electric', // Don't Walk Away
      'drive-1gSVqulw7LEJDYvssvMpk2_EGhY20TFcy-electric', // Drowning by Degrees (V1)
      'drive-1-8LerDK6YsJACDXTPJr43fJMNJxQzeTu-electric', // Fade Out (Take 2)
    ],
  },
  {
    id: 'album-2',
    title: 'Album 2',
    trackKeys: [
      'drive-1ZbGq5lxzF__hZvD7NLjkN4efCywusGLX-electric', // Fall Apart (Version 1)
      'drive-1qe8-dQqHarjJN2qqkc0cCzX8ci7wX6ar-electric', // Floorboards
      'drive-119by-vYcKp2bqMvpX2Sni9nxMc2diE3J-electric', // Heal (Arpeggio Take 2)
      'drive-1-jS46e3vIQg68bD2v5iqgCFTUij_r8Yv-electric', // Heart of Wild (V2)
      'drive-1GWCXJ1ISxuUGcNm77QpOnK4zfvmqlZft-electric', // Heavy Hand (V2)
      'drive-1qOtOjZlsMIVjmtjq9ctKfoq8wJXONoQ6-electric', // Heavy Kind of Love (Solo Intro)
      'drive-1pBijKlORAVhSABCGG2h7wIsFWPSSU-xL-electric', // Hold the Weight
      'drive-1kmLUUvnXA-PFfvkMyZZ7_z-4sMSgwMgJ-electric', // Intertwined (V2)
      'drive-1LdGKS0qlPgXpQ-GkTlnWx9YmyERsV2HN-electric', // Iron and Bone (V2)
      'drive-17Hm4w1tnI90r30KQubDzyYglMJnb0vW7-electric', // Iron Wall (V2)
      'drive-1DBIwBi31VXvds0UPvreFYaCXhEEpuHQ_-electric', // Just Look At Me
      'drive-1xt4q2ZJKmRc81pURhT8txObQxfl70nol-electric', // Last Night in July
    ],
  },
  {
    id: 'album-3',
    title: 'Album 3',
    trackKeys: [
      'drive-1HjLlZRpZrsdGlX28rZbsxrWEUg_ngiZU-electric', // Let You Go (Crying Arpeggios Take 1)
      'drive-1sFHnT7J_ZHbL9fEdTYCCVQpt8AZse9aB-electric', // Love's Heavy Fever
      'drive-1y3wXV7dVJxONeHwJBwOE6XLMRh6ODDcN-electric', // Marrow Burn (V1)
      'drive-1YyJQHikJeSQiacxRy1Q93cJ8Bw5Lq0Rg-electric', // My Rianne
      'drive-1FjCgPY_mBvjIdr5XR4MH5u9Z4xzGCWru-electric', // Never Mine (Take 2)
      'drive-1hs6y5yY9Np7tA1KIU4oFle4vYmjh1OZ--electric', // Nocturnal Sovereignty (V2)
      'drive-1dollG0zMhYGjKqEzw4I4IzyoS3GptPEi-electric', // One More Night Will Do
      'drive-1xorFhhY8IPF97w9ppBunT_A1MPRXQWn2-electric', // Only You
      'drive-16Kp0LzLLJo1gYKJLMze_T96U3MKnviKK-electric', // Part of the Rain (V1)
      'drive-1-Yj54JNHuOT2xbLeSjcKbdm6m6GS0Grp-electric', // Quiet Sanctuary
      'drive-1fnXBP3JVJxJjvOSYZ85923FQUEN1FN6F-electric', // Rough Weave (V3)
      'drive-1eZjM7fBadGayRoqrUSvuOa-4v-3mJHkZ-electric', // Safe in Your Grace
    ],
  },
  {
    id: 'album-4',
    title: 'Album 4',
    trackKeys: [
      'drive-1tmBj5lzfxw29m_d4_F77kJPYDQP3PNcJ-electric', // Safe Tonight
      'drive-182M2uC8aUurJNwWRwiIjJR_VlP9hNH1N-electric', // Same Scars (V1)
      'drive-1Faiscwt87uW2Inal4ze6xKjn860NDytO-electric', // Silver and Smoke (V2)
      'drive-17nyYip0MLlo1rKoNCbFeXpv7u8P4kaM2-electric', // Simply Here (V2)
      'drive-1-75QjSeDlgh2tweQsT2s8tkHrYpnezae-electric', // Sooner Than You Think (Take 1)
      'drive-1nPh-MYhkdTsYjHUgL46VNlnmeOX18l0U-electric', // Stay Close (Take 3)
      'drive-1tMeT5E71StIrmV8Cdm-5LLPZ3L-rldYS-electric', // Stay Till the Morning
      'drive-1P6d07V1c9AwIeyIwgO2WvPQIvoTbtuo1-electric', // Staying Right Here
      'drive-1qbHeYJJ96DG5L0aeL6NEFEGTwdt_jqXW-electric', // Still Here (V1)
      'drive-12SdwxJS3_qM5fWCZ4LfzXpR9dAecsyVK-electric', // Sweet Lie (Take 1)
      'drive-1lNYOlsjL4IkVYeTHLOUpCZIH1RWAMHxM-electric', // The Arrangement (V2)
      'drive-1JKRCzrC0v7tYkNkcCdx2wX6Q49-BHigR-electric', // The High Ground (Alternate)
    ],
  },
  {
    id: 'album-5',
    title: 'Album 5',
    trackKeys: [
      'drive-16UC8b6U4e-KZCRqebZj35h7MvtZj-coa-electric', // The Surface
      'drive-1CSEpqwL5JXlHP4LLbkc8W6-m5w4_KF0u-electric', // The Word I Gave (V2)
      'drive-1VG9nJdlC2r84YNNPhbiVaUw1KX66WYMo-electric', // The_Constant_Flame
      'drive-1ymKA82S7cv_NPFGDvi0YapXYPyEWn2xx-electric', // Too Late Now (Fresh Take 1)
      'drive-1tgaeF0O2DUAcuwoPny2AuVqCrAbtBPrQ-electric', // Unbreakable Connection
      'drive-17SF16iLI-hV5qgYNkiK5bbdhQZpuvI6Q-electric', // Vector Shift (V2)
      'drive-1MN18NkopU2infjN3v3Ai5OPFxceqMhSe-electric', // Velocity of Loss (V1)
      'drive-1GM46kudfYGjOX6CdY8P-CWz4GJZ0u33o-electric', // Where Did We Go Wrong
      'drive-1ia7JhpbIjo_LN4Vo-YNqw9O1ckMLl_XF-electric', // Wide Open
      'synth-crimson-drive', // Amber Overdrive
      'synth-indie-spark', // Copper Strings
    ],
  },
];

/**
 * Standard folder-to-album mapping for Album 6 and all future albums.
 * Each Drive folder maps 1-to-1 to its own album without affecting earlier albums.
 */
export const DEDICATED_ALBUM_FOLDERS: readonly DedicatedAlbumFolderDefinition[] = [
  {
    id: 'album-6',
    title: 'Album 6',
    folderId: '13GYXO0CZI78WXwBmcYOfUvkDuYCDq489',
  },
];

const ALBUM_COVERS = [COVER_ROCK, COVER_SOLO, COVER_ACOUSTIC, STAGE_BG_IMAGE];
const ALBUM_HEROES = [
  CHAR_BG_LEAD_GUITARIST,
  CHAR_BG_STAGE,
  CHAR_BG_BAND,
  CHAR_BG_REHEARSAL,
  CHAR_BG_PRODUCER,
  CHAR_BG_ENCORE,
];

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
 * Builds the album progression with:
 * - Albums 1–5 strictly pinned to FIXED_ALBUMS (exact order, never shifts)
 * - Album 6+ strictly following their dedicated Google Drive folders (standard rule)
 * - All song entries normalized to artist "Guitar Legends"
 * - Any future unpinned/overflow tracks appended after dedicated albums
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
    const normalized: SongBlueprint = { ...song, artist: DEFAULT_ARTIST };
    blueprintById.set(normalized.id, normalized);
    if (normalized.driveFileId) {
      blueprintByDriveId.set(normalized.driveFileId, normalized);
    }
  }

  // Index every available song entry by its canonical key
  const entryByKey = new Map<string, Omit<AlbumSongEntry, 'trackNumber' | 'completed'>>();
  const dedicatedByFolder = new Map<string, Array<Omit<AlbumSongEntry, 'trackNumber' | 'completed'>>>();
  const dedicatedFolderIds = new Set(DEDICATED_ALBUM_FOLDERS.map((f) => f.folderId));

  const sortedDrive = driveTracks
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));

  let driveCoverCounter = 0;
  for (const track of sortedDrive) {
    const key = driveSongKey(track.id);
    if (entryByKey.has(key)) continue;
    const analyzed = blueprintByDriveId.get(track.id) ?? blueprintById.get(key);
    const entry: Omit<AlbumSongEntry, 'trackNumber' | 'completed'> = {
      key,
      title: track.title,
      artist: DEFAULT_ARTIST,
      source: 'drive',
      coverUrl: analyzed?.localCover || ALBUM_COVERS[driveCoverCounter % 3],
      durationSec: analyzed?.durationSec,
      bpm: analyzed?.bpm,
      ext: track.ext,
      driveTrack: { ...track, folderTitle: DEFAULT_ARTIST },
      blueprint: analyzed,
    };
    driveCoverCounter += 1;
    entryByKey.set(key, entry);

    if (track.folderId && dedicatedFolderIds.has(track.folderId)) {
      const bucket = dedicatedByFolder.get(track.folderId) ?? [];
      bucket.push(entry);
      dedicatedByFolder.set(track.folderId, bucket);
    }
  }

  for (const song of customSongs) {
    if (song.source === 'youtube') continue;
    const key = song.driveFileId ? driveSongKey(song.driveFileId) : song.id;
    if (entryByKey.has(key)) continue;
    const normalized: SongBlueprint = { ...song, artist: DEFAULT_ARTIST };
    entryByKey.set(key, {
      key,
      title: normalized.title,
      artist: DEFAULT_ARTIST,
      source: normalized.driveFileId ? 'drive' : 'custom',
      coverUrl: normalized.localCover || normalized.thumbnailUrl || COVER_SOLO,
      durationSec: normalized.durationSec,
      bpm: normalized.bpm,
      blueprint: normalized,
    });
  }

  for (const song of studioSongs) {
    if (song.source === 'youtube') continue;
    if (entryByKey.has(song.id)) continue;
    const normalized: SongBlueprint = { ...song, artist: DEFAULT_ARTIST };
    entryByKey.set(song.id, {
      key: normalized.id,
      title: normalized.title,
      artist: DEFAULT_ARTIST,
      source: 'studio',
      coverUrl: normalized.localCover || normalized.thumbnailUrl || COVER_ROCK,
      durationSec: normalized.durationSec,
      bpm: normalized.bpm,
      blueprint: normalized,
    });
  }

  if (entryByKey.size === 0) return [];

  const albums: AlbumSummary[] = [];
  const usedKeys = new Set<string>();

  const pushAlbum = (
    id: string,
    title: string,
    rawList: Array<Omit<AlbumSongEntry, 'trackNumber' | 'completed'>>
  ) => {
    if (rawList.length === 0) return;
    const i = albums.length;
    const songs: AlbumSongEntry[] = rawList.map((entry, idx) => {
      usedKeys.add(entry.key);
      return {
        ...entry,
        artist: DEFAULT_ARTIST,
        trackNumber: idx + 1,
        completed: isSongEntryCompleted(entry.key, completedSet, entry.driveTrack?.id),
      };
    });
    const completedCount = songs.filter((s) => s.completed).length;
    const totalCount = songs.length;
    const cleared = totalCount > 0 && completedCount >= totalCount;
    const prevAlbum = i > 0 ? albums[i - 1] : null;
    const unlocked = i === 0 || Boolean(prevAlbum?.cleared);

    albums.push({
      id,
      index: i,
      title,
      coverUrl: ALBUM_COVERS[i % ALBUM_COVERS.length],
      heroUrl: ALBUM_HEROES[i % ALBUM_HEROES.length],
      songs,
      completedCount,
      totalCount,
      unlocked,
      cleared,
    });
  };

  // 1. Fixed Albums 1–5 (exact pinned order)
  for (const fixed of FIXED_ALBUMS) {
    const resolved: Array<Omit<AlbumSongEntry, 'trackNumber' | 'completed'>> = [];
    for (const key of fixed.trackKeys) {
      const entry = entryByKey.get(key);
      if (entry && !usedKeys.has(key)) {
        resolved.push(entry);
      }
    }
    pushAlbum(fixed.id, fixed.title, resolved);
  }

  // 2. Dedicated folder-backed Albums (Album 6 and any future folders)
  for (const folderDef of DEDICATED_ALBUM_FOLDERS) {
    const rawList = (dedicatedByFolder.get(folderDef.folderId) ?? []).filter(
      (e) => !usedKeys.has(e.key)
    );
    pushAlbum(folderDef.id, folderDef.title, rawList);
  }

  // 3. Any extra unpinned tracks added later (appended after dedicated albums so 1–6 stay fixed)
  const overflow = Array.from(entryByKey.values()).filter((e) => !usedKeys.has(e.key));
  if (overflow.length > 0) {
    const overflowAlbums = Math.ceil(overflow.length / SONGS_PER_ALBUM);
    for (let j = 0; j < overflowAlbums; j++) {
      const slice = overflow.slice(j * SONGS_PER_ALBUM, (j + 1) * SONGS_PER_ALBUM);
      const nextNum = albums.length + 1;
      pushAlbum(`album-${nextNum}`, `Album ${nextNum}`, slice);
    }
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
      (s) =>
        s.key === targetKey ||
        s.key === song.id ||
        (song.driveFileId && s.driveTrack?.id === song.driveFileId)
    );
    if (entry) return { album, entry };
  }
  return null;
}
