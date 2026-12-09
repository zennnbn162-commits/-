import { Router, type Request, type Response } from 'express';
import {
  validateAdminLeadCreatePayload,
  type CascadeDeleteLeadResponse,
  type LeadWorkflowResponse,
  type SafeDeleteInvoiceResponse,
} from '../../shared/apiContracts.ts';
import {
  CrmWorkflowError,
  defaultFirestoreCrmClient,
  type FirestoreCrmClient,
} from '../firestoreRest.ts';
import { logError } from '../logger.ts';
import { extractBearerToken, sanitizeText } from './utils.ts';

export interface CrmRouterOptions {
  firestoreClient?: FirestoreCrmClient;
}

export function createCrmRouter(options: CrmRouterOptions = {}): Router {
  const router = Router();
  const firestoreClient = options.firestoreClient || defaultFirestoreCrmClient;

  router.post('/api/crm/leads', async (req: Request, res: Response) => {
    const idToken = extractBearerToken(req);
    if (!idToken) {
      res.status(401).json({
        error: 'Відсутній Bearer-токен адміністратора для CRM-операції.',
        code: 'AUTH_MISSING_TOKEN',
      });
      return;
    }

    const validated = validateAdminLeadCreatePayload(req.body);
    if (!validated.ok) {
      res.status(validated.status).json({
        error: validated.error,
        code: validated.code,
      });
      return;
    }

    try {
      const outcome = await firestoreClient.createAdminLeadAndWorkflow(idToken, validated.data);
      const statusParts = ['Лід збережено у CRM'];
      statusParts.push(outcome.telegramSent ? 'Telegram надіслано' : 'Telegram не надіслано');
      statusParts.push(outcome.crmAutomationOk ? 'автоматизація lead.created виконана' : 'помилка автоматизації CRM');

      const payload: LeadWorkflowResponse = {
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
      res.json(payload);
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
      logError('crm.create_lead', err);
      res.status(502).json({
        ok: false,
        leadSaved: false,
        telegramSent: false,
        crmAutomationOk: false,
        automationResults: [],
        error: 'Не вдалося створити ліда у Firestore через серверний workflow.',
        code: 'CRM_CREATE_FAILED',
      });
    }
  });

  router.delete('/api/crm/leads/:id', async (req: Request, res: Response) => {
    const idToken = extractBearerToken(req);
    if (!idToken) {
      res.status(401).json({
        error: 'Відсутній Bearer-токен адміністратора.',
        code: 'AUTH_MISSING_TOKEN',
      });
      return;
    }

    const leadId = sanitizeText(req.params.id, 128);
    try {
      const out = await firestoreClient.cascadeDeleteLead(idToken, leadId);
      const responsePayload: CascadeDeleteLeadResponse = {
        ok: true,
        leadId: out.leadId,
        deletedInteractions: out.deletedInteractions,
        deletedInvoices: out.deletedInvoices,
        leadDeleted: out.leadDeleted,
        message: `Клієнта видалено разом із ${out.deletedInteractions} взаємодіями та ${out.deletedInvoices} пов’язаними рахунками.`,
      };
      res.json(responsePayload);
    } catch (err) {
      if (err instanceof CrmWorkflowError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      logError('crm.cascade_delete_lead', err, { leadId });
      res.status(502).json({
        error: 'Не вдалося каскадно видалити ліда та пов’язані записи.',
        code: 'CRM_CASCADE_DELETE_FAILED',
      });
    }
  });

  router.delete('/api/crm/invoices/:id', async (req: Request, res: Response) => {
    const idToken = extractBearerToken(req);
    if (!idToken) {
      res.status(401).json({
        error: 'Відсутній Bearer-токен адміністратора.',
        code: 'AUTH_MISSING_TOKEN',
      });
      return;
    }

    const invoiceId = sanitizeText(req.params.id, 128);
    try {
      const out = await firestoreClient.safeDeleteInvoice(idToken, invoiceId);
      const payload: SafeDeleteInvoiceResponse = {
        ok: true,
        invoiceId: out.invoiceId,
        ...(out.leadId ? { leadId: out.leadId } : {}),
        message: 'Рахунок безпечно видалено без пошкодження картки клієнта.',
      };
      res.json(payload);
    } catch (err) {
      if (err instanceof CrmWorkflowError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      logError('crm.safe_delete_invoice', err, { invoiceId });
      res.status(502).json({
        error: 'Не вдалося безпечно видалити рахунок.',
        code: 'CRM_INVOICE_DELETE_FAILED',
      });
    }
  });

  return router;
}
