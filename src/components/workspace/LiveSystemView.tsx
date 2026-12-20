import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  CircleDashed,
  Database,
  ExternalLink,
  FileText,
  Globe,
  Megaphone,
  Pause,
  Play,
  RefreshCw,
  Search,
  Server,
  Share2,
  Sparkles,
  Timer,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import {
  fetchAdCampaigns,
  fetchAdminPublicProposals,
  fetchAllServices,
  fetchAutomation,
  fetchBotCraftBots,
  fetchContentItems,
  fetchInvoices,
  fetchLeads,
} from '../../lib/firestoreStore';
import {
  LEAD_STATUSES,
  type AdCampaign,
  type AutomationRule,
  type BotCraftBot,
  type ContentItem,
  type InvoiceItem,
  type LeadItem,
  type PublicProposalItem,
  type ServiceItem,
} from '../../types';

type NodeStatus = 'ok' | 'warn' | 'error' | 'idle';

interface SystemNode {
  id: string;
  label: string;
  group: 'entry' | 'core' | 'channel' | 'automation';
  status: NodeStatus;
  metric: string;
  detail: string;
  latencyMs?: number;
  lastEventAt?: string;
  problem?: string;
  howToFix?: string;
  targetTab?: string;
}

interface SystemEdge {
  id: string;
  from: string;
  to: string;
  status: NodeStatus;
  label?: string;
}

interface RecentIssue {
  ts: string;
  level: 'warn' | 'error' | 'info' | 'debug';
  scope: string;
  method?: string;
  path?: string;
  message: string;
  howToFix: string;
}

interface WorkerJobRecord {
  id?: string;
  type: string;
  status: string;
  createdAt?: string;
  finishedAt?: string;
  error?: string;
  attempts?: number;
}

interface LiveHealthResponse {
  checkedAt: string;
  uptimeSec: number;
  memoryRssMb: number;
  backend: string;
  nodes: SystemNode[];
  edges: SystemEdge[];
  recentIssues: RecentIssue[];
  recentJobs: WorkerJobRecord[];
}

interface CrmSnapshot {
  ok: boolean;
  latencyMs: number;
  checkedAt: string;
  error?: string;
  leads: LeadItem[];
  invoices: InvoiceItem[];
  services: ServiceItem[];
  bots: BotCraftBot[];
  content: ContentItem[];
  campaigns: AdCampaign[];
  rules: AutomationRule[];
  proposals: PublicProposalItem[];
}

interface LiveSystemViewProps {
  token: string;
  onNavigateTab: (tabId: string) => void;
}

const NODE_POSITIONS: Record<string, { x: number; y: number }> = {
  // Col 1: Entry & Database
  public_site: { x: 24, y: 40 },
  api_server: { x: 24, y: 196 },
  firestore: { x: 24, y: 352 },
  // Col 2: Core
  workers: { x: 296, y: 120 },
  gemini: { x: 296, y: 300 },
  // Col 3: Automation
  reminders: { x: 568, y: 40 },
  billboard: { x: 568, y: 196 },
  hunter: { x: 568, y: 352 },
  // Col 4: Channels
  telegram: { x: 840, y: 20 },
  instagram: { x: 840, y: 144 },
  tiktok: { x: 840, y: 268 },
  proposals: { x: 840, y: 392 },
};

const NODE_WIDTH = 216;
const NODE_HEIGHT = 96;
const CANVAS_WIDTH = 1080;
const CANVAS_HEIGHT = 516;

const STATUS_META: Record<
  NodeStatus,
  {
    label: string;
    border: string;
    badgeText: string;
    dot: string;
    stroke: string;
    panelBg: string;
  }
> = {
  ok: {
    label: 'Працює',
    border: 'border-emerald-300 dark:border-emerald-500/40',
    badgeText: 'text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-500',
    stroke: '#10b981',
    panelBg: 'bg-emerald-50/70 dark:bg-emerald-950/20',
  },
  warn: {
    label: 'Попередження',
    border: 'border-amber-300 dark:border-amber-500/50',
    badgeText: 'text-amber-700 dark:text-amber-300',
    dot: 'bg-amber-500',
    stroke: '#f59e0b',
    panelBg: 'bg-amber-50/80 dark:bg-amber-950/25',
  },
  error: {
    label: 'Збій',
    border: 'border-red-400 dark:border-red-500/60',
    badgeText: 'text-red-700 dark:text-red-300',
    dot: 'bg-red-500',
    stroke: '#ef4444',
    panelBg: 'bg-red-50/85 dark:bg-red-950/30',
  },
  idle: {
    label: 'Не підключено',
    border: 'border-slate-200 dark:border-slate-800',
    badgeText: 'text-slate-500 dark:text-slate-400',
    dot: 'bg-slate-400',
    stroke: '#94a3b8',
    panelBg: 'bg-slate-50 dark:bg-slate-900/50',
  },
};

const GROUP_LABELS: Record<SystemNode['group'], string> = {
  entry: 'Вхід та база даних',
  core: 'Ядро системи',
  automation: 'Автоматика',
  channel: 'Канали доставки',
};

function getNodeIcon(id: string) {
  switch (id) {
    case 'public_site':
      return Globe;
    case 'api_server':
      return Server;
    case 'firestore':
      return Database;
    case 'workers':
      return Zap;
    case 'gemini':
      return Sparkles;
    case 'reminders':
      return Timer;
    case 'billboard':
      return Megaphone;
    case 'hunter':
      return Search;
    case 'telegram':
      return Bot;
    case 'instagram':
    case 'tiktok':
      return Share2;
    case 'proposals':
      return FileText;
    default:
      return Activity;
  }
}

function formatUptime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0с';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}г ${m}хв`;
  if (m > 0) return `${m}хв ${s}с`;
  return `${s}с`;
}

function formatTime(iso?: string): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleTimeString('uk-UA', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatMoney(amount: number): string {
  return `${Math.round(amount).toLocaleString('uk-UA')} ₴`;
}

function buildEdgePath(fromId: string, toId: string): string {
  const from = NODE_POSITIONS[fromId];
  const to = NODE_POSITIONS[toId];
  if (!from || !to) return '';

  // Same column vertical connection
  if (Math.abs(from.x - to.x) < 10) {
    const startX = from.x + NODE_WIDTH / 2;
    const endX = to.x + NODE_WIDTH / 2;
    const down = to.y > from.y;
    const startY = down ? from.y + NODE_HEIGHT : from.y;
    const endY = down ? to.y : to.y + NODE_HEIGHT;
    return `M ${startX} ${startY} L ${endX} ${endY}`;
  }

  // Right-to-left reverse flow (e.g. hunter -> gemini)
  if (from.x > to.x) {
    const startX = from.x;
    const startY = from.y + NODE_HEIGHT / 2;
    const endX = to.x + NODE_WIDTH;
    const endY = to.y + NODE_HEIGHT / 2;
    const dx = Math.max(40, Math.abs(startX - endX) * 0.55);
    return `M ${startX} ${startY} C ${startX - dx} ${startY}, ${endX + dx} ${endY}, ${endX} ${endY}`;
  }

  const startX = from.x + NODE_WIDTH;
  const startY = from.y + NODE_HEIGHT / 2;
  const endX = to.x;
  const endY = to.y + NODE_HEIGHT / 2;
  const dx = Math.max(40, (endX - startX) * 0.5);
  return `M ${startX} ${startY} C ${startX + dx} ${startY}, ${endX - dx} ${endY}, ${endX} ${endY}`;
}

export function LiveSystemView({ token, onNavigateTab }: LiveSystemViewProps) {
  const [health, setHealth] = useState<LiveHealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [crm, setCrm] = useState<CrmSnapshot | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(true);
  const [loadingCrm, setLoadingCrm] = useState(true);
  const [probingAi, setProbingAi] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string>('api_server');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  const loadHealth = useCallback(
    async (forceRefresh = false) => {
      try {
        setLoadingHealth(true);
        const url = forceRefresh ? '/api/system/live-health?refresh=1' : '/api/system/live-health';
        const data = await apiRequest<LiveHealthResponse>(url, { token });
        if (!isMountedRef.current) return;
        setHealth(data);
        setHealthError(null);
      } catch (err) {
        if (!isMountedRef.current) return;
        setHealthError(err instanceof Error ? err.message : 'Помилка запиту стану сервера.');
      } finally {
        if (isMountedRef.current) setLoadingHealth(false);
      }
    },
    [token]
  );

  const loadCrm = useCallback(async () => {
    const started = performance.now();
    try {
      setLoadingCrm(true);
      const [leads, invoices, services, automation, bots, content, campaigns, proposals] =
        await Promise.all([
          fetchLeads(),
          fetchInvoices(),
          fetchAllServices(),
          fetchAutomation(),
          fetchBotCraftBots(),
          fetchContentItems(),
          fetchAdCampaigns(),
          fetchAdminPublicProposals(),
        ]);
      if (!isMountedRef.current) return;
      setCrm({
        ok: true,
        latencyMs: Math.round(performance.now() - started),
        checkedAt: new Date().toISOString(),
        leads,
        invoices,
        services,
        bots,
        content,
        campaigns,
        rules: automation.rules,
        proposals,
      });
    } catch (err) {
      if (!isMountedRef.current) return;
      setCrm({
        ok: false,
        latencyMs: Math.round(performance.now() - started),
        checkedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : 'Не вдалося звернутися до Firestore.',
        leads: [],
        invoices: [],
        services: [],
        bots: [],
        content: [],
        campaigns: [],
        rules: [],
        proposals: [],
      });
    } finally {
      if (isMountedRef.current) setLoadingCrm(false);
    }
  }, []);

  const handleRefreshAll = useCallback(async () => {
    await Promise.all([loadHealth(true), loadCrm()]);
  }, [loadHealth, loadCrm]);

  const handleProbeAi = useCallback(async () => {
    try {
      setProbingAi(true);
      await apiRequest('/api/system/live-health/probe-ai', {
        method: 'POST',
        token,
      });
      await loadHealth(false);
    } catch (err) {
      if (isMountedRef.current) {
        setHealthError(
          err instanceof Error ? `Пінг AI не вдався: ${err.message}` : 'Пінг AI не вдався.'
        );
      }
      await loadHealth(false);
    } finally {
      if (isMountedRef.current) setProbingAi(false);
    }
  }, [token, loadHealth]);

  useEffect(() => {
    isMountedRef.current = true;
    void loadHealth(false);
    void loadCrm();
    return () => {
      isMountedRef.current = false;
    };
  }, [loadHealth, loadCrm]);

  // Auto-refresh backend health every 10s when tab is visible; CRM every 60s to preserve Firestore quota
  useEffect(() => {
    if (!autoRefresh) return;
    let tick = 0;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      tick += 1;
      void loadHealth(false);
      if (tick % 6 === 0) {
        void loadCrm();
      }
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadHealth, loadCrm]);

  // Merge server nodes with live client-side entry & Firestore nodes
  const allNodes = useMemo<SystemNode[]>(() => {
    const activeServices = crm ? crm.services.filter((s) => s.is_active === 1).length : 0;
    const publicSiteNode: SystemNode = {
      id: 'public_site',
      label: 'Публічний сайт',
      group: 'entry',
      status: healthError ? 'warn' : 'ok',
      metric: crm
        ? `Послуг: ${activeServices} · КП: ${crm.proposals.length}`
        : 'Активна вітрина',
      detail: 'Лендінг студії, прийом заявок і публічні посилання КП',
      lastEventAt: crm?.checkedAt || health?.checkedAt,
      ...(healthError
        ? {
            problem: 'Сайт відкритий, але втрачено зв’язок з API-сервером.',
            howToFix: 'Перевірте інтернет-з’єднання або стан сервера кнопкою «Оновити зараз».',
          }
        : {}),
    };

    const firestoreNode: SystemNode = {
      id: 'firestore',
      label: 'Firestore (CRM)',
      group: 'entry',
      status: !crm
        ? 'idle'
        : !crm.ok
          ? 'error'
          : crm.latencyMs > 3000
            ? 'warn'
            : 'ok',
      metric: !crm
        ? 'Перевірка...'
        : crm.ok
          ? `${crm.latencyMs} мс · Лідів: ${crm.leads.length}`
          : 'Помилка доступу',
      detail: crm?.ok
        ? `Рахунків: ${crm.invoices.length} · Ботів: ${crm.bots.length} · Правил: ${crm.rules.length}`
        : crm?.error || 'Очікування першого запиту до бази',
      latencyMs: crm?.latencyMs,
      lastEventAt: crm?.checkedAt,
      problem: !crm?.ok && crm
        ? `Помилка читання Firestore: ${crm.error}`
        : crm && crm.latencyMs > 3000
          ? `Повільна відповідь Firestore (${crm.latencyMs} мс).`
          : undefined,
      howToFix: !crm?.ok && crm
        ? 'Перевірте авторизацію адміністратора, правила безпеки firestore.rules або ліміт безкоштовних читань у Firebase.'
        : crm && crm.latencyMs > 3000
          ? 'Тимчасова затримка мережі до бази. Зменште частоту ручних оновлень і повторіть перевірку.'
          : undefined,
      targetTab: 'crm',
    };

    const serverNodes: SystemNode[] = health?.nodes
      ? health.nodes.map((n) =>
          n.id === 'api_server' && healthError
            ? {
                ...n,
                status: 'error' as NodeStatus,
                problem: healthError,
                howToFix: 'Переконайтесь, що сервер запущений і сесія адміністратора активна.',
              }
            : n
        )
      : [
          {
            id: 'api_server',
            label: 'API-сервер',
            group: 'entry',
            status: healthError ? 'error' : 'idle',
            metric: healthError ? 'Немає зв’язку' : 'Завантаження...',
            detail: healthError || 'Очікування відповіді /api/system/live-health',
            problem: healthError || undefined,
            howToFix: healthError
              ? 'Перевірте авторизацію або перезапустіть сервер.'
              : undefined,
          },
        ];

    return [publicSiteNode, firestoreNode, ...serverNodes];
  }, [health, healthError, crm]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, SystemNode>();
    for (const n of allNodes) map.set(n.id, n);
    return map;
  }, [allNodes]);

  const allEdges = useMemo<SystemEdge[]>(() => {
    const apiStatus = nodeMap.get('api_server')?.status || 'idle';
    const fsStatus = nodeMap.get('firestore')?.status || 'idle';
    const baseEdges: SystemEdge[] = [
      { id: 'e_site_api', from: 'public_site', to: 'api_server', status: apiStatus },
      { id: 'e_api_fs', from: 'api_server', to: 'firestore', status: fsStatus },
    ];
    return [...baseEdges, ...(health?.edges || [])];
  }, [health, nodeMap]);

  const statusCounts = useMemo(() => {
    const counts = { ok: 0, warn: 0, error: 0, idle: 0 };
    for (const n of allNodes) counts[n.status] += 1;
    return counts;
  }, [allNodes]);

  const problemNodes = useMemo(
    () => allNodes.filter((n) => n.status === 'error' || n.status === 'warn'),
    [allNodes]
  );

  const selectedNode = nodeMap.get(selectedNodeId) || allNodes[0];

  // Live business metrics derived strictly from Firestore records
  const metrics = useMemo(() => {
    const leads = crm?.leads || [];
    const invoices = crm?.invoices || [];
    const content = crm?.content || [];
    const campaigns = crm?.campaigns || [];
    const rules = crm?.rules || [];

    const funnel = LEAD_STATUSES.map((status) => ({
      status,
      count: leads.filter((l) => l.status === status).length,
    }));
    const maxFunnel = Math.max(1, ...funnel.map((f) => f.count));

    const paidInvoices = invoices.filter((i) => i.status === 'Оплачено');
    const pendingInvoices = invoices.filter((i) => i.status !== 'Оплачено');
    const paidRevenue = paidInvoices.reduce((s, i) => s + (Number(i.total_amount) || 0), 0);
    const pendingAmount = pendingInvoices.reduce((s, i) => s + (Number(i.total_amount) || 0), 0);
    const pipelineAmount = leads
      .filter((l) => l.status !== 'Оплата')
      .reduce((s, l) => s + (Number(l.potential_amount) || 0), 0);

    const enabledRules = rules.filter((r) => r.is_enabled === 1).length;
    const totalRuns = rules.reduce((s, r) => s + (Number(r.runs_count) || 0), 0);
    const adSpent = campaigns.reduce((s, c) => s + (Number(c.spent) || 0), 0);
    const adClicks = campaigns.reduce((s, c) => s + (Number(c.clicks) || 0), 0);
    const scheduledContent = content.filter((c) => Boolean(c.scheduled_date)).length;

    return {
      leadsCount: leads.length,
      funnel,
      maxFunnel,
      paidCount: paidInvoices.length,
      pendingCount: pendingInvoices.length,
      paidRevenue,
      pendingAmount,
      pipelineAmount,
      activeServices: (crm?.services || []).filter((s) => s.is_active === 1).length,
      botsCount: (crm?.bots || []).length,
      contentCount: content.length,
      scheduledContent,
      campaignsCount: campaigns.length,
      adSpent,
      adClicks,
      enabledRules,
      totalRules: rules.length,
      totalRuns,
      proposalsCount: (crm?.proposals || []).length,
    };
  }, [crm]);

  const activeFocusId = hoveredNodeId || selectedNodeId;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Жива схема системи
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Реальний рух даних між усіма вузлами, каналами, AI та CRM із діагностикою збоїв.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mr-1">
            Оновлено: {formatTime(health?.checkedAt || crm?.checkedAt)}
          </span>
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              autoRefresh
                ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
            }`}
          >
            {autoRefresh ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{autoRefresh ? 'Авто 10с' : 'Авто пауза'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleProbeAi()}
            disabled={probingAi}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-cyan-500 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Sparkles className={`w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 ${probingAi ? 'animate-spin' : ''}`} />
            <span>{probingAi ? 'Перевірка AI...' : 'Пінг AI'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={loadingHealth || loadingCrm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingHealth || loadingCrm ? 'animate-spin' : ''}`} />
            <span>Оновити зараз</span>
          </button>
        </div>
      </div>

      {/* Real-time Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0B1120] divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Стан вузлів
          </div>
          <div className="mt-1.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-white flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-emerald-600 dark:text-emerald-400">{statusCounts.ok} працює</span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-amber-600 dark:text-amber-400">{statusCounts.warn} попередж.</span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-red-600 dark:text-red-400">{statusCounts.error} збоїв</span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Сервер та пам’ять
          </div>
          <div className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
            {health
              ? `${formatUptime(health.uptimeSec)} · ${health.memoryRssMb} МБ · ${health.backend.toUpperCase()}`
              : healthError
                ? 'Недоступний'
                : 'Завантаження...'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Firestore (CRM)
          </div>
          <div className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
            {!crm
              ? 'Завантаження...'
              : crm.ok
                ? `Працює · ${crm.latencyMs} мс`
                : 'Помилка підключення'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Журнал попереджень
          </div>
          <div className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
            {health
              ? `Записів: ${health.recentIssues.length} · Задач: ${health.recentJobs.length}`
              : '—'}
          </div>
        </div>
      </div>

      {/* Active Failures & Warnings Callout */}
      {problemNodes.length > 0 ? (
        <section className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            <span>Виявлено проблеми та попередження ({problemNodes.length})</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {problemNodes.map((node) => {
              const meta = STATUS_META[node.status];
              return (
                <div
                  key={node.id}
                  className={`rounded-xl border ${meta.border} ${meta.panelBg} p-4 flex flex-col justify-between gap-3`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {node.label}
                      </span>
                      <span className={`text-xs font-semibold ${meta.badgeText}`}>
                        {meta.label}
                      </span>
                    </div>
                    {node.problem && (
                      <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                        <span className="font-semibold">Що трапилось: </span>
                        {node.problem}
                      </p>
                    )}
                    {node.howToFix && (
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        <span className="font-semibold inline-flex items-center gap-1">
                          <Wrench className="w-3 h-3" /> Як виправити:
                        </span>{' '}
                        {node.howToFix}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setSelectedNodeId(node.id)}
                      className="text-xs font-semibold text-slate-700 dark:text-slate-200 underline underline-offset-2 hover:text-cyan-600 dark:hover:text-cyan-400 cursor-pointer"
                    >
                      Показати на схемі
                    </button>
                    {node.targetTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab(node.targetTab!)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:underline cursor-pointer"
                      >
                        <span>Відкрити розділ</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        health && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-950/20 px-4 py-3 flex items-center gap-2.5 text-sm text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Усі активні гілки працюють штатно без попереджень та збоїв.</span>
          </div>
        )
      )}

      {/* Interactive Live Flow Diagram */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Інтерактивна схема потоків
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" /> Працює
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500" /> Попередження
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-red-500" /> Збій
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-slate-400" /> Не підключено
            </span>
          </div>
        </div>

        <div className="overflow-x-auto bg-slate-50/60 dark:bg-[#060A14]">
          <div
            className="relative mx-auto"
            style={{ width: CANVAS_WIDTH, height: CANVAS_HEIGHT }}
          >
            {/* Column labels */}
            <div className="absolute top-2 left-6 text-[10px] font-bold uppercase tracking-widest text-slate-400">
              1 · Вхід і база
            </div>
            <div className="absolute top-2 left-[296px] text-[10px] font-bold uppercase tracking-widest text-slate-400">
              2 · Ядро обробки
            </div>
            <div className="absolute top-2 left-[568px] text-[10px] font-bold uppercase tracking-widest text-slate-400">
              3 · Автоматика
            </div>
            <div className="absolute top-2 left-[840px] text-[10px] font-bold uppercase tracking-widest text-slate-400">
              4 · Канали
            </div>

            {/* Animated SVG edges */}
            <svg
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              className="absolute inset-0 pointer-events-none"
              aria-hidden="true"
            >
              {allEdges.map((edge) => {
                const d = buildEdgePath(edge.from, edge.to);
                if (!d) return null;
                const isConnected =
                  edge.from === activeFocusId || edge.to === activeFocusId;
                const strokeColor = STATUS_META[edge.status].stroke;
                const dashClass =
                  edge.status === 'ok'
                    ? 'live-flow-dash'
                    : edge.status === 'warn' || edge.status === 'error'
                      ? 'live-flow-dash-slow'
                      : '';
                return (
                  <g key={edge.id}>
                    <path
                      d={d}
                      fill="none"
                      stroke={strokeColor}
                      strokeOpacity={isConnected ? 0.35 : 0.16}
                      strokeWidth={isConnected ? 3 : 2}
                    />
                    <path
                      d={d}
                      fill="none"
                      stroke={strokeColor}
                      strokeOpacity={isConnected ? 0.95 : 0.55}
                      strokeWidth={isConnected ? 2.2 : 1.5}
                      className={dashClass}
                    />
                  </g>
                );
              })}
            </svg>

            {/* Interactive Nodes */}
            {allNodes.map((node) => {
              const pos = NODE_POSITIONS[node.id];
              if (!pos) return null;
              const meta = STATUS_META[node.status];
              const Icon = getNodeIcon(node.id);
              const isSelected = selectedNode?.id === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => setSelectedNodeId(node.id)}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{
                    left: pos.x,
                    top: pos.y,
                    width: NODE_WIDTH,
                    height: NODE_HEIGHT,
                  }}
                  className={`absolute rounded-xl border text-left p-3 transition-all cursor-pointer bg-white dark:bg-[#0D1426] flex flex-col justify-between ${
                    isSelected
                      ? 'ring-2 ring-cyan-500 border-cyan-500'
                      : `${meta.border} hover:border-cyan-400`
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 text-slate-600 dark:text-slate-300" />
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {node.label}
                      </span>
                    </div>
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 mt-1 ${meta.dot}`}
                      title={meta.label}
                    />
                  </div>

                  <div className="font-mono text-[11px] font-semibold tabular-nums text-slate-700 dark:text-slate-200 truncate">
                    {node.metric}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className={`font-semibold ${meta.badgeText}`}>
                      {meta.label}
                    </span>
                    {node.latencyMs !== undefined && (
                      <span className="font-mono tabular-nums text-slate-400">
                        {node.latencyMs} мс
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Node Inspector */}
        {selectedNode && (
          <div className="border-t border-slate-200 dark:border-slate-800 p-4 sm:p-5 bg-white dark:bg-[#0B1120]">
            <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
              <div className="space-y-2 max-w-3xl">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 font-medium">
                    {GROUP_LABELS[selectedNode.group]}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className={`font-bold ${STATUS_META[selectedNode.status].badgeText}`}>
                    {STATUS_META[selectedNode.status].label}
                  </span>
                  {selectedNode.lastEventAt && (
                    <>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        Подія: {formatTime(selectedNode.lastEventAt)}
                      </span>
                    </>
                  )}
                </div>

                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {selectedNode.label}
                </h3>

                <p className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {selectedNode.metric} · {selectedNode.detail}
                </p>

                {selectedNode.problem && (
                  <div className="pt-1 text-xs text-red-700 dark:text-red-300">
                    <span className="font-bold">Що трапилось: </span>
                    {selectedNode.problem}
                  </div>
                )}

                {selectedNode.howToFix && (
                  <div className="text-xs text-slate-700 dark:text-slate-300">
                    <span className="font-bold">Як виправити: </span>
                    {selectedNode.howToFix}
                  </div>
                )}
              </div>

              {selectedNode.targetTab && (
                <button
                  type="button"
                  onClick={() => onNavigateTab(selectedNode.targetTab!)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-cyan-500 shrink-0 cursor-pointer"
                >
                  <span>Відкрити розділ</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Real Business & Platform Metrics */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Leads Funnel */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Воронка лідів (реальна)
            </h3>
            <span className="font-mono text-xs font-bold tabular-nums text-cyan-600 dark:text-cyan-400">
              {metrics.leadsCount}
            </span>
          </div>
          <div className="space-y-2.5">
            {metrics.funnel.map((row) => (
              <div key={row.status} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-300">{row.status}</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {row.count}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 dark:bg-cyan-500 transition-all"
                    style={{ width: `${(row.count / metrics.maxFunnel) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Finance Metrics */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 flex flex-col justify-between gap-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Фінанси і рахунки
          </h3>
          <div className="space-y-4">
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Оплачено ({metrics.paidCount})
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatMoney(metrics.paidRevenue)}
              </div>
            </div>
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Очікує оплати ({metrics.pendingCount})
              </div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {formatMoney(metrics.pendingAmount)}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Потенціал у роботі
              </div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums text-blue-600 dark:text-cyan-400">
                {formatMoney(metrics.pipelineAmount)}
              </div>
            </div>
          </div>
        </div>

        {/* Platform Modules Summary */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Показники модулів
          </h3>
          <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Активних послуг</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {metrics.activeServices}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Публічних КП</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {metrics.proposalsCount}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Ботів у BotCraft</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {metrics.botsCount}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Контент (заплановано)</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {metrics.contentCount} ({metrics.scheduledContent})
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Рекламних кампаній</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {metrics.campaignsCount} · {formatMoney(metrics.adSpent)}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Кліки в рекламі</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {metrics.adClicks.toLocaleString('uk-UA')}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Правила автоматизації</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {metrics.enabledRules}/{metrics.totalRules} · {metrics.totalRuns} запусків
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Bottom Split: Worker Jobs & Redacted Issues Log */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Останні задачі воркерів
            </h3>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {health?.recentJobs.length ?? 0}
            </span>
          </div>
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            {health && health.recentJobs.length > 0 ? (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 sticky top-0">
                  <tr>
                    <th className="px-4 py-2 font-semibold">Задача</th>
                    <th className="px-4 py-2 font-semibold">Статус</th>
                    <th className="px-4 py-2 font-semibold">Час</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {health.recentJobs.map((job, idx) => {
                    const failed = job.status === 'failed';
                    return (
                      <tr key={job.id || `${job.type}-${idx}`} className="align-top">
                        <td className="px-4 py-2.5 font-mono text-slate-800 dark:text-slate-200">
                          <div>{job.type}</div>
                          {job.error && (
                            <div className="text-[11px] text-red-600 dark:text-red-400 mt-0.5 font-sans">
                              {job.error}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              failed
                                ? 'text-red-600 dark:text-red-400'
                                : job.status === 'completed' || job.status === 'succeeded' || job.status === 'ok'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {failed ? (
                              <XCircle className="w-3.5 h-3.5" />
                            ) : job.status === 'completed' || job.status === 'succeeded' || job.status === 'ok' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <CircleDashed className="w-3.5 h-3.5" />
                            )}
                            {job.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {formatTime(job.finishedAt || job.createdAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Поки що фонові задачі не виконувались після старту сервера.
              </div>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Журнал попереджень і збоїв
            </h3>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {health?.recentIssues.length ?? 0}
            </span>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {health && health.recentIssues.length > 0 ? (
              health.recentIssues.map((issue, idx) => (
                <div key={`${issue.ts}-${idx}`} className="p-4 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`font-bold uppercase text-[10px] tracking-wider ${
                        issue.level === 'error'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {issue.level === 'error' ? 'Збій' : 'Попередження'} · {issue.scope}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-400">
                      {formatTime(issue.ts)}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-800 dark:text-slate-200 break-words">
                    {issue.message}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="font-semibold">Як виправити: </span>
                    {issue.howToFix}
                  </p>
                </div>
              ))
            ) : (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Попереджень та помилок у поточній сесії сервера не зафіксовано.
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
