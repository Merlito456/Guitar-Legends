const DEFAULT_DRIVE_FOLDERS = [
  { id: '1WM9HaW76QXWiqk2hQCtlwD2qNECYr8P7', fallbackTitle: 'Guitar Legends' },
  { id: '1BjLl97hZkAC-0m2ZxHS0ZSkOWmmodb0i', fallbackTitle: 'Guitar Legends' },
  { id: '13GYXO0CZI78WXwBmcYOfUvkDuYCDq489', fallbackTitle: 'Album 6' },
];
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{15,80}$/;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|flac|aac)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|avi)$/i;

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

function jsonResponse(body: unknown, status = 200, cacheControl = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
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

async function fetchDriveFolder(
  folderId: string,
  fallbackTitle = 'Google Drive'
): Promise<{ folderId: string; folderTitle: string; files: DriveTrackEntry[]; skippedVideos: number }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const viewUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
    const upstream = await fetch(viewUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });

    if (!upstream.ok) {
      throw new Error(
        'Could not read that Google Drive folder. Check that link sharing is set to Anyone with the link.'
      );
    }

    const html = await upstream.text();
    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    const rawTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : fallbackTitle;
    const folderTitle = /^music$/i.test(rawTitle) ? 'Guitar Legends' : rawTitle;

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
  } finally {
    clearTimeout(timeout);
  }
}

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const rawInput = (url.searchParams.get('id') || '').trim();

  if (rawInput) {
    const folderId = extractDriveFolderId(rawInput);
    if (!folderId) {
      return jsonResponse({ error: 'Enter a valid public Google Drive folder link or ID.' }, 400);
    }
    try {
      const result = await fetchDriveFolder(folderId, 'Custom Folder');
      const folders: DriveFolderSummary[] = [
        { id: result.folderId, title: result.folderTitle, count: result.files.length },
      ];
      return jsonResponse({ ...result, folders }, 200, 'public, max-age=60');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load Google Drive folder.';
      return jsonResponse({ error: message }, 502);
    }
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
      return jsonResponse({ error: 'Could not reach Google Drive folders right now.' }, 502);
    }

    files.sort((a, b) => a.title.localeCompare(b.title));

    return jsonResponse(
      {
        folderId: 'all',
        folderTitle: 'Google Drive Library',
        folders,
        files,
        skippedVideos,
      },
      200,
      'public, max-age=60'
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load Google Drive library.';
    return jsonResponse({ error: message }, 502);
  }
}
