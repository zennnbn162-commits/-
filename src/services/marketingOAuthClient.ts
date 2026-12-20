import { apiRequest } from '../lib/api';
import type {
  BillboardAutopilotStatus,
  BillboardRunLog,
  IntegrationsStatus,
  SocialMarketingAnalytics,
} from '../types';

export type SocialOAuthProvider = 'meta' | 'tiktok';
export type SocialApiProvider = 'instagram' | 'tiktok';

export interface OAuthCallbackEvent {
  provider: SocialApiProvider;
  message?: string;
}

export interface PublishSocialPostPayload {
  platform: 'Instagram' | 'TikTok' | 'Telegram';
  caption: string;
  mediaUrl: string;
  imageDataUrl?: string;
  privacyLevel?: 'SELF_ONLY' | 'PUBLIC_TO_EVERYONE';
}

/**
 * Клієнтський сервісний клас для MarketingHub, що інкапсулює OAuth2-потоки Meta та TikTok,
 * керування токенами доступу, оновлення токенів, збір аналітики, автопілот білборду та публікацію постів.
 */
export class MarketingOAuthClientService {
  private activeOAuthPopup: Window | null = null;
  private expectedOAuthOrigin: string | null = null;

  public async getIntegrationsStatus(token: string): Promise<IntegrationsStatus> {
    return apiRequest<IntegrationsStatus>('/api/integrations', { token });
  }

  public async getMarketingAnalytics(token: string): Promise<SocialMarketingAnalytics> {
    return apiRequest<SocialMarketingAnalytics>('/api/integrations/marketing-analytics', { token });
  }

  public async getBillboardStatus(token: string): Promise<BillboardAutopilotStatus> {
    return apiRequest<BillboardAutopilotStatus>('/api/billboard/autopilot', { token });
  }

  public async updateBillboardConfig(
    patch: {
      enabled?: boolean;
      intervalMinutes?: number;
      channels?: { telegram?: boolean; instagram?: boolean };
      useAiGeneration?: boolean;
      landingUrl?: string;
      imgbbApiKey?: string;
    },
    token: string
  ): Promise<BillboardAutopilotStatus> {
    return apiRequest<BillboardAutopilotStatus>('/api/billboard/autopilot/config', {
      method: 'POST',
      token,
      body: patch,
    });
  }

  public async syncBillboardMedia(token: string): Promise<{
    ok: boolean;
    synced: number;
    total: number;
    status: BillboardAutopilotStatus;
  }> {
    return apiRequest<{
      ok: boolean;
      synced: number;
      total: number;
      status: BillboardAutopilotStatus;
    }>('/api/billboard/autopilot/sync-media', {
      method: 'POST',
      token,
    });
  }

  public async runBillboardNow(token: string): Promise<{
    ok: boolean;
    log: BillboardRunLog;
    status: BillboardAutopilotStatus;
  }> {
    return apiRequest<{
      ok: boolean;
      log: BillboardRunLog;
      status: BillboardAutopilotStatus;
    }>('/api/billboard/autopilot/run-now', {
      method: 'POST',
      token,
    });
  }

  public async saveTelegramAdsChatId(
    adsChatId: string,
    token: string
  ): Promise<{ ok: boolean; status: IntegrationsStatus }> {
    return apiRequest<{ ok: boolean; status: IntegrationsStatus }>('/api/integrations/telegram', {
      method: 'POST',
      token,
      body: { ads_chat_id: adsChatId },
    });
  }

  public async testTelegramAdsGroup(
    adsChatId: string | undefined,
    token: string
  ): Promise<{
    ok: boolean;
    result: {
      ok: boolean;
      chatId: string;
      chatTitle?: string;
      chatType?: string;
      botUsername?: string;
      botStatus?: string;
      canSendMessages: boolean;
      testMessageSent: boolean;
      messageId?: number;
      verifiedAt?: string;
      error?: string;
    };
    status: IntegrationsStatus;
  }> {
    return apiRequest('/api/integrations/telegram/test-ads-group', {
      method: 'POST',
      token,
      body: adsChatId !== undefined ? { ads_chat_id: adsChatId } : {},
    });
  }

  public async startOAuth2Popup(
    provider: SocialOAuthProvider,
    token: string
  ): Promise<{ redirectToProvider: boolean }> {
    const endpoint =
      provider === 'meta'
        ? '/api/integrations/meta/oauth-url'
        : '/api/integrations/tiktok/oauth-url';
    const { url, targetOrigin } = await apiRequest<{ url: string; targetOrigin?: string }>(
      endpoint,
      { token }
    );

    let normalizedExpectedOrigin: string | null = null;
    if (typeof targetOrigin === 'string' && targetOrigin) {
      try {
        const parsedOrigin = new URL(targetOrigin);
        if (parsedOrigin.protocol === 'https:' || parsedOrigin.protocol === 'http:') {
          normalizedExpectedOrigin = parsedOrigin.origin;
        }
      } catch {
        normalizedExpectedOrigin = null;
      }
    }
    this.expectedOAuthOrigin = normalizedExpectedOrigin || window.location.origin;

    const popup = window.open(url, `${provider}_oauth2_popup`, 'width=620,height=720');
    if (!popup) {
      this.activeOAuthPopup = null;
      this.expectedOAuthOrigin = null;
      throw new Error(
        'Браузер заблокував спливаюче вікно OAuth2. Дозвольте pop-up для цього сайту або вставте Access Token нижче.'
      );
    }
    this.activeOAuthPopup = popup;
    return { redirectToProvider: true };
  }

  public subscribeOAuth2Messages(
    onSuccess: (event: OAuthCallbackEvent) => void,
    onError: (message: string) => void
  ): () => void {
    const handler = (event: MessageEvent) => {
      const origin = event.origin || '';
      const allowedOrigins = new Set<string>([window.location.origin]);
      if (this.expectedOAuthOrigin) {
        allowedOrigins.add(this.expectedOAuthOrigin);
      }
      if (!origin || !allowedOrigins.has(origin)) {
        return;
      }

      if (!event.source || !this.activeOAuthPopup || event.source !== this.activeOAuthPopup) {
        return;
      }

      const data = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return;
      }
      const record = data as Record<string, unknown>;
      if (record.type !== 'OAUTH_AUTH_SUCCESS' && record.type !== 'OAUTH_AUTH_ERROR') {
        return;
      }

      const rawProvider = record.provider;
      if (rawProvider !== 'instagram' && rawProvider !== 'tiktok') {
        return;
      }

      const cleanMessage =
        typeof record.message === 'string' ? record.message.trim().slice(0, 300) : undefined;

      this.activeOAuthPopup = null;

      if (record.type === 'OAUTH_AUTH_SUCCESS') {
        onSuccess({
          provider: rawProvider,
          message: cleanMessage,
        });
      } else {
        onError(cleanMessage || 'Помилка OAuth2-авторизації.');
      }
    };

    window.addEventListener('message', handler);
    return () => {
      window.removeEventListener('message', handler);
      this.activeOAuthPopup = null;
      this.expectedOAuthOrigin = null;
    };
  }

  public async connectWithAccessToken(
    provider: SocialApiProvider,
    accessToken: string,
    token: string
  ): Promise<{ ok: boolean; accountLabel?: string }> {
    return apiRequest<{ ok: boolean; accountLabel?: string }>(`/api/integrations/${provider}`, {
      method: 'POST',
      token,
      body: { access_token: accessToken },
    });
  }

  public async testConnection(
    provider: SocialApiProvider,
    token: string
  ): Promise<{ ok: boolean; accountLabel?: string }> {
    return apiRequest<{ ok: boolean; accountLabel?: string }>(
      `/api/integrations/${provider}/test`,
      {
        method: 'POST',
        token,
      }
    );
  }

  public async refreshTikTokToken(
    token: string
  ): Promise<{ ok: boolean; accountLabel?: string; expiresAt?: string }> {
    return apiRequest<{ ok: boolean; accountLabel?: string; expiresAt?: string }>(
      '/api/integrations/tiktok/refresh',
      {
        method: 'POST',
        token,
      }
    );
  }

  public async disconnect(provider: SocialApiProvider, token: string): Promise<void> {
    await apiRequest(`/api/integrations/${provider}`, {
      method: 'DELETE',
      token,
    });
  }

  public async publishPost(
    payload: PublishSocialPostPayload,
    token: string
  ): Promise<{ ok: boolean; remoteId?: string; message?: string }> {
    return apiRequest<{ ok: boolean; remoteId?: string; message?: string }>(
      '/api/integrations/marketing/publish',
      {
        method: 'POST',
        token,
        body: payload,
      }
    );
  }

  public async uploadBannerBase64ToImgbb(
    imageDataUrl: string,
    fileName: string,
    token: string
  ): Promise<{ ok: boolean; url: string }> {
    return apiRequest<{ ok: boolean; url: string }>('/api/integrations/imgbb/upload-base64', {
      method: 'POST',
      token,
      body: { imageDataUrl, fileName },
    });
  }

  public async sendBannerToTelegram(
    payload: {
      target: 'admin' | 'ads_group';
      imageDataUrl: string;
      caption: string;
    },
    token: string
  ): Promise<{ ok: boolean; message?: string }> {
    return apiRequest<{ ok: boolean; message?: string }>('/api/integrations/telegram/send-banner', {
      method: 'POST',
      token,
      body: payload,
    });
  }
}

export const marketingOAuthClient = new MarketingOAuthClientService();

