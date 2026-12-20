import { Router, type Request, type Response } from 'express';
import {
  generateBannerCopy,
  generateContentPack,
  runAiSalesAgent,
  runNexoraAssistant,
  runProjectAgent,
  type ProjectAgentId,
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

    let deliveryNote =
      'Автоматично напряму клієнту не надіслано: API Telegram/Instagram забороняють ботам писати першим незнайомцям. Текст зафіксовано в CRM — надішліть його кнопками Telegram / WhatsApp / Viber / SMS / Email нижче.';
    const directChatIdMatch =
      channel === 'Telegram'
        ? contactInfo.trim().match(/^(?:tg:|chat_id:)?\s*(-?\d{5,16})$/i)
        : null;
    let directError = '';
    if (directChatIdMatch) {
      const targetId = directChatIdMatch[1];
      const bannerSent = await sendOptionalBanner(targetId);
      const tg = await sendTelegramMessage(message, targetId);
      if (tg.sent) {
        deliveryNote = bannerSent
          ? 'Міні-банер і пропозицію доставлено клієнту напряму через Telegram Bot API.'
          : 'Доставлено клієнту напряму через Telegram Bot API.';
        res.json({ ok: true, deliveryNote, directSent: true, bannerSent });
        return;
      }
      directError = tg.reason || 'Telegram Bot API відхилив відправлення клієнту.';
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
      const prefix = directError ? `Пряма доставка не вдалася (${directError}). ` : '';
      deliveryNote = adminBannerSent
        ? `${prefix}Telegram/Instagram не дозволяють боту писати першим за @username або номером. Міні-банер і готову пропозицію надіслано ВАМ у Telegram для пересилки клієнту та зафіксовано в CRM.`
        : `${prefix}Telegram/Instagram не дозволяють боту писати першим за @username або номером. Готову пропозицію надіслано ВАМ у Telegram для пересилки клієнту та зафіксовано в CRM (скористайтесь кнопками відкриття чату нижче).`;
    } else if (adminTg.reason || directError) {
      const reason = directError || adminTg.reason;
      deliveryNote = `Збережено в CRM, але Telegram-бот не зміг доставити повідомлення (${reason}). Скористайтесь кнопками Telegram / WhatsApp / Viber / SMS / Email нижче для відправлення клієнту напряму.`;
    }

    res.json({
      ok: true,
      deliveryNote,
      directSent: false,
      sentToAdminTelegram: adminTg.sent,
      bannerSent: adminBannerSent,
      ...(adminTg.reason && !adminTg.sent ? { telegramReason: adminTg.reason } : {}),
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

  router.post('/api/ai/agents/run', async (req: Request, res: Response) => {
    const rawAgentId = sanitizeText(req.body?.agentId, 40);
    const allowedAgents = new Set<ProjectAgentId>([
      'coordinator',
      'qualifier',
      'followup',
      'content',
    ]);
    if (!allowedAgents.has(rawAgentId as ProjectAgentId)) {
      res.status(400).json({ error: 'Оберіть коректного агента управління.' });
      return;
    }

    const focusNote = sanitizeText(req.body?.focusNote, 500);
    const rawLeads = Array.isArray(req.body?.leads) ? req.body.leads : [];
    const leads = rawLeads.slice(0, 40).map((l: Record<string, unknown>) => ({
      id: sanitizeText(l?.id, 128),
      company_name: sanitizeText(l?.company_name, 160),
      contact_name: sanitizeText(l?.contact_name, 120),
      contact_info: sanitizeText(l?.contact_info, 180),
      category: sanitizeText(l?.category, 100),
      status: sanitizeText(l?.status, 40),
      potential_amount: sanitizePositiveInt(l?.potential_amount, 0),
      needs: sanitizeText(l?.needs, 600),
      next_action: sanitizeText(l?.next_action, 250),
      reminder_at: sanitizeText(l?.reminder_at, 40),
      updated_at: sanitizeText(l?.updated_at, 40),
    })).filter((l: { id: string; company_name: string }) => Boolean(l.id && l.company_name));

    const rawInvoices = Array.isArray(req.body?.invoices) ? req.body.invoices : [];
    const invoices = rawInvoices.slice(0, 30).map((inv: Record<string, unknown>) => ({
      invoice_number: sanitizeText(inv?.invoice_number, 64),
      company_name: sanitizeText(inv?.company_name, 160),
      title: sanitizeText(inv?.title, 180),
      total_amount: sanitizePositiveInt(inv?.total_amount, 0),
      status: sanitizeText(inv?.status, 40),
    })).filter((inv: { invoice_number: string }) => Boolean(inv.invoice_number));

    const rawServices = Array.isArray(req.body?.services) ? req.body.services : [];
    const services = rawServices.slice(0, 20).map((s: Record<string, unknown>) => ({
      name: sanitizeText(s?.name, 140),
      price_uah: sanitizePositiveInt(s?.price_uah, 0),
      billing_type: sanitizeText(s?.billing_type, 40) || 'Проєкт',
      timeline: sanitizeText(s?.timeline, 80),
    })).filter((s: { name: string }) => Boolean(s.name));

    try {
      const output = await runProjectAgent({
        agentId: rawAgentId as ProjectAgentId,
        focusNote: focusNote || undefined,
        leads,
        invoices,
        services,
      });
      res.json(output);
    } catch (err) {
      const message = formatGeminiError(err);
      safeLogError('ai/agents/run', message);
      res.status(502).json({ error: message });
    }
  });

  return router;
}
