import { useEffect, useState } from 'react';
import { Check, Copy, Save } from 'lucide-react';
import { formatDateTime, formatUah } from '../../lib/api';
import {
  fetchAllServices,
  fetchInvoices,
  payInvoice,
  updateService,
} from '../../lib/firestoreStore';
import type { InvoiceItem, ServiceItem } from '../../types';

interface ServicesCatalogViewProps {
  token: string;
}

export function ServicesCatalogView({ token }: ServicesCatalogViewProps) {
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [draftPrices, setDraftPrices] = useState<Record<string, number>>({});
  const [draftSummaries, setDraftSummaries] = useState<Record<string, string>>({});
  const [draftProblems, setDraftProblems] = useState<Record<string, string>>({});
  const [draftTimelines, setDraftTimelines] = useState<Record<string, string>>({});
  const [draftCtas, setDraftCtas] = useState<Record<string, string>>({});
  const [draftProposals, setDraftProposals] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    try {
      const [list, invList] = await Promise.all([fetchAllServices(), fetchInvoices()]);
      setServices(list);
      setInvoices(invList);
      const prices: Record<string, number> = {};
      const sums: Record<string, string> = {};
      const probs: Record<string, string> = {};
      const times: Record<string, string> = {};
      const ctas: Record<string, string> = {};
      const props: Record<string, string> = {};
      for (const s of list) {
        prices[s.id] = s.price_uah;
        sums[s.id] = s.summary;
        probs[s.id] = s.client_problem || '';
        times[s.id] = s.timeline || '';
        ctas[s.id] = s.cta_label || 'Замовити послугу';
        props[s.id] = s.proposal_template || '';
      }
      setDraftPrices(prices);
      setDraftSummaries(sums);
      setDraftProblems(probs);
      setDraftTimelines(times);
      setDraftCtas(ctas);
      setDraftProposals(props);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка завантаження каталогу.');
    }
  }

  useEffect(() => {
    loadAll();
  }, [token]);

  async function handleSaveService(srv: ServiceItem) {
    setSavingId(srv.id);
    setMessage(null);
    setError(null);
    try {
      await updateService(srv.id, {
        price_uah: draftPrices[srv.id] ?? srv.price_uah,
        summary: draftSummaries[srv.id] ?? srv.summary,
        client_problem: draftProblems[srv.id] ?? srv.client_problem ?? '',
        timeline: draftTimelines[srv.id] ?? srv.timeline ?? '',
        cta_label: draftCtas[srv.id] ?? srv.cta_label ?? 'Замовити послугу',
        proposal_template: draftProposals[srv.id] ?? srv.proposal_template ?? '',
      });
      setMessage(`Послугу «${srv.name}» оновлено та синхронізовано з публічним сайтом.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка збереження послуги.');
    } finally {
      setSavingId(null);
    }
  }

  async function handleToggleActive(srv: ServiceItem) {
    try {
      await updateService(srv.id, { is_active: srv.is_active === 1 ? 0 : 1 });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка зміни статусу.');
    }
  }

  function handleCopyProposal(srv: ServiceItem) {
    const text = (draftProposals[srv.id] || srv.proposal_template || '').trim();
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedId(srv.id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  async function handleMarkInvoicePaid(invoiceId: string) {
    setError(null);
    try {
      await payInvoice(invoiceId, token);
      setMessage('Оплату зафіксовано. Статус замовлення в CRM оновлено.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка підтвердження оплати.');
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Каталог послуг, ціни та рахунки
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Редагування вартості, термінів, описів та шаблонів комерційних пропозицій синхронізується з
          публічним сайтом NEXORA DIGITAL LAB
        </p>
      </div>

      {message && (
        <div className="p-3.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {services.map((srv) => (
          <div
            key={srv.id}
            className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3.5"
          >
            <div className="flex items-center justify-between gap-4">
              <div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {String(srv.sort_order).padStart(2, '0')} · {srv.category} · {srv.billing_type}
                </span>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{srv.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => handleToggleActive(srv)}
                className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                  srv.is_active === 1
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                }`}
              >
                {srv.is_active === 1 ? 'Активна' : 'Прихована'}
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Що отримує клієнт (опис на сайті)
              </label>
              <textarea
                rows={2}
                value={draftSummaries[srv.id] ?? srv.summary}
                onChange={(e) =>
                  setDraftSummaries((prev) => ({ ...prev, [srv.id]: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-800 dark:text-slate-200"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Проблема клієнта (опційно)
              </label>
              <textarea
                rows={2}
                value={draftProblems[srv.id] ?? ''}
                onChange={(e) =>
                  setDraftProblems((prev) => ({ ...prev, [srv.id]: e.target.value }))
                }
                placeholder="Яку бізнес-проблему вирішує послуга..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-800 dark:text-slate-200"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Термін виконання
                </label>
                <input
                  type="text"
                  value={draftTimelines[srv.id] ?? ''}
                  onChange={(e) =>
                    setDraftTimelines((prev) => ({ ...prev, [srv.id]: e.target.value }))
                  }
                  placeholder="Напр. 5–8 робочих днів"
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Заклик на кнопці (CTA)
                </label>
                <input
                  type="text"
                  value={draftCtas[srv.id] ?? 'Замовити послугу'}
                  onChange={(e) =>
                    setDraftCtas((prev) => ({ ...prev, [srv.id]: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Готова комерційна пропозиція
                </label>
                {(draftProposals[srv.id] || '').trim() && (
                  <button
                    type="button"
                    onClick={() => handleCopyProposal(srv)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-600 dark:text-cyan-400 cursor-pointer"
                  >
                    {copiedId === srv.id ? (
                      <Check className="w-3 h-3 text-emerald-500" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    {copiedId === srv.id ? 'Скопійовано' : 'Копіювати КП'}
                  </button>
                )}
              </div>
              <textarea
                rows={3}
                value={draftProposals[srv.id] ?? ''}
                onChange={(e) =>
                  setDraftProposals((prev) => ({ ...prev, [srv.id]: e.target.value }))
                }
                placeholder="Шаблон комерційної пропозиції для швидкої відправки..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-800 dark:text-slate-200"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-500 dark:text-slate-400">Ціна (₴):</label>
                <input
                  type="number"
                  min={0}
                  value={draftPrices[srv.id] ?? srv.price_uah}
                  onChange={(e) =>
                    setDraftPrices((prev) => ({
                      ...prev,
                      [srv.id]: Number(e.target.value || 0),
                    }))
                  }
                  className="w-32 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-white"
                />
              </div>

              <button
                type="button"
                disabled={savingId === srv.id}
                onClick={() => handleSaveService(srv)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingId === srv.id ? 'Збереження...' : 'Зберегти'}
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Invoices & Payments Registry */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Реєстр рахунків і платежів
          </h2>
        </div>

        {invoices.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Виставлених рахунків поки немає. Сформуйте рахунок у картці клієнта в CRM або через AI
            Sales Agent.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Номер</th>
                  <th className="py-3 px-4">Клієнт / Пропозиція</th>
                  <th className="py-3 px-4">Статус</th>
                  <th className="py-3 px-4 text-right">Сума</th>
                  <th className="py-3 px-4 text-right">Оплата</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                      {inv.invoice_number}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {inv.company_name || inv.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{inv.title}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={
                          inv.status === 'Оплачено'
                            ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400 font-medium'
                        }
                      >
                        {inv.status}
                        {inv.paid_at ? ` · ${formatDateTime(inv.paid_at)}` : ''}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatUah(inv.total_amount)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {inv.status !== 'Оплачено' ? (
                        <button
                          type="button"
                          onClick={() => handleMarkInvoicePaid(inv.id)}
                          className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          Зафіксувати оплату
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">Закрито</span>
                      )}
                    </td>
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
