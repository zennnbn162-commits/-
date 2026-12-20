import {
  discoverDemandSignals,
  discoverPublicProspects,
  type DiscoveredProspect,
} from './ai.ts';
import { nowIso } from './db.ts';
import {
  matchNexoraDemand,
  scanFreelancehuntProjects,
  scanProzorroItTenders,
  scanPublicTelegramChannels,
} from './demandMatcher.ts';
import { httpRequest } from './httpClient.ts';
import { resolveTelegramConfig, sendTelegramMessage } from './integrations.ts';
import { logInfo, logWarn } from './logger.ts';
import { searchOpenStreetMapBusinesses } from './osmSearch.ts';
import { redactSecrets } from './security.ts';
import { stateStore } from './stateStore.ts';

const getSetting = (key: string) => stateStore.getSetting(key);
const setSetting = (key: string, value: string) => stateStore.setSetting(key, value);

export type HunterMode = 'demand' | 'business' | 'both';

export interface BotHunterStoredLead extends DiscoveredProspect {
  id: string;
  queryUsed: string;
  regionUsed: string;
  foundAt: string;
  leadType?: 'business' | 'demand';
  sourceUrl?: string;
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

export interface BotHunterConfig {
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

export interface CombinedSearchResult {
  prospects: DiscoveredProspect[];
  sources: Array<{ title: string; uri: string }>;
  searchQueries: string[];
  aiWarning?: string;
  engineLabel: BotHunterStoredLead['sourceEngine'];
}

const CONFIG_KEY = 'bot_hunter_config_json';
const RESULTS_KEY = 'bot_hunter_results_json';
const SEEN_KEY = 'bot_hunter_seen_json';
const TG_OFFSET_KEY = 'bot_hunter_tg_offset';

const DEFAULT_CONFIG: BotHunterConfig = {
  enabled: false,
  hunterMode: 'both',
  listenTelegramCommands: true,
  listenDemandChats: true,
  notifyTelegram: true,
  useAiSearch: true,
  keywords: 'стоматологія, салон краси, квіти, автосервіс',
  demandKeywords:
    'telegram-бот, чат-бот, сайт, лендінг, інтернет-магазин, crm, автоматизація, ai-агент, мобільний додаток, таргетована реклама',
  telegramChannels: '',
  region: 'Хмельницький',
  intervalMinutes: 240,
  nextKeywordIdx: 0,
  lastRunAt: '',
  nextRunAt: '',
  lastStatus: 'Очікує запуску',
  lastError: '',
  lastKeyword: '',
  runsCount: 0,
  totalFoundCount: 0,
};

let cycleRunning = false;
let pollingTelegram = false;
let tgPollConsecutiveFailures = 0;
let tgPollNextAllowedAt = 0;

const TG_POLL_BASE_BACKOFF_MS = 30_000;
const TG_POLL_MAX_BACKOFF_MS = 5 * 60_000;
const TG_POLL_TIMEOUT_MS = 12_000;

export function isTelegramPollDue(): boolean {
  if (pollingTelegram) return false;
  if (Date.now() < tgPollNextAllowedAt) return false;
  const cfg = readConfig();
  if (!cfg.listenTelegramCommands && !cfg.listenDemandChats) return false;
  const tg = resolveTelegramConfig();
  return Boolean(tg.token && tg.chatId);
}

function recordTelegramPollFailure(reason: string, minBackoffMs?: number): void {
  tgPollConsecutiveFailures += 1;
  const expBackoff = Math.min(
    TG_POLL_MAX_BACKOFF_MS,
    TG_POLL_BASE_BACKOFF_MS * Math.pow(2, Math.max(0, tgPollConsecutiveFailures - 1))
  );
  const backoffMs = Math.max(minBackoffMs || 0, expBackoff);
  tgPollNextAllowedAt = Date.now() + backoffMs;

  if (tgPollConsecutiveFailures === 1 || tgPollConsecutiveFailures % 5 === 0) {
    logWarn(
      'telegram.poll_updates',
      `Telegram polling тимчасово відкладено на ${Math.round(backoffMs / 1000)}с (спроба ${tgPollConsecutiveFailures}): ${redactSecrets(reason)}`,
      { host: 'api.telegram.org' }
    );
  }
}

function recordTelegramPollSuccess(): void {
  if (tgPollConsecutiveFailures > 0) {
    logInfo(
      'telegram.poll_updates',
      `Зв’язок з Telegram Bot API відновлено після ${tgPollConsecutiveFailures} невдалих спроб.`
    );
  }
  tgPollConsecutiveFailures = 0;
  tgPollNextAllowedAt = 0;
}

export function resetTelegramPollBackoffForTests(): void {
  tgPollConsecutiveFailures = 0;
  tgPollNextAllowedAt = 0;
}

export function formatGeminiError(err: unknown): string {
  const rawMsg =
    err instanceof Error ? err.message : 'Помилка пошуку потенційних клієнтів через AI.';
  const upper = rawMsg.toUpperCase();
  if (
    upper.includes('API_KEY_INVALID') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('403')
  ) {
    return 'Помилка доступу до Gemini API (недійсний або обмежений ключ). Перевірте GEMINI_API_KEY у Settings > Secrets.';
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
    return 'Перевищено квоту Gemini API (429 RESOURCE_EXHAUSTED). Безкоштовний тариф має обмежені ліміти — перевірте їх на https://ai.dev/rate-limit або підключіть ключ із білінгом у Settings > Secrets.';
  }
  if (
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('503')
  ) {
    return 'Сервіс Gemini API тимчасово перевантажений (503). Спробуйте повторити запит через кілька секунд.';
  }
  return redactSecrets(rawMsg);
}

function readConfig(): BotHunterConfig {
  const raw = getSetting(CONFIG_KEY);
  if (!raw) return { ...DEFAULT_CONFIG };
  try {
    const parsed = JSON.parse(raw) as Partial<BotHunterConfig>;
    const interval = Number(parsed.intervalMinutes);
    const mode: HunterMode =
      parsed.hunterMode === 'business' || parsed.hunterMode === 'both' || parsed.hunterMode === 'demand'
        ? parsed.hunterMode
        : DEFAULT_CONFIG.hunterMode;
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      hunterMode: mode,
      listenDemandChats:
        typeof parsed.listenDemandChats === 'boolean'
          ? parsed.listenDemandChats
          : DEFAULT_CONFIG.listenDemandChats,
      demandKeywords:
        typeof parsed.demandKeywords === 'string' && parsed.demandKeywords.trim()
          ? parsed.demandKeywords
          : DEFAULT_CONFIG.demandKeywords,
      telegramChannels:
        typeof parsed.telegramChannels === 'string'
          ? parsed.telegramChannels
          : DEFAULT_CONFIG.telegramChannels,
      intervalMinutes:
        Number.isFinite(interval) && interval >= 15 ? Math.min(Math.round(interval), 1440) : 240,
      keywords:
        typeof parsed.keywords === 'string' ? parsed.keywords : DEFAULT_CONFIG.keywords,
      region:
        typeof parsed.region === 'string' && parsed.region.trim()
          ? parsed.region.trim()
          : DEFAULT_CONFIG.region,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function writeConfig(cfg: BotHunterConfig): void {
  setSetting(CONFIG_KEY, JSON.stringify(cfg));
}

export function getBotHunterResults(): BotHunterStoredLead[] {
  const raw = getSetting(RESULTS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as BotHunterStoredLead[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveBotHunterResults(items: BotHunterStoredLead[]): void {
  setSetting(RESULTS_KEY, JSON.stringify(items.slice(0, 80)));
}

function getSeenKeys(): string[] {
  const raw = getSetting(SEEN_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function addSeenKeys(keys: string[]): void {
  const merged = [...new Set([...keys, ...getSeenKeys()])].slice(0, 600);
  setSetting(SEEN_KEY, JSON.stringify(merged));
}

function computeNextRunIso(intervalMinutes: number, from = Date.now()): string {
  return new Date(from + intervalMinutes * 60_000).toISOString();
}

function parseKeywordQueue(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

export async function runCombinedProspectSearch(input: {
  niche?: string;
  keywords?: string;
  region: string;
  allowAi?: boolean;
  searchMode?: 'business' | 'demand' | 'both';
}): Promise<CombinedSearchResult> {
  const niche = (input.niche || '').trim();
  const keywords = (input.keywords || '').trim();
  const region = (input.region || '').trim() || 'Україна';
  const searchTerm = keywords || niche || 'стоматологія';

  if (input.searchMode === 'both') {
    const cfg = readConfig();
    const channelsList = parseKeywordQueue(cfg.telegramChannels);
    const demandKw = parseKeywordQueue(keywords || cfg.demandKeywords);
    const bizQuery = keywords || niche || cfg.keywords || 'стоматологія';

    const [osmResult, channelsRes, freelanceRes, prozorroRes, bizAiSettled, demandAiSettled] =
      await Promise.all([
        searchOpenStreetMapBusinesses({ query: bizQuery, region }),
        scanPublicTelegramChannels(channelsList, demandKw),
        scanFreelancehuntProjects(demandKw),
        scanProzorroItTenders(demandKw),
        input.allowAi === false
          ? Promise.resolve({ ok: false as const, err: new Error('AI-пошук вимкнено.') })
          : discoverPublicProspects({ niche, keywords: bizQuery, region }).then(
              (data) => ({ ok: true as const, data }),
              (err: unknown) => ({ ok: false as const, err })
            ),
        input.allowAi === false
          ? Promise.resolve({ ok: false as const, err: new Error('AI-пошук вимкнено.') })
          : discoverDemandSignals({ keywords: demandKw.join(', '), region }).then(
              (data) => ({ ok: true as const, data }),
              (err: unknown) => ({ ok: false as const, err })
            ),
      ]);

    const merged: DiscoveredProspect[] = [
      ...osmResult.prospects,
      ...channelsRes.prospects,
      ...prozorroRes.prospects,
      ...(bizAiSettled.ok ? bizAiSettled.data.prospects : []),
      ...(demandAiSettled.ok ? demandAiSettled.data.prospects : []),
      ...freelanceRes.prospects,
    ];

    const seen = new Set<string>();
    const deduped = merged.filter((p) => {
      const key = `${p.companyName.trim().toLowerCase()}::${(p.website || p.phone || '').trim().toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const mergedSources = [
      ...osmResult.sources,
      ...channelsRes.sources,
      ...prozorroRes.sources,
      ...freelanceRes.sources,
      ...(bizAiSettled.ok ? bizAiSettled.data.sources : []),
      ...(demandAiSettled.ok ? demandAiSettled.data.sources : []),
    ].filter((s, idx, arr) => arr.findIndex((x) => x.uri === s.uri) === idx);

    const searchQueries = [
      ...(bizAiSettled.ok ? bizAiSettled.data.searchQueries : []),
      ...(demandAiSettled.ok ? demandAiSettled.data.searchQueries : []),
    ].slice(0, 8);

    const aiErr = !bizAiSettled.ok
      ? formatGeminiError(bizAiSettled.err)
      : !demandAiSettled.ok
        ? formatGeminiError(demandAiSettled.err)
        : undefined;

    if (deduped.length > 0) {
      return {
        prospects: deduped,
        sources: mergedSources,
        searchQueries,
        aiWarning:
          aiErr && input.allowAi !== false
            ? `${aiErr} Показано контакти з OpenStreetMap, сайтів бізнесів, Prozorro та відкритих стрічок.`
            : undefined,
        engineLabel: 'Комбінований пошук',
      };
    }

    throw new Error(aiErr || 'Контакти за цим запитом не знайдено.');
  }

  if (input.searchMode === 'demand') {
    const cfg = readConfig();
    const channelsList = parseKeywordQueue(cfg.telegramChannels);
    const demandKw = parseKeywordQueue(keywords || cfg.demandKeywords);

    const [aiSettled, channelsRes, prozorroRes, freelanceRes] = await Promise.all([
      input.allowAi === false
        ? Promise.resolve({ ok: false as const, err: new Error('AI-пошук вимкнено в налаштуваннях бота.') })
        : discoverDemandSignals({ keywords: searchTerm, region }).then(
            (data) => ({ ok: true as const, data }),
            (err: unknown) => ({ ok: false as const, err })
          ),
      scanPublicTelegramChannels(channelsList, demandKw),
      scanProzorroItTenders(demandKw),
      scanFreelancehuntProjects(demandKw),
    ]);

    const feedProspects = [
      ...channelsRes.prospects,
      ...prozorroRes.prospects,
      ...freelanceRes.prospects,
    ];
    const feedSources = [
      ...channelsRes.sources,
      ...prozorroRes.sources,
      ...freelanceRes.sources,
    ];

    if (aiSettled.ok) {
      const merged = [...feedProspects, ...aiSettled.data.prospects];
      const seen = new Set<string>();
      const deduped = merged.filter((p) => {
        const key = `${p.companyName.toLowerCase()}::${(p.website || '').toLowerCase()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const mergedSources = [...feedSources, ...aiSettled.data.sources];
      return {
        prospects: deduped,
        sources: mergedSources,
        searchQueries: aiSettled.data.searchQueries,
        engineLabel:
          channelsRes.prospects.length > 0
            ? 'Telegram Канал'
            : prozorroRes.prospects.length > 0
              ? 'Prozorro Тендер'
              : freelanceRes.prospects.length > 0
                ? 'Freelancehunt'
                : 'Google Попит',
      };
    }

    const friendlyError = formatGeminiError(aiSettled.err);
    if (feedProspects.length > 0) {
      return {
        prospects: feedProspects,
        sources: feedSources,
        searchQueries: [],
        aiWarning: `${friendlyError} Зараз показано відкриті запити (Prozorro / Freelancehunt / Telegram-канали).`,
        engineLabel:
          channelsRes.prospects.length > 0
            ? 'Telegram Канал'
            : prozorroRes.prospects.length > 0
              ? 'Prozorro Тендер'
              : 'Freelancehunt',
      };
    }

    throw new Error(friendlyError);
  }

  const [aiSettled, osmResult] = await Promise.all([
    input.allowAi === false
      ? Promise.resolve({ ok: false as const, err: new Error('AI-пошук вимкнено в налаштуваннях бота.') })
      : discoverPublicProspects({ niche, keywords, region }).then(
          (data) => ({ ok: true as const, data }),
          (err: unknown) => ({ ok: false as const, err })
        ),
    searchOpenStreetMapBusinesses({ query: searchTerm, region }),
  ]);

  if (aiSettled.ok) {
    const mergedProspects = [...aiSettled.data.prospects];
    const seen = new Set(mergedProspects.map((p) => p.companyName.trim().toLowerCase()));
    for (const p of osmResult.prospects) {
      const key = p.companyName.trim().toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        mergedProspects.push(p);
      }
    }

    const mergedSources = [...aiSettled.data.sources];
    for (const s of osmResult.sources) {
      if (!mergedSources.some((existing) => existing.uri === s.uri)) {
        mergedSources.push(s);
      }
    }

    const engineLabel: CombinedSearchResult['engineLabel'] =
      osmResult.prospects.length > 0 && aiSettled.data.prospects.length > 0
        ? 'Google + OSM'
        : aiSettled.data.prospects.length > 0
          ? 'Google Search'
          : 'OpenStreetMap';

    return {
      prospects: mergedProspects,
      sources: mergedSources,
      searchQueries: aiSettled.data.searchQueries,
      engineLabel,
    };
  }

  const friendlyError = formatGeminiError(aiSettled.err);
  if (osmResult.prospects.length > 0) {
    return {
      prospects: osmResult.prospects,
      sources: osmResult.sources,
      searchQueries: [],
      aiWarning:
        input.allowAi === false
          ? undefined
          : `${friendlyError} Зараз показано реальні компанії з відкритого реєстру OpenStreetMap.`,
      engineLabel: 'OpenStreetMap',
    };
  }

  throw new Error(friendlyError);
}

export interface TelegramBotDiagnostics {
  botUsername: string;
  canReadAllGroupMessages: boolean | null;
  hasBlockingWebhook: boolean;
  webhookUrl: string;
}

let cachedTgDiag: { at: number; data: TelegramBotDiagnostics } | null = null;
let cachedTgDiagFailedAt = 0;

export async function getTelegramBotDiagnostics(forceRefresh = false): Promise<TelegramBotDiagnostics | null> {
  const tg = resolveTelegramConfig();
  if (!tg.token) return null;

  if (!forceRefresh && cachedTgDiag && Date.now() - cachedTgDiag.at < 45_000) {
    return cachedTgDiag.data;
  }
  if (!forceRefresh && cachedTgDiagFailedAt > 0 && Date.now() - cachedTgDiagFailedAt < 60_000) {
    return null;
  }

  try {
    const [meRes, whRes] = await Promise.all([
      httpRequest(`https://api.telegram.org/bot${encodeURIComponent(tg.token)}/getMe`, {
        timeoutMs: 6000,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.getMe',
        suppressErrorLog: true,
      }),
      httpRequest(`https://api.telegram.org/bot${encodeURIComponent(tg.token)}/getWebhookInfo`, {
        timeoutMs: 6000,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.getWebhookInfo',
        suppressErrorLog: true,
      }),
    ]);

    const meData = meRes.ok
      ? ((await meRes.json()) as {
          ok?: boolean;
          result?: { username?: string; can_read_all_group_messages?: boolean };
        })
      : null;
    const whData = whRes.ok
      ? ((await whRes.json()) as {
          ok?: boolean;
          result?: { url?: string };
        })
      : null;

    const webhookUrl = (whData?.result?.url || '').trim();
    const diag: TelegramBotDiagnostics = {
      botUsername: meData?.result?.username ? `@${meData.result.username}` : '',
      canReadAllGroupMessages:
        typeof meData?.result?.can_read_all_group_messages === 'boolean'
          ? meData.result.can_read_all_group_messages
          : null,
      hasBlockingWebhook: webhookUrl.length > 0,
      webhookUrl,
    };
    cachedTgDiag = { at: Date.now(), data: diag };
    cachedTgDiagFailedAt = 0;
    return diag;
  } catch {
    cachedTgDiagFailedAt = Date.now();
    return null;
  }
}

export async function clearTelegramBotWebhook(): Promise<{ ok: boolean; error?: string }> {
  const tg = resolveTelegramConfig();
  if (!tg.token) return { ok: false, error: 'Telegram токен не підключено.' };
  try {
    const res = await httpRequest(
      `https://api.telegram.org/bot${encodeURIComponent(tg.token)}/deleteWebhook?drop_pending_updates=false`,
      {
        method: 'POST',
        timeoutMs: 6000,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.deleteWebhook',
      }
    );
    const data = (await res.json()) as { ok?: boolean; description?: string };
    cachedTgDiag = null;
    if (!data.ok) {
      return { ok: false, error: data.description || 'Не вдалося вимкнути webhook.' };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: redactSecrets(err instanceof Error ? err.message : 'Помилка запиту до Telegram.'),
    };
  }
}

export function getBotHunterStatus() {
  const cfg = readConfig();
  const tg = resolveTelegramConfig();
  const results = getBotHunterResults();
  return {
    config: cfg,
    results,
    telegramReady: Boolean(tg.token && tg.chatId),
    telegramChatId: tg.chatId,
    keywordsQueue: parseKeywordQueue(cfg.keywords),
    telegramDiag: cachedTgDiag?.data || null,
  };
}

export function updateBotHunterConfig(patch: Partial<BotHunterConfig>) {
  const current = readConfig();
  const nextMode: HunterMode =
    patch.hunterMode === 'demand' || patch.hunterMode === 'business' || patch.hunterMode === 'both'
      ? patch.hunterMode
      : current.hunterMode;

  const next: BotHunterConfig = {
    ...current,
    hunterMode: nextMode,
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    listenTelegramCommands:
      typeof patch.listenTelegramCommands === 'boolean'
        ? patch.listenTelegramCommands
        : current.listenTelegramCommands,
    listenDemandChats:
      typeof patch.listenDemandChats === 'boolean'
        ? patch.listenDemandChats
        : current.listenDemandChats,
    notifyTelegram:
      typeof patch.notifyTelegram === 'boolean' ? patch.notifyTelegram : current.notifyTelegram,
    useAiSearch:
      typeof patch.useAiSearch === 'boolean' ? patch.useAiSearch : current.useAiSearch,
    keywords:
      typeof patch.keywords === 'string'
        ? patch.keywords.trim().slice(0, 500)
        : current.keywords,
    demandKeywords:
      typeof patch.demandKeywords === 'string' && patch.demandKeywords.trim()
        ? patch.demandKeywords.trim().slice(0, 600)
        : current.demandKeywords,
    telegramChannels:
      typeof patch.telegramChannels === 'string'
        ? patch.telegramChannels.trim().slice(0, 500)
        : current.telegramChannels,
    region:
      typeof patch.region === 'string' && patch.region.trim()
        ? patch.region.trim().slice(0, 120)
        : current.region,
    intervalMinutes:
      typeof patch.intervalMinutes === 'number' && Number.isFinite(patch.intervalMinutes)
        ? Math.min(Math.max(Math.round(patch.intervalMinutes), 15), 1440)
        : current.intervalMinutes,
  };

  if (next.enabled && (!next.nextRunAt || next.intervalMinutes !== current.intervalMinutes)) {
    next.nextRunAt = computeNextRunIso(next.intervalMinutes);
  }
  if (!next.enabled) {
    next.nextRunAt = '';
  }

  writeConfig(next);
  return getBotHunterStatus();
}

export function clearBotHunterResults(): void {
  saveBotHunterResults([]);
  setSetting(SEEN_KEY, JSON.stringify([]));
}

function buildLeadKey(p: DiscoveredProspect, region: string): string {
  const urlKey = (p.sourceUrl || p.website || '').trim().toLowerCase();
  if (p.leadType === 'demand' && urlKey) {
    return `demand::${p.companyName.trim().toLowerCase()}::${urlKey}`;
  }
  return `${p.companyName.trim().toLowerCase()}::${region.trim().toLowerCase()}`;
}

function formatTelegramDigest(
  prospects: BotHunterStoredLead[],
  titleLine: string,
  aiWarning?: string
): string {
  const lines: string[] = [titleLine, ''];

  for (const [idx, p] of prospects.slice(0, 6).entries()) {
    const contactParts = [p.phone, p.messengerOrSocial, p.website].filter(Boolean);
    const contactText = contactParts.length > 0 ? contactParts.join(' | ') : p.contactInfo;
    lines.push(`${idx + 1}. ${p.companyName}`);
    lines.push(`   Послуга: ${p.recommendedService} (~${p.estimatedAmountUah} ₴)`);
    lines.push(`   Контакт: ${contactText}`);
    if (p.leadType === 'demand') {
      lines.push(`   Запит: ${p.publicSummary.slice(0, 180)}`);
    } else if (p.address) {
      lines.push(`   Адреса: ${p.address}`);
    }
    lines.push('');
  }

  if (aiWarning && aiWarning.includes('429')) {
    lines.push('Примітка: Google Search AI зараз на ліміті 429 — спрацювали відкриті джерела.');
  }

  return lines.join('\n').trim().slice(0, 3900);
}

export async function runBotHunterCycle(
  trigger: 'manual' | 'schedule' | 'telegram',
  overrideQuery?: string,
  overrideRegion?: string
): Promise<{
  ok: boolean;
  addedCount: number;
  foundCount: number;
  sentToTelegram: boolean;
  aiWarning?: string;
  error?: string;
  status: ReturnType<typeof getBotHunterStatus>;
}> {
  if (cycleRunning) {
    return {
      ok: false,
      addedCount: 0,
      foundCount: 0,
      sentToTelegram: false,
      error: 'Пошуковий цикл бота вже виконується.',
      status: getBotHunterStatus(),
    };
  }

  cycleRunning = true;
  const cfg = readConfig();
  const queue = parseKeywordQueue(cfg.keywords);
  const keywordIdx = queue.length > 0 ? cfg.nextKeywordIdx % queue.length : 0;
  const activeQuery = (overrideQuery || queue[keywordIdx] || '').trim();
  const activeRegion = (overrideRegion || cfg.region || 'Україна').trim();

  const runDemand = trigger !== 'telegram' && (cfg.hunterMode === 'demand' || cfg.hunterMode === 'both');
  const runBusiness = trigger === 'telegram' || cfg.hunterMode === 'business' || cfg.hunterMode === 'both';

  if (runBusiness && !runDemand && !activeQuery) {
    cycleRunning = false;
    return {
      ok: false,
      addedCount: 0,
      foundCount: 0,
      sentToTelegram: false,
      error: 'Вкажіть хоча б одне ключове слово для пошуку бізнесів.',
      status: getBotHunterStatus(),
    };
  }

  try {
    const collectedLeads: BotHunterStoredLead[] = [];
    const warnings: string[] = [];
    const now = nowIso();
    let aiAlreadyFailed = false;

    // 1) Demand Radar (public Telegram channels + Prozorro IT tenders + Freelancehunt RSS + Google Search demand signals)
    if (runDemand) {
      const demandKeywordsList = parseKeywordQueue(cfg.demandKeywords);
      const channelsList = parseKeywordQueue(cfg.telegramChannels);
      const [channelsRes, prozorroRes, freelanceRes] = await Promise.all([
        scanPublicTelegramChannels(channelsList, demandKeywordsList),
        scanProzorroItTenders(demandKeywordsList),
        scanFreelancehuntProjects(demandKeywordsList),
      ]);

      for (const p of channelsRes.prospects) {
        collectedLeads.push({
          ...p,
          id: `bh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          queryUsed: p.matchedKeywords[0] || 'Telegram канал',
          regionUsed: activeRegion,
          foundAt: now,
          leadType: 'demand',
          sourceUrl: p.sourceUrl || p.website,
          sourceEngine: 'Telegram Канал',
        });
      }
      for (const p of prozorroRes.prospects) {
        collectedLeads.push({
          ...p,
          id: `bh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          queryUsed: p.matchedKeywords[0] || 'Prozorro',
          regionUsed: p.address || 'Україна',
          foundAt: now,
          leadType: 'demand',
          sourceUrl: p.sourceUrl || p.website,
          sourceEngine: 'Prozorro Тендер',
        });
      }
      for (const p of freelanceRes.prospects) {
        collectedLeads.push({
          ...p,
          id: `bh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          queryUsed: p.matchedKeywords[0] || 'Freelancehunt',
          regionUsed: 'Україна',
          foundAt: now,
          leadType: 'demand',
          sourceUrl: p.sourceUrl || p.website,
          sourceEngine: 'Freelancehunt',
        });
      }
      if (channelsRes.channelNotes.length > 0) {
        warnings.push(...channelsRes.channelNotes.slice(0, 2));
      }

      if (cfg.useAiSearch) {
        try {
          const demandAiRes = await discoverDemandSignals({
            keywords: cfg.demandKeywords,
            region: activeRegion,
          });
          for (const p of demandAiRes.prospects) {
            collectedLeads.push({
              ...p,
              id: `bh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
              queryUsed: p.matchedKeywords[0] || 'Попит на послуги',
              regionUsed: activeRegion,
              foundAt: now,
              leadType: 'demand',
              sourceUrl: p.sourceUrl || p.website,
              sourceEngine: 'Google Попит',
            });
          }
        } catch (aiErr) {
          aiAlreadyFailed = true;
          warnings.push(formatGeminiError(aiErr));
        }
      }
    }

    // 2) Local Business Search (by keyword + city)
    if (runBusiness && activeQuery) {
      try {
        const searchRes = await runCombinedProspectSearch({
          keywords: activeQuery,
          region: activeRegion,
          allowAi: cfg.useAiSearch && !aiAlreadyFailed,
          searchMode: 'business',
        });
        if (searchRes.aiWarning && !aiAlreadyFailed) warnings.push(searchRes.aiWarning);
        for (const p of searchRes.prospects) {
          collectedLeads.push({
            ...p,
            id: `bh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            queryUsed: activeQuery,
            regionUsed: activeRegion,
            foundAt: now,
            leadType: 'business',
            sourceEngine: searchRes.engineLabel,
          });
        }
      } catch (bizErr) {
        if (!aiAlreadyFailed) warnings.push(formatGeminiError(bizErr));
      }
    }

    if (collectedLeads.length === 0 && warnings.length > 0 && runDemand && !runBusiness) {
      // If pure demand cycle failed completely with AI error and 0 channels found
      const errText = warnings.join(' · ');
      const updatedCfg: BotHunterConfig = {
        ...cfg,
        lastRunAt: now,
        nextRunAt: cfg.enabled ? computeNextRunIso(cfg.intervalMinutes) : '',
        lastStatus: 'Радар попиту очікує повідомлень у групах / каналах',
        lastError: errText,
        runsCount: cfg.runsCount + 1,
      };
      writeConfig(updatedCfg);
      return {
        ok: false,
        addedCount: 0,
        foundCount: 0,
        sentToTelegram: false,
        error: errText,
        status: getBotHunterStatus(),
      };
    }

    const seenSet = new Set(getSeenKeys());
    const freshItems: BotHunterStoredLead[] = [];
    for (const item of collectedLeads) {
      const dedupeKey = buildLeadKey(item, activeRegion);
      const isNew = !seenSet.has(dedupeKey);
      if (isNew || trigger === 'telegram') {
        freshItems.push(item);
      }
    }

    const newOnesOnly = freshItems.filter((item) => !seenSet.has(buildLeadKey(item, activeRegion)));
    const existingResults = getBotHunterResults();
    const existingKeys = new Set(existingResults.map((r) => buildLeadKey(r, r.regionUsed)));
    const mergedResults = [
      ...freshItems.filter((item) => !existingKeys.has(buildLeadKey(item, activeRegion))),
      ...existingResults,
    ];
    saveBotHunterResults(mergedResults);
    addSeenKeys(freshItems.map((item) => buildLeadKey(item, activeRegion)));

    let sentToTelegram = false;
    const itemsToNotify = trigger === 'telegram' ? freshItems : newOnesOnly;
    const aiWarning = warnings.length > 0 ? [...new Set(warnings)].join(' · ') : undefined;

    if ((cfg.notifyTelegram || trigger === 'telegram') && itemsToNotify.length > 0) {
      const titleLine =
        trigger === 'telegram'
          ? `Контакти за запитом «${activeQuery}» (${activeRegion}): знайдено ${itemsToNotify.length}`
          : itemsToNotify.some((x) => x.leadType === 'demand')
            ? `Радар попиту: знайдено запитів на наші послуги (${itemsToNotify.length})`
            : `Бот знайшов нових клієнтів (${itemsToNotify.length}) · ${activeQuery} · ${activeRegion}`;
      const msg = formatTelegramDigest(itemsToNotify, titleLine, aiWarning);
      const tgRes = await sendTelegramMessage(msg);
      sentToTelegram = tgRes.sent;
    }

    const updatedCfg: BotHunterConfig = {
      ...cfg,
      nextKeywordIdx:
        overrideQuery || !runBusiness
          ? cfg.nextKeywordIdx
          : (keywordIdx + 1) % Math.max(queue.length, 1),
      lastRunAt: now,
      nextRunAt: cfg.enabled ? computeNextRunIso(cfg.intervalMinutes) : '',
      lastStatus: `Знайдено: ${collectedLeads.length}, нових: ${newOnesOnly.length} (${
        cfg.hunterMode === 'demand'
          ? 'Радар попиту'
          : cfg.hunterMode === 'both'
            ? `Попит + ${activeQuery}`
            : `${activeQuery} · ${activeRegion}`
      })`,
      lastError: aiWarning || '',
      lastKeyword: runBusiness ? activeQuery : 'Радар попиту',
      runsCount: cfg.runsCount + 1,
      totalFoundCount: cfg.totalFoundCount + newOnesOnly.length,
    };
    writeConfig(updatedCfg);

    return {
      ok: true,
      addedCount: newOnesOnly.length,
      foundCount: collectedLeads.length,
      sentToTelegram,
      aiWarning,
      status: getBotHunterStatus(),
    };
  } catch (err) {
    const msg = formatGeminiError(err);
    const updatedCfg: BotHunterConfig = {
      ...cfg,
      lastRunAt: nowIso(),
      nextRunAt: cfg.enabled ? computeNextRunIso(cfg.intervalMinutes) : '',
      lastStatus: 'Помилка запуску пошуку',
      lastError: msg,
      lastKeyword: activeQuery,
    };
    writeConfig(updatedCfg);

    return {
      ok: false,
      addedCount: 0,
      foundCount: 0,
      sentToTelegram: false,
      error: msg,
      status: getBotHunterStatus(),
    };
  } finally {
    cycleRunning = false;
  }
}

function parseTelegramCommandText(
  rawText: string,
  defaultRegion: string
): { type: 'help' } | { type: 'find'; query: string; region: string } | null {
  const text = rawText.trim();
  if (!text) return null;

  const lower = text.toLowerCase();
  if (lower === '/start' || lower === '/help' || lower === 'допомога') {
    return { type: 'help' };
  }

  let body = '';
  if (/^\/(?:find|search|clients|пошук)(?:@\w+)?\b/i.test(text)) {
    body = text.replace(/^\/(?:find|search|clients|пошук)(?:@\w+)?\s*/i, '').trim();
    if (!body) return { type: 'help' };
  } else if (/^(?:знайди|знайти|пошук|клієнти)\b/i.test(text)) {
    body = text
      .replace(/^(?:знайди|знайти|пошук|клієнти)\s+(?:клієнтів\s+)?(?:за\s+словом\s+)?/i, '')
      .trim();
    if (!body) return { type: 'help' };
  } else {
    return null;
  }

  if (body.includes('|')) {
    const [q, r] = body.split('|').map((s) => s.trim());
    if (q) return { type: 'find', query: q, region: r || defaultRegion };
  }
  if (body.includes(',')) {
    const parts = body.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const region = parts[parts.length - 1];
      const query = parts.slice(0, -1).join(', ');
      return { type: 'find', query, region };
    }
  }

  const words = body.split(/\s+/);
  if (words.length >= 2) {
    const lastWord = words[words.length - 1];
    if (/^[А-ЯІЇЄҐA-Z][а-яіїєґ'’a-z-]+$/.test(lastWord)) {
      return {
        type: 'find',
        query: words.slice(0, -1).join(' '),
        region: lastWord,
      };
    }
  }

  return { type: 'find', query: body, region: defaultRegion };
}

interface TelegramUpdateIncoming {
  message_id?: number;
  chat?: {
    id?: number | string;
    type?: string;
    title?: string;
    username?: string;
  };
  from?: {
    id?: number | string;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  text?: string;
  caption?: string;
  forward_origin?: {
    sender_user?: { first_name?: string; last_name?: string; username?: string };
    sender_user_name?: string;
    chat?: { title?: string; username?: string };
  };
  forward_from?: { first_name?: string; last_name?: string; username?: string };
  forward_sender_name?: string;
}

function buildTelegramMessageLink(
  chat: TelegramUpdateIncoming['chat'],
  messageId?: number
): string | undefined {
  if (!chat || !messageId) return undefined;
  if (chat.username) {
    return `https://t.me/${chat.username}/${messageId}`;
  }
  const idStr = chat.id !== undefined ? String(chat.id) : '';
  if (idStr.startsWith('-100')) {
    return `https://t.me/c/${idStr.slice(4)}/${messageId}`;
  }
  return undefined;
}

function captureDemandFromTelegramMessage(
  incoming: TelegramUpdateIncoming,
  cfg: BotHunterConfig
): BotHunterStoredLead | null {
  if (incoming.from?.is_bot) return null;
  const rawText = (incoming.text || incoming.caption || '').trim();
  if (!rawText) return null;

  const extraKw = parseKeywordQueue(cfg.demandKeywords);
  const match = matchNexoraDemand(rawText, extraKw);
  if (!match.matched) return null;

  // Prefer forwarded sender if admin forwarded a lead into owner chat
  const fwdUser = incoming.forward_origin?.sender_user || incoming.forward_from;
  const senderSource = fwdUser || incoming.from;
  const fullName = [senderSource?.first_name, senderSource?.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  const fwdSenderName =
    incoming.forward_origin?.sender_user_name || incoming.forward_sender_name || '';
  const username = senderSource?.username
    ? `@${senderSource.username}`
    : match.extractedContacts.usernames[0] || '';

  const chatLabel =
    incoming.forward_origin?.chat?.title ||
    incoming.chat?.title ||
    (incoming.chat?.type === 'private' ? 'Особистий чат Telegram' : 'Telegram-група');

  const displayName = username
    ? fullName
      ? `${fullName} (${username})`
      : username
    : fullName || fwdSenderName || `Запит із «${chatLabel}»`;

  const phone = match.extractedContacts.phones[0];
  const email = match.extractedContacts.emails[0];
  const msgLink = buildTelegramMessageLink(incoming.chat, incoming.message_id);
  const contactLink =
    username && username.startsWith('@') ? `https://t.me/${username.slice(1)}` : msgLink;

  const contactInfo =
    [phone, username || email, contactLink].filter(Boolean).join(' · ') ||
    `Повідомлення у «${chatLabel}»`;

  return {
    companyName: displayName,
    category: match.category,
    contactInfo,
    phone,
    messengerOrSocial: username || email || undefined,
    website: msgLink || match.extractedContacts.urls[0],
    address: chatLabel,
    publicSummary: rawText.slice(0, 360),
    detectedNeeds: `Шукає: ${match.matchedKeywords.join(', ')} (${match.intentSignals.join(', ')}). Чат: ${chatLabel}`,
    recommendedService: match.serviceName,
    matchedKeywords: [...match.matchedKeywords, ...match.intentSignals].slice(0, 6),
    estimatedAmountUah: match.estimatedAmountUah,
    priority: match.priority,
    id: `bh_tg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    queryUsed: match.matchedKeywords[0] || match.serviceName,
    regionUsed: chatLabel.slice(0, 60),
    foundAt: nowIso(),
    leadType: 'demand',
    sourceUrl: msgLink,
    sourceEngine: 'Telegram Радар',
  };
}

export async function pollTelegramBotCommands(): Promise<void> {
  if (pollingTelegram) return;
  if (Date.now() < tgPollNextAllowedAt) return;
  const cfg = readConfig();
  if (!cfg.listenTelegramCommands && !cfg.listenDemandChats) return;

  const tg = resolveTelegramConfig();
  if (!tg.token || !tg.chatId) return;

  pollingTelegram = true;
  try {
    const storedOffset = Number(getSetting(TG_OFFSET_KEY) || '0');
    const offsetParam = Number.isFinite(storedOffset) && storedOffset > 0 ? `&offset=${storedOffset}` : '';
    const res = await httpRequest(
      `https://api.telegram.org/bot${encodeURIComponent(tg.token)}/getUpdates?limit=25&timeout=0${offsetParam}`,
      {
        method: 'GET',
        timeoutMs: TG_POLL_TIMEOUT_MS,
        allowedHosts: ['api.telegram.org'],
        operation: 'telegram.poll_updates',
        suppressErrorLog: true,
      }
    );
    if (!res.ok) {
      if (res.status === 401 || res.status === 404 || res.status === 409) {
        recordTelegramPollFailure(`HTTP ${res.status}`, TG_POLL_MAX_BACKOFF_MS);
      } else {
        recordTelegramPollFailure(`HTTP ${res.status}`);
      }
      return;
    }
    const data = (await res.json()) as {
      ok?: boolean;
      result?: Array<{
        update_id: number;
        message?: TelegramUpdateIncoming;
        channel_post?: TelegramUpdateIncoming;
      }>;
    };
    recordTelegramPollSuccess();
    if (!data.ok || !Array.isArray(data.result) || data.result.length === 0) return;

    let maxUpdateId = storedOffset - 1;
    const seenSet = new Set(getSeenKeys());
    const newDemandLeads: BotHunterStoredLead[] = [];

    for (const upd of data.result) {
      if (upd.update_id > maxUpdateId) maxUpdateId = upd.update_id;
      const incoming = upd.message || upd.channel_post;
      if (!incoming) continue;

      const msgChatId = incoming.chat?.id !== undefined ? String(incoming.chat.id) : '';
      const text = (incoming.text || incoming.caption || '').trim();
      if (!msgChatId || !text) continue;

      // 1) Admin chat commands (/find, /search, /help)
      if (msgChatId === tg.chatId && cfg.listenTelegramCommands) {
        const parsed = parseTelegramCommandText(text, cfg.region);
        if (parsed) {
          if (parsed.type === 'help') {
            await sendTelegramMessage(
              [
                'NEXORA Пошук та Радар попиту активні.',
                'Команди швидкого пошуку:',
                '• /find стоматологія | Хмельницький',
                '• /find квіти, Львів',
                '• знайди автосервіс Київ',
                '',
                'Також бот автоматично слухає групи та переслані запити тих, хто шукає сайт, Telegram-бота, CRM або автоматизацію.',
              ].join('\n'),
              msgChatId
            );
            continue;
          }

          await sendTelegramMessage(
            `Шукаю клієнтів за запитом «${parsed.query}» (${parsed.region})...`,
            msgChatId
          );
          const result = await runBotHunterCycle('telegram', parsed.query, parsed.region);
          if (!result.ok) {
            await sendTelegramMessage(
              `Не вдалося знайти компанії за запитом «${parsed.query}»: ${result.error || 'помилка пошуку'}`,
              msgChatId
            );
          } else if (result.foundCount === 0) {
            await sendTelegramMessage(
              `За запитом «${parsed.query}» (${parsed.region}) компанії не знайдені. Спробуйте уточнити слово або місто.`,
              msgChatId
            );
          }
          continue;
        }
      }

      // 2) Live Demand Radar: listen to any chat/group where the bot is added (and forwarded/matching demand in admin chat)
      if (cfg.listenDemandChats) {
        const lead = captureDemandFromTelegramMessage(incoming, cfg);
        if (!lead) continue;

        const dedupeKey = `tg_radar::${lead.companyName.toLowerCase()}::${lead.publicSummary.slice(0, 60).toLowerCase()}`;
        if (seenSet.has(dedupeKey)) continue;
        seenSet.add(dedupeKey);
        newDemandLeads.push(lead);
      }
    }

    if (newDemandLeads.length > 0) {
      const existing = getBotHunterResults();
      saveBotHunterResults([...newDemandLeads, ...existing]);
      addSeenKeys(
        newDemandLeads.map(
          (l) => `tg_radar::${l.companyName.toLowerCase()}::${l.publicSummary.slice(0, 60).toLowerCase()}`
        )
      );

      const latestCfg = readConfig();
      writeConfig({
        ...latestCfg,
        lastRunAt: nowIso(),
        lastStatus: `Радар перехопив запит у Telegram (${newDemandLeads.length} нових)`,
        totalFoundCount: latestCfg.totalFoundCount + newDemandLeads.length,
      });

      if (cfg.notifyTelegram) {
        for (const lead of newDemandLeads) {
          const alertLines = [
            `Хтось шукає те, що ми виробляємо!`,
            `Контакт: ${lead.companyName}`,
            `Джерело: ${lead.address || 'Telegram'}`,
            `Підходяща послуга: ${lead.recommendedService} (~${lead.estimatedAmountUah} ₴)`,
            `Повідомлення: «${lead.publicSummary.slice(0, 260)}»`,
            `Зв'язок: ${lead.contactInfo}`,
          ];
          await sendTelegramMessage(alertLines.join('\n'), tg.chatId);
        }
      }
    }

    if (maxUpdateId >= storedOffset) {
      setSetting(TG_OFFSET_KEY, String(maxUpdateId + 1));
    }
  } catch (err) {
    recordTelegramPollFailure(err instanceof Error ? err.message : String(err));
  } finally {
    pollingTelegram = false;
  }
}

export function isBotHunterCycleDue(): boolean {
  const cfg = readConfig();
  if (!cfg.enabled || cycleRunning) return false;
  const now = Date.now();
  const due = cfg.nextRunAt ? Date.parse(cfg.nextRunAt) : 0;
  return !due || Number.isNaN(due) || now >= due;
}
