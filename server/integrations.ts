import fs from 'node:fs';
import path from 'node:path';
import { httpRequest } from './httpClient.ts';
import { stateStore } from './stateStore.ts';
import {
  assertSafeOutboundUrl,
  decryptSecret,
  encryptSecret,
  maskSecret,
  redactSecrets,
} from './security.ts';

const getSetting = (key: string) => stateStore.getSetting(key);
const setSetting = (key: string, value: string) => stateStore.setSetting(key, value);
const consumeRateLimit = (key: string, maxRequests: number, windowMs: number) =>
  stateStore.consumeRateLimit(key, maxRequests, windowMs);

export interface TelegramConfig {
  token: string;
  chatId: string;
  adsChatId: string;
  adsChatVerified: boolean;
  adsVerifiedAt: string;
  adsLastError: string;
  source: 'env' | 'workspace' | 'none';
}

export interface SocialTokenConfig {
  token: string;
  accountLabel: string;
  source: 'env' | 'workspace' | 'none';
}

export function formatTelegramApiError(
  httpStatus: number,
  description: string | undefined,
  fallback: string
): string {
  const cleanDesc = redactSecrets((description || '').trim());
  if (httpStatus === 401 || /^unauthorized$/i.test(cleanDesc)) {
    return 'Telegram Bot API відхилив токен бота (401 Unauthorized). Перевірте або перевипустіть токен у @BotFather та оновіть TELEGRAM_BOT_TOKEN.';
  }
  if (/chat not found/i.test(cleanDesc)) {
    return 'Telegram Bot API: чат не знайдено (chat not found). Перевірте Chat ID або спочатку напишіть /start вашому боту.';
  }
  if (/bot was blocked/i.test(cleanDesc)) {
    return 'Telegram Bot API: бот заблокований користувачем у цьому чаті.';
  }
  return cleanDesc ? `Telegram Bot API: ${cleanDesc}` : fallback;
}

export function formatExternalProviderError(
  provider: 'Meta Graph API' | 'Instagram API' | 'TikTok API',
  httpStatus: number,
  message: string | undefined,
  fallback: string
): string {
  const cleanMsg = redactSecrets((message || '').trim());
  if (!cleanMsg) {
    return httpStatus === 401
      ? `${provider} відхилив токен доступу (401 Unauthorized).`
      : fallback;
  }
  if (cleanMsg.startsWith(provider)) {
    return cleanMsg;
  }
  if (/^unauthorized$/i.test(cleanMsg) || httpStatus === 401) {
    return `${provider} відхилив токен доступу (${httpStatus || 401}: ${cleanMsg}).`;
  }
  return `${provider}: ${cleanMsg}`;
}


export function resolveTelegramConfig(): TelegramConfig {
  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const envChat = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
  const envAdsChat = process.env.TELEGRAM_ADS_CHAT_ID?.trim() || '';

  const storedEncToken = getSetting('telegram_bot_token_enc');
  const storedChat = (getSetting('telegram_admin_chat_id') || '').trim();
  const storedAdsChat = getSetting('telegram_ads_chat_id');
  const verifiedAdsChatId = (getSetting('telegram_ads_verified_chat_id') || '').trim();
  const adsVerifiedAtRaw = (getSetting('telegram_ads_verified_at') || '').trim();
  const adsLastError = (getSetting('telegram_ads_last_error') || '').trim();

  let workspaceToken = '';
  if (storedEncToken) {
    try {
      workspaceToken = decryptSecret(storedEncToken).trim();
    } catch {
      workspaceToken = '';
    }
  }

  const token = workspaceToken || envToken;
  const chatId = storedChat || envChat;
  const adsChatId = (storedAdsChat !== null ? storedAdsChat : envAdsChat).trim();
  const adsChatVerified = Boolean(token && adsChatId && verifiedAdsChatId === adsChatId);
  const adsVerifiedAt = adsChatVerified ? adsVerifiedAtRaw : '';
  const source: 'env' | 'workspace' | 'none' = workspaceToken || storedChat
    ? 'workspace'
    : envToken
      ? 'env'
      : 'none';

  return {
    token,
    chatId,
    adsChatId,
    adsChatVerified,
    adsVerifiedAt,
    adsLastError: adsChatVerified ? '' : adsLastError,
    source,
  };
}

export function resolveMetaConfig(): SocialTokenConfig {
  const envToken = process.env.META_ACCESS_TOKEN?.trim() || '';
  const storedEnc = getSetting('meta_access_token_enc');
  const storedLabel = (getSetting('meta_account_label') || '').trim();

  let workspaceToken = '';
  if (storedEnc) {
    try {
      workspaceToken = decryptSecret(storedEnc).trim();
    } catch {
      workspaceToken = '';
    }
  }

  const token = workspaceToken || envToken;
  const source: 'env' | 'workspace' | 'none' = workspaceToken
    ? 'workspace'
    : envToken
      ? 'env'
      : 'none';

  return { token, accountLabel: storedLabel, source };
}

export function resolveTikTokConfig(): SocialTokenConfig {
  const envToken = process.env.TIKTOK_ACCESS_TOKEN?.trim() || '';
  const storedEnc = getSetting('tiktok_access_token_enc');
  const storedLabel = (getSetting('tiktok_account_label') || '').trim();

  let workspaceToken = '';
  if (storedEnc) {
    try {
      workspaceToken = decryptSecret(storedEnc).trim();
    } catch {
      workspaceToken = '';
    }
  }

  const token = workspaceToken || envToken;
  const source: 'env' | 'workspace' | 'none' = workspaceToken
    ? 'workspace'
    : envToken
      ? 'env'
      : 'none';

  return { token, accountLabel: storedLabel, source };
}

interface IgAccountInfo {
  id: string;
  username?: string;
  followers_count?: number;
  media_count?: number;
}

async function fetchDirectInstagramAccount(token: string): Promise<{
  ok: boolean;
  ig?: IgAccountInfo;
  error?: string;
}> {
  try {
    const res = await httpRequest(
      'https://graph.instagram.com/v21.0/me?fields=id,user_id,username,followers_count,media_count',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 8000,
        allowedHosts: ['graph.instagram.com'],
        operation: 'instagram.me',
      }
    );
    const data = (await res.json()) as {
      id?: string;
      user_id?: string;
      username?: string;
      followers_count?: number;
      media_count?: number;
      error?: { message?: string };
    };
    const igId = data.user_id || data.id;
    if (!res.ok || data.error || !igId) {
      return {
        ok: false,
        error: formatExternalProviderError(
          'Instagram API',
          res.status,
          data.error?.message,
          'Instagram Graph API відхилив токен.'
        ),
      };
    }
    return {
      ok: true,
      ig: {
        id: String(igId),
        username: data.username,
        followers_count: data.followers_count,
        media_count: data.media_count,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Помилка мережі при зверненні до graph.instagram.com.',
    };
  }
}

export async function verifyMetaToken(token: string): Promise<{
  ok: boolean;
  accountLabel?: string;
  error?: string;
}> {
  if (/^(IGA|IGQ)/i.test(token.trim())) {
    const direct = await fetchDirectInstagramAccount(token.trim());
    if (direct.ok && direct.ig) {
      return {
        ok: true,
        accountLabel: direct.ig.username ? `@${direct.ig.username} (Instagram API)` : `IG ${direct.ig.id}`,
      };
    }
  }

  try {
    const meRes = await httpRequest('https://graph.facebook.com/v21.0/me?fields=id,name', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: 8000,
      allowedHosts: ['graph.facebook.com'],
      operation: 'meta.me',
    });
    const meData = (await meRes.json()) as {
      id?: string;
      name?: string;
      error?: { message?: string };
    };
    if (!meRes.ok || meData.error || !meData.id) {
      const directFallback = await fetchDirectInstagramAccount(token.trim());
      if (directFallback.ok && directFallback.ig) {
        return {
          ok: true,
          accountLabel: directFallback.ig.username
            ? `@${directFallback.ig.username} (Instagram API)`
            : `IG ${directFallback.ig.id}`,
        };
      }
      return {
        ok: false,
        error: formatExternalProviderError(
          'Meta Graph API',
          meRes.status,
          meData.error?.message,
          'Meta Graph API відхилив токен доступу.'
        ),
      };
    }

    let label = meData.name || `Meta ID ${meData.id}`;
    const igResolved = await resolveInstagramBusinessAccount(token);
    if (igResolved.ig?.username) {
      label = `@${igResolved.ig.username}${igResolved.pageName ? ` (${igResolved.pageName})` : ''}`;
    } else if (igResolved.pageName) {
      label = `${label} · ${igResolved.pageName}`;
    }

    return { ok: true, accountLabel: label };
  } catch (err) {
    return {
      ok: false,
      error: redactSecrets(
        err instanceof Error ? err.message : 'Помилка мережі при зверненні до Meta Graph API.'
      ),
    };
  }
}

async function resolveInstagramBusinessAccount(token: string): Promise<{
  ig?: IgAccountInfo;
  apiHost?: 'graph.facebook.com' | 'graph.instagram.com';
  pageName?: string;
  diagnosticNote?: string;
}> {
  if (/^(IGA|IGQ)/i.test(token.trim())) {
    const direct = await fetchDirectInstagramAccount(token.trim());
    if (direct.ok && direct.ig) {
      return { ig: direct.ig, apiHost: 'graph.instagram.com' };
    }
  }
  let pageName = '';
  let pagesList: Array<{
    id?: string;
    name?: string;
    instagram_business_account?: IgAccountInfo;
  }> = [];
  let pagesError = '';

  try {
    const pagesRes = await httpRequest(
      'https://graph.facebook.com/v21.0/me/accounts?fields=id,name,instagram_business_account{id,username,followers_count,media_count}',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 8000,
        allowedHosts: ['graph.facebook.com'],
        operation: 'meta.accounts',
      }
    );
    const pagesData = (await pagesRes.json()) as {
      data?: typeof pagesList;
      error?: { message?: string };
    };
    if (pagesRes.ok && !pagesData.error) {
      pagesList = pagesData.data || [];
      const igPage = pagesList.find((p) => p.instagram_business_account?.id);
      if (igPage?.instagram_business_account?.id) {
        return {
          ig: igPage.instagram_business_account,
          pageName: igPage.name || '',
        };
      }
      pageName = pagesList[0]?.name || '';
    } else if (pagesData.error?.message) {
      pagesError = pagesData.error.message;
    }
  } catch {
    // Fall through to Page Access Token check
  }

  // Fallback for Page Access Tokens: /me IS the Facebook Page
  try {
    const mePageRes = await httpRequest(
      'https://graph.facebook.com/v21.0/me?fields=id,name,instagram_business_account{id,username,followers_count,media_count}',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 6000,
        allowedHosts: ['graph.facebook.com'],
        operation: 'meta.me_page',
      }
    );
    if (mePageRes.ok) {
      const mePageData = (await mePageRes.json()) as {
        name?: string;
        instagram_business_account?: IgAccountInfo;
      };
      if (mePageData.instagram_business_account?.id) {
        return {
          ig: mePageData.instagram_business_account,
          pageName: mePageData.name || '',
        };
      }
    }
  } catch {
    // Ignore if /me is a User node without instagram_business_account field
  }

  // Fallback for Meta System Users: assigned Instagram accounts & assigned pages
  try {
    const assignedIgRes = await httpRequest(
      'https://graph.facebook.com/v21.0/me/assigned_instagram_accounts?fields=id,username,followers_count,media_count',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 7000,
        allowedHosts: ['graph.facebook.com'],
        operation: 'meta.assigned_ig',
      }
    );
    if (assignedIgRes.ok) {
      const assignedIgData = (await assignedIgRes.json()) as {
        data?: IgAccountInfo[];
      };
      const igAcc = assignedIgData.data?.find((a) => a.id);
      if (igAcc?.id) {
        return {
          ig: igAcc,
          apiHost: 'graph.facebook.com',
        };
      }
    }
  } catch {
    // Ignore if token is not a System User or lacks assigned IG accounts
  }

  try {
    const assignedPagesRes = await httpRequest(
      'https://graph.facebook.com/v21.0/me/assigned_pages?fields=id,name,instagram_business_account{id,username,followers_count,media_count}',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 7000,
        allowedHosts: ['graph.facebook.com'],
        operation: 'meta.assigned_pages',
      }
    );
    if (assignedPagesRes.ok) {
      const assignedPagesData = (await assignedPagesRes.json()) as {
        data?: typeof pagesList;
      };
      const igPage = (assignedPagesData.data || []).find((p) => p.instagram_business_account?.id);
      if (igPage?.instagram_business_account?.id) {
        return {
          ig: igPage.instagram_business_account,
          pageName: igPage.name || '',
        };
      }
    }
  } catch {
    // Ignore if /me/assigned_pages is unsupported for this token type
  }

  // Fallback for Meta Business Portfolio pages when /me/accounts returns empty
  try {
    const bizRes = await httpRequest(
      'https://graph.facebook.com/v21.0/me/businesses?fields=id,name,owned_pages{id,name,instagram_business_account{id,username,followers_count,media_count}}',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 7000,
        allowedHosts: ['graph.facebook.com'],
        operation: 'meta.businesses',
      }
    );
    if (bizRes.ok) {
      const bizData = (await bizRes.json()) as {
        data?: Array<{
          name?: string;
          owned_pages?: {
            data?: Array<{
              id?: string;
              name?: string;
              instagram_business_account?: IgAccountInfo;
            }>;
          };
        }>;
      };
      for (const biz of bizData.data || []) {
        const pages = biz.owned_pages?.data || [];
        for (const p of pages) {
          if (p.instagram_business_account?.id) {
            return {
              ig: p.instagram_business_account,
              pageName: p.name || biz.name || '',
            };
          }
        }
        if (!pageName && pages[0]?.name) {
          pageName = pages[0].name;
          pagesList = pages;
        }
      }
    }
  } catch {
    // business_management scope may not be granted
  }

  // Inspect granted scopes if User Token returned no IG Business account
  let missingScopes: string[] = [];
  let hasBusinessManagement = true;
  try {
    const permRes = await httpRequest('https://graph.facebook.com/v21.0/me/permissions', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: 6000,
      allowedHosts: ['graph.facebook.com'],
      operation: 'meta.permissions',
    });
    if (permRes.ok) {
      const permData = (await permRes.json()) as {
        data?: Array<{ permission: string; status: string }>;
      };
      const granted = new Set(
        (permData.data || []).filter((p) => p.status === 'granted').map((p) => p.permission)
      );
      if (!granted.has('pages_show_list')) missingScopes.push('pages_show_list');
      if (!granted.has('instagram_basic')) missingScopes.push('instagram_basic');
      hasBusinessManagement = granted.has('business_management');
    }
  } catch {
    // Page tokens don't support /me/permissions
  }

  if (missingScopes.length > 0) {
    return {
      pageName,
      diagnosticNote: `Токен дійсний, але йому не видано дозволи: ${missingScopes.join(', ')}. Перегенеруйте токен у Graph API Explorer з позначеними правами pages_show_list, instagram_basic, instagram_content_publish та оберіть вашу Facebook-сторінку у вікні дозволів.`,
    };
  }
  if (pagesList.length > 0) {
    const names = pagesList.map((p) => p.name || p.id).filter(Boolean).join(', ');
    return {
      pageName,
      diagnosticNote: `Знайдено Facebook-сторінку (${names}), але до неї не прив’язано Instagram Професійний/Бізнес-акаунт (зробіть прив’язку в Налаштуваннях сторінки → Linked Accounts / Instagram).`,
    };
  }
  if (pagesError && !pagesError.includes('nonexisting field (accounts)')) {
    return { pageName, diagnosticNote: pagesError };
  }
  if (!hasBusinessManagement) {
    return {
      pageName,
      diagnosticNote:
        'Токен дійсний і галочки стоять, але /me/accounts повернув порожній список, бо Meta приховує сторінки бізнес-портфоліо без права business_management. Увімкніть business_management у Meta Developers (Use Cases → Permissions), задайте в Secrets META_OAUTH_SCOPES з business_management і перепідключіть Meta OAuth.',
    };
  }
  return {
    pageName,
    diagnosticNote:
      'Токен дійсний, але не бачить жодної Facebook-сторінки з прив’язаним Instagram Business акаунтом. Переконайтеся, що у вашого акаунта є Facebook-сторінка з повним доступом адміністратора.',
  };
}

export async function verifyTikTokToken(token: string): Promise<{
  ok: boolean;
  accountLabel?: string;
  error?: string;
}> {
  // 1. Try TikTok Open API v2 (OAuth Login Kit / Content Posting token)
  try {
    const openRes = await httpRequest(
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 8000,
        allowedHosts: ['open.tiktokapis.com'],
        operation: 'tiktok.user_info',
      }
    );
    const openData = (await openRes.json()) as {
      data?: { user?: { open_id?: string; display_name?: string } };
      error?: { code?: string; message?: string };
    };
    if (openRes.ok && openData.data?.user?.open_id) {
      return {
        ok: true,
        accountLabel: openData.data.user.display_name || `TikTok ${openData.data.user.open_id.slice(0, 8)}`,
      };
    }
  } catch {
    // Fall through to Business Marketing API check
  }

  // 2. Fallback: TikTok for Business Marketing API token
  try {
    const bizRes = await httpRequest('https://business-api.tiktok.com/open_api/v1.3/user/info/', {
      method: 'GET',
      headers: { 'Access-Token': token },
      timeoutMs: 8000,
      allowedHosts: ['business-api.tiktok.com'],
      operation: 'tiktok.biz_user_info',
    });
    const bizData = (await bizRes.json()) as {
      code?: number;
      message?: string;
      data?: { display_name?: string; email?: string; core_user_id?: string };
    };
    if (bizRes.ok && bizData.code === 0 && bizData.data) {
      return {
        ok: true,
        accountLabel:
          bizData.data.display_name ||
          bizData.data.email ||
          `TikTok Business (${bizData.data.core_user_id || 'API'})`,
      };
    }
    return {
      ok: false,
      error: formatExternalProviderError(
        'TikTok API',
        bizRes.status,
        bizData.message,
        'TikTok API відхилив токен. Перевірте права або термін дії.'
      ),
    };
  } catch (err) {
    return {
      ok: false,
      error: redactSecrets(
        err instanceof Error ? err.message : 'Помилка мережі при зверненні до TikTok API.'
      ),
    };
  }
}

export function saveMetaToken(token: string, accountLabel: string): void {
  setSetting('meta_access_token_enc', encryptSecret(token));
  setSetting('meta_account_label', accountLabel.slice(0, 140));
  setSetting('meta_token_expires_at', '');
}

export function disconnectMetaToken(): void {
  setSetting('meta_access_token_enc', '');
  setSetting('meta_account_label', '');
  setSetting('meta_token_expires_at', '');
}

export function saveTikTokToken(
  token: string,
  accountLabel: string,
  options: { preserveRefreshToken?: boolean } = {}
): void {
  setSetting('tiktok_access_token_enc', encryptSecret(token));
  setSetting('tiktok_account_label', accountLabel.slice(0, 140));
  if (!options.preserveRefreshToken) {
    setSetting('tiktok_refresh_token_enc', '');
    setSetting('tiktok_token_expires_at', '');
  }
}

export function disconnectTikTokToken(): void {
  setSetting('tiktok_access_token_enc', '');
  setSetting('tiktok_account_label', '');
  setSetting('tiktok_refresh_token_enc', '');
  setSetting('tiktok_token_expires_at', '');
}


export function getBotIdFromToken(token: string): string {
  const idx = token.indexOf(':');
  return idx > 0 ? token.slice(0, idx).trim() : '';
}

export async function verifyTelegramBot(token: string): Promise<{
  ok: boolean;
  username?: string;
  firstName?: string;
  error?: string;
}> {
  try {
    const res = await httpRequest(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`, {
      method: 'GET',
      timeoutMs: 8000,
      allowedHosts: ['api.telegram.org'],
      operation: 'telegram.verify',
    });
    const data = (await res.json()) as {
      ok?: boolean;
      result?: { username?: string; first_name?: string };
      description?: string;
    };
    if (!res.ok || !data.ok || !data.result) {
      return {
        ok: false,
        error: formatTelegramApiError(
          res.status,
          data.description,
          'Не вдалося перевірити токен Telegram Bot API.'
        ),
      };
    }
    return {
      ok: true,
      username: data.result.username || '',
      firstName: data.result.first_name || '',
    };
  } catch (err) {
    return {
      ok: false,
      error: redactSecrets(
        err instanceof Error ? err.message : 'Помилка мережі при зверненні до Telegram Bot API.'
      ),
    };
  }
}

export interface DetectedTelegramChat {
  id: string;
  title: string;
  type: string;
  username?: string;
}

export async function detectTelegramChats(overrideToken?: string): Promise<{
  ok: boolean;
  chats: DetectedTelegramChat[];
  error?: string;
}> {
  const cfg = resolveTelegramConfig();
  const token = (overrideToken || cfg.token || '').trim();
  if (!token) {
    return { ok: false, chats: [], error: 'Спочатку вкажіть або збережіть TELEGRAM_BOT_TOKEN.' };
  }

  try {
    const res = await httpRequest(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/getUpdates?limit=30`,
      {
        method: 'GET',
        timeoutMs: 8000,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.detect_chats',
      }
    );
    interface TgChat {
      id: number;
      type: string;
      title?: string;
      username?: string;
      first_name?: string;
      last_name?: string;
    }

    const data = (await res.json()) as {
      ok?: boolean;
      description?: string;
      result?: Array<{
        message?: { chat?: TgChat };
        channel_post?: { chat?: TgChat };
        my_chat_member?: { chat?: TgChat };
      }>;
    };

    if (!res.ok || !data.ok) {
      return {
        ok: false,
        chats: [],
        error: formatTelegramApiError(
          res.status,
          data.description,
          'Не вдалося отримати оновлення від Telegram Bot API.'
        ),
      };
    }

    const botId = getBotIdFromToken(token);
    const map = new Map<string, DetectedTelegramChat>();

    for (const upd of data.result || []) {
      const chat = upd.message?.chat || upd.channel_post?.chat || upd.my_chat_member?.chat;
      if (!chat || chat.id === undefined) continue;
      const idStr = String(chat.id);
      if (botId && idStr === botId) continue;

      const label =
        chat.title ||
        [chat.first_name, chat.last_name].filter(Boolean).join(' ') ||
        (chat.username ? `@${chat.username}` : `Chat ${idStr}`);

      map.set(idStr, {
        id: idStr,
        title: label,
        type: chat.type,
        username: chat.username,
      });
    }

    return { ok: true, chats: Array.from(map.values()) };
  } catch (err) {
    return {
      ok: false,
      chats: [],
      error: redactSecrets(
        err instanceof Error ? err.message : 'Помилка мережі при зверненні до Telegram Bot API.'
      ),
    };
  }
}

export async function sendTelegramMessage(
  text: string,
  overrideChatId?: string
): Promise<{ sent: boolean; messageId?: number; reason?: string }> {
  const cfg = resolveTelegramConfig();
  const targetChat = (overrideChatId || cfg.chatId || '').trim();
  if (!cfg.token) {
    return { sent: false, reason: 'TELEGRAM_BOT_TOKEN не налаштований.' };
  }
  if (!targetChat) {
    return { sent: false, reason: 'TELEGRAM_ADMIN_CHAT_ID не вказаний.' };
  }

  const botId = getBotIdFromToken(cfg.token);
  if (botId && targetChat === botId) {
    return {
      sent: false,
      reason: `Ви вказали ID самого бота (${botId}). Бот не може надсилати повідомлення сам собі. Вкажіть ваш особистий Telegram User ID або ID групи/каналу (скористайтесь кнопкою «Знайти Chat ID»).`,
    };
  }

  const rl = consumeRateLimit('tg_outbound_global', 25, 60_000);
  if (!rl.allowed) {
    return {
      sent: false,
      reason: `Перевищено ліміт відправки сповіщень Telegram. Повторіть через ${rl.retryAfterSec} с.`,
    };
  }

  try {
    const res = await httpRequest(
      `https://api.telegram.org/bot${encodeURIComponent(cfg.token)}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: targetChat,
          text: text.slice(0, 4000),
        }),
        timeoutMs: 8000,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.sendMessage',
      }
    );
    const data = (await res.json()) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
    };
    if (!res.ok || !data.ok) {
      return {
        sent: false,
        reason: formatTelegramApiError(
          res.status,
          data.description,
          'Telegram API повернув помилку.'
        ),
      };
    }
    return { sent: true, messageId: data.result?.message_id };
  } catch (err) {
    return {
      sent: false,
      reason: redactSecrets(
        err instanceof Error ? err.message : 'Помилка відправки в Telegram.'
      ),
    };
  }
}

export function saveTelegramAdsChatId(rawChatId: string): {
  ok: boolean;
  adsChatId: string;
  error?: string;
} {
  const clean = rawChatId.trim();
  if (clean) {
    const validId = /^-?\d{5,24}$/.test(clean) || /^@[a-zA-Z0-9_]{4,64}$/.test(clean);
    if (!validId) {
      return {
        ok: false,
        adsChatId: '',
        error: 'Некоректний Telegram Chat ID для рекламної групи. Приклад: -1004336110025 або @channel.',
      };
    }
    const cfg = resolveTelegramConfig();
    const botId = getBotIdFromToken(cfg.token);
    if (botId && clean === botId) {
      return {
        ok: false,
        adsChatId: '',
        error: `ID ${clean} належить самому боту. Вкажіть ID рекламної групи або каналу.`,
      };
    }
  }

  const prev = (getSetting('telegram_ads_chat_id') || '').trim();
  setSetting('telegram_ads_chat_id', clean);
  if (clean !== prev) {
    setSetting('telegram_ads_verified_chat_id', '');
    setSetting('telegram_ads_verified_at', '');
    setSetting('telegram_ads_last_error', '');
  }
  return { ok: true, adsChatId: clean };
}

export interface TelegramAdsGroupTestResult {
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
}

export async function verifyTelegramAdsGroupAccess(
  adsChatId: string,
  token: string
): Promise<{
  ok: boolean;
  chatTitle?: string;
  chatType?: string;
  botUsername?: string;
  botStatus?: string;
  canSendMessages: boolean;
  error?: string;
}> {
  if (!token) {
    return {
      ok: false,
      canSendMessages: false,
      error: 'TELEGRAM_BOT_TOKEN не налаштований.',
    };
  }
  if (!adsChatId) {
    return {
      ok: false,
      canSendMessages: false,
      error: 'Вкажіть Telegram Chat ID для рекламної групи (наприклад, -1004336110025).',
    };
  }

  const botId = getBotIdFromToken(token);
  if (botId && adsChatId === botId) {
    return {
      ok: false,
      canSendMessages: false,
      error: `ID ${adsChatId} належить самому боту. Вкажіть ID рекламної групи або каналу.`,
    };
  }

  try {
    // 1. Verify bot identity
    const meRes = await httpRequest(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`, {
      method: 'GET',
      timeoutMs: 8000,
      allowedHosts: ['api.telegram.org'],
      operation: 'telegram.ads_getMe',
    });
    const meData = (await meRes.json()) as {
      ok?: boolean;
      description?: string;
      result?: { id?: number; username?: string };
    };
    if (!meRes.ok || !meData.ok || !meData.result?.id) {
      return {
        ok: false,
        canSendMessages: false,
        error: formatTelegramApiError(
          meRes.status,
          meData.description,
          'Не вдалося перевірити токен Telegram-бота.'
        ),
      };
    }
    const botUserId = meData.result.id;
    const botUsername = meData.result.username || '';

    // 2. Verify bot access to the target group/channel
    const chatRes = await httpRequest(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/getChat?chat_id=${encodeURIComponent(adsChatId)}`,
      {
        method: 'GET',
        timeoutMs: 8000,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.ads_getChat',
      }
    );
    const chatData = (await chatRes.json()) as {
      ok?: boolean;
      description?: string;
      result?: {
        id?: number;
        title?: string;
        username?: string;
        type?: string;
        permissions?: {
          can_send_messages?: boolean;
          can_send_photos?: boolean;
          can_send_media_messages?: boolean;
        };
      };
    };
    if (!chatRes.ok || !chatData.ok || !chatData.result) {
      const baseErr = formatTelegramApiError(
        chatRes.status,
        chatData.description,
        'Бот не має доступу до рекламної групи.'
      );
      return {
        ok: false,
        botUsername,
        canSendMessages: false,
        error: `${baseErr} Переконайтеся, що бота @${botUsername || 'nexora'} додано в групу/канал ${adsChatId}.`,
      };
    }

    const chatTitle =
      chatData.result.title ||
      (chatData.result.username ? `@${chatData.result.username}` : adsChatId);
    const chatType = chatData.result.type || 'unknown';
    const defaultPerms = chatData.result.permissions;

    // 3. Verify bot membership status and posting permissions
    const memRes = await httpRequest(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/getChatMember?chat_id=${encodeURIComponent(adsChatId)}&user_id=${encodeURIComponent(String(botUserId))}`,
      {
        method: 'GET',
        timeoutMs: 8000,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.ads_getChatMember',
      }
    );
    const memData = (await memRes.json()) as {
      ok?: boolean;
      description?: string;
      result?: {
        status?: string;
        is_member?: boolean;
        can_post_messages?: boolean;
        can_send_messages?: boolean;
        can_send_photos?: boolean;
        can_send_media_messages?: boolean;
      };
    };
    if (!memRes.ok || !memData.ok || !memData.result) {
      return {
        ok: false,
        chatTitle,
        chatType,
        botUsername,
        canSendMessages: false,
        error: formatTelegramApiError(
          memRes.status,
          memData.description,
          `Не вдалося перевірити права бота у групі «${chatTitle}».`
        ),
      };
    }

    const member = memData.result;
    const botStatus = member.status || 'unknown';

    if (botStatus === 'left' || botStatus === 'kicked') {
      return {
        ok: false,
        chatTitle,
        chatType,
        botUsername,
        botStatus,
        canSendMessages: false,
        error: `Бот @${botUsername || 'bot'} не є учасником «${chatTitle}» (${botStatus}). Додайте бота в групу з правом публікації повідомлень.`,
      };
    }

    if (chatType === 'channel') {
      if (botStatus !== 'administrator' && botStatus !== 'creator') {
        return {
          ok: false,
          chatTitle,
          chatType,
          botUsername,
          botStatus,
          canSendMessages: false,
          error: `У Telegram-каналі «${chatTitle}» бот @${botUsername} повинен бути адміністратором з правом публікації.`,
        };
      }
      if (member.can_post_messages === false) {
        return {
          ok: false,
          chatTitle,
          chatType,
          botUsername,
          botStatus,
          canSendMessages: false,
          error: `У боту @${botUsername} в каналі «${chatTitle}» вимкнено право публікації повідомлень (can_post_messages).`,
        };
      }
    } else if (chatType === 'group' || chatType === 'supergroup') {
      if (botStatus === 'restricted') {
        const canSend =
          member.is_member !== false &&
          member.can_send_messages !== false &&
          member.can_send_photos !== false;
        if (!canSend) {
          return {
            ok: false,
            chatTitle,
            chatType,
            botUsername,
            botStatus,
            canSendMessages: false,
            error: `У групі «${chatTitle}» для бота @${botUsername} обмежено надсилання повідомлень або фото.`,
          };
        }
      } else if (botStatus === 'member') {
        if (defaultPerms?.can_send_messages === false || defaultPerms?.can_send_photos === false) {
          return {
            ok: false,
            chatTitle,
            chatType,
            botUsername,
            botStatus,
            canSendMessages: false,
            error: `У групі «${chatTitle}» звичайним учасникам заборонено надсилати повідомлення або фото. Зробіть @${botUsername} адміністратором.`,
          };
        }
      }
    }

    return {
      ok: true,
      chatTitle,
      chatType,
      botUsername,
      botStatus,
      canSendMessages: true,
    };
  } catch (err) {
    return {
      ok: false,
      canSendMessages: false,
      error: redactSecrets(
        err instanceof Error ? err.message : 'Помилка мережі при перевірці рекламної групи Telegram.'
      ),
    };
  }
}

export async function testTelegramAdsGroup(
  overrideAdsChatId?: string
): Promise<TelegramAdsGroupTestResult> {
  if (overrideAdsChatId !== undefined) {
    const saved = saveTelegramAdsChatId(overrideAdsChatId);
    if (!saved.ok) {
      setSetting('telegram_ads_last_error', saved.error || 'Некоректний Chat ID.');
      return {
        ok: false,
        chatId: overrideAdsChatId.trim(),
        canSendMessages: false,
        testMessageSent: false,
        error: saved.error,
      };
    }
  }

  const cfg = resolveTelegramConfig();
  const targetChatId = cfg.adsChatId;

  const access = await verifyTelegramAdsGroupAccess(targetChatId, cfg.token);
  if (!access.ok) {
    setSetting('telegram_ads_verified_chat_id', '');
    setSetting('telegram_ads_verified_at', '');
    setSetting('telegram_ads_last_error', access.error || 'Помилка перевірки доступу до групи.');
    return {
      ok: false,
      chatId: targetChatId,
      chatTitle: access.chatTitle,
      chatType: access.chatType,
      botUsername: access.botUsername,
      botStatus: access.botStatus,
      canSendMessages: false,
      testMessageSent: false,
      error: access.error,
    };
  }

  const testMsg = [
    'NEXORA DIGITAL LAB — Тест рекламної Telegram-групи',
    `Група / канал: ${access.chatTitle || targetChatId}`,
    `ID: ${targetChatId}`,
    'Доступ бота та право публікації підтверджено. Канал готовий до рекламних публікацій.',
  ].join('\n');

  const sendRes = await sendTelegramMessage(testMsg, targetChatId);
  if (!sendRes.sent) {
    const errMsg = sendRes.reason || 'Не вдалося надіслати тестове повідомлення в рекламну групу.';
    setSetting('telegram_ads_verified_chat_id', '');
    setSetting('telegram_ads_verified_at', '');
    setSetting('telegram_ads_last_error', errMsg);
    return {
      ok: false,
      chatId: targetChatId,
      chatTitle: access.chatTitle,
      chatType: access.chatType,
      botUsername: access.botUsername,
      botStatus: access.botStatus,
      canSendMessages: false,
      testMessageSent: false,
      error: errMsg,
    };
  }

  const verifiedAt = new Date().toISOString();
  setSetting('telegram_ads_verified_chat_id', targetChatId);
  setSetting('telegram_ads_verified_at', verifiedAt);
  setSetting('telegram_ads_last_error', '');

  return {
    ok: true,
    chatId: targetChatId,
    chatTitle: access.chatTitle,
    chatType: access.chatType,
    botUsername: access.botUsername,
    botStatus: access.botStatus,
    canSendMessages: true,
    testMessageSent: true,
    messageId: sendRes.messageId,
    verifiedAt,
  };
}

export function resolveLocalAssetFilePath(assetPath: string): string | null {
  const cleanName = path.basename(assetPath.split('?')[0].split('#')[0]).trim();
  if (!cleanName || !/^[a-zA-Z0-9_.-]+\.(jpg|jpeg|png)$/i.test(cleanName)) {
    return null;
  }
  const candidates = [
    path.resolve(process.cwd(), 'src/assets/images', cleanName),
    path.resolve(process.cwd(), 'dist/src/assets/images', cleanName),
  ];
  for (const full of candidates) {
    if (fs.existsSync(full)) {
      return full;
    }
  }
  return null;
}

export async function sendTelegramPhotoFile(
  assetPath: string,
  caption: string,
  overrideChatId?: string
): Promise<{ sent: boolean; reason?: string }> {
  const cfg = resolveTelegramConfig();
  const targetChat = (overrideChatId || cfg.chatId || '').trim();
  if (!cfg.token) {
    return { sent: false, reason: 'TELEGRAM_BOT_TOKEN не налаштований.' };
  }
  if (!targetChat) {
    return { sent: false, reason: 'TELEGRAM_ADMIN_CHAT_ID не вказаний.' };
  }
  const botId = getBotIdFromToken(cfg.token);
  if (botId && targetChat === botId) {
    return {
      sent: false,
      reason: `Ви вказали ID самого бота (${botId}). Бот не може надсилати повідомлення сам собі.`,
    };
  }
  const filePath = resolveLocalAssetFilePath(assetPath);
  if (!filePath) {
    return sendTelegramMessage(caption, overrideChatId);
  }

  const rl = consumeRateLimit('tg_outbound_global', 25, 60_000);
  if (!rl.allowed) {
    return {
      sent: false,
      reason: `Перевищено ліміт відправки сповіщень Telegram. Повторіть через ${rl.retryAfterSec} с.`,
    };
  }

  try {
    const fileBuf = fs.readFileSync(filePath);
    const form = new FormData();
    form.append('chat_id', targetChat);
    form.append('caption', caption.slice(0, 1024));
    form.append('photo', new Blob([fileBuf], { type: 'image/jpeg' }), path.basename(filePath));

    const res = await httpRequest(
      `https://api.telegram.org/bot${encodeURIComponent(cfg.token)}/sendPhoto`,
      {
        method: 'POST',
        body: form,
        timeoutMs: 15000,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.sendPhotoFile',
      }
    );
    const data = (await res.json()) as { ok?: boolean; description?: string };
    if (!res.ok || !data.ok) {
      return {
        sent: false,
        reason: formatTelegramApiError(
          res.status,
          data.description,
          'Telegram sendPhoto повернув помилку.'
        ),
      };
    }
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      reason: redactSecrets(
        err instanceof Error ? err.message : 'Помилка відправки фото в Telegram.'
      ),
    };
  }
}

export async function sendTelegramPhotoBuffer(
  imageDataUrl: string,
  caption: string,
  overrideChatId?: string
): Promise<{ sent: boolean; reason?: string }> {
  const cfg = resolveTelegramConfig();
  const targetChat = (overrideChatId || cfg.chatId || '').trim();
  if (!cfg.token) {
    return { sent: false, reason: 'TELEGRAM_BOT_TOKEN не налаштований.' };
  }
  if (!targetChat) {
    return { sent: false, reason: 'TELEGRAM_ADMIN_CHAT_ID не вказаний.' };
  }
  const botId = getBotIdFromToken(cfg.token);
  if (botId && targetChat === botId) {
    return {
      sent: false,
      reason: `Ви вказали ID самого бота (${botId}). Бот не може надсилати повідомлення сам собі.`,
    };
  }

  const raw = imageDataUrl.trim();
  const match = raw.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match || match[2].length < 100 || match[2].length > 3_500_000) {
    return { sent: false, reason: 'Некоректний або завеликий файл банера.' };
  }
  const mime = match[1].toLowerCase() === 'png' ? 'image/png' : 'image/jpeg';
  const ext = mime === 'image/png' ? 'png' : 'jpg';
  const fileBuf = Buffer.from(match[2], 'base64');

  const rl = consumeRateLimit('tg_outbound_global', 25, 60_000);
  if (!rl.allowed) {
    return {
      sent: false,
      reason: `Перевищено ліміт відправки сповіщень Telegram. Повторіть через ${rl.retryAfterSec} с.`,
    };
  }

  try {
    const form = new FormData();
    form.append('chat_id', targetChat);
    if (caption.trim()) {
      form.append('caption', caption.trim().slice(0, 1024));
    }
    form.append('photo', new Blob([fileBuf], { type: mime }), `nexora-offer-banner.${ext}`);

    const res = await httpRequest(
      `https://api.telegram.org/bot${encodeURIComponent(cfg.token)}/sendPhoto`,
      {
        method: 'POST',
        body: form,
        timeoutMs: 15000,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.sendPhotoBuffer',
      }
    );
    const data = (await res.json()) as { ok?: boolean; description?: string };
    if (!res.ok || !data.ok) {
      return {
        sent: false,
        reason: formatTelegramApiError(
          res.status,
          data.description,
          'Telegram sendPhoto повернув помилку.'
        ),
      };
    }
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      reason: redactSecrets(
        err instanceof Error ? err.message : 'Помилка відправки фото в Telegram.'
      ),
    };
  }
}

export function resolveImgbbApiKey(): { key: string; source: 'env' | 'workspace' | 'none' } {
  const envKey = process.env.IMGBB_API_KEY?.trim() || '';
  const storedEnc = getSetting('imgbb_api_key_enc');
  let workspaceKey = '';
  if (storedEnc) {
    try {
      workspaceKey = decryptSecret(storedEnc).trim();
    } catch {
      workspaceKey = '';
    }
  }
  if (workspaceKey) return { key: workspaceKey, source: 'workspace' };
  if (envKey) return { key: envKey, source: 'env' };
  return { key: '', source: 'none' };
}

export function saveImgbbApiKey(key: string): void {
  const clean = key.trim();
  setSetting('imgbb_api_key_enc', clean ? encryptSecret(clean) : '');
}

export function getBillboardCdnCache(): Record<string, string> {
  try {
    const raw = getSetting('billboard_cdn_cache');
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function setBillboardCdnCache(cache: Record<string, string>): void {
  setSetting('billboard_cdn_cache', JSON.stringify(cache));
}

export async function resolveOrUploadPublicBannerUrl(assetPath: string): Promise<{
  ok: boolean;
  url?: string;
  cached?: boolean;
  error?: string;
}> {
  const normalizedKey = `/src/assets/images/${path.basename(assetPath.split('?')[0])}`;
  const cache = getBillboardCdnCache();
  if (cache[normalizedKey] && /^https:\/\//i.test(cache[normalizedKey])) {
    return { ok: true, url: cache[normalizedKey], cached: true };
  }

  const filePath = resolveLocalAssetFilePath(normalizedKey);
  if (!filePath) {
    return { ok: false, error: `Локальний банер не знайдено: ${normalizedKey}` };
  }

  const imgbb = resolveImgbbApiKey();
  if (!imgbb.key) {
    return {
      ok: false,
      error:
        'Для автопублікації фото в Instagram додайте безкоштовний ImgBB API Key у панелі «Автоматизований Білборд» (або IMGBB_API_KEY у Secrets), щоб сервер сам завантажив банери в CDN.',
    };
  }

  try {
    const base64Image = fs.readFileSync(filePath).toString('base64');
    const form = new FormData();
    form.append('key', imgbb.key);
    form.append('image', base64Image);
    form.append('name', path.basename(filePath, path.extname(filePath)));

    const res = await httpRequest('https://api.imgbb.com/1/upload', {
      method: 'POST',
      body: form,
      timeoutMs: 20000,
      allowedHosts: ['api.imgbb.com'],
      operation: 'imgbb.upload_file',
    });
    const data = (await res.json()) as {
      success?: boolean;
      data?: { url?: string; image?: { url?: string } };
      error?: { message?: string };
    };
    const publicUrl = data.data?.image?.url || data.data?.url || '';
    if (!res.ok || !data.success || !/^https:\/\//i.test(publicUrl)) {
      return {
        ok: false,
        error: data.error?.message || 'ImgBB API відхилив завантаження банера (перевірте ключ).',
      };
    }

    cache[normalizedKey] = publicUrl;
    setBillboardCdnCache(cache);
    return { ok: true, url: publicUrl, cached: false };
  } catch (err) {
    return {
      ok: false,
      error: redactSecrets(
        err instanceof Error ? err.message : 'Помилка автозавантаження банера на ImgBB.'
      ),
    };
  }
}

export async function uploadBase64BannerToImgbb(
  dataUrlOrBase64: string,
  fileName = 'nexora-banner'
): Promise<{ ok: boolean; url?: string; error?: string }> {
  const imgbb = resolveImgbbApiKey();
  if (!imgbb.key) {
    return {
      ok: false,
      error:
        'Щоб завантажити згенерований банер у хмарний CDN і підставити в пост, додайте безкоштовний ImgBB API Key у панелі «Автоматизований Білборд» (або використайте кнопку завантаження JPG/PNG на пристрій).',
    };
  }

  const raw = dataUrlOrBase64.trim();
  const match = raw.match(/^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i);
  const base64Payload = match ? match[1] : /^[A-Za-z0-9+/=]+$/.test(raw) ? raw : '';
  if (!base64Payload || base64Payload.length < 100 || base64Payload.length > 4_000_000) {
    return {
      ok: false,
      error: 'Некоректний або завеликий файл зображення (допустимо PNG/JPG до 3 МБ).',
    };
  }

  const cleanName = fileName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'nexora-banner';

  try {
    const form = new FormData();
    form.append('key', imgbb.key);
    form.append('image', base64Payload);
    form.append('name', cleanName);

    const res = await httpRequest('https://api.imgbb.com/1/upload', {
      method: 'POST',
      body: form,
      timeoutMs: 20000,
      allowedHosts: ['api.imgbb.com'],
      operation: 'imgbb.upload_base64',
    });
    const data = (await res.json()) as {
      success?: boolean;
      data?: { url?: string; image?: { url?: string } };
      error?: { message?: string };
    };
    const publicUrl = data.data?.image?.url || data.data?.url || '';
    if (!res.ok || !data.success || !/^https:\/\//i.test(publicUrl)) {
      return {
        ok: false,
        error: data.error?.message || 'ImgBB API відхилив завантаження банера.',
      };
    }
    return { ok: true, url: publicUrl };
  } catch (err) {
    return {
      ok: false,
      error: redactSecrets(
        err instanceof Error ? err.message : 'Помилка завантаження банера на ImgBB.'
      ),
    };
  }
}

export function getIntegrationsStatus() {
  const tg = resolveTelegramConfig();
  const meta = resolveMetaConfig();
  const tiktok = resolveTikTokConfig();
  const geminiReady = Boolean((process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim());
  const metaOAuthReady = Boolean(
    process.env.META_APP_ID?.trim() && process.env.META_APP_SECRET?.trim()
  );
  const tiktokOAuthReady = Boolean(
    process.env.TIKTOK_CLIENT_KEY?.trim() && process.env.TIKTOK_CLIENT_SECRET?.trim()
  );

  return {
    gemini: {
      connected: geminiReady,
      provider: 'Google Gemini API',
      model: 'gemini-4-hydrogen',
    },
    telegram: {
      connected: Boolean(tg.token),
      hasChatId: Boolean(tg.chatId),
      adsChatId: tg.adsChatId,
      hasAdsChatId: Boolean(tg.adsChatId),
      adsChatVerified: tg.adsChatVerified,
      adsVerifiedAt: tg.adsVerifiedAt,
      adsLastError: tg.adsLastError,
      source: tg.source,
      maskedToken: tg.token ? maskSecret(tg.token) : '',
      chatId: tg.chatId,
    },
    instagram: {
      connected: Boolean(meta.token),
      oauthConfigured: metaOAuthReady,
      source: meta.source,
      maskedToken: meta.token ? maskSecret(meta.token) : '',
      accountLabel: meta.accountLabel,
      expiresAt: getSetting('meta_token_expires_at') || '',
      mode: meta.token ? 'Meta Graph & Marketing API' : 'Meta OAuth або Access Token',
      note: 'Офіційна інтеграція Instagram / Meta Ads через Graph & Marketing API.',
    },
    tiktok: {
      connected: Boolean(tiktok.token),
      oauthConfigured: tiktokOAuthReady,
      hasRefreshToken: Boolean(getSetting('tiktok_refresh_token_enc')),
      source: tiktok.source,
      maskedToken: tiktok.token ? maskSecret(tiktok.token) : '',
      accountLabel: tiktok.accountLabel,
      expiresAt: getSetting('tiktok_token_expires_at') || '',
      mode: tiktok.token ? 'TikTok Content & Business API' : 'TikTok OAuth або Access Token',
      note: 'Офіційна авторизація, публікація та аналітика через TikTok API.',
    },
  };
}

export interface SocialMediaPostInsight {
  id: string;
  caption: string;
  mediaType: string;
  likes: number;
  comments: number;
  views?: number;
  shares?: number;
  timestamp: string;
}

export interface SocialMarketingAnalytics {
  meta: {
    connected: boolean;
    accountLabel: string;
    igUsername: string;
    followersCount: number | null;
    mediaCount: number | null;
    adAccountName: string;
    adSpend30d: number | null;
    adImpressions30d: number | null;
    adClicks30d: number | null;
    adCurrency: string;
    recentMedia: SocialMediaPostInsight[];
    note: string;
  };
  tiktok: {
    connected: boolean;
    accountLabel: string;
    displayName: string;
    followersCount: number | null;
    likesCount: number | null;
    videoCount: number | null;
    recentVideos: SocialMediaPostInsight[];
    note: string;
  };
}

export async function fetchSocialMarketingAnalytics(): Promise<SocialMarketingAnalytics> {
  const metaCfg = resolveMetaConfig();
  const tiktokCfg = resolveTikTokConfig();

  const metaResult: SocialMarketingAnalytics['meta'] = {
    connected: Boolean(metaCfg.token),
    accountLabel: metaCfg.accountLabel,
    igUsername: '',
    followersCount: null,
    mediaCount: null,
    adAccountName: '',
    adSpend30d: null,
    adImpressions30d: null,
    adClicks30d: null,
    adCurrency: 'USD',
    recentMedia: [],
    note: metaCfg.token
      ? 'Підключено. Очікування відповіді Meta Graph API.'
      : 'Підключіть Meta OAuth або Access Token для завантаження живої аналітики Instagram.',
  };

  if (metaCfg.token) {
    try {
      const igResolved = await resolveInstagramBusinessAccount(metaCfg.token);
      const ig = igResolved.ig;
      const graphHost = igResolved.apiHost || 'graph.facebook.com';
      if (ig?.id) {
        metaResult.igUsername = ig.username ? `@${ig.username}` : igResolved.pageName || '';
        metaResult.followersCount =
          typeof ig.followers_count === 'number' ? ig.followers_count : null;
        metaResult.mediaCount = typeof ig.media_count === 'number' ? ig.media_count : null;
        metaResult.note =
          graphHost === 'graph.instagram.com'
            ? 'Дані синхронізовано напряму через Instagram API.'
            : 'Дані синхронізовано з Instagram Business Account.';

        const mediaPath = graphHost === 'graph.instagram.com' ? 'me' : encodeURIComponent(ig.id);
        const mediaRes = await httpRequest(
          `https://${graphHost}/v21.0/${mediaPath}/media?fields=id,caption,like_count,comments_count,timestamp,media_type&limit=5`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${metaCfg.token}` },
            timeoutMs: 8000,
            allowedHosts: ['graph.facebook.com', 'graph.instagram.com'],
            operation: 'meta.analytics_media',
          }
        );
        if (mediaRes.ok) {
          const mediaData = (await mediaRes.json()) as {
            data?: Array<{
              id: string;
              caption?: string;
              like_count?: number;
              comments_count?: number;
              timestamp?: string;
              media_type?: string;
            }>;
          };
          metaResult.recentMedia = (mediaData.data || []).map((m) => ({
            id: m.id,
            caption: (m.caption || 'Публікація Instagram').slice(0, 140),
            mediaType: m.media_type || 'POST',
            likes: Number(m.like_count || 0),
            comments: Number(m.comments_count || 0),
            timestamp: m.timestamp || '',
          }));
        }
      } else {
        metaResult.note =
          igResolved.diagnosticNote ||
          'Токен дійсний, але Instagram Business акаунт не прив’язано до Facebook-сторінки (потрібні права instagram_basic, pages_show_list).';
      }

      // Optional Ads insights if using Facebook Graph API with ads_read
      if (graphHost === 'graph.facebook.com') {
        const adsRes = await httpRequest(
          'https://graph.facebook.com/v21.0/me/adaccounts?fields=id,name,currency,insights.date_preset(last_30d){impressions,clicks,spend}&limit=2',
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${metaCfg.token}` },
            timeoutMs: 7000,
            allowedHosts: ['graph.facebook.com'],
            operation: 'meta.analytics_ads',
          }
        );
        if (adsRes.ok) {
          const adsData = (await adsRes.json()) as {
            data?: Array<{
              name?: string;
              currency?: string;
              insights?: { data?: Array<{ impressions?: string; clicks?: string; spend?: string }> };
            }>;
          };
          const acc = adsData.data?.[0];
          if (acc) {
            metaResult.adAccountName = acc.name || '';
            metaResult.adCurrency = acc.currency || 'USD';
            const ins = acc.insights?.data?.[0];
            if (ins) {
              metaResult.adImpressions30d = Number(ins.impressions || 0);
              metaResult.adClicks30d = Number(ins.clicks || 0);
              metaResult.adSpend30d = Number(ins.spend || 0);
            }
          }
        }
      }
    } catch (err) {
      metaResult.note =
        err instanceof Error ? err.message : 'Помилка запиту аналітики до Meta Graph API.';
    }
  }

  const tiktokResult: SocialMarketingAnalytics['tiktok'] = {
    connected: Boolean(tiktokCfg.token),
    accountLabel: tiktokCfg.accountLabel,
    displayName: '',
    followersCount: null,
    likesCount: null,
    videoCount: null,
    recentVideos: [],
    note: tiktokCfg.token
      ? 'Підключено. Очікування відповіді TikTok API.'
      : 'Підключіть TikTok OAuth або Access Token для завантаження живої аналітики.',
  };

  if (tiktokCfg.token) {
    try {
      const userRes = await httpRequest(
        'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,follower_count,likes_count,video_count',
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${tiktokCfg.token}` },
          timeoutMs: 8000,
          allowedHosts: ['open.tiktokapis.com'],
          operation: 'tiktok.analytics_user',
        }
      );
      const userData = (await userRes.json()) as {
        data?: {
          user?: {
            open_id?: string;
            display_name?: string;
            follower_count?: number;
            likes_count?: number;
            video_count?: number;
          };
        };
        error?: { message?: string };
      };

      if (userRes.ok && userData.data?.user) {
        const u = userData.data.user;
        tiktokResult.displayName = u.display_name || tiktokCfg.accountLabel || 'TikTok Account';
        tiktokResult.followersCount =
          typeof u.follower_count === 'number' ? u.follower_count : null;
        tiktokResult.likesCount = typeof u.likes_count === 'number' ? u.likes_count : null;
        tiktokResult.videoCount = typeof u.video_count === 'number' ? u.video_count : null;
        tiktokResult.note = 'Дані синхронізовано з TikTok API.';

        const videosRes = await httpRequest(
          'https://open.tiktokapis.com/v2/video/list/?fields=id,title,create_time,view_count,like_count,comment_count,share_count',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${tiktokCfg.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ max_count: 5 }),
            timeoutMs: 8000,
            allowedHosts: ['open.tiktokapis.com'],
            operation: 'tiktok.analytics_videos',
          }
        );
        if (videosRes.ok) {
          const videosData = (await videosRes.json()) as {
            data?: {
              videos?: Array<{
                id: string;
                title?: string;
                create_time?: number;
                view_count?: number;
                like_count?: number;
                comment_count?: number;
                share_count?: number;
              }>;
            };
          };
          tiktokResult.recentVideos = (videosData.data?.videos || []).map((v) => ({
            id: v.id,
            caption: (v.title || 'TikTok відео').slice(0, 140),
            mediaType: 'VIDEO',
            views: Number(v.view_count || 0),
            likes: Number(v.like_count || 0),
            comments: Number(v.comment_count || 0),
            shares: Number(v.share_count || 0),
            timestamp: v.create_time ? new Date(v.create_time * 1000).toISOString() : '',
          }));
        }
      } else {
        tiktokResult.note =
          userData.error?.message ||
          'Токен TikTok збережено (для детальної статистики відео потрібні права user.info.stats та video.list).';
      }
    } catch (err) {
      tiktokResult.note =
        err instanceof Error ? err.message : 'Помилка запиту аналітики до TikTok API.';
    }
  }

  return { meta: metaResult, tiktok: tiktokResult };
}

export async function sendBannerToTelegramTarget(input: {
  target: 'admin' | 'ads_group';
  imageDataUrl: string;
  caption: string;
}): Promise<{ ok: boolean; message?: string; error?: string }> {
  const tgCfg = resolveTelegramConfig();
  if (!tgCfg.token) {
    return {
      ok: false,
      error: 'Telegram-бота не підключено. Налаштуйте TELEGRAM_BOT_TOKEN у розділі «Реклама та інтеграції».',
    };
  }

  if (input.target === 'ads_group') {
    if (!tgCfg.adsChatId) {
      return {
        ok: false,
        error: 'Не вказано Chat ID рекламної групи Telegram. Налаштуйте його у Marketing Hub.',
      };
    }
    if (!tgCfg.adsChatVerified) {
      return {
        ok: false,
        error:
          tgCfg.adsLastError ||
          'Рекламну групу Telegram не підтверджено. Виконайте «Тест рекламної групи» у Marketing Hub.',
      };
    }
    const res = await sendTelegramPhotoBuffer(input.imageDataUrl, input.caption, tgCfg.adsChatId);
    if (!res.sent) {
      return { ok: false, error: res.reason || 'Не вдалося надіслати банер у рекламну групу Telegram.' };
    }
    return {
      ok: true,
      message: `Банер із текстом успішно опубліковано в рекламну групу Telegram (${tgCfg.adsChatId}).`,
    };
  }

  if (!tgCfg.chatId) {
    return {
      ok: false,
      error: 'Не вказано ваш особистий TELEGRAM_ADMIN_CHAT_ID у налаштуваннях Telegram.',
    };
  }
  const res = await sendTelegramPhotoBuffer(input.imageDataUrl, input.caption, tgCfg.chatId);
  if (!res.sent) {
    return { ok: false, error: res.reason || 'Не вдалося надіслати банер у ваш Telegram.' };
  }
  return {
    ok: true,
    message: 'Готовий банер і підпис надіслано вам у Telegram — можете одразу пересилати клієнтам або в канали.',
  };
}

export async function publishSocialPost(input: {
  platform: 'Instagram' | 'TikTok' | 'Telegram';
  caption: string;
  mediaUrl?: string;
  imageDataUrl?: string;
  privacyLevel?: 'SELF_ONLY' | 'PUBLIC_TO_EVERYONE';
}): Promise<{ ok: boolean; remoteId?: string; message?: string; error?: string }> {
  const caption = input.caption.trim();
  let mediaUrl = (input.mediaUrl || '').trim();
  const imageDataUrl = (input.imageDataUrl || '').trim();

  if (!caption) {
    return { ok: false, error: 'Текст публікації не може бути порожнім.' };
  }

  if (input.platform === 'Telegram') {
    const tgCfg = resolveTelegramConfig();
    if (!tgCfg.token) {
      return {
        ok: false,
        error: 'Telegram-бота не підключено. Налаштуйте TELEGRAM_BOT_TOKEN у розділі «Реклама та інтеграції».',
      };
    }
    if (!tgCfg.adsChatId) {
      return {
        ok: false,
        error: 'Не вказано Chat ID рекламної групи Telegram для публікації.',
      };
    }
    if (!tgCfg.adsChatVerified) {
      return {
        ok: false,
        error:
          tgCfg.adsLastError ||
          'Рекламну групу Telegram не підтверджено. Спочатку виконайте «Тест рекламної групи» у панелі Автопілоту білборду.',
      };
    }

    const botId = getBotIdFromToken(tgCfg.token);
    if (botId && tgCfg.adsChatId === botId) {
      return {
        ok: false,
        error: `ID ${tgCfg.adsChatId} належить самому боту. Вкажіть ID рекламної групи або каналу.`,
      };
    }

    if (imageDataUrl.startsWith('data:image/')) {
      const bufRes = await sendTelegramPhotoBuffer(imageDataUrl, caption, tgCfg.adsChatId);
      if (!bufRes.sent) {
        return {
          ok: false,
          error: bufRes.reason || 'Не вдалося надіслати банер у рекламну групу Telegram.',
        };
      }
      return {
        ok: true,
        message: `Банер із підписом успішно опубліковано в рекламній групі Telegram (${tgCfg.adsChatId}).`,
      };
    }

    if (!mediaUrl) {
      const textRes = await sendTelegramMessage(caption, tgCfg.adsChatId);
      if (!textRes.sent) {
        return {
          ok: false,
          error: textRes.reason || 'Не вдалося надіслати публікацію в рекламну групу Telegram.',
        };
      }
      return {
        ok: true,
        remoteId: textRes.messageId ? String(textRes.messageId) : '',
        message: `Публікацію успішно надіслано в рекламну групу Telegram (${tgCfg.adsChatId}).`,
      };
    }

    const localAssetMatch = mediaUrl.match(
      /(\/src\/assets\/images\/[a-zA-Z0-9_.-]+\.(?:jpg|jpeg|png))/i
    );
    if (localAssetMatch) {
      const photoRes = await sendTelegramPhotoFile(localAssetMatch[1], caption, tgCfg.adsChatId);
      if (!photoRes.sent) {
        return {
          ok: false,
          error: photoRes.reason || 'Не вдалося надіслати банер у рекламну групу Telegram.',
        };
      }
      return {
        ok: true,
        message: `Банер із підписом успішно опубліковано в рекламній групі Telegram (${tgCfg.adsChatId}).`,
      };
    }

    try {
      await assertSafeOutboundUrl(mediaUrl, { httpsOnly: true });
    } catch {
      return {
        ok: false,
        error:
          'Для фото в Telegram вкажіть публічне HTTPS-посилання на зображення, локальний банер або залиште поле медіа порожнім для текстового посту.',
      };
    }

    const rl = consumeRateLimit('tg_outbound_global', 25, 60_000);
    if (!rl.allowed) {
      return {
        ok: false,
        error: `Перевищено ліміт відправки сповіщень Telegram. Повторіть через ${rl.retryAfterSec} с.`,
      };
    }

    try {
      const res = await httpRequest(
        `https://api.telegram.org/bot${encodeURIComponent(tgCfg.token)}/sendPhoto`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: tgCfg.adsChatId,
            photo: mediaUrl,
            caption: caption.slice(0, 1024),
          }),
          timeoutMs: 12000,
          allowedHosts: ['api.telegram.org'],
          operation: 'telegram.publish_photo',
        }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        description?: string;
        result?: { message_id?: number };
      };
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: formatTelegramApiError(
            res.status,
            data.description,
            'Telegram API відхилив публікацію фото в рекламну групу.'
          ),
        };
      }
      return {
        ok: true,
        remoteId: data.result?.message_id ? String(data.result.message_id) : '',
        message: `Банер успішно опубліковано в рекламній групі Telegram (${tgCfg.adsChatId}).`,
      };
    } catch (err) {
      return {
        ok: false,
        error: redactSecrets(
          err instanceof Error ? err.message : 'Помилка мережі при публікації в Telegram.'
        ),
      };
    }
  }

  // Автоматично перетворюємо локальний шлях банера (/src/assets/images/*.jpg) на публічний CDN URL
  if (input.platform === 'Instagram') {
    const localAssetMatch = mediaUrl.match(/(\/src\/assets\/images\/[a-zA-Z0-9_.-]+\.(?:jpg|jpeg|png))/i);
    if (localAssetMatch) {
      const resolved = await resolveOrUploadPublicBannerUrl(localAssetMatch[1]);
      if (!resolved.ok || !resolved.url) {
        return {
          ok: false,
          error: resolved.error || 'Не вдалося отримати публічний CDN URL для локального банера.',
        };
      }
      mediaUrl = resolved.url;
    }
  }

  if (input.platform === 'TikTok') {
    const cleanMediaPath = mediaUrl.split('?')[0].split('#')[0];
    if (/^https:\/\//i.test(mediaUrl) && /\.(jpe?g|png|webp|gif|bmp|svg)$/i.test(cleanMediaPath)) {
      return {
        ok: false,
        error:
          'TikTok Content Posting API приймає лише відеофайли (.mp4 / .mov) за публічним HTTPS-посиланням і не публікує статичні зображення (.jpg / .png). Для фотобанерів оберіть Instagram або Telegram.',
      };
    }
  }

  try {
    await assertSafeOutboundUrl(mediaUrl, {
      httpsOnly: input.platform === 'TikTok',
    });
  } catch {
    return {
      ok: false,
      error:
        input.platform === 'Instagram'
          ? 'Для публікації через Instagram Graph API вкажіть публічне HTTPS-посилання на зображення (внутрішні та приватні IP/URL заблоковано).'
          : 'Для публікації через TikTok Content Posting API вкажіть публічне HTTPS-посилання на відео (.mp4).',
    };
  }

  if (input.platform === 'Instagram') {
    const metaCfg = resolveMetaConfig();
    if (!metaCfg.token) {
      return { ok: false, error: 'Instagram / Meta токен не підключено.' };
    }

    try {
      const igResolved = await resolveInstagramBusinessAccount(metaCfg.token);
      const igId = igResolved.ig?.id;
      const graphHost = igResolved.apiHost || 'graph.facebook.com';

      if (!igId) {
        return {
          ok: false,
          error:
            igResolved.diagnosticNote ||
            'Не знайдено прив’язаного Instagram Business акаунту для цього токена.',
        };
      }

      const isVideo = /\.(mp4|mov)(\?|$)/i.test(mediaUrl);

      if (/ais-dev-|localhost|127\.0\.0\.1/i.test(mediaUrl)) {
        return {
          ok: false,
          error:
            'Локальне або dev-посилання (ais-dev-...) закрите авторизацією, тому сервери Instagram не можуть скачати фото. Завантажте JPG кнопкою «Завантажити JPG» під креативом, закиньте його на ImgBB або Cloudinary та вставте прямий лінк на .jpg.',
        };
      }

      // SSRF-захищена pre-flight перевірка з валідацією редіректів і DNS
      try {
        const probeRes = await httpRequest(mediaUrl, {
          method: 'GET',
          headers: { Range: 'bytes=0-0' },
          maxRedirects: 3,
          timeoutMs: 5000,
          httpsOnly: false,
          operation: 'instagram.media_probe',
        });
        const ct = (probeRes.headers.get('content-type') || '').toLowerCase();
        try {
          await probeRes.body?.cancel();
        } catch {
          // ignore stream cancel errors
        }
        if (!probeRes.ok) {
          return {
            ok: false,
            error: `Медіа-посилання повернуло HTTP ${probeRes.status}. Сервери Instagram повинні мати публічний доступ (HTTP 200) до файлу .jpg без входу та паролів.`,
          };
        }
        if (ct.includes('text/html')) {
          return {
            ok: false,
            error:
              'За цим посиланням відкривається HTML-сторінка (сторінка перегляду або входу), а не сам файл зображення. Скопіюйте саме пряме посилання («Direct link»), яке віддає image/jpeg (.jpg).',
          };
        }
        if (!isVideo && ct.startsWith('image/') && !ct.includes('jpeg') && !ct.includes('jpg')) {
          return {
            ok: false,
            error: `Instagram Graph API підтримує для фото лише формат JPEG (.jpg/.jpeg), а це посилання віддає «${ct}». Завантажте банер кнопкою «Завантажити JPG» (він вже у форматі JPEG).`,
          };
        }
      } catch (probeErr) {
        if (probeErr instanceof Error && /SSRF|Заборонен|приватних/i.test(probeErr.message)) {
          return { ok: false, error: probeErr.message };
        }
        // Якщо сервер хостингу не підтримує Range/швидкий probe, продовжуємо виклик до Meta API
      }

      const containerPayload = isVideo
        ? { media_type: 'REELS', video_url: mediaUrl, caption: caption.slice(0, 2200) }
        : { image_url: mediaUrl, caption: caption.slice(0, 2200) };

      const createRes = await httpRequest(
        `https://${graphHost}/v21.0/${encodeURIComponent(igId)}/media`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${metaCfg.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(containerPayload),
          timeoutMs: 12000,
          allowedHosts: ['graph.facebook.com', 'graph.instagram.com'],
          operation: 'instagram.create_media',
        }
      );
      const createData = (await createRes.json()) as {
        id?: string;
        error?: { message?: string };
      };
      if (!createRes.ok || !createData.id) {
        const rawErr = createData.error?.message || '';
        if (/image format is not supported/i.test(rawErr)) {
          return {
            ok: false,
            error:
              'Instagram API відхилив зображення («The image format is not supported»): URL має вести напряму на публічний .jpg (JPEG) файл без HTML-сторінки, редіректів на логін або форматів PNG/WebP.',
          };
        }
        return {
          ok: false,
          error:
            rawErr ||
            'Instagram API не створив медіа-контейнер (перевірте права instagram_content_publish і URL медіа).',
        };
      }

      const publishRes = await httpRequest(
        `https://${graphHost}/v21.0/${encodeURIComponent(igId)}/media_publish`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${metaCfg.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ creation_id: createData.id }),
          timeoutMs: 12000,
          allowedHosts: ['graph.facebook.com', 'graph.instagram.com'],
          operation: 'instagram.publish_media',
        }
      );
      const publishData = (await publishRes.json()) as {
        id?: string;
        error?: { message?: string };
      };
      if (!publishRes.ok || !publishData.id) {
        return {
          ok: false,
          error: publishData.error?.message || 'Не вдалося опублікувати медіа-контейнер Instagram.',
        };
      }

      return {
        ok: true,
        remoteId: publishData.id,
        message: `Публікацію успішно відправлено в Instagram (ID: ${publishData.id}).`,
      };
    } catch (err) {
      return {
        ok: false,
        error: redactSecrets(
          err instanceof Error ? err.message : 'Помилка мережі при публікації в Instagram.'
        ),
      };
    }
  }

  // TikTok Content Posting API (PULL_FROM_URL)
  const tiktokCfg = resolveTikTokConfig();
  if (!tiktokCfg.token) {
    return { ok: false, error: 'TikTok токен не підключено.' };
  }

  try {
    const res = await httpRequest('https://open.tiktokapis.com/v2/post/publish/video/init/', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tiktokCfg.token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        post_info: {
          title: caption.slice(0, 150),
          privacy_level: input.privacyLevel || 'SELF_ONLY',
        },
        source_info: {
          source: 'PULL_FROM_URL',
          video_url: mediaUrl,
        },
      }),
      timeoutMs: 12000,
      allowedHosts: ['open.tiktokapis.com'],
      operation: 'tiktok.publish_video',
    });

    const data = (await res.json()) as {
      data?: { publish_id?: string };
      error?: { code?: string; message?: string };
    };
    if (!res.ok || (data.error?.code && data.error.code !== 'ok')) {
      return {
        ok: false,
        error:
          data.error?.message ||
          'TikTok API відхилив публікацію (перевірте scope video.publish і верифікацію домену URL).',
      };
    }

    return {
      ok: true,
      remoteId: data.data?.publish_id || '',
      message: `Відео передано на публікацію в TikTok${data.data?.publish_id ? ` (publish_id: ${data.data.publish_id})` : ''}.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: redactSecrets(
        err instanceof Error ? err.message : 'Помилка мережі при публікації в TikTok.'
      ),
    };
  }
}


