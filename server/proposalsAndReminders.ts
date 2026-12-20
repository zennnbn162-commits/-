import { sendTelegramMessage } from './integrations.ts';
import { nowIso, stateStore } from './stateStore.ts';

const SETTING_PROPOSAL_EVENTS = 'crm_proposal_events_json';
const SETTING_REMINDER_CONFIG = 'crm_daily_reminder_config_json';
const SETTING_REMINDER_SNAPSHOT = 'crm_daily_reminder_snapshot_json';

export const SHARE_TOKEN_REGEX = /^[a-zA-Z0-9_-]{32,64}$/;

export interface ProposalActivityState {
  token: string;
  invoiceId: string;
  invoiceNumber: string;
  clientCompany: string;
  totalAmount: number;
  viewedCount: number;
  firstViewedAt: string;
  lastViewedAt: string;
  accepted: boolean;
  acceptedAt: string;
  acceptedByName: string;
  acceptedContact: string;
  acceptedComment: string;
}

export interface LeadReminderSnapshotItem {
  id: string;
  companyName: string;
  contactInfo: string;
  status: string;
  potentialAmount: number;
  nextAction: string;
  reminderAt: string; // YYYY-MM-DD
  updatedAt: string; // ISO
}

export interface DailyReminderConfig {
  enabled: boolean;
  sendTimeKyiv: string; // HH:MM (24h, Europe/Kyiv)
  includeStaleProposals: boolean;
  staleProposalDays: number;
  lastSentDateKyiv: string; // YYYY-MM-DD
  lastSentAt: string;
  lastStatus: string;
}

export interface DailyReminderSummary {
  config: DailyReminderConfig;
  syncedAt: string;
  totalTrackedLeads: number;
  todayCount: number;
  overdueCount: number;
  staleProposalsCount: number;
  todayKyiv: string;
  nowTimeKyiv: string;
}

const DEFAULT_REMINDER_CONFIG: DailyReminderConfig = {
  enabled: true,
  sendTimeKyiv: '09:00',
  includeStaleProposals: true,
  staleProposalDays: 3,
  lastSentDateKyiv: '',
  lastSentAt: '',
  lastStatus: '',
};

function sanitizeStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getKyivDateParts(now: Date = new Date()): {
  dateStr: string;
  timeStr: string;
  minutesSinceMidnight: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  let hourNum = Number(pick('hour'));
  if (hourNum === 24) hourNum = 0;
  const minNum = Number(pick('minute'));
  const hh = String(hourNum).padStart(2, '0');
  const mm = String(minNum).padStart(2, '0');
  return {
    dateStr: `${year}-${month}-${day}`,
    timeStr: `${hh}:${mm}`,
    minutesSinceMidnight: hourNum * 60 + minNum,
  };
}

function parseTimeToMinutes(hhmm: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function formatUahServer(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${safe.toLocaleString('uk-UA')} ₴`;
}

// --- Proposal View / Acceptance Events ---

function readProposalEventsMap(): Record<string, ProposalActivityState> {
  return safeJsonParse<Record<string, ProposalActivityState>>(
    stateStore.getSetting(SETTING_PROPOSAL_EVENTS),
    {}
  );
}

async function writeProposalEventsMap(map: Record<string, ProposalActivityState>): Promise<void> {
  const entries = Object.entries(map);
  if (entries.length > 300) {
    entries.sort((a, b) => (b[1].lastViewedAt || '').localeCompare(a[1].lastViewedAt || ''));
    map = Object.fromEntries(entries.slice(0, 300));
  }
  await stateStore.setSettingAsync(SETTING_PROPOSAL_EVENTS, JSON.stringify(map));
  await stateStore.flushPendingWrites();
}

export function getProposalEventsSnapshot(): Record<string, ProposalActivityState> {
  return readProposalEventsMap();
}

export async function recordPublicProposalEvent(input: {
  token: string;
  event: 'viewed' | 'accepted';
  invoiceId?: string;
  invoiceNumber?: string;
  clientCompany?: string;
  totalAmount?: number;
  acceptedByName?: string;
  acceptedContact?: string;
  acceptedComment?: string;
}): Promise<{ ok: boolean; state: ProposalActivityState; telegramSent: boolean }> {
  const map = readProposalEventsMap();
  const now = nowIso();
  const existing = map[input.token];

  const invoiceId = sanitizeStr(input.invoiceId || existing?.invoiceId, 128);
  const invoiceNumber = sanitizeStr(input.invoiceNumber || existing?.invoiceNumber, 64) || 'КП';
  const clientCompany = sanitizeStr(input.clientCompany || existing?.clientCompany, 160) || 'Клієнт';
  const totalAmount = Math.max(
    0,
    Math.min(100_000_000, Math.round(Number(input.totalAmount ?? existing?.totalAmount ?? 0) || 0))
  );

  const nextState: ProposalActivityState = {
    token: input.token,
    invoiceId,
    invoiceNumber,
    clientCompany,
    totalAmount,
    viewedCount: existing?.viewedCount || 0,
    firstViewedAt: existing?.firstViewedAt || '',
    lastViewedAt: existing?.lastViewedAt || '',
    accepted: existing?.accepted || false,
    acceptedAt: existing?.acceptedAt || '',
    acceptedByName: existing?.acceptedByName || '',
    acceptedContact: existing?.acceptedContact || '',
    acceptedComment: existing?.acceptedComment || '',
  };

  let shouldNotify = false;
  let telegramText = '';

  if (input.event === 'viewed') {
    const isFirstView = nextState.viewedCount === 0;
    const prevMs = nextState.lastViewedAt ? Date.parse(nextState.lastViewedAt) : 0;
    const cooldownPassed = !prevMs || Date.now() - prevMs > 30 * 60_000;

    nextState.viewedCount += 1;
    if (!nextState.firstViewedAt) nextState.firstViewedAt = now;
    nextState.lastViewedAt = now;

    if (isFirstView || cooldownPassed) {
      shouldNotify = true;
      telegramText = [
        'NEXORA CRM — Клієнт відкрив пропозицію',
        `Документ: ${invoiceNumber}`,
        `Компанія: ${clientCompany}`,
        totalAmount > 0 ? `Сума: ${formatUahServer(totalAmount)}` : '',
        `Перегляд №${nextState.viewedCount}`,
      ]
        .filter(Boolean)
        .join('\n');
    }
  } else if (input.event === 'accepted') {
    const alreadyAccepted = nextState.accepted;
    nextState.accepted = true;
    if (!nextState.acceptedAt) nextState.acceptedAt = now;
    nextState.acceptedByName =
      sanitizeStr(input.acceptedByName, 120) || nextState.acceptedByName || clientCompany;
    nextState.acceptedContact =
      sanitizeStr(input.acceptedContact, 180) || nextState.acceptedContact;
    nextState.acceptedComment =
      sanitizeStr(input.acceptedComment, 600) || nextState.acceptedComment;

    if (!alreadyAccepted) {
      shouldNotify = true;
      telegramText = [
        'NEXORA CRM — КЛІЄНТ ПІДТВЕРДИВ КП!',
        `Документ: ${invoiceNumber}`,
        `Компанія: ${clientCompany}`,
        totalAmount > 0 ? `Сума: ${formatUahServer(totalAmount)}` : '',
        `Підтвердив: ${nextState.acceptedByName}`,
        nextState.acceptedContact ? `Контакт: ${nextState.acceptedContact}` : '',
        nextState.acceptedComment ? `Коментар: ${nextState.acceptedComment}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
  }

  map[input.token] = nextState;
  await writeProposalEventsMap(map);

  let telegramSent = false;
  if (shouldNotify && telegramText) {
    try {
      const tgRes = await sendTelegramMessage(telegramText);
      telegramSent = tgRes.sent;
    } catch {
      telegramSent = false;
    }
  }

  return { ok: true, state: nextState, telegramSent };
}

export async function removeProposalEventByToken(token: string): Promise<void> {
  const map = readProposalEventsMap();
  if (map[token]) {
    delete map[token];
    await writeProposalEventsMap(map);
  }
}

// --- Daily Telegram Lead Reminders & Digest ---

export function getDailyReminderConfig(): DailyReminderConfig {
  const saved = safeJsonParse<Partial<DailyReminderConfig>>(
    stateStore.getSetting(SETTING_REMINDER_CONFIG),
    {}
  );
  return {
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : DEFAULT_REMINDER_CONFIG.enabled,
    sendTimeKyiv:
      typeof saved.sendTimeKyiv === 'string' && parseTimeToMinutes(saved.sendTimeKyiv) !== null
        ? saved.sendTimeKyiv
        : DEFAULT_REMINDER_CONFIG.sendTimeKyiv,
    includeStaleProposals:
      typeof saved.includeStaleProposals === 'boolean'
        ? saved.includeStaleProposals
        : DEFAULT_REMINDER_CONFIG.includeStaleProposals,
    staleProposalDays:
      typeof saved.staleProposalDays === 'number' &&
      saved.staleProposalDays >= 1 &&
      saved.staleProposalDays <= 30
        ? Math.round(saved.staleProposalDays)
        : DEFAULT_REMINDER_CONFIG.staleProposalDays,
    lastSentDateKyiv: typeof saved.lastSentDateKyiv === 'string' ? saved.lastSentDateKyiv : '',
    lastSentAt: typeof saved.lastSentAt === 'string' ? saved.lastSentAt : '',
    lastStatus: typeof saved.lastStatus === 'string' ? saved.lastStatus : '',
  };
}

export async function updateDailyReminderConfig(
  patch: Partial<{
    enabled: boolean;
    sendTimeKyiv: string;
    includeStaleProposals: boolean;
    staleProposalDays: number;
  }>
): Promise<DailyReminderConfig> {
  const current = getDailyReminderConfig();
  const next: DailyReminderConfig = { ...current };

  if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
  if (typeof patch.sendTimeKyiv === 'string') {
    if (parseTimeToMinutes(patch.sendTimeKyiv) === null) {
      throw new Error('Вкажіть час у форматі ГГ:ХХ (наприклад, 09:00).');
    }
    next.sendTimeKyiv = patch.sendTimeKyiv.trim();
  }
  if (typeof patch.includeStaleProposals === 'boolean') {
    next.includeStaleProposals = patch.includeStaleProposals;
  }
  if (patch.staleProposalDays !== undefined) {
    const days = Math.round(Number(patch.staleProposalDays));
    if (!Number.isFinite(days) || days < 1 || days > 30) {
      throw new Error('Кількість днів без руху має бути від 1 до 30.');
    }
    next.staleProposalDays = days;
  }

  await stateStore.setSettingAsync(SETTING_REMINDER_CONFIG, JSON.stringify(next));
  await stateStore.flushPendingWrites();
  return next;
}

interface StoredReminderSnapshot {
  syncedAt: string;
  leads: LeadReminderSnapshotItem[];
}

function readReminderSnapshot(): StoredReminderSnapshot {
  return safeJsonParse<StoredReminderSnapshot>(
    stateStore.getSetting(SETTING_REMINDER_SNAPSHOT),
    { syncedAt: '', leads: [] }
  );
}

export async function syncLeadsForDailyReminders(rawLeads: unknown[]): Promise<DailyReminderSummary> {
  const sanitized: LeadReminderSnapshotItem[] = [];
  for (const item of rawLeads.slice(0, 250)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = sanitizeStr(rec.id, 128);
    const companyName = sanitizeStr(rec.companyName, 160);
    if (!id || !companyName) continue;
    const reminderAtRaw = sanitizeStr(rec.reminderAt, 40);
    const reminderDateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(reminderAtRaw);
    sanitized.push({
      id,
      companyName,
      contactInfo: sanitizeStr(rec.contactInfo, 180),
      status: sanitizeStr(rec.status, 40),
      potentialAmount: Math.max(
        0,
        Math.min(100_000_000, Math.round(Number(rec.potentialAmount) || 0))
      ),
      nextAction: sanitizeStr(rec.nextAction, 200),
      reminderAt: reminderDateMatch ? reminderDateMatch[1] : '',
      updatedAt: sanitizeStr(rec.updatedAt, 40),
    });
  }

  await stateStore.setSettingAsync(
    SETTING_REMINDER_SNAPSHOT,
    JSON.stringify({ syncedAt: nowIso(), leads: sanitized })
  );
  await stateStore.flushPendingWrites();
  return getDailyReminderSummary();
}

export function computeReminderBuckets(
  leads: LeadReminderSnapshotItem[],
  config: DailyReminderConfig,
  now: Date = new Date()
): {
  todayDate: string;
  overdue: LeadReminderSnapshotItem[];
  today: LeadReminderSnapshotItem[];
  staleProposals: LeadReminderSnapshotItem[];
  activeDealsCount: number;
  pipelineAmount: number;
} {
  const { dateStr: todayDate } = getKyivDateParts(now);
  const openLeads = leads.filter((l) => l.status !== 'Оплата');

  const overdue = openLeads
    .filter((l) => l.reminderAt && l.reminderAt < todayDate)
    .sort((a, b) => a.reminderAt.localeCompare(b.reminderAt));
  const today = openLeads.filter((l) => l.reminderAt && l.reminderAt === todayDate);

  const staleThresholdMs = config.staleProposalDays * 86_400_000;
  const staleProposals = config.includeStaleProposals
    ? openLeads.filter((l) => {
        if (l.status !== 'Пропозиція') return false;
        if (l.reminderAt && l.reminderAt <= todayDate) return false;
        const updatedMs = l.updatedAt ? Date.parse(l.updatedAt) : NaN;
        return Number.isFinite(updatedMs) && now.getTime() - updatedMs >= staleThresholdMs;
      })
    : [];

  const activeDealsCount = openLeads.length;
  const pipelineAmount = openLeads.reduce((sum, l) => sum + (l.potentialAmount || 0), 0);

  return {
    todayDate,
    overdue,
    today,
    staleProposals,
    activeDealsCount,
    pipelineAmount,
  };
}

export function getDailyReminderSummary(now: Date = new Date()): DailyReminderSummary {
  const config = getDailyReminderConfig();
  const snap = readReminderSnapshot();
  const kyiv = getKyivDateParts(now);
  const buckets = computeReminderBuckets(snap.leads, config, now);

  return {
    config,
    syncedAt: snap.syncedAt,
    totalTrackedLeads: snap.leads.length,
    todayCount: buckets.today.length,
    overdueCount: buckets.overdue.length,
    staleProposalsCount: buckets.staleProposals.length,
    todayKyiv: kyiv.dateStr,
    nowTimeKyiv: kyiv.timeStr,
  };
}

export function isDailyReminderDue(now: Date = new Date()): boolean {
  const config = getDailyReminderConfig();
  if (!config.enabled) return false;
  const kyiv = getKyivDateParts(now);
  if (config.lastSentDateKyiv === kyiv.dateStr) return false;
  const targetMinutes = parseTimeToMinutes(config.sendTimeKyiv);
  if (targetMinutes === null) return false;
  return kyiv.minutesSinceMidnight >= targetMinutes;
}

export function buildDailyReminderDigestText(
  leads: LeadReminderSnapshotItem[],
  config: DailyReminderConfig,
  now: Date = new Date(),
  isManual = false
): string {
  const buckets = computeReminderBuckets(leads, config, now);
  const lines: string[] = [
    isManual
      ? `NEXORA CRM — Звіт по лідах (${buckets.todayDate}, вручну)`
      : `NEXORA CRM — Ранкові нагадування (${buckets.todayDate})`,
    `Активних угод: ${buckets.activeDealsCount} · Потенціал: ${formatUahServer(buckets.pipelineAmount)}`,
  ];

  if (buckets.overdue.length > 0) {
    lines.push('', `Прострочені follow-up (${buckets.overdue.length}):`);
    for (const l of buckets.overdue.slice(0, 8)) {
      lines.push(
        `• ${l.companyName} (до ${l.reminderAt}) — ${l.nextAction || 'зв’язатися'}${l.contactInfo ? ` · ${l.contactInfo}` : ''}`
      );
    }
  }

  if (buckets.today.length > 0) {
    lines.push('', `Заплановано на сьогодні (${buckets.today.length}):`);
    for (const l of buckets.today.slice(0, 8)) {
      lines.push(
        `• ${l.companyName} — ${l.nextAction || 'уточнити статус'}${l.contactInfo ? ` · ${l.contactInfo}` : ''}`
      );
    }
  }

  if (buckets.staleProposals.length > 0) {
    lines.push(
      '',
      `КП без відповіді ${config.staleProposalDays}+ дн. (${buckets.staleProposals.length}):`
    );
    for (const l of buckets.staleProposals.slice(0, 6)) {
      lines.push(
        `• ${l.companyName} (${formatUahServer(l.potentialAmount)})${l.contactInfo ? ` · ${l.contactInfo}` : ''}`
      );
    }
  }

  if (
    buckets.overdue.length === 0 &&
    buckets.today.length === 0 &&
    buckets.staleProposals.length === 0
  ) {
    lines.push('', 'На сьогодні термінових або прострочених нагадувань немає.');
  }

  return lines.join('\n').slice(0, 3800);
}

export async function sendDailyReminderDigest(
  trigger: 'schedule' | 'manual'
): Promise<{ sent: boolean; reason?: string; summary: DailyReminderSummary }> {
  const config = getDailyReminderConfig();
  const snap = readReminderSnapshot();
  const kyiv = getKyivDateParts();

  if (trigger === 'schedule' && (!config.enabled || config.lastSentDateKyiv === kyiv.dateStr)) {
    return { sent: false, reason: 'already_sent_or_disabled', summary: getDailyReminderSummary() };
  }

  const buckets = computeReminderBuckets(snap.leads, config);
  // Skip empty automatic messages only if user has zero leads synced
  if (trigger === 'schedule' && snap.leads.length === 0) {
    return { sent: false, reason: 'no_leads_synced', summary: getDailyReminderSummary() };
  }

  const text = buildDailyReminderDigestText(snap.leads, config, new Date(), trigger === 'manual');
  const tgRes = await sendTelegramMessage(text);

  const nextConfig: DailyReminderConfig = {
    ...config,
    lastSentAt: nowIso(),
    lastStatus: tgRes.sent
      ? `Надіслано (${buckets.overdue.length} простр., ${buckets.today.length} сьог., ${buckets.staleProposals.length} КП)`
      : `Не надіслано: ${tgRes.reason || 'перевірте Telegram Bot'}`,
    ...(tgRes.sent && trigger === 'schedule' ? { lastSentDateKyiv: kyiv.dateStr } : {}),
  };

  await stateStore.setSettingAsync(SETTING_REMINDER_CONFIG, JSON.stringify(nextConfig));
  await stateStore.flushPendingWrites();

  return {
    sent: tgRes.sent,
    ...(tgRes.reason ? { reason: tgRes.reason } : {}),
    summary: getDailyReminderSummary(),
  };
}
