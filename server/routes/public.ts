import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import {
  buildOpenApiSpec,
  validatePublicLeadPayload,
  type LeadWorkflowResponse,
} from '../../shared/apiContracts.ts';
import { triggerAutomationEvent } from '../automation.ts';
import {
  CrmWorkflowError,
  defaultFirestoreCrmClient,
  type FirestoreCrmClient,
} from '../firestoreRest.ts';
import { sendTelegramMessage } from '../integrations.ts';
import { getCorrelationId, logWarn } from '../logger.ts';
import {
  recordPublicProposalEvent,
  SHARE_TOKEN_REGEX,
} from '../proposalsAndReminders.ts';
import {
  getSecurityReadiness,
  normalizeClientIp,
  verifyOptionalAppCheck,
  type AppCheckVerifierLike,
} from '../security.ts';
import { nowIso, stateStore } from '../stateStore.ts';
import { getRequestHostOrigin, isPlausibleContactInfo, sanitizeText } from './utils.ts';

export interface PublicRouterOptions {
  appCheckVerifier?: AppCheckVerifierLike;
  firestoreClient?: FirestoreCrmClient;
}

export function createPublicRouter(options: PublicRouterOptions = {}): Router {
  const router = Router();
  const firestoreClient = options.firestoreClient || defaultFirestoreCrmClient;

  router.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'NEXORA DIGITAL LAB',
      timestamp: nowIso(),
      correlationId: getCorrelationId(),
      stateStore: stateStore.getStatus(),
      security: getSecurityReadiness(),
    });
  });

  router.get('/api/openapi.json', (req: Request, res: Response) => {
    res.json(buildOpenApiSpec(getRequestHostOrigin(req) || ''));
  });

  router.post(
    ['/api/public/leads', '/api/public/inquiries', '/api/public/notify-lead'],
    async (req: Request, res: Response) => {
      const appCheckResult = await verifyOptionalAppCheck(req, options.appCheckVerifier);
      if (!appCheckResult.ok) {
        res.status(403).json({
          error: appCheckResult.error || 'Помилка перевірки Firebase App Check.',
          code: appCheckResult.code || 'APP_CHECK_FAILED',
        });
        return;
      }

      const validated = validatePublicLeadPayload(req.body);
      if (!validated.ok) {
        res.status(validated.status).json({
          error: validated.error,
          code: validated.code,
        });
        return;
      }

      const data = validated.data;
      if (!isPlausibleContactInfo(data.contactInfo)) {
        res.status(400).json({
          error: 'Вкажіть назву компанії/ім’я та коректний контакт.',
          code: 'VALIDATION_ERROR',
        });
        return;
      }

      const clientIp = normalizeClientIp(req);
      const minuteRl = await stateStore.consumeRateLimitAsync(`public_inq_min:${clientIp}`, 5, 60_000);
      if (!minuteRl.allowed) {
        res.setHeader('Retry-After', String(minuteRl.retryAfterSec));
        res.status(429).json({
          error: 'Забагато запитів з вашої адреси. Будь ласка, спробуйте через хвилину.',
          code: 'RATE_LIMIT_EXCEEDED',
        });
        return;
      }

      const hourRl = await stateStore.consumeRateLimitAsync(`public_inq_hour:${clientIp}`, 20, 3_600_000);
      if (!hourRl.allowed) {
        res.setHeader('Retry-After', String(hourRl.retryAfterSec));
        res.status(429).json({
          error: 'Перевищено годинний ліміт заявок з вашої адреси. Спробуйте пізніше.',
          code: 'RATE_LIMIT_EXCEEDED',
        });
        return;
      }

      const contactHash = crypto
        .createHash('sha256')
        .update(data.contactInfo.toLowerCase())
        .digest('hex')
        .slice(0, 20);
      const contactRl = await stateStore.consumeRateLimitAsync(
        `public_inq_contact:${contactHash}`,
        4,
        600_000
      );
      if (!contactRl.allowed) {
        res.status(429).json({
          error: 'Для цього контакту вже зафіксовано кілька заявок. Очікуйте на відповідь менеджера.',
          code: 'CONTACT_RATE_LIMIT_EXCEEDED',
        });
        return;
      }

      if (data.leadId) {
        const freshId = await stateStore.registerDeduplicationAsync(`lead:${data.leadId}`, 60_000);
        if (!freshId) {
          const dupPayload: LeadWorkflowResponse = {
            ok: true,
            id: data.leadId,
            leadSaved: true,
            telegramSent: false,
            crmAutomationOk: true,
            automationResults: [],
            deduplicated: true,
            sent: false,
            message: 'Заявку вже зафіксовано раніше (дедуплікація).',
          };
          res.json(dupPayload);
          return;
        }
      }

      const fingerprintHash = crypto
        .createHash('sha256')
        .update(
          `${(data.companyName || '').toLowerCase()}|${data.contactInfo.toLowerCase()}|${(data.needs || '').toLowerCase().slice(0, 160)}`
        )
        .digest('hex');
      const freshFingerprint = await stateStore.registerDeduplicationAsync(
        `fp:${fingerprintHash}`,
        5 * 60_000
      );
      if (!freshFingerprint) {
        const dupPayload: LeadWorkflowResponse = {
          ok: true,
          id: data.leadId || '',
          leadSaved: Boolean(data.leadId),
          telegramSent: false,
          crmAutomationOk: true,
          automationResults: [],
          deduplicated: true,
          sent: false,
          message: 'Дублікат заявки за останні 5 хвилин ігноровано.',
        };
        res.json(dupPayload);
        return;
      }

      const rawAppCheckHeader = req.headers['x-firebase-appcheck'];
      const appCheckToken =
        typeof rawAppCheckHeader === 'string' && rawAppCheckHeader.trim()
          ? rawAppCheckHeader.trim()
          : undefined;

      const isExplicitServerCreateRoute =
        req.path === '/api/public/leads' ||
        req.path === '/api/public/inquiries' ||
        (req.body as Record<string, unknown>)?.createLeadOnServer === true;

      if (isExplicitServerCreateRoute) {
        try {
          const outcome = await firestoreClient.createPublicLeadAndWorkflow({
            id: data.leadId,
            companyName: data.companyName || data.contactName,
            contactName: data.contactName,
            contactInfo: data.contactInfo,
            category: data.category || 'Локальний малий бізнес',
            needs: data.needs || '',
            potentialAmount: data.budgetUah || 0,
            serviceId: data.serviceId,
            serviceName: data.serviceName,
            appCheckToken,
          });

          const statusParts = ['Лід збережено у CRM'];
          statusParts.push(outcome.telegramSent ? 'Telegram-сповіщення надіслано' : 'Telegram-сповіщення не доставлено');
          statusParts.push(outcome.crmAutomationOk ? 'автоматизація lead.created виконана' : 'помилка автоматизації CRM');

          const responsePayload: LeadWorkflowResponse = {
            ok: true,
            id: outcome.id,
            leadSaved: outcome.leadSaved,
            telegramSent: outcome.telegramSent,
            ...(outcome.telegramError ? { telegramError: outcome.telegramError } : {}),
            crmAutomationOk: outcome.crmAutomationOk,
            ...(outcome.crmError ? { crmError: outcome.crmError } : {}),
            automationResults: outcome.automationResults,
            sent: outcome.telegramSent,
            message: `${statusParts.join('; ')}.`,
            lead: outcome.lead,
          };
          res.json(responsePayload);
          return;
        } catch (err) {
          if (err instanceof CrmWorkflowError) {
            res.status(err.status).json({
              ok: false,
              leadSaved: false,
              telegramSent: false,
              crmAutomationOk: false,
              automationResults: [],
              error: err.message,
              code: err.code,
            });
            return;
          }
          logWarn(
            'public.lead_create',
            err instanceof Error ? err.message : 'Помилка серверного створення публічного ліда'
          );
          res.status(502).json({
            ok: false,
            leadSaved: false,
            telegramSent: false,
            crmAutomationOk: false,
            automationResults: [],
            error: 'Не вдалося зберегти заявку в CRM на сервері.',
            code: 'CRM_CREATE_FAILED',
          });
          return;
        }
      }

      // Legacy notify-lead hook when client has already created leadId or calls notify-only
      const promoLine =
        data.utmSource || data.utmCampaign
          ? `Рекламне джерело: ${[data.utmSource, data.utmCampaign].filter(Boolean).join(' / ')}`
          : '';

      const tgText = [
        'NEXORA DIGITAL LAB — Нова заявка з сайту',
        data.contactName && data.contactName !== data.companyName
          ? `Контактна особа: ${data.contactName}`
          : '',
        `Клієнт / Компанія: ${data.companyName || data.contactName}`,
        `Контакт: ${data.contactInfo}`,
        `Послуга: ${data.serviceName || 'Послуга NEXORA'}`,
        data.budgetUah && data.budgetUah > 0 ? `Орієнтовний бюджет: ${data.budgetUah} ₴` : '',
        data.leadId ? `ID в CRM: ${data.leadId}` : '',
        promoLine,
        `Запит: ${data.needs || 'без додаткового опису'}`,
      ]
        .filter(Boolean)
        .join('\n');

      let telegramSent = false;
      let telegramError: string | undefined;
      try {
        const tgRes = await sendTelegramMessage(tgText);
        telegramSent = tgRes.sent;
        if (!tgRes.sent) {
          telegramError = tgRes.reason || 'Telegram сповіщення не надіслано.';
        }
      } catch (err) {
        telegramSent = false;
        telegramError = err instanceof Error ? err.message : 'Помилка відправки Telegram.';
      }

      let crmAutomationOk = true;
      let crmError: string | undefined;
      let automationResults: LeadWorkflowResponse['automationResults'] = [];
      try {
        const execResults = await triggerAutomationEvent('lead.created', {
          leadId: data.leadId || '',
          companyName: data.companyName || data.contactName,
          contactInfo: data.contactInfo,
          needs: data.needs || '',
          potentialAmount: data.budgetUah || 0,
          serviceId: data.serviceId,
          serviceName: data.serviceName,
          skipTelegram: true,
        });
        automationResults = execResults.map((r) => ({
          ruleId: r.ruleId,
          ruleName: r.ruleName,
          actionType: r.actionType,
          status: r.status,
          detail: r.detail,
        }));
        const failed = execResults.filter((r) => r.status === 'Помилка');
        if (failed.length > 0) {
          crmAutomationOk = false;
          crmError = failed.map((f) => f.detail).join('; ');
        }
      } catch (err) {
        crmAutomationOk = false;
        crmError = err instanceof Error ? err.message : 'Помилка автоматизації CRM.';
      }

      const responsePayload: LeadWorkflowResponse = {
        ok: true,
        id: data.leadId || '',
        leadSaved: Boolean(data.leadId),
        telegramSent,
        ...(telegramError ? { telegramError } : {}),
        crmAutomationOk,
        ...(crmError ? { crmError } : {}),
        automationResults,
        sent: telegramSent,
        message: telegramSent
          ? 'Сповіщення в Telegram успішно надіслано.'
          : telegramError || 'Сповіщення не надіслано.',
      };
      res.json(responsePayload);
    }
  );

  router.post('/api/public/proposals/:token/event', async (req: Request, res: Response) => {
    const token = sanitizeText(req.params.token, 80);
    if (!SHARE_TOKEN_REGEX.test(token)) {
      res.status(400).json({ error: 'Некоректний токен пропозиції.', code: 'INVALID_TOKEN' });
      return;
    }

    const eventRaw = sanitizeText(req.body?.event, 20);
    if (eventRaw !== 'viewed' && eventRaw !== 'accepted') {
      res.status(400).json({ error: 'Невідома подія пропозиції.', code: 'INVALID_EVENT' });
      return;
    }

    const clientIp = normalizeClientIp(req);
    const rl = await stateStore.consumeRateLimitAsync(
      `prop_evt:${clientIp}:${token.slice(0, 12)}`,
      eventRaw === 'accepted' ? 5 : 15,
      600_000
    );
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({
        error: 'Забагато запитів. Спробуйте за кілька хвилин.',
        code: 'RATE_LIMIT_EXCEEDED',
      });
      return;
    }

    try {
      const outcome = await recordPublicProposalEvent({
        token,
        event: eventRaw,
        invoiceId: sanitizeText(req.body?.invoiceId, 128),
        invoiceNumber: sanitizeText(req.body?.invoiceNumber, 64),
        clientCompany: sanitizeText(req.body?.clientCompany, 160),
        totalAmount: Number(req.body?.totalAmount) || 0,
        acceptedByName: sanitizeText(req.body?.acceptedByName, 120),
        acceptedContact: sanitizeText(req.body?.acceptedContact, 180),
        acceptedComment: sanitizeText(req.body?.acceptedComment, 600),
      });

      res.json({
        ok: outcome.ok,
        accepted: outcome.state.accepted,
        acceptedAt: outcome.state.acceptedAt,
        viewedCount: outcome.state.viewedCount,
        telegramSent: outcome.telegramSent,
      });
    } catch (err) {
      logWarn('public.proposal_event', err instanceof Error ? err.message : 'Event error');
      res.status(500).json({ error: 'Не вдалося зафіксувати подію пропозиції.' });
    }
  });

  return router;
}
