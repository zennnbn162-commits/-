import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns/promises';
import crypto from 'node:crypto';
import type { Request, Response as ExpressResponse, NextFunction } from 'express';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getAppCheck } from 'firebase-admin/app-check';
import { logError, logWarn, redactSensitiveText } from './logger.ts';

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

export function resetFirebaseCacheForTests(): void {
  cachedFirebaseProjectId = null;
  loggedStarterTierIamFallback = false;
}

export interface FirebaseProjectInfo {
  projectId: string;
  source: 'firebase-applet-config.json' | 'env' | 'missing';
  placeholderDetected: boolean;
}

export function getFirebaseProjectInfo(): FirebaseProjectInfo {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      const parsed = JSON.parse(raw) as { projectId?: string };
      const pid = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
      if (pid === 'remixed-project-id') {
        return { projectId: '', source: 'missing', placeholderDetected: true };
      }
      if (pid) {
        cachedFirebaseProjectId = pid;
        return { projectId: pid, source: 'firebase-applet-config.json', placeholderDetected: false };
      }
    }
  } catch {
    // Fallback to environment variable if config file cannot be parsed
  }

  const envProjectId = (
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  if (envProjectId && envProjectId !== 'remixed-project-id') {
    cachedFirebaseProjectId = envProjectId;
    return { projectId: envProjectId, source: 'env', placeholderDetected: false };
  }

  return {
    projectId: '',
    source: 'missing',
    placeholderDetected: envProjectId === 'remixed-project-id',
  };
}

function getFirebaseProjectId(): string {
  if (cachedFirebaseProjectId) return cachedFirebaseProjectId;
  return getFirebaseProjectInfo().projectId;
}

function getFirebaseAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }
  const projectInfo = getFirebaseProjectInfo();
  if (!projectInfo.projectId) {
    throw new Error(
      projectInfo.placeholderDetected
        ? 'Firebase projectId у firebase-applet-config.json не налаштовано (placeholder remixed-project-id).'
        : 'Не вдалося визначити Firebase Project ID для Firebase Admin SDK.'
    );
  }
  return initializeApp({ projectId: projectInfo.projectId });
}

export interface VerifiedAdminResult {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAdmin: boolean;
  revocationChecked: boolean;
}

export interface DecodedFirebaseTokenLike {
  uid: string;
  email?: string;
  email_verified?: boolean;
  aud?: string;
  iss?: string;
}

export interface FirebaseTokenVerifierLike {
  verifyIdToken(idToken: string, checkRevoked?: boolean): Promise<DecodedFirebaseTokenLike>;
}

export type FirebaseAuthErrorReason =
  | 'missing_token'
  | 'token_expired'
  | 'token_revoked'
  | 'user_disabled'
  | 'invalid_signature'
  | 'audience_mismatch'
  | 'issuer_mismatch'
  | 'missing_iam_permissions'
  | 'admin_init_error'
  | 'network_error'
  | 'invalid_token';

export interface VerifyFirebaseTokenOutcome {
  ok: boolean;
  user?: VerifiedAdminResult;
  reason?: FirebaseAuthErrorReason;
  status?: number;
  errorCode?: string;
  message?: string;
  diagnosticSummary?: string;
}

export function classifyFirebaseAuthError(err: unknown): FirebaseAuthErrorReason {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const message = String((err as { message?: unknown })?.message || '').toLowerCase();

  if (code === 'auth/id-token-revoked' || message.includes('has been revoked')) {
    return 'token_revoked';
  }
  if (code === 'auth/user-disabled' || message.includes('user record is disabled')) {
    return 'user_disabled';
  }
  if (code === 'auth/id-token-expired' || message.includes('id token has expired') || message.includes('has expired')) {
    return 'token_expired';
  }
  if (message.includes('invalid signature') || message.includes('signature verification')) {
    return 'invalid_signature';
  }
  if (
    message.includes('"aud" (audience)') ||
    message.includes('incorrect "aud"') ||
    message.includes('audience claim')
  ) {
    return 'audience_mismatch';
  }
  if (
    message.includes('"iss" (issuer)') ||
    message.includes('incorrect "iss"') ||
    message.includes('issuer claim')
  ) {
    return 'issuer_mismatch';
  }

  // Note: inside AI Studio / Cloud Run preview containers without owner Identity Toolkit IAM,
  // firebase-admin verifyIdToken(token, true) calls getAccountInfoByUid and fails with
  // code: 'auth/internal-error' referencing identitytoolkit.googleapis.com.
  const isIdentityToolkitIamFailure =
    code === 'auth/insufficient-permission' ||
    message.includes('permission_denied') ||
    message.includes('caller does not have permission') ||
    message.includes('caller does not have required permission') ||
    message.includes('insufficient permission') ||
    message.includes('roles/firebaseauth.viewer') ||
    message.includes('identitytoolkit.googleapis.com') ||
    message.includes('identity toolkit api has not been used') ||
    (code === 'auth/internal-error' &&
      (message.includes('service_disabled') ||
        message.includes('has not been used in project') ||
        message.includes('permission') ||
        message.includes('apis/api/identitytoolkit') ||
        message.includes('403')));

  if (isIdentityToolkitIamFailure) {
    return 'missing_iam_permissions';
  }

  if (
    code === 'auth/invalid-credential' ||
    code === 'app/invalid-credential' ||
    code === 'app/no-app' ||
    message.includes('project-not-found') ||
    message.includes('failed to determine project id') ||
    message.includes('must initialize app') ||
    message.includes('could not load the default credentials') ||
    message.includes('remixed-project-id')
  ) {
    return 'admin_init_error';
  }

  if (
    code === 'auth/network-request-failed' ||
    message.includes('econnreset') ||
    message.includes('etimedout') ||
    message.includes('enotfound') ||
    message.includes('eai_again') ||
    message.includes('econnrefused') ||
    message.includes('fetch failed') ||
    message.includes('network timeout') ||
    message.includes('socket hang up')
  ) {
    return 'network_error';
  }

  return 'invalid_token';
}

function mapAuthFailureResponse(reason: FirebaseAuthErrorReason): {
  status: number;
  errorCode: string;
  message: string;
} {
  switch (reason) {
    case 'missing_token':
      return {
        status: 401,
        errorCode: 'AUTH_MISSING_TOKEN',
        message: 'Необхідна авторизація в NEXORA OS.',
      };
    case 'token_expired':
      return {
        status: 401,
        errorCode: 'AUTH_TOKEN_EXPIRED',
        message: 'Термін дії сесії Google минув. Виконується оновлення або увійдіть повторно.',
      };
    case 'token_revoked':
      return {
        status: 401,
        errorCode: 'AUTH_TOKEN_REVOKED',
        message: 'Сесію Google було відкликано. Увійдіть через Google повторно.',
      };
    case 'user_disabled':
      return {
        status: 403,
        errorCode: 'AUTH_USER_DISABLED',
        message: 'Обліковий запис Google вимкнено.',
      };
    case 'audience_mismatch':
    case 'issuer_mismatch':
      return {
        status: 401,
        errorCode: 'AUTH_PROJECT_MISMATCH',
        message: 'Токен авторизації належить іншому Firebase-проєкту. Оновіть сторінку та увійдіть знову.',
      };
    case 'missing_iam_permissions':
      return {
        status: 503,
        errorCode: 'AUTH_REVOCATION_IAM_UNAVAILABLE',
        message:
          'Сервер не має IAM-доступу (roles/firebaseauth.viewer або Identity Toolkit API) для перевірки відкликання токенів.',
      };
    case 'network_error':
      return {
        status: 503,
        errorCode: 'AUTH_VERIFICATION_NETWORK_ERROR',
        message: 'Тимчасова мережева помилка перевірки сесії Google. Спробуйте ще раз.',
      };
    case 'admin_init_error':
      return {
        status: 500,
        errorCode: 'AUTH_ADMIN_INIT_ERROR',
        message: 'Помилка конфігурації Firebase Admin SDK на сервері.',
      };
    case 'invalid_signature':
    case 'invalid_token':
    default:
      return {
        status: 401,
        errorCode: 'AUTH_INVALID_TOKEN',
        message: 'Сесія недійсна або завершена. Увійдіть через Google повторно.',
      };
  }
}

export async function verifyFirebaseTokenDetailed(
  idToken: string,
  verifier?: FirebaseTokenVerifierLike
): Promise<VerifyFirebaseTokenOutcome> {
  if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
    const mapped = mapAuthFailureResponse('missing_token');
    return { ok: false, reason: 'missing_token', ...mapped };
  }

  const cleanToken = idToken.trim();
  const checkRevoked = process.env.FIREBASE_CHECK_REVOKED !== 'false';
  const requireRevocationStrict = process.env.FIREBASE_REQUIRE_REVOCATION_CHECK === 'true';
  const projectInfo = getFirebaseProjectInfo();

  if (!verifier && !projectInfo.projectId) {
    const mapped = mapAuthFailureResponse('admin_init_error');
    safeLogError('auth/init', 'Missing valid Firebase projectId in firebase-applet-config.json or environment.');
    return {
      ok: false,
      reason: 'admin_init_error',
      ...mapped,
      diagnosticSummary: 'missing_project_id',
    };
  }

  let activeVerifier: FirebaseTokenVerifierLike;
  try {
    activeVerifier = verifier || getAuth(getFirebaseAdminApp());
  } catch (err) {
    const reason = classifyFirebaseAuthError(err);
    const resolvedReason: FirebaseAuthErrorReason =
      reason === 'invalid_token' ? 'admin_init_error' : reason;
    const mapped = mapAuthFailureResponse(resolvedReason);
    safeLogError('auth/init', `[reason=${resolvedReason}] ${err instanceof Error ? err.message : String(err)}`);
    return {
      ok: false,
      reason: resolvedReason,
      ...mapped,
      diagnosticSummary: resolvedReason,
    };
  }

  try {
    let decoded: DecodedFirebaseTokenLike;
    let revocationChecked = false;

    if (checkRevoked) {
      try {
        decoded = await activeVerifier.verifyIdToken(cleanToken, true);
        revocationChecked = true;
      } catch (err) {
        const firstReason = classifyFirebaseAuthError(err);
        if (firstReason === 'missing_iam_permissions' && !requireRevocationStrict) {
          if (!loggedStarterTierIamFallback) {
            loggedStarterTierIamFallback = true;
            logWarn(
              'security.auth',
              'Firebase checkRevoked IAM / Identity Toolkit API unavailable on this runtime; falling back to cryptographic JWT verification.'
            );
          }
          decoded = await activeVerifier.verifyIdToken(cleanToken, false);
        } else {
          throw err;
        }
      }
    } else {
      decoded = await activeVerifier.verifyIdToken(cleanToken, false);
    }

    if (projectInfo.projectId && decoded.aud && decoded.aud !== projectInfo.projectId) {
      const mapped = mapAuthFailureResponse('audience_mismatch');
      safeLogError(
        'auth/verify',
        `[reason=audience_mismatch] Token aud=${decoded.aud} does not match projectId=${projectInfo.projectId}`
      );
      return {
        ok: false,
        reason: 'audience_mismatch',
        ...mapped,
        diagnosticSummary: 'audience_mismatch',
      };
    }

    const expectedIssuer = projectInfo.projectId
      ? `https://securetoken.google.com/${projectInfo.projectId}`
      : '';
    if (expectedIssuer && decoded.iss && decoded.iss !== expectedIssuer) {
      const mapped = mapAuthFailureResponse('issuer_mismatch');
      safeLogError('auth/verify', `[reason=issuer_mismatch] Unexpected token issuer.`);
      return {
        ok: false,
        reason: 'issuer_mismatch',
        ...mapped,
        diagnosticSummary: 'issuer_mismatch',
      };
    }

    const email = (decoded.email || '').toLowerCase();
    const emailVerified = decoded.email_verified === true;
    const isAdmin = email === ADMIN_EMAIL && emailVerified;

    return {
      ok: true,
      user: {
        uid: decoded.uid,
        email,
        emailVerified,
        isAdmin,
        revocationChecked,
      },
    };
  } catch (err) {
    const reason = classifyFirebaseAuthError(err);
    const mapped = mapAuthFailureResponse(reason);
    const code = String((err as { code?: unknown })?.code || 'unknown');
    safeLogError(
      'auth/verify',
      `[reason=${reason} code=${code}] ${err instanceof Error ? err.message : String(err)}`
    );
    return {
      ok: false,
      reason,
      ...mapped,
      diagnosticSummary: `${reason}:${code}`,
    };
  }
}

export async function verifyFirebaseToken(
  idToken: string,
  verifier?: FirebaseTokenVerifierLike
): Promise<VerifiedAdminResult | null> {
  const outcome = await verifyFirebaseTokenDetailed(idToken, verifier);
  return outcome.ok && outcome.user ? outcome.user : null;
}

export interface AppCheckVerifierLike {
  verifyToken(appCheckToken: string): Promise<unknown>;
}

export async function verifyOptionalAppCheck(
  req: Request,
  customVerifier?: AppCheckVerifierLike
): Promise<{
  ok: boolean;
  verified: boolean;
  code?: string;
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
        code: 'APP_CHECK_MISSING',
        error: 'Потрібна перевірка безпеки клієнта (Firebase App Check). Оновіть сторінку.',
      };
    }
    return { ok: true, verified: false };
  }

  try {
    const appCheck = customVerifier || getAppCheck(getFirebaseAdminApp());
    await appCheck.verifyToken(token);
    return { ok: true, verified: true };
  } catch {
    return {
      ok: false,
      verified: false,
      code: 'APP_CHECK_INVALID',
      error: 'Недійсний токен перевірки Firebase App Check.',
    };
  }
}

export function createRequireAuthMiddleware(verifier?: FirebaseTokenVerifierLike) {
  return async function requireAuthMiddleware(
    req: Request,
    res: ExpressResponse,
    next: NextFunction
  ): Promise<void> {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({
        error: 'Необхідна авторизація в NEXORA OS.',
        code: 'AUTH_MISSING_TOKEN',
      });
      return;
    }

    const token = header.slice(7).trim();
    const outcome = await verifyFirebaseTokenDetailed(token, verifier);
    if (!outcome.ok || !outcome.user) {
      res.status(outcome.status || 401).json({
        error: outcome.message || 'Сесія недійсна або завершена. Увійдіть через Google повторно.',
        code: outcome.errorCode || 'AUTH_INVALID_TOKEN',
        reason: outcome.reason || 'invalid_token',
      });
      return;
    }

    if (!outcome.user.emailVerified) {
      res.status(403).json({
        error: 'Email вашого Google-акаунта не підтверджено (email_verified=false).',
        code: 'AUTH_EMAIL_UNVERIFIED',
      });
      return;
    }

    if (!outcome.user.isAdmin) {
      res.status(403).json({
        error: `Доступ до NEXORA OS дозволено лише для адміністратора (${ADMIN_EMAIL}).`,
        code: 'AUTH_FORBIDDEN_ADMIN',
      });
      return;
    }

    req.adminUser = {
      uid: outcome.user.uid,
      email: outcome.user.email,
    };
    next();
  };
}

export async function requireAuth(
  req: Request,
  res: ExpressResponse,
  next: NextFunction
): Promise<void> {
  return createRequireAuthMiddleware()(req, res, next);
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

  if (process.env.REQUIRE_MANAGED_STORE !== 'true' && process.env.NODE_ENV !== 'production') {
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
  }

  return keys;
}

export function getMasterKey(): Buffer {
  const isProd = process.env.NODE_ENV === 'production';
  const requireManagedStore = process.env.REQUIRE_MANAGED_STORE === 'true';
  const statelessEnforced = isProd || requireManagedStore;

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
    const minLen = statelessEnforced ? 32 : 16;
    if (sessionSecret.length < minLen || isWeakPlaceholderSecret(sessionSecret)) {
      throw new Error(
        `SESSION_SECRET занадто короткий або слабкий (мінімум ${minLen} символів у ${statelessEnforced ? 'production' : 'dev'}).`
      );
    }
    cachedMasterKeySource = 'SESSION_SECRET';
    return deriveAesKey(sessionSecret);
  }

  if (statelessEnforced) {
    throw new Error(
      'У production або керованому stateless-режимі обов’язково задайте ENCRYPTION_MASTER_KEY у Secrets (локальний data/.master.key заборонено).'
    );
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

export function getEncryptionStatus(): {
  configured: boolean;
  source: string;
  statelessSafe: boolean;
  error?: string;
} {
  try {
    getMasterKey();
    const source = cachedMasterKeySource || 'configured';
    return {
      configured: true,
      source,
      statelessSafe: source === 'ENCRYPTION_MASTER_KEY' || source === 'SESSION_SECRET',
    };
  } catch (err) {
    return {
      configured: false,
      source: 'missing',
      statelessSafe: false,
      error: err instanceof Error ? err.message : 'Encryption key configuration error',
    };
  }
}

export interface SecurityReadinessReport {
  statelessReady: boolean;
  requireManagedStore: boolean;
  redisConfigured: boolean;
  encryptionConfigured: boolean;
  encryptionSource: string;
  encryptionStatelessSafe: boolean;
  encryptionError?: string;
  revocationCheckEnabled: boolean;
  revocationCheckStrict: boolean;
  appCheckEnforced: boolean;
  appCheckSiteKeyConfigured: boolean;
  projectConfigured: boolean;
  projectId: string;
}

export function getSecurityReadiness(): SecurityReadinessReport {
  const enc = getEncryptionStatus();
  const project = getFirebaseProjectInfo();
  const requireManagedStore = process.env.REQUIRE_MANAGED_STORE === 'true';
  const redisConfigured = Boolean(process.env.REDIS_URL?.trim());
  const revocationCheckEnabled = process.env.FIREBASE_CHECK_REVOKED !== 'false';
  const revocationCheckStrict = process.env.FIREBASE_REQUIRE_REVOCATION_CHECK === 'true';
  const appCheckEnforced = process.env.FIREBASE_APP_CHECK_ENFORCED === 'true';
  const appCheckSiteKeyConfigured = Boolean(process.env.VITE_FIREBASE_APPCHECK_SITE_KEY?.trim());
  const statelessReady =
    redisConfigured &&
    enc.configured &&
    enc.statelessSafe &&
    project.source !== 'missing' &&
    (!appCheckEnforced || appCheckSiteKeyConfigured);

  return {
    statelessReady,
    requireManagedStore,
    redisConfigured,
    encryptionConfigured: enc.configured,
    encryptionSource: enc.source,
    encryptionStatelessSafe: enc.statelessSafe,
    ...(enc.error ? { encryptionError: enc.error } : {}),
    revocationCheckEnabled,
    revocationCheckStrict,
    appCheckEnforced,
    appCheckSiteKeyConfigured,
    projectConfigured: project.source !== 'missing',
    projectId: project.projectId,
  };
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
  return redactSensitiveText(input);
}

export function safeLogError(scope: string, err: unknown): void {
  logError(scope, err);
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
