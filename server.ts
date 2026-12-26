import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { attachAuthServer } from './server/auth.ts';
import { attachMultiplayerServer, type MpSongRef } from './server/multiplayer.ts';
import {
  deleteLyricsFromSupabase,
  fetchLyricsFromSupabase,
  getQuotaCooldownMessage,
  hasGeminiKey,
  isAiQuotaAvailable,
  isSupabaseConfigured,
  normalizeLyricLookupKey,
  parseAnyLyricsText,
  sanitizeLyricLines,
  tryFetchEmbeddedDriveLyrics,
  tryFetchLrclibLyrics,
  tryFetchSidecarDriveLyrics,
  tryGenerateGeminiLyrics,
  upsertLyricsToSupabase,
  type DriveLyricSidecar,
  type ServerLyricsPayload,
} from './server/lyrics.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.use(express.json({ limit: '1mb' }));

const DEFAULT_DRIVE_FOLDERS = [
  { id: '1WM9HaW76QXWiqk2hQCtlwD2qNECYr8P7', fallbackTitle: 'Guitar Legends' },
  { id: '1BjLl97hZkAC-0m2ZxHS0ZSkOWmmodb0i', fallbackTitle: 'Guitar Legends' },
  { id: '13GYXO0CZI78WXwBmcYOfUvkDuYCDq489', fallbackTitle: 'Album 6' },
];
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{15,80}$/;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|flac|aac)$/i;
const LYRIC_EXT_RE = /\.(lrc|srt|vtt|txt)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|avi)$/i;
const MAX_DRIVE_AUDIO_BYTES = 50 * 1024 * 1024;
const LYRICS_CACHE_DIR = path.resolve(__dirname, '.cache', 'lyrics');

const lyricsMemoryCache = new Map<string, ServerLyricsPayload>();
const lyricsInFlight = new Map<string, Promise<ResolveResult>>();
const autoCaptionJobs = new Map<string, Promise<void>>();
const autoCaptionErrors = new Map<string, { message: string; at: number }>();
const autoCaptionCooldown = new Map<string, number>();
const AUTO_CAPTION_COOLDOWN_MS = 5 * 60 * 1000;
let sidecarsLoadingPromise: Promise<void> | null = null;
let cachedMatchmakingCatalog: MpSongRef[] = [];
let cachedLyricSidecars: DriveLyricSidecar[] = [];
let sidecarsLoadedOnce = false;

interface ResolveResult {
  payload: ServerLyricsPayload | null;
  storage?: string;
  autoCaptionStatus?: 'generating' | 'error' | 'unavailable';
  autoCaptionError?: string;
}

function resolveLyricCachePath(trackId: string): string | null {
  if (!DRIVE_ID_RE.test(trackId)) return null;
  const resolved = path.resolve(LYRICS_CACHE_DIR, `${trackId}.json`);
  if (!resolved.startsWith(LYRICS_CACHE_DIR + path.sep)) return null;
  return resolved;
}

function ensureLyricsCacheDir() {
  try {
    if (!fs.existsSync(LYRICS_CACHE_DIR)) {
      fs.mkdirSync(LYRICS_CACHE_DIR, { recursive: true });
    }
  } catch {
    // ignore fs errors (read-only host)
  }
}

function readLyricsDiskCache(trackId: string): ServerLyricsPayload | null {
  const filePath = resolveLyricCachePath(trackId);
  if (!filePath) return null;
  const cachedMem = lyricsMemoryCache.get(trackId);
  if (cachedMem) return cachedMem;
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as ServerLyricsPayload;
    if (parsed && Array.isArray(parsed.lines) && (parsed.instrumental || parsed.lines.length > 0)) {
      lyricsMemoryCache.set(trackId, parsed);
      return parsed;
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function writeLyricsDiskCache(payload: ServerLyricsPayload) {
  lyricsMemoryCache.set(payload.trackId, payload);
  const filePath = resolveLyricCachePath(payload.trackId);
  if (!filePath) return;
  try {
    ensureLyricsCacheDir();
    fs.writeFileSync(filePath, JSON.stringify(payload), 'utf8');
  } catch {
    // ignore write failures
  }
}

const supabaseSyncedIds = new Set<string>();

async function persistLyricsEverywhere(payload: ServerLyricsPayload): Promise<boolean> {
  writeLyricsDiskCache(payload);
  const ok = await upsertLyricsToSupabase(payload);
  if (ok) {
    supabaseSyncedIds.add(payload.trackId);
  }
  return ok;
}

function backfillDiskLyricsToSupabase() {
  if (!isSupabaseConfigured()) return;
  void (async () => {
    try {
      ensureLyricsCacheDir();
      const files = fs
        .readdirSync(LYRICS_CACHE_DIR)
        .filter((f) => f.endsWith('.json') && !f.startsWith('_'));
      for (const file of files) {
        const trackId = file.slice(0, -5);
        if (!DRIVE_ID_RE.test(trackId) || supabaseSyncedIds.has(trackId)) continue;
        const cached = readLyricsDiskCache(trackId);
        if (!cached) continue;
        const ok = await upsertLyricsToSupabase(cached);
        if (ok) supabaseSyncedIds.add(trackId);
      }
    } catch {
      // ignore backfill errors
    }
  })();
}
backfillDiskLyricsToSupabase();

function deleteLyricsDiskCache(trackId: string) {
  lyricsMemoryCache.delete(trackId);
  supabaseSyncedIds.delete(trackId);
  const filePath = resolveLyricCachePath(trackId);
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore fs errors
  }
}

function warmSidecarIndexInBackground() {
  if (sidecarsLoadedOnce || sidecarsLoadingPromise) return;
  sidecarsLoadingPromise = (async () => {
    try {
      const settled = await Promise.allSettled(
        DEFAULT_DRIVE_FOLDERS.map((f) => fetchDriveFolder(f.id, f.fallbackTitle))
      );
      const found: DriveLyricSidecar[] = [];
      for (const item of settled) {
        if (item.status === 'fulfilled') found.push(...item.value.sidecars);
      }
      cachedLyricSidecars = found;
      sidecarsLoadedOnce = true;
    } catch {
      // ignore warmup errors
    } finally {
      sidecarsLoadingPromise = null;
    }
  })();
}

function triggerBackgroundAutoCaption(
  fileId: string,
  ext: string,
  title: string,
  durationHintSec: number,
  fallbackPlain?: ServerLyricsPayload | null
) {
  if (autoCaptionJobs.has(fileId)) return;
  autoCaptionErrors.delete(fileId);

  const referenceText =
    fallbackPlain && fallbackPlain.lines.length > 0
      ? fallbackPlain.lines.map((l) => l.text).join('\n')
      : undefined;

  const job = (async () => {
    try {
      const aiResult = await tryGenerateGeminiLyrics(
        fileId,
        ext,
        title,
        durationHintSec,
        referenceText
      );
      if (aiResult.payload) {
        autoCaptionCooldown.delete(fileId);
        autoCaptionErrors.delete(fileId);
        await persistLyricsEverywhere(aiResult.payload);
        return;
      }
      // If AI failed and we had plain lyrics from a free source, save them as fallback
      if (fallbackPlain && (fallbackPlain.instrumental || fallbackPlain.lines.length > 0)) {
        await persistLyricsEverywhere(fallbackPlain);
        return;
      }
      autoCaptionCooldown.set(fileId, Date.now());
      autoCaptionErrors.set(fileId, {
        message: aiResult.error || 'Auto-caption unavailable.',
        at: Date.now(),
      });
    } catch (err) {
      if (fallbackPlain && (fallbackPlain.instrumental || fallbackPlain.lines.length > 0)) {
        await persistLyricsEverywhere(fallbackPlain);
        return;
      }
      autoCaptionCooldown.set(fileId, Date.now());
      autoCaptionErrors.set(fileId, {
        message: err instanceof Error ? err.message : 'Auto-caption failed.',
        at: Date.now(),
      });
    } finally {
      autoCaptionJobs.delete(fileId);
    }
  })();

  autoCaptionJobs.set(fileId, job);
}

async function resolveFreeLyricsForTrack(
  fileId: string,
  title: string,
  durationHintSec: number
): Promise<{ synced: ServerLyricsPayload | null; plain: ServerLyricsPayload | null }> {
  // Never block lookup waiting for all 3 Drive folder scrapes — warm index in background
  if (!sidecarsLoadedOnce) {
    warmSidecarIndexInBackground();
  }

  // Run all free sources in PARALLEL for fast response (<= ~4s worst case)
  const [sidecarRes, embeddedRes, lrclibRes] = await Promise.allSettled([
    cachedLyricSidecars.length > 0
      ? tryFetchSidecarDriveLyrics(fileId, title, cachedLyricSidecars, durationHintSec)
      : Promise.resolve(null),
    tryFetchEmbeddedDriveLyrics(fileId, durationHintSec),
    tryFetchLrclibLyrics(fileId, title, durationHintSec),
  ]);

  const candidates: ServerLyricsPayload[] = [];
  if (sidecarRes.status === 'fulfilled' && sidecarRes.value) candidates.push(sidecarRes.value);
  if (embeddedRes.status === 'fulfilled' && embeddedRes.value) candidates.push(embeddedRes.value);
  if (lrclibRes.status === 'fulfilled' && lrclibRes.value) candidates.push(lrclibRes.value);

  // Priority: Drive synced LRC > embedded synced tags > LRCLIB synced > instrumental > plain text
  const synced =
    candidates.find((c) => !c.estimatedTiming && !c.instrumental && c.source === 'lrc') ||
    candidates.find((c) => !c.estimatedTiming && !c.instrumental && c.source === 'embedded') ||
    candidates.find((c) => !c.estimatedTiming && !c.instrumental && c.source === 'lrclib') ||
    candidates.find((c) => c.instrumental) ||
    null;

  const plain = candidates.find((c) => c.estimatedTiming && c.lines.length > 0) || null;
  return { synced, plain };
}

async function resolveLyricsWithFallback(
  fileId: string,
  ext: string,
  title: string,
  durationHintSec: number,
  allowAutoCaption: boolean
): Promise<ResolveResult> {
  // If a background auto-caption job is already running, return immediately so UI can poll
  if (autoCaptionJobs.has(fileId)) {
    return { payload: null, autoCaptionStatus: 'generating' };
  }

  // 1. Local disk cache FIRST (instant, 0ms network overhead)
  const fromDisk = readLyricsDiskCache(fileId);
  if (fromDisk) {
    if (isSupabaseConfigured() && !supabaseSyncedIds.has(fileId)) {
      void upsertLyricsToSupabase(fromDisk).then((ok) => {
        if (ok) supabaseSyncedIds.add(fileId);
      });
    }
    return { payload: fromDisk, storage: 'cache' };
  }

  // 2. Shared Supabase database (fast 2.5s timeout, zero AI)
  const fromDb = await fetchLyricsFromSupabase(fileId);
  if (fromDb) {
    supabaseSyncedIds.add(fileId);
    writeLyricsDiskCache(fromDb);
    return { payload: fromDb, storage: 'database' };
  }

  // 3. Parallel free lookup (Drive sidecar + embedded tags + strict LRCLIB)
  const { synced, plain } = await resolveFreeLyricsForTrack(fileId, title, durationHintSec);
  if (synced) {
    autoCaptionCooldown.delete(fileId);
    autoCaptionErrors.delete(fileId);
    void persistLyricsEverywhere(synced);
    return { payload: synced, storage: 'free-search' };
  }

  // AI lyric generation/regeneration is disabled — fall back to free plain lyrics if found.
  if (plain) {
    void persistLyricsEverywhere(plain);
    return { payload: plain, storage: 'free-search' };
  }

  return {
    payload: null,
  };
}

interface DriveTrackEntry {
  id: string;
  name: string;
  title: string;
  ext: string;
  modified: string;
  folderId: string;
  folderTitle: string;
}

interface DriveFolderSummary {
  id: string;
  title: string;
  count: number;
}

function extractDriveFolderId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (DRIVE_ID_RE.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    if (u.hostname !== 'drive.google.com') return null;
    const folderMatch = u.pathname.match(/\/folders\/([a-zA-Z0-9_-]{15,80})/);
    if (folderMatch) return folderMatch[1];
    const idParam = u.searchParams.get('id');
    if (idParam && DRIVE_ID_RE.test(idParam)) return idParam;
  } catch {
    return null;
  }
  return null;
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        if (entity.startsWith('#x')) {
          const code = Number.parseInt(entity.slice(2), 16);
          return Number.isFinite(code) ? String.fromCodePoint(code) : full;
        }
        if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10);
          return Number.isFinite(code) ? String.fromCodePoint(code) : full;
        }
        return full;
      }
    }
  });
}

function cleanDriveTrackTitle(fileName: string): string {
  return fileName
    .replace(AUDIO_EXT_RE, '')
    .replace(/\s*[-–—]\s*usesuno\.com\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferAudioMime(ext: string, headerType: string | null): string {
  const cleanHeader = (headerType || '').split(';')[0].trim().toLowerCase();
  if (cleanHeader.startsWith('audio/')) return cleanHeader;
  switch (ext.toLowerCase()) {
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'm4a':
    case 'aac':
      return 'audio/mp4';
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    default:
      return 'audio/mpeg';
  }
}

async function fetchDriveFolder(
  folderId: string,
  fallbackTitle = 'Google Drive'
): Promise<{
  folderId: string;
  folderTitle: string;
  files: DriveTrackEntry[];
  sidecars: DriveLyricSidecar[];
  skippedVideos: number;
}> {
  const viewUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
  const upstream = await fetch(viewUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(10000),
  });

  if (!upstream.ok) {
    throw new Error('Could not read that Google Drive folder. Check that link sharing is set to Anyone with the link.');
  }

  const html = await upstream.text();
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  const rawTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : fallbackTitle;
  const folderTitle = /^music$/i.test(rawTitle) ? 'Guitar Legends' : rawTitle;

  const files: DriveTrackEntry[] = [];
  const sidecars: DriveLyricSidecar[] = [];
  const seen = new Set<string>();
  let skippedVideos = 0;

  const entryRe =
    /id="entry-([a-zA-Z0-9_-]{15,80})"[\s\S]*?<div class="flip-entry-title">([^<]+)<\/div>(?:[\s\S]*?<div class="flip-entry-last-modified"><div>([^<]*)<\/div>)?/g;

  for (const match of html.matchAll(entryRe)) {
    const id = match[1];
    if (!DRIVE_ID_RE.test(id) || seen.has(id)) continue;
    const rawName = decodeHtmlEntities(match[2]).trim();
    const modified = match[3] ? decodeHtmlEntities(match[3]).trim() : '';

    if (LYRIC_EXT_RE.test(rawName)) {
      seen.add(id);
      const extMatch = rawName.match(LYRIC_EXT_RE);
      sidecars.push({
        id,
        name: rawName,
        baseKey: normalizeLyricLookupKey(rawName),
        ext: extMatch ? extMatch[1].toLowerCase() : 'lrc',
        folderId,
      });
      continue;
    }

    if (!AUDIO_EXT_RE.test(rawName)) {
      if (VIDEO_EXT_RE.test(rawName)) skippedVideos += 1;
      continue;
    }

    seen.add(id);
    const extMatch = rawName.match(AUDIO_EXT_RE);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'mp3';
    files.push({
      id,
      name: rawName,
      title: cleanDriveTrackTitle(rawName) || rawName,
      ext,
      modified,
      folderId,
      folderTitle,
    });
  }

  files.sort((a, b) => a.title.localeCompare(b.title));

  return { folderId, folderTitle, files, sidecars, skippedVideos };
}

app.get('/api/drive/folder', async (req: Request, res: Response) => {
  const rawInput = typeof req.query.id === 'string' ? req.query.id.trim() : '';

  if (rawInput) {
    const folderId = extractDriveFolderId(rawInput);
    if (!folderId) {
      res.status(400).json({ error: 'Enter a valid public Google Drive folder link or ID.' });
      return;
    }
    try {
      const result = await fetchDriveFolder(folderId, 'Custom Folder');
      const folders: DriveFolderSummary[] = [
        { id: result.folderId, title: result.folderTitle, count: result.files.length },
      ];
      res.json({ ...result, folders });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load Google Drive folder.';
      res.status(502).json({ error: message });
    }
    return;
  }

  try {
    const settled = await Promise.allSettled(
      DEFAULT_DRIVE_FOLDERS.map((f) => fetchDriveFolder(f.id, f.fallbackTitle))
    );

    const files: DriveTrackEntry[] = [];
    const sidecars: DriveLyricSidecar[] = [];
    const seen = new Set<string>();
    const folders: DriveFolderSummary[] = [];
    let skippedVideos = 0;

    for (const item of settled) {
      if (item.status !== 'fulfilled') continue;
      const val = item.value;
      skippedVideos += val.skippedVideos;
      sidecars.push(...val.sidecars);
      let folderCount = 0;
      for (const file of val.files) {
        if (seen.has(file.id)) continue;
        seen.add(file.id);
        files.push(file);
        folderCount += 1;
      }
      folders.push({ id: val.folderId, title: val.folderTitle, count: folderCount });
    }

    if (folders.length === 0) {
      res.status(502).json({ error: 'Could not reach Google Drive folders right now.' });
      return;
    }

    files.sort((a, b) => a.title.localeCompare(b.title));
    cachedLyricSidecars = sidecars;
    sidecarsLoadedOnce = true;

    cachedMatchmakingCatalog = files.map((f) => ({
      key: `drive-${f.id}-electric`,
      title: f.title,
      artist: 'Guitar Legends',
      source: 'drive',
      driveId: f.id,
      ext: f.ext,
    }));

    res.json({
      folderId: 'all',
      folderTitle: 'Google Drive Library',
      folders,
      files,
      skippedVideos,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load Google Drive library.';
    res.status(502).json({ error: message });
  }
});

app.get('/api/drive/audio', async (req: Request, res: Response) => {
  const fileId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const ext = typeof req.query.ext === 'string' ? req.query.ext.trim().toLowerCase() : 'mp3';
  if (!DRIVE_ID_RE.test(fileId)) {
    res.status(400).json({ error: 'Invalid Google Drive file ID.' });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  let nodeStream: Readable | null = null;
  res.on('close', () => {
    clearTimeout(timeout);
    if (!res.writableEnded) {
      controller.abort();
      nodeStream?.destroy();
    }
  });

  try {
    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36',
    };
    const range = req.headers.range;
    if (typeof range === 'string' && /^bytes=\d*-\d*$/.test(range)) {
      headers.Range = range;
    }

    const dlUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
    const upstream = await fetch(dlUrl, {
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });

    if (!upstream.ok && upstream.status !== 206) {
      res.status(502).json({ error: 'Google Drive could not serve this audio file.' });
      return;
    }

    const rawCt = (upstream.headers.get('content-type') || '').toLowerCase();
    if (rawCt.includes('text/html')) {
      res.status(502).json({ error: 'Google Drive blocked direct download for this file. Make sure it is shared publicly.' });
      return;
    }

    const contentLength = Number(upstream.headers.get('content-length') || '0');
    if (contentLength > MAX_DRIVE_AUDIO_BYTES) {
      res.status(413).json({ error: 'Audio file exceeds the 50 MB streaming limit.' });
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', inferAudioMime(ext, rawCt));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=1800');
    if (upstream.headers.get('content-length')) {
      res.setHeader('Content-Length', upstream.headers.get('content-length') as string);
    }
    if (upstream.headers.get('content-range')) {
      res.setHeader('Content-Range', upstream.headers.get('content-range') as string);
    }

    if (!upstream.body) {
      res.end();
      return;
    }

    nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).json({ error: 'Stream interrupted while downloading audio.' });
      } else if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      const message = err instanceof Error ? err.message : 'Failed to stream Google Drive audio.';
      res.status(502).json({ error: message });
    }
  } finally {
    clearTimeout(timeout);
  }
});

// Fast DB-first lyrics endpoint:
// memory -> disk cache -> Supabase public.song_lyrics -> parallel free sources
// -> non-blocking background Gemini auto-caption (returns autoCaptionStatus='generating' for polling).
app.get('/api/lyrics', async (req: Request, res: Response) => {
  const fileId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const ext = typeof req.query.ext === 'string' ? req.query.ext.trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) : 'mp3';
  const title = typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 200) : '';
  const durationHint = Number(req.query.duration || '0');
  const durationHintSec = Number.isFinite(durationHint) && durationHint > 0 ? durationHint : 0;
  const allowAutoCaption = req.query.autoCaption === '1' || req.query.autoCaption === 'true';
  const forceAutoCaption = req.query.forceAutoCaption === '1' || req.query.forceAutoCaption === 'true';
  const forceRefresh = req.query.refresh === '1';

  if (!DRIVE_ID_RE.test(fileId)) {
    res.status(400).json({ error: 'Invalid Google Drive file ID.' });
    return;
  }

  // AI lyric generation & regeneration are disabled; lyrics are posted manually.
  if (forceAutoCaption) {
    res.json({
      trackId: fileId,
      lines: [],
      instrumental: false,
      missing: true,
      autoCaptionStatus: 'unavailable',
      autoCaptionError: 'Automatic lyric generation is disabled. Add or paste lyrics manually.',
      generatedAt: Date.now(),
      source: 'none',
      cached: false,
    });
    return;
  }

  if (!forceRefresh) {
    if (autoCaptionJobs.has(fileId)) {
      res.json({
        trackId: fileId,
        lines: [],
        instrumental: false,
        missing: true,
        autoCaptionStatus: 'generating',
        generatedAt: Date.now(),
        source: 'none',
        cached: false,
      });
      return;
    }
    const cachedMem = lyricsMemoryCache.get(fileId);
    if (cachedMem) {
      res.json({ ...cachedMem, cached: true, storage: 'memory', missing: false });
      return;
    }
  } else {
    autoCaptionCooldown.delete(fileId);
    autoCaptionErrors.delete(fileId);
  }

  try {
    const flightKey = `${fileId}:${allowAutoCaption ? 'ai' : 'free'}`;
    let pending = !forceRefresh ? lyricsInFlight.get(flightKey) : undefined;
    if (!pending) {
      pending = resolveLyricsWithFallback(fileId, ext, title, durationHintSec, allowAutoCaption);
      lyricsInFlight.set(flightKey, pending);
      pending.finally(() => {
        if (lyricsInFlight.get(flightKey) === pending) {
          lyricsInFlight.delete(flightKey);
        }
      });
    }
    const result = await pending;
    if (!result.payload) {
      res.json({
        trackId: fileId,
        lines: [],
        instrumental: false,
        missing: true,
        generatedAt: Date.now(),
        source: 'none',
        cached: false,
        ...(result.autoCaptionStatus ? { autoCaptionStatus: result.autoCaptionStatus } : {}),
        ...(result.autoCaptionError ? { autoCaptionError: result.autoCaptionError } : {}),
      });
      return;
    }
    res.json({
      ...result.payload,
      cached: result.storage === 'database' || result.storage === 'cache',
      storage: result.storage,
      missing: false,
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Could not load lyrics right now.';
    res.status(502).json({ error: rawMsg });
  }
});

// Save user-imported or tap-synced lyrics permanently on the server AND Supabase public.song_lyrics
app.post('/api/lyrics', async (req: Request, res: Response) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const fileId = typeof body.trackId === 'string' ? body.trackId.trim() : '';
  if (!DRIVE_ID_RE.test(fileId)) {
    res.status(400).json({ error: 'Invalid track ID.' });
    return;
  }

  const durationHint = Number(body.durationSec || 0);
  const durationSec = Number.isFinite(durationHint) && durationHint > 0 ? durationHint : 180;
  const instrumental = Boolean(body.instrumental);

  if (instrumental) {
    const payload: ServerLyricsPayload = {
      trackId: fileId,
      lines: [],
      instrumental: true,
      generatedAt: Date.now(),
      source: 'manual',
    };
    const persistedToDb = await persistLyricsEverywhere(payload);
    autoCaptionCooldown.delete(fileId);
    res.json({ ...payload, missing: false, persistedToDb });
    return;
  }

  let lines = sanitizeLyricLines(body.lines, durationSec);
  let estimatedTiming = Boolean(body.estimatedTiming);

  if (lines.length === 0 && typeof body.text === 'string' && body.text.trim()) {
    if (body.text.length > 200_000) {
      res.status(413).json({ error: 'Lyrics text is too large.' });
      return;
    }
    const parsed = parseAnyLyricsText(body.text, durationSec);
    lines = parsed.lines;
    estimatedTiming = parsed.estimatedTiming;
  }

  if (lines.length === 0) {
    res.status(400).json({ error: 'Paste lyrics or upload a .lrc, .srt, .vtt, or .txt file first.' });
    return;
  }

  const payload: ServerLyricsPayload = {
    trackId: fileId,
    lines,
    instrumental: false,
    generatedAt: Date.now(),
    source: 'manual',
    estimatedTiming,
  };
  const persistedToDb = await persistLyricsEverywhere(payload);
  autoCaptionCooldown.delete(fileId);
  res.json({ ...payload, missing: false, persistedToDb });
});

app.delete('/api/lyrics', async (req: Request, res: Response) => {
  const fileId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  if (!DRIVE_ID_RE.test(fileId)) {
    res.status(400).json({ error: 'Invalid track ID.' });
    return;
  }
  autoCaptionCooldown.delete(fileId);
  deleteLyricsDiskCache(fileId);
  const deletedFromDb = await deleteLyricsFromSupabase(fileId);
  res.json({ ok: true, deletedFromDb });
});

// Explicitly block removed YouTube & preview endpoints
app.all(['/api/youtube/*', '/api/analyze-guitar', '/api/audio-preview'], (_req: Request, res: Response) => {
  res.status(410).json({ error: 'YouTube search and analysis have been permanently disabled. Use the Google Drive library.' });
});

async function startServer() {
  const authService = attachAuthServer(app);
  const httpServer = http.createServer(app);
  attachMultiplayerServer(httpServer, app, () => cachedMatchmakingCatalog, authService);

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(__dirname, 'dist'));
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`FretLine server ready on http://localhost:${PORT} (HTTP + WebSocket multiplayer)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
