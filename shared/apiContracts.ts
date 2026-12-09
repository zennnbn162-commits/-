export interface LeadAutomationExecutionItem {
  ruleId: string;
  ruleName?: string;
  actionType?: string;
  status: string;
  detail: string;
}

export interface PublicLeadRequest {
  companyName?: string;
  contactName: string;
  contactInfo: string;
  category?: string;
  serviceId?: string;
  serviceName?: string;
  budgetUah?: number;
  needs?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  _hp?: string;
  websiteUrl?: string;
  submittedAfterMs?: number;
  // Legacy notify-only fields
  leadId?: string;
  createLeadOnServer?: boolean;
}

export interface AdminLeadCreateRequest {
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
  service_id?: string;
  service_name?: string;
}

export interface LeadWorkflowResponse {
  ok: boolean;
  id: string;
  leadSaved: boolean;
  telegramSent: boolean;
  telegramError?: string;
  crmAutomationOk: boolean;
  crmError?: string;
  automationResults: LeadAutomationExecutionItem[];
  deduplicated?: boolean;
  sent?: boolean;
  message: string;
  lead?: Record<string, unknown>;
}

export interface CascadeDeleteLeadResponse {
  ok: boolean;
  leadId: string;
  deletedInteractions: number;
  deletedInvoices: number;
  leadDeleted: boolean;
  message: string;
}

export interface SafeDeleteInvoiceResponse {
  ok: boolean;
  invoiceId: string;
  leadId?: string;
  message: string;
}

export interface WorkerJobEnqueueRequest {
  type: 'telegram.poll' | 'hunter.scan' | 'prospects.search' | 'billboard.publish';
  payload?: Record<string, unknown>;
}

export function clipContractString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

export function toNonNegativeContractInt(
  val: unknown,
  fallback = 0,
  max = 100_000_000
): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, Math.round(n));
}

export function validatePublicLeadPayload(
  raw: unknown
):
  | { ok: true; data: PublicLeadRequest }
  | { ok: false; status: number; code: string; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_BODY',
      error: 'Некоректний JSON-запит заявки.',
    };
  }

  const body = raw as Record<string, unknown>;
  const honeypot = clipContractString(body._hp ?? body.websiteUrl, 200);
  if (honeypot.length > 0) {
    return {
      ok: false,
      status: 400,
      code: 'BOT_HONEYPOT_TRIGGERED',
      error: 'Запит відхилено перевіркою захисту форми.',
    };
  }

  if (
    typeof body.submittedAfterMs === 'number' &&
    Number.isFinite(body.submittedAfterMs) &&
    body.submittedAfterMs < 700
  ) {
    return {
      ok: false,
      status: 400,
      code: 'SUBMITTED_TOO_FAST',
      error: 'Занадто швидке відправлення форми. Зачекайте секунду та повторіть.',
    };
  }

  const companyName = clipContractString(body.companyName, 160);
  const contactName = clipContractString(body.contactName, 120);
  const contactInfo = clipContractString(body.contactInfo, 180);
  const leadId = clipContractString(body.leadId, 80);

  if ((!companyName && !contactName) || contactInfo.length < 3) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      error: 'Вкажіть ваше ім’я (або компанію) та коректний контакт для зв’язку.',
    };
  }

  if (contactInfo.length > 180) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      error: 'Поле контакту перевищує допустиму довжину (180 символів).',
    };
  }

  return {
    ok: true,
    data: {
      companyName: companyName || contactName,
      contactName: contactName || companyName,
      contactInfo,
      category: clipContractString(body.category, 100) || 'Локальний малий бізнес',
      serviceId: clipContractString(body.serviceId, 64) || 'srv_complex',
      serviceName: clipContractString(body.serviceName, 120) || 'Цифрове рішення NEXORA',
      budgetUah: toNonNegativeContractInt(body.budgetUah, 0, 10_000_000),
      needs: clipContractString(body.needs, 1500),
      utmSource: clipContractString(body.utmSource, 60),
      utmMedium: clipContractString(body.utmMedium, 60),
      utmCampaign: clipContractString(body.utmCampaign, 80),
      submittedAfterMs:
        typeof body.submittedAfterMs === 'number' && Number.isFinite(body.submittedAfterMs)
          ? Math.max(0, Math.round(body.submittedAfterMs))
          : undefined,
      leadId: leadId || undefined,
      createLeadOnServer: body.createLeadOnServer !== false,
    },
  };
}

export function validateAdminLeadCreatePayload(
  raw: unknown
):
  | { ok: true; data: AdminLeadCreateRequest }
  | { ok: false; status: number; code: string; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_BODY',
      error: 'Некоректний JSON-запит для створення клієнта.',
    };
  }

  const body = raw as Record<string, unknown>;
  const company_name = clipContractString(body.company_name, 160);
  const contact_info = clipContractString(body.contact_info, 180);

  if (!company_name || !contact_info) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      error: 'Назва компанії та контакт обов’язкові.',
    };
  }

  return {
    ok: true,
    data: {
      company_name,
      contact_name: clipContractString(body.contact_name, 120) || company_name,
      contact_info,
      source: clipContractString(body.source, 80) || 'Ручне додавання',
      category: clipContractString(body.category, 100) || 'Локальний малий бізнес',
      needs: clipContractString(body.needs, 1500),
      potential_amount: toNonNegativeContractInt(body.potential_amount, 0, 100_000_000),
      next_action: clipContractString(body.next_action, 250),
      reminder_at: clipContractString(body.reminder_at, 40),
      ai_analysis: clipContractString(body.ai_analysis, 3000),
      service_id: clipContractString(body.service_id, 64) || 'srv_complex',
      service_name: clipContractString(body.service_name, 120) || 'Цифрове рішення NEXORA',
    },
  };
}

export function buildOpenApiSpec(serverOrigin = ''): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'NEXORA DIGITAL LAB / NEXORA OS API',
      version: '2.0.0',
      description:
        'Модульний API-контракт платформи NEXORA OS: публічний прийом заявок, CRM-цілісність, фонові черги задач, OAuth/соцмережі та AI-генерація.',
    },
    ...(serverOrigin ? { servers: [{ url: serverOrigin }] } : {}),
    components: {
      securitySchemes: {
        FirebaseAdminBearer: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Firebase ID Token адміністратора NEXORA OS',
        },
        FirebaseAppCheck: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Firebase-AppCheck',
          description: 'Firebase App Check токен для публічних форм заявок',
        },
      },
      schemas: {
        LeadWorkflowResponse: {
          type: 'object',
          required: [
            'ok',
            'id',
            'leadSaved',
            'telegramSent',
            'crmAutomationOk',
            'automationResults',
            'message',
          ],
          properties: {
            ok: { type: 'boolean' },
            id: { type: 'string' },
            leadSaved: { type: 'boolean' },
            telegramSent: { type: 'boolean' },
            telegramError: { type: 'string' },
            crmAutomationOk: { type: 'boolean' },
            crmError: { type: 'string' },
            deduplicated: { type: 'boolean' },
            message: { type: 'string' },
            automationResults: {
              type: 'array',
              items: {
                type: 'object',
                required: ['ruleId', 'status', 'detail'],
                properties: {
                  ruleId: { type: 'string' },
                  ruleName: { type: 'string' },
                  actionType: { type: 'string' },
                  status: { type: 'string' },
                  detail: { type: 'string' },
                },
              },
            },
          },
        },
        CascadeDeleteLeadResponse: {
          type: 'object',
          required: ['ok', 'leadId', 'deletedInteractions', 'deletedInvoices', 'leadDeleted', 'message'],
          properties: {
            ok: { type: 'boolean' },
            leadId: { type: 'string' },
            deletedInteractions: { type: 'integer' },
            deletedInvoices: { type: 'integer' },
            leadDeleted: { type: 'boolean' },
            message: { type: 'string' },
          },
        },
      },
    },
    paths: {
      '/api/health': {
        get: {
          tags: ['Public'],
          summary: 'Стан сервера, Redis stateStore та безпеки',
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/openapi.json': {
        get: {
          tags: ['Public'],
          summary: 'Специфікація OpenAPI 3.1.0',
          responses: { '200': { description: 'OpenAPI JSON' } },
        },
      },
      '/api/public/leads': {
        post: {
          tags: ['Public'],
          summary: 'Єдина серверна точка створення публічного ліда + Telegram + lead.created automation',
          security: [{ FirebaseAppCheck: [] }],
          responses: {
            '200': {
              description: 'Деталізовані статуси збереження ліда, Telegram та CRM-автоматизації',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/LeadWorkflowResponse' },
                },
              },
            },
            '400': { description: 'Невалідні дані або спрацював anti-spam захист' },
            '403': { description: 'Відсутній або недійсний Firebase App Check токен' },
            '429': { description: 'Перевищено ліміт запитів' },
          },
        },
      },
      '/api/public/inquiries': {
        post: {
          tags: ['Public'],
          summary: 'Аліас прийому публічної заявки (маршрутизується у /api/public/leads)',
          security: [{ FirebaseAppCheck: [] }],
          responses: { '200': { description: 'LeadWorkflowResponse' } },
        },
      },
      '/api/public/notify-lead': {
        post: {
          tags: ['Public'],
          summary: 'Координоване приймання або сповіщення публічної заявки',
          security: [{ FirebaseAppCheck: [] }],
          responses: { '200': { description: 'LeadWorkflowResponse' } },
        },
      },
      '/api/crm/leads': {
        post: {
          tags: ['CRM'],
          summary: 'Серверне створення ліда в CRM з автоматичним lead.created workflow',
          security: [{ FirebaseAdminBearer: [] }],
          responses: {
            '200': {
              description: 'LeadWorkflowResponse',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/LeadWorkflowResponse' },
                },
              },
            },
            '409': { description: 'Клієнт із такою назвою або контактом уже існує' },
          },
        },
      },
      '/api/crm/leads/{id}': {
        delete: {
          tags: ['CRM'],
          summary: 'Каскадне видалення ліда разом із взаємодіями та пов’язаними рахунками',
          security: [{ FirebaseAdminBearer: [] }],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': {
              description: 'CascadeDeleteLeadResponse',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/CascadeDeleteLeadResponse' },
                },
              },
            },
          },
        },
      },
      '/api/crm/invoices/{id}': {
        delete: {
          tags: ['CRM'],
          summary: 'Безпечне видалення рахунку без пошкодження батьківського ліда',
          security: [{ FirebaseAdminBearer: [] }],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Рахунок видалено' },
            '409': { description: 'Оплачений рахунок захищено від прямого видалення' },
          },
        },
      },
      '/api/integrations': {
        get: { tags: ['Integrations'], summary: 'Статус інтеграцій', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/api/integrations/telegram': {
        post: { tags: ['Integrations'], summary: 'Збереження налаштувань Telegram', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/api/integrations/marketing/publish': {
        post: { tags: ['Integrations'], summary: 'Публікація посту у Telegram/Instagram/TikTok', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/api/billboard/run': {
        post: { tags: ['Integrations'], summary: 'Ручний або черговий запуск Автопілоту білборду', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/api/bot-hunter': {
        get: { tags: ['Bots'], summary: 'Стан та результати Бот-мисливця', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/api/bot-hunter/scan': {
        post: { tags: ['Bots'], summary: 'Запуск сканування Бот-мисливця', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/api/workers/jobs': {
        get: { tags: ['Bots'], summary: 'Стан фонової черги задач', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
        post: { tags: ['Bots'], summary: 'Додати фонове завдання у чергу', security: [{ FirebaseAdminBearer: [] }], responses: { '202': { description: 'Queued' } } },
      },
      '/api/prospects/search': {
        post: { tags: ['AI'], summary: 'Пошук потенційних клієнтів через OSM + Gemini + Demand Radar', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/api/ai/sales-agent': {
        post: { tags: ['AI'], summary: 'AI Sales Agent генерація аналізу та КП', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/api/ai/assistant': {
        post: { tags: ['AI'], summary: 'AI Асистент NEXORA', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/api/content/generate': {
        post: { tags: ['AI'], summary: 'Генерація пакету контенту для соцмереж', security: [{ FirebaseAdminBearer: [] }], responses: { '200': { description: 'OK' } } },
      },
      '/auth/{provider}/start': {
        get: {
          tags: ['Auth'],
          summary: 'Одноразовий квиток старту OAuth2 авторизації Meta або TikTok',
          parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string', enum: ['meta', 'tiktok'] } }],
          responses: { '302': { description: 'Redirect to provider' } },
        },
      },
      '/auth/{provider}/callback': {
        get: {
          tags: ['Auth'],
          summary: 'OAuth2 callback із перевіркою state та session bind cookie',
          parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string', enum: ['meta', 'tiktok'] } }],
          responses: { '200': { description: 'HTML popup bridge response' } },
        },
      },
    },
  };
}
