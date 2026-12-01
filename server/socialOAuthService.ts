import crypto from 'node:crypto';
import { getSetting, setSetting } from './db.ts';
import { decryptSecret, encryptSecret } from './security.ts';
import {
  saveMetaToken,
  saveTikTokToken,
  verifyMetaToken,
  verifyTikTokToken,
} from './integrations.ts';

export type OAuthProvider = 'meta' | 'tiktok';

interface PendingOAuthState {
  provider: OAuthProvider;
  redirectUri: string;
  codeVerifier?: string;
  expiresAt: number;
}

interface ProviderEnvCredentials {
  clientId: string;
  clientSecret: string;
  redirectOverride: string;
}

export interface OAuthAuthorizationResult {
  ok: boolean;
  url?: string;
  redirectUri?: string;
  error?: string;
}

export interface OAuthExchangeResult {
  ok: boolean;
  accountLabel?: string;
  expiresAt?: string;
  error?: string;
}

/**
 * Сервісний клас для обробки OAuth2 потоків Meta (Instagram) та TikTok.
 * Усі client_id / client_secret зчитуються виключно зі змінних середовища (.env / Secrets) на сервері.
 */
export class SocialOAuthService {
  private readonly pendingStates = new Map<string, PendingOAuthState>();
  private readonly stateTtlMs = 10 * 60 * 1000;

  private pruneExpiredStates(): void {
    const now = Date.now();
    for (const [key, entry] of this.pendingStates.entries()) {
      if (entry.expiresAt < now) {
        this.pendingStates.delete(key);
      }
    }
  }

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

  public getAppBaseUrl(fallbackOrigin?: string): string {
    const envUrl = process.env.APP_URL?.trim();
    if (envUrl && /^https?:\/\//i.test(envUrl)) {
      return envUrl.replace(/\/+$/, '');
    }
    if (fallbackOrigin && /^https?:\/\//i.test(fallbackOrigin)) {
      return fallbackOrigin.replace(/\/+$/, '');
    }
    return `http://localhost:${Number(process.env.PORT) || 3000}`;
  }

  public getRedirectUri(provider: OAuthProvider, fallbackOrigin?: string): string {
    const creds = this.getCredentials(provider);
    if (creds.redirectOverride && /^https?:\/\//i.test(creds.redirectOverride)) {
      return creds.redirectOverride.replace(/\/+$/, '');
    }
    const baseUrl = this.getAppBaseUrl(fallbackOrigin);
    return provider === 'meta'
      ? `${baseUrl}/auth/meta/callback`
      : `${baseUrl}/auth/tiktok/callback`;
  }

  public buildAuthorizationUrl(
    provider: OAuthProvider,
    fallbackOrigin?: string
  ): OAuthAuthorizationResult {
    const creds = this.getCredentials(provider);
    const redirectUri = this.getRedirectUri(provider, fallbackOrigin);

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
        error: `Для OAuth2-підключення ${provider === 'meta' ? 'Meta (Instagram)' : 'TikTok'} не вистачає змінної: ${missing.join(' та ')} у .env / Secrets (Redirect URI: ${redirectUri}). Або використовуйте готовий Access Token.`,
      };
    }

    this.pruneExpiredStates();
    const state = crypto.randomBytes(24).toString('hex');

    if (provider === 'meta') {
      this.pendingStates.set(state, {
        provider: 'meta',
        redirectUri,
        expiresAt: Date.now() + this.stateTtlMs,
      });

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

      return {
        ok: true,
        redirectUri,
        url: `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`,
      };
    }

    // TikTok OAuth2 з обов’язковим PKCE (S256)
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    this.pendingStates.set(state, {
      provider: 'tiktok',
      redirectUri,
      codeVerifier,
      expiresAt: Date.now() + this.stateTtlMs,
    });

    const params = new URLSearchParams({
      client_key: creds.clientId,
      response_type: 'code',
      scope: 'user.info.basic,video.list,video.publish',
      redirect_uri: redirectUri,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    return {
      ok: true,
      redirectUri,
      url: `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`,
    };
  }

  public async exchangeCallbackCode(
    provider: OAuthProvider,
    code: string,
    state: string
  ): Promise<OAuthExchangeResult> {
    this.pruneExpiredStates();
    const pending = this.pendingStates.get(state);
    if (!pending || pending.provider !== provider) {
      return { ok: false, error: 'Недійсний або прострочений параметр OAuth2 state.' };
    }
    this.pendingStates.delete(state);

    const creds = this.getCredentials(provider);
    if (!creds.clientId || !creds.clientSecret) {
      return { ok: false, error: `OAuth2 облікові дані для ${provider} не задані у .env / Secrets.` };
    }

    if (provider === 'meta') {
      return this.exchangeMetaCode(creds, pending.redirectUri, code);
    }
    return this.exchangeTikTokCode(creds, pending.redirectUri, code, pending.codeVerifier);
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

      const res = await fetch(
        `https://graph.facebook.com/v21.0/oauth/access_token?${tokenParams.toString()}`,
        { method: 'GET', signal: AbortSignal.timeout(10000) }
      );
      const data = (await res.json()) as {
        access_token?: string;
        expires_in?: number;
        error?: { message?: string };
      };

      if (!res.ok || !data.access_token) {
        return {
          ok: false,
          error: data.error?.message || 'Не вдалося обміняти код на Meta access_token.',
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
        const longRes = await fetch(
          `https://graph.facebook.com/v21.0/oauth/access_token?${longParams.toString()}`,
          { method: 'GET', signal: AbortSignal.timeout(8000) }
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
      const label = check.accountLabel || 'Instagram / Meta OAuth2';
      saveMetaToken(finalToken, label);

      const expiresAt =
        expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : '';
      setSetting('meta_token_expires_at', expiresAt);

      return { ok: true, accountLabel: label, expiresAt };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Помилка OAuth2 обміну коду Meta.',
      };
    }
  }

  private async exchangeTikTokCode(
    creds: ProviderEnvCredentials,
    redirectUri: string,
    code: string,
    codeVerifier?: string
  ): Promise<OAuthExchangeResult> {
    try {
      const body = new URLSearchParams({
        client_key: creds.clientId,
        client_secret: creds.clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
      });

      const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(10000),
      });

      const data = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        open_id?: string;
        error_description?: string;
      };

      if (!res.ok || !data.access_token) {
        return {
          ok: false,
          error: data.error_description || 'Не вдалося обміняти код на TikTok access_token.',
        };
      }

      const check = await verifyTikTokToken(data.access_token);
      const label =
        check.accountLabel ||
        (data.open_id ? `TikTok ${data.open_id.slice(0, 8)}` : 'TikTok OAuth2');
      saveTikTokToken(data.access_token, label);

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
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Помилка OAuth2 обміну коду TikTok.',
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

      const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(10000),
      });

      const data = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error_description?: string;
      };

      if (!res.ok || !data.access_token) {
        return {
          ok: false,
          error: data.error_description || 'TikTok API відхилив оновлення токена.',
        };
      }

      const check = await verifyTikTokToken(data.access_token);
      const label = check.accountLabel || getSetting('tiktok_account_label') || 'TikTok OAuth2';
      saveTikTokToken(data.access_token, label);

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
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Помилка мережі при оновленні TikTok токена.',
      };
    }
  }
}

export const socialOAuthService = new SocialOAuthService();
