import { useEffect, useState, type FormEvent } from 'react';
import { Play, Plus } from 'lucide-react';
import { formatDateTime } from '../../lib/api';
import {
  createAutomationRule,
  fetchAutomation,
  runSingleAutomationRule,
  toggleAutomationRule,
} from '../../lib/firestoreStore';
import type { AutomationLog, AutomationRule } from '../../types';
import { ResilientImage } from '../ResilientImage';

interface AutomationViewProps {
  token: string;
}

export function AutomationView({ token }: AutomationViewProps) {
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [logs, setLogs] = useState<AutomationLog[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newRule, setNewRule] = useState({
    name: '',
    trigger_event: 'lead.created',
    condition_desc: 'Усі нові заявки з сайту та пошуку',
    action_type: 'telegram_notify_and_log',
  });

  async function loadAutomation() {
    try {
      const res = await fetchAutomation();
      setRules(res.rules);
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка завантаження автоматизацій.');
    }
  }

  useEffect(() => {
    loadAutomation();
  }, [token]);

  async function handleToggle(rule: AutomationRule) {
    try {
      await toggleAutomationRule(rule.id, rule.is_enabled === 1 ? 0 : 1);
      await loadAutomation();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити правило.');
    }
  }

  async function handleRunRule(rule: AutomationRule) {
    setError(null);
    setNotice(null);
    try {
      await runSingleAutomationRule(rule, token);
      setNotice(`Сценарій «${rule.name}» виконано та записано в журнал.`);
      await loadAutomation();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка виконання сценарію.');
    }
  }

  async function handleCreateRule(e: FormEvent) {
    e.preventDefault();
    if (!newRule.name.trim()) return;
    try {
      await createAutomationRule(newRule);
      setNewRule({
        name: '',
        trigger_event: 'lead.created',
        condition_desc: 'Усі нові заявки з сайту та пошуку',
        action_type: 'telegram_notify_and_log',
      });
      await loadAutomation();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося додати сценарій.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        <div className="lg:col-span-8 space-y-2">
          <div className="text-xs font-mono font-semibold text-cyan-600 dark:text-cyan-400">
            NEXORA AUTOMATION ENGINE
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Конструктор бізнес-сценаріїв та журнал виконання
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Універсальні правила Тригер → Умова → Дія з фіксацією спроб та реальним аудитом подій.
          </p>
        </div>
        <div className="lg:col-span-4 h-32 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
          <ResilientImage
            src="/src/assets/images/nexora_automation_mesh_1795355842624.jpg"
            alt="NEXORA Automation Engine"
            fallbackTitle="Automation Engine"
            className="w-full h-full object-cover"
          />
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Visual Scenario Builder */}
      <form
        onSubmit={handleCreateRule}
        className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
      >
        <div className="md:col-span-4">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Назва нового сценарію *
          </label>
          <input
            type="text"
            required
            value={newRule.name}
            onChange={(e) => setNewRule({ ...newRule, name: e.target.value })}
            placeholder="Наприклад: VIP-лід → Миттєвий алерт"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
          />
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Тригер події
          </label>
          <select
            value={newRule.trigger_event}
            onChange={(e) => setNewRule({ ...newRule, trigger_event: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
          >
            <option value="lead.created">lead.created (Нова заявка)</option>
            <option value="invoice.paid">invoice.paid (Оплата рахунку)</option>
            <option value="content.generated">content.generated (Новий контент)</option>
            <option value="campaign.evaluated">campaign.evaluated (Оцінка реклами)</option>
          </select>
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Дія автоматизації
          </label>
          <select
            value={newRule.action_type}
            onChange={(e) => setNewRule({ ...newRule, action_type: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
          >
            <option value="telegram_notify_and_log">Сповіщення в Telegram + лог</option>
            <option value="prepare_proposal_draft">Підготувати чернетку КП</option>
            <option value="mark_lead_paid">Оновити статус на Оплата</option>
            <option value="telegram_alert_ad_efficiency">Алерт перевитрати реклами</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Додати правило
          </button>
        </div>
      </form>

      {/* Active Rules List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {rules.map((rule) => (
          <div
            key={rule.id}
            className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col justify-between gap-4"
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono text-cyan-600 dark:text-cyan-400">
                  {rule.trigger_event} → {rule.action_type}
                </span>
                <span className="font-mono tabular-nums text-slate-500">
                  Виконано: {rule.runs_count}
                </span>
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{rule.name}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">{rule.condition_desc}</p>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleToggle(rule)}
                className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                  rule.is_enabled === 1
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                }`}
              >
                {rule.is_enabled === 1 ? 'Активно' : 'Вимкнено'}
              </button>

              <button
                type="button"
                onClick={() => handleRunRule(rule)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer"
              >
                <Play className="w-3 h-3" />
                Тестовий запуск
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Execution Logs */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Журнал виконання подій
          </h2>
        </div>

        {logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Журнал порожній. Натисніть «Тестовий запуск» на будь-якому правилі або надішліть нову
            заявку.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Час</th>
                  <th className="py-3 px-4">Сценарій / Подія</th>
                  <th className="py-3 px-4">Статус</th>
                  <th className="py-3 px-4">Деталі</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTime(log.created_at)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {log.rule_name}
                      </div>
                      <div className="font-mono text-slate-500">{log.trigger_event}</div>
                    </td>
                    <td className="py-3 px-4 font-semibold text-cyan-600 dark:text-cyan-400 whitespace-nowrap">
                      {log.status}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{log.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
