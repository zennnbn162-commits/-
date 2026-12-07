import { useEffect, useState, type FormEvent } from 'react';
import { Cpu, Plus, Send, Smartphone, Trash2, User } from 'lucide-react';
import { apiRequest, formatShortDate } from '../../lib/api';
import {
  createIoTProject,
  deleteIoTProject,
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

const MOBILE_PRESETS = [
  {
    label: 'Android + IoT Автомийка',
    name: 'Android-клієнт для розумної автомийки',
    platform: 'Android + IoT',
    client_name: 'ТОВ «АвтоМийка Про»',
    device_type: 'ESP32 / Контролер постів мийки',
  },
  {
    label: 'Мобільний додаток СТО',
    name: 'Мобільний застосунок запису та статусів ремонту',
    platform: 'iOS + Android',
    client_name: 'TSK MOBILE KHM',
    device_type: 'Смартфон клієнта + планшет майстра',
  },
  {
    label: 'IoT-моніторинг складу',
    name: 'Телеметрія температури та вологості',
    platform: 'IoT Telemetry Hub',
    client_name: 'АгроЛогістика Захід',
    device_type: 'Смарт-сенсори LoRaWAN / MQTT',
  },
];

export function EcosystemModulesView({ token, mode }: EcosystemModulesViewProps) {
  const [projects, setProjects] = useState<IoTMobileProject[]>([]);
  const [form, setForm] = useState({
    name: '',
    platform: 'Android + IoT',
    client_name: '',
    device_type: '',
    telemetry_endpoint: '',
    notes: '',
  });
  const [showAdvancedFields, setShowAdvancedFields] = useState(false);
  const [saving, setSaving] = useState(false);

  const [aiPrompt, setAiPrompt] = useState('');
  const [aiHistory, setAiHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>(
    []
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
    if (!form.name.trim()) {
      setError('Вкажіть назву проєкту.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await createIoTProject({
        name: form.name.trim(),
        platform: form.platform.trim() || 'Android + IoT',
        client_name: form.client_name.trim(),
        device_type: form.device_type.trim() || 'Смарт-контролер / Сенсор',
        telemetry_endpoint: form.telemetry_endpoint.trim(),
        notes: form.notes.trim(),
      });
      setForm({
        name: '',
        platform: 'Android + IoT',
        client_name: '',
        device_type: '',
        telemetry_endpoint: '',
        notes: '',
      });
      setShowAdvancedFields(false);
      setNotice('Проєкт Mobile & IoT успішно додано.');
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося додати проєкт.');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(id: string, status: string) {
    setError(null);
    setNotice(null);
    try {
      await updateIoTProjectStatus(id, status);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити статус проєкту.');
    }
  }

  async function handleDeleteProject(id: string, name: string) {
    setError(null);
    setNotice(null);
    try {
      await deleteIoTProject(id);
      setNotice(`Проєкт «${name}» видалено.`);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося видалити проєкт.');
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
            Мобільні застосунки та управління IoT-пристроями
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Реєстр клієнтських мобільних рішень, платформ, підключених пристроїв та телеметрії.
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
      {notice && (
        <div className="p-3.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      <form
        onSubmit={handleCreateProject}
        className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Новий проєкт Mobile & IoT
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
              Швидке заповнення:
            </span>
            {MOBILE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    name: preset.name,
                    platform: preset.platform,
                    client_name: preset.client_name,
                    device_type: preset.device_type,
                  }))
                }
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] hover:border-cyan-500 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Назва проєкту *
            </label>
            <input
              type="text"
              required
              maxLength={160}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Android-клієнт для розумної автомийки"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Платформа *
            </label>
            <select
              value={form.platform}
              onChange={(e) => setForm({ ...form, platform: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            >
              <option value="Android + IoT">Android + IoT</option>
              <option value="Android App">Android App</option>
              <option value="iOS + Android">iOS + Android</option>
              <option value="iOS App">iOS App</option>
              <option value="IoT Telemetry Hub">IoT Telemetry Hub</option>
              <option value="PWA / Mobile Web">PWA / Mobile Web</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Клієнт *
            </label>
            <input
              type="text"
              required
              maxLength={140}
              value={form.client_name}
              onChange={(e) => setForm({ ...form, client_name: e.target.value })}
              placeholder="Назва компанії або замовника"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Пристрій *
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={form.device_type}
              onChange={(e) => setForm({ ...form, device_type: e.target.value })}
              placeholder="Смартфон, планшет, ESP32, сенсор..."
              list="mobile-device-suggestions"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
            <datalist id="mobile-device-suggestions">
              <option value="Android-смартфон / Планшет" />
              <option value="iPhone / iPad" />
              <option value="ESP32 / Смарт-контролер" />
              <option value="POS-термінал / Сканер" />
              <option value="IoT-сенсор (MQTT / BLE)" />
            </datalist>
          </div>
        </div>

        {showAdvancedFields && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Endpoint телеметрії / API (опційно)
              </label>
              <input
                type="text"
                maxLength={300}
                value={form.telemetry_endpoint}
                onChange={(e) => setForm({ ...form, telemetry_endpoint: e.target.value })}
                placeholder="https://api.example.com/telemetry або mqtt://..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Нотатки / Технічні вимоги (опційно)
              </label>
              <input
                type="text"
                maxLength={1000}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="BLE-синхронізація, push-сповіщення, інтеграція з CRM..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={() => setShowAdvancedFields((v) => !v)}
            className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
          >
            {showAdvancedFields
              ? 'Приховати API-endpoint та нотатки'
              : '+ Додати API-endpoint телеметрії та нотатки'}
          </button>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {saving ? 'Зберігаємо...' : 'Додати проєкт'}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {projects.length === 0 ? (
          <div className="md:col-span-2 p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-center text-sm text-slate-500 dark:text-slate-400">
            Проєктів Mobile & IoT поки немає. Додайте перший мобільний або IoT-проєкт вище.
          </div>
        ) : (
          projects.map((p) => (
            <div
              key={p.id}
              className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Проєкт · {formatShortDate(p.created_at)}
                    </div>
                    <div className="font-bold text-base text-slate-900 dark:text-white mt-0.5">
                      {p.name}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteProject(p.id, p.name)}
                    title="Видалити проєкт"
                    className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200/80 dark:border-slate-800/80 text-xs">
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Cpu className="w-3 h-3 text-cyan-500" />
                      Платформа
                    </div>
                    <div className="font-semibold text-cyan-700 dark:text-cyan-300 mt-0.5 truncate">
                      {p.platform || 'Не вказано'}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <User className="w-3 h-3 text-blue-500" />
                      Клієнт
                    </div>
                    <div className="font-semibold text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                      {p.client_name || 'Не вказано'}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Smartphone className="w-3 h-3 text-emerald-500" />
                      Пристрій
                    </div>
                    <div className="font-semibold text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                      {p.device_type || 'Не вказано'}
                    </div>
                  </div>
                </div>

                {(p.telemetry_endpoint || p.notes) && (
                  <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {p.telemetry_endpoint && (
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        API: {p.telemetry_endpoint}
                      </div>
                    )}
                    {p.notes && <p className="text-xs leading-relaxed">{p.notes}</p>}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Статус реалізації:
                </span>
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
            </div>
          ))
        )}
      </div>
    </div>
  );
}
