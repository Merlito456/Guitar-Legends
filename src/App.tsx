import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  AppTab,
  Difficulty,
  DriveTrack,
  LaneCount,
  PlayRecord,
  SongBlueprint,
} from './types/game';
import { CURATED_LIBRARY, HERO_BG_ACOUSTIC } from './data/library';
import { DEFAULT_CONTROLLER_CONFIG } from './engine/GamepadManager';
import { ConsoleTopBar } from './components/ConsoleTopBar';
import { ConsoleRadio, type ConsoleRadioHandle } from './components/ConsoleRadio';
import { PlayView } from './components/PlayView';
import { HistoryView } from './components/HistoryView';
import { SongLaunchSheet } from './components/SongLaunchSheet';
import { CalibrationSheet } from './components/CalibrationSheet';
import { GameplayView } from './components/GameplayView';
import { buildAlbums, driveSongKey, findSongAlbumContext } from './utils/albums';
import { installNativeAppLock } from './utils/nativeAppLock';
import { installAutoFullscreen, isFullscreenActive, toggleFullscreen } from './utils/fullscreen';
import { useGamepadUI } from './hooks/useGamepadUI';

const STORAGE_KEYS = {
  settings: 'fretline_settings_v1',
  customSongs: 'fretline_custom_songs_v1',
  history: 'fretline_history_v1',
  completedSongs: 'fretline_completed_songs_v1',
};

const DEFAULT_SETTINGS: AppSettings = {
  audioOffsetMs: 0,
  defaultDifficulty: 'medium',
  defaultLanes: 4,
  defaultInstrument: 'electric',
  highwaySpeed: 1.1,
  hapticsEnabled: true,
  hitSoundEnabled: false,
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

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('play');
  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = readStorage<Partial<AppSettings>>(STORAGE_KEYS.settings, {});
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      hitSoundEnabled: false,
      controller: {
        ...DEFAULT_CONTROLLER_CONFIG,
        ...(saved.controller ?? {}),
      },
    };
  });
  const [customSongs, setCustomSongs] = useState<SongBlueprint[]>(() =>
    readStorage<SongBlueprint[]>(STORAGE_KEYS.customSongs, []).filter(
      (s) => s.source !== 'local' && s.source !== 'youtube'
    )
  );
  const [history, setHistory] = useState<PlayRecord[]>(() =>
    readStorage<PlayRecord[]>(STORAGE_KEYS.history, [])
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

  // Shared Google Drive library state (used by Albums & Random Radio)
  const [driveTracks, setDriveTracks] = useState<DriveTrack[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveLoadedOnce, setDriveLoadedOnce] = useState(false);

  // Random autoplay radio state
  const [radioEnabled, setRadioEnabled] = useState(true);
  const [radioDockOpen, setRadioDockOpen] = useState(true);
  const [radioPlaying, setRadioPlaying] = useState(false);

  const [selectedSong, setSelectedSong] = useState<SongBlueprint | null>(null);
  const [calibrationOpen, setCalibrationOpen] = useState(false);
  const [calibrationTab, setCalibrationTab] = useState<'sync' | 'controller'>('sync');
  const radioRef = useRef<ConsoleRadioHandle | null>(null);
  const [activeSession, setActiveSession] = useState<{
    song: SongBlueprint;
    difficulty: Difficulty;
    lanes: LaneCount;
  } | null>(null);
  const [sessionUnlockBanner, setSessionUnlockBanner] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isFullscreenActive());

  const lockStateRef = useRef({
    hasActiveSession: false,
    hasSelectedSong: false,
    hasCalibration: false,
    activeTab: 'play' as AppTab,
  });
  lockStateRef.current = {
    hasActiveSession: Boolean(activeSession),
    hasSelectedSong: Boolean(selectedSong),
    hasCalibration: calibrationOpen,
    activeTab,
  };

  useEffect(() => {
    return installNativeAppLock({
      isGameplayActive: () => lockStateRef.current.hasActiveSession,
      onBackAction: () => {
        const cur = lockStateRef.current;
        if (cur.hasCalibration) {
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
      if (calibrationOpen) {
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
        setActiveTab((prev) =>
          dir === 1 ? (prev === 'play' ? 'history' : 'play') : prev === 'history' ? 'play' : 'history'
        );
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

  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const handleSongAnalyzed = (song: SongBlueprint) => {
    setCustomSongs((prev) => [song, ...prev.filter((item) => item.id !== song.id)]);
  };

  const handleLaunchGame = (song: SongBlueprint, difficulty: Difficulty, lanes: LaneCount) => {
    const ctx = findSongAlbumContext(albums, song);
    if (ctx && !ctx.album.unlocked) return;
    setSelectedSong(null);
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
          onUpdateOffset={(audioOffsetMs) => handleUpdateSettings({ audioOffsetMs })}
          onExit={() => {
            setSessionUnlockBanner(null);
            setActiveSession(null);
          }}
          onRecordComplete={handleRecordComplete}
        />
      ) : (
        <div className="relative h-[100dvh] w-full bg-[#07080C] text-[#F4F5F7] overflow-hidden">
          {activeTab === 'history' ? (
            <div className="fixed inset-0 z-0 pointer-events-none" aria-hidden="true">
              <img
                src={HERO_BG_ACOUSTIC}
                alt=""
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover object-center scale-105 opacity-75 animate-hero-reveal"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#07080C]/92 via-[#07080C]/75 to-[#07080C]/60" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#07080C] via-[#07080C]/65 to-[#07080C]/45" />
            </div>
          ) : null}

          <ConsoleTopBar
            activeTab={activeTab}
            radioPlaying={radioPlaying}
            radioDockOpen={radioDockOpen}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => void toggleFullscreen().then(setIsFullscreen)}
            onToggleRadioDock={() => setRadioDockOpen((prev) => !prev)}
            onSelectTab={setActiveTab}
            onOpenCalibration={() => setCalibrationOpen(true)}
          />

          {activeTab === 'play' ? (
            <PlayView
              albums={albums}
              history={history}
              driveLoading={driveLoading}
              driveError={driveError}
              onRefreshDrive={() => void loadDriveLibrary()}
              onSongAnalyzed={handleSongAnalyzed}
              onSelectSong={(song) => setSelectedSong(song)}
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
              initialDifficulty={settings.defaultDifficulty}
              initialLanes={settings.defaultLanes}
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
        </div>
      )}

      <ConsoleRadio
        ref={radioRef}
        tracks={driveTracks}
        loading={driveLoading}
        enabled={radioEnabled}
        dockOpen={radioDockOpen}
        suspended={Boolean(activeSession)}
        onToggleEnabled={() => setRadioEnabled((prev) => !prev)}
        onCloseDock={() => setRadioDockOpen(false)}
        onStatusChange={handleRadioStatus}
      />
    </>
  );
}
