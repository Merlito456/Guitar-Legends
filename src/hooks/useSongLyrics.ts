import { useCallback, useEffect, useRef, useState } from 'react';
import type { SongLyrics } from '../types/game';
import { fetchSongLyrics, getCachedLyrics, removeCachedLyrics } from '../utils/lyrics';

interface UseSongLyricsOptions {
  trackId: string | null | undefined;
  ext?: string;
  title?: string;
  durationSec?: number;
  enabled: boolean;
  autoCaption?: boolean;
}

interface UseSongLyricsResult {
  lyrics: SongLyrics | null;
  loading: boolean;
  autoCaptioning: boolean;
  error: string | null;
  retry: () => void;
  triggerAutoCaption: () => void;
  forceResync: () => void;
  setLyricsData: (next: SongLyrics | null) => void;
}

const POLL_INTERVAL_MS = 1200;
const MAX_POLL_ATTEMPTS = 50; // ~60s max

export function useSongLyrics({
  trackId,
  ext,
  title,
  durationSec,
  enabled,
  autoCaption = false,
}: UseSongLyricsOptions): UseSongLyricsResult {
  const [lyrics, setLyrics] = useState<SongLyrics | null>(() =>
    trackId ? getCachedLyrics(trackId) : null
  );
  const [loading, setLoading] = useState(false);
  const [autoCaptioning, setAutoCaptioning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [autoCaptionTrackId, setAutoCaptionTrackId] = useState<string | null>(null);

  const metaRef = useRef({ ext, title, durationSec });
  metaRef.current = { ext, title, durationSec };
  const forceAutoCaptionNextRef = useRef<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const retry = useCallback(() => {
    clearPollTimer();
    setError(null);
    setAutoCaptioning(false);
    setNonce((n) => n + 1);
  }, [clearPollTimer]);

  const triggerAutoCaption = useCallback(() => {
    if (!trackId) return;
    clearPollTimer();
    setError(null);
    setAutoCaptionTrackId(trackId);
    forceAutoCaptionNextRef.current = trackId;
    setNonce((n) => n + 1);
  }, [trackId, clearPollTimer]);

  const forceResync = useCallback(() => {
    if (!trackId) return;
    clearPollTimer();
    removeCachedLyrics(trackId);
    setError(null);
    setAutoCaptionTrackId(trackId);
    forceAutoCaptionNextRef.current = trackId;
    setNonce((n) => n + 1);
  }, [trackId, clearPollTimer]);

  const setLyricsData = useCallback(
    (next: SongLyrics | null) => {
      clearPollTimer();
      setLyrics(next);
      setError(null);
      setLoading(false);
      setAutoCaptioning(false);
    },
    [clearPollTimer]
  );

  useEffect(() => {
    clearPollTimer();

    if (!trackId) {
      setLyrics(null);
      setLoading(false);
      setAutoCaptioning(false);
      setError(null);
      return;
    }

    const shouldForceAutoCaption = forceAutoCaptionNextRef.current === trackId;
    if (shouldForceAutoCaption) {
      forceAutoCaptionNextRef.current = null;
    }

    if (nonce === 0 && !shouldForceAutoCaption) {
      const cached = getCachedLyrics(trackId);
      if (cached) {
        setLyrics(cached);
        setLoading(false);
        setAutoCaptioning(false);
        setError(null);
        return;
      }
    }

    if (!enabled && !shouldForceAutoCaption) {
      setLyrics(null);
      setLoading(false);
      setAutoCaptioning(false);
      setError(null);
      return;
    }

    let cancelled = false;
    let pollAttempts = 0;

    setLyrics(null);
    setLoading(true);
    setAutoCaptioning(shouldForceAutoCaption);
    setError(null);

    const allowAi = Boolean(autoCaption || autoCaptionTrackId === trackId || shouldForceAutoCaption);

    const schedulePoll = () => {
      clearPollTimer();
      if (pollAttempts >= MAX_POLL_ATTEMPTS) {
        setAutoCaptioning(false);
        setLyrics({
          trackId,
          lines: [],
          instrumental: false,
          missing: true,
          generatedAt: Date.now(),
          source: 'none',
          autoCaptionStatus: 'error',
          autoCaptionError: 'Sync timed out. Tap Re-check or add lyrics manually.',
        });
        return;
      }
      pollAttempts += 1;
      pollTimerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        fetchSongLyrics(trackId, {
          ext: metaRef.current.ext,
          title: metaRef.current.title,
          durationSec: metaRef.current.durationSec,
          forceRefresh: false,
          autoCaption: allowAi,
          forceAutoCaption: false,
        })
          .then((polled) => {
            if (cancelled) return;
            if (polled.missing && polled.autoCaptionStatus === 'generating') {
              setLyrics(polled);
              setAutoCaptioning(true);
              schedulePoll();
              return;
            }
            setAutoCaptioning(false);
            setLyrics(polled);
          })
          .catch(() => {
            if (cancelled) return;
            // Keep polling quietly on transient network hiccups up to MAX_POLL_ATTEMPTS
            schedulePoll();
          });
      }, POLL_INTERVAL_MS);
    };

    fetchSongLyrics(trackId, {
      ext: metaRef.current.ext,
      title: metaRef.current.title,
      durationSec: metaRef.current.durationSec,
      forceRefresh: nonce > 0 || shouldForceAutoCaption,
      autoCaption: allowAi,
      forceAutoCaption: shouldForceAutoCaption,
    })
      .then((result) => {
        if (cancelled) return;
        setLoading(false);
        setLyrics(result);
        if (result.missing && result.autoCaptionStatus === 'generating') {
          setAutoCaptioning(true);
          schedulePoll();
        } else {
          setAutoCaptioning(false);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoading(false);
        setAutoCaptioning(false);
        setError(err instanceof Error ? err.message : 'Could not load lyrics.');
      });

    return () => {
      cancelled = true;
      clearPollTimer();
    };
  }, [trackId, enabled, nonce, autoCaption, autoCaptionTrackId, clearPollTimer]);

  return {
    lyrics,
    loading,
    autoCaptioning,
    error,
    retry,
    triggerAutoCaption,
    forceResync,
    setLyricsData,
  };
}
