import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET =
  process.env.EDITOR_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

interface ClaimedPasswordRecord {
  salt: string;
  hash: string;
}

let claimedPasswordRecord: ClaimedPasswordRecord | null = null;

interface AttemptWindow {
  count: number;
  resetAt: number;
}

const unlockAttempts = new Map<string, AttemptWindow>();

function getEnvPassword(): string {
  return (process.env.EDITOR_PASSWORD || '').trim();
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function hashWithScrypt(password: string, saltHex?: string): ClaimedPasswordRecord {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 64);
  return {
    salt,
    hash: derived.toString('hex'),
  };
}

function verifyPassword(candidate: string): boolean {
  const envPw = getEnvPassword();
  if (envPw.length > 0) {
    return crypto.timingSafeEqual(sha256(candidate), sha256(envPw));
  }
  if (!claimedPasswordRecord) {
    return false;
  }
  const derived = crypto.scryptSync(
    candidate,
    Buffer.from(claimedPasswordRecord.salt, 'hex'),
    64
  );
  const stored = Buffer.from(claimedPasswordRecord.hash, 'hex');
  return stored.length === derived.length && crypto.timingSafeEqual(derived, stored);
}

function issueEditorToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({ role: 'editor', exp: expiresAt, nonce: crypto.randomBytes(8).toString('hex') }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt };
}

function verifyEditorToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return parsed.role === 'editor' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function isRateLimited(clientKey: string): boolean {
  const now = Date.now();
  const entry = unlockAttempts.get(clientKey);
  if (!entry || entry.resetAt <= now) {
    return false;
  }
  return entry.count >= 10;
}

function recordFailedAttempt(clientKey: string): void {
  const now = Date.now();
  const entry = unlockAttempts.get(clientKey);
  if (!entry || entry.resetAt <= now) {
    unlockAttempts.set(clientKey, { count: 1, resetAt: now + 60_000 });
    return;
  }
  entry.count += 1;
}

function clearAttempts(clientKey: string): void {
  unlockAttempts.delete(clientKey);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/editor/status', (_req, res) => {
    const envPw = getEnvPassword();
    if (envPw.length > 0) {
      res.json({ configured: true, source: 'env' });
      return;
    }
    if (claimedPasswordRecord) {
      res.json({ configured: true, source: 'claimed' });
      return;
    }
    res.json({ configured: false, source: 'unconfigured' });
  });

  app.post('/api/editor/setup', (req, res) => {
    if (getEnvPassword().length > 0 || claimedPasswordRecord) {
      res.status(409).json({ error: 'Editor password is already configured.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 4 and 128 characters.' });
      return;
    }
    claimedPasswordRecord = hashWithScrypt(password);
    const session = issueEditorToken();
    res.json({ ...session, source: 'claimed' });
  });

  app.post('/api/editor/unlock', (req, res) => {
    const clientKey = req.ip || 'unknown';
    if (isRateLimited(clientKey)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
      return;
    }

    if (getEnvPassword().length === 0 && !claimedPasswordRecord) {
      res.status(400).json({ error: 'Editor password is not configured yet.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || password.length > 128) {
      res.status(400).json({ error: 'Please enter a valid password.' });
      return;
    }

    if (!verifyPassword(password)) {
      recordFailedAttempt(clientKey);
      res.status(401).json({ error: 'Incorrect editor password.' });
      return;
    }

    clearAttempts(clientKey);
    const session = issueEditorToken();
    res.json(session);
  });

  app.get('/api/editor/verify', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token || !verifyEditorToken(token)) {
      res.status(401).json({ valid: false });
      return;
    }
    res.json({ valid: true });
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Application build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer();
