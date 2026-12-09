import { Router, type Request, type Response } from 'express';
import {
  generateBannerCopy,
  generateContentPack,
  runAiSalesAgent,
  runNexoraAssistant,
} from '../ai.ts';
import { formatGeminiError, runCombinedProspectSearch } from '../botLeadHunter.ts';
import {
  sendTelegramMessage,
  sendTelegramPhotoBuffer,
  sendTelegramPhotoFile,
} from '../integrations.ts';
import { redactSecrets, safeLogError } from '../security.ts';
import { sanitizePositiveInt, sanitizeText } from './utils.ts';

export function createAiRouter(): Router {
  const router = Router();

  router.post('/api/prospects/search', async (req: Request, res: Response) => {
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

  router.post('/api/ai/sales-agent', async (req: Request, res: Response) => {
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

  router.post('/api/ai/send-outreach', async (req: Request, res: Response) => {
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

  router.post('/api/content/generate', async (req: Request, res: Response) => {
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

  router.post('/api/content/banner-copy', async (req: Request, res: Response) => {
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

  router.post('/api/ai/assistant', async (req: Request, res: Response) => {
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

  return router;
}
