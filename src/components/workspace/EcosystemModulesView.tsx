import { useEffect, useState, type FormEvent } from 'react';
import { Cpu, Plus, Send } from 'lucide-react';
import { apiRequest, formatShortDate } from '../../lib/api';
import {
  createIoTProject,
  fetchBotCraftBots,
  fetchIoTProjects,
  fetchLeads,
  updateIoTProjectStatus,
} from '../../lib/firestoreStore';
import type { IoTMobileProject } from '../../types';
import { ResilientImage } from '../ResilientImage';

interface EcosystemModulesViewProps {
  token: string;
  mode: 'mobile-iot' | 'nexora-ai';
}

export function EcosystemModulesView({ token, mode }: EcosystemModulesViewProps) {
  const [projects, setProjects] = useState<IoTMobileProject[]>([]);
  const [form, setForm] = useState({
    name: '',
    platform: 'Android + IoT',
    client_name: '',
    device_type: 'Смарт-контролер / Сенсор',
    telemetry_endpoint: '',
    notes: '',
  });

  const [aiPrompt, setAiPrompt] = useState('');
  const [aiHistory, setAiHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>(
    []
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadProjects() {
    try {
      const list = await fetchIoTProjects();
      setProjects(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка завантаження проєктів.');
    }
  }

  useEffect(() => {
    if (mode === 'mobile-iot') {
      loadProjects();
    }
  }, [mode, token]);

  async function handleCreateProject(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return;
    setError(null);
    try {
      await createIoTProject(form);
      setForm({
        name: '',
        platform: 'Android + IoT',
        client_name: '',
        device_type: 'Смарт-контролер / Сенсор',
        telemetry_endpoint: '',
        notes: '',
      });
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося додати проєкт.');
    }
  }

  async function handleStatusChange(id: string, status: string) {
    setError(null);
    try {
      await updateIoTProjectStatus(id, status);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити статус проєкту.');
    }
  }

  async function handleAskAi(e: FormEvent) {
    e.preventDefault();
    if (!aiPrompt.trim()) return;
    const question = aiPrompt.trim();
    setAiPrompt('');
    setAiHistory((prev) => [...prev, { role: 'user', text: question }]);
    setAiLoading(true);
    setError(null);
    try {
      let contextSummary = '';
      try {
        const [leads, bots] = await Promise.all([fetchLeads(), fetchBotCraftBots()]);
        contextSummary = `Активних лідів у CRM: ${leads.length}. Ботів у BotCraft: ${bots.length}.`;
      } catch {
        // Optional context
      }
      const res = await apiRequest<{ answer: string }>('/api/ai/assistant', {
        method: 'POST',
        token,
        body: { prompt: question, contextSummary },
      });
      setAiHistory((prev) => [...prev, { role: 'assistant', text: res.answer }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка NEXORA AI.');
    } finally {
      setAiLoading(false);
    }
  }

  if (mode === 'nexora-ai') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            NEXORA AI — Інтелектуальний бізнес-асистент
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Стратегічні консультації, технічна архітектура, скрипти переговорів та аналіз задач
            екосистеми
          </p>
        </div>

        {error && (
          <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] p-6 space-y-5">
          <div className="flex flex-wrap gap-2">
            {[
              'Склади план запуску перших 10 продажів для NEXORA DIGITAL LAB за 14 днів',
              'Які функції додати в Telegram-магазин для магазину одягу?',
              'Напиши структуру комерційної пропозиції для СТО',
            ].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAiPrompt(preset)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-cyan-500 cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="min-h-[280px] max-h-[460px] overflow-y-auto space-y-4 p-4 rounded-xl bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
            {aiHistory.length === 0 ? (
              <div className="h-56 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400 text-center">
                Задайте питання щодо стратегії залучення клієнтів, автоматизації або архітектури
                продукту.
              </div>
            ) : (
              aiHistory.map((m, idx) => (
                <div
                  key={idx}
                  className={`p-4 rounded-xl text-sm whitespace-pre-line leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-blue-600 text-white ml-auto max-w-2xl'
                      : 'bg-white dark:bg-[#0C1322] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 max-w-3xl'
                  }`}
                >
                  {m.text}
                </div>
              ))
            )}
            {aiLoading && (
              <div className="text-xs text-cyan-600 dark:text-cyan-400">
                NEXORA AI формує відповідь...
              </div>
            )}
          </div>

          <form onSubmit={handleAskAi} className="flex gap-3">
            <input
              type="text"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="Введіть бізнес-запит або задачу..."
              className="flex-1 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={aiLoading}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              <Send className="w-4 h-4" />
              Надіслати
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        <div className="lg:col-span-8 space-y-2">
          <div className="text-xs font-mono font-semibold text-cyan-600 dark:text-cyan-400">
            NEXORA MOBILE & IoT
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Android-застосунки та управління IoT-пристроями
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Реєстр клієнтських мобільних рішень, інтерфейсів телеметрії та підключеного обладнання.
          </p>
        </div>
        <div className="lg:col-span-4 h-36 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
          <ResilientImage
            src="/src/assets/images/nexora_mobile_iot_1795355843302.jpg"
            alt="NEXORA Mobile & IoT"
            fallbackTitle="Mobile & IoT"
            className="w-full h-full object-cover"
          />
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      <form
        onSubmit={handleCreateProject}
        className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
      >
        <div className="md:col-span-4">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Назва проєкту *
          </label>
          <input
            type="text"
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Android-клієнт для розумної автомийки"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
          />
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Платформа
          </label>
          <select
            value={form.platform}
            onChange={(e) => setForm({ ...form, platform: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
          >
            <option value="Android + IoT">Android + IoT</option>
            <option value="Android App">Android App</option>
            <option value="IoT Telemetry Hub">IoT Telemetry Hub</option>
          </select>
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Клієнт / Тип пристрою
          </label>
          <input
            type="text"
            value={form.client_name}
            onChange={(e) => setForm({ ...form, client_name: e.target.value })}
            placeholder="Назва замовника"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Додати
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {projects.length === 0 ? (
          <div className="md:col-span-2 p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-center text-sm text-slate-500 dark:text-slate-400">
            Проєктів Mobile & IoT поки немає. Додайте перший Android або IoT-проєкт вище.
          </div>
        ) : (
          projects.map((p) => (
            <div
              key={p.id}
              className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs text-cyan-600 dark:text-cyan-400">
                  <Cpu className="w-3.5 h-3.5" />
                  <span>
                    {p.platform} · {formatShortDate(p.created_at)}
                  </span>
                </div>
                <div className="font-bold text-slate-900 dark:text-white">{p.name}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {p.client_name} · {p.device_type}
                </div>
              </div>

              <select
                value={p.status}
                onChange={(e) => handleStatusChange(p.id, e.target.value)}
                className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-medium text-slate-800 dark:text-slate-200"
              >
                <option value="Проєктування">Проєктування</option>
                <option value="Розробка">Розробка</option>
                <option value="Тестування">Тестування</option>
                <option value="У продакшені">У продакшені</option>
              </select>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
