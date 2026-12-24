const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{15,80}$/;
const MAX_DRIVE_AUDIO_BYTES = 50 * 1024 * 1024;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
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

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const fileId = (url.searchParams.get('id') || '').trim();
  const ext = (url.searchParams.get('ext') || 'mp3').trim().toLowerCase();

  if (!DRIVE_ID_RE.test(fileId)) {
    return jsonResponse({ error: 'Invalid Google Drive file ID.' }, 400);
  }

  try {
    const reqHeaders = new Headers({
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36',
    });
    const range = context.request.headers.get('range');
    if (range && /^bytes=\d*-\d*$/.test(range)) {
      reqHeaders.set('Range', range);
    }

    const dlUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
    const upstream = await fetch(dlUrl, {
      headers: reqHeaders,
      redirect: 'follow',
    });

    if (!upstream.ok && upstream.status !== 206) {
      return jsonResponse({ error: 'Google Drive could not serve this audio file.' }, 502);
    }

    const rawCt = (upstream.headers.get('content-type') || '').toLowerCase();
    if (rawCt.includes('text/html')) {
      return jsonResponse(
        { error: 'Google Drive blocked direct download for this file. Make sure it is shared publicly.' },
        502
      );
    }

    const contentLengthHeader = upstream.headers.get('content-length');
    const contentLength = Number(contentLengthHeader || '0');
    if (contentLength > MAX_DRIVE_AUDIO_BYTES) {
      return jsonResponse({ error: 'Audio file exceeds the 50 MB streaming limit.' }, 413);
    }

    const resHeaders = new Headers({
      'Content-Type': inferAudioMime(ext, rawCt),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=1800',
    });
    if (contentLengthHeader) {
      resHeaders.set('Content-Length', contentLengthHeader);
    }
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) {
      resHeaders.set('Content-Range', contentRange);
    }

    const isHead = context.request.method === 'HEAD';
    return new Response(isHead ? null : upstream.body, {
      status: upstream.status,
      headers: resHeaders,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to stream Google Drive audio.';
    return jsonResponse({ error: message }, 502);
  }
}

export const onRequestHead = onRequestGet;
