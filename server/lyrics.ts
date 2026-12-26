import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';

const execFileAsync = promisify(execFile);

export interface ServerLyricLine {
  startSec: number;
  endSec: number;
  text: string;
}

export type LyricsSourceKind = 'lrc' | 'lrclib' | 'embedded' | 'manual' | 'gemini';

export interface ServerLyricsPayload {
  trackId: string;
  lines: ServerLyricLine[];
  instrumental: boolean;
  generatedAt: number;
  source: LyricsSourceKind;
  estimatedTiming?: boolean;
}

export interface DriveLyricSidecar {
  id: string;
  name: string;
  baseKey: string;
  ext: string;
  folderId: string;
}

const MAX_EMBEDDED_PEEK_BYTES = 512 * 1024;
const MAX_SIDECAR_BYTES = 512 * 1024;
const MAX_RAW_AI_AUDIO_BYTES = 32 * 1024 * 1024;
const MAX_AI_INLINE_BYTES = 12 * 1024 * 1024;
const ALLOWED_LYRIC_SOURCES = new Set<LyricsSourceKind>([
  'lrc',
  'lrclib',
  'embedded',
  'manual',
  'gemini',
]);

let sharedGeminiClient: GoogleGenAI | null = null;
export function hasGeminiKey(): boolean {
  return Boolean((process.env.GEMINI_API_KEY || '').trim());
}

const AI_COOLDOWN_PATH = path.resolve(process.cwd(), '.cache', 'lyrics', '_ai_cooldown.json');
const AI_LYRICS_MODELS: Array<{ name: string; thinkingLevel: 'low' | 'minimal' }> = [
  { name: 'gemini-helium', thinkingLevel: 'low' },
  { name: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
];
const modelCooldownUntil = new Map<string, number>();
let cooldownLoaded = false;

function loadModelCooldowns() {
  if (cooldownLoaded) return;
  cooldownLoaded = true;
  try {
    const raw = fsSync.readFileSync(AI_COOLDOWN_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, number>;
    const now = Date.now();
    for (const [model, until] of Object.entries(parsed)) {
      if (typeof until === 'number' && until > now) {
        modelCooldownUntil.set(model, until);
      }
    }
  } catch {
    // file may not exist yet
  }
}

function saveModelCooldowns() {
  try {
    const dir = path.dirname(AI_COOLDOWN_PATH);
    if (!fsSync.existsSync(dir)) fsSync.mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const obj: Record<string, number> = {};
    for (const [model, until] of modelCooldownUntil.entries()) {
      if (until > now) obj[model] = until;
    }
    fsSync.writeFileSync(AI_COOLDOWN_PATH, JSON.stringify(obj), 'utf8');
  } catch {
    // ignore fs errors
  }
}

function parseRetryDelayMs(rawMsg: string): number {
  const match = rawMsg.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i);
  if (match && (match[1] || match[2] || match[3])) {
    const hours = Number(match[1] || 0);
    const mins = Number(match[2] || 0);
    const secs = Number(match[3] || 0);
    const totalMs = (hours * 3600 + mins * 60 + secs) * 1000;
    if (totalMs > 0) return Math.min(totalMs, 12 * 60 * 60 * 1000);
  }
  if (/per day|daily/i.test(rawMsg)) {
    return 6 * 60 * 60 * 1000;
  }
  return 10 * 60 * 1000;
}

function getAvailableAiModels(): Array<{ name: string; thinkingLevel: 'low' | 'minimal' }> {
  loadModelCooldowns();
  const now = Date.now();
  return AI_LYRICS_MODELS.filter((m) => (modelCooldownUntil.get(m.name) ?? 0) <= now);
}

export function isAiQuotaAvailable(): boolean {
  return hasGeminiKey() && getAvailableAiModels().length > 0;
}

export function getQuotaCooldownMessage(): string {
  const now = Date.now();
  let soonest = Infinity;
  for (const m of AI_LYRICS_MODELS) {
    const until = modelCooldownUntil.get(m.name) ?? 0;
    if (until > now && until < soonest) soonest = until;
  }
  if (!Number.isFinite(soonest)) {
    return 'Free-tier AI rate limit reached. Please wait a moment and try again.';
  }
  const minsLeft = Math.max(1, Math.ceil((soonest - now) / 60000));
  if (minsLeft >= 60) {
    const hrs = Math.floor(minsLeft / 60);
    const remMins = minsLeft % 60;
    return `Daily free-tier AI limit reached (resets in ~${hrs}h${remMins > 0 ? ` ${remMins}m` : ''}). Upload a .lrc file or use Tap-to-Sync in the meantime.`;
  }
  return `Free-tier AI rate limit reached (retry in ~${minsLeft}m). Upload a .lrc file or use Tap-to-Sync in the meantime.`;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!sharedGeminiClient) {
    sharedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedGeminiClient;
}

function getSupabaseConfig(): { url: string; key: string } | null {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !key) return null;
  return { url, key };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

function buildSupabaseHeaders(key: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: key,
    ...(extra || {}),
  };
  // Legacy JWT keys (eyJ...) require Authorization: Bearer; newer sb_* keys authenticate via apikey
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

let loggedMissingSupabase = false;
function logSupabaseMissingOnce() {
  if (loggedMissingSupabase) return;
  loggedMissingSupabase = true;
  console.warn('[lyrics] Supabase env vars (SUPABASE_URL + key) not set — saving lyrics to local disk cache only.');
}

function sanitizeSource(raw: unknown): LyricsSourceKind {
  if (typeof raw === 'string' && ALLOWED_LYRIC_SOURCES.has(raw as LyricsSourceKind)) {
    return raw as LyricsSourceKind;
  }
  return 'manual';
}

export async function fetchLyricsFromSupabase(
  trackId: string
): Promise<ServerLyricsPayload | null> {
  const cfg = getSupabaseConfig();
  if (!cfg || !trackId) return null;
  try {
    const url =
      `${cfg.url}/rest/v1/song_lyrics` +
      `?track_id=eq.${encodeURIComponent(trackId)}` +
      `&select=track_id,lines,instrumental,estimated_timing,source,generated_at,updated_at&limit=1`;
    const res = await fetch(url, {
      headers: buildSupabaseHeaders(cfg.key, { Accept: 'application/json' }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      console.warn(`[lyrics] Supabase GET song_lyrics failed (${res.status}): ${detail}`);
      return null;
    }
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const row = rows[0];
    const instrumental = Boolean(row.instrumental);
    const lines = sanitizeLyricLines(row.lines, 0);
    if (!instrumental && lines.length === 0) return null;
    const genRaw = row.generated_at ?? row.updated_at;
    const generatedAt = genRaw ? Date.parse(String(genRaw)) || Date.now() : Date.now();
    return {
      trackId: String(row.track_id || trackId),
      lines,
      instrumental,
      estimatedTiming: Boolean(row.estimated_timing),
      source: sanitizeSource(row.source),
      generatedAt,
    };
  } catch (err) {
    console.warn(`[lyrics] Supabase GET error: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

export async function upsertLyricsToSupabase(payload: ServerLyricsPayload): Promise<boolean> {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    logSupabaseMissingOnce();
    return false;
  }
  if (!payload.trackId) return false;
  if (!payload.instrumental && payload.lines.length === 0) return false;
  try {
    const nowIso = new Date().toISOString();
    const generatedIso = new Date(payload.generatedAt || Date.now()).toISOString();
    const res = await fetch(`${cfg.url}/rest/v1/song_lyrics?on_conflict=track_id`, {
      method: 'POST',
      headers: buildSupabaseHeaders(cfg.key, {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify({
        track_id: payload.trackId,
        lines: payload.lines,
        instrumental: Boolean(payload.instrumental),
        estimated_timing: Boolean(payload.estimatedTiming),
        source: sanitizeSource(payload.source),
        generated_at: generatedIso,
        updated_at: nowIso,
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 240);
      console.warn(`[lyrics] Supabase UPSERT song_lyrics failed (${res.status}): ${detail}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[lyrics] Supabase UPSERT error: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export async function deleteLyricsFromSupabase(trackId: string): Promise<boolean> {
  const cfg = getSupabaseConfig();
  if (!cfg || !trackId) return false;
  try {
    const res = await fetch(
      `${cfg.url}/rest/v1/song_lyrics?track_id=eq.${encodeURIComponent(trackId)}`,
      {
        method: 'DELETE',
        headers: buildSupabaseHeaders(cfg.key),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      console.warn(`[lyrics] Supabase DELETE song_lyrics failed (${res.status}): ${detail}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[lyrics] Supabase DELETE error: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export function normalizeLyricLookupKey(input: string): string {
  return input
    .toLowerCase()
    .replace(/\.(mp3|wav|m4a|ogg|flac|aac|lrc|srt|vtt|txt)$/i, '')
    .replace(/_/g, ' ')
    .replace(/^\d{1,3}\s*[.\-–—]\s*/, '')
    .replace(/\s*[-–—]\s*usesuno\.com\b/gi, '')
    .replace(
      /\s*[\[(]\s*(?:official\s+(?:music\s+)?(?:video|audio|lyric(?:s)?\s+video|visualizer)|lyrics?|audio|video|hd|hq|4k|v\s*\d+|version\s*\d+|take\s*\d+|remaster(?:ed)?(?:\s*\d{4})?|edit|mix|demo|alt|live|acoustic|instrumental|explicit|clean|radio\s*edit|final|master|extended)\s*[\])]/gi,
      ' '
    )
    .replace(/\b(?:feat|ft)\.?\s+[^(\[-]+/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function cleanSearchTitle(rawTitle: string): { artist?: string; title: string } {
  const cleaned = rawTitle
    .replace(/\.(mp3|wav|m4a|ogg|flac|aac)$/i, '')
    .replace(/_/g, ' ')
    .replace(/^\d{1,3}\s*[.\-–—]\s*/, '')
    .replace(/\s*[-–—]\s*usesuno\.com\b/gi, '')
    .replace(
      /\s*[\[(]\s*(?:official\s+(?:music\s+)?(?:video|audio|lyric(?:s)?\s+video|visualizer)|lyrics?|audio|video|hd|hq|4k|v\s*\d+|version\s*\d+|take\s*\d+|remaster(?:ed)?(?:\s*\d{4})?|edit|mix|demo|alt|final|master|extended)\s*[\])]/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();

  const splitMatch = cleaned.match(/^(.{2,60}?)\s+[-–—]\s+(.{2,100})$/);
  if (splitMatch) {
    return {
      artist: splitMatch[1].replace(/\b(?:feat|ft)\.?\s+.+$/i, '').trim(),
      title: splitMatch[2].replace(/\b(?:feat|ft)\.?\s+.+$/i, '').trim(),
    };
  }
  return { title: cleaned.replace(/\b(?:feat|ft)\.?\s+.+$/i, '').trim() };
}

export function sanitizeLyricLines(raw: unknown, maxDurationSec: number): ServerLyricLine[] {
  if (!Array.isArray(raw)) return [];
  const cap = maxDurationSec > 0 ? maxDurationSec + 15 : 1800;
  const cleaned: ServerLyricLine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const text = typeof rec.text === 'string' ? rec.text.replace(/\s+/g, ' ').trim() : '';
    const startSec = Number(rec.startSec);
    const endSec = Number(rec.endSec);
    if (!text || text.length > 240) continue;
    if (!Number.isFinite(startSec) || startSec < 0 || startSec > cap) continue;
    const safeEnd = Number.isFinite(endSec) && endSec > startSec ? Math.min(cap, endSec) : startSec + 3;
    cleaned.push({
      startSec: Math.round(startSec * 100) / 100,
      endSec: Math.round(safeEnd * 100) / 100,
      text,
    });
  }
  cleaned.sort((a, b) => a.startSec - b.startSec);
  for (let i = 0; i < cleaned.length - 1; i++) {
    if (cleaned[i].endSec > cleaned[i + 1].startSec) {
      cleaned[i].endSec = Math.max(cleaned[i].startSec + 0.25, cleaned[i + 1].startSec);
    }
  }
  return cleaned;
}

/**
 * Parse LRC format (including multi-timestamp lines like `[00:12.00][01:02.00] Chorus`).
 */
export function parseLrcText(raw: string): ServerLyricLine[] {
  const offsetMatch = raw.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offsetSec = offsetMatch ? Number(offsetMatch[1]) / 1000 : 0;

  const entries: Array<{ startSec: number; text: string }> = [];
  const tagRe = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const rawLine of raw.split(/\r?\n/)) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    tagRe.lastIndex = 0;
    while ((match = tagRe.exec(rawLine)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const fracRaw = match[3] || '';
      const frac = fracRaw ? Number(fracRaw.padEnd(3, '0')) / 1000 : 0;
      const t = Math.max(0, min * 60 + sec + frac + offsetSec);
      timestamps.push(t);
    }
    if (timestamps.length === 0) continue;
    const text = rawLine.replace(tagRe, '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    for (const t of timestamps) {
      entries.push({ startSec: Math.round(t * 100) / 100, text });
    }
  }

  entries.sort((a, b) => a.startSec - b.startSec);
  return entries.map((e, i) => ({
    startSec: e.startSec,
    endSec:
      i < entries.length - 1
        ? Math.round(Math.max(e.startSec + 0.35, Math.min(entries[i + 1].startSec, e.startSec + 8)) * 100) / 100
        : Math.round((e.startSec + 4) * 100) / 100,
    text: e.text,
  }));
}

/**
 * Parse SRT or WebVTT subtitle cues into timed lyric lines.
 */
export function parseSrtOrVtt(raw: string): ServerLyricLine[] {
  const cueRe =
    /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})[^\r\n]*\r?\n([\s\S]*?)(?=\r?\n\r?\n|$)/g;
  const lines: ServerLyricLine[] = [];
  let match: RegExpExecArray | null;
  while ((match = cueRe.exec(raw)) !== null) {
    const startSec =
      Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
    const endSec =
      Number(match[5] || 0) * 3600 + Number(match[6]) * 60 + Number(match[7]) + Number(match[8]) / 1000;
    const text = match[9]
      .replace(/<[^>]+>/g, '')
      .replace(/\r?\n/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    lines.push({
      startSec: Math.round(startSec * 100) / 100,
      endSec: Math.round(Math.max(startSec + 0.4, endSec) * 100) / 100,
      text,
    });
  }
  return sanitizeLyricLines(lines, 0);
}

/**
 * Distribute plain untimed lyrics smoothly across the song duration.
 */
export function distributePlainLyrics(raw: string, durationSec: number): ServerLyricLine[] {
  const cleanedLines = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => {
      if (!line) return false;
      // Skip common structural tags like [Verse 1], [Chorus], (Guitar Solo)
      if (/^\[[^\]]{1,40}\]$/.test(line)) return false;
      return true;
    })
    .slice(0, 300);

  if (cleanedLines.length === 0) return [];
  const totalDur = durationSec > 20 ? durationSec : 180;
  const startPad = Math.min(8, totalDur * 0.05);
  const endPad = Math.min(10, totalDur * 0.06);
  const span = Math.max(cleanedLines.length * 1.5, totalDur - startPad - endPad);
  const step = span / cleanedLines.length;

  return cleanedLines.map((text, idx) => {
    const startSec = Math.round((startPad + idx * step) * 100) / 100;
    const endSec = Math.round((startPad + (idx + 1) * step - 0.15) * 100) / 100;
    return {
      startSec,
      endSec: Math.max(startSec + 0.4, endSec),
      text: text.slice(0, 220),
    };
  });
}

/**
 * Auto-detect LRC, SRT/VTT, or plain lyrics from pasted or uploaded text.
 */
export function parseAnyLyricsText(
  raw: string,
  durationSec: number
): { lines: ServerLyricLine[]; estimatedTiming: boolean; detectedFormat: 'lrc' | 'srt' | 'plain' } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { lines: [], estimatedTiming: false, detectedFormat: 'plain' };
  }
  if (/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(trimmed)) {
    const lrc = parseLrcText(trimmed);
    if (lrc.length > 0) return { lines: lrc, estimatedTiming: false, detectedFormat: 'lrc' };
  }
  if (/\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{2}:\d{2}[.,]\d{3}/.test(trimmed)) {
    const sub = parseSrtOrVtt(trimmed);
    if (sub.length > 0) return { lines: sub, estimatedTiming: false, detectedFormat: 'srt' };
  }
  return {
    lines: distributePlainLyrics(trimmed, durationSec),
    estimatedTiming: true,
    detectedFormat: 'plain',
  };
}

function decodeId3Text(encodingByte: number, payload: Buffer): string {
  if (payload.length === 0) return '';
  if (encodingByte === 0) return payload.toString('latin1').replace(/\0+$/, '').trim();
  if (encodingByte === 3) return payload.toString('utf8').replace(/\0+$/, '').trim();
  if (encodingByte === 1 || encodingByte === 2) {
    // UTF-16 with BOM (1) or UTF-16BE (2)
    if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
      return payload.subarray(2).toString('utf16le').replace(/\0+$/, '').trim();
    }
    const swapped = Buffer.alloc(payload.length - (payload.length % 2));
    const start = payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff ? 2 : 0;
    for (let i = start; i + 1 < payload.length; i += 2) {
      const dst = i - start;
      swapped[dst] = payload[i + 1];
      swapped[dst + 1] = payload[i];
    }
    return swapped.subarray(0, payload.length - start).toString('utf16le').replace(/\0+$/, '').trim();
  }
  return payload.toString('utf8').replace(/\0+$/, '').trim();
}

function findNullTerminator(buf: Buffer, start: number, encodingByte: number): number {
  if (encodingByte === 1 || encodingByte === 2) {
    for (let i = start; i + 1 < buf.length; i += 2) {
      if (buf[i] === 0 && buf[i + 1] === 0) return i;
    }
    return -1;
  }
  return buf.indexOf(0, start);
}

function readSynchsafeInt(buf: Buffer, offset: number): number {
  return (
    ((buf[offset] & 0x7f) << 21) |
    ((buf[offset + 1] & 0x7f) << 14) |
    ((buf[offset + 2] & 0x7f) << 7) |
    (buf[offset + 3] & 0x7f)
  );
}

/**
 * Extract embedded lyrics from ID3v2 (SYLT / USLT / TXXX:LYRICS) inside MP3 headers.
 */
function extractId3Lyrics(buf: Buffer, durationSec: number): { lines: ServerLyricLine[]; estimatedTiming: boolean } | null {
  if (buf.length < 10 || buf.subarray(0, 3).toString('ascii') !== 'ID3') return null;
  const major = buf[3];
  const tagSize = readSynchsafeInt(buf, 6);
  const limit = Math.min(buf.length, 10 + tagSize);
  let pos = 10;

  // Skip extended header if present
  if ((buf[5] & 0x40) !== 0 && pos + 4 <= limit) {
    const extSize = major === 4 ? readSynchsafeInt(buf, pos) : buf.readUInt32BE(pos);
    pos += major === 4 ? extSize : extSize + 4;
  }

  let plainFallback = '';

  while (pos + 10 <= limit) {
    const frameId = buf.subarray(pos, pos + 4).toString('ascii');
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
    const frameSize =
      major === 4 ? readSynchsafeInt(buf, pos + 4) : buf.readUInt32BE(pos + 4);
    if (frameSize <= 0 || pos + 10 + frameSize > buf.length) break;

    const frame = buf.subarray(pos + 10, pos + 10 + frameSize);
    pos += 10 + frameSize;

    if (frameId === 'SYLT' && frame.length > 8) {
      const enc = frame[0];
      const timeStampFormat = frame[4]; // 2 = milliseconds
      if (timeStampFormat === 2) {
        const descEnd = findNullTerminator(frame, 6, enc);
        if (descEnd >= 0) {
          let p = descEnd + (enc === 1 || enc === 2 ? 2 : 1);
          const entries: ServerLyricLine[] = [];
          while (p < frame.length) {
            const textEnd = findNullTerminator(frame, p, enc);
            if (textEnd < 0 || textEnd + (enc === 1 || enc === 2 ? 6 : 5) > frame.length) break;
            const text = decodeId3Text(enc, frame.subarray(p, textEnd));
            const tsOffset = textEnd + (enc === 1 || enc === 2 ? 2 : 1);
            const ms = frame.readUInt32BE(tsOffset);
            p = tsOffset + 4;
            if (text) {
              entries.push({ startSec: Math.round((ms / 1000) * 100) / 100, endSec: ms / 1000 + 3, text });
            }
          }
          if (entries.length > 0) {
            return { lines: sanitizeLyricLines(entries, durationSec), estimatedTiming: false };
          }
        }
      }
    }

    if (frameId === 'USLT' && frame.length > 5 && !plainFallback) {
      const enc = frame[0];
      const descEnd = findNullTerminator(frame, 4, enc);
      if (descEnd >= 0) {
        const textStart = descEnd + (enc === 1 || enc === 2 ? 2 : 1);
        const text = decodeId3Text(enc, frame.subarray(textStart));
        if (text) plainFallback = text;
      }
    }

    if (frameId === 'TXXX' && frame.length > 3 && !plainFallback) {
      const enc = frame[0];
      const descEnd = findNullTerminator(frame, 1, enc);
      if (descEnd >= 0) {
        const desc = decodeId3Text(enc, frame.subarray(1, descEnd)).toLowerCase();
        if (desc.includes('lyric')) {
          const textStart = descEnd + (enc === 1 || enc === 2 ? 2 : 1);
          const text = decodeId3Text(enc, frame.subarray(textStart));
          if (text) plainFallback = text;
        }
      }
    }
  }

  if (plainFallback) {
    const parsed = parseAnyLyricsText(plainFallback, durationSec);
    if (parsed.lines.length > 0) {
      return { lines: parsed.lines, estimatedTiming: parsed.estimatedTiming };
    }
  }

  return null;
}

/**
 * Extract embedded lyrics from M4A/MP4 `©lyr` atom or FLAC/OGG Vorbis `LYRICS` comment.
 */
function extractSimpleContainerLyrics(buf: Buffer, durationSec: number): { lines: ServerLyricLine[]; estimatedTiming: boolean } | null {
  // MP4 / M4A ©lyr atom (bytes 0xA9 'l' 'y' 'r')
  const lyrMarker = Buffer.from([0xa9, 0x6c, 0x79, 0x72]);
  const lyrIdx = buf.indexOf(lyrMarker);
  if (lyrIdx >= 4 && lyrIdx + 20 < buf.length) {
    const dataIdx = buf.indexOf(Buffer.from('data'), lyrIdx + 4);
    if (dataIdx >= lyrIdx + 4 && dataIdx - 4 >= lyrIdx && dataIdx + 12 < buf.length) {
      const atomSize = buf.readUInt32BE(dataIdx - 4);
      const end = Math.min(buf.length, dataIdx - 4 + atomSize);
      if (end > dataIdx + 12) {
        const text = buf.subarray(dataIdx + 12, end).toString('utf8').trim();
        if (text.length > 8) {
          const parsed = parseAnyLyricsText(text, durationSec);
          if (parsed.lines.length > 0) {
            return { lines: parsed.lines, estimatedTiming: parsed.estimatedTiming };
          }
        }
      }
    }
  }

  // FLAC / OGG Vorbis comment: LYRICS= or UNSYNCEDLYRICS=
  const vorbisText = buf.toString('utf8');
  const vorbisMatch = vorbisText.match(/(?:^|\x00)(?:UNSYNCED)?LYRICS=([\s\S]{10,20000}?)(?=\x00|$)/i);
  if (vorbisMatch?.[1]) {
    const parsed = parseAnyLyricsText(vorbisMatch[1], durationSec);
    if (parsed.lines.length > 0) {
      return { lines: parsed.lines, estimatedTiming: parsed.estimatedTiming };
    }
  }

  return null;
}

export async function tryFetchEmbeddedDriveLyrics(
  fileId: string,
  durationHintSec: number
): Promise<ServerLyricsPayload | null> {
  try {
    const dlUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
    const res = await fetch(dlUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36',
        Range: `bytes=0-${MAX_EMBEDDED_PEEK_BYTES - 1}`,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok && res.status !== 206) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return null;

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 64) return null;

    const extracted = extractId3Lyrics(buf, durationHintSec) || extractSimpleContainerLyrics(buf, durationHintSec);
    if (!extracted || extracted.lines.length === 0) return null;

    return {
      trackId: fileId,
      lines: extracted.lines,
      instrumental: false,
      generatedAt: Date.now(),
      source: 'embedded',
      estimatedTiming: extracted.estimatedTiming,
    };
  } catch {
    return null;
  }
}

export async function tryFetchSidecarDriveLyrics(
  trackId: string,
  trackTitle: string,
  sidecars: DriveLyricSidecar[],
  durationHintSec: number
): Promise<ServerLyricsPayload | null> {
  if (!trackTitle || sidecars.length === 0) return null;
  const targetExact = trackTitle.toLowerCase().trim();
  const targetNorm = normalizeLyricLookupKey(trackTitle);

  const match =
    sidecars.find((s) => s.name.replace(/\.(lrc|srt|vtt|txt)$/i, '').toLowerCase().trim() === targetExact) ||
    sidecars.find((s) => s.baseKey && targetNorm && s.baseKey === targetNorm);
  if (!match) return null;

  try {
    const dlUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(match.id)}&export=download&confirm=t`;
    const res = await fetch(dlUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36' },
      redirect: 'follow',
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return null;
    const text = (await res.text()).slice(0, MAX_SIDECAR_BYTES);
    const parsed = parseAnyLyricsText(text, durationHintSec);
    if (parsed.lines.length === 0) return null;

    return {
      trackId,
      lines: parsed.lines,
      instrumental: false,
      generatedAt: Date.now(),
      source: 'lrc',
      estimatedTiming: parsed.estimatedTiming,
    };
  } catch {
    return null;
  }
}

interface LrclibRecord {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

/**
 * Free, open, zero-API-key community synced lyrics lookup via LRCLIB.
 */
export async function tryFetchLrclibLyrics(
  trackId: string,
  rawTitle: string,
  durationHintSec: number
): Promise<ServerLyricsPayload | null> {
  if (!rawTitle) return null;
  const { artist, title } = cleanSearchTitle(rawTitle);
  if (!title || title.length < 2) return null;

  const headers = {
    'User-Agent': 'GuitarLegends/1.0 (Free Synced Lyrics Lookup)',
    Accept: 'application/json',
  };

  const toPayload = (rec: LrclibRecord): ServerLyricsPayload | null => {
    if (rec.instrumental) {
      return {
        trackId,
        lines: [],
        instrumental: true,
        generatedAt: Date.now(),
        source: 'lrclib',
      };
    }
    if (rec.syncedLyrics && rec.syncedLyrics.trim()) {
      const lines = parseLrcText(rec.syncedLyrics);
      if (lines.length > 0) {
        return {
          trackId,
          lines,
          instrumental: false,
          generatedAt: Date.now(),
          source: 'lrclib',
          estimatedTiming: false,
        };
      }
    }
    if (rec.plainLyrics && rec.plainLyrics.trim()) {
      const lines = distributePlainLyrics(rec.plainLyrics, durationHintSec || Number(rec.duration || 0));
      if (lines.length > 0) {
        return {
          trackId,
          lines,
          instrumental: false,
          generatedAt: Date.now(),
          source: 'lrclib',
          estimatedTiming: true,
        };
      }
    }
    return null;
  };

  try {
    // Run exact get (if artist known) and search in parallel with tight timeouts for speed
    const tokenOverlap = (a: string, b: string): number => {
      const ta = new Set(a.split(' ').filter(Boolean));
      const tb = new Set(b.split(' ').filter(Boolean));
      if (ta.size === 0 || tb.size === 0) return 0;
      let shared = 0;
      for (const tok of ta) {
        if (tb.has(tok)) shared += 1;
      }
      return shared / Math.max(ta.size, tb.size);
    };

    const runExact = async (): Promise<LrclibRecord | null> => {
      if (!artist) return null;
      const params = new URLSearchParams({ artist_name: artist, track_name: title });
      if (durationHintSec > 0) params.set('duration', String(Math.round(durationHintSec)));
      const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
        headers,
        signal: AbortSignal.timeout(3200),
      });
      if (!res.ok) return null;
      const rec = (await res.json()) as LrclibRecord;
      if (durationHintSec > 15 && typeof rec.duration === 'number' && rec.duration > 15) {
        if (Math.abs(rec.duration - durationHintSec) > 5) return null;
      }
      return rec;
    };

    const runSearch = async (q: string): Promise<LrclibRecord[]> => {
      const searchRes = await fetch(
        `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`,
        { headers, signal: AbortSignal.timeout(3500) }
      );
      if (!searchRes.ok) return [];
      const list = (await searchRes.json()) as LrclibRecord[];
      return Array.isArray(list) ? list : [];
    };

    const [exactRec, searchList] = await Promise.all([
      runExact().catch(() => null),
      runSearch(artist ? `${artist} ${title}` : title).catch(() => []),
    ]);

    if (exactRec) {
      const payload = toPayload(exactRec);
      if (payload && !payload.estimatedTiming) return payload;
    }

    const targetNorm = normalizeLyricLookupKey(title);
    const artistNorm = artist ? normalizeLyricLookupKey(artist) : '';

    const scored = searchList
      .map((rec) => {
        const recNorm = normalizeLyricLookupKey(rec.trackName || '');
        if (!recNorm || !targetNorm) return null;
        const titleExact = recNorm === targetNorm;
        const titleScore = titleExact ? 1 : tokenOverlap(recNorm, targetNorm);
        // Require near-exact title match so we never show wrong-song lyrics
        if (titleScore < 0.9) return null;

        let durPenalty = 0;
        if (durationHintSec > 15 && typeof rec.duration === 'number' && rec.duration > 15) {
          const diff = Math.abs(rec.duration - durationHintSec);
          // Strict 5s duration tolerance avoids drifted intros/edits
          if (diff > 5) return null;
          durPenalty = diff / 5;
        }

        const recArtistNorm = normalizeLyricLookupKey(rec.artistName || '');
        const artistBoost =
          artistNorm && recArtistNorm ? tokenOverlap(recArtistNorm, artistNorm) * 2.5 : 0;
        const syncedBoost = rec.syncedLyrics && rec.syncedLyrics.trim() ? 6 : 0;
        const plainBoost = rec.plainLyrics && rec.plainLyrics.trim() ? 1 : 0;
        if (!rec.instrumental && syncedBoost === 0 && plainBoost === 0) return null;

        return {
          rec,
          score: titleScore * 4 + artistBoost + syncedBoost + plainBoost - durPenalty * 2,
        };
      })
      .filter((x): x is { rec: LrclibRecord; score: number } => Boolean(x))
      .sort((a, b) => b.score - a.score);

    const best = scored[0]?.rec ?? exactRec;
    return best ? toPayload(best) : null;
  } catch {
    return null;
  }
}

function inferGeminiAudioMime(ext: string, headerType: string | null): string {
  const cleanHeader = (headerType || '').split(';')[0].trim().toLowerCase();
  if (
    cleanHeader === 'audio/mpeg' ||
    cleanHeader === 'audio/mp3' ||
    cleanHeader === 'audio/wav' ||
    cleanHeader === 'audio/x-wav' ||
    cleanHeader === 'audio/mp4' ||
    cleanHeader === 'audio/m4a' ||
    cleanHeader === 'audio/ogg' ||
    cleanHeader === 'audio/flac' ||
    cleanHeader === 'audio/aac'
  ) {
    return cleanHeader === 'audio/x-wav' ? 'audio/wav' : cleanHeader;
  }
  switch (ext.toLowerCase()) {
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
      return 'audio/mp3';
  }
}

async function isolateVocalsForAi(
  rawBuf: Buffer,
  ext: string,
  durationHintSec: number
): Promise<{ buf: Buffer; mimeType: string; durationSec: number; isolated: boolean } | null> {
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'mp3';
  const id = randomUUID();
  const tmpDir = os.tmpdir();
  const inputPath = path.join(tmpDir, `gl_in_${id}.${safeExt}`);
  const outputPath = path.join(tmpDir, `gl_voc_${id}.mp3`);

  try {
    await fs.writeFile(inputPath, rawBuf);

    let detectedDuration = durationHintSec;
    let channels = 2;
    try {
      const { stdout } = await execFileAsync(
        'ffprobe',
        [
          '-v', 'error',
          '-select_streams', 'a:0',
          '-show_entries', 'stream=channels:format=duration',
          '-of', 'json',
          inputPath,
        ],
        { timeout: 4000, maxBuffer: 64 * 1024 }
      );
      const meta = JSON.parse(String(stdout || '{}')) as {
        streams?: Array<{ channels?: number }>;
        format?: { duration?: string | number };
      };
      const ch = Number(meta.streams?.[0]?.channels || 0);
      if (Number.isFinite(ch) && ch >= 1) channels = ch;
      if (detectedDuration <= 0) {
        const parsedDur = Number(meta.format?.duration || 0);
        if (Number.isFinite(parsedDur) && parsedDur > 1) {
          detectedDuration = parsedDur;
        }
      }
    } catch {
      // ffprobe optional; default to stereo + durationHintSec
    }

    // Center-vocal isolation chain:
    // - On stereo tracks: boost mid (lead vocals) and attenuate wide-panned guitars/cymbals
    // - Bandpass to human vocal range (120 Hz – 5.2 kHz), cutting bass rumble & cymbal fizz
    // - Boost consonant/intelligibility presence bands (2.2 kHz & 3.5 kHz)
    // - Dynamically level quiet verses against loud distorted choruses
    const filterChain =
      channels >= 2
        ? 'stereotools=mlev=1.45:slev=0.2,pan=mono|c0=0.5*c0+0.5*c1,highpass=f=120,lowpass=f=5200,equalizer=f=2200:t=q:w=1.2:g=4,equalizer=f=3500:t=q:w=1.5:g=3,dynaudnorm=f=150:g=11'
        : 'highpass=f=120,lowpass=f=5200,equalizer=f=2200:t=q:w=1.2:g=4,equalizer=f=3500:t=q:w=1.5:g=3,dynaudnorm=f=150:g=11';

    await execFileAsync(
      'ffmpeg',
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel', 'error',
        '-y',
        '-i', inputPath,
        '-t', '600',
        '-vn',
        '-map', '0:a:0',
        '-af', filterChain,
        '-ac', '1',
        '-ar', '24000',
        '-c:a', 'libmp3lame',
        '-b:a', '64k',
        outputPath,
      ],
      { timeout: 18000, maxBuffer: 256 * 1024 }
    );

    const isolatedBuf = await fs.readFile(outputPath);
    if (isolatedBuf.length < 512) return null;
    return { buf: isolatedBuf, mimeType: 'audio/mp3', durationSec: detectedDuration, isolated: true };
  } catch (err) {
    console.warn(`[lyrics] vocal isolation skipped (${err instanceof Error ? err.message : String(err)})`);
    return null;
  } finally {
    await Promise.allSettled([fs.unlink(inputPath), fs.unlink(outputPath)]);
  }
}

function extractJsonObject(raw: string): { instrumental?: boolean; lines?: unknown } {
  const trimmed = raw.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(unfenced) as { instrumental?: boolean; lines?: unknown };
  } catch {
    const firstBrace = unfenced.indexOf('{');
    const lastBrace = unfenced.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(unfenced.slice(firstBrace, lastBrace + 1)) as {
        instrumental?: boolean;
        lines?: unknown;
      };
    }
    throw new Error('Auto-caption returned an invalid response format.');
  }
}

export interface GeminiAutoCaptionResult {
  payload: ServerLyricsPayload | null;
  error?: string;
}

/**
 * Fallback AI auto-caption generator.
 * Called after database, disk cache, Drive sidecar, embedded tags, and LRCLIB all miss
 * (or when the user explicitly taps Re-Sync to regenerate lyrics and timing fresh).
 * Isolates center-panned vocals with ffmpeg (mid boost, wide-guitar suppression, vocal bandpass,
 * presence EQ, dynamic leveling) before calling gemini-helium, then persists permanently.
 */
export async function tryGenerateGeminiLyrics(
  fileId: string,
  ext: string,
  title: string,
  durationHintSec: number,
  referenceLyricsText?: string
): Promise<GeminiAutoCaptionResult> {
  const ai = getGeminiClient();
  if (!ai) {
    return { payload: null, error: 'Auto-caption service is not configured.' };
  }

  if (!isAiQuotaAvailable()) {
    return { payload: null, error: getQuotaCooldownMessage() };
  }

  try {
    const dlUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
    const audioRes = await fetch(dlUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(18000),
    });

    if (!audioRes.ok) {
      return { payload: null, error: 'Could not download audio for auto-caption.' };
    }
    const rawCt = (audioRes.headers.get('content-type') || '').toLowerCase();
    if (rawCt.includes('text/html')) {
      return { payload: null, error: 'Audio file is not publicly accessible for auto-caption.' };
    }
    const contentLength = Number(audioRes.headers.get('content-length') || '0');
    if (contentLength > MAX_RAW_AI_AUDIO_BYTES) {
      return { payload: null, error: 'Audio file is too large for automatic transcription (max 32 MB).' };
    }

    const rawBuf = Buffer.from(await audioRes.arrayBuffer());
    if (rawBuf.length < 1024) {
      return { payload: null, error: 'Audio stream was empty.' };
    }
    if (rawBuf.length > MAX_RAW_AI_AUDIO_BYTES) {
      return { payload: null, error: 'Audio file exceeds automatic transcription limit (32 MB).' };
    }

    // Isolate vocals & normalize levels so lyrics cut clearly above distorted guitars and drums
    const isolated = await isolateVocalsForAi(rawBuf, ext, durationHintSec);
    let sendBuf: Buffer = rawBuf;
    let mimeType = inferGeminiAudioMime(ext, rawCt);
    let effectiveDuration = durationHintSec;

    if (isolated) {
      sendBuf = isolated.buf;
      mimeType = isolated.mimeType;
      effectiveDuration = isolated.durationSec || durationHintSec;
    } else if (rawBuf.length > MAX_AI_INLINE_BYTES) {
      return { payload: null, error: 'Audio file is too large for fast auto-captioning.' };
    }

    const base64Audio = sendBuf.toString('base64');
    const durationInfo =
      effectiveDuration > 0 ? ` Exact duration: ${Math.round(effectiveDuration)}s.` : '';
    const hasRef = Boolean(referenceLyricsText && referenceLyricsText.trim());
    const refBlock = hasRef
      ? `\n\nAlign these exact lyric lines to the audio timestamps (keep words verbatim where they match):\n${referenceLyricsText!.slice(0, 6000)}`
      : '';
    const vocalNote = isolated
      ? ' Note: this audio has been pre-processed with vocal isolation and dynamic leveling to highlight the lead vocals.'
      : '';

    const candidateModels = getAvailableAiModels();
    if (candidateModels.length === 0) {
      return { payload: null, error: getQuotaCooldownMessage() };
    }

    let interaction: Awaited<ReturnType<typeof ai.interactions.create>> | null = null;
    let lastErr: unknown = null;

    for (const modelCfg of candidateModels) {
      const createInteraction = () =>
        ai.interactions.create({
          model: modelCfg.name,
          system_instruction: hasRef
            ? 'You are a precision forced-aligner for a live rhythm game. Anchor startSec/endSec strictly from 0.0s accounting for intros, silence, bridges, and guitar solos. Never evenly distribute lines or include [Verse]/[Chorus] labels. Return instrumental:true with empty lines only if there are no vocals.'
            : 'You are a high-accuracy lyric transcriber and timer for a live rhythm game. Listen carefully to the entire song from 0.0s to the end and transcribe the exact sung words verbatim line by line — never paraphrase, never summarize, never invent words, never skip verses, bridges, or repeated choruses, and never include [Verse]/[Chorus] labels. Set startSec to the exact instant each line begins being sung and endSec when it finishes, accounting for intros, silence, and solos. Return instrumental:true with empty lines only if there are truly no vocals.',
          input: [
            {
              type: 'audio',
              mime_type: mimeType,
              data: base64Audio,
            },
            {
              type: 'text',
              text: hasRef
                ? `Time-align lyrics (seconds from 0.0) for "${title || 'this song'}".${durationInfo}${vocalNote}${refBlock}`
                : `Transcribe EVERY sung lyric line verbatim (do not paraphrase or omit repeated choruses) with exact timestamps (startSec/endSec from 0.0s to the end) for "${title || 'this song'}".${durationInfo}${vocalNote}`,
            },
          ],
          generation_config: {
            thinking_level: modelCfg.thinkingLevel,
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                instrumental: {
                  type: 'boolean',
                  description: 'True only if the track has no sung or spoken vocals.',
                },
                lines: {
                  type: 'array',
                  description: 'Chronological timed lyric lines matching the audio timestamps.',
                  items: {
                    type: 'object',
                    properties: {
                      startSec: { type: 'number', description: 'Line start time in seconds.' },
                      endSec: { type: 'number', description: 'Line end time in seconds.' },
                      text: { type: 'string', description: 'Exact sung lyric line.' },
                    },
                    required: ['startSec', 'endSec', 'text'],
                  },
                },
              },
              required: ['instrumental', 'lines'],
            },
          },
          store: false,
        });

      try {
        try {
          interaction = await createInteraction();
        } catch (firstErr) {
          const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          const isTransient = /\b(500|502|503|504|unavailable|timeout|econnreset|fetch failed)\b/i.test(firstMsg);
          if (!isTransient) throw firstErr;
          await new Promise((r) => setTimeout(r, 1200));
          interaction = await createInteraction();
        }
        break;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (/resource_exhausted|429|quota|rate.?limit/i.test(msg)) {
          const cooldownMs = parseRetryDelayMs(msg);
          modelCooldownUntil.set(modelCfg.name, Date.now() + cooldownMs);
          saveModelCooldowns();
          console.info(`[lyrics] ${modelCfg.name} hit free-tier rate limit; cooling down for ${Math.ceil(cooldownMs / 60000)}m and falling back.`);
          continue;
        }
        break;
      }
    }

    if (!interaction) {
      const msg = lastErr instanceof Error ? lastErr.message : String(lastErr || '');
      if (/resource_exhausted|429|quota|rate.?limit/i.test(msg)) {
        return { payload: null, error: getQuotaCooldownMessage() };
      }
      if (lastErr) throw lastErr;
      return { payload: null, error: getQuotaCooldownMessage() };
    }

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return { payload: null, error: 'Auto-caption returned an empty response.' };
    }

    const parsed = extractJsonObject(rawText);
    const isInstrumental = Boolean(parsed.instrumental);
    const cleanedLines = sanitizeLyricLines(parsed.lines, effectiveDuration);

    if (!isInstrumental && cleanedLines.length === 0) {
      return {
        payload: {
          trackId: fileId,
          lines: [],
          instrumental: true,
          generatedAt: Date.now(),
          source: 'gemini',
          estimatedTiming: false,
        },
      };
    }

    return {
      payload: {
        trackId: fileId,
        lines: cleanedLines,
        instrumental: isInstrumental && cleanedLines.length === 0,
        generatedAt: Date.now(),
        source: 'gemini',
        estimatedTiming: false,
      },
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Auto-caption failed.';
    if (/resource_exhausted|429|quota|rate.?limit/i.test(rawMsg)) {
      return { payload: null, error: getQuotaCooldownMessage() };
    }
    if (/api_key_invalid|permission_denied|403|unauthorized/i.test(rawMsg)) {
      return {
        payload: null,
        error: 'Auto-caption could not authenticate with the server AI service.',
      };
    }
    console.warn(`[lyrics] auto-caption error for ${fileId}: ${rawMsg.slice(0, 240)}`);
    return { payload: null, error: 'Could not generate lyrics for this track. Please try Re-Sync again.' };
  }
}
