import { useEffect, useState } from 'react';
import { Bell, RefreshCw } from 'lucide-react';
import { apiRequest, formatDateTime, formatUah } from '../../lib/api';
import { fetchDashboardData } from '../../lib/firestoreStore';
import type { DailyReminderSummary, DashboardData, IntegrationsStatus } from '../../types';

interface DashboardViewProps {
  token: string;
  onNavigateTab: (tab: string) => void;
}

const FALLBACK_INTEGRATIONS: IntegrationsStatus = {
  gemini: { connected: false, provider: 'Google Gemini API', model: 'gemini-4-hydrogen' },
  telegram: {
    connected: false,
    hasChatId: false,
    adsChatId: '',
    hasAdsChatId: false,
    adsChatVerified: false,
    source: 'none',
    maskedToken: '',
    chatId: '',
  },
  instagram: { connected: false, mode: 'Потрібен META_ACCESS_TOKEN (Meta OAuth)', note: '' },
  tiktok: { connected: false, mode: 'Потрібен TIKTOK_ACCESS_TOKEN (TikTok OAuth)', note: '' },
};

export function DashboardView({ token, onNavigateTab }: DashboardViewProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [reminders, setReminders] = useState<DailyReminderSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadDashboard() {
    setLoading(true);
    setError(null);
    try {
      const [integrations, reminderSummary] = await Promise.all([
        apiRequest<IntegrationsStatus>('/api/integrations', { token }).catch(
          () => FALLBACK_INTEGRATIONS
        ),
        apiRequest<DailyReminderSummary>('/api/crm/reminders', { token }).catch(() => null),
      ]);
      if (reminderSummary) setReminders(reminderSummary);
      const res = await fetchDashboardData(integrations);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося завантажити показники.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, [token]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 rounded-xl border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300 flex items-center justify-between">
        <span>{error || 'Немає даних для відображення.'}</span>
        <button
          type="button"
          onClick={loadDashboard}
          className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
        >
          Повторити
        </button>
      </div>
    );
  }

  const { kpis, funnel, integrations, recentLeads, recentLogs } = data;
  const maxFunnel = Math.max(1, ...funnel.map((f) => f.count));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Центральна панель NEXORA
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Реальні дані CRM, рахунків, BotCraft, реклами та журналу автоматизацій
          </p>
        </div>

        <button
          type="button"
          onClick={loadDashboard}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 transition-colors cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Оновити дані
        </button>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Клієнти та нові заявки
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {kpis.totalLeads}
            </span>
            <span className="text-xs text-cyan-600 dark:text-cyan-400 font-medium tabular-nums">
              Нових: {kpis.newLeads}
            </span>
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Оплачений дохід
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatUah(kpis.paidRevenue)}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Оплат: {kpis.paidOrdersCount}
            </span>
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            У роботі (воронка / замовлення)
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {formatUah(kpis.pipelineAmount)}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Угод: {kpis.activeOrders}
            </span>
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            BotCraft та автоматизації
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {kpis.botsCount} ботів
            </span>
            <span className="text-xs text-cyan-600 dark:text-cyan-400 tabular-nums">
              Запусків: {kpis.automationRunsCount}
            </span>
          </div>
        </div>
      </div>

      {/* Daily Follow-up Reminders Strip */}
      {reminders && (
        <div className="px-5 py-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
            <Bell className="w-4 h-4 text-cyan-500 shrink-0 mt-0.5 sm:mt-0" />
            <div className="tabular-nums">
              <span className="font-semibold text-slate-900 dark:text-white">
                Щоденні нагадування по лідах:
              </span>{' '}
              Прострочено:{' '}
              <span
                className={
                  reminders.overdueCount > 0
                    ? 'font-bold text-red-600 dark:text-red-400'
                    : 'font-semibold text-slate-900 dark:text-white'
                }
              >
                {reminders.overdueCount}
              </span>{' '}
              · На сьогодні:{' '}
              <span className="font-semibold text-slate-900 dark:text-white">
                {reminders.todayCount}
              </span>{' '}
              · КП без відповіді:{' '}
              <span className="font-semibold text-slate-900 dark:text-white">
                {reminders.staleProposalsCount}
              </span>
              {reminders.config.enabled
                ? ` · Telegram щодня о ${reminders.config.sendTimeKyiv} (Київ)`
                : ' · Авторозсилка вимкнена'}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab('crm')}
            className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline whitespace-nowrap self-start sm:self-auto cursor-pointer"
          >
            Налаштувати в CRM
          </button>
        </div>
      )}

      {/* Funnel & Integrations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Воронка продажів CRM
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('crm')}
              className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
            >
              Відкрити CRM
            </button>
          </div>

          <div className="space-y-3.5">
            {funnel.map((stage) => {
              const pct = Math.round((stage.count / maxFunnel) * 100);
              return (
                <div key={stage.status} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {stage.status}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {stage.count}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-500 transition-all"
                      style={{ width: `${stage.count > 0 ? Math.max(pct, 6) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col justify-between gap-5">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Підключені канали та сервіси
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('ads')}
                className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                Налаштувати
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-700 dark:text-slate-300">Gemini AI (Sales & Content)</span>
                <span
                  className={`text-xs font-semibold ${
                    integrations.gemini.connected
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {integrations.gemini.connected ? 'Підключено' : 'Потрібен ключ'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-700 dark:text-slate-300">Telegram Bot API</span>
                <span
                  className={`text-xs font-semibold ${
                    integrations.telegram.connected
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {integrations.telegram.connected ? 'Підключено' : 'Очікує токен'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-700 dark:text-slate-300">Instagram (Meta API)</span>
                <span
                  className={`text-xs font-semibold ${
                    integrations.instagram.connected
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {integrations.instagram.connected ? 'Підключено' : 'Не підключено'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-700 dark:text-slate-300">TikTok Business API</span>
                <span
                  className={`text-xs font-semibold ${
                    integrations.tiktok.connected
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {integrations.tiktok.connected ? 'Підключено' : 'Не підключено'}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Активних рекламних кампаній: {kpis.activeCampaigns}</span>
            <span className="font-mono tabular-nums">Витрати: {formatUah(kpis.totalAdSpent)}</span>
          </div>
        </div>
      </div>

      {/* Recent Leads & Automation Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Останні заявки та клієнти
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('finder')}
              className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
            >
              Пошук лідів
            </button>
          </div>

          {recentLeads.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Заявок поки немає. Надішліть тестову заявку з публічного сайту або скористайтеся
              пошуком клієнтів.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentLeads.map((l) => (
                <div key={l.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {l.company_name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {l.contact_info} · {l.status}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatUah(l.potential_amount)}
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      {formatDateTime(l.created_at)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Журнал автоматизації
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('automation')}
              className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
            >
              Усі сценарії
            </button>
          </div>

          {recentLogs.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Подій автоматизації ще не зафіксовано. Вони з’являться після створення заявки чи
              оплати.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentLogs.map((log) => (
                <div key={log.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {log.rule_name}
                    </span>
                    <span className="font-mono tabular-nums text-slate-400 shrink-0">
                      {formatDateTime(log.created_at)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {log.status} · {log.detail}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
