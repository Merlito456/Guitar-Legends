import type { LyricLine, SongLyrics } from '../types/game';

const LYRICS_STORAGE_KEY = 'fretline_lyrics_cache_v1';
const MAX_CACHED_SONGS = 60;

const memoryCache = new Map<string, SongLyrics>();
const inFlight = new Map<string, Promise<SongLyrics>>();
let storageLoaded = false;

function loadStorageCache() {
  if (storageLoaded) return;
  storageLoaded = true;
  try {
    const raw = localStorage.getItem(LYRICS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, SongLyrics>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [id, entry] of Object.entries(parsed)) {
      if (entry && Array.isArray(entry.lines) && !entry.missing && (entry.lines.length > 0 || entry.instrumental)) {
        memoryCache.set(id, entry);
      }
    }
  } catch {
    // ignore corrupt cache
  }
}

function persistStorageCache() {
  try {
    const entries = Array.from(memoryCache.entries())
      .filter(([, val]) => !val.missing && (val.lines.length > 0 || val.instrumental))
      .sort((a, b) => (b[1].generatedAt || 0) - (a[1].generatedAt || 0))
      .slice(0, MAX_CACHED_SONGS);
    const obj: Record<string, SongLyrics> = {};
    for (const [id, val] of entries) {
      obj[id] = val;
    }
    localStorage.setItem(LYRICS_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedLyrics(trackId: string): SongLyrics | null {
  if (!trackId) return null;
  loadStorageCache();
  return memoryCache.get(trackId) ?? null;
}

export function setCachedLyrics(lyrics: SongLyrics): void {
  loadStorageCache();
  if (lyrics.missing) {
    memoryCache.delete(lyrics.trackId);
  } else {
    memoryCache.set(lyrics.trackId, lyrics);
  }
  persistStorageCache();
}

export function removeCachedLyrics(trackId: string): void {
  loadStorageCache();
  memoryCache.delete(trackId);
  persistStorageCache();
}

function normalizeSource(raw: unknown): SongLyrics['source'] {
  if (raw === 'lrc' || raw === 'lrclib' || raw === 'embedded' || raw === 'manual' || raw === 'gemini' || raw === 'none') {
    return raw;
  }
  return 'lrc';
}

const LYRIC_OFFSETS_STORAGE_KEY = 'fretline_lyric_offsets_v1';
const LYRIC_OFFSET_EVENT = 'fretline:lyric-offset';
let offsetsLoaded = false;
const offsetMemoryCache = new Map<string, number>();

function loadOffsetsCache() {
  if (offsetsLoaded) return;
  offsetsLoaded = true;
  try {
    const raw = localStorage.getItem(LYRIC_OFFSETS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, number>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [id, val] of Object.entries(parsed)) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        offsetMemoryCache.set(id, Math.max(-15, Math.min(15, val)));
      }
    }
  } catch {
    // ignore corrupt offsets cache
  }
}

function persistOffsetsCache() {
  try {
    const obj: Record<string, number> = {};
    for (const [id, val] of offsetMemoryCache.entries()) {
      if (Math.abs(val) >= 0.05) obj[id] = val;
    }
    localStorage.setItem(LYRIC_OFFSETS_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Returns per-song lyric timing shift in seconds.
 * Positive values show lyrics earlier (advances clock); negative delays lyrics.
 */
export function getLyricOffsetSec(trackId: string | null | undefined): number {
  if (!trackId) return 0;
  loadOffsetsCache();
  return offsetMemoryCache.get(trackId) ?? 0;
}

export function setLyricOffsetSec(trackId: string, offsetSec: number): number {
  loadOffsetsCache();
  const clamped = Math.round(Math.max(-15, Math.min(15, offsetSec)) * 10) / 10;
  if (Math.abs(clamped) < 0.05) {
    offsetMemoryCache.delete(trackId);
  } else {
    offsetMemoryCache.set(trackId, clamped);
  }
  persistOffsetsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LYRIC_OFFSET_EVENT, { detail: { trackId, offsetSec: clamped } }));
  }
  return clamped;
}

export function subscribeLyricOffset(listener: (trackId: string, offsetSec: number) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<{ trackId: string; offsetSec: number }>).detail;
    if (detail && typeof detail.trackId === 'string') {
      listener(detail.trackId, detail.offsetSec);
    }
  };
  window.addEventListener(LYRIC_OFFSET_EVENT, handler);
  return () => window.removeEventListener(LYRIC_OFFSET_EVENT, handler);
}

export interface FetchLyricsOptions {
  ext?: string;
  title?: string;
  durationSec?: number;
  forceRefresh?: boolean;
  autoCaption?: boolean;
  forceAutoCaption?: boolean;
}

async function fetchLyricsResponse(url: string): Promise<Response> {
  const retryDelays = [700, 1400, 2400];
  let lastRes: Response | null = null;
  let lastErr: unknown = null;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      const res = await fetch(url);
      const ct = res.headers.get('content-type') || '';
      const isTransientStatus = res.status === 502 || res.status === 503 || res.status === 504;
      if (ct.includes('application/json') && !isTransientStatus) {
        return res;
      }
      lastRes = res;
    } catch (err) {
      lastErr = err;
    }
    if (attempt < retryDelays.length) {
      await new Promise((r) => window.setTimeout(r, retryDelays[attempt]));
    }
  }

  if (lastRes) return lastRes;
  throw lastErr instanceof Error ? lastErr : new Error('Lyrics service is temporarily unavailable. Please try again in a moment.');
}

function normalizeAutoCaptionStatus(raw: unknown): SongLyrics['autoCaptionStatus'] {
  if (raw === 'generating' || raw === 'error' || raw === 'unavailable') return raw;
  return undefined;
}

export async function fetchSongLyrics(
  trackId: string,
  opts: FetchLyricsOptions = {}
): Promise<SongLyrics> {
  if (!opts.forceRefresh && !opts.forceAutoCaption) {
    const cached = getCachedLyrics(trackId);
    if (cached) return cached;
  }

  const flightKey = `${trackId}:${opts.forceAutoCaption ? 'resync' : opts.autoCaption ? 'ai' : 'free'}`;
  const existing = inFlight.get(flightKey);
  if (existing && !opts.forceRefresh && !opts.forceAutoCaption) return existing;

  const promise = (async () => {
    const params = new URLSearchParams({ id: trackId });
    if (opts.ext) params.set('ext', opts.ext);
    if (opts.title) params.set('title', opts.title);
    if (opts.durationSec && opts.durationSec > 0) {
      params.set('duration', String(Math.round(opts.durationSec)));
    }
    if (opts.autoCaption) {
      params.set('autoCaption', '1');
    }
    if (opts.forceAutoCaption) {
      params.set('forceAutoCaption', '1');
    }
    if (opts.forceRefresh) {
      params.set('refresh', '1');
    }

    const res = await fetchLyricsResponse(`/api/lyrics?${params.toString()}`);
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error('Lyrics service is temporarily unavailable. Please try again in a moment.');
    }

    const data = (await res.json()) as Partial<SongLyrics> & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Could not load lyrics for this song.');
    }

    const lines = Array.isArray(data.lines) ? data.lines : [];
    const instrumental = Boolean(data.instrumental);
    const missing = Boolean(data.missing) || (!instrumental && lines.length === 0);
    const autoCaptionStatus = normalizeAutoCaptionStatus(data.autoCaptionStatus);
    const autoCaptionError =
      typeof data.autoCaptionError === 'string' ? data.autoCaptionError : undefined;

    const normalized: SongLyrics = {
      trackId,
      lines,
      instrumental,
      missing,
      estimatedTiming: Boolean(data.estimatedTiming),
      generatedAt: typeof data.generatedAt === 'number' ? data.generatedAt : Date.now(),
      source: missing ? 'none' : normalizeSource(data.source),
      ...(autoCaptionStatus ? { autoCaptionStatus } : {}),
      ...(autoCaptionError ? { autoCaptionError } : {}),
    };

    if (!missing) {
      memoryCache.set(trackId, normalized);
      persistStorageCache();
    }
    return normalized;
  })();

  inFlight.set(flightKey, promise);
  promise.finally(() => {
    if (inFlight.get(flightKey) === promise) {
      inFlight.delete(flightKey);
    }
  });
  return promise;
}

export async function saveSongLyrics(params: {
  trackId: string;
  text?: string;
  lines?: LyricLine[];
  durationSec?: number;
  instrumental?: boolean;
  estimatedTiming?: boolean;
}): Promise<SongLyrics> {
  const res = await fetch('/api/lyrics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as Partial<SongLyrics> & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Could not save lyrics.');
  }
  const normalized: SongLyrics = {
    trackId: params.trackId,
    lines: Array.isArray(data.lines) ? data.lines : [],
    instrumental: Boolean(data.instrumental),
    missing: false,
    estimatedTiming: Boolean(data.estimatedTiming),
    generatedAt: typeof data.generatedAt === 'number' ? data.generatedAt : Date.now(),
    source: normalizeSource(data.source || 'manual'),
  };
  setCachedLyrics(normalized);
  return normalized;
}

export async function deleteSongLyrics(trackId: string): Promise<void> {
  const res = await fetch(`/api/lyrics?id=${encodeURIComponent(trackId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error('Could not delete saved lyrics.');
  }
  removeCachedLyrics(trackId);
}

/**
 * Returns the index of the currently sung lyric line, or -1 if between/before/after lines.
 * Uses a tiny lead anticipation (0.12s) so captions feel tightly locked to the vocal attack.
 */
export function findActiveLyricIndex(lines: LyricLine[], currentTimeSec: number): number {
  if (!lines || lines.length === 0) return -1;
  const t = currentTimeSec + 0.12;

  let lo = 0;
  let hi = lines.length - 1;
  let candidate = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].startSec <= t) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (candidate < 0) return -1;
  const line = lines[candidate];
  // Allow a brief grace hold of 0.45s past endSec so lines don't blink out harshly between breaths
  if (t <= line.endSec + 0.45) return candidate;
  return -1;
}

/**
 * Returns the next upcoming lyric line when the user is within `windowSec` of it.
 */
export function findUpcomingLyric(
  lines: LyricLine[],
  currentTimeSec: number,
  activeIdx: number,
  windowSec = 6
): LyricLine | null {
  if (!lines || lines.length === 0) return null;

  let nextIdx = -1;
  if (activeIdx >= 0) {
    nextIdx = activeIdx + 1;
  } else {
    nextIdx = lines.findIndex((l) => l.startSec > currentTimeSec);
  }

  if (nextIdx < 0 || nextIdx >= lines.length) return null;
  const next = lines[nextIdx];
  if (next.startSec - currentTimeSec <= windowSec) {
    return next;
  }
  return null;
}

/**
 * Optional LRC parser utility for standard `[mm:ss.xx] lyric` format.
 */
export function parseLrc(rawLrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const rowRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.+)/;
  for (const raw of rawLrc.split(/\r?\n/)) {
    const m = raw.match(rowRe);
    if (!m) continue;
    const min = Number(m[1]);
    const sec = Number(m[2]);
    const msPart = m[3] ? Number(m[3].padEnd(3, '0')) : 0;
    const text = m[4].trim();
    if (!text) continue;
    lines.push({
      startSec: Math.round((min * 60 + sec + msPart / 1000) * 100) / 100,
      endSec: 0,
      text,
    });
  }
  lines.sort((a, b) => a.startSec - b.startSec);
  for (let i = 0; i < lines.length; i++) {
    lines[i].endSec =
      i < lines.length - 1 ? Math.max(lines[i].startSec + 0.5, lines[i + 1].startSec) : lines[i].startSec + 4;
  }
  return lines;
}
