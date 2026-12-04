import crypto from 'node:crypto';
import { getSetting, setSetting } from './db.ts';
import { generateContentPack } from './ai.ts';
import {
  getBillboardCdnCache,
  publishSocialPost,
  resolveImgbbApiKey,
  resolveMetaConfig,
  resolveOrUploadPublicBannerUrl,
  resolveTelegramConfig,
  saveImgbbApiKey,
  sendTelegramPhotoFile,
} from './integrations.ts';
import { isSafeHttpUrl, maskSecret, safeLogError } from './security.ts';

export interface BillboardSlot {
  id: string;
  title: string;
  topic: string;
  offer: string;
  targetAudience: string;
  imagePath: string;
  hashtags: string;
  fallbackTelegram: string;
  fallbackInstagram: string;
}

export const BILLBOARD_SLOTS: BillboardSlot[] = [
  {
    id: 'slot_nexora_main_page',
    title: 'Головна сторінка NEXORA DIGITAL LAB — комплексна автоматизація та заявки',
    topic: 'Презентація головної сторінки NEXORA DIGITAL LAB: сайти, CRM, Telegram-боти BotCraft, AI-продажі та прийом заявок під ключ',
    offer: 'Головна платформа NEXORA DIGITAL LAB: оберіть послугу, ознайомтесь із тарифами BotCraft і залиште заявку на запуск за 5–14 днів',
    targetAudience: 'Власники бізнесу, інтернет-магазини, сервіси, клініки, салони краси та підприємці України',
    imagePath: '/src/assets/images/nexora_main_page_ad_square_1795702384362.jpg',
    hashtags: '#nexoradigitallab #розробкасайтів #crm #telegrambot #автоматизаціябізнесу',
    fallbackTelegram:
      'Шукаєте, як перевести бізнес на автоматичні заявки без рутини?\n\nНа головній сторінці NEXORA DIGITAL LAB зібрано всі наші рішення під ключ:\n— швидкі сайти та лендінги з CRM\n— Telegram-боти і магазини BotCraft (від 790 ₴/міс)\n— AI-агенти продажів та автогенерація КП\n— налаштування реклами Meta та TikTok\n\nПереходьте на сайт, обирайте формат і залишайте заявку — підготуємо план запуску за 24 години.',
    fallbackInstagram:
      'Потрібні стабільні заявки з сайту, Telegram та реклами?\n\nНа головній сторінці NEXORA DIGITAL LAB ви можете обрати рішення під ваш бізнес — від комерційного сайту й CRM до Telegram-магазину BotCraft та AI-агента продажів.\n\nЗалишайте заявку на головній сторінці або пишіть «СТАРТ» у директ — підготуємо розрахунок під вашу нішу.',
  },
  {
    id: 'slot_botcraft',
    title: 'Telegram-боти та автозапис клієнтів 24/7',
    topic: 'Telegram-бот для прийому заявок, запису клієнтів та передачі в CRM',
    offer: 'Запуск комерційного Telegram-бота BotCraft за 5–8 робочих днів від NEXORA DIGITAL LAB',
    targetAudience: 'Салони краси, СТО, клініки, сервісні компанії та локальний бізнес',
    imagePath: '/src/assets/images/nexora_botcraft_ad_1795650410861.jpg',
    hashtags: '#nexora #telegrambot #botcraft #автоматизація #бізнес',
    fallbackTelegram:
      'Втрачаєте заявки, коли клієнти пишуть увечері або на вихідних?\n\nNEXORA DIGITAL LAB за 5–8 днів запускає комерційного Telegram-бота під ваш бізнес: запис, каталог послуг, відповіді 24/7 та миттєва передача замовлення в CRM.\n\nНапишіть у відповідь слово «БОТ» — покажемо прототип саме під вашу нішу.',
    fallbackInstagram:
      'Втрачаєте заявки, коли клієнти пишуть увечері або на вихідних?\n\nNEXORA DIGITAL LAB за 5–8 днів запускає комерційного Telegram-бота: запис клієнтів, каталог, відповіді 24/7 та передача замовлень у CRM.\n\nНапишіть у директ «БОТ» — підготуємо прототип під ваш бізнес.',
  },
  {
    id: 'slot_ai_crm',
    title: 'AI-агент продажів та CRM-система під ключ',
    topic: 'Автоматизація обробки лідів через AI-агента продажів і CRM',
    offer: 'Єдина воронка продажів: сайт + CRM + AI-менеджер + Telegram-сповіщення від NEXORA DIGITAL LAB',
    targetAudience: 'Власники малого й середнього бізнесу, відділи продажів, агенції',
    imagePath: '/src/assets/images/nexora_crm_ai_ad_1795650411067.jpg',
    hashtags: '#nexora #aicrm #продажі #автоматизаціябізнесу #crm',
    fallbackTelegram:
      'Скільки заявок губиться між таблицями, месенджерами та виставленням рахунків?\n\nNEXORA DIGITAL LAB об’єднує сайт, CRM, AI-агента продажів та Telegram-сповіщення в єдину систему: кожен лід фіксується миттєво й отримує персоналізовану пропозицію.\n\nНапишіть «CRM» — проведемо короткий розбір вашої воронки.',
    fallbackInstagram:
      'Скільки лідів губиться між таблицею, директ-повідомленнями та рахунками?\n\nNEXORA DIGITAL LAB об’єднує сайт, CRM, AI-агента продажів і Telegram в єдину систему автоматичного доведення клієнта до оплати.\n\nПишіть «CRM» у директ — покажемо, як це працює на прикладі вашої ніші.',
  },
  {
    id: 'slot_ecosystem',
    title: 'Цифрова інфраструктура NEXORA: сайт + бот + реклама',
    topic: 'Комплексний запуск цифрової інфраструктури для стабільного потоку лідів',
    offer: 'Повна діджитал-екосистема NEXORA DIGITAL LAB: сайт, бот, CRM та автомаркетинг',
    targetAudience: 'Підприємці, що шукають системний потік клієнтів замість розрізнених підрядників',
    imagePath: '/src/assets/images/nexora_ecosystem_reels_1795650411386.jpg',
    hashtags: '#nexoradigitallab #діджиталізація #сайти #таргет #автоматизація',
    fallbackTelegram:
      'Потрібен стабільний потік клієнтів, а не набір розрізнених інструментів?\n\nNEXORA DIGITAL LAB будує єдину цифрову інфраструктуру під ключ: швидкий сайт, Telegram-бот, CRM, AI-асистент і запуск реклами з прозорою аналітикою.\n\nНапишіть «АУДИТ» — підберемо оптимальну конфігурацію запуску.',
    fallbackInstagram:
      'Потрібен стабільний потік заявок, а не розрізнені таблиці й підрядники?\n\nNEXORA DIGITAL LAB запускає комплексну цифрову інфраструктуру під ключ: сайт + Telegram-бот + CRM + AI-агент.\n\nНапишіть «АУДИТ» у директ — розрахуємо оптимальний запуск під ваш бюджет.',
  },
  {
    id: 'slot_tg_shop',
    title: 'Telegram-магазин без комісій маркетплейсів',
    topic: 'Запуск каталогу товарів та кошика прямо всередині Telegram',
    offer: 'Telegram-магазин від NEXORA DIGITAL LAB: каталог, кошик, замовлення і статуси в одному вікні',
    targetAudience: 'Локальні бренди, інтернет-магазини в Instagram, доставка їжі та квітів',
    imagePath: '/src/assets/images/nexora_botcraft_ad_1795650410861.jpg',
    hashtags: '#nexora #telegramshop #ecommerce #бізнесвукраїні #боти',
    fallbackTelegram:
      'Продавайте прямо в Telegram без переходу клієнтів на складні сайти!\n\nNEXORA DIGITAL LAB створює Telegram-магазини з каталогом, кошиком, оформленням доставки, реквізитами та миттєвим сповіщенням адміністратора.\n\nНапишіть «МАГАЗИН» — надішлемо демо-приклади.',
    fallbackInstagram:
      'Покупці в Instagram часто відвалюються на етапі переходу на сайт і заповнення довгих форм.\n\nTelegram-магазин від NEXORA DIGITAL LAB дозволяє обрати товар, оформити доставку й оплатити замовлення в 3 кліки прямо у месенджері.\n\nПишіть «МАГАЗИН» у директ — надішлемо приклади запущених ботів.',
  },
  {
    id: 'slot_audit',
    title: 'Автоматизація рутини та інтеграції під бізнес',
    topic: 'Зменшення ручної роботи менеджерів на 60% завдяки автосценаріям',
    offer: 'Скрізна автоматизація заявок, КП, рахунків та соцмереж від NEXORA DIGITAL LAB',
    targetAudience: 'Компанії з потоком заявок, які хочуть масштабуватись без роздування штату',
    imagePath: '/src/assets/images/nexora_crm_ai_ad_1795650411067.jpg',
    hashtags: '#nexora #бізнеспроцеси #автоворонка #aiдлябізнесу #crm',
    fallbackTelegram:
      'Якщо менеджер щодня копіює заявки вручну — бізнес втрачає і час, і гроші.\n\nNEXORA DIGITAL LAB з’єднує форми сайту, Instagram, Telegram і CRM в один автоматичний конвеєр: заявка → КП → рахунок → сповіщення.\n\nНапишіть «РОЗБІР» для консультації.',
    fallbackInstagram:
      'Якщо команда щодня переносить заявки вручну — ви втрачаєте і швидкість, і продажі.\n\nNEXORA DIGITAL LAB автоматизує шлях клієнта від першого кліку до рахунку та оплати.\n\nНапишіть «РОЗБІР» у директ — підкажемо, що можна автоматизувати за 7 днів.',
  },
];

export interface BillboardRunLog {
  id: string;
  timestamp: string;
  trigger: 'auto' | 'manual';
  slotTitle: string;
  usedAi: boolean;
  telegramStatus: string;
  instagramStatus: string;
  ok: boolean;
}

export interface BillboardAutopilotState {
  enabled: boolean;
  intervalMinutes: number;
  channels: {
    telegram: boolean;
    instagram: boolean;
  };
  useAiGeneration: boolean;
  landingUrl: string;
  cursorIndex: number;
  totalPublished: number;
  lastRunAt: string;
  nextRunAt: string;
  lastStatus: string;
  logs: BillboardRunLog[];
}

const STATE_SETTING_KEY = 'billboard_autopilot_state';

const DEFAULT_STATE: BillboardAutopilotState = {
  enabled: false,
  intervalMinutes: 720, // кожні 12 годин за замовчуванням
  channels: {
    telegram: true,
    instagram: true,
  },
  useAiGeneration: true,
  landingUrl: '',
  cursorIndex: 0,
  totalPublished: 0,
  lastRunAt: '',
  nextRunAt: '',
  lastStatus: 'Автопілот готовий до запуску.',
  logs: [],
};

let cycleLock = false;
let schedulerHandle: ReturnType<typeof setInterval> | null = null;

function readState(): BillboardAutopilotState {
  try {
    const raw = getSetting(STATE_SETTING_KEY);
    if (!raw) return { ...DEFAULT_STATE, channels: { ...DEFAULT_STATE.channels }, logs: [] };
    const parsed = JSON.parse(raw) as Partial<BillboardAutopilotState>;
    return {
      enabled: Boolean(parsed.enabled),
      intervalMinutes:
        typeof parsed.intervalMinutes === 'number' && parsed.intervalMinutes >= 15
          ? Math.min(10080, Math.round(parsed.intervalMinutes))
          : DEFAULT_STATE.intervalMinutes,
      channels: {
        telegram: parsed.channels?.telegram !== false,
        instagram: parsed.channels?.instagram !== false,
      },
      useAiGeneration: parsed.useAiGeneration !== false,
      landingUrl: typeof parsed.landingUrl === 'string' ? parsed.landingUrl.trim() : '',
      cursorIndex:
        typeof parsed.cursorIndex === 'number' && parsed.cursorIndex >= 0
          ? parsed.cursorIndex
          : 0,
      totalPublished:
        typeof parsed.totalPublished === 'number' && parsed.totalPublished >= 0
          ? parsed.totalPublished
          : 0,
      lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : '',
      nextRunAt: typeof parsed.nextRunAt === 'string' ? parsed.nextRunAt : '',
      lastStatus:
        typeof parsed.lastStatus === 'string' && parsed.lastStatus
          ? parsed.lastStatus
          : DEFAULT_STATE.lastStatus,
      logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 15) : [],
    };
  } catch {
    return { ...DEFAULT_STATE, channels: { ...DEFAULT_STATE.channels }, logs: [] };
  }
}

function buildTrackedLandingUrl(baseUrl: string, source: 'telegram' | 'instagram', slotId: string): string {
  const clean = baseUrl.trim().replace(/#.*$/, '');
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    parsed.searchParams.set('utm_source', source);
    parsed.searchParams.set('utm_medium', 'billboard');
    parsed.searchParams.set('utm_campaign', slotId);
    return `${parsed.toString()}#order-form`;
  } catch {
    return clean;
  }
}

function writeState(state: BillboardAutopilotState): void {
  setSetting(
    STATE_SETTING_KEY,
    JSON.stringify({
      ...state,
      logs: state.logs.slice(0, 15),
    })
  );
}

export function getBillboardAutopilotStatus() {
  const state = readState();
  const imgbb = resolveImgbbApiKey();
  const cdnCache = getBillboardCdnCache();
  const uniqueImages = Array.from(new Set(BILLBOARD_SLOTS.map((s) => s.imagePath)));
  const cachedBannersCount = uniqueImages.filter((p) => Boolean(cdnCache[p])).length;
  const tg = resolveTelegramConfig();
  const tgReady = Boolean(tg.token && tg.adsChatId && tg.adsChatVerified);
  const igReady = Boolean(resolveMetaConfig().token);

  return {
    ...state,
    isRunningNow: cycleLock,
    imgbbConfigured: Boolean(imgbb.key),
    imgbbSource: imgbb.source,
    maskedImgbbKey: imgbb.key ? maskSecret(imgbb.key) : '',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    telegramReady: tgReady,
    telegramAdsChatId: tg.adsChatId,
    telegramAdsVerified: tg.adsChatVerified,
    telegramAdsVerifiedAt: tg.adsVerifiedAt,
    instagramReady: igReady,
    totalBannersCount: uniqueImages.length,
    cachedBannersCount,
    nextSlot: BILLBOARD_SLOTS[state.cursorIndex % BILLBOARD_SLOTS.length],
    slotsCount: BILLBOARD_SLOTS.length,
  };
}

export function updateBillboardAutopilotConfig(patch: {
  enabled?: boolean;
  intervalMinutes?: number;
  channels?: { telegram?: boolean; instagram?: boolean };
  useAiGeneration?: boolean;
  landingUrl?: string;
  imgbbApiKey?: string;
}) {
  const current = readState();

  if (typeof patch.imgbbApiKey === 'string' && patch.imgbbApiKey.trim()) {
    saveImgbbApiKey(patch.imgbbApiKey.trim());
  }

  let nextLandingUrl = current.landingUrl;
  if (typeof patch.landingUrl === 'string') {
    const candidateUrl = patch.landingUrl.trim().slice(0, 400);
    if (!candidateUrl || isSafeHttpUrl(candidateUrl)) {
      nextLandingUrl = candidateUrl;
    }
  }

  const nextChannels = {
    telegram:
      typeof patch.channels?.telegram === 'boolean'
        ? patch.channels.telegram
        : current.channels.telegram,
    instagram:
      typeof patch.channels?.instagram === 'boolean'
        ? patch.channels.instagram
        : current.channels.instagram,
  };
  const tgCfg = resolveTelegramConfig();
  const igReady = Boolean(resolveMetaConfig().token);

  if (
    patch.enabled === true &&
    nextChannels.telegram &&
    !tgCfg.adsChatVerified &&
    (!nextChannels.instagram || !igReady)
  ) {
    throw new Error(
      'Автопублікацію в Telegram заблоковано: спочатку успішно виконайте «Тест рекламної групи» для підтвердження доступу та прав.'
    );
  }

  const nextEnabled = typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled;
  const nextInterval =
    typeof patch.intervalMinutes === 'number' && Number.isFinite(patch.intervalMinutes)
      ? Math.max(15, Math.min(10080, Math.round(patch.intervalMinutes)))
      : current.intervalMinutes;

  const updated: BillboardAutopilotState = {
    ...current,
    enabled: nextEnabled,
    intervalMinutes: nextInterval,
    channels: nextChannels,
    useAiGeneration:
      typeof patch.useAiGeneration === 'boolean'
        ? patch.useAiGeneration
        : current.useAiGeneration,
    landingUrl: nextLandingUrl,
    nextRunAt: nextEnabled
      ? current.nextRunAt && Date.parse(current.nextRunAt) > Date.now()
        ? current.nextRunAt
        : new Date(Date.now() + nextInterval * 60_000).toISOString()
      : '',
    lastStatus: nextEnabled
      ? nextChannels.telegram && !tgCfg.adsChatVerified
        ? 'Автопілот активний (Telegram очікує успішного тесту рекламної групи).'
        : 'Автопілот активний — публікації йтимуть за розкладом автоматично.'
      : typeof patch.landingUrl === 'string' && patch.enabled === undefined
        ? 'Посилання головної сторінки для автопілоту збережено.'
        : 'Автопілот поставлено на паузу.',
  };

  writeState(updated);
  return getBillboardAutopilotStatus();
}

export async function syncBillboardCreativesToCdn(): Promise<{
  ok: boolean;
  synced: number;
  total: number;
  urls: Record<string, string>;
  error?: string;
}> {
  const uniqueImages = Array.from(new Set(BILLBOARD_SLOTS.map((s) => s.imagePath)));
  const urls: Record<string, string> = {};
  let firstError = '';

  for (const imgPath of uniqueImages) {
    const res = await resolveOrUploadPublicBannerUrl(imgPath);
    if (res.ok && res.url) {
      urls[imgPath] = res.url;
    } else if (!firstError && res.error) {
      firstError = res.error;
    }
  }

  const synced = Object.keys(urls).length;
  return {
    ok: synced === uniqueImages.length,
    synced,
    total: uniqueImages.length,
    urls,
    error: synced === uniqueImages.length ? undefined : firstError || 'Не всі банери вдалося завантажити.',
  };
}

export async function runBillboardCycle(trigger: 'auto' | 'manual'): Promise<{
  ok: boolean;
  log: BillboardRunLog;
  status: ReturnType<typeof getBillboardAutopilotStatus>;
}> {
  if (cycleLock) {
    const status = getBillboardAutopilotStatus();
    return {
      ok: false,
      log: {
        id: crypto.randomUUID().slice(0, 8),
        timestamp: new Date().toISOString(),
        trigger,
        slotTitle: 'Паралельний запуск заблоковано',
        usedAi: false,
        telegramStatus: 'Очікування завершення попереднього циклу',
        instagramStatus: 'Очікування завершення попереднього циклу',
        ok: false,
      },
      status,
    };
  }

  cycleLock = true;
  try {
    const state = readState();
    const slot = BILLBOARD_SLOTS[state.cursorIndex % BILLBOARD_SLOTS.length];

    let tgBaseText = slot.fallbackTelegram;
    let igBaseText = slot.fallbackInstagram;
    let tags = slot.hashtags;
    let usedAi = false;

    if (state.useAiGeneration && process.env.GEMINI_API_KEY?.trim()) {
      try {
        const aiPack = await generateContentPack({
          topic: slot.topic,
          offer: slot.offer,
          targetAudience: slot.targetAudience,
          tone: 'Сучасний, експертний, переконливий, без води та фейкових обіцянок',
        });
        tags = aiPack.hashtags || slot.hashtags;
        if (aiPack.telegramPost?.trim()) {
          tgBaseText = aiPack.telegramPost.trim();
        }
        if (aiPack.instagramPost?.trim()) {
          igBaseText = aiPack.instagramPost.trim();
        }
        usedAi = true;
      } catch {
        // Безпечний фолбек на підготовлений оффер слоту
      }
    }

    const tgLink = buildTrackedLandingUrl(state.landingUrl, 'telegram', slot.id);
    const igLink = buildTrackedLandingUrl(state.landingUrl, 'instagram', slot.id);
    const tgText = [
      tgBaseText,
      tgLink ? `Залишити заявку на головній сторінці:\n${tgLink}` : '',
      tags,
    ]
      .filter(Boolean)
      .join('\n\n');
    const igText = [
      igBaseText,
      igLink ? `Головна сторінка та форма заявки:\n${igLink}` : '',
      tags,
    ]
      .filter(Boolean)
      .join('\n\n');

    let telegramStatus = 'Вимкнено в налаштуваннях';
    let tgOk = false;
    if (state.channels.telegram) {
      const tgCfg = resolveTelegramConfig();
      if (!tgCfg.adsChatId) {
        telegramStatus = 'Пропущено: не вказано Telegram Chat ID для рекламної групи';
      } else if (!tgCfg.adsChatVerified) {
        telegramStatus =
          trigger === 'auto'
            ? 'Заблоковано автопублікацію: спочатку виконайте «Тест рекламної групи»'
            : 'Очікує тест групи: спочатку натисніть «Тест рекламної групи»';
      } else {
        const tgRes = await sendTelegramPhotoFile(slot.imagePath, tgText, tgCfg.adsChatId);
        tgOk = tgRes.sent;
        telegramStatus = tgRes.sent
          ? `Опубліковано в рекламну групу (${tgCfg.adsChatId})`
          : `Помилка: ${tgRes.reason || 'не вдалося надіслати'}`;
      }
    }

    let instagramStatus = 'Вимкнено в налаштуваннях';
    let igOk = false;
    if (state.channels.instagram) {
      const igRes = await publishSocialPost({
        platform: 'Instagram',
        caption: igText,
        mediaUrl: slot.imagePath,
      });
      igOk = igRes.ok;
      instagramStatus = igRes.ok
        ? `Опубліковано (ID: ${igRes.remoteId || 'ok'})`
        : `Пропущено: ${igRes.error || 'помилка API'}`;
    }

    const anySucceeded = tgOk || igOk;
    const nowIsoStr = new Date().toISOString();
    const logEntry: BillboardRunLog = {
      id: `bb_${crypto.randomUUID().slice(0, 8)}`,
      timestamp: nowIsoStr,
      trigger,
      slotTitle: slot.title,
      usedAi,
      telegramStatus,
      instagramStatus,
      ok: anySucceeded,
    };

    const nextCursor = (state.cursorIndex + 1) % BILLBOARD_SLOTS.length;
    const nextState: BillboardAutopilotState = {
      ...state,
      cursorIndex: anySucceeded ? nextCursor : state.cursorIndex,
      totalPublished: anySucceeded ? state.totalPublished + 1 : state.totalPublished,
      lastRunAt: nowIsoStr,
      nextRunAt: state.enabled
        ? new Date(Date.now() + state.intervalMinutes * 60_000).toISOString()
        : '',
      lastStatus: anySucceeded
        ? `Останній цикл («${slot.title}»): TG [${tgOk ? 'OK' : '—'}] · IG [${igOk ? 'OK' : '—'}]`
        : `Цикл не опубліковано — перевірте статуси каналів у журналі нижче.`,
      logs: [logEntry, ...state.logs].slice(0, 15),
    };

    writeState(nextState);
    return {
      ok: anySucceeded,
      log: logEntry,
      status: getBillboardAutopilotStatus(),
    };
  } finally {
    cycleLock = false;
  }
}

export function startBillboardScheduler(): void {
  if (schedulerHandle) return;
  schedulerHandle = setInterval(() => {
    if (cycleLock) return;
    const state = readState();
    if (!state.enabled || !state.nextRunAt) return;
    const dueMs = Date.parse(state.nextRunAt);
    if (!Number.isFinite(dueMs) || Date.now() < dueMs) return;

    void runBillboardCycle('auto').catch((err) => {
      safeLogError('BillboardAutopilot', err);
    });
  }, 60_000);
}
