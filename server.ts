import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.use(express.json({ limit: '1mb' }));

const DEFAULT_DRIVE_FOLDERS = [
  { id: '1WM9HaW76QXWiqk2hQCtlwD2qNECYr8P7', fallbackTitle: 'MUSIC' },
  { id: '1BjLl97hZkAC-0m2ZxHS0ZSkOWmmodb0i', fallbackTitle: 'Guitar Legends' },
  { id: '13GYXO0CZI78WXwBmcYOfUvkDuYCDq489', fallbackTitle: 'Album 6' },
];
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{15,80}$/;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|flac|aac)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|avi)$/i;
const MAX_DRIVE_AUDIO_BYTES = 50 * 1024 * 1024;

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
): Promise<{ folderId: string; folderTitle: string; files: DriveTrackEntry[]; skippedVideos: number }> {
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
  const folderTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : fallbackTitle;

  const files: DriveTrackEntry[] = [];
  const seen = new Set<string>();
  let skippedVideos = 0;

  const entryRe =
    /id="entry-([a-zA-Z0-9_-]{15,80})"[\s\S]*?<div class="flip-entry-title">([^<]+)<\/div>(?:[\s\S]*?<div class="flip-entry-last-modified"><div>([^<]*)<\/div>)?/g;

  for (const match of html.matchAll(entryRe)) {
    const id = match[1];
    if (!DRIVE_ID_RE.test(id) || seen.has(id)) continue;
    const rawName = decodeHtmlEntities(match[2]).trim();
    const modified = match[3] ? decodeHtmlEntities(match[3]).trim() : '';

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

  return { folderId, folderTitle, files, skippedVideos };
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
    const seen = new Set<string>();
    const folders: DriveFolderSummary[] = [];
    let skippedVideos = 0;

    for (const item of settled) {
      if (item.status !== 'fulfilled') continue;
      const val = item.value;
      skippedVideos += val.skippedVideos;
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

// Explicitly block removed YouTube & preview endpoints
app.all(['/api/youtube/*', '/api/analyze-guitar', '/api/audio-preview'], (_req: Request, res: Response) => {
  res.status(410).json({ error: 'YouTube search and analysis have been permanently disabled. Use the Google Drive library.' });
});

async function startServer() {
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FretLine server ready on http://localhost:${PORT} (Google Drive-only mode)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
