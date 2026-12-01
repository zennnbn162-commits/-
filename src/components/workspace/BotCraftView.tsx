import { useEffect, useState, type FormEvent } from 'react';
import { Bot, CheckCircle2, Image as ImageIcon, Pencil, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { apiRequest, formatUah } from '../../lib/api';
import {
  createBotCraftBot,
  deleteBotCraftBot,
  fetchBotCraftBots,
  updateBotCraftBot,
} from '../../lib/firestoreStore';
import type { BotCraftBot } from '../../types';
import { ResilientImage } from '../ResilientImage';

interface BotCraftViewProps {
  token: string;
}

const PREVIEW_PRESETS = [
  {
    label: 'Салон краси та косметологія',
    url: '/src/assets/images/beauty_salon_bot_1795392427214.jpg',
  },
  {
    label: 'Мобільний шиномонтаж / СТО',
    url: '/src/assets/images/mobile_tire_bot_1795392427556.jpg',
  },
  {
    label: 'Telegram-магазин (BotCraft)',
    url: '/src/assets/images/botcraft_product_showcase_1795355843431.jpg',
  },
];

const BOT_TEMPLATES = [
  {
    name: 'Telegram-магазин',
    defaultImage: '/src/assets/images/botcraft_product_showcase_1795355843431.jpg',
    defaultMenu: ['Каталог товарів', 'Кошик', 'Мої замовлення', 'Оплата і доставка'],
    defaultCatalog: [
      {
        title: 'Базовий пакет',
        price: 1200,
        description: 'Стартова комплектація з швидкою доставкою',
        image: '/src/assets/images/botcraft_product_showcase_1795355843431.jpg',
      },
      {
        title: 'Преміум набір',
        price: 2900,
        description: 'Розширений набір для постійних клієнтів',
        image: '/src/assets/images/botcraft_product_showcase_1795355843431.jpg',
      },
    ],
  },
  {
    name: 'Бот запису на послуги',
    defaultImage: '/src/assets/images/beauty_salon_bot_1795392427214.jpg',
    defaultMenu: ['Послуги і ціни', 'Запис на процедуру', 'Вільні години', 'Контакти студії'],
    defaultCatalog: [
      {
        title: 'Лазерна косметологія / Епіляція',
        price: 950,
        description: 'Консультація, вибір зони та зручного часу',
        image: '/src/assets/images/laser_beauty_card_1795392464024.jpg',
      },
      {
        title: 'Комплексний догляд / Манікюр',
        price: 800,
        description: 'Підбір майстра та фіксація запису без переписок',
        image: '/src/assets/images/beauty_salon_bot_1795392427214.jpg',
      },
    ],
  },
  {
    name: 'Бот прийому заявок',
    defaultImage: '/src/assets/images/mobile_tire_bot_1795392427556.jpg',
    defaultMenu: ['Викликати виїзд / Заявка', 'Послуги і тарифи', 'Передати геолокацію', 'Зв’язок з майстром'],
    defaultCatalog: [
      {
        title: 'Виїзна заміна / ремонт шини',
        price: 900,
        description: 'Вибір авто, радіус коліс та точна геолокація',
        image: '/src/assets/images/wheel_service_card_1795392463867.jpg',
      },
    ],
  },
  {
    name: 'AI-консультант',
    defaultImage: '/src/assets/images/botcraft_product_showcase_1795355843431.jpg',
    defaultMenu: ['Задати питання AI', 'Підбір рішення', 'Замовити проєкт'],
    defaultCatalog: [],
  },
];

export function BotCraftView({ token }: BotCraftViewProps) {
  const [bots, setBots] = useState<BotCraftBot[]>([]);
  const [selectedBot, setSelectedBot] = useState<BotCraftBot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: '',
    username: '',
    template: BOT_TEMPLATES[0].name,
    tariff: 'Business',
    welcome_message: '',
    preview_image: BOT_TEMPLATES[0].defaultImage,
    bot_token: '',
  });
  const [tokenCheckResult, setTokenCheckResult] = useState<string | null>(null);
  const [simHistory, setSimHistory] = useState<Array<{ sender: 'user' | 'bot'; text: string }>>([]);
  const [showCatalogInSim, setShowCatalogInSim] = useState(true);
  const [editingWelcomeOpen, setEditingWelcomeOpen] = useState(false);
  const [welcomeDraft, setWelcomeDraft] = useState('');
  const [savingWelcome, setSavingWelcome] = useState(false);

  async function loadBots() {
    setLoading(true);
    try {
      const list = await fetchBotCraftBots();
      setBots(list);
      if (selectedBot) {
        setSelectedBot(list.find((b) => b.id === selectedBot.id) || list[0] || null);
      } else if (list.length > 0) {
        setSelectedBot(list[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося завантажити боти BotCraft.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadBots();
  }, [token]);

  useEffect(() => {
    setWelcomeDraft(selectedBot?.welcome_message || '');
    setEditingWelcomeOpen(false);
  }, [selectedBot?.id]);

  async function handleSaveWelcomeMessage() {
    if (!selectedBot) return;
    setSavingWelcome(true);
    setError(null);
    setStatusMsg(null);
    try {
      await updateBotCraftBot(selectedBot.id, { welcome_message: welcomeDraft });
      setEditingWelcomeOpen(false);
      setStatusMsg(`Привітальне повідомлення для «${selectedBot.name}» оновлено.`);
      await loadBots();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити текст /start.');
    } finally {
      setSavingWelcome(false);
    }
  }

  async function handleTestBotToken() {
    if (!form.bot_token.trim()) return;
    setError(null);
    setTokenCheckResult(null);
    try {
      const res = await apiRequest<{ ok: boolean; username?: string; firstName?: string }>(
        '/api/botcraft/bots/check/test-token',
        {
          method: 'POST',
          token,
          body: { bot_token: form.bot_token },
        }
      );
      setTokenCheckResult(
        `Токен підтверджено Telegram API: @${res.username || ''} (${res.firstName || ''})`
      );
      if (!form.username && res.username) {
        setForm((prev) => ({ ...prev, username: res.username || '' }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Невалідний токен Telegram.');
    }
  }

  async function handleCreateBot(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    const tpl = BOT_TEMPLATES.find((t) => t.name === form.template) || BOT_TEMPLATES[0];
    try {
      await createBotCraftBot({
        name: form.name,
        username: form.username,
        template: form.template,
        tariff: form.tariff,
        welcome_message: form.welcome_message,
        preview_image: form.preview_image || tpl.defaultImage,
        menu: tpl.defaultMenu,
        catalog: tpl.defaultCatalog,
        has_token: form.bot_token.trim() ? 1 : 0,
      });
      setForm({
        name: '',
        username: '',
        template: BOT_TEMPLATES[0].name,
        tariff: 'Business',
        welcome_message: '',
        preview_image: BOT_TEMPLATES[0].defaultImage,
        bot_token: '',
      });
      setTokenCheckResult(null);
      setStatusMsg('Проєкт у BotCraft створено. Його можна тестувати та показувати клієнту.');
      await loadBots();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка створення бота.');
    }
  }

  async function handleToggleBotStatus(bot: BotCraftBot) {
    const nextStatus = bot.status === 'Активний' ? 'Призупинено' : 'Активний';
    try {
      await updateBotCraftBot(bot.id, { status: nextStatus });
      await loadBots();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити статус.');
    }
  }

  async function handleDeleteBot(id: string) {
    try {
      await deleteBotCraftBot(id);
      setSelectedBot(null);
      await loadBots();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося видалити бота.');
    }
  }

  function handleSimAction(label: string) {
    if (!selectedBot) return;
    const lower = label.toLowerCase();
    let reply = `Обрано розділ «${label}». Менеджер отримує структуровану заявку в Telegram та CRM.`;

    if (lower.includes('послуг') || lower.includes('каталог') || lower.includes('прайс')) {
      setShowCatalogInSim(true);
      reply =
        selectedBot.catalog.length > 0
          ? `Ось актуальний перелік послуг із фото та орієнтовною вартістю. Натисніть на будь-яку картку нижче, щоб оформити заявку.`
          : `Бот показує структуроване меню послуг та відповідає на часті питання без залучення адміністратора.`;
    } else if (lower.includes('марка') || lower.includes('авто')) {
      reply =
        'Крок 2/6: Вкажіть марку авто та модель (наприклад, Volkswagen Tiguan) або оберіть тип кузова: Седан / Кросовер / Бус.';
    } else if (lower.includes('колес') || lower.includes('розмір')) {
      reply =
        'Крок 3/6: Оберіть діаметр коліс (R15–R22) та вкажіть кількість коліс для сервісу.';
    } else if (lower.includes('геолокац') || lower.includes('адрес')) {
      reply =
        'Крок 4/6: Надішліть точку на карті Telegram («Надіслати геолокацію») або впишіть вулицю у Хмельницькому — майстер одразу бачить точний маршрут виїзду.';
    } else if (lower.includes('час') || lower.includes('запис') || lower.includes('виклик')) {
      reply =
        'Оберіть зручний проміжок часу (Сьогодні 16:00 / 18:00 або Завтра з 10:00) та залиште номер телефону — заявка одразу передається адміністратору.';
    } else if (lower.includes('контакт') || lower.includes('майстр') || lower.includes('телефон')) {
      reply =
        'Крок підтвердження: Залиште номер телефону у 1 клік (кнопка «Поділитися контактом»), і ми надішлемо підтвердження часу прибуття / запису.';
    }

    setSimHistory((prev) => [...prev.slice(-4), { sender: 'user', text: label }, { sender: 'bot', text: reply }]);
  }

  function handleSelectCatalogItem(item: { title: string; price: number; description?: string }) {
    setSimHistory((prev) => [
      ...prev.slice(-4),
      { sender: 'user', text: `Обрати: ${item.title}` },
      {
        sender: 'bot',
        text: `Обрано «${item.title}» (${formatUah(item.price)}). Натисніть наступну кнопку сценарію нижче або залиште контакт для підтвердження.`,
      },
    ]);
  }

  return (
    <div className="space-y-6">
      {/* BotCraft Product Header */}
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        <div className="lg:col-span-8 space-y-2">
          <div className="text-xs font-mono font-semibold text-cyan-600 dark:text-cyan-400">
            BOTCRAFT · Продукт екосистеми NEXORA
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Конструктор Telegram-ботів та візуальні прототипи
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Візуальні демонстрації для клієнтів із фотографіями, каталогами послуг, покроковими
            сценаріями заявок та підключенням реальних токенів @BotFather.
          </p>
        </div>
        <div className="lg:col-span-4 h-36 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
          <ResilientImage
            src="/src/assets/images/botcraft_product_showcase_1795355843431.jpg"
            alt="BotCraft Telegram Commerce"
            fallbackTitle="BotCraft"
            className="w-full h-full object-cover"
          />
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Create Bot Form */}
        <form
          onSubmit={handleCreateBot}
          className="xl:col-span-5 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4"
        >
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Plus className="w-4 h-4 text-cyan-500" />
            Створити бота або Telegram-магазин
          </h2>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Назва проєкту *
            </label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Наприклад, Салон краси Хмельницький"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Шаблон
              </label>
              <select
                value={form.template}
                onChange={(e) => {
                  const tpl = BOT_TEMPLATES.find((t) => t.name === e.target.value);
                  setForm({
                    ...form,
                    template: e.target.value,
                    preview_image: tpl?.defaultImage || form.preview_image,
                  });
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
              >
                {BOT_TEMPLATES.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                SaaS-тариф
              </label>
              <select
                value={form.tariff}
                onChange={(e) => setForm({ ...form, tariff: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
              >
                <option value="Start">Start (790 ₴/міс)</option>
                <option value="Business">Business (1 900 ₴/міс)</option>
                <option value="Enterprise">Enterprise (4 900 ₴/міс)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Візуальне оформлення (/start фото)
            </label>
            <div className="grid grid-cols-3 gap-2 mb-2">
              {PREVIEW_PRESETS.map((preset) => (
                <button
                  key={preset.url}
                  type="button"
                  onClick={() => setForm({ ...form, preview_image: preset.url })}
                  className={`rounded-lg overflow-hidden border text-left transition-all cursor-pointer ${
                    form.preview_image === preset.url
                      ? 'border-cyan-500 ring-1 ring-cyan-500'
                      : 'border-slate-200 dark:border-slate-700 opacity-80 hover:opacity-100'
                  }`}
                >
                  <div className="h-12 w-full overflow-hidden">
                    <ResilientImage
                      src={preset.url}
                      alt={preset.label}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-1 text-[10px] font-medium text-slate-700 dark:text-slate-300 truncate">
                    {preset.label}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Username у Telegram
            </label>
            <input
              type="text"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              placeholder="@my_shop_bot"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Токен @BotFather (опційно, перевірка через Telegram API; для runtime використовується TELEGRAM_BOT_TOKEN у Secrets)
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                value={form.bot_token}
                onChange={(e) => setForm({ ...form, bot_token: e.target.value })}
                placeholder="123456:ABC-DEF..."
                className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm font-mono text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={handleTestBotToken}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
              >
                Перевірити
              </button>
            </div>
            {tokenCheckResult && (
              <p className="mt-1.5 text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {tokenCheckResult}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Привітальне повідомлення (/start)
            </label>
            <textarea
              rows={2}
              value={form.welcome_message}
              onChange={(e) => setForm({ ...form, welcome_message: e.target.value })}
              placeholder="Вітаємо! Оберіть потрібний розділ меню..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            Створити в BotCraft
          </button>
        </form>

        {/* Bots List + Visual Telegram Simulator */}
        <div className="xl:col-span-7 space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Боти та візуальні прототипи BotCraft
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                Усього: {bots.length}
              </span>
            </div>

            {loading && bots.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">Завантаження...</div>
            ) : bots.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Ще не створено жодного бота. Заповніть форму ліворуч, щоб запустити перший
                Telegram-бот або магазин у BotCraft.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {bots.map((bot) => (
                  <div
                    key={bot.id}
                    onClick={() => {
                      setSelectedBot(bot);
                      setSimHistory([]);
                      setShowCatalogInSim(true);
                    }}
                    className={`p-4 flex items-center justify-between gap-4 cursor-pointer transition-colors ${
                      selectedBot?.id === bot.id
                        ? 'bg-cyan-500/10'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/40'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-16 h-11 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0">
                        {bot.preview_image ? (
                          <ResilientImage
                            src={bot.preview_image}
                            alt={bot.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-cyan-500">
                            <ImageIcon className="w-4 h-4" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Bot className="w-4 h-4 text-cyan-500 shrink-0" />
                          <span className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                            {bot.name}
                          </span>
                          <span className="text-xs font-mono text-slate-500">@{bot.username}</span>
                        </div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {bot.template} · Тариф {bot.tariff} ({formatUah(bot.monthly_price)}/міс) ·{' '}
                          {bot.has_token ? 'Токен підключено' : 'Візуальний прототип'}
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-2 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleBotStatus(bot)}
                        className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                          bot.status === 'Активний'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {bot.status}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBot(bot.id)}
                        className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {selectedBot && (
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Візуальний прототип Telegram-бота для показу клієнту
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Натискайте кнопки та картки послуг нижче, щоб продемонструвати логіку клієнту
                  </p>
                </div>
                {simHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSimHistory([])}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-cyan-500 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Скинути діалог
                  </button>
                )}
              </div>

              {/* Telegram-style dark preview frame */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#080E1A] overflow-hidden max-w-xl mx-auto">
                {/* Telegram Header */}
                <div className="px-4 py-3 bg-white dark:bg-[#0F172A] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full overflow-hidden border border-cyan-500/40 shrink-0">
                      {selectedBot.preview_image ? (
                        <ResilientImage
                          src={selectedBot.preview_image}
                          alt={selectedBot.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-cyan-600 text-white">
                          <Bot className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {selectedBot.name}
                      </div>
                      <div className="text-xs font-mono text-cyan-600 dark:text-cyan-400">
                        @{selectedBot.username} · bot
                      </div>
                    </div>
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedBot.template}
                  </span>
                </div>

                {/* Chat Body */}
                <div className="p-4 space-y-4">
                  {/* Main Bot Message Card with Cover Photo */}
                  <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30]">
                    {selectedBot.preview_image && (
                      <div className="aspect-video w-full overflow-hidden">
                        <ResilientImage
                          src={selectedBot.preview_image}
                          alt={selectedBot.name}
                          fallbackTitle={selectedBot.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <div className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-sm text-slate-800 dark:text-slate-100 whitespace-pre-line leading-relaxed flex-1">
                          {selectedBot.welcome_message}
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditingWelcomeOpen((v) => !v)}
                          title="Редагувати текст /start"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {editingWelcomeOpen && (
                        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                          <textarea
                            rows={3}
                            value={welcomeDraft}
                            onChange={(e) => setWelcomeDraft(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setWelcomeDraft(selectedBot.welcome_message);
                                setEditingWelcomeOpen(false);
                              }}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              Скасувати
                            </button>
                            <button
                              type="button"
                              disabled={savingWelcome}
                              onClick={handleSaveWelcomeMessage}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                            >
                              <Save className="w-3 h-3" />
                              {savingWelcome ? 'Збереження...' : 'Зберегти'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Interactive Visual Service / Catalog Cards */}
                  {showCatalogInSim && selectedBot.catalog.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        Візуальні картки послуг у боті:
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {selectedBot.catalog.map((item, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleSelectCatalogItem(item)}
                            className="text-left rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] hover:border-cyan-500 transition-colors cursor-pointer"
                          >
                            {item.image && (
                              <div className="h-28 w-full overflow-hidden">
                                <ResilientImage
                                  src={item.image}
                                  alt={item.title}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                            )}
                            <div className="p-3 space-y-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="text-xs font-bold text-slate-900 dark:text-white">
                                  {item.title}
                                </span>
                                <span className="text-xs font-mono font-bold text-cyan-600 dark:text-cyan-400 shrink-0">
                                  {formatUah(item.price)}
                                </span>
                              </div>
                              {item.description && (
                                <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                                  {item.description}
                                </p>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Simulated Interactive Dialogue */}
                  {simHistory.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {simHistory.map((msg, i) => (
                        <div
                          key={i}
                          className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[85%] px-3.5 py-2 rounded-xl text-xs leading-relaxed ${
                              msg.sender === 'user'
                                ? 'bg-blue-600 text-white'
                                : 'bg-white dark:bg-[#111C30] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {msg.text}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Inline Telegram Buttons */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {selectedBot.menu.map((btn, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleSimAction(btn)}
                        className="px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] hover:border-cyan-500 hover:text-cyan-600 dark:hover:text-cyan-400 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
                      >
                        {btn}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
