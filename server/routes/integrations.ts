import { Router, type Request, type Response } from 'express';
import {
  getBillboardAutopilotStatus,
  runBillboardCycle,
  syncBillboardCreativesToCdn,
  updateBillboardAutopilotConfig,
} from '../billboardAutopilot.ts';
import { encryptSecret } from '../security.ts';
import {
  detectTelegramChats,
  disconnectMetaToken,
  disconnectTikTokToken,
  fetchSocialMarketingAnalytics,
  getBotIdFromToken,
  getIntegrationsStatus,
  publishSocialPost,
  resolveMetaConfig,
  resolveTelegramConfig,
  resolveTikTokConfig,
  saveMetaToken,
  saveTelegramAdsChatId,
  saveTikTokToken,
  sendBannerToTelegramTarget,
  sendTelegramMessage,
  testTelegramAdsGroup,
  uploadBase64BannerToImgbb,
  verifyMetaToken,
  verifyTelegramBot,
  verifyTikTokToken,
} from '../integrations.ts';
import { socialOAuthService } from '../socialOAuthService.ts';
import { stateStore } from '../stateStore.ts';
import { getRequestHostOrigin, sanitizeText } from './utils.ts';

export function createIntegrationsRouter(): Router {
  const router = Router();

  router.get(['/api/integrations', '/api/integrations/status'], (_req: Request, res: Response) => {
    res.json(getIntegrationsStatus());
  });

  router.post('/api/integrations/telegram', async (req: Request, res: Response) => {
    const token = sanitizeText(req.body?.bot_token, 200);
    const hasPersonalChatId = typeof req.body?.chat_id === 'string';
    const chatId = hasPersonalChatId ? sanitizeText(req.body?.chat_id, 64) : '';
    const hasAdsChatId = typeof req.body?.ads_chat_id === 'string';
    const adsChatId = hasAdsChatId ? sanitizeText(req.body?.ads_chat_id, 64) : '';

    if (token) {
      const check = await verifyTelegramBot(token);
      if (!check.ok) {
        res.status(400).json({
          error: check.error || 'Невалідний Telegram Bot Token.',
          externalProvider: 'telegram',
        });
        return;
      }
      await stateStore.setSettingAsync('telegram_bot_token_enc', encryptSecret(token));
    }

    const activeToken = token || resolveTelegramConfig().token;
    const botId = getBotIdFromToken(activeToken);
    if (chatId) {
      if (botId && chatId === botId) {
        res.status(400).json({
          error: `ID ${chatId} належить самому боту. Вкажіть ваш особистий Telegram ID або ID групи/каналу.`,
          externalProvider: 'telegram',
        });
        return;
      }
      await stateStore.setSettingAsync('telegram_admin_chat_id', chatId);
    }

    if (hasAdsChatId) {
      const adsSaved = saveTelegramAdsChatId(adsChatId);
      if (!adsSaved.ok) {
        res.status(400).json({
          error: adsSaved.error || 'Некоректний Telegram Chat ID для рекламної групи.',
          externalProvider: 'telegram',
        });
        return;
      }
    }

    await stateStore.flushPendingWrites();
    res.json({ ok: true, status: getIntegrationsStatus() });
  });

  router.post('/api/integrations/telegram/test-ads-group', async (req: Request, res: Response) => {
    const rawAdsChatId =
      typeof req.body?.ads_chat_id === 'string'
        ? sanitizeText(req.body.ads_chat_id, 64)
        : undefined;
    const result = await testTelegramAdsGroup(rawAdsChatId);
    const status = getIntegrationsStatus();
    if (!result.ok) {
      res.status(400).json({
        error: result.error || 'Не вдалося підтвердити рекламну Telegram-групу.',
        externalProvider: 'telegram',
        result,
        status,
      });
      return;
    }
    res.json({ ok: true, result, status });
  });

  router.post('/api/integrations/telegram/detect-chats', async (req: Request, res: Response) => {
    const token = sanitizeText(req.body?.bot_token, 200);
    const result = await detectTelegramChats(token || undefined);
    if (!result.ok) {
      res.status(400).json({
        error: result.error || 'Не вдалося знайти чати.',
        externalProvider: 'telegram',
      });
      return;
    }
    res.json({ chats: result.chats });
  });

  router.post('/api/integrations/telegram/test', async (_req: Request, res: Response) => {
    const result = await sendTelegramMessage(
      'NEXORA DIGITAL LAB: тестове сповіщення інтеграції Telegram успішно надіслано.'
    );
    if (!result.sent) {
      res.status(400).json({
        error: result.reason || 'Не вдалося надіслати сповіщення.',
        externalProvider: 'telegram',
      });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/api/integrations/telegram/notify', async (req: Request, res: Response) => {
    const text = sanitizeText(req.body?.text, 3000);
    if (!text) {
      res.status(400).json({ sent: false, reason: 'Порожній текст сповіщення.' });
      return;
    }
    const result = await sendTelegramMessage(text);
    res.json(result);
  });

  router.post('/api/integrations/telegram/send-banner', async (req: Request, res: Response) => {
    const target = req.body?.target === 'ads_group' ? 'ads_group' : 'admin';
    const imageDataUrl =
      typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl.trim() : '';
    const caption = sanitizeText(req.body?.caption, 1024);

    if (!imageDataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'Не передано згенероване зображення банера.' });
      return;
    }
    const result = await sendBannerToTelegramTarget({ target, imageDataUrl, caption });
    if (!result.ok) {
      res.status(400).json({
        error: result.error || 'Не вдалося надіслати банер у Telegram.',
        externalProvider: 'telegram',
      });
      return;
    }
    res.json(result);
  });

  router.get('/api/integrations/meta/oauth-url', async (req: Request, res: Response) => {
    const requestedOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const result = await socialOAuthService.buildAuthorizationUrlAsync('meta', {
      initiatorUid: req.adminUser?.uid || '',
      requestedOrigin,
      requestHostOrigin: getRequestHostOrigin(req),
    });
    if (!result.ok || !result.url) {
      res.status(400).json({
        error: result.error || 'Не вдалося сформувати Meta OAuth2 URL.',
        externalProvider: 'meta',
      });
      return;
    }
    res.json({ url: result.url, redirectUri: result.redirectUri, targetOrigin: result.targetOrigin });
  });

  router.post('/api/integrations/instagram', async (req: Request, res: Response) => {
    const accessToken = sanitizeText(req.body?.access_token, 800);
    if (!accessToken) {
      res.status(400).json({
        error: 'Вставте дійсний Meta / Instagram Access Token.',
        externalProvider: 'meta',
      });
      return;
    }
    const check = await verifyMetaToken(accessToken);
    if (!check.ok) {
      res.status(400).json({
        error: check.error || 'Невалідний токен Meta Graph API.',
        externalProvider: 'meta',
      });
      return;
    }
    saveMetaToken(accessToken, check.accountLabel || 'Instagram / Meta API');
    await stateStore.flushPendingWrites();
    res.json({ ok: true, accountLabel: check.accountLabel, status: getIntegrationsStatus() });
  });

  router.post('/api/integrations/instagram/test', async (_req: Request, res: Response) => {
    const cfg = resolveMetaConfig();
    if (!cfg.token) {
      res.status(400).json({
        error: 'Instagram / Meta токен ще не підключено.',
        externalProvider: 'meta',
      });
      return;
    }
    const check = await verifyMetaToken(cfg.token);
    if (!check.ok) {
      res.status(400).json({
        error: check.error || 'Помилка перевірки Meta токена.',
        externalProvider: 'meta',
      });
      return;
    }
    if (check.accountLabel) {
      await stateStore.setSettingAsync('meta_account_label', check.accountLabel.slice(0, 140));
    }
    res.json({ ok: true, accountLabel: check.accountLabel });
  });

  router.delete('/api/integrations/instagram', async (_req: Request, res: Response) => {
    disconnectMetaToken();
    await stateStore.flushPendingWrites();
    res.json({ ok: true, status: getIntegrationsStatus() });
  });

  router.get('/api/integrations/tiktok/oauth-url', async (req: Request, res: Response) => {
    const requestedOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const result = await socialOAuthService.buildAuthorizationUrlAsync('tiktok', {
      initiatorUid: req.adminUser?.uid || '',
      requestedOrigin,
      requestHostOrigin: getRequestHostOrigin(req),
    });
    if (!result.ok || !result.url) {
      res.status(400).json({
        error: result.error || 'Не вдалося сформувати TikTok OAuth2 URL.',
        externalProvider: 'tiktok',
      });
      return;
    }
    res.json({ url: result.url, redirectUri: result.redirectUri, targetOrigin: result.targetOrigin });
  });

  router.post('/api/integrations/tiktok/refresh', async (_req: Request, res: Response) => {
    const result = await socialOAuthService.refreshTikTokAccessToken();
    await stateStore.flushPendingWrites();
    if (!result.ok) {
      res.status(400).json({
        error: result.error || 'Не вдалося оновити TikTok токен.',
        externalProvider: 'tiktok',
      });
      return;
    }
    res.json({
      ok: true,
      accountLabel: result.accountLabel,
      expiresAt: result.expiresAt,
      status: getIntegrationsStatus(),
    });
  });

  router.post('/api/integrations/tiktok', async (req: Request, res: Response) => {
    const accessToken = sanitizeText(req.body?.access_token, 800);
    if (!accessToken) {
      res.status(400).json({
        error: 'Вставте дійсний TikTok Access Token.',
        externalProvider: 'tiktok',
      });
      return;
    }
    const check = await verifyTikTokToken(accessToken);
    if (!check.ok) {
      res.status(400).json({
        error: check.error || 'Невалідний токен TikTok API.',
        externalProvider: 'tiktok',
      });
      return;
    }
    saveTikTokToken(accessToken, check.accountLabel || 'TikTok API');
    await stateStore.flushPendingWrites();
    res.json({ ok: true, accountLabel: check.accountLabel, status: getIntegrationsStatus() });
  });

  router.post('/api/integrations/tiktok/test', async (_req: Request, res: Response) => {
    const cfg = resolveTikTokConfig();
    if (!cfg.token) {
      res.status(400).json({
        error: 'TikTok токен ще не підключено.',
        externalProvider: 'tiktok',
      });
      return;
    }
    const check = await verifyTikTokToken(cfg.token);
    if (!check.ok) {
      res.status(400).json({
        error: check.error || 'Помилка перевірки TikTok токена.',
        externalProvider: 'tiktok',
      });
      return;
    }
    if (check.accountLabel) {
      await stateStore.setSettingAsync('tiktok_account_label', check.accountLabel.slice(0, 140));
    }
    res.json({ ok: true, accountLabel: check.accountLabel });
  });

  router.delete('/api/integrations/tiktok', async (_req: Request, res: Response) => {
    disconnectTikTokToken();
    await stateStore.flushPendingWrites();
    res.json({ ok: true, status: getIntegrationsStatus() });
  });

  router.get('/api/integrations/marketing-analytics', async (_req: Request, res: Response) => {
    const analytics = await fetchSocialMarketingAnalytics();
    res.json(analytics);
  });

  router.post('/api/integrations/marketing/publish', async (req: Request, res: Response) => {
    const rawPlatform = sanitizeText(req.body?.platform, 40);
    const platform =
      rawPlatform === 'TikTok'
        ? 'TikTok'
        : rawPlatform === 'Instagram'
          ? 'Instagram'
          : rawPlatform === 'Telegram'
            ? 'Telegram'
            : null;
    if (!platform) {
      res.status(400).json({ error: 'Оберіть платформу Instagram, TikTok або Telegram.' });
      return;
    }
    const caption = sanitizeText(req.body?.caption, 2500);
    const mediaUrl = sanitizeText(req.body?.mediaUrl, 1000);
    const imageDataUrl =
      typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl.trim() : '';
    const rawPrivacy = sanitizeText(req.body?.privacyLevel, 40);
    const privacyLevel = rawPrivacy === 'PUBLIC_TO_EVERYONE' ? 'PUBLIC_TO_EVERYONE' : 'SELF_ONLY';

    const result = await publishSocialPost({
      platform,
      caption,
      mediaUrl,
      imageDataUrl,
      privacyLevel,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не вдалося опублікувати пост.' });
      return;
    }
    res.json(result);
  });

  router.post('/api/integrations/imgbb/upload-base64', async (req: Request, res: Response) => {
    const imageDataUrl =
      typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl.trim() : '';
    const fileName = sanitizeText(req.body?.fileName, 60) || 'nexora-banner';
    if (!imageDataUrl) {
      res.status(400).json({ error: 'Не передано зображення для завантаження в CDN.' });
      return;
    }
    const uploaded = await uploadBase64BannerToImgbb(imageDataUrl, fileName);
    if (!uploaded.ok) {
      res.status(400).json({ error: uploaded.error || 'Не вдалося завантажити банер в ImgBB CDN.' });
      return;
    }
    res.json({ ok: true, url: uploaded.url });
  });

  router.get('/api/billboard/autopilot', (_req: Request, res: Response) => {
    res.json(getBillboardAutopilotStatus());
  });

  router.post('/api/billboard/autopilot/config', async (req: Request, res: Response) => {
    const body = req.body || {};
    const rawLandingUrl =
      typeof body.landingUrl === 'string' ? sanitizeText(body.landingUrl, 400) : undefined;
    try {
      const status = updateBillboardAutopilotConfig({
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        intervalMinutes:
          typeof body.intervalMinutes === 'number' ? body.intervalMinutes : undefined,
        channels:
          body.channels && typeof body.channels === 'object'
            ? {
                telegram:
                  typeof body.channels.telegram === 'boolean' ? body.channels.telegram : undefined,
                instagram:
                  typeof body.channels.instagram === 'boolean' ? body.channels.instagram : undefined,
              }
            : undefined,
        useAiGeneration:
          typeof body.useAiGeneration === 'boolean' ? body.useAiGeneration : undefined,
        landingUrl: rawLandingUrl,
        imgbbApiKey: sanitizeText(body.imgbbApiKey, 160),
      });
      await stateStore.flushPendingWrites();
      res.json(status);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Не вдалося оновити налаштування автопілоту.',
        status: getBillboardAutopilotStatus(),
      });
    }
  });

  router.post('/api/billboard/autopilot/sync-media', async (_req: Request, res: Response) => {
    const syncRes = await syncBillboardCreativesToCdn();
    await stateStore.flushPendingWrites();
    if (!syncRes.ok) {
      res.status(400).json({
        error: syncRes.error || 'Не вдалося автозавантажити банери.',
        ...syncRes,
        status: getBillboardAutopilotStatus(),
      });
      return;
    }
    res.json({
      ...syncRes,
      status: getBillboardAutopilotStatus(),
    });
  });

  router.post(['/api/billboard/autopilot/run-now', '/api/billboard/run'], async (_req: Request, res: Response) => {
    const result = await runBillboardCycle('manual');
    await stateStore.flushPendingWrites();
    res.json(result);
  });

  return router;
}
