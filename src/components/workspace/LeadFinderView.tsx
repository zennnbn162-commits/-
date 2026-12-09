import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Bot,
  Check,
  Copy,
  ExternalLink,
  Globe,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, formatUah, safeExternalUrl } from '../../lib/api';
import { createLead, fetchLeads } from '../../lib/firestoreStore';
import { BUSINESS_CATEGORIES } from '../../types';

type HunterMode = 'demand' | 'business' | 'both';

interface Prospect {
  companyName: string;
  category: string;
  contactInfo: string;
  phone?: string;
  messengerOrSocial?: string;
  website?: string;
  address?: string;
  publicSummary: string;
  detectedNeeds: string;
  recommendedService: string;
  matchedKeywords?: string[];
  estimatedAmountUah: number;
  priority: 'Високий' | 'Середній' | 'Базовий';
  leadType?: 'business' | 'demand';
  sourceUrl?: string;
}

interface BotHunterStoredLead extends Prospect {
  id: string;
  queryUsed: string;
  regionUsed: string;
  foundAt: string;
  sourceEngine:
    | 'Google + OSM'
    | 'OpenStreetMap'
    | 'Google Search'
    | 'Telegram Радар'
    | 'Telegram Канал'
    | 'Google Попит'
    | 'Freelancehunt'
    | 'Prozorro Тендер'
    | 'Комбінований пошук';
}

interface BotHunterConfig {
  enabled: boolean;
  hunterMode: HunterMode;
  listenTelegramCommands: boolean;
  listenDemandChats: boolean;
  notifyTelegram: boolean;
  useAiSearch: boolean;
  keywords: string;
  demandKeywords: string;
  telegramChannels: string;
  region: string;
  intervalMinutes: number;
  nextKeywordIdx: number;
  lastRunAt: string;
  nextRunAt: string;
  lastStatus: string;
  lastError: string;
  lastKeyword: string;
  runsCount: number;
  totalFoundCount: number;
}

interface BotHunterStatusResponse {
  config: BotHunterConfig;
  results: BotHunterStoredLead[];
  telegramReady: boolean;
  telegramChatId: string;
  keywordsQueue: string[];
  telegramDiag?: {
    botUsername: string;
    canReadAllGroupMessages: boolean | null;
    hasBlockingWebhook: boolean;
    webhookUrl: string;
  } | null;
}

interface LeadFinderViewProps {
  token: string;
  onSavedToCrm: () => void;
  onOpenAiAgentForLead?: (leadId: string) => void;
}

const ALL_CATEGORIES = 'Будь-який напрямок';

const QUICK_BUSINESS_WORDS = [
  'стоматологія',
  'квіти',
  'салон краси',
  'автосервіс',
  'доставка їжі',
  'меблі на замовлення',
  'онлайн-запис у Telegram',
];

const QUICK_DEMAND_WORDS = [
  'потрібен telegram-бот',
  'розробка сайту',
  'інтеграція CRM',
  'потрібен лендінг',
  'мобільний додаток',
  'автоматизація заявок',
  'AI-агент для продажів',
];

const INTERVAL_OPTIONS = [
  { value: 15, label: 'Кожні 15 хв' },
  { value: 30, label: 'Кожні 30 хв' },
  { value: 60, label: 'Щогодини' },
  { value: 240, label: 'Кожні 4 год' },
  { value: 720, label: 'Кожні 12 год' },
  { value: 1440, label: 'Щодня (24 год)' },
];

function normalizeKey(val: string): string {
  return val.trim().toLowerCase();
}

function isGenericContact(val: string): boolean {
  const norm = normalizeKey(val);
  return (
    !norm ||
    norm.includes('потребує уточнення') ||
    norm === '—' ||
    norm === '-'
  );
}

function hasKeywordToken(current: string, keyword: string): boolean {
  const parts = current
    .split(/[,;\n]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  return parts.includes(keyword.toLowerCase());
}

function toggleKeywordToken(current: string, keyword: string): string {
  const parts = current
    .split(/[,;\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const exists = parts.some((p) => p.toLowerCase() === keyword.toLowerCase());
  if (exists) {
    return parts.filter((p) => p.toLowerCase() !== keyword.toLowerCase()).join(', ');
  }
  return [...parts, keyword].join(', ');
}

function formatSocialHref(raw: string): string | null {
  const val = raw.trim();
  if (!val) return null;
  if (val.startsWith('http://') || val.startsWith('https://')) {
    return safeExternalUrl(val);
  }
  if (val.includes('@') && val.includes('.') && !val.startsWith('@')) {
    return `mailto:${val}`;
  }
  const cleanHandle = val.replace(/^@/, '').split(/[\s,]+/)[0];
  if (!cleanHandle) return null;
  if (val.toLowerCase().includes('insta')) {
    return `https://instagram.com/${cleanHandle}`;
  }
  if (val.startsWith('@') || val.toLowerCase().includes('t.me') || val.toLowerCase().includes('tg')) {
    return `https://t.me/${cleanHandle.replace(/^t\.me\//i, '')}`;
  }
  return null;
}

function formatShortDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function LeadFinderView({
  token,
  onSavedToCrm,
  onOpenAiAgentForLead,
}: LeadFinderViewProps) {
  const [activeTab, setActiveTab] = useState<'bot' | 'manual'>('bot');

  // Manual search state
  const [manualSearchMode, setManualSearchMode] = useState<'both' | 'business' | 'demand'>('both');
  const [keywords, setKeywords] = useState('');
  const [city, setCity] = useState('Хмельницький');
  const [niche, setNiche] = useState<string>(ALL_CATEGORIES);
  const [priorityFilter, setPriorityFilter] = useState<string>('Усі');
  const [resultFilter, setResultFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [batchSaving, setBatchSaving] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [prospects, setProspects] = useState<Prospect[]>([]);
  const [sources, setSources] = useState<Array<{ title: string; uri: string }>>([]);
  const [searchQueries, setSearchQueries] = useState<string[]>([]);
  const [leadIdByName, setLeadIdByName] = useState<Map<string, string>>(new Map());
  const [leadIdByContact, setLeadIdByContact] = useState<Map<string, string>>(new Map());
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [geminiReady, setGeminiReady] = useState<boolean | null>(null);
  const [aiWarning, setAiWarning] = useState<string | null>(null);

  // Bot hunter state
  const [botStatus, setBotStatus] = useState<BotHunterStatusResponse | null>(null);
  const [botLoading, setBotLoading] = useState(false);
  const [botSavingConfig, setBotSavingConfig] = useState(false);
  const [botRunningNow, setBotRunningNow] = useState(false);
  const [botClearing, setBotClearing] = useState(false);
  const [botHunterMode, setBotHunterMode] = useState<HunterMode>('both');
  const [botEnabled, setBotEnabled] = useState(false);
  const [botListenCommands, setBotListenCommands] = useState(true);
  const [botListenDemandChats, setBotListenDemandChats] = useState(true);
  const [botNotifyTelegram, setBotNotifyTelegram] = useState(true);
  const [botUseAiSearch, setBotUseAiSearch] = useState(true);
  const [botKeywords, setBotKeywords] = useState('');
  const [botDemandKeywords, setBotDemandKeywords] = useState('');
  const [botTelegramChannels, setBotTelegramChannels] = useState('');
  const [botRegion, setBotRegion] = useState('Хмельницький');
  const [botInterval, setBotInterval] = useState(240);
  const [botSearchFilter, setBotSearchFilter] = useState('');

  const refreshExistingLeads = useCallback(async () => {
    try {
      const list = await fetchLeads();
      const names = new Map<string, string>();
      const contacts = new Map<string, string>();
      for (const l of list) {
        if (l.company_name) names.set(normalizeKey(l.company_name), l.id);
        if (l.contact_info && !isGenericContact(l.contact_info)) {
          contacts.set(normalizeKey(l.contact_info), l.id);
        }
      }
      setLeadIdByName(names);
      setLeadIdByContact(contacts);
    } catch {
      // Non-fatal; createLead also enforces duplicate protection
    }
  }, []);

  const applyBotStatus = useCallback((res: BotHunterStatusResponse, syncForm = true) => {
    setBotStatus(res);
    if (syncForm && res.config) {
      setBotHunterMode(res.config.hunterMode || 'demand');
      setBotEnabled(res.config.enabled);
      setBotListenCommands(res.config.listenTelegramCommands);
      setBotListenDemandChats(res.config.listenDemandChats);
      setBotNotifyTelegram(res.config.notifyTelegram);
      setBotUseAiSearch(res.config.useAiSearch);
      setBotKeywords(res.config.keywords);
      setBotDemandKeywords(res.config.demandKeywords);
      setBotTelegramChannels(res.config.telegramChannels || '');
      setBotRegion(res.config.region);
      setBotInterval(res.config.intervalMinutes);
    }
  }, []);

  const hasSyncedFormRef = useRef(false);

  const fetchBotStatus = useCallback(
    async (syncForm = true) => {
      setBotLoading(true);
      try {
        const res = await apiRequest<BotHunterStatusResponse>('/api/bot-hunter', { token });
        applyBotStatus(res, syncForm);
        setError(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg) setError(msg);
      } finally {
        setBotLoading(false);
      }
    },
    [applyBotStatus, token]
  );

  useEffect(() => {
    const shouldSyncForm = !hasSyncedFormRef.current;
    hasSyncedFormRef.current = true;
    refreshExistingLeads();
    fetchBotStatus(shouldSyncForm);
    apiRequest<{ gemini?: { connected?: boolean } }>('/api/integrations/status', { token })
      .then((res) => {
        if (typeof res?.gemini?.connected === 'boolean') {
          setGeminiReady(res.gemini.connected);
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : '';
        if (msg) {
          setError(msg);
        }
      });
  }, [fetchBotStatus, refreshExistingLeads, token]);

  function findExistingLeadId(p: Prospect): string | null {
    const byName = leadIdByName.get(normalizeKey(p.companyName));
    if (byName) return byName;
    if (!isGenericContact(p.contactInfo)) {
      const byContact = leadIdByContact.get(normalizeKey(p.contactInfo));
      if (byContact) return byContact;
    }
    return null;
  }

  function isAlreadyInCrm(p: Prospect): boolean {
    return Boolean(findExistingLeadId(p));
  }

  async function runSearch(overrideKeywords?: string) {
    const cleanKeywords = (overrideKeywords !== undefined ? overrideKeywords : keywords).trim();
    const effectiveNiche = niche === ALL_CATEGORIES ? '' : niche;
    const cleanCity = city.trim() || 'Україна';

    if (!cleanKeywords && !effectiveNiche) {
      setError(
        manualSearchMode === 'demand'
          ? 'Введіть послугу або запит (наприклад: потрібен telegram-бот, створення сайту, CRM).'
          : 'Введіть будь-яке слово (наприклад: квіти, стоматологія, автомийка) та місто.'
      );
      return;
    }

    setLoading(true);
    setError(null);
    setNotice(null);
    setAiWarning(null);
    try {
      const res = await apiRequest<{
        prospects: Prospect[];
        sources: Array<{ title: string; uri: string }>;
        searchQueries?: string[];
        aiWarning?: string;
      }>('/api/prospects/search', {
        method: 'POST',
        token,
        body: {
          query: cleanKeywords,
          keywords: cleanKeywords,
          city: cleanCity,
          region: cleanCity,
          niche: effectiveNiche,
          searchMode: manualSearchMode,
        },
      });
      setProspects(res.prospects || []);
      setSources(res.sources || []);
      setSearchQueries(res.searchQueries || []);
      setAiWarning(res.aiWarning || null);
      setPriorityFilter('Усі');
      setResultFilter('');
      setHasSearched(true);
      await refreshExistingLeads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка пошуку потенційних клієнтів.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    await runSearch();
  }

  function buildLeadPayload(
    p: Prospect,
    opts?: { sourceLabel?: string; cityFallback?: string; queryNote?: string }
  ) {
    const matched =
      Array.isArray(p.matchedKeywords) && p.matchedKeywords.length > 0
        ? `Ключові слова: ${p.matchedKeywords.join(', ')}\n`
        : opts?.queryNote
          ? `Знайдено за запитом: ${opts.queryNote}\n`
          : keywords.trim()
            ? `Пошуковий запит: ${keywords.trim()}\n`
            : '';
    const cityLabel = (opts?.cityFallback || city.trim() || 'Україна').slice(0, 45);
    const contactDetails = [p.phone, p.messengerOrSocial, p.website]
      .filter(Boolean)
      .join(' · ');
    const finalContact = contactDetails || p.contactInfo;
    const addressLine = p.address ? `\nДжерело / Адреса: ${p.address}` : '';

    return {
      company_name: p.companyName,
      contact_name: p.companyName,
      contact_info: finalContact.slice(0, 180),
      source: (opts?.sourceLabel || `Пошук (${cityLabel})`).slice(0, 80),
      category: p.category || (niche === ALL_CATEGORIES ? 'Локальний бізнес' : niche),
      needs: `${matched}${p.detectedNeeds}${addressLine}\nРекомендована послуга: ${p.recommendedService}`,
      potential_amount: p.estimatedAmountUah || 15000,
      next_action: `Підготувати пропозицію: ${p.recommendedService}`,
      ai_analysis: p.publicSummary,
    };
  }

  async function handleSaveToCrm(
    p: Prospect,
    key: string,
    opts?: { sourceLabel?: string; cityFallback?: string; queryNote?: string }
  ): Promise<string | null> {
    setSavingKey(key);
    setError(null);
    setNotice(null);
    try {
      const created = await createLead(buildLeadPayload(p, opts), token);
      setLeadIdByName((prev) => {
        const next = new Map(prev);
        next.set(normalizeKey(p.companyName), created.id);
        return next;
      });
      if (!isGenericContact(p.contactInfo)) {
        setLeadIdByContact((prev) => {
          const next = new Map(prev);
          next.set(normalizeKey(p.contactInfo), created.id);
          return next;
        });
      }
      const wf = created.workflowStatus;
      if (wf) {
        setNotice(
          [
            `Контакт «${p.companyName}» збережено у CRM`,
            wf.telegramSent ? 'Telegram надіслано' : `Telegram не надіслано`,
            wf.crmAutomationOk
              ? 'автоматизація CRM виконана'
              : `сповіщення CRM не вдалося`,
          ].join(' · ')
        );
      } else {
        setNotice(`Контакт «${p.companyName}» збережено в CRM.`);
      }
      return created.id;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не вдалося зберегти клієнта у CRM.';
      if (msg.includes('вже збережений у CRM')) {
        setNotice(msg);
        await refreshExistingLeads();
        return findExistingLeadId(p);
      }
      setError(msg);
      return null;
    } finally {
      setSavingKey(null);
    }
  }

  async function handleOpenOutreach(
    p: Prospect,
    key: string,
    opts?: { sourceLabel?: string; cityFallback?: string; queryNote?: string }
  ) {
    if (!onOpenAiAgentForLead) return;
    const existingId = findExistingLeadId(p);
    if (existingId) {
      onOpenAiAgentForLead(existingId);
      return;
    }
    const createdId = await handleSaveToCrm(p, key, opts);
    if (createdId) {
      onOpenAiAgentForLead(createdId);
    }
  }

  async function handleCopyContact(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard may be restricted in some environments
    }
  }

  async function handleBatchSaveList(
    items: Array<{
      prospect: Prospect;
      opts?: { sourceLabel?: string; cityFallback?: string; queryNote?: string };
    }>
  ) {
    if (items.length === 0) return;
    setBatchSaving(true);
    setError(null);
    setNotice(null);
    let added = 0;
    let skipped = 0;

    for (const item of items) {
      try {
        const created = await createLead(buildLeadPayload(item.prospect, item.opts), token);
        added++;
        setLeadIdByName((prev) => {
          const next = new Map(prev);
          next.set(normalizeKey(item.prospect.companyName), created.id);
          return next;
        });
        if (!isGenericContact(item.prospect.contactInfo)) {
          setLeadIdByContact((prev) => {
            const next = new Map(prev);
            next.set(normalizeKey(item.prospect.contactInfo), created.id);
            return next;
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('вже збережений у CRM')) {
          skipped++;
        } else {
          setError(msg || 'Помилка масового збереження в CRM.');
          break;
        }
      }
    }

    await refreshExistingLeads();
    if (added > 0) {
      setNotice(
        `Додано в CRM нових контактів: ${added}${skipped > 0 ? ` (вже були в базі: ${skipped})` : ''}.`
      );
    } else if (skipped > 0) {
      setNotice('Усі знайдені контакти вже збережені в CRM.');
    }
    setBatchSaving(false);
  }

  function buildBotConfigPayload() {
    return {
      hunterMode: botHunterMode,
      enabled: botEnabled,
      listenTelegramCommands: botListenCommands,
      listenDemandChats: botListenDemandChats,
      notifyTelegram: botNotifyTelegram,
      useAiSearch: botUseAiSearch,
      keywords: botKeywords,
      demandKeywords: botDemandKeywords,
      telegramChannels: botTelegramChannels,
      region: botRegion,
      intervalMinutes: botInterval,
    };
  }

  async function handleSaveBotConfig(e: FormEvent) {
    e.preventDefault();
    setBotSavingConfig(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await apiRequest<BotHunterStatusResponse>('/api/bot-hunter/config', {
        method: 'POST',
        token,
        body: buildBotConfigPayload(),
      });
      applyBotStatus(updated, true);
      setNotice('Налаштування бота та радару попиту збережено.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося зберегти налаштування бота.');
    } finally {
      setBotSavingConfig(false);
    }
  }

  async function handleRunBotNow() {
    setBotRunningNow(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest<BotHunterStatusResponse>('/api/bot-hunter/config', {
        method: 'POST',
        token,
        body: buildBotConfigPayload(),
      });

      const res = await apiRequest<{
        ok: boolean;
        addedCount: number;
        foundCount: number;
        sentToTelegram: boolean;
        aiWarning?: string;
        error?: string;
        status: BotHunterStatusResponse;
      }>('/api/bot-hunter/run-now', {
        method: 'POST',
        token,
        body: {},
      });

      applyBotStatus(res.status, true);
      await refreshExistingLeads();

      if (!res.ok) {
        setError(res.error || 'Помилка запуску бота.');
      } else {
        setNotice(
          `Бот завершив сканування: знайдено ${res.foundCount}, нових у списку: ${res.addedCount}${
            res.sentToTelegram ? ' (дайджест надіслано в Telegram)' : ''
          }.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося запустити бота.');
    } finally {
      setBotRunningNow(false);
    }
  }

  async function handleClearBotResults() {
    setBotClearing(true);
    setError(null);
    setNotice(null);
    try {
      const status = await apiRequest<BotHunterStatusResponse>('/api/bot-hunter/clear-results', {
        method: 'POST',
        token,
        body: {},
      });
      applyBotStatus(status, false);
      setNotice('Список знайдених ботом клієнтів очищено.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося очистити список бота.');
    } finally {
      setBotClearing(false);
    }
  }

  const normalizedFilter = resultFilter.trim().toLowerCase();
  const visibleProspects = prospects.filter((p) => {
    if (priorityFilter !== 'Усі' && p.priority !== priorityFilter) return false;
    if (!normalizedFilter) return true;
    const haystack = [
      p.companyName,
      p.category,
      p.contactInfo,
      p.phone || '',
      p.messengerOrSocial || '',
      p.website || '',
      p.address || '',
      p.publicSummary,
      p.detectedNeeds,
      p.recommendedService,
      ...(p.matchedKeywords || []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedFilter);
  });
  const unsavedVisible = visibleProspects.filter((p) => !isAlreadyInCrm(p));

  const botResults = botStatus?.results || [];
  const normalizedBotFilter = botSearchFilter.trim().toLowerCase();
  const visibleBotResults = botResults.filter((item) => {
    if (!normalizedBotFilter) return true;
    const haystack = [
      item.companyName,
      item.category,
      item.queryUsed,
      item.regionUsed,
      item.contactInfo,
      item.phone || '',
      item.messengerOrSocial || '',
      item.website || '',
      item.address || '',
      item.publicSummary,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedBotFilter);
  });
  const unsavedBotResults = visibleBotResults.filter((item) => !isAlreadyInCrm(item));

  function renderProspectCard(
    p: Prospect,
    key: string,
    cityFallback: string,
    opts?: {
      sourceLabel?: string;
      queryNote?: string;
      metaPrefix?: string;
    }
  ) {
    const saved = isAlreadyInCrm(p);
    const matched = Array.isArray(p.matchedKeywords)
      ? p.matchedKeywords.filter(Boolean)
      : [];
    const websiteHref = p.website ? safeExternalUrl(p.website) : null;
    const socialHref = p.messengerOrSocial ? formatSocialHref(p.messengerOrSocial) : null;
    const hasStructuredContacts = Boolean(
      p.phone || p.messengerOrSocial || p.website || p.address
    );
    const saveOpts = {
      sourceLabel: opts?.sourceLabel,
      cityFallback,
      queryNote: opts?.queryNote,
    };

    return (
      <div
        key={key}
        className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col justify-between gap-4"
      >
        <div className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {p.leadType === 'demand' ? (
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  Запит на покупку ·{' '}
                </span>
              ) : null}
              {opts?.metaPrefix ? `${opts.metaPrefix} · ` : ''}
              {p.category} · Пріоритет: {p.priority}
            </span>
            <span className="text-sm font-mono tabular-nums font-bold text-cyan-600 dark:text-cyan-400 whitespace-nowrap shrink-0">
              ~{formatUah(p.estimatedAmountUah)}
            </span>
          </div>

          <h3 className="text-lg font-bold text-slate-900 dark:text-white">{p.companyName}</h3>

          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
            {p.phone && (
              <div className="flex items-center justify-between gap-2">
                <a
                  href={`tel:${p.phone.replace(/[^\d+]/g, '')}`}
                  className="inline-flex items-center gap-2 font-mono font-semibold text-emerald-700 dark:text-emerald-400 hover:underline break-all"
                >
                  <Phone className="w-3.5 h-3.5 shrink-0" />
                  <span>{p.phone}</span>
                </a>
                <button
                  type="button"
                  onClick={() => handleCopyContact(p.phone!, `${key}_phone`)}
                  aria-label="Скопіювати телефон"
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === `${key}_phone` ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-500" />
                      <span>Скопійовано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Копіювати</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {p.messengerOrSocial && (
              <div className="flex items-center justify-between gap-2">
                {socialHref ? (
                  <a
                    href={socialHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 font-mono text-cyan-600 dark:text-cyan-400 hover:underline break-all"
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span>{p.messengerOrSocial}</span>
                  </a>
                ) : (
                  <div className="inline-flex items-center gap-2 font-mono text-slate-700 dark:text-slate-200 break-all">
                    <MessageSquare className="w-3.5 h-3.5 shrink-0 text-cyan-500" />
                    <span>{p.messengerOrSocial}</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => handleCopyContact(p.messengerOrSocial!, `${key}_social`)}
                  aria-label="Скопіювати месенджер або email"
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === `${key}_social` ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-500" />
                      <span>Скопійовано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Копіювати</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {p.website && (
              <div className="flex items-center gap-2">
                <Globe className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                {websiteHref ? (
                  <a
                    href={websiteHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-cyan-600 dark:text-cyan-400 hover:underline break-all inline-flex items-center gap-1"
                  >
                    <span>{p.website}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ) : (
                  <span className="font-mono text-slate-600 dark:text-slate-300 break-all">
                    {p.website}
                  </span>
                )}
              </div>
            )}

            {p.address && (
              <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>{p.address}</span>
              </div>
            )}

            {!hasStructuredContacts && (
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-slate-600 dark:text-slate-300 break-all">
                  Контакт: {p.contactInfo}
                </span>
                {!isGenericContact(p.contactInfo) && (
                  <button
                    type="button"
                    onClick={() => handleCopyContact(p.contactInfo, `${key}_raw`)}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
                  >
                    {copiedKey === `${key}_raw` ? 'Скопійовано' : 'Копіювати'}
                  </button>
                )}
              </div>
            )}

            {!p.phone && !p.messengerOrSocial && p.leadType !== 'demand' && (
              <div className="pt-1">
                <a
                  href={`https://www.google.com/search?q=${encodeURIComponent(
                    `${p.companyName} ${p.address || cityFallback} телефон instagram telegram`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:underline"
                >
                  <Search className="w-3 h-3 shrink-0" />
                  <span>Відкрити контакти в Google</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              </div>
            )}
          </div>

          {matched.length > 0 && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
              Сигнали попиту / слова: {matched.join(' · ')}
            </p>
          )}

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {p.publicSummary}
          </p>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs space-y-1">
            <div className="text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Потенційна потреба:
              </span>{' '}
              {p.detectedNeeds}
            </div>
            <div className="text-cyan-600 dark:text-cyan-400 font-medium">
              Рекомендація NEXORA: {p.recommendedService}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={saved || savingKey === key || batchSaving}
            onClick={() => handleSaveToCrm(p, key, saveOpts)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              saved
                ? 'bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500'
            }`}
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            {saved ? 'У CRM' : savingKey === key ? 'Збереження...' : 'Додати в CRM'}
          </button>

          {onOpenAiAgentForLead && (
            <button
              type="button"
              disabled={savingKey === key || batchSaving}
              onClick={() => handleOpenOutreach(p, key, saveOpts)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
            >
              <Send className="w-3.5 h-3.5 shrink-0" />
              Написати пропозицію
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl space-y-1">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            NEXORA Growth — Радар попиту та пошук клієнтів
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Бот слухає Telegram-групи, канали замовлень та веб-запити тих, хто прямо зараз шукає
            Telegram-бота, сайт, CRM чи автоматизацію, а також знаходить бізнеси за словом і містом
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0C1322] border border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveTab('bot');
              fetchBotStatus(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'bot'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Radio className="w-3.5 h-3.5 shrink-0" />
            <span>Радар і бот</span>
            <span className="font-mono tabular-nums opacity-85">({botResults.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('manual')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'manual'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span>Ручний пошук</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-4">
          <span>{notice}</span>
          <button
            type="button"
            onClick={onSavedToCrm}
            className="text-xs font-semibold underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Перейти в CRM
          </button>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {activeTab === 'bot' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveBotConfig}
            className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Радар попиту: прослуховування тих, хто шукає наші послуги
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span
                    className={
                      botStatus?.telegramReady
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : 'text-amber-600 dark:text-amber-400 font-semibold'
                    }
                  >
                    Telegram: {botStatus?.telegramReady ? 'Підключено' : 'Не налаштовано'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Сканувань:{' '}
                    <span className="font-mono tabular-nums">
                      {botStatus?.config.runsCount ?? 0}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Перехоплено контактів:{' '}
                    <span className="font-mono tabular-nums">
                      {botStatus?.config.totalFoundCount ?? 0}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Останній цикл:{' '}
                    <span className="font-mono tabular-nums">
                      {formatShortDate(botStatus?.config.lastRunAt || '')}
                    </span>
                  </span>
                  {botEnabled && botStatus?.config.nextRunAt && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        Наступний:{' '}
                        <span className="font-mono tabular-nums">
                          {formatShortDate(botStatus.config.nextRunAt)}
                        </span>
                      </span>
                    </>
                  )}
                </div>
              </div>

              <button
                type="button"
                disabled={botLoading}
                onClick={() => fetchBotStatus(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${botLoading ? 'animate-spin' : ''}`} />
                <span>Оновити список</span>
              </button>
            </div>

            {botStatus && !botStatus.telegramReady && (
              <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                Telegram-бот ще не підключений до чату. Підключіть токен і Chat ID у розділі
                «Інтеграції», щоб отримувати миттєві сповіщення та слухати Telegram-групи.
              </div>
            )}

            {botStatus?.telegramReady && botStatus.telegramDiag?.hasBlockingWebhook && (
              <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3 leading-relaxed">
                <span>
                  Для бота {botStatus.telegramDiag.botUsername || ''} зараз активний зовнішній webhook (
                  <span className="font-mono">{botStatus.telegramDiag.webhookUrl}</span>), через
                  що Telegram блокує опитування вхідних повідомлень і команд.
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    setError(null);
                    setNotice(null);
                    try {
                      const next = await apiRequest<BotHunterStatusResponse>(
                        '/api/bot-hunter/reset-webhook',
                        { method: 'POST', token, body: {} }
                      );
                      applyBotStatus(next, false);
                      setNotice('Webhook вимкнено — бот почав приймати повідомлення та команди.');
                    } catch (err) {
                      setError(
                        err instanceof Error ? err.message : 'Не вдалося вимкнути webhook.'
                      );
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Увімкнути прийом повідомлень
                </button>
              </div>
            )}

            {botStatus?.telegramReady &&
              botStatus.telegramDiag &&
              botStatus.telegramDiag.canReadAllGroupMessages === false && (
                <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                  У налаштуваннях бота {botStatus.telegramDiag.botUsername} увімкнено Privacy Mode:
                  він бачить команди <span className="font-mono">/find</span>, але в чужих групах не
                  бачитиме звичайних повідомлень. Щоб слухати всі запити в групах, відкрийте{' '}
                  <span className="font-mono">@BotFather → /setprivacy → Disable</span> (або
                  зробіть бота адміном у групі).
                </div>
              )}

            {/* Mode Switcher */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Що шукає та слухає бот
              </div>
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
                {[
                  {
                    id: 'demand' as const,
                    label: 'Радар попиту (хто шукає наші послуги)',
                  },
                  {
                    id: 'business' as const,
                    label: 'Пошук бізнесів за словом і містом',
                  },
                  {
                    id: 'both' as const,
                    label: 'Обидва режими разом',
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setBotHunterMode(opt.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      botHunterMode === opt.id
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              {botHunterMode !== 'business' && (
                <>
                  <div className="md:col-span-6">
                    <label
                      htmlFor="bot-demand-keywords"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Що ми виробляємо (слова попиту для прослуховування)
                    </label>
                    <input
                      id="bot-demand-keywords"
                      type="text"
                      value={botDemandKeywords}
                      onChange={(e) => setBotDemandKeywords(e.target.value)}
                      placeholder="telegram-бот, сайт, лендінг, інтернет-магазин, crm, автоматизація"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                    />
                  </div>

                  <div className="md:col-span-6">
                    <label
                      htmlFor="bot-tg-channels"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Публічні Telegram-канали замовлень (через кому, без @ або з @)
                    </label>
                    <input
                      id="bot-tg-channels"
                      type="text"
                      value={botTelegramChannels}
                      onChange={(e) => setBotTelegramChannels(e.target.value)}
                      placeholder="Наприклад: @channel_zamovlennya, https://t.me/freelance_chat"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </>
              )}

              {botHunterMode !== 'demand' && (
                <div className="md:col-span-6">
                  <label
                    htmlFor="bot-keywords"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Черга слів для пошуку бізнесів (через кому)
                  </label>
                  <input
                    id="bot-keywords"
                    type="text"
                    value={botKeywords}
                    onChange={(e) => setBotKeywords(e.target.value)}
                    placeholder="стоматологія, салон краси, квіти, автосервіс"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
              )}

              <div className="md:col-span-3">
                <label
                  htmlFor="bot-region"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Місто / регіон
                </label>
                <input
                  id="bot-region"
                  type="text"
                  value={botRegion}
                  onChange={(e) => setBotRegion(e.target.value)}
                  placeholder="Україна або Хмельницький"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor="bot-interval"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Інтервал сканування
                </label>
                <select
                  id="bot-interval"
                  value={botInterval}
                  onChange={(e) => setBotInterval(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                >
                  {INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] cursor-pointer">
                <input
                  type="checkbox"
                  checked={botListenDemandChats}
                  onChange={(e) => setBotListenDemandChats(e.target.checked)}
                  className="w-4 h-4 accent-cyan-600"
                />
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Слухати Telegram-групи та переслані повідомлення на запити («потрібен сайт / бот / CRM»)
                </span>
              </label>

              <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] cursor-pointer">
                <input
                  type="checkbox"
                  checked={botNotifyTelegram}
                  onChange={(e) => setBotNotifyTelegram(e.target.checked)}
                  className="w-4 h-4 accent-cyan-600"
                />
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Надсилати сповіщення про знайдених клієнтів у мій Telegram
                </span>
              </label>

              <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] cursor-pointer">
                <input
                  type="checkbox"
                  checked={botEnabled}
                  onChange={(e) => setBotEnabled(e.target.checked)}
                  className="w-4 h-4 accent-cyan-600"
                />
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Автоматично перевіряти канали та веб-запити за розкладом
                </span>
              </label>

              <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] cursor-pointer">
                <input
                  type="checkbox"
                  checked={botListenCommands}
                  onChange={(e) => setBotListenCommands(e.target.checked)}
                  className="w-4 h-4 accent-cyan-600"
                />
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Приймати ручні команди з Telegram (/find слово | місто)
                </span>
              </label>

              <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] cursor-pointer md:col-span-2">
                <input
                  type="checkbox"
                  checked={botUseAiSearch}
                  onChange={(e) => setBotUseAiSearch(e.target.checked)}
                  className="w-4 h-4 accent-cyan-600"
                />
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Додатково шукати відкриті запити й контакти через Google Search AI (Telegram-радар та канали працюють без квоти AI)
                </span>
              </label>
            </div>

            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-600 dark:text-slate-300 space-y-1 leading-relaxed">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Як працює живе прослуховування в Telegram:
              </div>
              <p>
                Додайте бота у потрібні бізнес-групи або фріланс-чати (у BotFather вимкніть Group
                Privacy командою <span className="font-mono">/setprivacy → Disable</span> або надайте
                боту права читання повідомлень). Щойно хтось напише про пошук сайту, Telegram-бота,
                CRM чи автоматизації — або ви перешлете повідомлення боту — контакт миттєво
                з’явиться нижче та прийде вам у Telegram.
              </p>
            </div>

            {botStatus?.config.lastStatus && (
              <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                <div>
                  <span className="font-semibold">Статус останнього циклу:</span>{' '}
                  {botStatus.config.lastStatus}
                </div>
                {botStatus.config.lastError && (
                  <div className="text-amber-700 dark:text-amber-300">
                    Примітка: {botStatus.config.lastError}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Команди у Telegram:{' '}
                <span className="font-mono text-slate-700 dark:text-slate-200">
                  /find стоматологія | Хмельницький
                </span>{' '}
                ·{' '}
                <span className="font-mono text-slate-700 dark:text-slate-200">
                  /find квіти, Львів
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={botSavingConfig || botRunningNow}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500 disabled:opacity-60 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
                >
                  {botSavingConfig ? 'Збереження...' : 'Зберегти налаштування'}
                </button>

                <button
                  type="button"
                  disabled={botRunningNow || botSavingConfig}
                  onClick={handleRunBotNow}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Bot className="w-4 h-4 shrink-0" />
                  <span>{botRunningNow ? 'Бот сканує...' : 'Запустити сканування зараз'}</span>
                </button>
              </div>
            </div>
          </form>

          {/* Bot Results List */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Знайдені та перехоплені ботом клієнти{' '}
                  <span className="font-mono tabular-nums text-cyan-600 dark:text-cyan-400">
                    ({visibleBotResults.length})
                  </span>
                </h3>

                {botResults.length > 0 && (
                  <input
                    type="text"
                    value={botSearchFilter}
                    onChange={(e) => setBotSearchFilter(e.target.value)}
                    placeholder="Фільтр за іменем, послугою, текстом..."
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {unsavedBotResults.length > 0 && (
                  <button
                    type="button"
                    disabled={batchSaving}
                    onClick={() =>
                      handleBatchSaveList(
                        unsavedBotResults.map((item) => ({
                          prospect: item,
                          opts: {
                            sourceLabel: `${item.sourceEngine} (${item.regionUsed})`,
                            cityFallback: item.regionUsed,
                            queryNote: item.queryUsed,
                          },
                        }))
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {batchSaving
                        ? 'Збереження...'
                        : `Додати всіх нових у CRM (${unsavedBotResults.length})`}
                    </span>
                  </button>
                )}

                {botResults.length > 0 && (
                  <button
                    type="button"
                    disabled={botClearing}
                    onClick={handleClearBotResults}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-500 hover:border-red-500/50 disabled:opacity-60 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{botClearing ? 'Очищення...' : 'Очистити список'}</span>
                  </button>
                )}
              </div>
            </div>

            {visibleBotResults.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {visibleBotResults.map((item) =>
                  renderProspectCard(item, item.id, item.regionUsed, {
                    sourceLabel: `${item.sourceEngine} (${item.regionUsed})`,
                    queryNote: item.queryUsed,
                    metaPrefix: `${item.queryUsed} · ${item.sourceEngine}`,
                  })
                )}
              </div>
            ) : (
              <div className="p-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-center text-sm text-slate-500 dark:text-slate-400">
                Поки що нових перехоплених запитів немає. Додайте бота в групу чи перешліть йому
                повідомлення клієнта, або вкажіть публічні Telegram-канали вище й натисніть
                «Запустити сканування зараз».
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <form
            onSubmit={handleSearch}
            className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 mr-1">
                Режим пошуку:
              </span>
              <button
                type="button"
                onClick={() => setManualSearchMode('both')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer border ${
                  manualSearchMode === 'both'
                    ? 'bg-cyan-600 text-white border-cyan-600'
                    : 'bg-slate-50 dark:bg-[#060A14] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                Усі джерела (бізнеси + запити)
              </button>
              <button
                type="button"
                onClick={() => setManualSearchMode('demand')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer border ${
                  manualSearchMode === 'demand'
                    ? 'bg-cyan-600 text-white border-cyan-600'
                    : 'bg-slate-50 dark:bg-[#060A14] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                Лише запити (попит)
              </button>
              <button
                type="button"
                onClick={() => setManualSearchMode('business')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer border ${
                  manualSearchMode === 'business'
                    ? 'bg-cyan-600 text-white border-cyan-600'
                    : 'bg-slate-50 dark:bg-[#060A14] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                Лише бізнеси за словом і містом
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className={manualSearchMode !== 'demand' ? 'md:col-span-5' : 'md:col-span-7'}>
                <label
                  htmlFor="finder-keywords"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {manualSearchMode === 'demand'
                    ? 'Яку нашу послугу шукає замовник'
                    : 'Слово, товар, послуга або потреба'}
                </label>
                <div className="relative">
                  <input
                    id="finder-keywords"
                    type="text"
                    value={keywords}
                    onChange={(e) => setKeywords(e.target.value)}
                    placeholder={
                      manualSearchMode === 'demand'
                        ? 'Наприклад: потрібен telegram-бот, створення сайту, інтеграція CRM...'
                        : 'Впишіть будь-яке слово: квіти, СТО, кав’ярня, меблі...'
                    }
                    className="w-full px-3.5 py-2.5 pr-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                  />
                  {keywords.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => setKeywords('')}
                      aria-label="Очистити слово пошуку"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor="finder-region"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Місто або регіон
                </label>
                <div className="relative">
                  <input
                    id="finder-region"
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Україна, Хмельницький, Київ..."
                    className="w-full px-3.5 py-2.5 pr-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                  />
                  {city.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCity('')}
                      aria-label="Очистити місто"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {manualSearchMode !== 'demand' && (
                <div className="md:col-span-2">
                  <label
                    htmlFor="finder-niche"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Фільтр сфери
                  </label>
                  <select
                    id="finder-niche"
                    value={niche}
                    onChange={(e) => setNiche(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value={ALL_CATEGORIES}>{ALL_CATEGORIES}</option>
                    {BUSINESS_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Search className="w-4 h-4 shrink-0" />
                  {loading ? 'Шукаємо...' : 'Знайти контакти'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
                Швидкі приклади:
              </span>
              {(manualSearchMode === 'demand'
                ? QUICK_DEMAND_WORDS
                : manualSearchMode === 'business'
                  ? QUICK_BUSINESS_WORDS
                  : [...QUICK_BUSINESS_WORDS.slice(0, 4), ...QUICK_DEMAND_WORDS.slice(0, 3)]
              ).map(
                (word) => {
                  const active = hasKeywordToken(keywords, word);
                  return (
                    <button
                      key={word}
                      type="button"
                      onClick={() => setKeywords((prev) => toggleKeywordToken(prev, word))}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer border ${
                        active
                          ? 'bg-cyan-600 text-white border-cyan-600'
                          : 'bg-slate-50 dark:bg-[#060A14] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-cyan-500/60'
                      }`}
                    >
                      {word}
                    </button>
                  );
                }
              )}
            </div>
          </form>

          {geminiReady === false && (
            <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-sm text-amber-800 dark:text-amber-200 space-y-1">
              <div className="font-semibold">
                Пошук через Google не підключено: відсутній ключ{' '}
                <span className="font-mono">GEMINI_API_KEY</span>.
              </div>
              <p className="text-xs opacity-90">
                Відкрийте панель <span className="font-semibold">Settings &gt; Secrets</span> у
                редакторі проєкту та додайте змінну <span className="font-mono">GEMINI_API_KEY</span>
                , після чого оновіть сторінку.
              </p>
            </div>
          )}

          {aiWarning && (
            <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
              {aiWarning}
            </div>
          )}

          {loading && (
            <div className="p-8 rounded-xl border border-cyan-500/30 bg-cyan-500/5 text-center text-sm text-slate-600 dark:text-slate-300">
              {manualSearchMode === 'demand'
                ? `Шукаємо замовників та публічні запити за темою «${keywords.trim()}» (${city.trim() || 'Україна'})...`
                : `Шукаємо реальні компанії та контакти у відкритих реєстрах і Google за запитом «${keywords.trim() || niche}» (${city.trim() || 'Україна'})...`}
            </div>
          )}

          {prospects.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
                  Знайдено клієнтів:{' '}
                  <span className="font-mono tabular-nums">{visibleProspects.length}</span>
                </div>

                <input
                  type="text"
                  value={resultFilter}
                  onChange={(e) => setResultFilter(e.target.value)}
                  placeholder="Пошук по результатах або телефону..."
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {unsavedVisible.length > 0 && (
                  <button
                    type="button"
                    disabled={batchSaving}
                    onClick={() =>
                      handleBatchSaveList(
                        unsavedVisible.map((p) => ({
                          prospect: p,
                          opts: { cityFallback: city.trim() || 'Україна' },
                        }))
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    {batchSaving
                      ? 'Збереження...'
                      : `Додати всіх у CRM (${unsavedVisible.length})`}
                  </button>
                )}

                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0C1322] border border-slate-200 dark:border-slate-800">
                  {['Усі', 'Високий', 'Середній', 'Базовий'].map((pr) => (
                    <button
                      key={pr}
                      type="button"
                      onClick={() => setPriorityFilter(pr)}
                      className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        priorityFilter === pr
                          ? 'bg-cyan-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {pr}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {visibleProspects.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {visibleProspects.map((p, idx) =>
                renderProspectCard(p, `manual_${p.companyName}_${idx}`, city.trim() || 'Україна')
              )}
            </div>
          ) : (
            !loading && (
              <div className="p-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-center text-sm text-slate-500 dark:text-slate-400">
                {hasSearched
                  ? 'За цим запитом контакти не знайдено. Спробуйте інше формулювання або місто.'
                  : manualSearchMode === 'demand'
                    ? 'Введіть послугу (наприклад: потрібен telegram-бот, створення сайту, CRM) та натисніть «Знайти контакти».'
                    : 'Впишіть будь-яке слово (наприклад: квіти, стоматологія, СТО, меблі) та місто і натисніть «Знайти контакти».'}
              </div>
            )
          )}

          {(sources.length > 0 || searchQueries.length > 0) && (
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3">
              {searchQueries.length > 0 && (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Пошукові запити Google:
                  </span>{' '}
                  {searchQueries.join(' · ')}
                </div>
              )}

              {sources.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    Перевірені відкриті джерела пошуку
                  </h3>
                  <div className="flex flex-wrap gap-3">
                    {sources.map((src, i) => {
                      const safeHref = safeExternalUrl(src.uri);
                      if (!safeHref) return null;
                      return (
                        <a
                          key={i}
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs text-cyan-600 dark:text-cyan-400 hover:underline"
                        >
                          <span>{src.title}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
