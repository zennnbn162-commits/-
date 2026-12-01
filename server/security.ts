import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export const ADMIN_EMAIL = 'zennnbn162@gmail.com';

let cachedMasterKey: Buffer | null = null;
let cachedFirebaseProjectId: string | null = null;

function getFirebaseProjectId(): string {
  if (cachedFirebaseProjectId) return cachedFirebaseProjectId;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId) {
      cachedFirebaseProjectId = parsed.projectId;
      return cachedFirebaseProjectId;
    }
  } catch {
    // Fallback to environment variable if config file is missing
  }
  const envProjectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || '';
  cachedFirebaseProjectId = envProjectId;
  return envProjectId;
}

function getFirebaseAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }
  const projectId = getFirebaseProjectId();
  return initializeApp(projectId ? { projectId } : undefined);
}

export interface VerifiedAdminResult {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

export async function verifyFirebaseToken(idToken: string): Promise<VerifiedAdminResult | null> {
  if (!idToken || typeof idToken !== 'string') return null;
  try {
    const adminAuth = getAuth(getFirebaseAdminApp());
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = (decoded.email || '').toLowerCase();
    const emailVerified = decoded.email_verified === true;
    const isAdmin = email === ADMIN_EMAIL && emailVerified;
    return {
      uid: decoded.uid,
      email,
      emailVerified,
      isAdmin,
    };
  } catch {
    return null;
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Необхідна авторизація в NEXORA OS.' });
    return;
  }
  const token = header.slice(7).trim();
  const verified = await verifyFirebaseToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Сесія недійсна або завершена. Увійдіть через Google повторно.' });
    return;
  }
  if (!verified.isAdmin) {
    res.status(403).json({
      error: `Доступ до NEXORA OS дозволено лише для адміністратора (${ADMIN_EMAIL}).`,
    });
    return;
  }
  next();
}

function getMasterKey(): Buffer {
  const raw = process.env.SESSION_SECRET?.trim();
  if (raw && raw.length >= 16) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  if (cachedMasterKey) return cachedMasterKey;

  const dataDir = process.env.NEXORA_DATA_DIR
    ? path.resolve(process.env.NEXORA_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  const keyPath = path.join(dataDir, '.master.key');
  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedMasterKey = Buffer.from(hex, 'hex');
        return cachedMasterKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
    cachedMasterKey = generated;
    return cachedMasterKey;
  } catch {
    cachedMasterKey = crypto.randomBytes(32);
    return cachedMasterKey;
  }
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getMasterKey(),
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskSecret(value: string): string {
  if (!value || value.length < 8) return '••••••••';
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
