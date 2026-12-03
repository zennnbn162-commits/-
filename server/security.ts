import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns/promises';
import crypto from 'node:crypto';
import type { Request, Response as ExpressResponse, NextFunction } from 'express';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getAppCheck } from 'firebase-admin/app-check';

export const ADMIN_EMAIL = 'zennnbn162@gmail.com';

declare global {
  namespace Express {
    interface Request {
      adminUser?: {
        uid: string;
        email: string;
      };
    }
  }
}

let cachedMasterKey: Buffer | null = null;
let cachedMasterKeySource = '';
let cachedFirebaseProjectId: string | null = null;
let loggedStarterTierIamFallback = false;

export function resetMasterKeyCacheForTests(): void {
  cachedMasterKey = null;
  cachedMasterKeySource = '';
}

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
  revocationChecked: boolean;
}

function isRevocationIamPermissionError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const message = String((err as { message?: unknown })?.message || '').toLowerCase();
  if (code === 'auth/id-token-revoked' || code === 'auth/user-disabled') {
    return false;
  }
  return (
    code === 'auth/insufficient-permission' ||
    message.includes('permission_denied') ||
    message.includes('caller does not have required permission') ||
    message.includes('7 permission_denied') ||
    message.includes('insufficient permission')
  );
}

export async function verifyFirebaseToken(idToken: string): Promise<VerifiedAdminResult | null> {
  if (!idToken || typeof idToken !== 'string') return null;
  const checkRevoked = process.env.FIREBASE_CHECK_REVOKED !== 'false';
  const requireRevocationStrict = process.env.FIREBASE_REQUIRE_REVOCATION_CHECK === 'true';

  try {
    const adminAuth = getAuth(getFirebaseAdminApp());
    let decoded;
    let revocationChecked = false;

    if (checkRevoked) {
      try {
        decoded = await adminAuth.verifyIdToken(idToken, true);
        revocationChecked = true;
      } catch (err) {
        if (!requireRevocationStrict && isRevocationIamPermissionError(err)) {
          if (!loggedStarterTierIamFallback) {
            loggedStarterTierIamFallback = true;
            console.warn(
              '[security] Firebase checkRevoked IAM permission unavailable on this project tier; falling back to cryptographic JWT verification.'
            );
          }
          decoded = await adminAuth.verifyIdToken(idToken, false);
        } else {
          throw err;
        }
      }
    } else {
      decoded = await adminAuth.verifyIdToken(idToken, false);
    }

    const email = (decoded.email || '').toLowerCase();
    const emailVerified = decoded.email_verified === true;
    const isAdmin = email === ADMIN_EMAIL && emailVerified;
    return {
      uid: decoded.uid,
      email,
      emailVerified,
      isAdmin,
      revocationChecked,
    };
  } catch {
    return null;
  }
}

export async function verifyOptionalAppCheck(req: Request): Promise<{
  ok: boolean;
  verified: boolean;
  error?: string;
}> {
  const rawHeader = req.headers['x-firebase-appcheck'];
  const token = typeof rawHeader === 'string' ? rawHeader.trim() : '';
  const enforced = process.env.FIREBASE_APP_CHECK_ENFORCED === 'true';

  if (!token) {
    if (enforced) {
      return {
        ok: false,
        verified: false,
        error: 'Потрібна перевірка безпеки клієнта (Firebase App Check). Оновіть сторінку.',
      };
    }
    return { ok: true, verified: false };
  }

  try {
    const appCheck = getAppCheck(getFirebaseAdminApp());
    await appCheck.verifyToken(token);
    return { ok: true, verified: true };
  } catch {
    return {
      ok: false,
      verified: false,
      error: 'Недійсний токен перевірки Firebase App Check.',
    };
  }
}

export async function requireAuth(
  req: Request,
  res: ExpressResponse,
  next: NextFunction
): Promise<void> {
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
  req.adminUser = {
    uid: verified.uid,
    email: verified.email,
  };
  next();
}

function isWeakPlaceholderSecret(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (
    lower.includes('changeme') ||
    lower.includes('my_session_secret') ||
    lower.includes('my_master_key') ||
    lower === 'secret' ||
    lower === 'password' ||
    lower === '1234567890123456'
  ) {
    return true;
  }
  return new Set(raw).size < 6;
}

function deriveAesKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

function getDataKeyPath(): string {
  const dataDir = process.env.NEXORA_DATA_DIR
    ? path.resolve(process.env.NEXORA_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  return path.join(dataDir, '.master.key');
}

function getFallbackDecryptionKeys(primaryKey: Buffer): Buffer[] {
  const keys: Buffer[] = [];
  const seenHex = new Set<string>([primaryKey.toString('hex')]);

  const addCandidate = (buf: Buffer | null) => {
    if (!buf || buf.length !== 32) return;
    const h = buf.toString('hex');
    if (!seenHex.has(h)) {
      seenHex.add(h);
      keys.push(buf);
    }
  };

  const prevEnv = process.env.ENCRYPTION_PREVIOUS_KEYS?.trim();
  if (prevEnv) {
    for (const part of prevEnv.split(',')) {
      const clean = part.trim();
      if (clean.length >= 16) {
        addCandidate(deriveAesKey(clean));
      }
    }
  }

  const sessionSecret = process.env.SESSION_SECRET?.trim();
  if (sessionSecret && sessionSecret.length >= 16) {
    addCandidate(deriveAesKey(sessionSecret));
  }

  try {
    const keyPath = getDataKeyPath();
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        addCandidate(Buffer.from(hex, 'hex'));
      }
    }
  } catch {
    // Ignore file read errors when scanning fallback keys
  }

  return keys;
}

export function getMasterKey(): Buffer {
  const isProd = process.env.NODE_ENV === 'production';

  const envMaster = process.env.ENCRYPTION_MASTER_KEY?.trim();
  if (envMaster) {
    if (envMaster.length < 32 || isWeakPlaceholderSecret(envMaster)) {
      throw new Error(
        'ENCRYPTION_MASTER_KEY занадто короткий або слабкий (потрібно щонайменше 32 випадкових символи або 64 hex-символи).'
      );
    }
    cachedMasterKeySource = 'ENCRYPTION_MASTER_KEY';
    return deriveAesKey(envMaster);
  }

  const sessionSecret = process.env.SESSION_SECRET?.trim();
  if (sessionSecret) {
    const minLen = isProd ? 32 : 16;
    if (sessionSecret.length < minLen || isWeakPlaceholderSecret(sessionSecret)) {
      throw new Error(
        `SESSION_SECRET занадто короткий або слабкий (мінімум ${minLen} символів у ${isProd ? 'production' : 'dev'}).`
      );
    }
    cachedMasterKeySource = 'SESSION_SECRET';
    return deriveAesKey(sessionSecret);
  }

  if (cachedMasterKey) return cachedMasterKey;

  const keyPath = getDataKeyPath();
  const dataDir = path.dirname(keyPath);

  if (fs.existsSync(keyPath)) {
    const hex = fs.readFileSync(keyPath, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      cachedMasterKey = Buffer.from(hex, 'hex');
      cachedMasterKeySource = 'data/.master.key';
      return cachedMasterKey;
    }
    throw new Error('Файл ключа шифрування data/.master.key пошкоджено.');
  }

  if (isProd) {
    throw new Error(
      'У production середовищі не задано ENCRYPTION_MASTER_KEY або SESSION_SECRET (і відсутній data/.master.key). Додайте ENCRYPTION_MASTER_KEY у Secrets перед шифруванням токенів.'
    );
  }

  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
    cachedMasterKey = generated;
    cachedMasterKeySource = 'data/.master.key (dev-generated)';
    return cachedMasterKey;
  } catch (err) {
    throw new Error(
      `Не вдалося створити локальний ключ шифрування у ${dataDir}: ${err instanceof Error ? err.message : 'IO error'}`
    );
  }
}

export function getEncryptionStatus(): { configured: boolean; source: string; error?: string } {
  try {
    getMasterKey();
    return { configured: true, source: cachedMasterKeySource || 'configured' };
  } catch (err) {
    return {
      configured: false,
      source: 'missing',
      error: err instanceof Error ? err.message : 'Encryption key configuration error',
    };
  }
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptWithKey(ciphertext: string, key: Buffer): string {
  const normalized = ciphertext.startsWith('v2:') ? ciphertext.slice(3) : ciphertext;
  const parts = normalized.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format');
  }
  const [ivHex, tagHex, dataHex] = parts;
  if (!/^[0-9a-f]{24}$/i.test(ivHex) || !/^[0-9a-f]{32}$/i.test(tagHex) || !/^[0-9a-f]*$/i.test(dataHex)) {
    throw new Error('Invalid encrypted secret payload');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function decryptSecret(ciphertext: string): string {
  const primaryKey = getMasterKey();
  try {
    return decryptWithKey(ciphertext, primaryKey);
  } catch (primaryErr) {
    const fallbacks = getFallbackDecryptionKeys(primaryKey);
    for (const fallbackKey of fallbacks) {
      try {
        return decryptWithKey(ciphertext, fallbackKey);
      } catch {
        // Try next key in keyring
      }
    }
    throw primaryErr;
  }
}

export function rotateEncryptedValues(
  records: Array<{ key: string; value: string }>,
  persist: (key: string, encryptedValue: string) => void
): { rotated: number; skipped: number; failed: string[] } {
  let rotated = 0;
  let skipped = 0;
  const failed: string[] = [];

  for (const item of records) {
    if (!item.value) {
      skipped++;
      continue;
    }
    try {
      const plaintext = decryptSecret(item.value);
      const reEncrypted = encryptSecret(plaintext);
      persist(item.key, reEncrypted);
      rotated++;
    } catch {
      failed.push(item.key);
    }
  }
  return { rotated, skipped, failed };
}

export function maskSecret(value: string): string {
  if (!value || value.length < 8) return '••••••••';
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

export function redactSecrets(input: string): string {
  if (!input) return '';
  let sanitized = input
    .replace(/\/bot\d+:[A-Za-z0-9_-]{10,}/gi, '/bot[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]{8,}/gi, '$1[REDACTED]')
    .replace(/([?&](?:access_token|refresh_token|client_secret|key|code|api_key)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/("(?:access_token|refresh_token|client_secret|bot_token|apiKey)"\s*:\s*")[^"]+"/gi, '$1[REDACTED]"');

  const envSecretNames = [
    'GEMINI_API_KEY',
    'API_KEY',
    'TELEGRAM_BOT_TOKEN',
    'META_APP_SECRET',
    'META_ACCESS_TOKEN',
    'TIKTOK_CLIENT_SECRET',
    'TIKTOK_ACCESS_TOKEN',
    'IMGBB_API_KEY',
    'ENCRYPTION_MASTER_KEY',
    'SESSION_SECRET',
    'NEXORA_ADMIN_PASSCODE',
  ];

  for (const envName of envSecretNames) {
    const val = process.env[envName]?.trim();
    if (val && val.length >= 8 && sanitized.includes(val)) {
      sanitized = sanitized.split(val).join('[REDACTED]');
    }
  }

  return sanitized;
}

export function safeLogError(scope: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err || 'Unknown error');
  console.error(`[${scope}]`, redactSecrets(msg));
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isPrivateIpv4(ip: string): boolean {
  const oct = parseIpv4Octets(ip);
  if (!oct) return true;
  const [a, b, c] = oct;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved/broadcast 224.0.0.0/4+
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const zoneIdx = ip.indexOf('%');
  const cleanIp = zoneIdx !== -1 ? ip.slice(0, zoneIdx) : ip;

  const ipVersion = net.isIP(cleanIp);
  if (ipVersion === 4) {
    return isPrivateIpv4(cleanIp);
  }
  if (ipVersion !== 6) {
    return true;
  }

  // IPv6 checks
  if (cleanIp === '::' || cleanIp === '::1') return true;
  if (cleanIp.startsWith('::ffff:')) {
    const mapped = cleanIp.slice(7);
    if (net.isIP(mapped) === 4) {
      return isPrivateIpv4(mapped);
    }
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateIpv4(ipv4);
    }
    return true;
  }

  // Unique local addresses fc00::/7 (fc.. / fd..)
  if (/^f[cd][0-9a-f]{2}:/i.test(cleanIp) || /^f[cd][0-9a-f]{0,2}$/i.test(cleanIp.split(':')[0] || '')) {
    return true;
  }
  // Link-local fe80::/10 (fe80..febf)
  if (/^fe[89ab][0-9a-f]:/i.test(cleanIp)) {
    return true;
  }
  // Multicast ff00::/8
  if (/^ff[0-9a-f]{2}:/i.test(cleanIp)) {
    return true;
  }
  // NAT64 well-known prefix 64:ff9b::/96 or discard 100::/64
  if (cleanIp.startsWith('64:ff9b:') || cleanIp.startsWith('100:')) {
    return true;
  }

  return false;
}

export function isSafeHttpUrl(
  rawUrl: string,
  options: { httpsOnly?: boolean } = {}
): boolean {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 2048) return false;
  if (/[\u0000-\u001F\u007F]/.test(rawUrl)) return false;

  try {
    const parsed = new URL(rawUrl);
    if (options.httpsOnly) {
      if (parsed.protocol !== 'https:') return false;
    } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }

    if (parsed.username || parsed.password) return false;

    const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
    if (!host) return false;

    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata' ||
      host === 'metadata.google.internal' ||
      host === 'metadata.goog'
    ) {
      return false;
    }

    // Reject single-label hostnames or integer/hex/octal obfuscated IPs
    if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
      return false;
    }
    if (/^0\d+\.\d+\.\d+\.\d+$/.test(host) || /\b0x[0-9a-f]+\b/i.test(host)) {
      return false;
    }

    if (net.isIP(host)) {
      return !isPrivateOrReservedIp(host);
    }

    if (!host.includes('.')) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string }>>;

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  return dns.lookup(hostname, { all: true });
};

export async function assertSafeOutboundUrl(
  rawUrl: string,
  options: { httpsOnly?: boolean; dnsLookup?: DnsLookupFn } = {}
): Promise<URL> {
  if (!isSafeHttpUrl(rawUrl, { httpsOnly: options.httpsOnly })) {
    throw new Error('Заборонений або некоректний зовнішній URL.');
  }

  const parsed = new URL(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Запити до приватних або внутрішніх IP-адрес заблоковано.');
    }
    return parsed;
  }

  const lookup = options.dnsLookup || defaultDnsLookup;
  const records = await lookup(host);
  if (!records || records.length === 0) {
    throw new Error('Не вдалося визначити публічну IP-адресу домену.');
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Домен резолвиться у приватну або зарезервовану IP-адресу (SSRF заблоковано).');
    }
  }

  return parsed;
}

export async function safeFetchWithRedirects(
  rawUrl: string,
  init: RequestInit = {},
  options: {
    maxRedirects?: number;
    timeoutMs?: number;
    httpsOnly?: boolean;
    dnsLookup?: DnsLookupFn;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<globalThis.Response> {
  const maxRedirects = options.maxRedirects ?? 3;
  const timeoutMs = options.timeoutMs ?? 8000;
  const fetchFn = options.fetchImpl || fetch;

  let currentUrl = rawUrl;
  let currentHeaders = init.headers ? new Headers(init.headers) : new Headers();
  let method = (init.method || 'GET').toUpperCase();
  let body = init.body;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = await assertSafeOutboundUrl(currentUrl, {
      httpsOnly: options.httpsOnly,
      dnsLookup: options.dnsLookup,
    });

    const res = await fetchFn(parsed.toString(), {
      ...init,
      method,
      body,
      headers: currentHeaders,
      redirect: 'manual',
      signal: init.signal || AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      try {
        await res.body?.cancel();
      } catch {
        // ignore cancel error
      }
      if (!location) {
        return res;
      }
      if (hop === maxRedirects) {
        throw new Error('Забагато HTTP-переадресацій при перевірці зовнішнього ресурсу.');
      }

      const nextUrl = new URL(location, parsed);
      if (nextUrl.origin !== parsed.origin) {
        currentHeaders.delete('authorization');
        currentHeaders.delete('cookie');
      }
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    return res;
  }

  throw new Error('Перевищено ліміт переадресацій.');
}

export function normalizeClientIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || 'unknown';
  if (raw.startsWith('::ffff:')) {
    return raw.slice(7);
  }
  return raw;
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}
