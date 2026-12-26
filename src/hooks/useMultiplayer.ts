import { useCallback, useEffect, useRef, useState } from 'react';
import type { Difficulty, LaneCount } from '../types/game';
import type {
  MatchProgressPayload,
  MultiplayerLeaderboardRow,
  MultiplayerMatchRecord,
  MultiplayerMode,
  MultiplayerPresence,
  MultiplayerRoom,
  MultiplayerSongRef,
} from '../types/multiplayer';

const CLIENT_ID_STORAGE_KEY = 'fretline_mp_client_id_v1';

function getOrCreateClientId(): string {
  try {
    // sessionStorage allows opening 2 tabs in the same browser to test head-to-head immediately
    const existing = sessionStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) return existing;
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `p_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
        : `p_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36).slice(-4)}`;
    sessionStorage.setItem(CLIENT_ID_STORAGE_KEY, rand);
    return rand;
  } catch {
    return `p_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export interface UseMultiplayerOptions {
  name: string;
  accentColor: string;
  authToken?: string | null;
}

export interface MultiplayerController {
  connected: boolean;
  clientId: string;
  presence: MultiplayerPresence;
  searchingMode: MultiplayerMode | null;
  searchStartedAt: number | null;
  room: MultiplayerRoom | null;
  error: string | null;
  serverOffsetMs: number;
  leaderboard: MultiplayerLeaderboardRow[];
  recentMatches: MultiplayerMatchRecord[];
  dataSource: 'server' | 'supabase';
  leaderboardLoading: boolean;
  clearError: () => void;
  searchMatch: (params: {
    mode: MultiplayerMode;
    difficulty: Difficulty;
    lanes: LaneCount;
    songPool: MultiplayerSongRef[];
  }) => void;
  cancelSearch: () => void;
  createRoom: (params: {
    mode: MultiplayerMode;
    difficulty: Difficulty;
    lanes: LaneCount;
    song: MultiplayerSongRef | null;
  }) => void;
  startBotMatch: (params: {
    mode: MultiplayerMode;
    difficulty: Difficulty;
    botDifficulty: Difficulty;
    lanes: LaneCount;
    song: MultiplayerSongRef | null;
  }) => void;
  joinRoom: (params: { code: string; difficulty: Difficulty; lanes: LaneCount }) => void;
  setRoomSong: (song: MultiplayerSongRef) => void;
  setRoomMode: (mode: MultiplayerMode) => void;
  setRoomSettings: (difficulty: Difficulty, lanes: LaneCount) => void;
  addBot: (difficulty?: Difficulty) => void;
  removeBot: (botId: string) => void;
  setBotDifficulty: (botId: string, difficulty: Difficulty) => void;
  toggleReady: (ready: boolean) => void;
  startRoomMatch: () => void;
  reportPrepared: (meta?: { durationSec?: number; bpm?: number; totalNotes?: number }) => void;
  sendProgress: (payload: MatchProgressPayload) => void;
  sendFinish: (payload: MatchProgressPayload) => void;
  requestRematch: () => void;
  leaveRoom: () => void;
  refreshLeaderboard: () => Promise<void>;
}

const DEFAULT_PRESENCE: MultiplayerPresence = {
  onlineCount: 0,
  searchingVersus: 0,
  searchingCoop: 0,
  activeRooms: 0,
};

export function useMultiplayer({
  name,
  accentColor,
  authToken,
}: UseMultiplayerOptions): MultiplayerController {
  const clientIdRef = useRef<string>('');
  if (!clientIdRef.current) {
    clientIdRef.current = getOrCreateClientId();
  }

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const profileRef = useRef({ name, accentColor });
  profileRef.current = { name, accentColor };
  const authTokenRef = useRef<string | null>(authToken ?? null);
  authTokenRef.current = authToken ?? null;
  const prevRoomStatusRef = useRef<string | null>(null);
  const unmountedRef = useRef(false);

  const [activeClientId, setActiveClientId] = useState<string>(() => clientIdRef.current);
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<MultiplayerPresence>(DEFAULT_PRESENCE);
  const [searchingMode, setSearchingMode] = useState<MultiplayerMode | null>(null);
  const [searchStartedAt, setSearchStartedAt] = useState<number | null>(null);
  const [room, setRoom] = useState<MultiplayerRoom | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [leaderboard, setLeaderboard] = useState<MultiplayerLeaderboardRow[]>([]);
  const [recentMatches, setRecentMatches] = useState<MultiplayerMatchRecord[]>([]);
  const [dataSource, setDataSource] = useState<'server' | 'supabase'>('server');
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);

  const send = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const refreshLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    try {
      const res = await fetch('/api/multiplayer/leaderboard');
      if (!res.ok) return;
      const data = (await res.json()) as {
        leaderboard?: MultiplayerLeaderboardRow[];
        recentMatches?: MultiplayerMatchRecord[];
        source?: 'server' | 'supabase';
      };
      if (Array.isArray(data.leaderboard)) setLeaderboard(data.leaderboard);
      if (Array.isArray(data.recentMatches)) setRecentMatches(data.recentMatches);
      if (data.source === 'supabase' || data.source === 'server') {
        setDataSource(data.source);
      }
    } catch {
      // ignore transient network failure
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshLeaderboard();
  }, [refreshLeaderboard]);

  // Refresh leaderboard when a match ends
  useEffect(() => {
    const curStatus = room?.status ?? null;
    if (curStatus === 'ended' && prevRoomStatusRef.current !== 'ended') {
      void refreshLeaderboard();
    }
    prevRoomStatusRef.current = curStatus;
  }, [room?.status, refreshLeaderboard]);

  // Establish auto-reconnecting WebSocket connection
  useEffect(() => {
    unmountedRef.current = false;

    const connect = () => {
      if (unmountedRef.current) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${proto}://${window.location.host}/ws/multiplayer`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        setConnected(true);
        ws.send(
          JSON.stringify({
            type: 'hello',
            clientId: clientIdRef.current,
            name: profileRef.current.name,
            accentColor: profileRef.current.accentColor,
            ...(authTokenRef.current ? { authToken: authTokenRef.current } : {}),
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = typeof msg.type === 'string' ? msg.type : '';

        if (type === 'welcome') {
          if (typeof msg.clientId === 'string') {
            clientIdRef.current = msg.clientId;
            setActiveClientId(msg.clientId);
          }
          if (typeof msg.serverNowMs === 'number') {
            setServerOffsetMs(msg.serverNowMs - Date.now());
          }
          if (msg.presence && typeof msg.presence === 'object') {
            setPresence(msg.presence as MultiplayerPresence);
          }
          if (msg.room && typeof msg.room === 'object') {
            setRoom(msg.room as MultiplayerRoom);
          } else {
            setRoom(null);
          }
          return;
        }

        if (type === 'presence' && msg.presence && typeof msg.presence === 'object') {
          setPresence(msg.presence as MultiplayerPresence);
          return;
        }

        if (type === 'queue:joined') {
          setError(null);
          setSearchingMode(msg.mode === 'coop' ? 'coop' : 'versus');
          setSearchStartedAt(typeof msg.joinedAt === 'number' ? msg.joinedAt : Date.now());
          return;
        }

        if (type === 'queue:left') {
          setSearchingMode(null);
          setSearchStartedAt(null);
          return;
        }

        if (type === 'queue:matched') {
          setSearchingMode(null);
          setSearchStartedAt(null);
          setError(null);
          return;
        }

        if (type === 'room:state' && msg.room && typeof msg.room === 'object') {
          if (typeof msg.serverNowMs === 'number') {
            setServerOffsetMs(msg.serverNowMs - Date.now());
          }
          setRoom(msg.room as MultiplayerRoom);
          return;
        }

        if (type === 'match:player_update' && msg.player && typeof msg.player === 'object') {
          const code = typeof msg.code === 'string' ? msg.code : '';
          const delta = msg.player as Partial<MultiplayerRoom['players'][number]> & { id: string };
          setRoom((prev) => {
            if (!prev || prev.code !== code) return prev;
            return {
              ...prev,
              players: prev.players.map((p) => (p.id === delta.id ? { ...p, ...delta } : p)),
            };
          });
          return;
        }

        if (type === 'room:left') {
          setRoom(null);
          return;
        }

        if (type === 'error' && typeof msg.message === 'string') {
          setError(msg.message);
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (!unmountedRef.current) {
          setConnected(false);
          setSearchingMode(null);
          setSearchStartedAt(null);
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // close event will handle reconnect
      };
    };

    const scheduleReconnect = () => {
      if (unmountedRef.current || reconnectTimerRef.current !== null) return;
      const attempt = reconnectAttemptRef.current;
      const delay = Math.min(8000, 1000 * Math.pow(2, attempt));
      reconnectAttemptRef.current = Math.min(attempt + 1, 4);
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        connect();
      }, delay);
    };

    connect();

    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      wsRef.current?.close();
      wsRef.current = null;
      setSearchingMode(null);
      setSearchStartedAt(null);
      if (!authTokenRef.current) {
        setRoom(null);
      }
    };
  }, [authToken]);

  // Push live name/accent updates without reconnecting
  useEffect(() => {
    if (!connected) return;
    send({
      type: 'profile:update',
      name,
      accentColor,
    });
  }, [connected, name, accentColor, send]);

  const clearError = useCallback(() => setError(null), []);

  const searchMatch = useCallback(
    (params: {
      mode: MultiplayerMode;
      difficulty: Difficulty;
      lanes: LaneCount;
      songPool: MultiplayerSongRef[];
    }) => {
      setError(null);
      const ok = send({
        type: 'queue:join',
        name: profileRef.current.name,
        accentColor: profileRef.current.accentColor,
        mode: params.mode,
        difficulty: params.difficulty,
        lanes: params.lanes,
        songPool: params.songPool,
      });
      if (!ok) {
        setError('Connecting to multiplayer server — try again in a moment.');
      }
    },
    [send]
  );

  const cancelSearch = useCallback(() => {
    send({ type: 'queue:leave' });
    setSearchingMode(null);
    setSearchStartedAt(null);
  }, [send]);

  const createRoom = useCallback(
    (params: {
      mode: MultiplayerMode;
      difficulty: Difficulty;
      lanes: LaneCount;
      song: MultiplayerSongRef | null;
    }) => {
      setError(null);
      const ok = send({
        type: 'room:create',
        name: profileRef.current.name,
        accentColor: profileRef.current.accentColor,
        mode: params.mode,
        difficulty: params.difficulty,
        lanes: params.lanes,
        song: params.song,
      });
      if (!ok) setError('Connecting to multiplayer server — try again in a moment.');
    },
    [send]
  );

  const startBotMatch = useCallback(
    (params: {
      mode: MultiplayerMode;
      difficulty: Difficulty;
      botDifficulty: Difficulty;
      lanes: LaneCount;
      song: MultiplayerSongRef | null;
    }) => {
      setError(null);
      const ok = send({
        type: 'room:create_with_bot',
        name: profileRef.current.name,
        accentColor: profileRef.current.accentColor,
        mode: params.mode,
        difficulty: params.difficulty,
        botDifficulty: params.botDifficulty,
        lanes: params.lanes,
        song: params.song,
      });
      if (!ok) setError('Connecting to multiplayer server — try again in a moment.');
    },
    [send]
  );

  const joinRoom = useCallback(
    (params: { code: string; difficulty: Difficulty; lanes: LaneCount }) => {
      setError(null);
      const clean = params.code.trim().toUpperCase();
      if (clean.length < 4) {
        setError('Enter a valid 5-character room code.');
        return;
      }
      const ok = send({
        type: 'room:join',
        code: clean,
        name: profileRef.current.name,
        accentColor: profileRef.current.accentColor,
        difficulty: params.difficulty,
        lanes: params.lanes,
      });
      if (!ok) setError('Connecting to multiplayer server — try again in a moment.');
    },
    [send]
  );

  const setRoomSong = useCallback(
    (song: MultiplayerSongRef) => {
      send({ type: 'room:set_song', song });
    },
    [send]
  );

  const setRoomMode = useCallback(
    (mode: MultiplayerMode) => {
      send({ type: 'room:set_mode', mode });
    },
    [send]
  );

  const setRoomSettings = useCallback(
    (difficulty: Difficulty, lanes: LaneCount) => {
      send({ type: 'room:set_settings', difficulty, lanes });
    },
    [send]
  );

  const addBot = useCallback(
    (difficulty?: Difficulty) => {
      setError(null);
      send({ type: 'room:add_bot', ...(difficulty ? { difficulty } : {}) });
    },
    [send]
  );

  const removeBot = useCallback(
    (botId: string) => {
      send({ type: 'room:remove_bot', botId });
    },
    [send]
  );

  const setBotDifficulty = useCallback(
    (botId: string, difficulty: Difficulty) => {
      send({ type: 'room:set_bot_difficulty', botId, difficulty });
    },
    [send]
  );

  const toggleReady = useCallback(
    (ready: boolean) => {
      send({ type: 'room:ready', ready });
    },
    [send]
  );

  const startRoomMatch = useCallback(() => {
    setError(null);
    send({ type: 'room:start' });
  }, [send]);

  const reportPrepared = useCallback(
    (meta?: { durationSec?: number; bpm?: number; totalNotes?: number }) => {
      send({ type: 'match:prepared', ...(meta ?? {}) });
    },
    [send]
  );

  const sendProgress = useCallback(
    (payload: MatchProgressPayload) => {
      send({ type: 'match:progress', ...payload });
    },
    [send]
  );

  const sendFinish = useCallback(
    (payload: MatchProgressPayload) => {
      send({ type: 'match:finish', ...payload });
    },
    [send]
  );

  const requestRematch = useCallback(() => {
    send({ type: 'room:rematch' });
  }, [send]);

  const leaveRoom = useCallback(() => {
    send({ type: 'room:leave' });
    setRoom(null);
  }, [send]);

  return {
    connected,
    clientId: activeClientId,
    presence,
    searchingMode,
    searchStartedAt,
    room,
    error,
    serverOffsetMs,
    leaderboard,
    recentMatches,
    dataSource,
    leaderboardLoading,
    clearError,
    searchMatch,
    cancelSearch,
    createRoom,
    startBotMatch,
    joinRoom,
    setRoomSong,
    setRoomMode,
    setRoomSettings,
    addBot,
    removeBot,
    setBotDifficulty,
    toggleReady,
    startRoomMatch,
    reportPrepared,
    sendProgress,
    sendFinish,
    requestRematch,
    leaveRoom,
    refreshLeaderboard,
  };
}
