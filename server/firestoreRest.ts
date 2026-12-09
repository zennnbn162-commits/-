import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AdminLeadCreateRequest, LeadAutomationExecutionItem } from '../shared/apiContracts.ts';
import { triggerAutomationEvent } from './automation.ts';
import { httpRequest } from './httpClient.ts';
import { sendTelegramMessage } from './integrations.ts';
import { logWarn } from './logger.ts';

export interface FirestoreConfigTarget {
  projectId: string;
  databaseId: string;
}

type FirestoreScalarValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreScalarValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreScalarValue> } };

interface FirestoreDocumentPayload {
  name?: string;
  fields?: Record<string, FirestoreScalarValue>;
}

export interface LeadCreateInput {
  id?: string;
  company_name: string;
  contact_name: string;
  contact_info: string;
  source: string;
  category: string;
  needs: string;
  potential_amount: number;
  status: string;
  next_action: string;
  reminder_at: string;
  ai_analysis: string;
  created_at: string;
  updated_at: string;
}

export interface ServerLeadWorkflowOutcome {
  id: string;
  leadSaved: boolean;
  telegramSent: boolean;
  telegramError?: string;
  crmAutomationOk: boolean;
  crmError?: string;
  automationResults: LeadAutomationExecutionItem[];
  lead: Record<string, unknown>;
}

export interface CascadeDeleteOutcome {
  leadId: string;
  deletedInteractions: number;
  deletedInvoices: number;
  leadDeleted: boolean;
}

export interface SafeDeleteInvoiceOutcome {
  invoiceId: string;
  leadId: string;
  deleted: boolean;
}

export interface FirestoreCrmClient {
  createPublicLeadAndWorkflow(input: {
    id?: string;
    companyName: string;
    contactName: string;
    contactInfo: string;
    category: string;
    needs: string;
    potentialAmount: number;
    serviceId?: string;
    serviceName?: string;
    appCheckToken?: string;
  }): Promise<ServerLeadWorkflowOutcome>;
  createAdminLeadAndWorkflow(
    idToken: string,
    input: AdminLeadCreateRequest
  ): Promise<ServerLeadWorkflowOutcome>;
  cascadeDeleteLead(idToken: string, leadId: string): Promise<CascadeDeleteOutcome>;
  safeDeleteInvoice(idToken: string, invoiceId: string): Promise<SafeDeleteInvoiceOutcome>;
}

export class CrmWorkflowError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'CrmWorkflowError';
    this.status = status;
    this.code = code;
  }
}

export function getFirestoreTarget(): FirestoreConfigTarget {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      const projectId = (parsed.projectId || '').trim();
      const databaseId = (parsed.firestoreDatabaseId || '(default)').trim();
      if (projectId && projectId !== 'remixed-project-id') {
        return { projectId, databaseId };
      }
    }
  } catch {
    // Fallback to env below
  }

  return {
    projectId: (process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || '').trim(),
    databaseId: (process.env.FIRESTORE_DATABASE_ID || '(default)').trim(),
  };
}

function encodeFsValue(val: unknown): FirestoreScalarValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => encodeFsValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreScalarValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFsFields(obj: Record<string, unknown>): Record<string, FirestoreScalarValue> {
  const fields: Record<string, FirestoreScalarValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFsValue(v);
    }
  }
  return fields;
}

function decodeFsValue(val?: FirestoreScalarValue): unknown {
  if (!val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((item) => decodeFsValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = decodeFsValue(v);
    }
    return out;
  }
  return null;
}

function decodeFsDocument(doc: FirestoreDocumentPayload): { id: string; data: Record<string, unknown> } {
  const fullName = doc.name || '';
  const id = fullName.split('/').pop() || '';
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    data[k] = decodeFsValue(v);
  }
  return { id, data };
}

function makeDocPath(target: FirestoreConfigTarget, relativeDocPath: string): string {
  return `projects/${target.projectId}/databases/${target.databaseId}/documents/${relativeDocPath}`;
}

function makeBaseUrl(target: FirestoreConfigTarget): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    target.projectId
  )}/databases/${encodeURIComponent(target.databaseId)}/documents`;
}

function generateDocId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

function isValidFirestoreDocId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

async function fsRequest(
  url: string,
  options: {
    method?: string;
    idToken?: string;
    appCheckToken?: string;
    body?: unknown;
  } = {}
): Promise<{ ok: boolean; status: number; data: unknown; errorMessage?: string }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.idToken) {
    headers['Authorization'] = `Bearer ${options.idToken}`;
  }
  if (options.appCheckToken) {
    headers['X-Firebase-AppCheck'] = options.appCheckToken;
  }

  const res = await httpRequest(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    timeoutMs: 10_000,
    allowedHosts: ['firestore.googleapis.com'],
    operation: 'firestore.rest',
  });

  const rawText = await res.text();
  let parsed: unknown = {};
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    parsed = { rawText };
  }

  const errMsg =
    (parsed as { error?: { message?: string } })?.error?.message ||
    (Array.isArray(parsed)
      ? (parsed[0] as { error?: { message?: string } })?.error?.message
      : undefined);

  return {
    ok: res.ok,
    status: res.status,
    data: parsed,
    errorMessage: errMsg,
  };
}

async function runCollectionQuery(
  target: FirestoreConfigTarget,
  idToken: string,
  collectionId: string,
  filter?: { field: string; value: string | number }
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId }],
  };
  if (filter) {
    structuredQuery.where = {
      fieldFilter: {
        field: { fieldPath: filter.field },
        op: 'EQUAL',
        value: encodeFsValue(filter.value),
      },
    };
  }

  const res = await fsRequest(`${makeBaseUrl(target)}:runQuery`, {
    method: 'POST',
    idToken,
    body: { structuredQuery },
  });
  if (!res.ok) {
    throw new CrmWorkflowError(
      res.errorMessage || `Помилка читання Firestore (${collectionId}).`,
      res.status >= 400 && res.status < 600 ? res.status : 502,
      'FIRESTORE_QUERY_ERROR'
    );
  }

  const rows = Array.isArray(res.data) ? res.data : [];
  const docs: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const row of rows) {
    const doc = (row as { document?: FirestoreDocumentPayload }).document;
    if (doc?.name) {
      docs.push(decodeFsDocument(doc));
    }
  }
  return docs;
}

async function commitWrites(
  target: FirestoreConfigTarget,
  writes: Array<Record<string, unknown>>,
  options: { idToken?: string; appCheckToken?: string } = {}
): Promise<void> {
  if (writes.length === 0) return;
  const res = await fsRequest(`${makeBaseUrl(target)}:commit`, {
    method: 'POST',
    idToken: options.idToken,
    appCheckToken: options.appCheckToken,
    body: { writes },
  });
  if (!res.ok) {
    throw new CrmWorkflowError(
      res.errorMessage || `Помилка запису у Firestore (HTTP ${res.status}).`,
      res.status >= 400 && res.status < 600 ? res.status : 502,
      res.status === 403 ? 'FIRESTORE_PERMISSION_DENIED' : 'FIRESTORE_WRITE_ERROR'
    );
  }
}

export class FirestoreRestCrmClient implements FirestoreCrmClient {
  public async createPublicLeadAndWorkflow(input: {
    id?: string;
    companyName: string;
    contactName: string;
    contactInfo: string;
    category: string;
    needs: string;
    potentialAmount: number;
    serviceId?: string;
    serviceName?: string;
    appCheckToken?: string;
  }): Promise<ServerLeadWorkflowOutcome> {
    const target = getFirestoreTarget();
    if (!target.projectId) {
      throw new CrmWorkflowError(
        'Не налаштовано Firebase projectId для збереження ліда.',
        500,
        'FIREBASE_CONFIG_MISSING'
      );
    }

    const id = input.id && isValidFirestoreDocId(input.id) ? input.id : generateDocId('lead');
    const now = new Date().toISOString();
    const leadRecord: LeadCreateInput = {
      company_name: input.companyName,
      contact_name: input.contactName,
      contact_info: input.contactInfo,
      source: 'Сайт NEXORA',
      category: input.category || 'Локальний малий бізнес',
      needs: input.needs,
      potential_amount: Math.min(10_000_000, Math.max(0, Math.round(input.potentialAmount || 0))),
      status: 'Новий',
      next_action: 'Зв’язатися та уточнити деталі запиту',
      reminder_at: '',
      ai_analysis: '',
      created_at: now,
      updated_at: now,
    };

    // 1) Persist lead document in Firestore matching isValidPublicLeadCreate rule
    await commitWrites(
      target,
      [
        {
          update: {
            name: makeDocPath(target, `leads/${id}`),
            fields: encodeFsFields({ ...leadRecord }),
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
      { appCheckToken: input.appCheckToken }
    );

    // 2) Send Telegram alert in coordinated workflow (do NOT mask failure)
    const tgText = [
      'NEXORA CRM — Нова заявка з сайту',
      `Компанія: ${leadRecord.company_name}`,
      `Контактна особа: ${leadRecord.contact_name}`,
      `Контакт: ${leadRecord.contact_info}`,
      input.serviceName ? `Послуга: ${input.serviceName}` : '',
      leadRecord.potential_amount > 0 ? `Орієнтовний бюджет: ${leadRecord.potential_amount} ₴` : '',
      `Потреби: ${leadRecord.needs || 'Не вказано'}`,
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

    // 3) Run server-side lead.created automation workflow (without duplicating Telegram message)
    let crmAutomationOk = true;
    let crmError: string | undefined;
    let automationResults: LeadAutomationExecutionItem[] = [];
    try {
      const execResults = await triggerAutomationEvent('lead.created', {
        leadId: id,
        companyName: leadRecord.company_name,
        contactInfo: leadRecord.contact_info,
        needs: leadRecord.needs,
        potentialAmount: leadRecord.potential_amount,
        serviceId: input.serviceId || 'srv_complex',
        serviceName: input.serviceName || 'Цифрове рішення NEXORA',
        skipTelegram: true,
      });
      automationResults = execResults.map((r) => ({
        ruleId: r.ruleId,
        ruleName: r.ruleName,
        actionType: r.actionType,
        status: r.status,
        detail: r.detail,
      }));
      const failedRules = execResults.filter((r) => r.status === 'Помилка');
      if (failedRules.length > 0) {
        crmAutomationOk = false;
        crmError = failedRules.map((f) => f.detail).join('; ');
      }
    } catch (err) {
      crmAutomationOk = false;
      crmError = err instanceof Error ? err.message : 'Не вдалося виконати CRM-автоматизацію.';
      logWarn('crm.public_automation', crmError, { leadId: id });
    }

    return {
      id,
      leadSaved: true,
      telegramSent,
      ...(telegramError ? { telegramError } : {}),
      crmAutomationOk,
      ...(crmError ? { crmError } : {}),
      automationResults,
      lead: { id, ...leadRecord, interactions: [] },
    };
  }

  public async createAdminLeadAndWorkflow(
    idToken: string,
    input: AdminLeadCreateRequest
  ): Promise<ServerLeadWorkflowOutcome> {
    const target = getFirestoreTarget();
    if (!target.projectId) {
      throw new CrmWorkflowError(
        'Не налаштовано Firebase projectId для CRM.',
        500,
        'FIREBASE_CONFIG_MISSING'
      );
    }

    // 1) Duplicate guard across existing Firestore CRM leads
    const existingLeads = await runCollectionQuery(target, idToken, 'leads');
    const normCompany = input.company_name.trim().toLowerCase();
    const normContact = input.contact_info.trim().toLowerCase();
    const isGenericContact =
      normContact.includes('потребує уточнення') || normContact === '—' || normContact === '-';

    const dup = existingLeads.find((row) => {
      const cName = String(row.data.company_name || '').trim().toLowerCase();
      const cInfo = String(row.data.contact_info || '').trim().toLowerCase();
      if (cName === normCompany) return true;
      if (!isGenericContact && cInfo === normContact) return true;
      return false;
    });

    if (dup) {
      throw new CrmWorkflowError(
        `Клієнт «${String(dup.data.company_name || input.company_name)}» вже збережений у CRM.`,
        409,
        'LEAD_DUPLICATE'
      );
    }

    // 2) Create lead document in Firestore with server timestamps
    const id = generateDocId('lead');
    const now = new Date().toISOString();
    const leadRecord: LeadCreateInput = {
      company_name: input.company_name,
      contact_name: input.contact_name || input.company_name,
      contact_info: input.contact_info,
      source: input.source || 'Ручне додавання',
      category: input.category || 'Локальний малий бізнес',
      needs: input.needs || '',
      potential_amount: Math.max(0, Math.round(input.potential_amount || 0)),
      status: 'Новий',
      next_action: input.next_action || '',
      reminder_at: input.reminder_at || '',
      ai_analysis: input.ai_analysis || '',
      created_at: now,
      updated_at: now,
    };

    await commitWrites(
      target,
      [
        {
          update: {
            name: makeDocPath(target, `leads/${id}`),
            fields: encodeFsFields({ ...leadRecord }),
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
      { idToken }
    );

    // 3) Run Telegram notification + Firestore lead.created automation workflow
    let telegramSent = false;
    let telegramError: string | undefined;
    let crmAutomationOk = true;
    let crmError: string | undefined;
    const automationResults: LeadAutomationExecutionItem[] = [];

    // 3a) Fetch enabled Firestore automation_rules for lead.created
    let rules: Array<{ id: string; data: Record<string, unknown> }> = [];
    try {
      const allRules = await runCollectionQuery(target, idToken, 'automation_rules', {
        field: 'trigger_event',
        value: 'lead.created',
      });
      rules = allRules.filter((r) => Number(r.data.is_enabled) === 1);
    } catch (err) {
      crmAutomationOk = false;
      crmError = err instanceof Error ? err.message : 'Не вдалося завантажити правила автоматизації CRM.';
    }

    // Execute Telegram alert even if no Firestore rule is explicitly seeded yet, or via the rule
    const hasTgRule = rules.some((r) => String(r.data.action_type) === 'telegram_notify_and_log');
    if (!hasTgRule) {
      try {
        const tgRes = await sendTelegramMessage(
          `NEXORA CRM — Новий лід (${leadRecord.source})\nКомпанія: ${leadRecord.company_name}\nКонтакт: ${leadRecord.contact_info}\nЗапит: ${leadRecord.needs || '—'}`
        );
        telegramSent = tgRes.sent;
        if (!tgRes.sent) telegramError = tgRes.reason;
      } catch (err) {
        telegramSent = false;
        telegramError = err instanceof Error ? err.message : 'Помилка Telegram.';
      }
    }

    const crmWrites: Array<Record<string, unknown>> = [];

    for (const rule of rules) {
      const actionType = String(rule.data.action_type || '');
      const ruleName = String(rule.data.name || rule.id);
      let status = 'Виконано';
      let detail = '';

      try {
        if (actionType === 'telegram_notify_and_log') {
          const tgRes = await sendTelegramMessage(
            `NEXORA CRM — Нова заявка\nКомпанія: ${leadRecord.company_name}\nКонтакт: ${leadRecord.contact_info}\nЗапит: ${leadRecord.needs || 'Запит у CRM'}`
          );
          telegramSent = tgRes.sent;
          if (tgRes.sent) {
            detail = `Сповіщення в Telegram доставлено для «${leadRecord.company_name}».`;
          } else {
            telegramError = tgRes.reason || 'Telegram недоступний';
            status = 'Виконано (без Telegram)';
            detail = `Лід «${leadRecord.company_name}» збережено. Telegram: ${telegramError}`;
          }
        } else if (actionType === 'prepare_proposal_draft') {
          const existingInvoices = await runCollectionQuery(target, idToken, 'invoices', {
            field: 'lead_id',
            value: id,
          });
          if (existingInvoices.length === 0) {
            const invId = generateDocId('inv');
            const invNum = `KP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
            const draftAmount = Math.max(1, leadRecord.potential_amount || 18000);
            const invTimestamp = new Date().toISOString();
            crmWrites.push({
              update: {
                name: makeDocPath(target, `invoices/${invId}`),
                fields: encodeFsFields({
                  invoice_number: invNum,
                  lead_id: id,
                  service_id: input.service_id || 'srv_complex',
                  company_name: leadRecord.company_name,
                  contact_info: leadRecord.contact_info,
                  title: `Комерційна пропозиція для ${leadRecord.company_name.slice(0, 120)}`,
                  items: [
                    {
                      name: input.service_name || 'Цифрове рішення NEXORA',
                      amount: draftAmount,
                    },
                  ],
                  total_amount: draftAmount,
                  status: 'Чернетка',
                  idempotency_key: `auto_${id}`,
                  ai_proposal_text: '',
                  paid_at: '',
                  created_at: invTimestamp,
                }),
              },
              currentDocument: { exists: false },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            });
            detail = `Створено чернетку КП/рахунку ${invNum} для «${leadRecord.company_name}».`;
          } else {
            detail = `Для «${leadRecord.company_name}» вже існує активна пропозиція.`;
          }
        } else {
          detail = `Сценарій ${actionType} оброблено.`;
        }
      } catch (err) {
        status = 'Помилка';
        detail = err instanceof Error ? err.message : 'Помилка виконання правила CRM.';
        crmAutomationOk = false;
        crmError = detail;
      }

      const logAt = new Date().toISOString();
      const logId = generateDocId('log');
      crmWrites.push({
        update: {
          name: makeDocPath(target, `automation_rules/${rule.id}`),
          fields: encodeFsFields({
            ...rule.data,
            runs_count: Number(rule.data.runs_count || 0) + 1,
            last_run_at: logAt,
          }),
        },
        updateMask: {
          fieldPaths: ['runs_count', 'last_run_at', 'updatedAt'],
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
      crmWrites.push({
        update: {
          name: makeDocPath(target, `automation_logs/${logId}`),
          fields: encodeFsFields({
            rule_id: rule.id,
            rule_name: ruleName.slice(0, 160),
            trigger_event: 'lead.created',
            status: status.slice(0, 60),
            retries: 0,
            detail: detail.slice(0, 600),
            created_at: logAt,
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      });

      automationResults.push({
        ruleId: rule.id,
        ruleName,
        actionType,
        status,
        detail,
      });
    }

    if (crmWrites.length > 0) {
      try {
        await commitWrites(target, crmWrites, { idToken });
      } catch (err) {
        crmAutomationOk = false;
        crmError =
          err instanceof Error
            ? err.message
            : 'Не вдалося зберегти чернетку КП або журнал автоматизації у Firestore.';
      }
    }

    return {
      id,
      leadSaved: true,
      telegramSent,
      ...(telegramError ? { telegramError } : {}),
      crmAutomationOk,
      ...(crmError ? { crmError } : {}),
      automationResults,
      lead: { id, ...leadRecord, interactions: [] },
    };
  }

  public async cascadeDeleteLead(idToken: string, leadId: string): Promise<CascadeDeleteOutcome> {
    if (!isValidFirestoreDocId(leadId)) {
      throw new CrmWorkflowError('Некоректний ідентифікатор ліда.', 400, 'INVALID_LEAD_ID');
    }
    const target = getFirestoreTarget();
    if (!target.projectId) {
      throw new CrmWorkflowError('Не налаштовано Firebase projectId.', 500, 'FIREBASE_CONFIG_MISSING');
    }

    // 1. List interactions subcollection under leads/{leadId}/interactions
    const intRes = await fsRequest(
      `${makeBaseUrl(target)}/leads/${encodeURIComponent(leadId)}/interactions?pageSize=200`,
      { method: 'GET', idToken }
    );
    const intDocs = intRes.ok
      ? ((intRes.data as { documents?: FirestoreDocumentPayload[] }).documents || [])
      : [];

    // 2. Find all invoices linked to this lead_id so nothing becomes orphaned
    const linkedInvoices = await runCollectionQuery(target, idToken, 'invoices', {
      field: 'lead_id',
      value: leadId,
    });

    const writes: Array<Record<string, unknown>> = [];
    for (const docItem of intDocs) {
      if (docItem.name) {
        writes.push({ delete: docItem.name });
      }
    }
    for (const inv of linkedInvoices) {
      writes.push({ delete: makeDocPath(target, `invoices/${inv.id}`) });
    }
    writes.push({ delete: makeDocPath(target, `leads/${leadId}`) });

    await commitWrites(target, writes, { idToken });

    return {
      leadId,
      deletedInteractions: intDocs.length,
      deletedInvoices: linkedInvoices.length,
      leadDeleted: true,
    };
  }

  public async safeDeleteInvoice(
    idToken: string,
    invoiceId: string
  ): Promise<SafeDeleteInvoiceOutcome> {
    if (!isValidFirestoreDocId(invoiceId)) {
      throw new CrmWorkflowError('Некоректний ідентифікатор рахунку.', 400, 'INVALID_INVOICE_ID');
    }
    const target = getFirestoreTarget();
    if (!target.projectId) {
      throw new CrmWorkflowError('Не налаштовано Firebase projectId.', 500, 'FIREBASE_CONFIG_MISSING');
    }

    const invRes = await fsRequest(
      `${makeBaseUrl(target)}/invoices/${encodeURIComponent(invoiceId)}`,
      { method: 'GET', idToken }
    );
    if (invRes.status === 404) {
      throw new CrmWorkflowError('Рахунок не знайдено.', 404, 'INVOICE_NOT_FOUND');
    }
    if (!invRes.ok) {
      throw new CrmWorkflowError(
        invRes.errorMessage || 'Не вдалося перевірити рахунок у Firestore.',
        invRes.status,
        'FIRESTORE_READ_ERROR'
      );
    }

    const decoded = decodeFsDocument(invRes.data as FirestoreDocumentPayload);
    const invStatus = String(decoded.data.status || '');
    const leadId = String(decoded.data.lead_id || '');

    if (invStatus === 'Оплачено' && leadId) {
      const leadRes = await fsRequest(
        `${makeBaseUrl(target)}/leads/${encodeURIComponent(leadId)}`,
        { method: 'GET', idToken }
      );
      if (leadRes.ok) {
        throw new CrmWorkflowError(
          'Оплачений рахунок заборонено видаляти окремо, поки існує пов’язаний клієнт у CRM.',
          409,
          'PAID_INVOICE_PROTECTED'
        );
      }
    }

    await commitWrites(
      target,
      [{ delete: makeDocPath(target, `invoices/${invoiceId}`) }],
      { idToken }
    );

    return {
      invoiceId,
      leadId,
      deleted: true,
    };
  }
}

export const defaultFirestoreCrmClient = new FirestoreRestCrmClient();
