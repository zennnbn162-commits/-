import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type Request } from 'express';
import helmet from 'helmet';
import { createServer as createViteServer } from 'vite';
import {
  consumeRateLimit,
  nowIso,
  registerDeduplication,
  setSetting,
} from './server/db.ts';
import {
  createRequireAuthMiddleware,
  encryptSecret,
  normalizeClientIp,
  parseCookies,
  redactSecrets,
  safeLogError,
  verifyOptionalAppCheck,
  type FirebaseTokenVerifierLike,
} from './server/security.ts';
import {
  generateBannerCopy,
  generateContentPack,
  runAiSalesAgent,
  runNexoraAssistant,
} from './server/ai.ts';
import {
  clearBotHunterResults,
  clearTelegramBotWebhook,
  formatGeminiError,
  getBotHunterStatus,
  getTelegramBotDiagnostics,
  runBotHunterCycle,
  runCombinedProspectSearch,
  startBotHunterScheduler,
  updateBotHunterConfig,
} from './server/botLeadHunter.ts';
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
  sendTelegramMessage,
  sendTelegramPhotoBuffer,
  sendTelegramPhotoFile,
  testTelegramAdsGroup,
  uploadBase64BannerToImgbb,
  verifyMetaToken,
  verifyTelegramBot,
  verifyTikTokToken,
} from './server/integrations.ts';
import { socialOAuthService } from './server/socialOAuthService.ts';
import {
  getBillboardAutopilotStatus,
  runBillboardCycle,
  startBillboardScheduler,
  syncBillboardCreativesToCdn,
  updateBillboardAutopilotConfig,
} from './server/billboardAutopilot.ts';

const PORT = Number(process.env.PORT) || 3000;
const OAUTH_BIND_COOKIE = 'nexora_oauth_bind';

function sanitizeText(val: unknown, maxLen = 2000): string {
  if (typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function sanitizePositiveInt(val: unknown, fallback = 0, max = 100_000_000): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(max, Math.round(num));
}

function isPlausibleContactInfo(val: string): boolean {
  const trimmed = val.trim();
  if (trimmed.length < 3 || trimmed.length > 180) return false;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return true;
  if (/^@[a-zA-Z0-9_]{3,64}$/.test(trimmed) || /t\.me\/[a-zA-Z0-9_]{3,64}/i.test(trimmed)) {
    return true;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 9 && digits.length <= 15) return true;
  return trimmed.length >= 5;
}

function getRequestHostOrigin(req: Request): string | undefined {
  const host = req.get('host');
  if (!host) return undefined;
  const proto = req.protocol === 'https' || req.secure ? 'https' : 'http';
  return `${proto}://${host}`;
}

function isHttpsRequest(req: Request): boolean {
  return req.secure || req.protocol === 'https';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderOAuthCallbackHtml(
  provider: 'instagram' | 'tiktok',
  ok: boolean,
  message: string,
  targetOrigin: string
): string {
  const cleanMsg = redactSecrets(message).slice(0, 300);
  const payload = JSON.stringify({
    type: ok ? 'OAUTH_AUTH_SUCCESS' : 'OAUTH_AUTH_ERROR',
    provider,
    message: cleanMsg,
  });
  const safeTargetOriginLiteral = JSON.stringify(targetOrigin);
  const safeMsg = escapeHtml(cleanMsg);
  return `<!doctype html>
<html lang="uk">
  <head><meta charset="utf-8"><title>NEXORA OAuth</title></head>
  <body style="font-family:system-ui,-apple-system,sans-serif;background:#060A14;color:#E2E8F0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;">
    <div style="max-width:420px;text-align:center;border:1px solid #1E293B;background:#0C1322;padding:24px;border-radius:12px;">
      <p style="font-size:15px;font-weight:600;margin:0 0 8px 0;">${safeMsg}</p>
      <p style="font-size:12px;color:#94A3B8;margin:0;">Вікно закриється автоматично…</p>
    </div>
    <script>
      try {
        var targetOrigin = ${safeTargetOriginLiteral} || window.location.origin;
        if (window.opener && targetOrigin && /^https?:\/\/[^*\s]+$/.test(targetOrigin)) {
          window.opener.postMessage(${payload}, targetOrigin);
          setTimeout(function () { window.close(); }, 350);
        } else if (!window.opener) {
          window.location.href = '/';
        }
      } catch (e) {}
    </script>
  </body>
</html>`;
}

export async function createNexoraApp(
  options: { withVite?: boolean; firebaseVerifier?: FirebaseTokenVerifierLike } = {}
) {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  const authMiddleware = createRequireAuthMiddleware(options.firebaseVerifier);

  const rawTrustHops = process.env.TRUST_PROXY_HOPS?.trim();
  const trustHops = rawTrustHops
    ? Number(rawTrustHops)
    : process.env.K_SERVICE
      ? 1
      : 0;
  if (Number.isFinite(trustHops) && trustHops > 0) {
    const maxHops = Math.min(5, Math.floor(trustHops));
    app.set('trust proxy', (addr: string, hopIndex: number) => {
      if (hopIndex >= maxHops) return false;
      const clean = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
      return (
        clean === '127.0.0.1' ||
        clean === '::1' ||
        clean.startsWith('10.') ||
        clean.startsWith('192.168.') ||
        clean.startsWith('169.254.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(clean) ||
        /^f[cd][0-9a-f]{2}:/i.test(clean)
      );
    });
  } else {
    app.set('trust proxy', false);
  }
  app.disable('x-powered-by');

  app.use(
    helmet({
      xFrameOptions: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      strictTransportSecurity: isProd
        ? { maxAge: 31536000, includeSubDomains: true }
        : false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'self'", 'https://aistudio.google.com', 'https://*.google.com'],
          scriptSrc: [
            "'self'",
            "'unsafe-inline'",
            'https://apis.google.com',
            'https://www.google.com',
            'https://www.gstatic.com',
          ],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          connectSrc: [
            "'self'",
            'https://*.googleapis.com',
            'https://*.firebaseio.com',
            'https://*.firebaseapp.com',
            'https://identitytoolkit.googleapis.com',
            'https://securetoken.googleapis.com',
            'https://firebaseappcheck.googleapis.com',
            'https://www.google.com',
            'ws:',
            'wss:',
          ],
          frameSrc: [
            "'self'",
            'https://*.firebaseapp.com',
            'https://accounts.google.com',
            'https://www.google.com',
          ],
        },
      },
    })
  );

  app.use(['/api', '/auth'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  const defaultJsonParser = express.json({ limit: '512kb' });
  const bannerUploadJsonParser = express.json({ limit: '4mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/integrations/imgbb/upload-base64') {
      bannerUploadJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'NEXORA DIGITAL LAB', timestamp: nowIso() });
  });

  // Secure public inquiry notification hook (keeps Telegram bot token & admin chat ID server-side)
  app.post(['/api/public/notify-lead', '/api/public/inquiries'], async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Некоректний формат запиту.' });
      return;
    }

    const appCheckResult = await verifyOptionalAppCheck(req);
    if (!appCheckResult.ok) {
      res.status(401).json({ error: appCheckResult.error || 'Помилка перевірки клієнта.' });
      return;
    }

    // Invisible honeypot & automated bot speed guard
    const honeypot = sanitizeText(req.body._hp ?? req.body.websiteUrl, 120);
    if (honeypot) {
      res.status(400).json({ error: 'Запит відхилено перевіркою захисту від спаму.' });
      return;
    }
    if (req.body.submittedAfterMs !== undefined) {
      const elapsed = Number(req.body.submittedAfterMs);
      if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < 350) {
        res.status(429).json({
          error: 'Будь ласка, перевірте введені дані та спробуйте надіслати заявку через секунду.',
        });
        return;
      }
    }

    const clientIp = normalizeClientIp(req);
    const minuteRl = consumeRateLimit(`public_inq_min:${clientIp}`, 5, 60_000);
    if (!minuteRl.allowed) {
      res.setHeader('Retry-After', String(minuteRl.retryAfterSec));
      res.status(429).json({
        error: 'Забагато запитів з вашої адреси. Будь ласка, спробуйте через хвилину.',
      });
      return;
    }

    const hourRl = consumeRateLimit(`public_inq_hour:${clientIp}`, 20, 3_600_000);
    if (!hourRl.allowed) {
      res.setHeader('Retry-After', String(hourRl.retryAfterSec));
      res.status(429).json({
        error: 'Перевищено годинний ліміт заявок з вашої адреси. Спробуйте пізніше.',
      });
      return;
    }

    const companyName = sanitizeText(req.body.companyName, 160);
    const contactName = sanitizeText(req.body.contactName, 120);
    const contactInfo = sanitizeText(req.body.contactInfo, 180);
    const needs = sanitizeText(req.body.needs, 600);
    const serviceName = sanitizeText(req.body.serviceName, 140) || 'Послуга NEXORA';
    const budgetUah = sanitizePositiveInt(req.body.budgetUah, 0, 100_000_000);
    const rawLeadId = sanitizeText(req.body.leadId, 64);
    const leadId = /^[a-zA-Z0-9_-]{4,64}$/.test(rawLeadId) ? rawLeadId : '';
    const utmSource = sanitizeText(req.body.utmSource, 80);
    const utmCampaign = sanitizeText(req.body.utmCampaign, 80);

    if (!companyName || !isPlausibleContactInfo(contactInfo)) {
      res.status(400).json({ error: 'Вкажіть назву компанії/ім’я та коректний контакт.' });
      return;
    }

    const contactHash = crypto
      .createHash('sha256')
      .update(contactInfo.toLowerCase())
      .digest('hex')
      .slice(0, 20);
    const contactRl = consumeRateLimit(`public_inq_contact:${contactHash}`, 4, 600_000);
    if (!contactRl.allowed) {
      res.status(429).json({
        error: 'Для цього контакту вже зафіксовано кілька заявок. Очікуйте на відповідь менеджера.',
      });
      return;
    }

    if (leadId) {
      const freshId = registerDeduplication(`lead:${leadId}`, 60_000);
      if (!freshId) {
        res.json({ ok: true, sent: false, deduplicated: true });
        return;
      }
    }

    const fingerprintHash = crypto
      .createHash('sha256')
      .update(
        `${companyName.toLowerCase()}|${contactInfo.toLowerCase()}|${needs.toLowerCase().slice(0, 160)}`
      )
      .digest('hex');
    const freshFingerprint = registerDeduplication(`fp:${fingerprintHash}`, 5 * 60_000);
    if (!freshFingerprint) {
      res.json({ ok: true, sent: false, deduplicated: true });
      return;
    }

    const promoLine =
      utmSource || utmCampaign
        ? `Рекламне джерело: ${[utmSource, utmCampaign].filter(Boolean).join(' / ')}`
        : '';

    const tgText = [
      'NEXORA DIGITAL LAB — Нова заявка з сайту',
      contactName && contactName !== companyName ? `Контактна особа: ${contactName}` : '',
      `Клієнт / Компанія: ${companyName}`,
      `Контакт: ${contactInfo}`,
      `Послуга: ${serviceName}`,
      budgetUah > 0 ? `Орієнтовний бюджет: ${budgetUah} ₴` : '',
      leadId ? `ID в CRM: ${leadId}` : '',
      promoLine,
      `Запит: ${needs || 'без додаткового опису'}`,
    ]
      .filter(Boolean)
      .join('\n');

    const result = await sendTelegramMessage(tgText);
    res.json({ ok: true, sent: result.sent, reason: result.sent ? undefined : result.reason });
  });

  // --- Protected Server-Side AI & Telegram Proxy Routes ---
  app.use('/api/prospects', authMiddleware);
  app.use('/api/ai', authMiddleware);
  app.use('/api/botcraft', authMiddleware);
  app.use('/api/content', authMiddleware);
  app.use('/api/integrations', authMiddleware);
  app.use('/api/billboard', authMiddleware);
  app.use('/api/bot-hunter', authMiddleware);

  // Lead Finder (Gemini + Google Search Grounding + OpenStreetMap + Demand Radar)
  app.post('/api/prospects/search', async (req, res) => {
    const niche = sanitizeText(req.body?.niche, 120);
    const keywords = sanitizeText(
      req.body?.query || req.body?.keywords || req.body?.focusQuery,
      300
    );
    const region = sanitizeText(req.body?.city || req.body?.region, 120) || 'Україна';
    const rawMode = req.body?.searchMode;
    const searchMode =
      rawMode === 'demand' || rawMode === 'both' ? rawMode : 'business';
    if (!niche && !keywords) {
      res.status(400).json({
        error: 'Введіть слово або запит для пошуку (наприклад: стоматологія, квіти, потрібен телеграм-бот).',
      });
      return;
    }

    try {
      const result = await runCombinedProspectSearch({
        niche,
        keywords,
        region,
        searchMode,
      });
      res.json({
        prospects: result.prospects,
        sources: result.sources,
        searchQueries: result.searchQueries,
        aiWarning: result.aiWarning,
      });
    } catch (err) {
      const msg = formatGeminiError(err);
      safeLogError('prospects/search', msg);
      res.status(502).json({ error: msg });
    }
  });

  // AI Sales Agent (accepts lead and catalog details from Firestore client)
  app.post('/api/ai/sales-agent', async (req, res) => {
    const companyName = sanitizeText(req.body?.companyName, 160);
    const contactName = sanitizeText(req.body?.contactName, 120) || companyName;
    const category = sanitizeText(req.body?.category, 100) || 'Локальний малий бізнес';
    const needs = sanitizeText(req.body?.needs, 1500);
    const potentialAmount = sanitizePositiveInt(req.body?.potentialAmount, 0);

    if (!companyName) {
      res.status(400).json({ error: 'Оберіть клієнта з CRM.' });
      return;
    }

    const rawServices = Array.isArray(req.body?.availableServices)
      ? req.body.availableServices
      : [];
    const availableServices = rawServices
      .slice(0, 15)
      .map((s: Record<string, unknown>) => ({
        name: sanitizeText(s?.name, 140),
        price_uah: sanitizePositiveInt(s?.price_uah, 0),
        billing_type: sanitizeText(s?.billing_type, 40) || 'Проєкт',
        client_problem: sanitizeText(s?.client_problem, 400),
        timeline: sanitizeText(s?.timeline, 80),
      }))
      .filter((s: { name: string }) => Boolean(s.name));

    try {
      const output = await runAiSalesAgent({
        companyName,
        contactName,
        category,
        needs,
        potentialAmount,
        availableServices:
          availableServices.length > 0
            ? availableServices
            : [
                {
                  name: 'Telegram-бот для салонів краси та запису',
                  price_uah: 14000,
                  billing_type: 'Проєкт',
                  client_problem: 'Ручний запис та повторювані питання в месенджерах',
                  timeline: '5–8 робочих днів',
                },
                {
                  name: 'Telegram-бот для сервісу, доставки та виїзних послуг',
                  price_uah: 14000,
                  billing_type: 'Проєкт',
                  client_problem: 'Прийом заявок на виїзд з геолокацією та деталями авто/замовлення',
                  timeline: '5–8 робочих днів',
                },
              ],
      });

      res.json(output);
    } catch (err) {
      const message = formatGeminiError(err);
      safeLogError('ai/sales-agent', message);
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/ai/send-outreach', async (req, res) => {
    const companyName = sanitizeText(req.body?.companyName, 160) || 'Клієнт CRM';
    const contactInfo = sanitizeText(req.body?.contactInfo, 180);
    const message = sanitizeText(req.body?.message, 3500);
    const confirmed = req.body?.confirmed === true;
    const channel = sanitizeText(req.body?.channel, 40) || 'Telegram';
    const bannerImagePath = sanitizeText(req.body?.bannerImagePath, 220);
    const bannerDataUrl =
      typeof req.body?.bannerDataUrl === 'string' ? req.body.bannerDataUrl.trim() : '';

    if (!confirmed) {
      res.status(400).json({ error: 'Відправлення повідомлення потребує підтвердження користувача.' });
      return;
    }
    if (!message) {
      res.status(400).json({ error: 'Введіть текст повідомлення для клієнта.' });
      return;
    }

    async function sendOptionalBanner(targetChatId?: string): Promise<boolean> {
      if (bannerDataUrl.startsWith('data:image/')) {
        const bufRes = await sendTelegramPhotoBuffer(bannerDataUrl, '', targetChatId);
        if (bufRes.sent) return true;
      }
      if (bannerImagePath) {
        const fileRes = await sendTelegramPhotoFile(bannerImagePath, '', targetChatId);
        if (fileRes.sent) return true;
      }
      return false;
    }

    let deliveryNote = 'Збережено в CRM. Скористайтесь кнопкою «Відкрити чат» нижче, щоб надіслати клієнту в 1 клік.';
    if (channel === 'Telegram' && /^-?\d+$/.test(contactInfo.trim())) {
      const targetId = contactInfo.trim();
      const bannerSent = await sendOptionalBanner(targetId);
      const tg = await sendTelegramMessage(message, targetId);
      if (tg.sent) {
        deliveryNote = bannerSent
          ? 'Міні-банер і пропозицію доставлено клієнту напряму через Telegram Bot API.'
          : 'Доставлено клієнту напряму через Telegram Bot API.';
        res.json({ ok: true, deliveryNote, directSent: true, bannerSent });
        return;
      }
    }

    const adminForwardText = [
      `📤 Готова пропозиція для: ${companyName}`,
      `Контакт клієнта: ${contactInfo || 'не вказано'}`,
      '——————————————',
      message,
    ].join('\n');
    const adminBannerSent = await sendOptionalBanner();
    const adminTg = await sendTelegramMessage(adminForwardText);
    if (adminTg.sent) {
      deliveryNote = adminBannerSent
        ? 'Telegram/Instagram API не дозволяють боту писати першим незнайомцям за @username або номером. Міні-банер та готову пропозицію надіслано вам у Telegram для пересилки клієнту та зафіксовано в CRM.'
        : 'Telegram/Instagram API не дозволяють боту писати першим незнайомцям за @username або номером. Готову пропозицію надіслано вам у Telegram для пересилки клієнту та зафіксовано в CRM (також можна відкрити чат кнопкою нижче).';
    }

    res.json({
      ok: true,
      deliveryNote,
      sentToAdminTelegram: adminTg.sent,
      bannerSent: adminBannerSent,
    });
  });

  // BotCraft Token Verification
  app.post('/api/botcraft/bots/:id/test-token', async (req, res) => {
    const tokenInput = sanitizeText(req.body?.bot_token, 200);
    if (!tokenInput) {
      res.status(400).json({ error: 'Введіть токен бота від @BotFather для перевірки.' });
      return;
    }
    const check = await verifyTelegramBot(tokenInput);
    if (!check.ok) {
      res.status(400).json({
        error: check.error || 'Невалідний токен Telegram.',
        externalProvider: 'telegram',
      });
      return;
    }
    res.json(check);
  });

  // AI Content Studio Generator
  app.post('/api/content/generate', async (req, res) => {
    const topic = sanitizeText(req.body?.topic, 200);
    const offer = sanitizeText(req.body?.offer, 300) || 'Автоматизація бізнесу та Telegram-боти';
    const targetAudience =
      sanitizeText(req.body?.targetAudience, 200) || 'Власники інтернет-магазинів та малого бізнесу';
    const tone = sanitizeText(req.body?.tone, 80) || 'Експертний, орієнтований на ROI';

    if (!topic) {
      res.status(400).json({ error: 'Вкажіть тему для генерації контенту.' });
      return;
    }

    try {
      const pack = await generateContentPack({ topic, offer, targetAudience, tone });
      res.json(pack);
    } catch (err) {
      res.status(502).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Помилка AI Content Studio.'),
      });
    }
  });

  // AI Ad Banner Copy Generator (for Banner Studio)
  app.post('/api/content/banner-copy', async (req, res) => {
    const niche = sanitizeText(req.body?.niche, 180);
    const offer =
      sanitizeText(req.body?.offer, 260) || 'Автоматизація бізнесу, сайти та Telegram-боти під ключ';
    const format = sanitizeText(req.body?.format, 20) || '1:1';
    const targetAudience = sanitizeText(req.body?.targetAudience, 180);

    if (!niche) {
      res.status(400).json({ error: 'Вкажіть тему або нішу для тексту банера.' });
      return;
    }

    try {
      const copy = await generateBannerCopy({ niche, offer, format, targetAudience });
      res.json(copy);
    } catch (err) {
      res.status(502).json({
        error: formatGeminiError(err),
      });
    }
  });

  // NEXORA AI Business Assistant
  app.post('/api/ai/assistant', async (req, res) => {
    const prompt = sanitizeText(req.body?.prompt, 3000);
    const contextSummary = sanitizeText(req.body?.contextSummary, 1000);
    if (!prompt) {
      res.status(400).json({ error: 'Введіть запит для NEXORA AI.' });
      return;
    }
    try {
      const answer = await runNexoraAssistant({
        prompt,
        contextSummary: contextSummary || undefined,
      });
      res.json({ answer });
    } catch (err) {
      res.status(502).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Помилка NEXORA AI.'),
      });
    }
  });

  // --- Integrations & Telegram Notifications ---
  app.get(['/api/integrations', '/api/integrations/status'], (_req, res) => {
    res.json(getIntegrationsStatus());
  });

  app.post('/api/integrations/telegram', async (req, res) => {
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
      setSetting('telegram_bot_token_enc', encryptSecret(token));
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
      setSetting('telegram_admin_chat_id', chatId);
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

    res.json({ ok: true, status: getIntegrationsStatus() });
  });

  app.post('/api/integrations/telegram/test-ads-group', async (req, res) => {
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

  app.post('/api/integrations/telegram/detect-chats', async (req, res) => {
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

  app.post('/api/integrations/telegram/test', async (_req, res) => {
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

  app.post('/api/integrations/telegram/notify', async (req, res) => {
    const text = sanitizeText(req.body?.text, 3000);
    if (!text) {
      res.status(400).json({ sent: false, reason: 'Порожній текст сповіщення.' });
      return;
    }
    const result = await sendTelegramMessage(text);
    res.json(result);
  });

  // --- Instagram / Meta Graph & Marketing API ---
  app.get('/api/integrations/meta/oauth-url', (req, res) => {
    const requestedOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const result = socialOAuthService.buildAuthorizationUrl('meta', {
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

  app.post('/api/integrations/instagram', async (req, res) => {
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
    res.json({ ok: true, accountLabel: check.accountLabel, status: getIntegrationsStatus() });
  });

  app.post('/api/integrations/instagram/test', async (_req, res) => {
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
      setSetting('meta_account_label', check.accountLabel.slice(0, 140));
    }
    res.json({ ok: true, accountLabel: check.accountLabel });
  });

  app.delete('/api/integrations/instagram', (_req, res) => {
    disconnectMetaToken();
    res.json({ ok: true, status: getIntegrationsStatus() });
  });

  // --- TikTok Business & Content API ---
  app.get('/api/integrations/tiktok/oauth-url', (req, res) => {
    const requestedOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const result = socialOAuthService.buildAuthorizationUrl('tiktok', {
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

  app.post('/api/integrations/tiktok/refresh', async (_req, res) => {
    const result = await socialOAuthService.refreshTikTokAccessToken();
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

  app.post('/api/integrations/tiktok', async (req, res) => {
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
    res.json({ ok: true, accountLabel: check.accountLabel, status: getIntegrationsStatus() });
  });

  app.post('/api/integrations/tiktok/test', async (_req, res) => {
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
      setSetting('tiktok_account_label', check.accountLabel.slice(0, 140));
    }
    res.json({ ok: true, accountLabel: check.accountLabel });
  });

  app.delete('/api/integrations/tiktok', (_req, res) => {
    disconnectTikTokToken();
    res.json({ ok: true, status: getIntegrationsStatus() });
  });

  app.get('/api/integrations/marketing-analytics', async (_req, res) => {
    const analytics = await fetchSocialMarketingAnalytics();
    res.json(analytics);
  });

  app.post('/api/integrations/marketing/publish', async (req, res) => {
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
    const rawPrivacy = sanitizeText(req.body?.privacyLevel, 40);
    const privacyLevel = rawPrivacy === 'PUBLIC_TO_EVERYONE' ? 'PUBLIC_TO_EVERYONE' : 'SELF_ONLY';

    const result = await publishSocialPost({
      platform,
      caption,
      mediaUrl,
      privacyLevel,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не вдалося опублікувати пост.' });
      return;
    }
    res.json(result);
  });

  app.post('/api/integrations/imgbb/upload-base64', async (req, res) => {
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

  // --- Automated Billboard Autopilot ---
  app.get('/api/billboard/autopilot', (_req, res) => {
    res.json(getBillboardAutopilotStatus());
  });

  app.post('/api/billboard/autopilot/config', (req, res) => {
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

  app.post('/api/billboard/autopilot/sync-media', async (_req, res) => {
    const syncRes = await syncBillboardCreativesToCdn();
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

  app.post('/api/billboard/autopilot/run-now', async (_req, res) => {
    const result = await runBillboardCycle('manual');
    res.json(result);
  });

  // --- Automated Telegram Bot Lead Hunter ---
  app.get('/api/bot-hunter', async (_req, res) => {
    await getTelegramBotDiagnostics();
    res.json(getBotHunterStatus());
  });

  app.post('/api/bot-hunter/config', (req, res) => {
    const body = req.body || {};
    const rawHunterMode = body.hunterMode;
    const hunterMode =
      rawHunterMode === 'demand' || rawHunterMode === 'business' || rawHunterMode === 'both'
        ? rawHunterMode
        : undefined;
    const status = updateBotHunterConfig({
      hunterMode,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      listenTelegramCommands:
        typeof body.listenTelegramCommands === 'boolean' ? body.listenTelegramCommands : undefined,
      listenDemandChats:
        typeof body.listenDemandChats === 'boolean' ? body.listenDemandChats : undefined,
      notifyTelegram:
        typeof body.notifyTelegram === 'boolean' ? body.notifyTelegram : undefined,
      useAiSearch: typeof body.useAiSearch === 'boolean' ? body.useAiSearch : undefined,
      keywords:
        typeof body.keywords === 'string' ? sanitizeText(body.keywords, 500) : undefined,
      demandKeywords:
        typeof body.demandKeywords === 'string'
          ? sanitizeText(body.demandKeywords, 600)
          : undefined,
      telegramChannels:
        typeof body.telegramChannels === 'string'
          ? sanitizeText(body.telegramChannels, 500)
          : undefined,
      region: typeof body.region === 'string' ? sanitizeText(body.region, 120) : undefined,
      intervalMinutes:
        typeof body.intervalMinutes === 'number' ? body.intervalMinutes : undefined,
    });
    res.json(status);
  });

  app.post('/api/bot-hunter/run-now', async (req, res) => {
    const overrideQuery = sanitizeText(req.body?.query, 240) || undefined;
    const overrideRegion = sanitizeText(req.body?.region, 120) || undefined;
    const result = await runBotHunterCycle('manual', overrideQuery, overrideRegion);
    res.json(result);
  });

  app.post('/api/bot-hunter/clear-results', (_req, res) => {
    clearBotHunterResults();
    res.json(getBotHunterStatus());
  });

  app.post('/api/bot-hunter/reset-webhook', async (_req, res) => {
    const out = await clearTelegramBotWebhook();
    if (!out.ok) {
      res.status(400).json({ error: out.error || 'Не вдалося вимкнути webhook.' });
      return;
    }
    await getTelegramBotDiagnostics(true);
    res.json(getBotHunterStatus());
  });

  // --- OAuth First-Party Start & Callback Routes ---
  app.get('/auth/meta/start', (req, res) => {
    const ticket = sanitizeText(req.query.ticket, 200);
    const redeemed = socialOAuthService.redeemStartTicket('meta', ticket);
    const fallbackTargetOrigin = socialOAuthService.resolveTargetOrigin(
      undefined,
      getRequestHostOrigin(req)
    );
    if (!redeemed.ok || !redeemed.authUrl || !redeemed.bindNonce) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'instagram',
            false,
            redeemed.error || 'Недійсний старт OAuth2 для Meta.',
            fallbackTargetOrigin
          )
        );
      return;
    }
    res.cookie(OAUTH_BIND_COOKIE, redeemed.bindNonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttpsRequest(req),
      path: '/auth',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(302, redeemed.authUrl);
  });

  app.get('/auth/tiktok/start', (req, res) => {
    const ticket = sanitizeText(req.query.ticket, 200);
    const redeemed = socialOAuthService.redeemStartTicket('tiktok', ticket);
    const fallbackTargetOrigin = socialOAuthService.resolveTargetOrigin(
      undefined,
      getRequestHostOrigin(req)
    );
    if (!redeemed.ok || !redeemed.authUrl || !redeemed.bindNonce) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'tiktok',
            false,
            redeemed.error || 'Недійсний старт OAuth2 для TikTok.',
            fallbackTargetOrigin
          )
        );
      return;
    }
    res.cookie(OAUTH_BIND_COOKIE, redeemed.bindNonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttpsRequest(req),
      path: '/auth',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(302, redeemed.authUrl);
  });

  app.get(['/auth/meta/callback', '/auth/meta/callback/'], async (req, res) => {
    const code = sanitizeText(req.query.code, 1000);
    const state = sanitizeText(req.query.state, 128);
    const cookies = parseCookies(req);
    const bindNonce = cookies[OAUTH_BIND_COOKIE];
    const requestHostOrigin = getRequestHostOrigin(req);
    const fallbackTargetOrigin = socialOAuthService.resolveTargetOrigin(undefined, requestHostOrigin);

    res.clearCookie(OAUTH_BIND_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttpsRequest(req),
      path: '/auth',
    });

    if (!code || !state) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'instagram',
            false,
            'Авторизацію Meta скасовано або не передано код.',
            fallbackTargetOrigin
          )
        );
      return;
    }
    const result = await socialOAuthService.exchangeCallbackCode(
      'meta',
      code,
      state,
      bindNonce,
      requestHostOrigin
    );
    const targetOrigin = socialOAuthService.resolveTargetOrigin(
      result.targetOrigin,
      requestHostOrigin
    );
    if (!result.ok) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'instagram',
            false,
            result.error || 'Не вдалося завершити підключення Instagram / Meta.',
            targetOrigin
          )
        );
      return;
    }
    res.send(
      renderOAuthCallbackHtml(
        'instagram',
        true,
        'Instagram / Meta успішно підключено до NEXORA!',
        targetOrigin
      )
    );
  });

  app.get(['/auth/tiktok/callback', '/auth/tiktok/callback/'], async (req, res) => {
    const code = sanitizeText(req.query.code, 1000);
    const state = sanitizeText(req.query.state, 128);
    const cookies = parseCookies(req);
    const bindNonce = cookies[OAUTH_BIND_COOKIE];
    const requestHostOrigin = getRequestHostOrigin(req);
    const fallbackTargetOrigin = socialOAuthService.resolveTargetOrigin(undefined, requestHostOrigin);

    res.clearCookie(OAUTH_BIND_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttpsRequest(req),
      path: '/auth',
    });

    if (!code || !state) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'tiktok',
            false,
            'Авторизацію TikTok скасовано або не передано код.',
            fallbackTargetOrigin
          )
        );
      return;
    }
    const result = await socialOAuthService.exchangeCallbackCode(
      'tiktok',
      code,
      state,
      bindNonce,
      requestHostOrigin
    );
    const targetOrigin = socialOAuthService.resolveTargetOrigin(
      result.targetOrigin,
      requestHostOrigin
    );
    if (!result.ok) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'tiktok',
            false,
            result.error || 'Не вдалося завершити підключення TikTok.',
            targetOrigin
          )
        );
      return;
    }
    res.send(
      renderOAuthCallbackHtml(
        'tiktok',
        true,
        'TikTok успішно підключено до NEXORA!',
        targetOrigin
      )
    );
  });

  // --- Vite Dev / Static Production Setup ---
  if (options.withVite !== false) {
    if (!isProd) {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  return app;
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isEntrypoint) {
  createNexoraApp({ withVite: true }).then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`NEXORA DIGITAL LAB server running on http://0.0.0.0:${PORT}`);
      startBillboardScheduler();
      startBotHunterScheduler();
    });
  });
}
