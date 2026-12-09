import { Router, type Request, type Response } from 'express';
import {
  clearBotHunterResults,
  clearTelegramBotWebhook,
  getBotHunterStatus,
  getTelegramBotDiagnostics,
  runBotHunterCycle,
  updateBotHunterConfig,
} from '../botLeadHunter.ts';
import { verifyTelegramBot } from '../integrations.ts';
import { getCorrelationId } from '../logger.ts';
import {
  enqueueJob,
  getJobsSnapshot,
  processNextJob,
  type WorkerJobType,
} from '../workers/jobQueue.ts';
import { sanitizeText } from './utils.ts';

const ALLOWED_JOB_TYPES = new Set<WorkerJobType>([
  'telegram.poll',
  'hunter.scan',
  'prospects.search',
  'billboard.publish',
]);

export function createBotsRouter(): Router {
  const router = Router();

  router.post('/api/botcraft/bots/:id/test-token', async (req: Request, res: Response) => {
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

  router.get('/api/bot-hunter', async (_req: Request, res: Response) => {
    await getTelegramBotDiagnostics();
    res.json(getBotHunterStatus());
  });

  router.post('/api/bot-hunter/config', (req: Request, res: Response) => {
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

  router.post(['/api/bot-hunter/run-now', '/api/bot-hunter/scan'], async (req: Request, res: Response) => {
    const overrideQuery = sanitizeText(req.body?.query, 240) || undefined;
    const overrideRegion = sanitizeText(req.body?.region, 120) || undefined;
    if (req.body?.async === true) {
      const job = await enqueueJob(
        'hunter.scan',
        { trigger: 'manual', query: overrideQuery, region: overrideRegion },
        getCorrelationId()
      );
      res.status(202).json({ ok: true, queued: true, job });
      return;
    }
    const result = await runBotHunterCycle('manual', overrideQuery, overrideRegion);
    res.json(result);
  });

  router.post('/api/bot-hunter/clear-results', (_req: Request, res: Response) => {
    clearBotHunterResults();
    res.json(getBotHunterStatus());
  });

  router.post('/api/bot-hunter/reset-webhook', async (_req: Request, res: Response) => {
    const out = await clearTelegramBotWebhook();
    if (!out.ok) {
      res.status(400).json({ error: out.error || 'Не вдалося вимкнути webhook.' });
      return;
    }
    await getTelegramBotDiagnostics(true);
    res.json(getBotHunterStatus());
  });

  router.get('/api/workers/jobs', async (_req: Request, res: Response) => {
    const snapshot = await getJobsSnapshot();
    res.json({ ok: true, ...snapshot });
  });

  router.post('/api/workers/jobs', async (req: Request, res: Response) => {
    const rawType = sanitizeText(req.body?.type, 40) as WorkerJobType;
    if (!ALLOWED_JOB_TYPES.has(rawType)) {
      res.status(400).json({
        error: 'Непідтримуваний тип фонової задачі.',
        code: 'INVALID_WORKER_JOB_TYPE',
      });
      return;
    }

    const payload =
      req.body?.payload && typeof req.body.payload === 'object' && !Array.isArray(req.body.payload)
        ? (req.body.payload as Record<string, unknown>)
        : {};
    const job = await enqueueJob(rawType, payload, getCorrelationId());

    if (req.body?.processNow === true) {
      const processed = await processNextJob();
      res.json({ ok: true, queued: false, job: processed || job });
      return;
    }

    res.status(202).json({ ok: true, queued: true, job });
  });

  return router;
}
