import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  AppTab,
  BandProfile,
  Difficulty,
  DriveTrack,
  LaneCount,
  PlayRecord,
  SongBlueprint,
} from './types/game';
import { CURATED_LIBRARY, CHAR_BG_ENCORE } from './data/library';
import { DEFAULT_CONTROLLER_CONFIG } from './engine/GamepadManager';
import { ConsoleTopBar } from './components/ConsoleTopBar';
import { ConsoleRadio, type ConsoleRadioHandle } from './components/ConsoleRadio';
import { PlayView } from './components/PlayView';
import { UnlockedSongsView } from './components/UnlockedSongsView';
import { MasterSongListView } from './components/MasterSongListView';
import { BandView } from './components/BandView';
import { MultiplayerView } from './components/MultiplayerView';
import { HistoryView } from './components/HistoryView';
import { SongLaunchSheet } from './components/SongLaunchSheet';
import { CalibrationSheet } from './components/CalibrationSheet';
import { GameplayView } from './components/GameplayView';
import { AnimatedCharacterBackdrop } from './components/AnimatedCharacterBackdrop';
import { buildAlbums, DEFAULT_ARTIST, driveSongKey, findSongAlbumContext } from './utils/albums';
import { prepareEntryBlueprint } from './utils/prepareEntry';
import { installNativeAppLock } from './utils/nativeAppLock';
import { installAutoFullscreen, isFullscreenActive, toggleFullscreen } from './utils/fullscreen';
import { useGamepadUI } from './hooks/useGamepadUI';
import { useMultiplayer } from './hooks/useMultiplayer';
import { useAuth } from './hooks/useAuth';
import { AuthModal } from './components/AuthModal';
import type { MultiplayerSongRef } from './types/multiplayer';
import type { SyncedProgressPayload } from './types/auth';

const STORAGE_KEYS = {
  settings: 'fretline_settings_v1',
  customSongs: 'fretline_custom_songs_v1',
  history: 'fretline_history_v1',
  completedSongs: 'fretline_completed_songs_v1',
  favoriteSongs: 'fretline_favorite_songs_v1',
  band: 'fretline_band_v1',
  mpName: 'fretline_mp_name_v1',
  mpAccent: 'fretline_mp_accent_v1',
};

function songFavoriteKey(song: SongBlueprint): string {
  return song.driveFileId ? driveSongKey(song.driveFileId) : song.id;
}

const DEFAULT_SETTINGS: AppSettings = {
  audioOffsetMs: 0,
  defaultDifficulty: 'medium',
  defaultLanes: 4,
  defaultInstrument: 'electric',
  highwaySpeed: 1.1,
  hapticsEnabled: true,
  hitSoundEnabled: false,
  captionsEnabled: true,
  fpsMode: 'auto',
  controller: DEFAULT_CONTROLLER_CONFIG,
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mergeProgressData(
  local: SyncedProgressPayload,
  cloud: SyncedProgressPayload
): SyncedProgressPayload {
  const completedSet = new Set<string>([
    ...(local.completedSongIds ?? []),
    ...(cloud.completedSongIds ?? []),
  ]);
  const favoriteSet = new Set<string>([
    ...(cloud.favoriteSongIds ?? []),
    ...(local.favoriteSongIds ?? []),
  ]);
  const historyMap = new Map<string, PlayRecord>();
  for (const r of [...(cloud.history ?? []), ...(local.history ?? [])]) {
    if (r && typeof r.id === 'string' && !historyMap.has(r.id)) {
      historyMap.set(r.id, { ...r, artist: DEFAULT_ARTIST });
    }
  }
  const mergedHistory = Array.from(historyMap.values())
    .sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0))
    .slice(0, 50);

  return {
    completedSongIds: Array.from(completedSet),
    favoriteSongIds: Array.from(favoriteSet),
    history: mergedHistory,
    band: cloud.band ?? local.band ?? null,
    settings: cloud.settings
      ? local.settings
        ? { ...local.settings, ...cloud.settings }
        : cloud.settings
      : local.settings,
    updatedAt: Math.max(cloud.updatedAt ?? 0, Date.now()),
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('play');
  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = readStorage<Partial<AppSettings>>(STORAGE_KEYS.settings, {});
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      hitSoundEnabled: false,
      captionsEnabled: saved.captionsEnabled !== false,
      controller: {
        ...DEFAULT_CONTROLLER_CONFIG,
        ...(saved.controller ?? {}),
      },
    };
  });
  const [customSongs, setCustomSongs] = useState<SongBlueprint[]>(() =>
    readStorage<SongBlueprint[]>(STORAGE_KEYS.customSongs, [])
      .filter((s) => s.source !== 'local' && s.source !== 'youtube')
      .map((s) => ({ ...s, artist: DEFAULT_ARTIST }))
  );
  const [history, setHistory] = useState<PlayRecord[]>(() =>
    readStorage<PlayRecord[]>(STORAGE_KEYS.history, []).map((r) => ({
      ...r,
      artist: DEFAULT_ARTIST,
    }))
  );
  const [completedSongIds, setCompletedSongIds] = useState<string[]>(() => {
    const stored = readStorage<string[]>(STORAGE_KEYS.completedSongs, []);
    const allHistory = readStorage<PlayRecord[]>(STORAGE_KEYS.history, []);
    const passedIds = new Set(
      allHistory.filter((r) => !r.failed && r.grade !== 'F').map((r) => r.songId)
    );
    const failedIds = new Set(
      allHistory.filter((r) => r.failed || r.grade === 'F').map((r) => r.songId)
    );
    const validStored = stored.filter((id) => passedIds.has(id) || !failedIds.has(id));
    return Array.from(new Set([...validStored, ...passedIds]));
  });

  const [favoriteSongIds, setFavoriteSongIds] = useState<string[]>(() => {
    const stored = readStorage<unknown>(STORAGE_KEYS.favoriteSongs, []);
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  });
  const [band, setBand] = useState<BandProfile | null>(() => {
    const stored = readStorage<Partial<BandProfile> | null>(STORAGE_KEYS.band, null);
    if (!stored || typeof stored.name !== 'string' || !stored.name.trim()) return null;
    return {
      name: stored.name.trim(),
      tagline: typeof stored.tagline === 'string' ? stored.tagline : '',
      genre: typeof stored.genre === 'string' ? stored.genre : 'Classic Rock',
      accentColor: typeof stored.accentColor === 'string' ? stored.accentColor : '#F59E0B',
      emblem: stored.emblem ?? 'guitar',
      formedAt: typeof stored.formedAt === 'number' ? stored.formedAt : Date.now(),
    };
  });

  // Shared Google Drive library state (used by Albums & Random Radio)
  const [driveTracks, setDriveTracks] = useState<DriveTrack[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveLoadedOnce, setDriveLoadedOnce] = useState(false);

  // Random autoplay radio state
  const [radioEnabled, setRadioEnabled] = useState(true);
  const [radioDockOpen, setRadioDockOpen] = useState(true);
  const [radioPlaying, setRadioPlaying] = useState(false);
  const [masterPreviewActive, setMasterPreviewActive] = useState(false);

  const [selectedSong, setSelectedSong] = useState<SongBlueprint | null>(null);
  const [calibrationOpen, setCalibrationOpen] = useState(false);
  const [calibrationTab, setCalibrationTab] = useState<'sync' | 'controller'>('sync');
  const radioRef = useRef<ConsoleRadioHandle | null>(null);
  const [activeSession, setActiveSession] = useState<{
    song: SongBlueprint;
    difficulty: Difficulty;
    lanes: LaneCount;
    isMultiplayer?: boolean;
  } | null>(null);
  const [sessionUnlockBanner, setSessionUnlockBanner] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isFullscreenActive());

  const [mpPlayerName, setMpPlayerName] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.mpName);
      if (saved && saved.trim()) return saved.trim().slice(0, 24);
    } catch {
      // ignore
    }
    return '';
  });
  const [mpAccentColor, setMpAccentColor] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.mpAccent);
      if (saved && /^#[0-9A-F]{6}$/i.test(saved)) return saved.toUpperCase();
    } catch {
      // ignore
    }
    return '#F59E0B';
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const hydratedRef = useRef(false);
  const skipNextSyncRef = useRef(false);
  const localProgressRef = useRef<SyncedProgressPayload>({
    completedSongIds: [],
    favoriteSongIds: [],
    history: [],
    band: null,
    settings: null,
  });
  localProgressRef.current = {
    completedSongIds,
    favoriteSongIds,
    history,
    band,
    settings: {
      audioOffsetMs: settings.audioOffsetMs,
      defaultDifficulty: settings.defaultDifficulty,
      defaultLanes: settings.defaultLanes,
      highwaySpeed: settings.highwaySpeed,
      hapticsEnabled: settings.hapticsEnabled,
      captionsEnabled: settings.captionsEnabled,
      fpsMode: settings.fpsMode,
    },
  };

  const applyMergedProgress = useCallback((merged: SyncedProgressPayload) => {
    skipNextSyncRef.current = true;
    setCompletedSongIds(merged.completedSongIds);
    setFavoriteSongIds(merged.favoriteSongIds);
    setHistory(merged.history);
    setBand(merged.band);
    if (merged.settings) {
      setSettings((prev) => ({
        ...prev,
        ...merged.settings,
      }));
    }
    hydratedRef.current = true;
  }, []);

  const auth = useAuth((cloudProgress) => {
    const merged = mergeProgressData(localProgressRef.current, cloudProgress);
    applyMergedProgress(merged);
  });

  const handleAuthLogin = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      const cloudProgress = await auth.login({ username, password });
      if (cloudProgress) {
        const localSnap = localProgressRef.current;
        const merged = mergeProgressData(localSnap, cloudProgress);
        applyMergedProgress(merged);
        const cloudHadAllCompleted = localSnap.completedSongIds.every((id) =>
          cloudProgress.completedSongIds.includes(id)
        );
        const cloudHadAllFavs = localSnap.favoriteSongIds.every((id) =>
          cloudProgress.favoriteSongIds.includes(id)
        );
        const cloudHistIds = new Set(cloudProgress.history.map((r) => r.id));
        const cloudHadAllHist = localSnap.history.every((r) => cloudHistIds.has(r.id));
        if (
          !cloudHadAllCompleted ||
          !cloudHadAllFavs ||
          !cloudHadAllHist ||
          (!cloudProgress.band && Boolean(localSnap.band))
        ) {
          void auth.saveProgress(merged);
        }
        return true;
      }
      return false;
    },
    [auth, applyMergedProgress]
  );

  const handleAuthRegister = useCallback(
    async (params: {
      username: string;
      password: string;
      displayName: string;
      accentColor: string;
    }): Promise<boolean> => {
      const saved = await auth.register({
        ...params,
        progress: localProgressRef.current,
      });
      if (!saved) return false;
      const merged = mergeProgressData(localProgressRef.current, saved);
      applyMergedProgress(merged);
      setMpPlayerName(params.displayName);
      setMpAccentColor(params.accentColor);
      return true;
    },
    [auth, applyMergedProgress]
  );

  const handleSyncNow = useCallback(async () => {
    if (!auth.user) return;
    await auth.saveProgress(localProgressRef.current);
  }, [auth]);

  // Reset hydration marker on logout & leave multiplayer session if active
  useEffect(() => {
    if (!auth.user) {
      hydratedRef.current = false;
      setActiveSession((prev) => (prev?.isMultiplayer ? null : prev));
    }
  }, [auth.user]);

  // Debounced cloud progress sync whenever local progress changes while logged in
  useEffect(() => {
    if (!auth.user || !hydratedRef.current) return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void auth.saveProgress(localProgressRef.current);
    }, 1200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    auth.user?.id,
    completedSongIds,
    favoriteSongIds,
    history,
    band,
    settings.audioOffsetMs,
    settings.defaultDifficulty,
    settings.defaultLanes,
    settings.highwaySpeed,
    settings.hapticsEnabled,
    settings.captionsEnabled,
    settings.fpsMode,
  ]);

  const effectiveMpName = (
    auth.user?.displayName ||
    mpPlayerName.trim() ||
    band?.name ||
    'Guitarist'
  ).slice(0, 24);
  const effectiveMpAccent = auth.user?.accentColor || mpAccentColor || band?.accentColor || '#F59E0B';
  const mp = useMultiplayer({
    name: effectiveMpName,
    accentColor: effectiveMpAccent,
    authToken: auth.authToken,
  });

  const [mpPrepareStatus, setMpPrepareStatus] = useState<string | null>(null);
  const [mpPrepareProgress, setMpPrepareProgress] = useState(0);
  const [mpPrepareError, setMpPrepareError] = useState<string | null>(null);
  const mpPreparedKeyRef = useRef<string | null>(null);
  const mpPreparedBlueprintRef = useRef<SongBlueprint | null>(null);

  const lockStateRef = useRef({
    hasActiveSession: false,
    hasSelectedSong: false,
    hasCalibration: false,
    hasAuthModal: false,
    activeTab: 'play' as AppTab,
  });
  lockStateRef.current = {
    hasActiveSession: Boolean(activeSession),
    hasSelectedSong: Boolean(selectedSong),
    hasCalibration: calibrationOpen,
    hasAuthModal: authModalOpen,
    activeTab,
  };

  useEffect(() => {
    return installNativeAppLock({
      isGameplayActive: () => lockStateRef.current.hasActiveSession,
      onBackAction: () => {
        const cur = lockStateRef.current;
        if (cur.hasAuthModal) {
          setAuthModalOpen(false);
        } else if (cur.hasCalibration) {
          setCalibrationOpen(false);
        } else if (cur.hasSelectedSong) {
          setSelectedSong(null);
        } else if (cur.hasActiveSession) {
          setSessionUnlockBanner(null);
          setActiveSession(null);
        } else if (cur.activeTab !== 'play') {
          setActiveTab('play');
        }
      },
    });
  }, []);

  useEffect(() => {
    return installAutoFullscreen((active) => setIsFullscreen(active));
  }, []);

  useGamepadUI({
    enabled: !activeSession,
    onBack: () => {
      if (authModalOpen) {
        setAuthModalOpen(false);
      } else if (calibrationOpen) {
        setCalibrationOpen(false);
      } else if (selectedSong) {
        setSelectedSong(null);
      } else if (activeTab !== 'play') {
        setActiveTab('play');
      }
    },
    onSwitchTab: (dir) => {
      if (calibrationOpen) {
        setCalibrationTab((prev) => (prev === 'sync' ? 'controller' : 'sync'));
      } else if (!selectedSong) {
        const order: AppTab[] = ['play', 'songs', 'master', 'band', 'multi', 'history'];
        setActiveTab((prev) => {
          const idx = order.indexOf(prev);
          const next = (idx + dir + order.length) % order.length;
          return order[next];
        });
      }
    },
    onToggleSettings: () => setCalibrationOpen((prev) => !prev),
    onToggleRadioPlay: () => {
      if (radioRef.current) radioRef.current.togglePlay();
      else setRadioEnabled((prev) => !prev);
    },
    onToggleRadioDock: () => setRadioDockOpen((prev) => !prev),
    onRadioSkip: () => radioRef.current?.skipNext(),
    onRadioMute: () => radioRef.current?.toggleMute(),
  });

  const loadDriveLibrary = useCallback(async () => {
    setDriveLoading(true);
    setDriveError(null);
    try {
      const res = await fetch('/api/drive/folder');
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Drive API endpoint is unavailable on this host (expected JSON).');
      }
      const data = (await res.json()) as {
        files?: DriveTrack[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not load Google Drive folders.');
      }
      setDriveTracks(data.files ?? []);
      setDriveLoadedOnce(true);
      if ((data.files ?? []).length === 0) {
        setDriveError('No MP3, WAV, M4A, OGG, FLAC, or AAC files found.');
      }
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Failed to load Google Drive library.');
      setDriveLoadedOnce(true);
    } finally {
      setDriveLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!driveLoadedOnce && !driveLoading) {
      void loadDriveLibrary();
    }
  }, [driveLoadedOnce, driveLoading, loadDriveLibrary]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    } catch {
      // ignore storage quota
    }
  }, [settings]);

  useEffect(() => {
    try {
      // Skip ephemeral blob URLs and disabled YouTube charts
      const persistable = customSongs.filter((s) => s.source !== 'local' && s.source !== 'youtube');
      localStorage.setItem(STORAGE_KEYS.customSongs, JSON.stringify(persistable));
    } catch {
      // ignore storage quota
    }
  }, [customSongs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history.slice(0, 50)));
    } catch {
      // ignore storage quota
    }
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.completedSongs, JSON.stringify(completedSongIds));
    } catch {
      // ignore storage quota
    }
  }, [completedSongIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.favoriteSongs, JSON.stringify(favoriteSongIds));
    } catch {
      // ignore storage quota
    }
  }, [favoriteSongIds]);

  useEffect(() => {
    try {
      if (band) {
        localStorage.setItem(STORAGE_KEYS.band, JSON.stringify(band));
      } else {
        localStorage.removeItem(STORAGE_KEYS.band);
      }
    } catch {
      // ignore storage quota
    }
  }, [band]);

  const handleToggleFavorite = useCallback((songKey: string) => {
    setFavoriteSongIds((prev) =>
      prev.includes(songKey) ? prev.filter((id) => id !== songKey) : [...prev, songKey]
    );
  }, []);

  const handleMoveFavorite = useCallback((songKey: string, dir: -1 | 1) => {
    setFavoriteSongIds((prev) => {
      const idx = prev.indexOf(songKey);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = prev.slice();
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  }, []);

  const playableCuratedSongs = useMemo(
    () => CURATED_LIBRARY.filter((s) => s.source !== 'youtube'),
    []
  );

  const albums = useMemo(
    () =>
      buildAlbums({
        driveTracks,
        customSongs,
        studioSongs: playableCuratedSongs,
        completedSongIds,
      }),
    [driveTracks, customSongs, playableCuratedSongs, completedSongIds]
  );

  const playedSongIds = useMemo(() => {
    const ids = new Set<string>(completedSongIds);
    for (const r of history) {
      ids.add(r.songId);
    }
    return ids;
  }, [completedSongIds, history]);

  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const handleSongAnalyzed = useCallback((song: SongBlueprint) => {
    setCustomSongs((prev) => [song, ...prev.filter((item) => item.id !== song.id)]);
  }, []);

  const mpSongPool = useMemo<MultiplayerSongRef[]>(() => {
    const out: MultiplayerSongRef[] = [];
    const seen = new Set<string>();
    for (const album of albums) {
      for (const entry of album.songs) {
        if (seen.has(entry.key)) continue;
        seen.add(entry.key);
        out.push({
          key: entry.key,
          title: entry.title,
          artist: entry.artist,
          source: entry.driveTrack ? 'drive' : 'studio',
          driveId: entry.driveTrack?.id,
          ext: entry.ext ?? entry.driveTrack?.ext,
        });
      }
    }
    return out;
  }, [albums]);

  useEffect(() => {
    try {
      if (mpPlayerName.trim()) localStorage.setItem(STORAGE_KEYS.mpName, mpPlayerName.trim());
    } catch {
      // ignore
    }
  }, [mpPlayerName]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.mpAccent, mpAccentColor);
    } catch {
      // ignore
    }
  }, [mpAccentColor]);

  const albumsRef = useRef(albums);
  albumsRef.current = albums;
  const mpReportPreparedRef = useRef(mp.reportPrepared);
  mpReportPreparedRef.current = mp.reportPrepared;
  const mpInFlightTokenRef = useRef<string | null>(null);
  const mpRoomCode = mp.room?.code ?? null;
  const mpRoomStatus = mp.room?.status ?? null;
  const mpRoomSong = mp.room?.song ?? null;
  const mpRoomSongKey = mpRoomSong?.key ?? null;
  const mpRoomCreatedAt = mp.room?.createdAt ?? 0;
  const mpRoomSelfDiff = mp.room?.players.find((p) => p.id === mp.clientId)?.difficulty ?? settings.defaultDifficulty;
  const mpRoomSelfLanes = mp.room?.players.find((p) => p.id === mp.clientId)?.lanes ?? settings.defaultLanes;

  // Automatically download & analyze the selected song during multiplayer preparing phase
  useEffect(() => {
    if (!mpRoomCode || !mpRoomSong || !mpRoomSongKey) {
      mpPreparedKeyRef.current = null;
      mpInFlightTokenRef.current = null;
      mpPreparedBlueprintRef.current = null;
      setMpPrepareStatus(null);
      setMpPrepareProgress(0);
      return;
    }

    if (mpRoomStatus === 'lobby') {
      mpPreparedKeyRef.current = null;
      mpInFlightTokenRef.current = null;
      setMpPrepareStatus(null);
      setMpPrepareProgress(0);
      if (activeSession?.isMultiplayer) {
        setActiveSession(null);
        setActiveTab('multi');
      }
      return;
    }

    const prepToken = `${mpRoomCode}:${mpRoomSongKey}:${mpRoomCreatedAt}`;

    if (mpRoomStatus === 'preparing') {
      if (mpPreparedKeyRef.current === prepToken || mpInFlightTokenRef.current === prepToken) {
        return;
      }
      mpInFlightTokenRef.current = prepToken;
      setMpPrepareError(null);
      setMpPrepareProgress(0.05);
      setMpPrepareStatus(`Preparing "${mpRoomSong.title}"...`);

      const findEntry = () => {
        for (const album of albumsRef.current) {
          const found = album.songs.find(
            (s) =>
              s.key === mpRoomSongKey ||
              (mpRoomSong.driveId && s.driveTrack?.id === mpRoomSong.driveId)
          );
          if (found) return found;
        }
        return null;
      };

      const isStillCurrent = () => mpInFlightTokenRef.current === prepToken;

      (async () => {
        try {
          const entry = findEntry();
          if (entry) {
            const bp = await prepareEntryBlueprint(entry, (p) => {
              if (!isStillCurrent()) return;
              setMpPrepareStatus(p.stage);
              setMpPrepareProgress(p.progress);
            });
            if (!isStillCurrent()) return;
            if (bp) {
              handleSongAnalyzed(bp);
              mpPreparedBlueprintRef.current = bp;
              mpPreparedKeyRef.current = prepToken;
              mpInFlightTokenRef.current = null;
              setMpPrepareProgress(1);
              setMpPrepareStatus('Ready!');
              mpReportPreparedRef.current({
                durationSec: bp.durationSec,
                bpm: bp.bpm,
                totalNotes: bp.rawOnsets?.length || undefined,
              });
              return;
            }
          }
          // Fallback: if driveId is provided but Drive catalog hasn't finished loading yet
          if (mpRoomSong.source === 'drive' && mpRoomSong.driveId) {
            const bp = await prepareEntryBlueprint(
              {
                key: mpRoomSong.key,
                title: mpRoomSong.title,
                artist: DEFAULT_ARTIST,
                source: 'drive',
                coverUrl: '',
                trackNumber: 1,
                completed: false,
                ext: mpRoomSong.ext || 'mp3',
                driveTrack: {
                  id: mpRoomSong.driveId,
                  name: `${mpRoomSong.title}.${mpRoomSong.ext || 'mp3'}`,
                  title: mpRoomSong.title,
                  folderTitle: DEFAULT_ARTIST,
                  ext: mpRoomSong.ext || 'mp3',
                  modified: '',
                },
              },
              (p) => {
                if (!isStillCurrent()) return;
                setMpPrepareStatus(p.stage);
                setMpPrepareProgress(p.progress);
              }
            );
            if (!isStillCurrent()) return;
            if (bp) {
              handleSongAnalyzed(bp);
              mpPreparedBlueprintRef.current = bp;
              mpPreparedKeyRef.current = prepToken;
              mpInFlightTokenRef.current = null;
              setMpPrepareProgress(1);
              setMpPrepareStatus('Ready!');
              mpReportPreparedRef.current({
                durationSec: bp.durationSec,
                bpm: bp.bpm,
                totalNotes: bp.rawOnsets?.length || undefined,
              });
              return;
            }
          }
          throw new Error(`Could not load "${mpRoomSong.title}" for multiplayer.`);
        } catch (err) {
          if (!isStillCurrent()) return;
          mpInFlightTokenRef.current = null;
          mpPreparedKeyRef.current = null;
          setMpPrepareError(err instanceof Error ? err.message : 'Failed to prepare track.');
          setMpPrepareStatus(null);
          setMpPrepareProgress(0);
        }
      })();
      return;
    }

    if (mpRoomStatus === 'countdown' || mpRoomStatus === 'playing') {
      const bp = mpPreparedBlueprintRef.current;
      if (bp && !activeSession) {
        setSelectedSong(null);
        setMasterPreviewActive(false);
        setSessionUnlockBanner(null);
        setActiveSession({
          song: bp,
          difficulty: mpRoomSelfDiff,
          lanes: mpRoomSelfLanes,
          isMultiplayer: true,
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mpRoomCode,
    mpRoomStatus,
    mpRoomSongKey,
    mpRoomCreatedAt,
    mpRoomSelfDiff,
    mpRoomSelfLanes,
    activeSession,
    handleSongAnalyzed,
  ]);

  const handleLaunchGame = (song: SongBlueprint, difficulty: Difficulty, lanes: LaneCount) => {
    const ctx = findSongAlbumContext(albums, song);
    const favKey = songFavoriteKey(song);
    const alreadyPlayed =
      playedSongIds.has(favKey) ||
      playedSongIds.has(song.id) ||
      Boolean(ctx?.entry.completed);
    if (ctx && !ctx.album.unlocked && !alreadyPlayed) return;
    setSelectedSong(null);
    setMasterPreviewActive(false);
    setSessionUnlockBanner(null);
    setSettings((prev) => ({ ...prev, defaultDifficulty: difficulty, defaultLanes: lanes }));
    setActiveSession({ song, difficulty, lanes });
  };

  const handleRecordComplete = useCallback(
    (record: PlayRecord) => {
      setHistory((prev) => [record, ...prev].slice(0, 50));
      if (record.failed || record.grade === 'F') return;

      const completedSong = activeSession?.song;
      const keysToMark = [record.songId];
      if (completedSong?.driveFileId) {
        keysToMark.push(driveSongKey(completedSong.driveFileId));
      }

      const nextSet = new Set(completedSongIds);
      for (const k of keysToMark) nextSet.add(k);
      const nextList = Array.from(nextSet);

      if (completedSong) {
        const beforeCtx = findSongAlbumContext(albums, completedSong);
        if (beforeCtx && !beforeCtx.album.cleared) {
          const afterAlbums = buildAlbums({
            driveTracks,
            customSongs,
            studioSongs: playableCuratedSongs,
            completedSongIds: nextList,
          });
          const afterAlbum = afterAlbums[beforeCtx.album.index];
          if (afterAlbum?.cleared) {
            const unlockedNext = afterAlbums[afterAlbum.index + 1];
            setSessionUnlockBanner(
              unlockedNext
                ? `${afterAlbum.title} cleared! ${unlockedNext.title} is now unlocked.`
                : `${afterAlbum.title} cleared! All albums completed.`
            );
          }
        }
      }

      setCompletedSongIds(nextList);
    },
    [activeSession, albums, completedSongIds, driveTracks, customSongs, playableCuratedSongs]
  );

  const selectedSongAlbumCtx = useMemo(
    () => (selectedSong ? findSongAlbumContext(albums, selectedSong) : null),
    [albums, selectedSong]
  );

  const handleRadioStatus = useCallback((status: { isPlaying: boolean }) => {
    setRadioPlaying(status.isPlaying);
  }, []);

  const activeCtx = activeSession ? findSongAlbumContext(albums, activeSession.song) : null;

  return (
    <>
      {activeSession ? (
        <GameplayView
          song={activeSession.song}
          difficulty={activeSession.difficulty}
          laneCount={activeSession.lanes}
          settings={settings}
          albumLabel={
            activeCtx ? `${activeCtx.album.title} · Track ${activeCtx.entry.trackNumber}` : undefined
          }
          unlockBanner={sessionUnlockBanner}
          multiplayer={
            activeSession.isMultiplayer && mp.room
              ? {
                  room: mp.room,
                  selfId: mp.clientId,
                  serverOffsetMs: mp.serverOffsetMs,
                  onProgress: mp.sendProgress,
                  onFinish: mp.sendFinish,
                  onRematch: mp.requestRematch,
                  onFindNewMatch: () => {
                    const lastMode = mp.room?.mode ?? 'versus';
                    mp.leaveRoom();
                    setActiveSession(null);
                    setActiveTab('multi');
                    mp.searchMatch({
                      mode: lastMode,
                      difficulty: activeSession.difficulty,
                      lanes: activeSession.lanes,
                      songPool: mpSongPool,
                    });
                  },
                  onLeaveRoom: () => {
                    mp.leaveRoom();
                    setActiveSession(null);
                    setActiveTab('multi');
                  },
                }
              : undefined
          }
          onUpdateOffset={(audioOffsetMs) => handleUpdateSettings({ audioOffsetMs })}
          onToggleCaptions={() =>
            handleUpdateSettings({ captionsEnabled: !settings.captionsEnabled })
          }
          onExit={() => {
            if (activeSession.isMultiplayer) {
              mp.leaveRoom();
              setActiveTab('multi');
            }
            setSessionUnlockBanner(null);
            setActiveSession(null);
          }}
          onRecordComplete={handleRecordComplete}
        />
      ) : (
        <div className="relative h-[100dvh] w-full bg-[#07080C] text-[#F4F5F7] overflow-hidden">
          {activeTab === 'history' ? (
            <AnimatedCharacterBackdrop
              imageSrc={CHAR_BG_ENCORE}
              scrim="list"
              showConfetti
              intensity="calm"
            />
          ) : null}

          <ConsoleTopBar
            activeTab={activeTab}
            radioPlaying={radioPlaying}
            radioDockOpen={radioDockOpen}
            isFullscreen={isFullscreen}
            onlineSearchingCount={mp.presence.searchingVersus + mp.presence.searchingCoop}
            authUser={auth.user}
            onOpenAuth={() => setAuthModalOpen(true)}
            onToggleFullscreen={() => void toggleFullscreen().then(setIsFullscreen)}
            onToggleRadioDock={() => setRadioDockOpen((prev) => !prev)}
            onSelectTab={setActiveTab}
            onOpenCalibration={() => setCalibrationOpen(true)}
          />

          {activeTab === 'play' ? (
            <PlayView
              albums={albums}
              history={history}
              favoriteSongIds={favoriteSongIds}
              driveLoading={driveLoading}
              driveError={driveError}
              onRefreshDrive={() => void loadDriveLibrary()}
              onToggleFavorite={handleToggleFavorite}
              onSongAnalyzed={handleSongAnalyzed}
              onSelectSong={(song) => setSelectedSong(song)}
            />
          ) : null}

          {activeTab === 'songs' ? (
            <UnlockedSongsView
              albums={albums}
              history={history}
              playedSongIds={playedSongIds}
              favoriteSongIds={favoriteSongIds}
              onToggleFavorite={handleToggleFavorite}
              onSongAnalyzed={handleSongAnalyzed}
              onSelectSong={(song) => setSelectedSong(song)}
              onGoToAlbums={() => setActiveTab('play')}
            />
          ) : null}

          {activeTab === 'master' ? (
            <MasterSongListView
              albums={albums}
              playedSongIds={playedSongIds}
              favoriteSongIds={favoriteSongIds}
              driveLoading={driveLoading}
              driveError={driveError}
              onRefreshDrive={() => void loadDriveLibrary()}
              onToggleFavorite={handleToggleFavorite}
              onSongAnalyzed={handleSongAnalyzed}
              onSelectSong={(song) => setSelectedSong(song)}
              onPreviewActiveChange={setMasterPreviewActive}
              captionsEnabled={settings.captionsEnabled}
              onToggleCaptions={() =>
                handleUpdateSettings({ captionsEnabled: !settings.captionsEnabled })
              }
            />
          ) : null}

          {activeTab === 'band' ? (
            <BandView
              band={band}
              albums={albums}
              history={history}
              playedSongIds={playedSongIds}
              favoriteSongIds={favoriteSongIds}
              onSaveBand={setBand}
              onDeleteBand={() => setBand(null)}
              onToggleFavorite={handleToggleFavorite}
              onMoveFavorite={handleMoveFavorite}
              onSongAnalyzed={handleSongAnalyzed}
              onSelectSong={(song) => setSelectedSong(song)}
              onBrowseSongs={(tab) => setActiveTab(tab)}
            />
          ) : null}

          {activeTab === 'multi' ? (
            <MultiplayerView
              mp={mp}
              auth={auth}
              onLogin={handleAuthLogin}
              onRegister={handleAuthRegister}
              onOpenAuth={() => setAuthModalOpen(true)}
              playerName={effectiveMpName}
              accentColor={effectiveMpAccent}
              defaultDifficulty={settings.defaultDifficulty}
              defaultLanes={settings.defaultLanes}
              albums={albums}
              songPool={mpSongPool}
              prepareStatus={mpPrepareStatus}
              prepareProgress={mpPrepareProgress}
              prepareError={mpPrepareError}
              onClearPrepareError={() => setMpPrepareError(null)}
            />
          ) : null}

          {activeTab === 'history' ? (
            <HistoryView
              history={history}
              settings={settings}
              onOpenCalibration={() => setCalibrationOpen(true)}
              onClearHistory={() => setHistory([])}
            />
          ) : null}

          {selectedSong ? (
            <SongLaunchSheet
              song={selectedSong}
              albumContext={selectedSongAlbumCtx}
              isFavorite={favoriteSongIds.includes(songFavoriteKey(selectedSong))}
              initialDifficulty={settings.defaultDifficulty}
              initialLanes={settings.defaultLanes}
              onToggleFavorite={() => handleToggleFavorite(songFavoriteKey(selectedSong))}
              onClose={() => setSelectedSong(null)}
              onLaunch={handleLaunchGame}
            />
          ) : null}

          {calibrationOpen ? (
            <CalibrationSheet
              settings={settings}
              activeTab={calibrationTab}
              onTabChange={setCalibrationTab}
              onUpdate={handleUpdateSettings}
              onClose={() => setCalibrationOpen(false)}
            />
          ) : null}

          {authModalOpen ? (
            <AuthModal
              auth={auth}
              onLogin={handleAuthLogin}
              onRegister={handleAuthRegister}
              onSyncNow={handleSyncNow}
              onClose={() => setAuthModalOpen(false)}
            />
          ) : null}
        </div>
      )}

      <ConsoleRadio
        ref={radioRef}
        tracks={driveTracks}
        loading={driveLoading}
        enabled={radioEnabled}
        dockOpen={radioDockOpen && !masterPreviewActive}
        suspended={Boolean(activeSession) || masterPreviewActive}
        onToggleEnabled={() => setRadioEnabled((prev) => !prev)}
        onCloseDock={() => setRadioDockOpen(false)}
        onStatusChange={handleRadioStatus}
        captionsEnabled={settings.captionsEnabled}
        onToggleCaptions={() =>
          handleUpdateSettings({ captionsEnabled: !settings.captionsEnabled })
        }
      />
    </>
  );
}
