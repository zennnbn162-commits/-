import crypto from 'node:crypto';
import { type StoredOAuthState } from './db.ts';
import { httpRequest } from './httpClient.ts';
import { stateStore } from './stateStore.ts';
import { decryptSecret, encryptSecret, redactSecrets, safeLogError } from './security.ts';
import {
  saveMetaToken,
  saveTikTokToken,
  verifyMetaToken,
  verifyTikTokToken,
} from './integrations.ts';

const createOAuthStateRecord = (record: StoredOAuthState) => stateStore.createOAuthStateRecord(record);
const consumeOAuthStartTicket = (startTicket: string, provider: 'meta' | 'tiktok') =>
  stateStore.consumeOAuthStartTicket(startTicket, provider);
const getSetting = (key: string) => stateStore.getSetting(key);
const setSetting = (key: string, value: string) => stateStore.setSetting(key, value);

export type OAuthProvider = 'meta' | 'tiktok';

interface ProviderEnvCredentials {
  clientId: string;
  clientSecret: string;
  redirectOverride: string;
}

export interface OAuthAuthorizationResult {
  ok: boolean;
  url?: string;
  redirectUri?: string;
  targetOrigin?: string;
  error?: string;
}

export interface OAuthStartTicketResult {
  ok: boolean;
  authUrl?: string;
  bindNonce?: string;
  error?: string;
}

export interface OAuthExchangeResult {
  ok: boolean;
  accountLabel?: string;
  expiresAt?: string;
  targetOrigin?: string;
  error?: string;
}

function normalizeOriginUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (
      parsed.protocol === 'http:' &&
      parsed.hostname !== 'localhost' &&
      parsed.hostname !== '127.0.0.1' &&
      process.env.NODE_ENV === 'production'
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeHexEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Сервісний клас для обробки OAuth2 потоків Meta (Instagram) та TikTok.
 * Усі client_id / client_secret зчитуються виключно зі змінних середовища (.env / Secrets) на сервері.
 */
export class SocialOAuthService {
  private readonly stateTtlMs = 10 * 60 * 1000;

  private getCredentials(provider: OAuthProvider): ProviderEnvCredentials {
    if (provider === 'meta') {
      return {
        clientId: process.env.META_APP_ID?.trim() || '',
        clientSecret: process.env.META_APP_SECRET?.trim() || '',
        redirectOverride: process.env.META_REDIRECT_URI?.trim() || '',
      };
    }
    return {
      clientId: process.env.TIKTOK_CLIENT_KEY?.trim() || '',
      clientSecret: process.env.TIKTOK_CLIENT_SECRET?.trim() || '',
      redirectOverride: process.env.TIKTOK_REDIRECT_URI?.trim() || '',
    };
  }

  public isConfigured(provider: OAuthProvider): boolean {
    const creds = this.getCredentials(provider);
    return Boolean(creds.clientId && creds.clientSecret);
  }

  public getAllowedAppOrigins(requestHostOrigin?: string): string[] {
    const allowed = new Set<string>();
    const envCandidates = [
      process.env.APP_URL,
      process.env.SHARED_APP_URL,
      ...(process.env.ALLOWED_APP_ORIGINS || '').split(','),
    ];

    for (const candidate of envCandidates) {
      const normalized = normalizeOriginUrl(candidate);
      if (normalized) allowed.add(normalized);
    }

    for (const override of [process.env.META_REDIRECT_URI, process.env.TIKTOK_REDIRECT_URI]) {
      const normalized = normalizeOriginUrl(override);
      if (normalized) allowed.add(normalized);
    }

    if (process.env.NODE_ENV !== 'production') {
      const port = Number(process.env.PORT) || 3000;
      allowed.add(`http://localhost:${port}`);
      allowed.add(`http://127.0.0.1:${port}`);
    }

    // Only accept the server's own Host origin when no explicit APP_URL allowlist was defined
    // or when Host matches an already allowlisted origin / Cloud Run service host.
    const normalizedHostOrigin = normalizeOriginUrl(requestHostOrigin);
    if (normalizedHostOrigin) {
      if (allowed.size === 0) {
        allowed.add(normalizedHostOrigin);
      } else {
        try {
          const h = new URL(normalizedHostOrigin).hostname;
          if (h.endsWith('.run.app') && allowed.has(normalizedHostOrigin)) {
            allowed.add(normalizedHostOrigin);
          }
        } catch {
          // ignore invalid host origin
        }
      }
    }

    return Array.from(allowed);
  }

  public resolveTargetOrigin(
    requestedOrigin?: string,
    requestHostOrigin?: string
  ): string {
    const allowed = this.getAllowedAppOrigins(requestHostOrigin);
    const normReq = normalizeOriginUrl(requestedOrigin);
    if (normReq && allowed.includes(normReq)) {
      return normReq;
    }
    const normHost = normalizeOriginUrl(requestHostOrigin);
    if (normHost && allowed.includes(normHost)) {
      return normHost;
    }
    if (allowed.length > 0) {
      return allowed[0];
    }
    return `http://localhost:${Number(process.env.PORT) || 3000}`;
  }

  public getAllowedRedirectUris(
    provider: OAuthProvider,
    requestHostOrigin?: string
  ): string[] {
    const suffix = provider === 'meta' ? '/auth/meta/callback' : '/auth/tiktok/callback';
    const set = new Set<string>();
    const creds = this.getCredentials(provider);

    if (creds.redirectOverride) {
      try {
        const parsed = new URL(creds.redirectOverride);
        if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === 'localhost')) {
          set.add(`${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`);
        }
      } catch {
        // Ignore malformed redirect override
      }
    }

    for (const origin of this.getAllowedAppOrigins(requestHostOrigin)) {
      set.add(`${origin}${suffix}`);
    }
    return Array.from(set);
  }

  public getRedirectUri(
    provider: OAuthProvider,
    requestedOrigin?: string,
    requestHostOrigin?: string
  ): string {
    const creds = this.getCredentials(provider);
    const allowed = this.getAllowedRedirectUris(provider, requestHostOrigin);

    if (creds.redirectOverride) {
      try {
        const parsed = new URL(creds.redirectOverride);
        const normalized = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
        if (allowed.includes(normalized)) {
          return normalized;
        }
      } catch {
        // Fall back to computed allowed URI
      }
    }

    const baseOrigin = this.resolveTargetOrigin(requestedOrigin, requestHostOrigin);
    const candidate = `${baseOrigin}${provider === 'meta' ? '/auth/meta/callback' : '/auth/tiktok/callback'}`;
    if (allowed.includes(candidate)) {
      return candidate;
    }
    return allowed[0] || candidate;
  }

  public buildAuthorizationUrl(
    provider: OAuthProvider,
    options: {
      initiatorUid: string;
      requestedOrigin?: string;
      requestHostOrigin?: string;
    }
  ): OAuthAuthorizationResult {
    const creds = this.getCredentials(provider);
    const targetOrigin = this.resolveTargetOrigin(
      options.requestedOrigin,
      options.requestHostOrigin
    );
    const redirectUri = this.getRedirectUri(
      provider,
      options.requestedOrigin,
      options.requestHostOrigin
    );
    const allowedRedirects = this.getAllowedRedirectUris(provider, options.requestHostOrigin);

    if (!allowedRedirects.includes(redirectUri)) {
      return {
        ok: false,
        redirectUri,
        error: 'Redirect URI не входить до списку дозволених адрес застосунку.',
      };
    }

    if (!creds.clientId || !creds.clientSecret) {
      const missing: string[] = [];
      if (!creds.clientId) {
        missing.push(provider === 'meta' ? 'META_APP_ID' : 'TIKTOK_CLIENT_KEY');
      }
      if (!creds.clientSecret) {
        missing.push(provider === 'meta' ? 'META_APP_SECRET' : 'TIKTOK_CLIENT_SECRET');
      }
      return {
        ok: false,
        redirectUri,
        targetOrigin,
        error: `Для OAuth2-підключення ${provider === 'meta' ? 'Meta (Instagram)' : 'TikTok'} не вистачає змінної: ${missing.join(' та ')} у .env / Secrets (Redirect URI: ${redirectUri}). Або використовуйте готовий Access Token.`,
      };
    }

    const initiatorUid = (options.initiatorUid || '').trim();
    if (!initiatorUid) {
      return {
        ok: false,
        error: 'Сесія адміністратора не визначена для запуску OAuth2.',
      };
    }

    const state = crypto.randomBytes(24).toString('hex');
    const startTicketId = crypto.randomBytes(16).toString('hex');
    const bindNonce = crypto.randomBytes(24).toString('hex');
    const sessionHash = sha256Hex(`${initiatorUid}:${bindNonce}`);
    const expiresAt = Date.now() + this.stateTtlMs;

    let providerAuthUrl = '';
    let codeVerifier = '';

    if (provider === 'meta') {
      const customScopes = process.env.META_OAUTH_SCOPES?.trim();
      const loginConfigId = process.env.META_LOGIN_CONFIG_ID?.trim();
      const params = new URLSearchParams({
        client_id: creds.clientId,
        redirect_uri: redirectUri,
        state,
        response_type: 'code',
        ...(loginConfigId
          ? { config_id: loginConfigId }
          : {
              scope:
                customScopes ||
                'instagram_basic,instagram_content_publish,pages_show_list,ads_read',
            }),
      });
      providerAuthUrl = `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
    } else {
      // TikTok OAuth2 з обов’язковим PKCE (S256)
      codeVerifier = crypto.randomBytes(32).toString('base64url');
      const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

      const params = new URLSearchParams({
        client_key: creds.clientId,
        response_type: 'code',
        scope: 'user.info.basic,video.list,video.publish',
        redirect_uri: redirectUri,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      providerAuthUrl = `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`;
    }

    createOAuthStateRecord({
      state,
      startTicket: startTicketId,
      provider,
      redirectUri,
      targetOrigin,
      authUrl: providerAuthUrl,
      codeVerifier,
      initiatorUid,
      sessionHash,
      expiresAt,
    });

    const startPath = provider === 'meta' ? '/auth/meta/start' : '/auth/tiktok/start';
    const startUrl = `${targetOrigin}${startPath}?ticket=${encodeURIComponent(`${startTicketId}.${bindNonce}`)}`;

    return {
      ok: true,
      url: startUrl,
      redirectUri,
      targetOrigin,
    };
  }

  public async buildAuthorizationUrlAsync(
    provider: OAuthProvider,
    options: {
      initiatorUid: string;
      requestedOrigin?: string;
      requestHostOrigin?: string;
    }
  ): Promise<OAuthAuthorizationResult> {
    const out = this.buildAuthorizationUrl(provider, options);
    await stateStore.flushPendingWrites();
    return out;
  }

  public redeemStartTicket(
    provider: OAuthProvider,
    rawTicket: string
  ): OAuthStartTicketResult {
    const parts = rawTicket.split('.');
    if (parts.length !== 2) {
      return { ok: false, error: 'Недійсний квиток ініціації OAuth2.' };
    }
    const [ticketId, bindNonce] = parts;
    if (!/^[0-9a-f]{32}$/i.test(ticketId) || !/^[0-9a-f]{48}$/i.test(bindNonce)) {
      return { ok: false, error: 'Некоректний формат квитка OAuth2.' };
    }

    const record = consumeOAuthStartTicket(ticketId, provider);
    if (!record) {
      return { ok: false, error: 'Квиток запуску OAuth2 недійсний, прострочений або вже використаний.' };
    }

    const expectedHash = sha256Hex(`${record.initiatorUid}:${bindNonce}`);
    if (!timingSafeHexEquals(expectedHash, record.sessionHash)) {
      return { ok: false, error: 'Помилка перевірки прив’язки OAuth2-сесії.' };
    }

    return {
      ok: true,
      authUrl: record.authUrl,
      bindNonce,
    };
  }

  public async redeemStartTicketAsync(
    provider: OAuthProvider,
    rawTicket: string
  ): Promise<OAuthStartTicketResult> {
    const parts = rawTicket.split('.');
    if (parts.length !== 2) {
      return { ok: false, error: 'Недійсний квиток ініціації OAuth2.' };
    }
    const [ticketId, bindNonce] = parts;
    if (!/^[0-9a-f]{32}$/i.test(ticketId) || !/^[0-9a-f]{48}$/i.test(bindNonce)) {
      return { ok: false, error: 'Некоректний формат квитка OAuth2.' };
    }

    const record = await stateStore.consumeOAuthStartTicketAsync(ticketId, provider);
    if (!record) {
      return { ok: false, error: 'Квиток запуску OAuth2 недійсний, прострочений або вже використаний.' };
    }

    const expectedHash = sha256Hex(`${record.initiatorUid}:${bindNonce}`);
    if (!timingSafeHexEquals(expectedHash, record.sessionHash)) {
      return { ok: false, error: 'Помилка перевірки прив’язки OAuth2-сесії.' };
    }

    return {
      ok: true,
      authUrl: record.authUrl,
      bindNonce,
    };
  }

  public async exchangeCallbackCode(
    provider: OAuthProvider,
    code: string,
    state: string,
    bindNonceFromCookie?: string,
    requestHostOrigin?: string
  ): Promise<OAuthExchangeResult> {
    const pending = await stateStore.consumeOAuthStateRecordAsync(state, provider);
    if (!pending) {
      return { ok: false, error: 'Недійсний, використаний або прострочений параметр OAuth2 state.' };
    }

    if (!bindNonceFromCookie || !/^[0-9a-f]{48}$/i.test(bindNonceFromCookie)) {
      safeLogError(`oauth/${provider}`, 'Missing OAuth session binding cookie during callback');
      return {
        ok: false,
        targetOrigin: pending.targetOrigin,
        error: 'Відсутня прив’язка OAuth-сесії браузера. Повторіть підключення з панелі NEXORA OS.',
      };
    }

    const computedHash = sha256Hex(`${pending.initiatorUid}:${bindNonceFromCookie}`);
    if (!timingSafeHexEquals(computedHash, pending.sessionHash)) {
      safeLogError(`oauth/${provider}`, 'OAuth state session binding mismatch');
      return {
        ok: false,
        targetOrigin: pending.targetOrigin,
        error: 'OAuth state не належить поточній сесії адміністратора.',
      };
    }

    const allowedRedirects = this.getAllowedRedirectUris(provider, requestHostOrigin);
    if (!allowedRedirects.includes(pending.redirectUri)) {
      safeLogError(`oauth/${provider}`, 'Stored redirect URI failed allowlist validation');
      return {
        ok: false,
        targetOrigin: pending.targetOrigin,
        error: 'Redirect URI не пройшов перевірку дозволеного списку.',
      };
    }

    const creds = this.getCredentials(provider);
    if (!creds.clientId || !creds.clientSecret) {
      return {
        ok: false,
        targetOrigin: pending.targetOrigin,
        error: `OAuth2 облікові дані для ${provider} не задані у .env / Secrets.`,
      };
    }

    if (provider === 'meta') {
      const out = await this.exchangeMetaCode(creds, pending.redirectUri, code);
      return { ...out, targetOrigin: pending.targetOrigin };
    }
    const out = await this.exchangeTikTokCode(
      creds,
      pending.redirectUri,
      code,
      pending.codeVerifier || undefined
    );
    return { ...out, targetOrigin: pending.targetOrigin };
  }

  private async exchangeMetaCode(
    creds: ProviderEnvCredentials,
    redirectUri: string,
    code: string
  ): Promise<OAuthExchangeResult> {
    try {
      const tokenParams = new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: redirectUri,
        code,
      });

      const res = await httpRequest(
        `https://graph.facebook.com/v21.0/oauth/access_token?${tokenParams.toString()}`,
        {
          method: 'GET',
          timeoutMs: 10000,
          allowedHosts: ['graph.facebook.com'],
          operation: 'oauth.meta.token',
        }
      );
      const data = (await res.json()) as {
        access_token?: string;
        expires_in?: number;
        error?: { message?: string };
      };

      if (!res.ok || !data.access_token) {
        safeLogError('oauth/meta/token-exchange', data.error?.message || `HTTP ${res.status}`);
        return {
          ok: false,
          error: redactSecrets(
            data.error?.message || 'Не вдалося обміняти код на Meta access_token.'
          ),
        };
      }

      let finalToken = data.access_token;
      let expiresIn = Number(data.expires_in || 0);

      // Спроба обміняти короткоживучий Meta токен на довгоживучий (60 днів)
      try {
        const longParams = new URLSearchParams({
          grant_type: 'fb_exchange_token',
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          fb_exchange_token: finalToken,
        });
        const longRes = await httpRequest(
          `https://graph.facebook.com/v21.0/oauth/access_token?${longParams.toString()}`,
          {
            method: 'GET',
            timeoutMs: 8000,
            allowedHosts: ['graph.facebook.com'],
            operation: 'oauth.meta.long_token',
          }
        );
        if (longRes.ok) {
          const longData = (await longRes.json()) as {
            access_token?: string;
            expires_in?: number;
          };
          if (longData.access_token) {
            finalToken = longData.access_token;
            expiresIn = Number(longData.expires_in || expiresIn);
          }
        }
      } catch {
        // Залишаємо базовий токен, якщо обмін на long-lived недоступний
      }

      const check = await verifyMetaToken(finalToken);
      if (!check.ok) {
        safeLogError('oauth/meta/verify', check.error || 'Meta token verification failed');
        return {
          ok: false,
          error: redactSecrets(
            check.error || 'Отриманий Meta токен не пройшов перевірку. Чинне підключення збережено.'
          ),
        };
      }

      const label = check.accountLabel || 'Instagram / Meta OAuth2';
      saveMetaToken(finalToken, label);

      const expiresAt =
        expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : '';
      setSetting('meta_token_expires_at', expiresAt);

      return { ok: true, accountLabel: label, expiresAt };
    } catch (err) {
      safeLogError('oauth/meta/exchange', err);
      return {
        ok: false,
        error: redactSecrets(
          err instanceof Error ? err.message : 'Помилка OAuth2 обміну коду Meta.'
        ),
      };
    }
  }

  private async exchangeTikTokCode(
    creds: ProviderEnvCredentials,
    redirectUri: string,
    code: string,
    codeVerifier?: string
  ): Promise<OAuthExchangeResult> {
    if (!codeVerifier) {
      return {
        ok: false,
        error: 'Відсутній PKCE code_verifier для TikTok OAuth2.',
      };
    }

    try {
      const body = new URLSearchParams({
        client_key: creds.clientId,
        client_secret: creds.clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      });

      const res = await httpRequest('https://open.tiktokapis.com/v2/oauth/token/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        timeoutMs: 10000,
        allowedHosts: ['open.tiktokapis.com'],
        operation: 'oauth.tiktok.token',
      });

      const data = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        open_id?: string;
        error_description?: string;
      };

      if (!res.ok || !data.access_token) {
        safeLogError('oauth/tiktok/token-exchange', data.error_description || `HTTP ${res.status}`);
        return {
          ok: false,
          error: redactSecrets(
            data.error_description || 'Не вдалося обміняти код на TikTok access_token.'
          ),
        };
      }

      const check = await verifyTikTokToken(data.access_token);
      if (!check.ok) {
        safeLogError('oauth/tiktok/verify', check.error || 'TikTok token verification failed');
        return {
          ok: false,
          error: redactSecrets(
            check.error || 'Отриманий TikTok токен не пройшов перевірку. Чинне підключення збережено.'
          ),
        };
      }

      const label =
        check.accountLabel ||
        (data.open_id ? `TikTok ${data.open_id.slice(0, 8)}` : 'TikTok OAuth2');
      saveTikTokToken(data.access_token, label, { preserveRefreshToken: true });

      if (data.refresh_token) {
        setSetting('tiktok_refresh_token_enc', encryptSecret(data.refresh_token));
      }
      const expiresAt =
        data.expires_in && data.expires_in > 0
          ? new Date(Date.now() + Number(data.expires_in) * 1000).toISOString()
          : '';
      setSetting('tiktok_token_expires_at', expiresAt);

      return { ok: true, accountLabel: label, expiresAt };
    } catch (err) {
      safeLogError('oauth/tiktok/exchange', err);
      return {
        ok: false,
        error: redactSecrets(
          err instanceof Error ? err.message : 'Помилка OAuth2 обміну коду TikTok.'
        ),
      };
    }
  }

  public hasTikTokRefreshToken(): boolean {
    return Boolean(getSetting('tiktok_refresh_token_enc'));
  }

  public async refreshTikTokAccessToken(): Promise<OAuthExchangeResult> {
    const creds = this.getCredentials('tiktok');
    if (!creds.clientId || !creds.clientSecret) {
      return {
        ok: false,
        error: 'Задайте TIKTOK_CLIENT_KEY та TIKTOK_CLIENT_SECRET у .env / Secrets для оновлення токена.',
      };
    }

    const encRefresh = getSetting('tiktok_refresh_token_enc');
    if (!encRefresh) {
      return {
        ok: false,
        error: 'Refresh token відсутній. Авторизуйте TikTok повторно через OAuth2.',
      };
    }

    let refreshToken = '';
    try {
      refreshToken = decryptSecret(encRefresh).trim();
    } catch {
      return { ok: false, error: 'Не вдалося розшифрувати збережений TikTok refresh_token.' };
    }

    try {
      const body = new URLSearchParams({
        client_key: creds.clientId,
        client_secret: creds.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      });

      const res = await httpRequest('https://open.tiktokapis.com/v2/oauth/token/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        timeoutMs: 10000,
        allowedHosts: ['open.tiktokapis.com'],
        operation: 'oauth.tiktok.refresh',
      });

      const data = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error_description?: string;
      };

      if (!res.ok || !data.access_token) {
        safeLogError('oauth/tiktok/refresh', data.error_description || `HTTP ${res.status}`);
        return {
          ok: false,
          error: redactSecrets(
            data.error_description || 'TikTok API відхилив оновлення токена. Чинне підключення збережено.'
          ),
        };
      }

      const check = await verifyTikTokToken(data.access_token);
      if (!check.ok) {
        safeLogError('oauth/tiktok/refresh-verify', check.error || 'Refreshed TikTok token verification failed');
        return {
          ok: false,
          error: redactSecrets(
            check.error || 'Оновлений TikTok токен не пройшов перевірку. Чинне підключення збережено без змін.'
          ),
        };
      }

      const label = check.accountLabel || getSetting('tiktok_account_label') || 'TikTok OAuth2';
      saveTikTokToken(data.access_token, label, { preserveRefreshToken: true });

      if (data.refresh_token) {
        setSetting('tiktok_refresh_token_enc', encryptSecret(data.refresh_token));
      }
      const expiresAt =
        data.expires_in && data.expires_in > 0
          ? new Date(Date.now() + Number(data.expires_in) * 1000).toISOString()
          : '';
      setSetting('tiktok_token_expires_at', expiresAt);

      return { ok: true, accountLabel: label, expiresAt };
    } catch (err) {
      safeLogError('oauth/tiktok/refresh', err);
      return {
        ok: false,
        error: redactSecrets(
          err instanceof Error ? err.message : 'Помилка мережі при оновленні TikTok токена.'
        ),
      };
    }
  }
}

export const socialOAuthService = new SocialOAuthService();
