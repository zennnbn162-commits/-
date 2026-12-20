import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Layers,
  MessageSquare,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { apiRequest, formatDateTime, formatUah } from '../../lib/api';
import { buildContactSendLinks } from '../../lib/contactLinks';
import {
  addLeadInteraction,
  createContentItem,
  createInvoice,
  fetchAllServices,
  fetchInvoices,
  fetchLeads,
  updateLead,
} from '../../lib/firestoreStore';
import type { InvoiceItem, LeadItem, LeadStatus, ServiceItem } from '../../types';

export type ProjectAgentId = 'coordinator' | 'qualifier' | 'followup' | 'content';

interface AgentActionProposal {
  id: string;
  agentId: ProjectAgentId;
  actionType: 'lead_task' | 'followup_message' | 'proposal_draft' | 'content_draft';
  priority: 'Високий' | 'Середній' | 'Низький';
  title: string;
  rationale: string;
  leadId?: string;
  companyName?: string;
  contactInfo?: string;
  recommendedStatus?: string;
  reminderDays?: number;
  estimatedAmountUah?: number;
  platform?: string;
  draftText: string;
  hashtags?: string;
}

interface AgentRunResult {
  agentId: ProjectAgentId;
  summary: string;
  actions: AgentActionProposal[];
  generatedAt: string;
}

interface AgentHistoryEntry {
  id: string;
  agentId: ProjectAgentId;
  summary: string;
  actionsCount: number;
  generatedAt: string;
}

const STORAGE_KEY_ACTIONS = 'nexora_ai_agents_pending_v1';
const STORAGE_KEY_HISTORY = 'nexora_ai_agents_history_v1';

const AGENT_DEFS: Array<{
  id: ProjectAgentId;
  name: string;
  role: string;
  description: string;
  icon: typeof Layers;
}> = [
  {
    id: 'coordinator',
    name: 'Агент-координатор',
    role: 'Операційний огляд',
    description:
      'Розбирає всю воронку CRM, прострочені нагадування та рахунки і формує 3–5 головних дій на сьогодні.',
    icon: Layers,
  },
  {
    id: 'qualifier',
    name: 'Агент кваліфікації і КП',
    role: 'Нові ліди та пропозиції',
    description:
      'Бере нові заявки та імпортовані контакти, підбирає послугу з каталогу й готує чернетку КП або першого листа.',
    icon: UserCheck,
  },
  {
    id: 'followup',
    name: 'Агент follow-up',
    role: 'Контроль угод без відповіді',
    description:
      'Стежить за лідами у статусах «Контакт», «Переговори», «Пропозиція» та готує ввічливі тексти повторного дотику.',
    icon: MessageSquare,
  },
  {
    id: 'content',
    name: 'Контент-агент',
    role: 'Залучення клієнтів',
    description:
      'Підбирає 3 готові чернетки постів під реальні ніші ваших клієнтів у CRM для Telegram, Instagram і TikTok.',
    icon: Sparkles,
  },
];

const AGENT_LABELS: Record<ProjectAgentId, string> = {
  coordinator: 'Агент-координатор',
  qualifier: 'Агент кваліфікації і КП',
  followup: 'Агент follow-up',
  content: 'Контент-агент',
};

const ACTION_TYPE_LABELS: Record<AgentActionProposal['actionType'], string> = {
  lead_task: 'Задача по ліду',
  followup_message: 'Повідомлення клієнту',
  proposal_draft: 'Чернетка КП / рахунку',
  content_draft: 'Чернетка поста',
};

function todayKyivIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function addDaysIso(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface AgentsTeamViewProps {
  token: string;
  onNavigateTab: (tabId: string) => void;
  onOpenAiAgentForLead: (leadId: string) => void;
}

export function AgentsTeamView({
  token,
  onNavigateTab,
  onOpenAiAgentForLead,
}: AgentsTeamViewProps) {
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningAgent, setRunningAgent] = useState<ProjectAgentId | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [focusNote, setFocusNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [pendingActions, setPendingActions] = useState<AgentActionProposal[]>(() =>
    loadJson<AgentActionProposal[]>(STORAGE_KEY_ACTIONS, [])
  );
  const [history, setHistory] = useState<AgentHistoryEntry[]>(() =>
    loadJson<AgentHistoryEntry[]>(STORAGE_KEY_HISTORY, [])
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ACTIONS, JSON.stringify(pendingActions.slice(0, 40)));
    } catch {
      // Ignore quota errors
    }
  }, [pendingActions]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(history.slice(0, 20)));
    } catch {
      // Ignore quota errors
    }
  }, [history]);

  async function refreshProjectData() {
    setLoading(true);
    setError(null);
    try {
      const [leadsList, invoicesList, servicesList] = await Promise.all([
        fetchLeads(),
        fetchInvoices(),
        fetchAllServices(),
      ]);
      setLeads(leadsList);
      setInvoices(invoicesList);
      setServices(servicesList.filter((s) => s.is_active === 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося завантажити дані проєкту.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshProjectData();
  }, [token]);

  const metrics = useMemo(() => {
    const today = todayKyivIso();
    const newLeads = leads.filter((l) => l.status === 'Новий').length;
    const followupLeads = leads.filter((l) =>
      ['Контакт', 'Переговори', 'Пропозиція'].includes(l.status)
    ).length;
    const overdueLeads = leads.filter(
      (l) => l.reminder_at && l.reminder_at < today && l.status !== 'Оплата'
    ).length;
    const unpaidInvoices = invoices.filter((i) => i.status !== 'Оплачено').length;
    const pipelineUah = leads
      .filter((l) => l.status !== 'Оплата')
      .reduce((sum, l) => sum + (Number(l.potential_amount) || 0), 0);
    return {
      totalLeads: leads.length,
      newLeads,
      followupLeads,
      overdueLeads,
      unpaidInvoices,
      pipelineUah,
    };
  }, [leads, invoices]);

  function getAgentQueueCount(agentId: ProjectAgentId): string {
    if (agentId === 'coordinator') return `${metrics.totalLeads} лідів · ${metrics.overdueLeads} прострочено`;
    if (agentId === 'qualifier') return `${metrics.newLeads} нових лідів`;
    if (agentId === 'followup') return `${metrics.followupLeads} у роботі`;
    return `${services.length} послуг у каталозі`;
  }

  function getLastRunForAgent(agentId: ProjectAgentId): string | null {
    const found = history.find((h) => h.agentId === agentId);
    return found ? formatDateTime(found.generatedAt) : null;
  }

  async function handleRunAgent(agentId: ProjectAgentId) {
    setRunningAgent(agentId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<AgentRunResult>('/api/ai/agents/run', {
        method: 'POST',
        token,
        body: {
          agentId,
          focusNote: focusNote.trim() || undefined,
          leads: leads.slice(0, 40).map((l) => ({
            id: l.id,
            company_name: l.company_name,
            contact_name: l.contact_name,
            contact_info: l.contact_info,
            category: l.category,
            status: l.status,
            potential_amount: l.potential_amount,
            needs: l.needs,
            next_action: l.next_action,
            reminder_at: l.reminder_at,
            updated_at: l.updated_at,
          })),
          invoices: invoices.slice(0, 30).map((inv) => ({
            invoice_number: inv.invoice_number,
            company_name: inv.company_name || '',
            title: inv.title,
            total_amount: inv.total_amount,
            status: inv.status,
          })),
          services: services.slice(0, 20).map((s) => ({
            name: s.name,
            price_uah: s.price_uah,
            billing_type: s.billing_type,
            timeline: s.timeline || '',
          })),
        },
      });

      const incoming = Array.isArray(res.actions) ? res.actions : [];
      setPendingActions((prev) => [...incoming, ...prev]);
      setHistory((prev) => [
        {
          id: `run_${agentId}_${Date.now()}`,
          agentId,
          summary: res.summary,
          actionsCount: incoming.length,
          generatedAt: res.generatedAt || new Date().toISOString(),
        },
        ...prev,
      ]);
      setNotice(
        `${AGENT_LABELS[agentId]} завершив аналіз: підготовлено дій — ${incoming.length}. Перевірте та підтвердіть потрібні нижче.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося запустити агента.');
    } finally {
      setRunningAgent(null);
    }
  }

  function updateActionDraft(actionId: string, nextText: string) {
    setPendingActions((prev) =>
      prev.map((a) => (a.id === actionId ? { ...a, draftText: nextText } : a))
    );
  }

  function dismissAction(actionId: string) {
    setPendingActions((prev) => prev.filter((a) => a.id !== actionId));
  }

  async function handleApproveAction(action: AgentActionProposal) {
    setBusyActionId(action.id);
    setError(null);
    setNotice(null);
    try {
      if (action.actionType === 'content_draft') {
        await createContentItem({
          title: action.title,
          topic: action.rationale || action.title,
          platform: action.platform || 'Telegram',
          content_type: 'Пост',
          body: action.draftText || action.title,
          hashtags: action.hashtags || '',
        });
        setNotice(`Чернетку поста «${action.title}» збережено в AI Content Studio.`);
      } else if (action.actionType === 'proposal_draft') {
        if (!action.leadId) {
          throw new Error('Для створення КП не вказано клієнта з CRM.');
        }
        await createInvoice({
          leadId: action.leadId,
          title: action.title,
          totalAmount: action.estimatedAmountUah || 14000,
          aiProposalText: action.draftText,
          idempotencyKey: `agent_${action.id}`,
        });
        await addLeadInteraction(action.leadId, {
          author: AGENT_LABELS[action.agentId],
          channel: 'CRM',
          message: `Підготовлено чернетку КП: ${action.title}`,
        });
        const patch: Parameters<typeof updateLead>[1] = {
          next_action: `Перевірити та надіслати КП: ${action.title}`.slice(0, 240),
          reminder_at: addDaysIso(action.reminderDays ?? 1),
        };
        if (action.recommendedStatus) {
          patch.status = action.recommendedStatus as LeadStatus;
        }
        await updateLead(action.leadId, patch);
        await refreshProjectData();
        setNotice(`Чернетку КП «${action.title}» створено в CRM для ${action.companyName || 'клієнта'}.`);
      } else {
        if (!action.leadId) {
          throw new Error('Ця дія не прив’язана до конкретної картки клієнта в CRM.');
        }
        const patch: Parameters<typeof updateLead>[1] = {
          next_action: action.title.slice(0, 240),
          reminder_at: addDaysIso(action.reminderDays ?? 1),
        };
        if (action.recommendedStatus) {
          patch.status = action.recommendedStatus as LeadStatus;
        }
        await updateLead(action.leadId, patch);
        await addLeadInteraction(action.leadId, {
          author: AGENT_LABELS[action.agentId],
          channel: action.actionType === 'followup_message' ? 'Telegram' : 'CRM',
          message: action.draftText || action.title,
        });
        await refreshProjectData();
        setNotice(
          `Дію для ${action.companyName || 'клієнта'} застосовано в CRM (нагадування: ${addDaysIso(
            action.reminderDays ?? 1
          )}).`
        );
      }
      dismissAction(action.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося застосувати дію.');
    } finally {
      setBusyActionId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            AI-агенти управління проєктом
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Агенти аналізують реальну базу CRM, рахунки та каталог послуг і готують конкретні дії — усі зміни застосовуються лише після вашого підтвердження.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={refreshProjectData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Оновити дані
          </button>
          <button
            type="button"
            disabled={runningAgent !== null || loading}
            onClick={() => handleRunAgent('coordinator')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {runningAgent === 'coordinator' ? 'Аналізуємо...' : 'Запустити координатора'}
          </button>
        </div>
      </div>

      {/* Live Snapshot Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Всього лідів</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.totalLeads}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Нові заявки</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.newLeads}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Прострочено</div>
          <div
            className={`mt-1 text-xl font-bold font-mono tabular-nums ${
              metrics.overdueLeads > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {metrics.overdueLeads}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Неоплачені КП</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.unpaidInvoices}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Потенціал воронки</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatUah(metrics.pipelineUah)}
          </div>
        </div>
      </div>

      {/* Optional instruction for agents */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <input
          type="text"
          value={focusNote}
          onChange={(e) => setFocusNote(e.target.value)}
          placeholder="Вказівка для агента (необов’язково), наприклад: сфокусуйся на салонах краси або чеках від 15 000 ₴..."
          className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
        />
      </div>

      {error && (
        <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4 Agents Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {AGENT_DEFS.map((agent) => {
          const Icon = agent.icon;
          const isRunning = runningAgent === agent.id;
          const lastRun = getLastRunForAgent(agent.id);
          return (
            <section
              key={agent.id}
              className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                    <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                      {agent.name}
                    </h2>
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                    {agent.role}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {agent.description}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {getAgentQueueCount(agent.id)}
                  {lastRun ? ` · Останній запуск: ${lastRun}` : ' · Ще не запускався'}
                </div>
                <button
                  type="button"
                  disabled={runningAgent !== null || loading}
                  onClick={() => handleRunAgent(agent.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  {isRunning ? 'Працює...' : 'Запустити'}
                </button>
              </div>
            </section>
          );
        })}
      </div>

      {/* Pending Approvals Queue */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Черга рішень на підтвердження
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Очікують рішення: {pendingActions.length}
            </p>
          </div>
          {pendingActions.length > 0 && (
            <button
              type="button"
              onClick={() => setPendingActions([])}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-red-500 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Очистити чергу
            </button>
          )}
        </div>

        {pendingActions.length === 0 ? (
          <div className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] text-center text-sm text-slate-500 dark:text-slate-400">
            Наразі немає запропонованих дій. Запустіть будь-якого агента вище — тут з’являться готові задачі, чернетки КП, повідомлення та пости.
          </div>
        ) : (
          <div className="space-y-3">
            {pendingActions.map((action) => {
              const sendLinks =
                action.contactInfo && action.draftText
                  ? buildContactSendLinks(
                      action.contactInfo,
                      action.draftText,
                      `${action.title} — NEXORA DIGITAL LAB`
                    )
                  : null;
              const isBusy = busyActionId === action.id;

              return (
                <article
                  key={action.id}
                  className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {AGENT_LABELS[action.agentId]} · {ACTION_TYPE_LABELS[action.actionType]} ·{' '}
                        <span
                          className={
                            action.priority === 'Високий'
                              ? 'font-semibold text-red-600 dark:text-red-400'
                              : action.priority === 'Середній'
                                ? 'font-semibold text-amber-600 dark:text-amber-400'
                                : 'text-slate-600 dark:text-slate-300'
                          }
                        >
                          Пріоритет: {action.priority}
                        </span>
                        {action.companyName ? ` · ${action.companyName}` : ''}
                        {action.platform ? ` · ${action.platform}` : ''}
                        {action.estimatedAmountUah ? ` · ${formatUah(action.estimatedAmountUah)}` : ''}
                      </div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        {action.title}
                      </h3>
                      {action.rationale && (
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          {action.rationale}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => dismissAction(action.id)}
                      title="Відхилити пропозицію"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 self-end sm:self-start cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <textarea
                    rows={action.actionType === 'content_draft' ? 5 : 3}
                    value={action.draftText}
                    onChange={(e) => updateActionDraft(action.id, e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white leading-relaxed"
                  />

                  {action.hashtags && (
                    <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {action.hashtags}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(action.draftText);
                          setCopiedId(action.id);
                          setTimeout(() => setCopiedId((c) => (c === action.id ? null : c)), 1600);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {copiedId === action.id ? 'Скопійовано' : 'Копіювати'}
                      </button>

                      {sendLinks?.tgHref && (
                        <a
                          href={sendLinks.tgHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-xs font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Telegram
                        </a>
                      )}
                      {sendLinks?.waHref && (
                        <a
                          href={sendLinks.waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          WhatsApp
                        </a>
                      )}
                      {sendLinks?.smsHref && (
                        <a
                          href={sendLinks.smsHref}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          SMS
                        </a>
                      )}
                      {sendLinks?.mailHref && (
                        <a
                          href={sendLinks.mailHref}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Email
                        </a>
                      )}
                      {action.leadId && (
                        <button
                          type="button"
                          onClick={() => onOpenAiAgentForLead(action.leadId!)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer"
                        >
                          <FileText className="w-3 h-3" />
                          Відкрити КП
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => dismissAction(action.id)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Відхилити
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleApproveAction(action)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {isBusy
                          ? 'Зберігаємо...'
                          : action.actionType === 'content_draft'
                            ? 'Зберегти в Content Studio'
                            : action.actionType === 'proposal_draft'
                              ? 'Створити КП у CRM'
                              : 'Застосувати в CRM'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Run History */}
      <section className="space-y-3 pt-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-400" />
            Історія запусків агентів
          </h2>
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => onNavigateTab('crm')}
              className="text-cyan-600 dark:text-cyan-400 hover:underline font-medium cursor-pointer"
            >
              Відкрити CRM
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('content')}
              className="text-cyan-600 dark:text-cyan-400 hover:underline font-medium cursor-pointer"
            >
              Відкрити Content Studio
            </button>
          </div>
        </div>

        {history.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Історія запусків з’явиться після першого запуску агента.
          </p>
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] divide-y divide-slate-100 dark:divide-slate-800">
            {history.slice(0, 8).map((entry) => (
              <div key={entry.id} className="p-4 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {AGENT_LABELS[entry.agentId]}
                  </span>
                  <span>
                    Дій підготовлено: {entry.actionsCount} · {formatDateTime(entry.generatedAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {entry.summary}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
