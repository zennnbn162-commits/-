import { GoogleGenAI } from '@google/genai';
import { Router, type Request, type Response } from 'express';
import { getBillboardAutopilotStatus } from '../billboardAutopilot.ts';
import {
  formatGeminiError,
  getTelegramBotDiagnostics,
  isBotHunterCycleDue,
  isTelegramPollDue,
} from '../botLeadHunter.ts';
import { getIntegrationsStatus } from '../integrations.ts';
import { getRecentLogs, logError, logInfo, redactSensitiveText } from '../logger.ts';
import {
  getDailyReminderSummary,
  getProposalEventsSnapshot,
} from '../proposalsAndReminders.ts';
import { stateStore } from '../stateStore.ts';
import { getJobsSnapshot } from '../workers/jobQueue.ts';

type NodeStatus = 'ok' | 'warn' | 'error' | 'idle';

interface SystemNode {
  id: string;
  label: string;
  group: 'entry' | 'core' | 'channel' | 'automation';
  status: NodeStatus;
  metric: string;
  detail: string;
  latencyMs?: number;
  lastEventAt?: string;
  problem?: string;
  howToFix?: string;
  targetTab?: string;
}

interface SystemEdge {
  id: string;
  from: string;
  to: string;
  status: NodeStatus;
  label?: string;
}

let lastAiProbe: {
  ok: boolean;
  latencyMs: number;
  model: string;
  checkedAt: string;
  error?: string;
} | null = null;

function explainLogFix(scope: string, message: string): string {
  const low = `${scope} ${message}`.toLowerCase();
  if (low.includes('503') || low.includes('unavailable') || low.includes('high demand')) {
    return 'Основна модель AI тимчасово перевантажена. Повторіть запит через 10–30 секунд — резервна модель підхопить автоматично.';
  }
  if (low.includes('429') || low.includes('quota') || low.includes('resource_exhausted')) {
    return 'Перевищено ліміт запитів AI або Firebase. Зробіть паузу або перевірте квоти проєкту.';
  }
  if (low.includes('telegram') && (low.includes('timeout') || low.includes('fetch failed'))) {
    return 'Тимчасова затримка зв’язку з api.telegram.org. Polling автоматично робить паузу та повторить спробу пізніше.';
  }
  if (low.includes('409') || low.includes('conflict')) {
    return 'Одночасно працює webhook і polling для Telegram-бота або два екземпляри. Видаліть webhook у налаштуваннях бота.';
  }
  if (low.includes('401') || low.includes('unauthorized')) {
    return 'Токен доступу або сесія застаріли чи недійсні. Переавторизуйтесь або оновіть токен у відповідному розділі інтеграцій.';
  }
  if (low.includes('403') || low.includes('permission')) {
    return 'Недостатньо прав доступу для операції. Перевірте права акаунту адміністратора та правила безпеки Firestore.';
  }
  if (low.includes('gemini_api_key')) {
    return 'Не знайдено ключ GEMINI_API_KEY у Secrets середовища. Додайте ключ у налаштуваннях середовища і перезапустіть сервер.';
  }
  if (low.includes('webhook')) {
    return 'Активний webhook блокує отримання команд ботом через polling. Вимкніть webhook через BotCraft / Telegram.';
  }
  return 'Перевірте деталі запису в журналі нижче та натисніть «Оновити зараз» після усунення причини.';
}

function isTokenExpiringSoon(expiresAt?: string): 'ok' | 'soon' | 'expired' | 'none' {
  if (!expiresAt) return 'none';
  const ts = Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return 'none';
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return 'expired';
  if (diffMs < 7 * 24 * 60 * 60 * 1000) return 'soon';
  return 'ok';
}

export function createSystemHealthRouter(): Router {
  const router = Router();

  router.get('/api/system/live-health', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const checkedAt = new Date().toISOString();
      const uptimeSec = Math.round(process.uptime());
      const memoryRssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

    const [jobsSnap, tgDiag] = await Promise.all([
      getJobsSnapshot().catch(() => ({
        queuedDepth: 0,
        queuedPreview: [],
        recentHistory: [],
      })),
      getTelegramBotDiagnostics(forceRefresh).catch(() => null),
    ]);

    const integrations = getIntegrationsStatus();
    const billboard = getBillboardAutopilotStatus();
    const reminders = getDailyReminderSummary();
    const proposalEvents = Object.values(getProposalEventsSnapshot());
    const recentWarnErr = getRecentLogs({ levels: ['warn', 'error'], limit: 35 });

    const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
    const recent5xx = recentWarnErr.filter(
      (l) =>
        l.level === 'error' &&
        l.scope === 'http.request' &&
        Date.parse(l.ts) >= fiveMinutesAgo
    ).length;

    const recentAiErrors = recentWarnErr.filter(
      (l) =>
        Date.parse(l.ts) >= fiveMinutesAgo &&
        /ai|gemini|sales-agent|prospects/i.test(`${l.scope} ${l.path || ''} ${l.message}`)
    );

    const recentTgErrors = recentWarnErr.filter(
      (l) =>
        Date.parse(l.ts) >= fiveMinutesAgo &&
        /telegram/i.test(`${l.scope} ${l.message}`)
    );

    const failedJobs = jobsSnap.recentHistory.filter((j) => j.status === 'failed');
    const lastHunterJob = jobsSnap.recentHistory.find((j) => j.type === 'hunter.scan');
    const lastBillboardJob = jobsSnap.recentHistory.find((j) => j.type === 'billboard.publish');
    const lastTgPollJob = jobsSnap.recentHistory.find((j) => j.type === 'telegram.poll');
    const lastReminderJob = jobsSnap.recentHistory.find((j) => j.type === 'reminders.daily');

    const totalProposalViews = proposalEvents.reduce(
      (sum, e) => sum + (Number(e.viewedCount) || 0),
      0
    );
    const acceptedProposals = proposalEvents.filter((e) => e.accepted).length;

    // 1. API Server
    const apiNode: SystemNode = {
      id: 'api_server',
      label: 'API-сервер',
      group: 'entry',
      status: recent5xx >= 3 ? 'error' : recent5xx > 0 ? 'warn' : 'ok',
      metric: `RSS ${memoryRssMb} МБ · ${uptimeSec}с`,
      detail: `Node ${process.version} · помилок 5xx за 5 хв: ${recent5xx}`,
      lastEventAt: checkedAt,
      ...(recent5xx > 0
        ? {
            problem: `За останні 5 хвилин зафіксовано ${recent5xx} серверних помилок (HTTP 5xx).`,
            howToFix: 'Перегляньте нижче журнал помилок і перевірте, яка саме гілка (AI, Telegram або інтеграції) повернула збій.',
          }
        : {}),
    };

    // 2. StateStore & Queue
    const storeBackend = stateStore.getBackend();
    const workersNode: SystemNode = {
      id: 'workers',
      label: 'Черга воркерів',
      group: 'core',
      status: failedJobs.length > 0 ? 'warn' : 'ok',
      metric: `В черзі: ${jobsSnap.queuedDepth} · Помилок: ${failedJobs.length}`,
      detail: `Сховище стану: ${storeBackend.toUpperCase()} · Останніх задач: ${jobsSnap.recentHistory.length}`,
      lastEventAt: jobsSnap.recentHistory[0]?.finishedAt || jobsSnap.recentHistory[0]?.createdAt,
      ...(failedJobs.length > 0
        ? {
            problem: `Остання збійна задача «${failedJobs[0].type}»: ${redactSensitiveText(failedJobs[0].error || 'невідома помилка')}`,
            howToFix: explainLogFix(failedJobs[0].type, failedJobs[0].error || ''),
            targetTab: failedJobs[0].type.startsWith('billboard')
              ? 'marketing-hub'
              : failedJobs[0].type.startsWith('reminders')
                ? 'crm'
                : 'automation',
          }
        : {}),
    };

    // 3. Gemini AI Engine
    let geminiStatus: NodeStatus = 'ok';
    let geminiProblem: string | undefined;
    let geminiFix: string | undefined;
    if (!integrations.gemini.connected) {
      geminiStatus = 'error';
      geminiProblem = 'Ключ GEMINI_API_KEY не налаштований у середовищі.';
      geminiFix = 'Додайте GEMINI_API_KEY у панель Secrets середовища та перезапустіть сервер.';
    } else if (lastAiProbe && !lastAiProbe.ok) {
      geminiStatus = 'error';
      geminiProblem = `Останній тест AI не пройшов: ${lastAiProbe.error}`;
      geminiFix = explainLogFix('gemini', lastAiProbe.error || '');
    } else if (recentAiErrors.length > 0) {
      geminiStatus = 'warn';
      geminiProblem = `За останні 5 хв були помилки AI: ${recentAiErrors[0].message}`;
      geminiFix = explainLogFix('gemini', recentAiErrors[0].message);
    }

    const geminiNode: SystemNode = {
      id: 'gemini',
      label: 'Gemini AI Engine',
      group: 'core',
      status: geminiStatus,
      metric: lastAiProbe
        ? `${lastAiProbe.ok ? 'Пінг OK' : 'Пінг помилка'} · ${lastAiProbe.latencyMs} мс`
        : integrations.gemini.connected
          ? 'Ключ активний'
          : 'Не налаштовано',
      detail: lastAiProbe
        ? `Модель перевірки: ${lastAiProbe.model} · Резерв: gemini-helium → gemini-3.5-flash-lite`
        : 'Авторезерв: gemini-helium → gemini-3.5-flash-lite',
      latencyMs: lastAiProbe?.latencyMs,
      lastEventAt: lastAiProbe?.checkedAt || recentAiErrors[0]?.ts,
      problem: geminiProblem,
      howToFix: geminiFix,
      targetTab: 'agents',
    };

    // 4. Telegram Bot
    let tgStatus: NodeStatus = 'idle';
    let tgProblem: string | undefined;
    let tgFix: string | undefined;
    if (!integrations.telegram.connected) {
      tgStatus = 'idle';
      tgProblem = 'Telegram-бот ще не підключений (відсутній токен).';
      tgFix = 'Відкрийте «Marketing Hub» або «BotCraft Studio» та додайте токен бота від @BotFather.';
    } else if (tgDiag?.hasBlockingWebhook) {
      tgStatus = 'error';
      tgProblem = `Активний webhook (${tgDiag.webhookUrl}) блокує отримання команд через polling.`;
      tgFix = 'Вимкніть webhook у налаштуваннях бота, щоб polling працював без конфлікту HTTP 409.';
    } else if (!integrations.telegram.hasChatId) {
      tgStatus = 'warn';
      tgProblem = 'Бот підключений, але не вказано ID чату адміністратора.';
      tgFix = 'Напишіть боту /start і збережіть ваш chat_id у «Marketing Hub» для отримання звітів і нагадувань.';
    } else if (!isTelegramPollDue()) {
      tgStatus = 'warn';
      tgProblem = 'Telegram polling тимчасово відкладено (backoff) після помилки мережі або API.';
      tgFix = 'Зачекайте автоматичної повторної спроби або перевірте інтернет/токен бота у «Marketing Hub».';
    } else if (recentTgErrors.length > 0) {
      tgStatus = 'warn';
      tgProblem = `Попередження Telegram за 5 хв: ${recentTgErrors[0].message}`;
      tgFix = explainLogFix('telegram', recentTgErrors[0].message);
    } else {
      tgStatus = 'ok';
    }

    const tgNode: SystemNode = {
      id: 'telegram',
      label: 'Telegram Bot',
      group: 'channel',
      status: tgStatus,
      metric: integrations.telegram.connected
        ? tgDiag?.botUsername || 'Підключено'
        : 'Не підключено',
      detail: integrations.telegram.connected
        ? `Chat ID: ${integrations.telegram.hasChatId ? 'OK' : 'немає'} · Рекламний канал: ${
            integrations.telegram.adsChatVerified ? 'підтверджено' : 'не підтверджено'
          }`
        : 'Потрібен токен @BotFather',
      lastEventAt: lastTgPollJob?.finishedAt || recentTgErrors[0]?.ts,
      problem: tgProblem,
      howToFix: tgFix,
      targetTab: 'marketing-hub',
    };

    // 5. Daily Lead Reminders
    const reminderFailed = Boolean(
      reminders.config.lastStatus && /помил|не вда|fail|error/i.test(reminders.config.lastStatus)
    );
    const remindersNode: SystemNode = {
      id: 'reminders',
      label: 'Щоденні нагадування',
      group: 'automation',
      status: !reminders.config.enabled
        ? 'idle'
        : reminderFailed || !integrations.telegram.connected
          ? 'warn'
          : 'ok',
      metric: reminders.config.enabled
        ? `${reminders.config.sendTimeKyiv} Київ · Прострочено: ${reminders.overdueCount}`
        : 'Вимкнено',
      detail: `На сьогодні: ${reminders.todayCount} · КП без відповіді: ${reminders.staleProposalsCount}`,
      lastEventAt: reminders.config.lastSentAt || lastReminderJob?.finishedAt,
      ...(reminders.config.enabled && !integrations.telegram.connected
        ? {
            problem: 'Нагадування увімкнені, але Telegram-бот не підключений.',
            howToFix: 'Підключіть Telegram-бота у «Marketing Hub», щоб отримувати ранкові зведення по лідах.',
            targetTab: 'crm',
          }
        : reminderFailed
          ? {
              problem: `Остання спроба відправки: ${reminders.config.lastStatus}`,
              howToFix: 'Перевірте токен і chat_id у «Marketing Hub» та натисніть «Надіслати зараз» у розділі CRM.',
              targetTab: 'crm',
            }
          : { targetTab: 'crm' }),
    };

    // 6. Billboard Autopilot
    let bbStatus: NodeStatus = 'idle';
    let bbProblem: string | undefined;
    let bbFix: string | undefined;
    if (!billboard.enabled) {
      bbStatus = 'idle';
    } else if (!billboard.telegramReady && !billboard.instagramReady) {
      bbStatus = 'warn';
      bbProblem = 'Автопублікатор увімкнений, але жоден канал (Telegram / Instagram) не готовий.';
      bbFix = 'Підтвердіть рекламний Telegram-канал або підключіть Instagram у «Marketing Hub».';
    } else if (lastBillboardJob?.status === 'failed') {
      bbStatus = 'error';
      bbProblem = `Останній цикл завершився помилкою: ${lastBillboardJob.error || 'збій публікації'}`;
      bbFix = 'Перевірте imgbb API-ключ, права бота у каналі та журнал нижче.';
    } else {
      bbStatus = 'ok';
    }
    const billboardNode: SystemNode = {
      id: 'billboard',
      label: 'Billboard Autopilot',
      group: 'automation',
      status: bbStatus,
      metric: billboard.enabled
        ? `Банери: ${billboard.cachedBannersCount}/${billboard.totalBannersCount}`
        : 'На паузі',
      detail: `TG: ${billboard.telegramReady ? 'готовий' : 'ні'} · IG: ${
        billboard.instagramReady ? 'готовий' : 'ні'
      } · ImgBB: ${billboard.imgbbConfigured ? 'OK' : 'немає'}`,
      lastEventAt: lastBillboardJob?.finishedAt,
      problem: bbProblem,
      howToFix: bbFix,
      targetTab: 'marketing-hub',
    };

    // 7. Bot Lead Hunter
    const hunterNode: SystemNode = {
      id: 'hunter',
      label: 'Lead Hunter (пошук)',
      group: 'automation',
      status: lastHunterJob?.status === 'failed' ? 'error' : 'ok',
      metric: isBotHunterCycleDue() ? 'Готовий до скану' : 'Очікує інтервал',
      detail: lastHunterJob
        ? `Останній статус: ${lastHunterJob.status}`
        : 'Автопошук публічних лідів та запитів',
      lastEventAt: lastHunterJob?.finishedAt,
      ...(lastHunterJob?.status === 'failed'
        ? {
            problem: `Останній скан завершився збоєм: ${lastHunterJob.error || 'помилка'}`,
            howToFix: explainLogFix('hunter', lastHunterJob.error || ''),
            targetTab: 'finder',
          }
        : { targetTab: 'finder' }),
    };

    // 8. Instagram / Meta
    const metaExpiry = isTokenExpiringSoon(integrations.instagram.expiresAt);
    const igNode: SystemNode = {
      id: 'instagram',
      label: 'Instagram / Meta',
      group: 'channel',
      status: !integrations.instagram.connected
        ? 'idle'
        : metaExpiry === 'expired'
          ? 'error'
          : metaExpiry === 'soon'
            ? 'warn'
            : 'ok',
      metric: integrations.instagram.connected
        ? integrations.instagram.accountLabel || 'Підключено'
        : 'Не підключено',
      detail: integrations.instagram.connected
        ? `Токен: ${metaExpiry === 'expired' ? 'прострочено' : metaExpiry === 'soon' ? 'скоро закінчиться' : 'активний'}`
        : integrations.instagram.oauthConfigured
          ? 'OAuth готовий до входу'
          : 'Потрібні META_APP_ID / META_APP_SECRET або токен',
      problem:
        metaExpiry === 'expired'
          ? 'Термін дії токена Instagram/Meta закінчився.'
          : metaExpiry === 'soon'
            ? 'Токен Instagram/Meta скоро закінчиться (менше 7 днів).'
            : !integrations.instagram.connected
              ? 'Канал Instagram ще не підключено.'
              : undefined,
      howToFix:
        metaExpiry === 'expired' || metaExpiry === 'soon'
          ? 'Перепідключіть акаунт у «Marketing Hub» через Meta OAuth або оновіть Access Token.'
          : 'Підключіть Meta-акаунт у «Marketing Hub», щоб публікувати пости й банери.',
      targetTab: 'marketing-hub',
    };

    // 9. TikTok
    const tiktokExpiry = isTokenExpiringSoon(integrations.tiktok.expiresAt);
    const tiktokNode: SystemNode = {
      id: 'tiktok',
      label: 'TikTok API',
      group: 'channel',
      status: !integrations.tiktok.connected
        ? 'idle'
        : tiktokExpiry === 'expired' && !integrations.tiktok.hasRefreshToken
          ? 'error'
          : tiktokExpiry === 'soon'
            ? 'warn'
            : 'ok',
      metric: integrations.tiktok.connected
        ? integrations.tiktok.accountLabel || 'Підключено'
        : 'Не підключено',
      detail: integrations.tiktok.connected
        ? `Refresh token: ${integrations.tiktok.hasRefreshToken ? 'є' : 'немає'}`
        : integrations.tiktok.oauthConfigured
          ? 'OAuth готовий до входу'
          : 'Опціональний канал',
      problem:
        tiktokExpiry === 'expired' && !integrations.tiktok.hasRefreshToken
          ? 'Токен TikTok прострочено, refresh-токен відсутній.'
          : tiktokExpiry === 'soon'
            ? 'Токен TikTok скоро закінчиться.'
            : undefined,
      howToFix: 'Оновіть авторизацію TikTok у розділі «Marketing Hub».',
      targetTab: 'marketing-hub',
    };

    // 10. Public Proposals Tracking
    const proposalsNode: SystemNode = {
      id: 'proposals',
      label: 'Публічні КП (PDF)',
      group: 'channel',
      status: 'ok',
      metric: `Переглядів: ${totalProposalViews} · Підтверджено: ${acceptedProposals}`,
      detail: `Активних відстежуваних КП: ${proposalEvents.length}`,
      targetTab: 'crm',
    };

    const nodes: SystemNode[] = [
      apiNode,
      workersNode,
      geminiNode,
      tgNode,
      igNode,
      tiktokNode,
      proposalsNode,
      remindersNode,
      billboardNode,
      hunterNode,
    ];

    const edges: SystemEdge[] = [
      { id: 'e_api_workers', from: 'api_server', to: 'workers', status: workersNode.status },
      { id: 'e_api_gemini', from: 'api_server', to: 'gemini', status: geminiNode.status },
      { id: 'e_api_proposals', from: 'api_server', to: 'proposals', status: proposalsNode.status },
      { id: 'e_workers_tg', from: 'workers', to: 'telegram', status: tgNode.status },
      { id: 'e_workers_reminders', from: 'workers', to: 'reminders', status: remindersNode.status },
      { id: 'e_workers_billboard', from: 'workers', to: 'billboard', status: billboardNode.status },
      { id: 'e_workers_hunter', from: 'workers', to: 'hunter', status: hunterNode.status },
      { id: 'e_billboard_ig', from: 'billboard', to: 'instagram', status: igNode.status },
      { id: 'e_billboard_tg', from: 'billboard', to: 'telegram', status: tgNode.status },
      { id: 'e_hunter_gemini', from: 'hunter', to: 'gemini', status: geminiNode.status },
    ];

    const recentIssues = recentWarnErr.slice(0, 20).map((log) => ({
      ...log,
      howToFix: explainLogFix(log.scope, log.message),
    }));

    res.json({
      checkedAt,
      uptimeSec,
      memoryRssMb,
      backend: storeBackend,
      nodes,
      edges,
      recentIssues,
      recentJobs: jobsSnap.recentHistory.slice(0, 15),
    });
    } catch (err) {
      logError('health.live_health', err);
      res.status(500).json({ error: 'Не вдалося зібрати стан системи.' });
    }
  });

  router.post('/api/system/live-health/probe-ai', async (_req: Request, res: Response) => {
    const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
    if (!apiKey) {
      lastAiProbe = {
        ok: false,
        latencyMs: 0,
        model: 'none',
        checkedAt: new Date().toISOString(),
        error: 'GEMINI_API_KEY не налаштований у Secrets.',
      };
      res.status(400).json(lastAiProbe);
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const candidates = ['gemini-3.5-flash-lite', 'gemini-helium'];
    const started = Date.now();
    let lastErr: unknown;

    for (const model of candidates) {
      try {
        await ai.models.generateContent({
          model,
          contents: 'Reply with OK',
        });
        const latencyMs = Date.now() - started;
        lastAiProbe = {
          ok: true,
          latencyMs,
          model,
          checkedAt: new Date().toISOString(),
        };
        logInfo('health.ai_probe', `Gemini probe succeeded (${model})`, { latencyMs });
        res.json(lastAiProbe);
        return;
      } catch (err) {
        lastErr = err;
      }
    }

    const latencyMs = Date.now() - started;
    const msg = formatGeminiError(lastErr);
    lastAiProbe = {
      ok: false,
      latencyMs,
      model: candidates[0],
      checkedAt: new Date().toISOString(),
      error: msg,
    };
    res.status(502).json(lastAiProbe);
  });

  return router;
}
