import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import { ApiRequestError, apiRequest } from './api';
import {
  DEFAULT_AUTOMATION_RULES,
  DEFAULT_SERVICES,
  INITIAL_BOTCRAFT_BOTS,
  INITIAL_CAMPAIGN_LEADS,
} from './defaultServices';
import type { StudioBrandCard } from './studioBrandCard';
import {
  LEAD_STATUSES,
  type AdCampaign,
  type AutomationLog,
  type AutomationRule,
  type BotCraftBot,
  type CascadeDeleteLeadResponse,
  type ContentItem,
  type DailyReminderSummary,
  type DashboardData,
  type IntegrationsStatus,
  type IoTMobileProject,
  type InvoiceItem,
  type LeadInteraction,
  type LeadItem,
  type LeadReminderSnapshotItem,
  type LeadStatus,
  type LeadWorkflowResponse,
  type PublicProposalItem,
  type SafeDeleteInvoiceResponse,
  type ServiceItem,
} from '../types';

function newId(prefix: string): string {
  const raw = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${raw.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function toInt(val: unknown, fallback = 0, max = 100000000): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, Math.round(n));
}

function clip(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

let bootstrapPromise: Promise<void> | null = null;

export async function ensureInitialDataBootstrapped(): Promise<void> {
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = (async () => {
    const markerRef = doc(db, 'system', 'bootstrap');
    let markerSnap;
    try {
      markerSnap = await getDoc(markerRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, 'system/bootstrap');
    }

    if (markerSnap.exists()) {
      return;
    }

    const existingServicesSnap = await getDocs(
      query(collection(db, 'services'), limit(1))
    ).catch((error) => handleFirestoreError(error, OperationType.LIST, 'services'));
    const existingRulesSnap = await getDocs(
      query(collection(db, 'automation_rules'), limit(1))
    ).catch((error) => handleFirestoreError(error, OperationType.LIST, 'automation_rules'));
    const existingLeadsSnap = await getDocs(
      query(collection(db, 'leads'), limit(1))
    ).catch((error) => handleFirestoreError(error, OperationType.LIST, 'leads'));
    const existingBotsSnap = await getDocs(
      query(collection(db, 'botcraft_bots'), limit(1))
    ).catch((error) => handleFirestoreError(error, OperationType.LIST, 'botcraft_bots'));

    const now = nowIso();
    const batch = writeBatch(db);

    if (existingServicesSnap.empty) {
      for (const s of DEFAULT_SERVICES) {
        batch.set(doc(db, 'services', s.id), {
          sort_order: toInt(s.sort_order, 1),
          name: clip(s.name, 140),
          category: clip(s.category, 80),
          summary: clip(s.summary, 600),
          deliverables: s.deliverables.slice(0, 12),
          price_uah: toInt(s.price_uah, 0),
          billing_type: clip(s.billing_type, 40),
          client_problem: clip(s.client_problem || '', 800),
          timeline: clip(s.timeline || '', 120),
          proposal_template: clip(s.proposal_template || '', 5000),
          cta_label: clip(s.cta_label || 'Замовити послугу', 80),
          is_active: s.is_active === 0 ? 0 : 1,
          updated_at: now,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (existingRulesSnap.empty) {
      for (const r of DEFAULT_AUTOMATION_RULES) {
        batch.set(doc(db, 'automation_rules', r.id), {
          name: clip(r.name, 160),
          trigger_event: clip(r.trigger_event, 60),
          condition_desc: clip(r.condition_desc, 250),
          action_type: clip(r.action_type, 80),
          is_enabled: 1,
          runs_count: 0,
          last_run_at: '',
          created_at: now,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (existingLeadsSnap.empty) {
      for (const l of INITIAL_CAMPAIGN_LEADS) {
        batch.set(doc(db, 'leads', l.id), {
          company_name: clip(l.company_name, 160),
          contact_name: clip(l.contact_name, 120),
          contact_info: clip(l.contact_info, 180),
          source: clip(l.source, 80),
          category: clip(l.category, 100),
          needs: clip(l.needs, 1500),
          potential_amount: toInt(l.potential_amount, 14000),
          status: 'Новий',
          next_action: clip(l.next_action, 250),
          reminder_at: '',
          ai_analysis: clip(l.ai_analysis, 3000),
          created_at: now,
          updated_at: now,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (existingBotsSnap.empty) {
      for (const b of INITIAL_BOTCRAFT_BOTS) {
        batch.set(doc(db, 'botcraft_bots', b.id), {
          name: clip(b.name, 120),
          username: clip(b.username, 80),
          template: clip(b.template, 80),
          tariff: b.tariff,
          monthly_price: toInt(b.monthly_price, 1900),
          status: b.status,
          welcome_message: clip(b.welcome_message, 1000),
          preview_image: clip(b.preview_image, 300),
          menu: b.menu.slice(0, 20),
          catalog: b.catalog.slice(0, 30),
          orders_count: 0,
          has_token: 0,
          created_at: now,
          updated_at: now,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    batch.set(markerRef, {
      bootstrapped: true,
      seeded_at: now,
      createdAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (error) {
      bootstrapPromise = null;
      handleFirestoreError(error, OperationType.WRITE, 'system/bootstrap');
    }
  })();

  return bootstrapPromise;
}

// --- Public Services & Lead Capture ---

export async function fetchPublicServices(): Promise<ServiceItem[]> {
  try {
    const q = query(collection(db, 'services'), where('is_active', '==', 1));
    const snap = await getDocs(q);
    if (snap.empty) {
      return DEFAULT_SERVICES.filter((s) => s.is_active === 1);
    }
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ServiceItem, 'id'>),
    }));
    return items.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  } catch {
    // Public visitors gracefully fall back to default catalog if Firestore hasn't been seeded yet
    return DEFAULT_SERVICES.filter((s) => s.is_active === 1);
  }
}

export async function submitPublicLead(input: {
  companyName: string;
  contactName: string;
  contactInfo: string;
  category: string;
  serviceId: string;
  budgetUah: number;
  needs: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  _hp?: string;
  submittedAfterMs?: number;
}): Promise<LeadWorkflowResponse> {
  if (typeof input._hp === 'string' && input._hp.trim().length > 0) {
    throw new Error('Запит відхилено перевіркою захисту форми.');
  }

  const contactName = clip(input.contactName, 120);
  const contactInfo = clip(input.contactInfo, 180);
  if (!contactName || contactInfo.length < 3) {
    throw new Error('Будь ласка, вкажіть ваше ім’я та контакт (Telegram, телефон або email).');
  }

  const services = await fetchPublicServices();
  const matchedService = services.find((s) => s.id === input.serviceId);
  const serviceName = matchedService?.name || 'Індивідуальне рішення';
  let potentialAmount = toInt(input.budgetUah, 0);
  if (potentialAmount === 0 && matchedService) {
    potentialAmount = toInt(matchedService.price_uah, 0);
  }

  const utmSource = clip(input.utmSource, 60);
  const utmMedium = clip(input.utmMedium, 60);
  const utmCampaign = clip(input.utmCampaign, 80);
  const utmTag = [utmSource, utmMedium, utmCampaign].filter(Boolean).join(' / ');
  const baseNeeds = clip(input.needs, 1300) || `Запит на послугу: ${serviceName}`;
  const needs = clip(utmTag ? `[Реклама: ${utmTag}] ${baseNeeds}` : baseNeeds, 1500);
  const displayCompany = clip(input.companyName, 160) || contactName;

  return apiRequest<LeadWorkflowResponse>('/api/public/leads', {
    method: 'POST',
    public: true,
    body: {
      companyName: displayCompany,
      contactName,
      contactInfo,
      category: clip(input.category, 100) || 'Локальний малий бізнес',
      serviceId: clip(input.serviceId, 64) || 'srv_complex',
      serviceName,
      budgetUah: potentialAmount,
      needs,
      utmSource,
      utmMedium,
      utmCampaign,
      _hp: input._hp || '',
      submittedAfterMs:
        typeof input.submittedAfterMs === 'number' && Number.isFinite(input.submittedAfterMs)
          ? Math.max(0, Math.round(input.submittedAfterMs))
          : undefined,
    },
  });
}

// --- Services Catalog (Admin) ---

export async function fetchAllServices(): Promise<ServiceItem[]> {
  try {
    const snap = await getDocs(collection(db, 'services'));
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ServiceItem, 'id'>),
    }));
    return list.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'services');
  }
}

export async function updateService(
  id: string,
  patch: Partial<{
    name: string;
    summary: string;
    billing_type: string;
    client_problem: string;
    timeline: string;
    proposal_template: string;
    cta_label: string;
    price_uah: number;
    is_active: number;
    deliverables: string[];
  }>
): Promise<void> {
  const payload: Record<string, unknown> = {
    updated_at: nowIso(),
    updatedAt: serverTimestamp(),
  };
  if (patch.name !== undefined) payload.name = clip(patch.name, 140) || 'Послуга';
  if (patch.summary !== undefined) payload.summary = clip(patch.summary, 600);
  if (patch.billing_type !== undefined) payload.billing_type = clip(patch.billing_type, 40) || 'Проєкт';
  if (patch.client_problem !== undefined) payload.client_problem = clip(patch.client_problem, 800);
  if (patch.timeline !== undefined) payload.timeline = clip(patch.timeline, 120);
  if (patch.proposal_template !== undefined) {
    payload.proposal_template = clip(patch.proposal_template, 5000);
  }
  if (patch.cta_label !== undefined) {
    payload.cta_label = clip(patch.cta_label, 80) || 'Замовити послугу';
  }
  if (patch.price_uah !== undefined) payload.price_uah = toInt(patch.price_uah, 0);
  if (patch.is_active !== undefined) payload.is_active = patch.is_active ? 1 : 0;
  if (patch.deliverables !== undefined) {
    payload.deliverables = patch.deliverables.map((d) => clip(d, 120)).filter(Boolean).slice(0, 12);
  }

  try {
    await updateDoc(doc(db, 'services', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `services/${id}`);
  }
}

// --- Automation Engine ---

export async function fetchAutomation(): Promise<{
  rules: AutomationRule[];
  logs: AutomationLog[];
}> {
  try {
    const [rulesSnap, logsSnap] = await Promise.all([
      getDocs(collection(db, 'automation_rules')),
      getDocs(query(collection(db, 'automation_logs'), orderBy('created_at', 'desc'), limit(40))),
    ]);
    const rules = rulesSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AutomationRule, 'id'>) }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    const logs = logsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AutomationLog, 'id'>),
    }));
    return { rules, logs };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'automation_rules');
  }
}

export async function createAutomationRule(input: {
  name: string;
  trigger_event: string;
  condition_desc: string;
  action_type: string;
}): Promise<string> {
  const name = clip(input.name, 160);
  if (!name) throw new Error('Вкажіть назву сценарію.');
  const id = newId('rule');
  const now = nowIso();
  try {
    await setDoc(doc(db, 'automation_rules', id), {
      name,
      trigger_event: clip(input.trigger_event, 60) || 'lead.created',
      condition_desc: clip(input.condition_desc, 250) || 'Усі події тригера',
      action_type: clip(input.action_type, 80) || 'telegram_notify_and_log',
      is_enabled: 1,
      runs_count: 0,
      last_run_at: '',
      created_at: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `automation_rules/${id}`);
  }
}

export async function toggleAutomationRule(id: string, isEnabled: number): Promise<void> {
  try {
    await updateDoc(doc(db, 'automation_rules', id), {
      is_enabled: isEnabled ? 1 : 0,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `automation_rules/${id}`);
  }
}

export async function triggerFirestoreAutomation(
  event: string,
  payload: Record<string, unknown>,
  token?: string | null
): Promise<Array<{ ruleId: string; status: string; detail: string }>> {
  let rules: AutomationRule[] = [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'automation_rules'),
        where('trigger_event', '==', event),
        where('is_enabled', '==', 1)
      )
    );
    rules = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AutomationRule, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'automation_rules');
  }

  const results: Array<{ ruleId: string; status: string; detail: string }> = [];

  for (const rule of rules) {
    let status = 'Виконано';
    let detail = '';

    try {
      if (rule.action_type === 'telegram_notify_and_log') {
        const company = String(payload.companyName || 'Новий клієнт');
        const contact = String(payload.contactInfo || '—');
        const needs = String(payload.needs || 'Запит з сайту');
        let sent = false;
        let reason = 'Telegram не налаштований';
        let authFailure: string | null = null;
        try {
          const data = await apiRequest<{ sent?: boolean; reason?: string }>(
            '/api/integrations/telegram/notify',
            {
              method: 'POST',
              token,
              body: {
                text: `NEXORA CRM — Нова заявка\nКомпанія: ${company}\nКонтакт: ${contact}\nЗапит: ${needs}`,
              },
            }
          );
          sent = Boolean(data.sent);
          if (data.reason) reason = data.reason;
        } catch (notifyErr) {
          if (
            notifyErr instanceof ApiRequestError &&
            (notifyErr.status === 401 || notifyErr.status === 403)
          ) {
            authFailure = notifyErr.message;
          } else if (notifyErr instanceof Error && notifyErr.message) {
            reason = notifyErr.message;
          }
        }
        if (sent) {
          detail = `Сповіщення в Telegram доставлено для «${company}».`;
        } else if (authFailure) {
          status = 'Помилка авторизації';
          detail = `Заявку «${company}» зафіксовано. Авторизація NEXORA OS: ${authFailure}`;
        } else {
          status = 'Виконано (без Telegram)';
          detail = `Заявку «${company}» зафіксовано. Telegram: ${reason}`;
        }
      } else if (rule.action_type === 'prepare_proposal_draft') {
        const leadId = String(payload.leadId || '');
        const company = String(payload.companyName || 'Клієнт');
        const amount = toInt(payload.potentialAmount, 0) || 18000;
        if (leadId) {
          const existingSnap = await getDocs(
            query(collection(db, 'invoices'), where('lead_id', '==', leadId), limit(1))
          );
          if (existingSnap.empty) {
            const invNum = `KP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
            const invId = newId('inv');
            await setDoc(doc(db, 'invoices', invId), {
              invoice_number: invNum,
              lead_id: leadId,
              service_id: clip(payload.serviceId, 64) || 'srv_complex',
              company_name: clip(company, 160),
              contact_info: clip(payload.contactInfo, 180),
              title: `Комерційна пропозиція для ${clip(company, 120)}`,
              items: [
                {
                  name: String(payload.serviceName || 'Цифрове рішення NEXORA'),
                  amount,
                },
              ],
              total_amount: Math.max(1, amount),
              status: 'Чернетка',
              idempotency_key: `auto_${leadId}`,
              ai_proposal_text: '',
              paid_at: '',
              created_at: nowIso(),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            detail = `Створено чернетку КП/рахунку ${invNum} для «${company}».`;
          } else {
            detail = `Для «${company}» вже існує активна пропозиція.`;
          }
        } else {
          detail = 'Пропущено: відсутній ID клієнта.';
        }
      } else if (rule.action_type === 'mark_lead_paid') {
        const leadId = String(payload.leadId || '');
        const invoiceNumber = String(payload.invoiceNumber || '');
        if (leadId) {
          await updateDoc(doc(db, 'leads', leadId), {
            status: 'Оплата',
            updated_at: nowIso(),
            updatedAt: serverTimestamp(),
          });
          detail = `Статус клієнта оновлено на «Оплата» (${invoiceNumber}).`;
        } else {
          detail = 'Не вказано leadId для оновлення.';
        }
      } else if (rule.action_type === 'telegram_alert_ad_efficiency') {
        const campaignName = String(payload.name || 'Кампанія');
        const spent = toInt(payload.spent, 0);
        const budget = toInt(payload.totalBudget, 0);
        const conversions = toInt(payload.conversions, 0);
        if (budget > 0 && spent / budget > 0.7 && conversions === 0) {
          detail = `Зафіксовано перевитрату по «${campaignName}» (${spent}/${budget} ₴).`;
        } else {
          detail = `Показники кампанії «${campaignName}» в межах норми.`;
        }
      } else {
        detail = `Сценарій ${rule.action_type} оброблено.`;
      }
    } catch (err) {
      status = 'Помилка';
      detail = err instanceof Error ? err.message : 'Невідома помилка автоматизації';
    }

    const now = nowIso();
    const logId = newId('log');
    try {
      await updateDoc(doc(db, 'automation_rules', rule.id), {
        runs_count: toInt(rule.runs_count, 0) + 1,
        last_run_at: now,
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'automation_logs', logId), {
        rule_id: rule.id,
        rule_name: clip(rule.name, 160),
        trigger_event: clip(event, 60),
        status: clip(status, 60),
        retries: 0,
        detail: clip(detail, 600),
        created_at: now,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'automation_logs');
    }

    results.push({ ruleId: rule.id, status, detail });
  }

  return results;
}

export async function runSingleAutomationRule(
  rule: AutomationRule,
  token: string
): Promise<Array<{ ruleId: string; status: string; detail: string }>> {
  return triggerFirestoreAutomation(
    rule.trigger_event,
    {
      companyName: 'Тестовий запуск сценарію',
      contactInfo: 'NEXORA OS',
      needs: rule.name,
      potentialAmount: 18000,
    },
    token
  );
}

// --- CRM Leads & Interactions ---

export async function fetchLeads(): Promise<LeadItem[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'leads'), orderBy('updated_at', 'desc'), limit(200))
    );
    const leads = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<LeadItem, 'id' | 'interactions'>),
      interactions: [] as LeadInteraction[],
    }));

    const enriched = await Promise.all(
      leads.map(async (lead) => {
        try {
          const intSnap = await getDocs(
            query(
              collection(db, 'leads', lead.id, 'interactions'),
              orderBy('created_at', 'desc'),
              limit(25)
            )
          );
          return {
            ...lead,
            interactions: intSnap.docs.map((i) => ({
              id: i.id,
              ...(i.data() as Omit<LeadInteraction, 'id'>),
            })),
          };
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, `leads/${lead.id}/interactions`);
        }
      })
    );
    return enriched;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'leads');
  }
}

export async function createLead(
  input: {
    company_name: string;
    contact_name?: string;
    contact_info: string;
    source?: string;
    category?: string;
    needs?: string;
    potential_amount?: number;
    next_action?: string;
    reminder_at?: string;
    ai_analysis?: string;
  },
  token?: string | null
): Promise<LeadItem & { workflowStatus?: LeadWorkflowResponse }> {
  const companyName = clip(input.company_name, 160);
  const contactInfo = clip(input.contact_info, 180);
  if (!companyName || !contactInfo) {
    throw new Error('Назва компанії та контакт обов’язкові.');
  }

  const res = await apiRequest<LeadWorkflowResponse>('/api/crm/leads', {
    method: 'POST',
    token,
    body: {
      company_name: companyName,
      contact_name: clip(input.contact_name, 120) || companyName,
      contact_info: contactInfo,
      source: clip(input.source, 80) || 'Ручне додавання',
      category: clip(input.category, 100) || 'Локальний малий бізнес',
      needs: clip(input.needs, 1500),
      potential_amount: toInt(input.potential_amount, 0),
      next_action: clip(input.next_action, 250),
      reminder_at: clip(input.reminder_at, 40),
      ai_analysis: clip(input.ai_analysis, 3000),
    },
  });

  const now = nowIso();
  const leadItem: LeadItem = res.lead || {
    id: res.id,
    company_name: companyName,
    contact_name: clip(input.contact_name, 120) || companyName,
    contact_info: contactInfo,
    source: clip(input.source, 80) || 'Ручне додавання',
    category: clip(input.category, 100) || 'Локальний малий бізнес',
    needs: clip(input.needs, 1500),
    potential_amount: toInt(input.potential_amount, 0),
    status: 'Новий',
    next_action: clip(input.next_action, 250),
    reminder_at: clip(input.reminder_at, 40),
    ai_analysis: clip(input.ai_analysis, 3000),
    created_at: now,
    updated_at: now,
    interactions: [],
  };

  return {
    ...leadItem,
    workflowStatus: res,
  };
}

export async function importLeadsBatch(
  rows: Array<{
    company_name: string;
    contact_name?: string;
    contact_info: string;
    source?: string;
    category?: string;
    needs?: string;
    potential_amount?: number;
    next_action?: string;
  }>
): Promise<{ importedCount: number; ids: string[] }> {
  const validRows = rows
    .map((r) => {
      const companyName = clip(r.company_name, 160);
      const contactInfo = clip(r.contact_info, 180);
      if (!companyName || !contactInfo) return null;
      return {
        company_name: companyName,
        contact_name: clip(r.contact_name, 120) || companyName,
        contact_info: contactInfo,
        source: clip(r.source, 80) || 'Імпорт контактів',
        category: clip(r.category, 100) || 'Локальний малий бізнес',
        needs: clip(r.needs, 1500),
        potential_amount: toInt(r.potential_amount, 0),
        next_action: clip(r.next_action, 250) || 'Перше повідомлення з КП',
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (validRows.length === 0) {
    throw new Error('Немає валідних контактів для імпорту.');
  }

  const now = nowIso();
  const ids: string[] = [];
  const chunkSize = 400;

  try {
    for (let i = 0; i < validRows.length; i += chunkSize) {
      const chunk = validRows.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const id = newId('lead');
        ids.push(id);
        batch.set(doc(db, 'leads', id), {
          company_name: item.company_name,
          contact_name: item.contact_name,
          contact_info: item.contact_info,
          source: item.source,
          category: item.category,
          needs: item.needs,
          potential_amount: item.potential_amount,
          status: 'Новий',
          next_action: item.next_action,
          reminder_at: '',
          ai_analysis: '',
          created_at: now,
          updated_at: now,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return { importedCount: ids.length, ids };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'leads');
  }
}

export async function updateLead(
  id: string,
  patch: Partial<{
    company_name: string;
    contact_name: string;
    contact_info: string;
    category: string;
    needs: string;
    potential_amount: number;
    status: LeadStatus;
    next_action: string;
    reminder_at: string;
    ai_analysis: string;
  }>
): Promise<void> {
  if (patch.status && !LEAD_STATUSES.includes(patch.status)) {
    throw new Error('Некоректний статус CRM.');
  }

  const payload: Record<string, unknown> = {
    updated_at: nowIso(),
    updatedAt: serverTimestamp(),
  };
  if (patch.company_name !== undefined) payload.company_name = clip(patch.company_name, 160);
  if (patch.contact_name !== undefined) payload.contact_name = clip(patch.contact_name, 120);
  if (patch.contact_info !== undefined) payload.contact_info = clip(patch.contact_info, 180);
  if (patch.category !== undefined) payload.category = clip(patch.category, 100);
  if (patch.needs !== undefined) payload.needs = clip(patch.needs, 1500);
  if (patch.potential_amount !== undefined) {
    payload.potential_amount = toInt(patch.potential_amount, 0);
  }
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.next_action !== undefined) payload.next_action = clip(patch.next_action, 250);
  if (patch.reminder_at !== undefined) payload.reminder_at = clip(patch.reminder_at, 40);
  if (patch.ai_analysis !== undefined) payload.ai_analysis = clip(patch.ai_analysis, 3000);

  try {
    await updateDoc(doc(db, 'leads', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `leads/${id}`);
  }
}

export async function deleteLead(
  id: string,
  token?: string | null
): Promise<CascadeDeleteLeadResponse> {
  return apiRequest<CascadeDeleteLeadResponse>(`/api/crm/leads/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
  });
}

export async function addLeadInteraction(
  leadId: string,
  input: { channel: string; message: string; author?: string }
): Promise<void> {
  const message = clip(input.message, 1500);
  if (!message) throw new Error('Повідомлення не може бути порожнім.');
  const now = nowIso();
  const intId = newId('int');
  try {
    await setDoc(doc(db, 'leads', leadId, 'interactions', intId), {
      lead_id: leadId,
      author: clip(input.author, 80) || 'Менеджер',
      channel: clip(input.channel, 60) || 'Коментар',
      message,
      created_at: now,
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'leads', leadId), {
      updated_at: now,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `leads/${leadId}/interactions/${intId}`);
  }
}

// --- Invoices & Idempotent Payments ---

export async function fetchInvoices(): Promise<InvoiceItem[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'invoices'), orderBy('created_at', 'desc'), limit(200))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<InvoiceItem, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'invoices');
  }
}

export async function createInvoice(input: {
  leadId: string;
  serviceId?: string;
  title?: string;
  totalAmount: number;
  aiProposalText?: string;
  idempotencyKey?: string;
  items?: Array<{ name: string; amount: number }>;
}): Promise<{ id: string; deduplicated?: boolean }> {
  const leadId = clip(input.leadId, 64);
  const totalAmount = toInt(input.totalAmount, 0);
  if (!leadId || totalAmount <= 0) {
    throw new Error('Оберіть клієнта та вкажіть коректну суму рахунку.');
  }

  const idemKey = clip(input.idempotencyKey, 120) || newId('idem');
  try {
    const dupSnap = await getDocs(
      query(collection(db, 'invoices'), where('idempotency_key', '==', idemKey), limit(1))
    );
    if (!dupSnap.empty) {
      return { id: dupSnap.docs[0].id, deduplicated: true };
    }

    const leadSnap = await getDoc(doc(db, 'leads', leadId));
    if (!leadSnap.exists()) {
      throw new Error('Клієнта не знайдено.');
    }
    const leadData = leadSnap.data() as LeadItem;

    const invoiceNumber = `NX-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const id = newId('inv');
    const now = nowIso();
    const title = clip(input.title, 180) || `Рахунок та КП для ${leadData.company_name}`;
    const items =
      Array.isArray(input.items) && input.items.length > 0
        ? input.items.slice(0, 20)
        : [{ name: title, amount: totalAmount }];

    await setDoc(doc(db, 'invoices', id), {
      invoice_number: invoiceNumber,
      lead_id: leadId,
      service_id: clip(input.serviceId, 64) || 'srv_complex',
      company_name: clip(leadData.company_name, 160),
      contact_info: clip(leadData.contact_info, 180),
      title,
      items,
      total_amount: totalAmount,
      status: 'Очікує оплати',
      idempotency_key: idemKey,
      ai_proposal_text: clip(input.aiProposalText, 6000),
      paid_at: '',
      created_at: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'leads', leadId), {
      status: 'Пропозиція',
      potential_amount: totalAmount,
      updated_at: now,
      updatedAt: serverTimestamp(),
    });

    return { id };
  } catch (error) {
    if (error instanceof Error && error.message.includes('не знайдено')) throw error;
    handleFirestoreError(error, OperationType.WRITE, 'invoices');
  }
}

export async function payInvoice(invoiceId: string, token?: string | null): Promise<void> {
  const ref = doc(db, 'invoices', invoiceId);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `invoices/${invoiceId}`);
  }
  if (!snap.exists()) {
    throw new Error('Рахунок не знайдено.');
  }
  const inv = snap.data() as InvoiceItem;
  if (inv.status === 'Оплачено') {
    throw new Error(
      `Рахунок ${inv.invoice_number} вже оплачено (${inv.paid_at}). Повторне списання заблоковано.`
    );
  }

  const paidAt = nowIso();
  try {
    await updateDoc(ref, {
      status: 'Оплачено',
      paid_at: paidAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `invoices/${invoiceId}`);
  }

  // Keep any published public proposal snapshot aligned with paid status
  try {
    const pubSnap = await getDocs(
      query(collection(db, 'public_proposals'), where('invoice_id', '==', invoiceId), limit(5))
    );
    await Promise.all(
      pubSnap.docs.map((d) =>
        updateDoc(d.ref, {
          status: 'Оплачено',
          updated_at: paidAt,
          updatedAt: serverTimestamp(),
        })
      )
    );
  } catch {
    // Non-blocking sync for optional public link
  }

  await triggerFirestoreAutomation(
    'invoice.paid',
    {
      invoiceId,
      invoiceNumber: inv.invoice_number,
      leadId: inv.lead_id,
      totalAmount: inv.total_amount,
    },
    token
  );
}

export async function deleteInvoice(
  invoiceId: string,
  token?: string | null
): Promise<SafeDeleteInvoiceResponse> {
  return apiRequest<SafeDeleteInvoiceResponse>(
    `/api/crm/invoices/${encodeURIComponent(invoiceId)}`,
    {
      method: 'DELETE',
      token,
    }
  );
}

// --- Public Proposal Capability Links & PDF Snapshots ---

export const SHARE_TOKEN_CLIENT_REGEX = /^[a-zA-Z0-9_-]{32,64}$/;

export function generateShareToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildPublicProposalUrl(shareToken: string): string {
  if (typeof window === 'undefined' || !window.location?.origin) {
    return `/proposal/${encodeURIComponent(shareToken)}`;
  }
  return `${window.location.origin}/proposal/${encodeURIComponent(shareToken)}`;
}

function normalizeProposalStatus(
  status: string
): 'Чернетка' | 'Очікує оплати' | 'Оплачено' {
  if (status === 'Оплачено') return 'Оплачено';
  if (status === 'Чернетка') return 'Чернетка';
  return 'Очікує оплати';
}

export async function fetchAdminPublicProposals(): Promise<PublicProposalItem[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'public_proposals'), orderBy('updated_at', 'desc'), limit(200))
    );
    return snap.docs.map((d) => ({
      shareToken: d.id,
      ...(d.data() as Omit<PublicProposalItem, 'shareToken'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'public_proposals');
  }
}

export async function fetchPublicProposalByToken(
  token: string
): Promise<PublicProposalItem | null> {
  const cleanToken = (token || '').trim();
  if (!SHARE_TOKEN_CLIENT_REGEX.test(cleanToken)) {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, 'public_proposals', cleanToken));
    if (!snap.exists()) return null;
    return {
      shareToken: snap.id,
      ...(snap.data() as Omit<PublicProposalItem, 'shareToken'>),
    };
  } catch {
    return null;
  }
}

export async function publishPublicProposal(input: {
  invoice: InvoiceItem;
  lead: LeadItem;
  brand: StudioBrandCard;
  existingToken?: string;
  validDays?: number;
}): Promise<PublicProposalItem> {
  const { invoice, lead, brand } = input;
  const now = nowIso();
  const validDays = Math.min(90, Math.max(1, Math.round(input.validDays ?? 14)));
  const validUntilDate = new Date(Date.now() + validDays * 86_400_000)
    .toISOString()
    .slice(0, 10);

  const shareToken =
    input.existingToken && SHARE_TOKEN_CLIENT_REGEX.test(input.existingToken)
      ? input.existingToken
      : generateShareToken();

  const items =
    Array.isArray(invoice.items) && invoice.items.length > 0
      ? invoice.items.slice(0, 20).map((it) => ({
          name: clip(it.name, 200) || clip(invoice.title, 180) || 'Послуга',
          amount: Math.max(0, toInt(it.amount, 0)),
        }))
      : [{ name: clip(invoice.title, 180) || 'Цифрове рішення NEXORA', amount: Math.max(1, toInt(invoice.total_amount, 1)) }];

  const totalAmount = Math.max(1, toInt(invoice.total_amount, 1));
  const status = normalizeProposalStatus(invoice.status);
  const mutableFields = {
    title: clip(invoice.title, 180) || `Комерційна пропозиція ${invoice.invoice_number}`,
    client_company: clip(invoice.company_name || lead.company_name, 160) || 'Клієнт',
    client_contact_name: clip(lead.contact_name, 120),
    items,
    total_amount: totalAmount,
    proposal_text: clip(invoice.ai_proposal_text || lead.ai_analysis || '', 6000),
    status,
    valid_until: validUntilDate,
    studio_name: clip(brand.companyName, 140) || 'NEXORA DIGITAL LAB',
    studio_tagline: clip(brand.tagline, 200),
    studio_website: clip(brand.websiteUrl, 240),
    studio_phone: clip(brand.phones, 100),
    studio_telegram: clip(brand.telegram, 100),
    studio_instagram: clip(brand.instagram, 100),
    studio_email: clip(brand.email, 140),
    updated_at: now,
  };

  const ref = doc(db, 'public_proposals', shareToken);
  const isUpdate = Boolean(input.existingToken && SHARE_TOKEN_CLIENT_REGEX.test(input.existingToken));

  try {
    if (isUpdate) {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        await updateDoc(ref, {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        });
        const prev = existingSnap.data() as Omit<PublicProposalItem, 'shareToken'>;
        return {
          ...prev,
          ...mutableFields,
          shareToken,
        };
      }
    }

    const createData = {
      invoice_id: clip(invoice.id, 128),
      lead_id: clip(invoice.lead_id || lead.id, 128),
      invoice_number: clip(invoice.invoice_number, 64),
      ...mutableFields,
      created_at: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, createData);
    return {
      shareToken,
      invoice_id: createData.invoice_id,
      lead_id: createData.lead_id,
      invoice_number: createData.invoice_number,
      ...mutableFields,
      created_at: now,
    };
  } catch (error) {
    handleFirestoreError(
      error,
      isUpdate ? OperationType.UPDATE : OperationType.CREATE,
      `public_proposals/${shareToken}`
    );
  }
}

export async function revokePublicProposal(
  shareToken: string,
  authToken?: string | null
): Promise<void> {
  if (!SHARE_TOKEN_CLIENT_REGEX.test(shareToken)) {
    throw new Error('Некоректний токен публічного посилання.');
  }
  try {
    await deleteDoc(doc(db, 'public_proposals', shareToken));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `public_proposals/${shareToken}`);
  }
  try {
    await apiRequest(`/api/crm/proposals/events/${encodeURIComponent(shareToken)}`, {
      method: 'DELETE',
      token: authToken || undefined,
    });
  } catch {
    // Non-blocking cleanup of server-side view/accept log
  }
}

export function buildLeadReminderSnapshot(leads: LeadItem[]): LeadReminderSnapshotItem[] {
  return leads
    .filter((l) => l.status !== 'Оплата')
    .slice(0, 300)
    .map((l) => ({
      id: l.id,
      companyName: l.company_name,
      contactInfo: l.contact_info,
      status: l.status,
      potentialAmount: toInt(l.potential_amount, 0),
      nextAction: clip(l.next_action, 250),
      reminderAt: clip(l.reminder_at, 20),
      updatedAt: l.updated_at || l.created_at || '',
    }));
}

export async function syncLeadRemindersToServer(
  leads: LeadItem[],
  authToken: string
): Promise<DailyReminderSummary | null> {
  try {
    const res = await apiRequest<{ ok: boolean; summary: DailyReminderSummary }>(
      '/api/crm/reminders/sync',
      {
        method: 'POST',
        token: authToken,
        body: { leads: buildLeadReminderSnapshot(leads) },
      }
    );
    return res.summary || null;
  } catch {
    return null;
  }
}

// --- BotCraft ---

export async function fetchBotCraftBots(): Promise<BotCraftBot[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'botcraft_bots'), orderBy('created_at', 'desc'), limit(100))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<BotCraftBot, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'botcraft_bots');
  }
}

export async function createBotCraftBot(input: {
  name: string;
  username?: string;
  template: string;
  tariff: string;
  welcome_message?: string;
  preview_image?: string;
  menu?: string[];
  catalog?: Array<{ title: string; price: number; description?: string; image?: string }>;
  has_token?: number;
}): Promise<string> {
  const name = clip(input.name, 120);
  if (!name) throw new Error('Вкажіть назву Telegram-бота.');
  const tariff =
    input.tariff === 'Enterprise' || input.tariff === 'Start' ? input.tariff : 'Business';
  const monthlyPrice = tariff === 'Enterprise' ? 4900 : tariff === 'Start' ? 790 : 1900;
  const cleanUser =
    clip(input.username, 80).replace(/^@+/, '').trim() ||
    `${name.toLowerCase().replace(/[^a-z0-9_]/g, '') || 'nexora'}_bot`;
  const id = newId('bot');
  const now = nowIso();
  const hasToken = input.has_token ? 1 : 0;

  try {
    await setDoc(doc(db, 'botcraft_bots', id), {
      name,
      username: cleanUser,
      template: clip(input.template, 80) || 'Telegram-магазин',
      tariff,
      monthly_price: monthlyPrice,
      status: hasToken ? 'Активний' : 'Чернетка',
      welcome_message:
        clip(input.welcome_message, 1000) ||
        `Вітаємо у ${name}! Оберіть потрібний розділ нижче.`,
      preview_image: clip(input.preview_image, 300),
      menu: (input.menu || ['Каталог послуг', 'Оформити замовлення', 'Контакти']).slice(0, 20),
      catalog: (input.catalog || []).slice(0, 30),
      orders_count: 0,
      has_token: hasToken,
      created_at: now,
      updated_at: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `botcraft_bots/${id}`);
  }
}

export async function updateBotCraftBot(
  id: string,
  patch: Partial<{ status: string; name: string; welcome_message: string }>
): Promise<void> {
  const payload: Record<string, unknown> = {
    updated_at: nowIso(),
    updatedAt: serverTimestamp(),
  };
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.name !== undefined) payload.name = clip(patch.name, 120);
  if (patch.welcome_message !== undefined) {
    payload.welcome_message = clip(patch.welcome_message, 1000);
  }
  try {
    await updateDoc(doc(db, 'botcraft_bots', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `botcraft_bots/${id}`);
  }
}

export async function deleteBotCraftBot(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'botcraft_bots', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `botcraft_bots/${id}`);
  }
}

// --- Content Studio ---

export async function fetchContentItems(): Promise<ContentItem[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'content_items'), orderBy('created_at', 'desc'), limit(200))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ContentItem, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'content_items');
  }
}

export async function createContentItem(input: {
  title: string;
  topic?: string;
  platform: string;
  content_type: string;
  body: string;
  hashtags?: string;
  scheduled_date?: string;
}): Promise<string> {
  const title = clip(input.title, 180);
  const body = clip(input.body, 5000);
  if (!title || !body) throw new Error('Заголовок та текст матеріалу обов’язкові.');
  const scheduledDate = clip(input.scheduled_date, 30);
  const id = newId('cnt');
  try {
    await setDoc(doc(db, 'content_items', id), {
      title,
      topic: clip(input.topic, 200) || title,
      platform: clip(input.platform, 40) || 'Telegram',
      content_type: clip(input.content_type, 60) || 'Пост',
      body,
      hashtags: clip(input.hashtags, 400),
      scheduled_date: scheduledDate,
      status: scheduledDate ? 'Заплановано' : 'Чернетка',
      created_at: nowIso(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `content_items/${id}`);
  }
}

export async function updateContentItem(
  id: string,
  patch: Partial<{ status: string; scheduled_date: string }>
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.scheduled_date !== undefined) payload.scheduled_date = clip(patch.scheduled_date, 30);
  try {
    await updateDoc(doc(db, 'content_items', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `content_items/${id}`);
  }
}

export async function deleteContentItem(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'content_items', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `content_items/${id}`);
  }
}

// --- Ad Campaigns ---

export async function fetchAdCampaigns(): Promise<AdCampaign[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'ad_campaigns'), orderBy('created_at', 'desc'), limit(100))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AdCampaign, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'ad_campaigns');
  }
}

export async function createAdCampaign(input: {
  name: string;
  platform: string;
  objective: string;
  audience: string;
  daily_budget: number;
  total_budget: number;
}): Promise<string> {
  const name = clip(input.name, 160);
  const totalBudget = toInt(input.total_budget, 0, 100000000);
  if (!name || totalBudget <= 0) throw new Error('Вкажіть назву кампанії та бюджет.');
  const id = newId('ad');
  try {
    await setDoc(doc(db, 'ad_campaigns', id), {
      name,
      platform: clip(input.platform, 60) || 'Meta Ads (Instagram)',
      objective: clip(input.objective, 80) || 'Ліди та заявки',
      audience: clip(input.audience, 240) || 'Власники бізнесу, 24–45',
      daily_budget: toInt(input.daily_budget, 400, 10000000),
      total_budget: totalBudget,
      status: 'Очікує підтвердження',
      budget_confirmed: 0,
      clicks: 0,
      impressions: 0,
      conversions: 0,
      spent: 0,
      created_at: nowIso(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ad_campaigns/${id}`);
  }
}

export async function confirmAdCampaignBudget(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'ad_campaigns', id), {
      budget_confirmed: 1,
      status: 'Активна',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `ad_campaigns/${id}`);
  }
}

export async function updateAdCampaignStatus(
  id: string,
  status: 'Активна' | 'Призупинено'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'ad_campaigns', id), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `ad_campaigns/${id}`);
  }
}

export async function deleteAdCampaign(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'ad_campaigns', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `ad_campaigns/${id}`);
  }
}

// --- Mobile & IoT ---

export async function fetchIoTProjects(): Promise<IoTMobileProject[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'iot_mobile_projects'), orderBy('created_at', 'desc'), limit(100))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<IoTMobileProject, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'iot_mobile_projects');
  }
}

export async function createIoTProject(input: {
  name: string;
  platform: string;
  client_name: string;
  device_type: string;
  telemetry_endpoint: string;
  notes: string;
}): Promise<string> {
  const name = clip(input.name, 160);
  if (!name) throw new Error('Вкажіть назву проєкту Mobile & IoT.');
  const id = newId('iot');
  try {
    await setDoc(doc(db, 'iot_mobile_projects', id), {
      name,
      platform: clip(input.platform, 60) || 'Android + IoT',
      client_name: clip(input.client_name, 140) || 'Внутрішній проєкт NEXORA',
      device_type: clip(input.device_type, 120) || 'Смарт-контролер / Сенсор',
      status: 'Проєктування',
      telemetry_endpoint: clip(input.telemetry_endpoint, 300),
      notes: clip(input.notes, 1000),
      created_at: nowIso(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `iot_mobile_projects/${id}`);
  }
}

export async function updateIoTProjectStatus(id: string, status: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'iot_mobile_projects', id), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `iot_mobile_projects/${id}`);
  }
}

export async function deleteIoTProject(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'iot_mobile_projects', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `iot_mobile_projects/${id}`);
  }
}

// --- Dashboard Aggregator ---

export async function fetchDashboardData(
  integrations: IntegrationsStatus
): Promise<DashboardData> {
  const [leads, invoices, bots, campaigns, automation] = await Promise.all([
    fetchLeads(),
    fetchInvoices(),
    fetchBotCraftBots(),
    fetchAdCampaigns(),
    fetchAutomation(),
  ]);

  const statusCounts: Record<string, number> = {};
  for (const st of LEAD_STATUSES) statusCounts[st] = 0;
  let pipelineAmount = 0;
  for (const l of leads) {
    statusCounts[l.status] = (statusCounts[l.status] || 0) + 1;
    if (l.status !== 'Оплата') pipelineAmount += l.potential_amount || 0;
  }

  const paidInvoices = invoices.filter((i) => i.status === 'Оплачено');
  const paidRevenue = paidInvoices.reduce((acc, i) => acc + (i.total_amount || 0), 0);
  const activeOrders = leads.filter(
    (l) => l.status === 'Замовлення' || l.status === 'Пропозиція'
  ).length;

  const connectedAccounts =
    (integrations.telegram.connected ? 1 : 0) +
    (integrations.instagram.connected ? 1 : 0) +
    (integrations.tiktok.connected ? 1 : 0);

  return {
    kpis: {
      totalLeads: leads.length,
      newLeads: statusCounts['Новий'] || 0,
      activeOrders,
      paidOrdersCount: paidInvoices.length,
      paidRevenue,
      pipelineAmount,
      connectedAccounts,
      activeCampaigns: campaigns.filter((c) => c.status === 'Активна').length,
      totalAdSpent: campaigns.reduce((a, c) => a + (c.spent || 0), 0),
      totalAdClicks: campaigns.reduce((a, c) => a + (c.clicks || 0), 0),
      totalAdConversions: campaigns.reduce((a, c) => a + (c.conversions || 0), 0),
      botsCount: bots.length,
      activeBotsCount: bots.filter((b) => b.status === 'Активний').length,
      enabledRulesCount: automation.rules.filter((r) => r.is_enabled === 1).length,
      automationRunsCount: automation.rules.reduce((a, r) => a + (r.runs_count || 0), 0),
    },
    funnel: LEAD_STATUSES.map((st) => ({ status: st, count: statusCounts[st] || 0 })),
    integrations,
    recentLeads: leads.slice(0, 5),
    recentLogs: automation.logs.slice(0, 6),
  };
}
