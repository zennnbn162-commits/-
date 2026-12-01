import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = process.env.NEXORA_DATA_DIR
  ? path.resolve(process.env.NEXORA_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'nexora.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS services (
    id TEXT PRIMARY KEY,
    sort_order INTEGER NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    summary TEXT NOT NULL,
    deliverables_json TEXT NOT NULL,
    price_uah INTEGER NOT NULL,
    billing_type TEXT NOT NULL,
    client_problem TEXT NOT NULL DEFAULT '',
    timeline TEXT NOT NULL DEFAULT '',
    proposal_template TEXT NOT NULL DEFAULT '',
    cta_label TEXT NOT NULL DEFAULT 'Замовити послугу',
    is_active INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    company_name TEXT NOT NULL,
    contact_name TEXT NOT NULL,
    contact_info TEXT NOT NULL,
    source TEXT NOT NULL,
    category TEXT NOT NULL,
    needs TEXT NOT NULL,
    potential_amount INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Новий',
    next_action TEXT NOT NULL DEFAULT '',
    reminder_at TEXT NOT NULL DEFAULT '',
    ai_analysis TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS lead_interactions (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL,
    author TEXT NOT NULL,
    channel TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS proposals_invoices (
    id TEXT PRIMARY KEY,
    invoice_number TEXT NOT NULL UNIQUE,
    lead_id TEXT NOT NULL,
    service_id TEXT NOT NULL,
    title TEXT NOT NULL,
    items_json TEXT NOT NULL,
    total_amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'Чернетка',
    idempotency_key TEXT UNIQUE,
    ai_proposal_text TEXT NOT NULL DEFAULT '',
    paid_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS botcraft_bots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT NOT NULL,
    template TEXT NOT NULL,
    tariff TEXT NOT NULL,
    monthly_price INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'Чернетка',
    welcome_message TEXT NOT NULL,
    preview_image TEXT NOT NULL DEFAULT '',
    menu_json TEXT NOT NULL,
    catalog_json TEXT NOT NULL,
    orders_count INTEGER NOT NULL DEFAULT 0,
    has_token INTEGER NOT NULL DEFAULT 0,
    encrypted_token TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS content_items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    topic TEXT NOT NULL,
    platform TEXT NOT NULL,
    content_type TEXT NOT NULL,
    body TEXT NOT NULL,
    hashtags TEXT NOT NULL DEFAULT '',
    scheduled_date TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Чернетка',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ad_campaigns (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    platform TEXT NOT NULL,
    objective TEXT NOT NULL,
    audience TEXT NOT NULL,
    daily_budget INTEGER NOT NULL,
    total_budget INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'Очікує підтвердження',
    budget_confirmed INTEGER NOT NULL DEFAULT 0,
    clicks INTEGER NOT NULL DEFAULT 0,
    impressions INTEGER NOT NULL DEFAULT 0,
    conversions INTEGER NOT NULL DEFAULT 0,
    spent INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS automation_rules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    trigger_event TEXT NOT NULL,
    condition_desc TEXT NOT NULL,
    action_type TEXT NOT NULL,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    runs_count INTEGER NOT NULL DEFAULT 0,
    last_run_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS automation_logs (
    id TEXT PRIMARY KEY,
    rule_id TEXT NOT NULL,
    rule_name TEXT NOT NULL,
    trigger_event TEXT NOT NULL,
    status TEXT NOT NULL,
    retries INTEGER NOT NULL DEFAULT 0,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS iot_mobile_projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    platform TEXT NOT NULL,
    client_name TEXT NOT NULL,
    device_type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Проєктування',
    telemetry_endpoint TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

export const LEAD_STATUSES = [
  'Новий',
  'Контакт',
  'Переговори',
  'Пропозиція',
  'Замовлення',
  'Оплата',
] as const;

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, nowIso());
}

function ensureServicesColumns(): void {
  const cols = db.prepare('PRAGMA table_info(services)').all() as Array<{ name: string }>;
  const existing = new Set(cols.map((c) => c.name));
  if (!existing.has('client_problem')) {
    db.exec("ALTER TABLE services ADD COLUMN client_problem TEXT NOT NULL DEFAULT ''");
  }
  if (!existing.has('timeline')) {
    db.exec("ALTER TABLE services ADD COLUMN timeline TEXT NOT NULL DEFAULT ''");
  }
  if (!existing.has('proposal_template')) {
    db.exec("ALTER TABLE services ADD COLUMN proposal_template TEXT NOT NULL DEFAULT ''");
  }
  if (!existing.has('cta_label')) {
    db.exec("ALTER TABLE services ADD COLUMN cta_label TEXT NOT NULL DEFAULT 'Замовити послугу'");
  }
}

function ensureBotCraftColumns(): void {
  const cols = db.prepare('PRAGMA table_info(botcraft_bots)').all() as Array<{ name: string }>;
  const existing = new Set(cols.map((c) => c.name));
  if (!existing.has('preview_image')) {
    db.exec("ALTER TABLE botcraft_bots ADD COLUMN preview_image TEXT NOT NULL DEFAULT ''");
  }
}

const FLAGSHIP_LAUNCH_PACKS: Record<
  string,
  {
    name: string;
    client_problem: string;
    timeline: string;
    proposal_template: string;
    cta_label: string;
  }
> = {
  srv_tg_bot: {
    name: 'Telegram-боти для бізнесу',
    client_problem:
      'Заявки з реклами та месенджерів губляться в переписках, клієнти довго чекають на відповідь у неробочий час, а менеджери витрачають години на однотипні питання.',
    timeline: '5–8 робочих днів',
    cta_label: 'Замовити Telegram-бота',
    proposal_template: `КОМЕРЦІЙНА ПРОПОЗИЦІЯ — NEXORA DIGITAL LAB
Послуга: Telegram-бот для бізнесу

1. Задача, яку вирішуємо:
Автоматизуємо первинний прийом заявок, відповіді на типові питання клієнтів, запис на консультацію чи послугу та миттєву передачу контактів менеджеру або в CRM.

2. Що ви отримуєте:
- Продумане меню та сценарій діалогу під ваш бізнес;
- Збір контактів, коментарів і вибір послуги клієнтом у 2–3 кліки;
- Миттєві сповіщення про кожну заявку у ваш Telegram або CRM;
- Адмін-інтерфейс для оновлення текстів та перегляду звернень;
- Підключення на базі власного бота @BotFather і тестування перед запуском.

3. Термін реалізації та вартість:
- Орієнтовний термін запуску: 5–8 робочих днів після узгодження сценарію.
- Стартова вартість: від 14 000 ₴ (точна сума фіксується після короткого брифінгу).

4. Наступний крок:
Узгодимо структуру меню та підготуємо прототип сценарію під вашу нішу.`,
  },
  srv_tg_shop: {
    name: 'Telegram-магазини',
    client_problem:
      'Покупці в Instagram або каналах залишають запитання в коментарях і часто не доходять до оплати через складне оформлення, ручне уточнення наявності й відсутність зручного каталогу.',
    timeline: '7–14 робочих днів',
    cta_label: 'Замовити Telegram-магазин',
    proposal_template: `КОМЕРЦІЙНА ПРОПОЗИЦІЯ — NEXORA DIGITAL LAB
Послуга: Telegram-магазин під ключ

1. Задача, яку вирішуємо:
Запускаємо власний магазин всередині Telegram, де клієнт може переглянути товари за категоріями, обрати розмір або комплектацію, додати в кошик і оформити замовлення без переходу на сторонні сайти.

2. Що ви отримуєте:
- Каталог товарів із категоріями, описами, фото та цінами;
- Повноцінний кошик і форму оформлення замовлення (доставка, контакт, коментар);
- Підготовку до підключення онлайн-оплати або рахунку на оплату;
- Автоматичне сповіщення адміністратора про нове замовлення та зміну його статусу для клієнта;
- Можливість управління асортиментом без програмування.

3. Термін реалізації та вартість:
- Орієнтовний термін запуску: 7–14 робочих днів залежно від обсягу каталогу.
- Стартова вартість: від 22 000 ₴.

4. Наступний крок:
Отримаємо перелік ваших категорій товарів і покажемо структуру майбутнього магазину.`,
  },
  srv_automation: {
    name: 'Автоматизація бізнесу',
    client_problem:
      'Дані доводиться переносити вручну між формами сайту, Telegram, таблицями й обліком оплат, через що виникають помилки, затримки у виставленні рахунків та втрата повторних звернень.',
    timeline: '5–12 робочих днів',
    cta_label: 'Замовити автоматизацію',
    proposal_template: `КОМЕРЦІЙНА ПРОПОЗИЦІЯ — NEXORA DIGITAL LAB
Послуга: Автоматизація бізнес-процесів

1. Задача, яку вирішуємо:
З’єднуємо ваші точки входу заявок (сайт, Telegram, соцмережі) із CRM, сповіщеннями, генерацією комерційних пропозицій та обліком оплат у єдиному безперервному сценарії.

2. Що ви отримуєте:
- Аудит поточних ручних операцій та карту точок автоматизації;
- Налаштовані сценарії «Тригер → Умова → Дія» з журналом виконання;
- Автоматичне створення картки клієнта в CRM і миттєве сповіщення відповідального;
- Обробку помилок і захист від дублювання заявок чи повторної обробки оплат;
- Документацію сценаріїв та коротке навчання команди.

3. Термін реалізації та вартість:
- Орієнтовний термін запуску: 5–12 робочих днів.
- Стартова вартість: від 18 000 ₴.

4. Наступний крок:
Проведемо 20-хвилинний розбір ваших поточних процесів і зафіксуємо список інтеграцій.`,
  },
};

function seedCatalogAndRules(): void {
  ensureServicesColumns();
  ensureBotCraftColumns();
  const servicesCount = db.prepare('SELECT COUNT(*) as cnt FROM services').get() as { cnt: number };
  if (servicesCount.cnt === 0) {
    const now = nowIso();
    const initialServices = [
      {
        id: 'srv_tg_bot',
        sort_order: 1,
        name: 'Telegram-боти для бізнесу',
        category: 'BotCraft',
        summary: 'Комерційні боти для прийому заявок, запису клієнтів, сервісної підтримки та передачі даних у CRM.',
        deliverables: ['Архітектура діалогів і меню', 'Збір контактів та заявок', 'Миттєві сповіщення в Telegram', 'Передача лідів у CRM / API'],
        price_uah: 14000,
        billing_type: 'Проєкт',
      },
      {
        id: 'srv_tg_shop',
        sort_order: 2,
        name: 'Telegram-магазини',
        category: 'BotCraft',
        summary: 'Магазин у Telegram із каталогом товарів, кошиком, оформленням доставки, оплатою та статусами замовлень.',
        deliverables: ['Каталог і фільтри товарів', 'Кошик і оформлення замовлення', 'Підключення оплати / реквізитів', 'Автосповіщення статусів клієнту'],
        price_uah: 22000,
        billing_type: 'Проєкт',
      },
      {
        id: 'srv_automation',
        sort_order: 3,
        name: 'Автоматизація бізнесу',
        category: 'Automation',
        summary: 'Наскрізні сценарії між сайтом, CRM, месенджерами, пропозиціями, рахунками та обліком оплат.',
        deliverables: ['Аудит ручних процесів', 'Сценарії тригер → дія', 'Контроль дублів і помилок', 'Журнал виконання подій'],
        price_uah: 18000,
        billing_type: 'Проєкт',
      },
      {
        id: 'srv_websites',
        sort_order: 4,
        name: 'Створення сайтів',
        category: 'Growth',
        summary: 'Швидкі корпоративні сайти, лендінги та SaaS-платформи з інтеграцією лід-форм і аналітики.',
        deliverables: ['Адаптивний UI/UX дизайн', 'Форма захоплення лідів', 'SEO та OpenGraph структура', 'Хостинг та HTTPS'],
        price_uah: 26000,
        billing_type: 'Проєкт',
      },
      {
        id: 'srv_ad_creatives',
        sort_order: 5,
        name: 'Рекламні матеріали',
        category: 'Growth',
        summary: 'Пакет креативів, текстів оголошень, сценаріїв коротких відео та пропозицій під конверсію.',
        deliverables: ['10 рекламних макетів', 'Тексти для Meta / TikTok', 'Сценарії Reels / Shorts', 'A/B варіації заголовків'],
        price_uah: 9500,
        billing_type: 'Пакет',
      },
      {
        id: 'srv_smm',
        sort_order: 6,
        name: 'Ведення соціальних мереж',
        category: 'Growth',
        summary: 'Системний контент-план, регулярні публікації в Instagram, TikTok і Telegram, робота з лідами.',
        deliverables: ['Контент-стратегія на місяць', '16–20 публікацій', 'Адаптація під 3 платформи', 'Щомісячний звіт залучення'],
        price_uah: 16000,
        billing_type: 'Щомісяця',
      },
      {
        id: 'srv_ai_integrations',
        sort_order: 7,
        name: 'AI-інтеграції',
        category: 'NEXORA AI',
        summary: 'Впровадження AI-асистентів продажів, кваліфікації лідів, обробки звернень та генерації КП.',
        deliverables: ['Підключення LLM API', 'Промпт-інженерія під нішу', 'Інтеграція з CRM / ботом', 'Контроль якості відповідей'],
        price_uah: 24000,
        billing_type: 'Проєкт',
      },
      {
        id: 'srv_ads_setup',
        sort_order: 8,
        name: 'Налаштування рекламних кампаній',
        category: 'Growth',
        summary: 'Запуск і оптимізація таргетованої реклами Meta Ads та TikTok Ads з прозорим бюджетом.',
        deliverables: ['Структура кампаній і аудиторій', 'Пікселі та події конверсій', 'Контроль вартості ліда', 'Оптимізація бюджету'],
        price_uah: 12000,
        billing_type: 'Щомісяця',
      },
      {
        id: 'srv_mobile_apps',
        sort_order: 9,
        name: 'Мобільні застосунки',
        category: 'Mobile & IoT',
        summary: 'Розробка Android-застосунків та мобільних інтерфейсів для бізнесу, сервісів і керування IoT.',
        deliverables: ['Прототип і UI навігація', 'Android клієнт + API', 'Push-сповіщення та офлайн', 'Підготовка до Google Play'],
        price_uah: 58000,
        billing_type: 'Проєкт',
      },
      {
        id: 'srv_complex',
        sort_order: 10,
        name: 'Комплексні цифрові рішення',
        category: 'Ecosystem',
        summary: 'Повна екосистема під ключ: сайт, CRM, AI-агент, Telegram-бот, реклама та автоматизація оплат.',
        deliverables: ['Сайт + CRM воронка', 'BotCraft бот або магазин', 'AI-агент та авто-КП', 'Запуск реклами та аналітика'],
        price_uah: 65000,
        billing_type: 'Під ключ',
      },
    ];

    const insertStmt = db.prepare(
      `INSERT INTO services (id, sort_order, name, category, summary, deliverables_json, price_uah, billing_type, client_problem, timeline, proposal_template, cta_label, is_active, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    );

    for (const s of initialServices) {
      const pack = FLAGSHIP_LAUNCH_PACKS[s.id];
      insertStmt.run(
        s.id,
        s.sort_order,
        s.name,
        s.category,
        s.summary,
        JSON.stringify(s.deliverables),
        s.price_uah,
        s.billing_type,
        pack?.client_problem || '',
        pack?.timeline || '',
        pack?.proposal_template || '',
        pack?.cta_label || 'Замовити послугу',
        now
      );
    }
  } else {
    // Enrich existing flagship launch services if commercial fields are not yet populated
    const checkStmt = db.prepare('SELECT id, client_problem FROM services WHERE id = ?');
    const updateStmt = db.prepare(
      `UPDATE services
       SET name = ?, client_problem = ?, timeline = ?, proposal_template = ?, cta_label = ?, updated_at = ?
       WHERE id = ?`
    );
    const now = nowIso();
    for (const [id, pack] of Object.entries(FLAGSHIP_LAUNCH_PACKS)) {
      const row = checkStmt.get(id) as { id: string; client_problem: string } | undefined;
      if (row && !row.client_problem) {
        updateStmt.run(
          pack.name,
          pack.client_problem,
          pack.timeline,
          pack.proposal_template,
          pack.cta_label,
          now,
          id
        );
      }
    }
  }

  const rulesCount = db.prepare('SELECT COUNT(*) as cnt FROM automation_rules').get() as { cnt: number };
  if (rulesCount.cnt === 0) {
    const now = nowIso();
    const initialRules = [
      {
        id: 'rule_lead_telegram',
        name: 'Нова заявка → Запис у CRM та сповіщення в Telegram',
        trigger_event: 'lead.created',
        condition_desc: 'Будь-яка нова заявка з сайту або пошуку лідів',
        action_type: 'telegram_notify_and_log',
      },
      {
        id: 'rule_lead_ai_proposal',
        name: 'Новий клієнт → Підготовка чернетки пропозиції',
        trigger_event: 'lead.created',
        condition_desc: 'Якщо зазначено потреби або сума ≥ 10 000 ₴',
        action_type: 'prepare_proposal_draft',
      },
      {
        id: 'rule_payment_update',
        name: 'Оплата рахунку → Оновлення статусу замовлення на «Оплата»',
        trigger_event: 'invoice.paid',
        condition_desc: 'При підтвердженні фактичної оплати з перевіркою дублю',
        action_type: 'mark_lead_paid',
      },
      {
        id: 'rule_content_adapt',
        name: 'Новий контент → Збереження планувальника публікацій',
        trigger_event: 'content.generated',
        condition_desc: 'Автоматичне додавання адаптацій у календар',
        action_type: 'schedule_content_sync',
      },
      {
        id: 'rule_ad_alert',
        name: 'Неефективна реклама → Сповіщення про перевитрату',
        trigger_event: 'campaign.evaluated',
        condition_desc: 'Витрати > 70% бюджету без конверсій',
        action_type: 'telegram_alert_ad_efficiency',
      },
    ];

    const insertRule = db.prepare(
      `INSERT INTO automation_rules (id, name, trigger_event, condition_desc, action_type, is_enabled, runs_count, last_run_at, created_at)
       VALUES (?, ?, ?, ?, ?, 1, 0, '', ?)`
    );

    for (const r of initialRules) {
      insertRule.run(r.id, r.name, r.trigger_event, r.condition_desc, r.action_type, now);
    }
  }
}

seedCatalogAndRules();
