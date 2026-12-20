import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Mail,
  MessageSquare,
  Moon,
  Send,
  Sun,
} from 'lucide-react';
import { formatUah } from '../lib/api';
import { fetchPublicServices, submitPublicLead } from '../lib/firestoreStore';
import { BUSINESS_CATEGORIES, type ServiceItem } from '../types';
import { ResilientImage } from './ResilientImage';

interface PublicStudioProps {
  darkMode: boolean;
  onToggleTheme: () => void;
  onOpenWorkspace: () => void;
}

type PillarKey = 'growth' | 'botcraft' | 'automation' | 'mobile' | 'ai';

const ECOSYSTEM_PILLARS: Record<
  PillarKey,
  {
    label: string;
    title: string;
    description: string;
    capabilities: string[];
    image: string;
    imageAlt: string;
  }
> = {
  growth: {
    label: 'NEXORA GROWTH',
    title: 'Системне залучення клієнтів, CRM та продажі',
    description:
      'Пошук бізнесів за нішею та регіоном, воронка від першого контакту до фактичної оплати, AI-агент з підготовки комерційних пропозицій та управління рекламними бюджетами.',
    capabilities: [
      'Пошук потенційних клієнтів через публічні джерела',
      'Повна CRM-воронка: Новий → Контакт → Переговори → Пропозиція → Замовлення → Оплата',
      'Персоналізовані комерційні пропозиції та рахунки з обліком оплат',
      'Єдиний центр рекламних кампаній Meta Ads та TikTok Ads',
    ],
    image: '/src/assets/images/nexora_hero_studio_1795355843385.jpg',
    imageAlt: 'Цифрова студія NEXORA Growth',
  },
  botcraft: {
    label: 'BOTCRAFT',
    title: 'Конструктор Telegram-ботів та магазинів у Telegram',
    description:
      'Самостійний продукт екосистеми зі збереженою архітектурою: швидкий запуск торгових ботів, сервісного запису, каталогів і прийому замовлень за SaaS-моделлю.',
    capabilities: [
      'Готові шаблони: Telegram-магазин, запис клієнтів, збір заявок',
      'Гнучке меню, каталог товарів та привітальні сценарії',
      'Підключення власного токена @BotFather з перевіркою Telegram API',
      'SaaS-тарифи оренди та супроводу для бізнес-клієнтів',
    ],
    image: '/src/assets/images/botcraft_product_showcase_1795355843431.jpg',
    imageAlt: 'Інтерфейс Telegram-магазину BotCraft',
  },
  automation: {
    label: 'NEXORA AUTOMATION',
    title: 'Сценарії бізнес-автоматизації без рутинних втрат',
    description:
      'Універсальний рушій правил Тригер → Умова → Дія, що з’єднує сайт, CRM, Telegram-сповіщення, генерацію рахунків та контроль рекламних витрат.',
    capabilities: [
      'Автоматичне створення картки клієнта та сповіщення в Telegram',
      'Генерація чернетки КП одразу після надходження нового запиту',
      'Синхронізація статусу угоди після підтвердження оплати рахунку',
      'Повний журнал виконання подій із контролем помилок',
    ],
    image: '/src/assets/images/nexora_automation_mesh_1795355842624.jpg',
    imageAlt: 'Модульна архітектура NEXORA Automation',
  },
  mobile: {
    label: 'MOBILE & IoT',
    title: 'Android-застосунки та інтелектуальне управління пристроями',
    description:
      'Проєктування мобільних клієнтів для бізнесу, сервісних команд і телеметрії обладнання з надійним API-обміном.',
    capabilities: [
      'Нативні та кросплатформні Android-застосунки під задачі бізнесу',
      'Інтерфейси моніторингу та керування IoT-сенсорами і модулями',
      'Захищена авторизація та push-сповіщення про критичні події',
      'Інтеграція мобільних даних з центральною CRM та аналітикою',
    ],
    image: '/src/assets/images/nexora_mobile_iot_1795355843302.jpg',
    imageAlt: 'Android-рішення та IoT обладнання NEXORA',
  },
  ai: {
    label: 'NEXORA AI',
    title: 'AI-агенти продажів та мультиплатформна контент-студія',
    description:
      'Практичне використання мовних моделей для прискорення комерційних угод, відповіді на заперечення клієнтів і регулярної генерації контенту під соцмережі.',
    capabilities: [
      'AI Sales Agent: аналіз клієнта, підбір послуг та відповіді на заперечення',
      'AI Content Studio: єдина ідея → Telegram, Instagram, TikTok та реклама',
      'Контроль якості: зовнішні повідомлення надсилаються після підтвердження менеджером',
      'Власний бізнес-асистент для стратегічних і технічних завдань',
    ],
    image: '/src/assets/images/nexora_automation_mesh_1795355842624.jpg',
    imageAlt: 'AI-інфраструктура NEXORA',
  },
};

const CASE_STUDIES = [
  {
    id: 'case-tsk',
    domain: 'Виїзний сервіс 24/7 · Хмельницький',
    title: 'TSK MOBILE KHM — прийом термінових заявок у Telegram',
    metric: 'Запуск за 6 днів · 0 втрачених нічних звернень',
    summary:
      'Клієнти самостійно обирають послугу, марку авто, діаметр коліс (R15–R22) та надсилають геолокацію на карті. Заявка миттєво летить майстру.',
    image: '/src/assets/images/mobile_tire_bot_1795392427556.jpg',
    imageAlt: 'Telegram-бот виїзного сервісу TSK MOBILE KHM',
    serviceId: 'srv_tg_bot',
    presetCategory: 'СТО',
    presetNeeds: 'Потрібен Telegram-бот для прийому заявок 24/7 з вибором послуг, контактом та передачею в Telegram/CRM.',
  },
  {
    id: 'case-beauty',
    domain: 'Салони краси та косметологія',
    title: 'Автозапис клієнтів та каталог процедур без очікування',
    metric: '–60% ручної переписки · запис у 3 кліки',
    summary:
      'Бот показує прайс процедур і вільні години, збирає контакти в неробочий час та розвантажує адміністратора від однотипних питань.',
    image: '/src/assets/images/beauty_salon_bot_1795392427214.jpg',
    imageAlt: 'Telegram-бот запису клієнтів у салон краси',
    serviceId: 'srv_tg_bot',
    presetCategory: 'Салони краси',
    presetNeeds: 'Потрібен бот для онлайн-запису клієнтів, прайсом процедур та автоматичним підтвердженням запису.',
  },
  {
    id: 'case-ecosystem',
    domain: 'B2B та сфера послуг',
    title: 'Єдина воронка: сайт + CRM + AI-підготовка пропозицій',
    metric: 'КП за 2 хвилини · прозора історія угод',
    summary:
      'Кожна заявка з реклами чи сайту автоматично потрапляє в CRM, надсилає сповіщення в Telegram і формує чернетку комерційної пропозиції та рахунку.',
    image: '/src/assets/images/nexora_crm_ai_ad_1795650411067.jpg',
    imageAlt: 'Єдина система продажів NEXORA Growth',
    serviceId: 'srv_complex',
    presetCategory: 'Компанії під автоматизацію',
    presetNeeds: 'Цікавить комплексна система під ключ: сайт, CRM, Telegram-сповіщення та автоматизація КП.',
  },
];

const LAUNCH_STEPS = [
  {
    step: '01. Заявка',
    title: 'Короткий бриф на сайті або в Telegram',
    text: 'Залишаєте контакт і 2–3 речення про вашу нішу — ми одразу фіксуємо запит у системі.',
  },
  {
    step: '02. Прототип',
    title: 'Розрахунок і сценарій за 24 години',
    text: 'Формуємо конкретне КП з термінами, вартістю та архітектурою майбутнього рішення.',
  },
  {
    step: '03. Розробка',
    title: 'Запуск сайту, бота або CRM за 5–14 днів',
    text: 'Налаштовуємо дизайн, форми, ботів @BotFather, аналітику та перевіряємо кожен сценарій.',
  },
  {
    step: '04. Трафік і підтримка',
    title: 'Підключення реклами й масштабування',
    text: 'Запускаємо Meta / TikTok / Telegram кампанії, навчаємо команду та супроводжуємо систему.',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Скільки часу займає запуск проєкту?',
    a: 'Комерційний Telegram-бот для прийому заявок або запису запускається за 5–8 робочих днів. Telegram-магазин або лендінг із CRM — 7–14 днів. Комплексна екосистема під ключ займає 3–5 тижнів залежно від інтеграцій.',
  },
  {
    q: 'Чи можна замовити лише сайт, бота або рекламу окремо?',
    a: 'Так. У каталозі вище є 10 окремих послуг — ви можете стартувати з одного інструмента (наприклад, Telegram-бота від 14 000 ₴ або тарифу BotCraft від 790 ₴/міс) і поступово додати CRM чи рекламу.',
  },
  {
    q: 'Як відбувається оплата та чи фіксується кошторис до старту?',
    a: 'Після короткого обговорення ви отримуєте деталізоване КП та фіксовану вартість. Оплата зазвичай ділиться на етапи (старт робіт і фінальна здача), а всі доступи (домен, бот, рекламний кабінет) оформлюються на вас.',
  },
  {
    q: 'Що відбувається одразу після того, як я залишу заявку?',
    a: 'Ваш запит миттєво зберігається в NEXORA CRM і дублюється нашому керівнику проєктів у Telegram. Протягом робочого дня ви отримаєте відповідь із готовими прикладами під вашу нішу та орієнтовним планом запуску.',
  },
];

const QUICK_ORDER_PRESETS = [
  {
    label: 'Сайт під ключ',
    serviceId: 'srv_websites',
    budgetUah: '26000',
    needs: 'Потрібен сучасний сайт або лендінг із формою заявок, аналітикою та передачею лідів у Telegram/CRM.',
  },
  {
    label: 'Telegram-бот / магазин',
    serviceId: 'srv_tg_bot',
    budgetUah: '14000',
    needs: 'Потрібен комерційний Telegram-бот для прийому заявок, каталогу послуг або онлайн-запису клієнтів.',
  },
  {
    label: 'AI-продажі + CRM',
    serviceId: 'srv_automation',
    budgetUah: '18000',
    needs: 'Потрібна автоматизація обробки заявок, CRM-воронка, сповіщення в Telegram і підготовка КП.',
  },
  {
    label: 'Комплексна система',
    serviceId: 'srv_complex',
    budgetUah: '65000',
    needs: 'Цікавить комплексний запуск під ключ: сайт + Telegram-бот + CRM + реклама для стабільного потоку клієнтів.',
  },
];

export function PublicStudio({
  darkMode,
  onToggleTheme,
  onOpenWorkspace,
}: PublicStudioProps) {
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loadingServices, setLoadingServices] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<string>('Усі');
  const [activePillar, setActivePillar] = useState<PillarKey>('growth');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  const [utmMeta, setUtmMeta] = useState({
    utmSource: '',
    utmMedium: '',
    utmCampaign: '',
  });

  const formOpenedAtRef = useRef<number>(Date.now());
  const [formData, setFormData] = useState({
    contactName: '',
    companyName: '',
    contactInfo: '',
    category: BUSINESS_CATEGORIES[0] as string,
    serviceId: '',
    budgetUah: '',
    needs: '',
    websiteUrl: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const utmSource = params.get('utm_source')?.trim() || '';
    const utmMedium = params.get('utm_medium')?.trim() || '';
    const utmCampaign = params.get('utm_campaign')?.trim() || '';
    const requestedService = params.get('service')?.trim() || '';

    if (utmSource || utmMedium || utmCampaign) {
      setUtmMeta({ utmSource, utmMedium, utmCampaign });
    }

    let active = true;
    fetchPublicServices()
      .then((list) => {
        if (!active) return;
        setServices(list);
        if (list.length) {
          const matched = requestedService
            ? list.find((s) => s.id === requestedService)
            : undefined;
          setFormData((prev) => ({
            ...prev,
            serviceId: matched?.id || prev.serviceId || list[0].id,
            budgetUah: matched ? String(matched.price_uah) : prev.budgetUah,
          }));
        }
      })
      .catch(() => {
        if (active) setServices([]);
      })
      .finally(() => {
        if (active) setLoadingServices(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const serviceCategories = [
    'Усі',
    ...Array.from(new Set(services.map((s) => s.category))),
  ];

  const filteredServices =
    selectedCategory === 'Усі'
      ? services
      : services.filter((s) => s.category === selectedCategory);

  function scrollToOrderForm() {
    const el = document.getElementById('order-form');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  }

  function handleSelectServiceForOrder(service: ServiceItem) {
    setFormData((prev) => ({
      ...prev,
      serviceId: service.id,
      budgetUah: String(service.price_uah),
    }));
    setSubmitSuccess(null);
    scrollToOrderForm();
  }

  function handleApplyPreset(preset: {
    serviceId: string;
    budgetUah: string;
    needs: string;
    category?: string;
  }) {
    const matched = services.find((s) => s.id === preset.serviceId);
    setFormData((prev) => ({
      ...prev,
      serviceId: matched?.id || preset.serviceId,
      budgetUah: matched ? String(matched.price_uah) : preset.budgetUah,
      category: preset.category || prev.category,
      needs: preset.needs,
    }));
    setSubmitSuccess(null);
    setSubmitError(null);
    scrollToOrderForm();
  }

  function validateContactInput(raw: string): boolean {
    const val = raw.trim();
    if (val.length < 3) return false;
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
    const isTelegram = /^@[a-zA-Z0-9_]{3,}$/.test(val) || /t\.me\/[a-zA-Z0-9_]{3,}/i.test(val);
    const digits = val.replace(/\D/g, '');
    const isPhone = digits.length >= 9 && digits.length <= 15;
    return isEmail || isTelegram || isPhone || val.length >= 5;
  }

  async function handleSubmitOrder(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setSubmitSuccess(null);

    if (!formData.contactName.trim()) {
      setSubmitError('Будь ласка, вкажіть ваше ім’я.');
      return;
    }
    if (!validateContactInput(formData.contactInfo)) {
      setSubmitError(
        'Вкажіть коректний контакт: @username у Telegram, номер телефону (+380...) або email.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitPublicLead({
        contactName: formData.contactName,
        companyName: formData.companyName,
        contactInfo: formData.contactInfo,
        category: formData.category,
        serviceId: formData.serviceId,
        budgetUah: formData.budgetUah ? Number(formData.budgetUah) : 0,
        needs: formData.needs,
        utmSource: utmMeta.utmSource,
        utmMedium: utmMeta.utmMedium,
        utmCampaign: utmMeta.utmCampaign,
        _hp: formData.websiteUrl,
        submittedAfterMs: Date.now() - formOpenedAtRef.current,
      });
      const statusDetails = [
        res.leadSaved ? 'Лід збережено у CRM' : 'Лід не збережено',
        res.telegramSent
          ? 'Telegram надіслано'
          : `Telegram не надіслано${res.telegramError ? ` (${res.telegramError})` : ''}`,
        res.crmAutomationOk
          ? 'автоматизація CRM виконана'
          : `сповіщення/автоматизація CRM не вдалася${res.crmError ? ` (${res.crmError})` : ''}`,
      ].join(' · ');
      setSubmitSuccess(
        `${statusDetails}. Ми отримали ваш контакт і зв’яжемося найближчим часом.`
      );
      formOpenedAtRef.current = Date.now();
      setFormData((prev) => ({
        ...prev,
        contactName: '',
        companyName: '',
        contactInfo: '',
        budgetUah: '',
        needs: '',
        websiteUrl: '',
      }));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Не вдалося надіслати заявку.');
    } finally {
      setSubmitting(false);
    }
  }

  const pillar = ECOSYSTEM_PILLARS[activePillar];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#060A14] dark:text-slate-100 transition-colors">
      {/* Top Bar Contract: strictly 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-[#060A14]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            NEXORA DIGITAL LAB
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a
              href="#ecosystem"
              className="hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0"
            >
              Екосистема
            </a>
            <a
              href="#cases"
              className="hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0"
            >
              Кейси
            </a>
            <a
              href="#services"
              className="hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0"
            >
              Послуги
            </a>
            <a
              href="#faq"
              className="hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0"
            >
              FAQ
            </a>
            <button
              type="button"
              onClick={onOpenWorkspace}
              className="hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              NEXORA OS
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <a
              href="#order-form"
              className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500"
            >
              Залишити заявку
            </a>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-10 pb-14 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between gap-8">
              <div className="space-y-5">
                <p className="text-sm font-semibold text-cyan-600 dark:text-cyan-400 tracking-wide">
                  NEXORA DIGITAL LAB · Технології · Автоматизація · Ріст
                </p>
                <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.1] text-slate-900 dark:text-white text-balance">
                  Цифрова інфраструктура для стабільного потоку заявок і продажів
                </h1>
                <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                  Будуємо комерційні сайти, CRM-системи, Telegram-боти й магазини BotCraft,
                  впроваджуємо AI-агентів продажів та налаштовуємо рекламу Meta і TikTok під ключ
                  за 5–14 робочих днів.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <a
                  href="#order-form"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
                >
                  Залишити заявку на запуск
                  <ArrowRight className="w-4 h-4" />
                </a>
                <a
                  href="#services"
                  className="inline-flex items-center px-5 py-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 dark:hover:border-cyan-500 text-slate-800 dark:text-slate-200 font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
                >
                  Послуги та ціни
                </a>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[280px] sm:min-h-[360px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                <ResilientImage
                  src="/src/assets/images/nexora_main_page_hero_promo_1795702367653.jpg"
                  alt="Інженерна студія та цифрова платформа NEXORA DIGITAL LAB"
                  fallbackTitle="NEXORA DIGITAL LAB"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#060A14]/85 via-[#060A14]/25 to-transparent flex items-end p-6">
                  <div className="text-sm text-slate-200">
                    <span className="font-semibold text-white">Запуск цифрових систем під ключ</span>
                    <span className="mx-2 text-cyan-400">·</span>
                    <span>Сайти · BotCraft · CRM · AI · Реклама</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column Architectural Strip below hero split */}
          <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0C1322] divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
            <div className="p-6">
              <p className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 mb-1">01. Залучення</p>
              <p className="font-display font-bold text-slate-900 dark:text-white">Сайти, реклама і CRM</p>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Ведення угод від першого кліку в рекламі до підтвердженої оплати рахунку.
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 mb-1">02. Торгівля в Telegram</p>
              <p className="font-display font-bold text-slate-900 dark:text-white">Платформа BotCraft</p>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Боти запису, прийом замовлень та Telegram-магазини з тарифами від 790 ₴/міс.
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 mb-1">03. Автоматизація</p>
              <p className="font-display font-bold text-slate-900 dark:text-white">Сценарії та AI-агенти</p>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Миттєві сповіщення в Telegram, автогенерація КП і контент-планів.
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 mb-1">04. Інженерія</p>
              <p className="font-display font-bold text-slate-900 dark:text-white">Mobile, Web та IoT</p>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Android-застосунки, вебсистеми та підключення смарт-пристроїв.
              </p>
            </div>
          </div>
        </section>

        {/* Ecosystem Interactive Explorer */}
        <section
          id="ecosystem"
          className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#090E1A] py-16 lg:py-20"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
              <div>
                <p className="text-sm font-semibold text-cyan-600 dark:text-cyan-400">
                  Архітектура екосистеми
                </p>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white text-balance">
                  П’ять спеціалізованих напрямків в єдиній системі
                </h2>
              </div>

              <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-[#0C1322] border border-slate-200 dark:border-slate-800">
                {(Object.keys(ECOSYSTEM_PILLARS) as PillarKey[]).map((key) => {
                  const item = ECOSYSTEM_PILLARS[key];
                  const active = activePillar === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setActivePillar(key)}
                      className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 bg-slate-50 dark:bg-[#0C1322]">
              <div className="lg:col-span-7 flex flex-col justify-between gap-6">
                <div className="space-y-4">
                  <span className="text-xs font-mono font-semibold text-cyan-600 dark:text-cyan-400">
                    {pillar.label}
                  </span>
                  <h3 className="text-2xl font-bold text-slate-900 dark:text-white text-balance">
                    {pillar.title}
                  </h3>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {pillar.description}
                  </p>
                </div>

                <ul className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-5">
                  {pillar.capabilities.map((cap, i) => (
                    <li
                      key={i}
                      className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-200"
                    >
                      <CheckCircle2 className="w-4 h-4 text-cyan-500 shrink-0 mt-0.5" />
                      <span>{cap}</span>
                    </li>
                  ))}
                </ul>

                <div className="pt-2">
                  <a
                    href="#order-form"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
                  >
                    Обговорити впровадження
                    <ArrowRight className="w-4 h-4" />
                  </a>
                </div>
              </div>

              <div className="lg:col-span-5">
                <div className="h-full min-h-[240px] rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
                  <ResilientImage
                    src={pillar.image}
                    alt={pillar.imageAlt}
                    fallbackTitle={pillar.label}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Proof of Impact / Case Studies */}
        <section
          id="cases"
          className="border-t border-slate-200 dark:border-slate-800/80 py-16 lg:py-20"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-cyan-600 dark:text-cyan-400">
                  Практика впровадження
                </p>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white text-balance">
                  Готові сценарії запуску під реальний бізнес
                </h2>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md">
                Обирайте схожий кейс і натискайте замовити — форма нижче автоматично підставить
                відповідне рішення та бюджет.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {CASE_STUDIES.map((cs) => (
                <article
                  key={cs.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden"
                >
                  <div>
                    <div className="aspect-[4/3] bg-[#060A14] overflow-hidden border-b border-slate-200 dark:border-slate-800">
                      <ResilientImage
                        src={cs.image}
                        alt={cs.imageAlt}
                        fallbackTitle={cs.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-6 space-y-3">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {cs.domain}
                      </div>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white leading-snug">
                        {cs.title}
                      </h3>
                      <p className="text-xs font-mono font-semibold text-cyan-600 dark:text-cyan-400 tabular-nums">
                        {cs.metric}
                      </p>
                      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {cs.summary}
                      </p>
                    </div>
                  </div>
                  <div className="px-6 pb-6 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                    <button
                      type="button"
                      onClick={() =>
                        handleApplyPreset({
                          serviceId: cs.serviceId,
                          budgetUah: cs.serviceId === 'srv_complex' ? '65000' : '14000',
                          needs: cs.presetNeeds,
                          category: cs.presetCategory,
                        })
                      }
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors cursor-pointer"
                    >
                      Замовити схоже рішення
                      <ArrowRight className="w-3.5 h-3.5 text-cyan-500" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* BotCraft Dedicated Product Highlight */}
        <section
          id="botcraft-spotlight"
          className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#090E1A] py-16 lg:py-20"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
              <div className="lg:col-span-5">
                <div className="h-full min-h-[280px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                  <ResilientImage
                    src="/src/assets/images/botcraft_product_showcase_1795355843431.jpg"
                    alt="Продукт BotCraft для Telegram-магазинів"
                    fallbackTitle="BotCraft"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
              <div className="lg:col-span-7 flex flex-col justify-between gap-6">
                <div className="space-y-4">
                  <p className="text-sm font-semibold text-cyan-600 dark:text-cyan-400">
                    Продукт екосистеми · SaaS-платформа
                  </p>
                  <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white text-balance">
                    BotCraft — конструктор Telegram-ботів та магазинів без зайвої складності
                  </h2>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    BotCraft зберігає власну продуктову ідентичність у структурі NEXORA DIGITAL LAB
                    та дозволяє розгортати ботів прийому заявок, онлайн-запису і повноцінні
                    магазини в Telegram з прозорими місячними тарифами.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0C1322]">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Тариф Start</div>
                    <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      790 ₴ / міс
                    </div>
                    <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      Бот прийому заявок і сповіщень
                    </div>
                  </div>
                  <div className="p-4 rounded-lg border border-cyan-500/50 bg-slate-50 dark:bg-[#0C1322]">
                    <div className="text-xs text-cyan-600 dark:text-cyan-400 font-semibold">
                      Тариф Business
                    </div>
                    <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      1 900 ₴ / міс
                    </div>
                    <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      Telegram-магазин, каталог і CRM
                    </div>
                  </div>
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0C1322]">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Тариф Enterprise</div>
                    <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      4 900 ₴ / міс
                    </div>
                    <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      AI-консультант і кастомні API
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Services Catalog */}
        <section
          id="services"
          className="border-t border-slate-200 dark:border-slate-800/80 py-16 lg:py-20"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
              <div>
                <p className="text-sm font-semibold text-cyan-600 dark:text-cyan-400">
                  Комерційний каталог
                </p>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                  10 напрямків послуг NEXORA DIGITAL LAB
                </h2>
              </div>

              <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-[#0C1322] border border-slate-200 dark:border-slate-800">
                {serviceCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedCategory === cat
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {loadingServices ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-48 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0C1322] animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {filteredServices.map((srv) => (
                  <article
                    key={srv.id}
                    className="flex flex-col justify-between p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] hover:border-cyan-500/50 transition-colors"
                  >
                    <div>
                      <div className="flex items-baseline justify-between gap-4">
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {String(srv.sort_order).padStart(2, '0')} · {srv.category} · {srv.billing_type}
                        </span>
                        <span className="text-lg font-bold font-mono tabular-nums text-cyan-600 dark:text-cyan-400 whitespace-nowrap shrink-0">
                          від {formatUah(srv.price_uah)}
                        </span>
                      </div>
                      <h3 className="mt-2 text-lg font-bold text-slate-900 dark:text-white">
                        {srv.name}
                      </h3>
                      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {srv.summary}
                      </p>
                      {srv.client_problem && (
                        <p className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-800/70 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Яку задачу вирішує:{' '}
                          </span>
                          {srv.client_problem}
                        </p>
                      )}
                      <ul className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-400">
                        {srv.deliverables.map((deliv, idx) => (
                          <li key={idx} className="flex items-center gap-2">
                            <span className="text-cyan-500 font-bold">—</span>
                            <span>{deliv}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {srv.timeline ? `Термін: ${srv.timeline}` : 'Індивідуальна комплектація'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSelectServiceForOrder(srv)}
                        className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {srv.cta_label || 'Замовити послугу'}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Launch Process & FAQ */}
        <section
          id="faq"
          className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#090E1A] py-16 lg:py-20"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-14">
            {/* 4-step Process */}
            <div>
              <p className="text-sm font-semibold text-cyan-600 dark:text-cyan-400">
                Прозорий процес запуску
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                Як ми перетворюємо заявку на готовий інструмент продажів
              </h2>

              <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50 dark:bg-[#0C1322] divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
                {LAUNCH_STEPS.map((item) => (
                  <div key={item.step} className="p-6 space-y-2">
                    <div className="text-xs font-mono font-semibold text-cyan-600 dark:text-cyan-400">
                      {item.step}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {item.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {item.text}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* FAQ Accordion */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-5 space-y-3">
                <p className="text-sm font-semibold text-cyan-600 dark:text-cyan-400">
                  Часті запитання
                </p>
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white text-balance">
                  Відповіді перед початком співпраці
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Якщо маєте нестандартну задачу або потрібна інтеграція з вашою поточною CRM чи
                  сайтом — опишіть це у формі заявки нижче.
                </p>
              </div>

              <div className="lg:col-span-7 divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0C1322]">
                {FAQ_ITEMS.map((item, idx) => {
                  const isOpen = openFaqIndex === idx;
                  return (
                    <div key={item.q} className="p-5">
                      <button
                        type="button"
                        onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                        className="w-full flex items-center justify-between gap-4 text-left cursor-pointer"
                      >
                        <span className="text-sm font-bold text-slate-900 dark:text-white">
                          {item.q}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-180 text-cyan-500' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {item.a}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Lead Capture Form + Direct Channels */}
        <section
          id="order-form"
          className="border-t border-slate-200 dark:border-slate-800/80 py-16 lg:py-20"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Info & Quick Presets */}
              <div className="lg:col-span-5 space-y-6">
                <div className="space-y-3">
                  <p className="text-sm font-semibold text-cyan-600 dark:text-cyan-400">
                    Швидкий старт проєкту
                  </p>
                  <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white text-balance">
                    Залишити заявку в NEXORA DIGITAL LAB
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Заявка миттєво зберігається у нашій CRM-системі та передається команді в
                    Telegram для підготовки персонального розрахунку й прототипу.
                  </p>
                </div>

                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Швидкий вибір задачі (підставить параметри у форму):
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {QUICK_ORDER_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => handleApplyPreset(preset)}
                        className="px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] hover:border-cyan-500 text-xs font-semibold text-slate-800 dark:text-slate-200 text-left transition-colors cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Прямі канали зв’язку NEXORA DIGITAL LAB
                  </div>
                  <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <a
                      href="https://t.me/nexora2026_admin_bot"
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2.5 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors"
                    >
                      <MessageSquare className="w-4 h-4 text-cyan-500 shrink-0" />
                      <span>Telegram-бот: @nexora2026_admin_bot</span>
                    </a>
                    <a
                      href="https://chat.whatsapp.com/DzkcF6MyK9I7Lv8qJgVTpG"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2.5 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                    >
                      <MessageSquare className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>WhatsApp-група NEXORA</span>
                    </a>
                    <a
                      href="https://instagram.com/nexoratreid"
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2.5 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors"
                    >
                      <ArrowRight className="w-4 h-4 text-cyan-500 shrink-0" />
                      <span>Instagram: @nexoratreid</span>
                    </a>
                    <a
                      href="mailto:zennnbn162@gmail.com"
                      className="flex items-center gap-2.5 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors"
                    >
                      <Mail className="w-4 h-4 text-cyan-500 shrink-0" />
                      <span>Email: zennnbn162@gmail.com</span>
                    </a>
                  </div>
                </div>
              </div>

              {/* Right Form Card */}
              <div className="lg:col-span-7 p-6 sm:p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
                <form onSubmit={handleSubmitOrder} className="space-y-5">
                  <div className="hidden" aria-hidden="true">
                    <label htmlFor="websiteUrl">Website</label>
                    <input
                      id="websiteUrl"
                      name="websiteUrl"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={formData.websiteUrl}
                      onChange={(e) =>
                        setFormData({ ...formData, websiteUrl: e.target.value })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div>
                      <label
                        htmlFor="contactName"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Ваше ім’я *
                      </label>
                      <input
                        id="contactName"
                        type="text"
                        required
                        maxLength={120}
                        value={formData.contactName}
                        onChange={(e) =>
                          setFormData({ ...formData, contactName: e.target.value })
                        }
                        placeholder="Наприклад, Олександр Коваленко"
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="companyName"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Компанія або назва бізнесу
                      </label>
                      <input
                        id="companyName"
                        type="text"
                        maxLength={160}
                        value={formData.companyName}
                        onChange={(e) =>
                          setFormData({ ...formData, companyName: e.target.value })
                        }
                        placeholder="Наприклад, VeloShop / Салон Aura"
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div>
                      <label
                        htmlFor="contactInfo"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Telegram, телефон або Email *
                      </label>
                      <input
                        id="contactInfo"
                        type="text"
                        required
                        maxLength={180}
                        value={formData.contactInfo}
                        onChange={(e) =>
                          setFormData({ ...formData, contactInfo: e.target.value })
                        }
                        placeholder="@username або +380..."
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="category"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Категорія бізнесу
                      </label>
                      <select
                        id="category"
                        value={formData.category}
                        onChange={(e) =>
                          setFormData({ ...formData, category: e.target.value })
                        }
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                      >
                        {BUSINESS_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div>
                      <label
                        htmlFor="serviceId"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Потрібна послуга
                      </label>
                      <select
                        id="serviceId"
                        value={formData.serviceId}
                        onChange={(e) =>
                          setFormData({ ...formData, serviceId: e.target.value })
                        }
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                      >
                        {services.map((srv) => (
                          <option key={srv.id} value={srv.id}>
                            {srv.name} (від {formatUah(srv.price_uah)})
                          </option>
                        ))}
                        <option value="">Індивідуальне рішення</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="budgetUah"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Орієнтовний бюджет (₴)
                      </label>
                      <input
                        id="budgetUah"
                        type="number"
                        min={0}
                        value={formData.budgetUah}
                        onChange={(e) =>
                          setFormData({ ...formData, budgetUah: e.target.value })
                        }
                        placeholder="Наприклад, 22000"
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="needs"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Короткий опис задачі та очікуваного результату
                    </label>
                    <textarea
                      id="needs"
                      rows={3}
                      maxLength={1300}
                      value={formData.needs}
                      onChange={(e) => setFormData({ ...formData, needs: e.target.value })}
                      placeholder="Опишіть, що потрібно автоматизувати, створити або запустити..."
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                    />
                  </div>

                  {submitError && (
                    <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
                      {submitError}
                    </div>
                  )}

                  {submitSuccess && (
                    <div className="p-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-4">
                      <span>{submitSuccess}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Відповідь та попередній розрахунок протягом робочого дня
                    </span>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white font-semibold text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      {submitting ? 'Надсилаємо заявку...' : 'Надіслати заявку'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#060A14] py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span className="font-bold text-slate-900 dark:text-white">NEXORA DIGITAL LAB</span>
            <span>·</span>
            <span>Технології. Автоматизація. Ріст.</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-5">
            <a
              href="https://chat.whatsapp.com/DzkcF6MyK9I7Lv8qJgVTpG"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
            >
              WhatsApp-група
            </a>
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Світла тема' : 'Темна тема'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenWorkspace}
              className="hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors cursor-pointer"
            >
              NEXORA OS Workspace
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
