import type { Express, Request, Response, NextFunction } from 'express';
import type { IncomingMessage } from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface AccountPublic {
  id: string;
  username: string;
  displayName: string;
  accentColor: string;
  createdAt: number;
  updatedAt: number;
}

export interface StoredProgress {
  completedSongIds: string[];
  favoriteSongIds: string[];
  history: unknown[];
  band: Record<string, unknown> | null;
  settings: Record<string, unknown> | null;
  updatedAt: number;
}

interface StoredAccount extends AccountPublic {
  usernameLower: string;
  passwordSalt: string;
  passwordHash: string;
  progress: StoredProgress;
}

const ACCOUNTS_FILE = path.resolve(process.cwd(), '.cache', 'accounts.json');
const SESSION_COOKIE_NAME = 'gl_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const USERNAME_RE = /^[a-zA-Z0-9_-]{3,20}$/;
const ALLOWED_COLORS = new Set(['#F59E0B', '#F43F5E', '#22C55E', '#3B82F6', '#A855F7', '#EC4899']);

// Process-wide HMAC secret: prefers env var, falls back to cryptographically random in-memory bytes
const SESSION_SECRET =
  (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : '') || crypto.randomBytes(32).toString('hex');

const revokedTokenHashes = new Set<string>();
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password: string, salt: string, storedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const stored = Buffer.from(storedHashHex, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

function sanitizeDisplayName(input: unknown, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 24);
  return cleaned || fallback;
}

function sanitizeColor(input: unknown): string {
  if (typeof input === 'string' && ALLOWED_COLORS.has(input.toUpperCase())) {
    return input.toUpperCase();
  }
  return '#F59E0B';
}

function sanitizeStringArray(raw: unknown, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 140);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxLen) break;
  }
  return out;
}

function sanitizeProgress(raw: unknown, prev?: StoredProgress): StoredProgress {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const completedSongIds = sanitizeStringArray(obj.completedSongIds, 500);
  const favoriteSongIds = sanitizeStringArray(obj.favoriteSongIds, 500);

  let history: unknown[] = [];
  if (Array.isArray(obj.history)) {
    history = obj.history
      .filter((r) => r && typeof r === 'object' && typeof (r as Record<string, unknown>).id === 'string')
      .slice(0, 50);
  } else if (prev) {
    history = prev.history.slice(0, 50);
  }

  let band: Record<string, unknown> | null = prev?.band ?? null;
  if (obj.band === null) {
    band = null;
  } else if (obj.band && typeof obj.band === 'object') {
    const b = obj.band as Record<string, unknown>;
    if (typeof b.name === 'string' && b.name.trim()) {
      band = {
        name: sanitizeDisplayName(b.name, 'Band'),
        tagline: typeof b.tagline === 'string' ? b.tagline.slice(0, 120) : '',
        genre: typeof b.genre === 'string' ? b.genre.slice(0, 40) : 'Classic Rock',
        accentColor: sanitizeColor(b.accentColor),
        emblem: typeof b.emblem === 'string' ? b.emblem.slice(0, 20) : 'guitar',
        formedAt: typeof b.formedAt === 'number' ? b.formedAt : Date.now(),
      };
    }
  }

  let settings: Record<string, unknown> | null = prev?.settings ?? null;
  if (obj.settings && typeof obj.settings === 'object') {
    const s = obj.settings as Record<string, unknown>;
    settings = {
      audioOffsetMs: Math.max(-250, Math.min(250, Math.round(Number(s.audioOffsetMs) || 0))),
      defaultDifficulty:
        s.defaultDifficulty === 'easy' ||
        s.defaultDifficulty === 'medium' ||
        s.defaultDifficulty === 'hard' ||
        s.defaultDifficulty === 'expert'
          ? s.defaultDifficulty
          : 'medium',
      defaultLanes: Number(s.defaultLanes) === 5 ? 5 : 4,
      highwaySpeed: Math.max(0.8, Math.min(1.6, Number(s.highwaySpeed) || 1.1)),
      hapticsEnabled: Boolean(s.hapticsEnabled ?? true),
      captionsEnabled: s.captionsEnabled !== false,
      fpsMode: s.fpsMode === '60' || s.fpsMode === '120' ? s.fpsMode : 'auto',
    };
  }

  return {
    completedSongIds,
    favoriteSongIds,
    history,
    band,
    settings,
    updatedAt: Date.now(),
  };
}

function emptyProgress(): StoredProgress {
  return {
    completedSongIds: [],
    favoriteSongIds: [],
    history: [],
    band: null,
    settings: null,
    updatedAt: Date.now(),
  };
}

function toPublic(account: StoredAccount): AccountPublic {
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    accentColor: account.accentColor,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}

function loadAccounts(): StoredAccount[] {
  try {
    if (!fs.existsSync(ACCOUNTS_FILE)) return [];
    const raw = fs.readFileSync(ACCOUNTS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (a): a is StoredAccount =>
        Boolean(a) &&
        typeof a === 'object' &&
        typeof (a as StoredAccount).id === 'string' &&
        typeof (a as StoredAccount).usernameLower === 'string' &&
        typeof (a as StoredAccount).passwordHash === 'string' &&
        typeof (a as StoredAccount).passwordSalt === 'string'
    );
  } catch {
    return [];
  }
}

function saveAccounts(list: StoredAccount[]) {
  try {
    const dir = path.dirname(ACCOUNTS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(list), 'utf8');
  } catch {
    // ignore fs errors on read-only host
  }
}

function tokenHash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function signSessionToken(userId: string): string {
  const payloadObj = { uid: userId, exp: Date.now() + SESSION_TTL_MS };
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string | null | undefined): string | null {
  if (!token || typeof token !== 'string') return null;
  const trimmed = token.trim();
  if (!trimmed || revokedTokenHashes.has(tokenHash(trimmed))) return null;
  const parts = trimmed.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.uid !== 'string' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed.uid;
  } catch {
    return null;
  }
}

function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    if (eq < 0) continue;
    const key = pair.slice(0, eq).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(eq + 1).trim());
    }
  }
  return null;
}

function extractTokenFromReq(req: Request | IncomingMessage): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  return parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
}

function isHttpsRequest(req: Request): boolean {
  const xfProto = req.headers['x-forwarded-proto'];
  if (typeof xfProto === 'string') {
    return xfProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return Boolean(req.secure);
}

function setSessionCookie(req: Request, res: Response, token: string) {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const encoded = encodeURIComponent(token);
  if (isHttpsRequest(req)) {
    // Required for cross-site iframe persistence in modern browsers
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax`
    );
  }
}

function clearSessionCookie(req: Request, res: Response) {
  if (isHttpsRequest(req)) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`
    );
  }
}

function checkRateLimit(key: string, maxAttempts = 12, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) return false;
  entry.count += 1;
  return true;
}

function hasValidMutationHeader(req: Request): boolean {
  // Bearer-authenticated requests are immune to browser cookie CSRF
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return true;
  }
  if (req.headers['x-requested-with'] === 'GuitarLegends') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  if (typeof origin === 'string' && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host.split(',')[0].trim();
    } catch {
      return false;
    }
  }
  return false;
}

export interface AuthService {
  resolveUserFromToken: (token: string | null | undefined) => AccountPublic | null;
  resolveUserFromUpgrade: (req: IncomingMessage) => AccountPublic | null;
}

export function attachAuthServer(app: Express): AuthService {
  const accounts = loadAccounts();

  const findById = (id: string) => accounts.find((a) => a.id === id) ?? null;
  const findByUsername = (username: string) => {
    const lower = username.toLowerCase();
    return accounts.find((a) => a.usernameLower === lower) ?? null;
  };

  const resolveUserFromToken = (token: string | null | undefined): AccountPublic | null => {
    const uid = verifySessionToken(token);
    if (!uid) return null;
    const acc = findById(uid);
    return acc ? toPublic(acc) : null;
  };

  const resolveUserFromUpgrade = (req: IncomingMessage): AccountPublic | null => {
    const token = extractTokenFromReq(req);
    return resolveUserFromToken(token);
  };

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const token = extractTokenFromReq(req);
    const uid = verifySessionToken(token);
    const account = uid ? findById(uid) : null;
    if (!account) {
      res.status(401).json({ error: 'Please log in to continue.' });
      return;
    }
    (req as Request & { authAccount?: StoredAccount }).authAccount = account;
    next();
  };

  app.post('/api/auth/register', (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`reg:${clientIp}`, 15, 60_000)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const displayName = sanitizeDisplayName(body.displayName, username);
    const accentColor = sanitizeColor(body.accentColor);

    if (!USERNAME_RE.test(username)) {
      res.status(400).json({
        error: 'Username must be 3–20 characters using letters, numbers, underscores, or dashes.',
      });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (findByUsername(username)) {
      res.status(409).json({ error: 'That username is already taken. Try another one.' });
      return;
    }

    const now = Date.now();
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(password, salt);
    const initialProgress = body.progress ? sanitizeProgress(body.progress) : emptyProgress();

    const account: StoredAccount = {
      id: `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      username,
      usernameLower: username.toLowerCase(),
      displayName,
      accentColor,
      createdAt: now,
      updatedAt: now,
      passwordSalt: salt,
      passwordHash,
      progress: initialProgress,
    };

    accounts.push(account);
    saveAccounts(accounts);

    const token = signSessionToken(account.id);
    setSessionCookie(req, res, token);
    res.status(201).json({
      user: toPublic(account),
      progress: account.progress,
      token,
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const rateKey = `login:${req.ip || 'unknown'}:${username.toLowerCase()}`;

    if (!checkRateLimit(rateKey, 12, 60_000)) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
      return;
    }

    if (!username || !password) {
      res.status(400).json({ error: 'Enter your username and password.' });
      return;
    }

    const account = findByUsername(username);
    if (!account || !verifyPassword(password, account.passwordSalt, account.passwordHash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const token = signSessionToken(account.id);
    setSessionCookie(req, res, token);
    res.json({
      user: toPublic(account),
      progress: account.progress,
      token,
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = extractTokenFromReq(req);
    if (token) revokedTokenHashes.add(tokenHash(token));
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req: Request, res: Response) => {
    const token = extractTokenFromReq(req);
    const uid = verifySessionToken(token);
    const account = uid ? findById(uid) : null;
    if (!account || !token) {
      res.status(401).json({ error: 'Not signed in.' });
      return;
    }
    res.json({
      user: toPublic(account),
      progress: account.progress,
      token,
    });
  });

  app.patch('/api/auth/profile', requireAuth, (req: Request, res: Response) => {
    if (!hasValidMutationHeader(req)) {
      res.status(403).json({ error: 'Request origin could not be verified.' });
      return;
    }
    const account = (req as Request & { authAccount: StoredAccount }).authAccount;
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    if (typeof body.displayName === 'string') {
      account.displayName = sanitizeDisplayName(body.displayName, account.displayName);
    }
    if (typeof body.accentColor === 'string') {
      account.accentColor = sanitizeColor(body.accentColor);
    }
    account.updatedAt = Date.now();
    saveAccounts(accounts);
    res.json({ user: toPublic(account) });
  });

  app.get('/api/progress', requireAuth, (req: Request, res: Response) => {
    const account = (req as Request & { authAccount: StoredAccount }).authAccount;
    res.json({ progress: account.progress });
  });

  app.put('/api/progress', requireAuth, (req: Request, res: Response) => {
    if (!hasValidMutationHeader(req)) {
      res.status(403).json({ error: 'Request origin could not be verified.' });
      return;
    }
    const account = (req as Request & { authAccount: StoredAccount }).authAccount;
    account.progress = sanitizeProgress(req.body, account.progress);
    account.updatedAt = Date.now();
    saveAccounts(accounts);
    res.json({ progress: account.progress, updatedAt: account.progress.updatedAt });
  });

  return {
    resolveUserFromToken,
    resolveUserFromUpgrade,
  };
}
