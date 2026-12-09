import { useEffect, useState, type FormEvent } from 'react';
import { Copy, ExternalLink, FileText, Plus, Search, Trash2, X } from 'lucide-react';
import { formatDateTime, formatUah } from '../../lib/api';
import { buildContactSendLinks } from '../../lib/contactLinks';
import { appendStudioSignature, loadStudioBrandCard } from '../../lib/studioBrandCard';
import {
  addLeadInteraction,
  createInvoice,
  createLead,
  deleteInvoice,
  deleteLead,
  fetchInvoices,
  fetchLeads,
  payInvoice,
  updateLead,
} from '../../lib/firestoreStore';
import {
  BUSINESS_CATEGORIES,
  LEAD_STATUSES,
  type InvoiceItem,
  type LeadItem,
  type LeadStatus,
} from '../../types';

interface CrmViewProps {
  token: string;
  onOpenAiAgentForLead: (leadId: string) => void;
}

export function CrmView({ token, onOpenAiAgentForLead }: CrmViewProps) {
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>('Усі');
  const [searchQ, setSearchQ] = useState('');
  const [selectedLead, setSelectedLead] = useState<LeadItem | null>(null);

  const [showNewModal, setShowNewModal] = useState(false);
  const [newLeadForm, setNewLeadForm] = useState({
    company_name: '',
    contact_name: '',
    contact_info: '',
    category: BUSINESS_CATEGORIES[0] as string,
    potential_amount: '18000',
    needs: '',
    next_action: 'Первинний дзвінок / повідомлення',
  });

  const [interactionMsg, setInteractionMsg] = useState('');
  const [interactionChannel, setInteractionChannel] = useState('Telegram');
  const [invoiceTitle, setInvoiceTitle] = useState('');
  const [invoiceAmount, setInvoiceAmount] = useState('');
  const [copiedInvId, setCopiedInvId] = useState<string | null>(null);
  const [quickPitch, setQuickPitch] = useState('');
  const [crmNotice, setCrmNotice] = useState<string | null>(null);
  const [workflowNotice, setWorkflowNotice] = useState<string | null>(null);

  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      const [leadsList, invoicesList] = await Promise.all([fetchLeads(), fetchInvoices()]);
      setLeads(leadsList);
      setInvoices(invoicesList);
      if (selectedLead) {
        const updated = leadsList.find((l) => l.id === selectedLead.id) || null;
        setSelectedLead(updated);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося завантажити CRM.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [token]);

  async function handleCreateLead(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setWorkflowNotice(null);
    try {
      const created = await createLead(
        {
          ...newLeadForm,
          potential_amount: Number(newLeadForm.potential_amount || 0),
        },
        token
      );
      const wf = created.workflowStatus;
      if (wf) {
        setWorkflowNotice(
          [
            wf.leadSaved ? 'Лід збережено у CRM' : 'Лід не збережено',
            wf.telegramSent
              ? 'Telegram надіслано'
              : `Telegram: ${wf.telegramError || 'не надіслано'}`,
            wf.crmAutomationOk
              ? 'автоматизація CRM виконана'
              : `CRM-автоматизація: ${wf.crmError || 'не вдалася'}`,
          ].join(' · ')
        );
      } else {
        setWorkflowNotice(`Клієнта «${created.company_name}» збережено у CRM.`);
      }
      setShowNewModal(false);
      setNewLeadForm({
        company_name: '',
        contact_name: '',
        contact_info: '',
        category: BUSINESS_CATEGORIES[0] as string,
        potential_amount: '18000',
        needs: '',
        next_action: 'Первинний дзвінок / повідомлення',
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка створення клієнта.');
    }
  }

  async function handleStatusChange(leadId: string, status: LeadStatus) {
    try {
      await updateLead(leadId, { status });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка оновлення статусу.');
    }
  }

  async function handleUpdateLeadField(
    leadId: string,
    patch: Partial<{ next_action: string; reminder_at: string; contact_info: string }>
  ) {
    try {
      await updateLead(leadId, patch);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка збереження.');
    }
  }

  async function handleAddInteraction(e: FormEvent) {
    e.preventDefault();
    if (!selectedLead || !interactionMsg.trim()) return;
    try {
      await addLeadInteraction(selectedLead.id, {
        channel: interactionChannel,
        message: interactionMsg,
      });
      setInteractionMsg('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка додавання запису.');
    }
  }

  async function handleCreateInvoice(e: FormEvent) {
    e.preventDefault();
    if (!selectedLead) return;
    const amount = Number(invoiceAmount || selectedLead.potential_amount || 0);
    if (amount <= 0) {
      setError('Вкажіть коректну суму рахунку.');
      return;
    }
    try {
      await createInvoice({
        leadId: selectedLead.id,
        title: invoiceTitle || `Комерційна пропозиція для ${selectedLead.company_name}`,
        totalAmount: amount,
        aiProposalText: selectedLead.ai_analysis || '',
      });
      setInvoiceTitle('');
      setInvoiceAmount('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося сформувати рахунок.');
    }
  }

  async function handlePayInvoice(invoiceId: string) {
    try {
      await payInvoice(invoiceId, token);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка фіксації оплати.');
    }
  }

  async function handleDeleteLead(leadId: string) {
    setError(null);
    setWorkflowNotice(null);
    try {
      const deleted = await deleteLead(leadId, token);
      setWorkflowNotice(deleted.message);
      if (selectedLead?.id === leadId) setSelectedLead(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка видалення.');
    }
  }

  async function handleDeleteInvoice(invoiceId: string) {
    setError(null);
    setWorkflowNotice(null);
    try {
      const out = await deleteInvoice(invoiceId, token);
      setWorkflowNotice(out.message);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося видалити рахунок.');
    }
  }

  const filteredLeads = leads.filter((l) => {
    const matchStatus = statusFilter === 'Усі' || l.status === statusFilter;
    const q = searchQ.trim().toLowerCase();
    const matchQ =
      !q ||
      l.company_name.toLowerCase().includes(q) ||
      l.contact_name.toLowerCase().includes(q) ||
      l.contact_info.toLowerCase().includes(q);
    return matchStatus && matchQ;
  });

  const selectedLeadInvoices = selectedLead
    ? invoices.filter((inv) => inv.lead_id === selectedLead.id)
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            CRM, пропозиції та облік оплат
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Повний цикл угоди: Новий → Контакт → Переговори → Пропозиція → Замовлення → Оплата
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Новий клієнт
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {workflowNotice && (
        <div className="p-3.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span>{workflowNotice}</span>
          <button type="button" onClick={() => setWorkflowNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0C1322] border border-slate-200 dark:border-slate-800">
          {['Усі', ...LEAD_STATUSES].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === st
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Пошук компанії або контакту..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
          />
        </div>
      </div>

      {/* Main Split: Table + Detail Card */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div
          className={`${
            selectedLead ? 'xl:col-span-7' : 'xl:col-span-12'
          } rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden`}
        >
          {loading && leads.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">Завантаження CRM...</div>
          ) : filteredLeads.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Клієнтів за обраним фільтром поки немає. Додайте клієнта вручну або через Пошук лідів.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Компанія / Контакт</th>
                    <th className="py-3 px-4">Категорія</th>
                    <th className="py-3 px-4">Статус</th>
                    <th className="py-3 px-4 text-right">Сума</th>
                    <th className="py-3 px-4 text-right">Дії</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                  {filteredLeads.map((lead) => {
                    const active = selectedLead?.id === lead.id;
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => {
                          setSelectedLead(lead);
                          setCrmNotice(null);
                          const basePitch = `Добрий день${lead.contact_name && lead.contact_name !== lead.company_name ? `, ${lead.contact_name}` : ''}! Це NEXORA DIGITAL LAB.\n\nПо вашому запиту (${lead.company_name}) можемо підготувати рішення під ключ${lead.potential_amount ? ` (орієнтовно від ${formatUah(lead.potential_amount)})` : ''}. Підкажіть, зручно обговорити деталі та показати прототип?`;
                          setQuickPitch(appendStudioSignature(basePitch, loadStudioBrandCard()));
                        }}
                        className={`cursor-pointer transition-colors ${
                          active
                            ? 'bg-cyan-500/10'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-900/40'
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {lead.company_name}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {lead.contact_info} · {lead.source}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {lead.category}
                        </td>
                        <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                          <select
                            value={lead.status}
                            onChange={(e) =>
                              handleStatusChange(lead.id, e.target.value as LeadStatus)
                            }
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-medium text-slate-800 dark:text-slate-200"
                          >
                            {LEAD_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatUah(lead.potential_amount)}
                        </td>
                        <td
                          className="py-3 px-4 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => handleDeleteLead(lead.id)}
                            title="Видалити картку"
                            className="p-1.5 rounded hover:bg-red-500/10 text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Client Detail Drawer */}
        {selectedLead && (
          <div
            key={selectedLead.id}
            className="xl:col-span-5 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="text-xs text-cyan-600 dark:text-cyan-400 font-semibold">
                  {selectedLead.category} · {selectedLead.source}
                </span>
                <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                  {selectedLead.company_name}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedLead.contact_name} · {selectedLead.contact_info}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLead(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm border-t border-slate-100 dark:border-slate-800 pt-4">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  Потреби клієнта
                </div>
                <p className="text-slate-700 dark:text-slate-200 whitespace-pre-line">
                  {selectedLead.needs || 'Не вказано'}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  Контакт клієнта (можна редагувати: @telegram, телефон, email, URL)
                </label>
                <input
                  type="text"
                  defaultValue={selectedLead.contact_info}
                  onBlur={(e) => {
                    const nextContact = e.target.value.trim();
                    if (nextContact && nextContact !== selectedLead.contact_info) {
                      handleUpdateLeadField(selectedLead.id, { contact_info: nextContact });
                    }
                  }}
                  placeholder="+380..., @username, email або https://..."
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Наступна дія
                  </label>
                  <input
                    type="text"
                    defaultValue={selectedLead.next_action}
                    onBlur={(e) => {
                      if (e.target.value !== selectedLead.next_action) {
                        handleUpdateLeadField(selectedLead.id, { next_action: e.target.value });
                      }
                    }}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Нагадування
                  </label>
                  <input
                    type="date"
                    defaultValue={selectedLead.reminder_at}
                    onChange={(e) =>
                      handleUpdateLeadField(selectedLead.id, { reminder_at: e.target.value })
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Quick direct send bar right in CRM */}
              {(() => {
                const links = buildContactSendLinks(
                  selectedLead.contact_info,
                  quickPitch,
                  `Пропозиція для ${selectedLead.company_name} — NEXORA DIGITAL LAB`
                );
                return (
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] space-y-2.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Швидка відправка пропозиції клієнту
                    </div>
                    <textarea
                      rows={3}
                      value={quickPitch}
                      onChange={(e) => setQuickPitch(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs text-slate-900 dark:text-white"
                    />
                    {crmNotice && (
                      <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                        {crmNotice}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(quickPitch);
                          setCrmNotice('Текст пропозиції скопійовано.');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        Копіювати
                      </button>
                      {links.tgHref && (
                        <a
                          href={links.tgHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-[11px] font-semibold hover:bg-sky-500/20"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Telegram
                        </a>
                      )}
                      {links.waHref && (
                        <a
                          href={links.waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] font-semibold hover:bg-emerald-500/20"
                        >
                          <ExternalLink className="w-3 h-3" />
                          WhatsApp
                        </a>
                      )}
                      {links.viberHref && (
                        <a
                          href={links.viberHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            navigator.clipboard.writeText(quickPitch);
                            setCrmNotice('Текст скопійовано — вставте у Viber.');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-400 text-[11px] font-semibold hover:bg-purple-500/20"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Viber
                        </a>
                      )}
                      {links.mailHref && (
                        <a
                          href={links.mailHref}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-[11px] font-semibold hover:bg-indigo-500/20"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Email
                        </a>
                      )}
                      {links.igHref && (
                        <a
                          href={links.igHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            navigator.clipboard.writeText(quickPitch);
                            setCrmNotice('Текст скопійовано — вставте в Instagram Direct.');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-pink-500/40 bg-pink-500/10 text-pink-600 dark:text-pink-400 text-[11px] font-semibold hover:bg-pink-500/20"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Instagram
                        </a>
                      )}
                      {links.fbHref && (
                        <a
                          href={links.fbHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            navigator.clipboard.writeText(quickPitch);
                            setCrmNotice('Текст скопійовано — вставте у Facebook.');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400 text-[11px] font-semibold hover:bg-blue-500/20"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Facebook
                        </a>
                      )}
                      {links.portalHref && (
                        <a
                          href={links.portalHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            navigator.clipboard.writeText(quickPitch);
                            setCrmNotice('Текст скопійовано — вставте на відкритій сторінці.');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-500/20"
                        >
                          <ExternalLink className="w-3 h-3" />
                          {links.portalLabel}
                        </a>
                      )}
                    </div>
                    {links.hint && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-300">
                        {links.hint}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onOpenAiAgentForLead(selectedLead.id)}
                  className="w-full py-2 px-4 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  Запустити AI Sales Agent для цього клієнта
                </button>
              </div>
            </div>

            {/* Invoices & Payment Recording */}
            <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-cyan-500" />
                Рахунки та фіксація оплат
              </h3>

              {selectedLeadInvoices.length > 0 && (
                <div className="space-y-2">
                  {selectedLeadInvoices.map((inv) => {
                    const proposalText = (inv.ai_proposal_text || '').trim()
                      ? inv.ai_proposal_text.trim()
                      : `Добрий день! Надсилаємо пропозицію від NEXORA DIGITAL LAB:\n${inv.title}\nНомер: ${inv.invoice_number}\nОрієнтовна сума: ${formatUah(inv.total_amount)}`;
                    const { tgHref, waHref, viberHref, mailHref, igHref, fbHref, portalHref, portalLabel } =
                      buildContactSendLinks(
                        selectedLead.contact_info,
                        proposalText,
                        `${inv.title} (${inv.invoice_number}) — NEXORA DIGITAL LAB`
                      );

                    return (
                      <div
                        key={inv.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white">
                              {inv.invoice_number} · {formatUah(inv.total_amount)}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {inv.title} · {inv.status}
                              {inv.paid_at ? ` (${formatDateTime(inv.paid_at)})` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {inv.status !== 'Оплачено' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handlePayInvoice(inv.id)}
                                  className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  Підтвердити оплату
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteInvoice(inv.id)}
                                  title="Видалити рахунок без видалення клієнта"
                                  className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-red-500 hover:border-red-500/40 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                                Оплачено
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(proposalText);
                              setCopiedInvId(inv.id);
                              setTimeout(() => setCopiedInvId(null), 1800);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            {copiedInvId === inv.id ? 'Скопійовано' : 'Копіювати'}
                          </button>
                          {tgHref && (
                            <a
                              href={tgHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-[11px] font-semibold hover:bg-sky-500/20"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Telegram
                            </a>
                          )}
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] font-semibold hover:bg-emerald-500/20"
                            >
                              <ExternalLink className="w-3 h-3" />
                              WhatsApp
                            </a>
                          )}
                          {viberHref && (
                            <a
                              href={viberHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => navigator.clipboard.writeText(proposalText)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-400 text-[11px] font-semibold hover:bg-purple-500/20"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Viber
                            </a>
                          )}
                          {mailHref && (
                            <a
                              href={mailHref}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-[11px] font-semibold hover:bg-indigo-500/20"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Email
                            </a>
                          )}
                          {igHref && (
                            <a
                              href={igHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => navigator.clipboard.writeText(proposalText)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-pink-500/40 bg-pink-500/10 text-pink-600 dark:text-pink-400 text-[11px] font-semibold hover:bg-pink-500/20"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Instagram
                            </a>
                          )}
                          {fbHref && (
                            <a
                              href={fbHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => navigator.clipboard.writeText(proposalText)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400 text-[11px] font-semibold hover:bg-blue-500/20"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Facebook
                            </a>
                          )}
                          {portalHref && (
                            <a
                              href={portalHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => navigator.clipboard.writeText(proposalText)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-500/20"
                            >
                              <ExternalLink className="w-3 h-3" />
                              {portalLabel}
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <form onSubmit={handleCreateInvoice} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={invoiceTitle}
                  onChange={(e) => setInvoiceTitle(e.target.value)}
                  placeholder="Назва пропозиції або пакету"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
                />
                <input
                  type="number"
                  min={1}
                  value={invoiceAmount}
                  onChange={(e) => setInvoiceAmount(e.target.value)}
                  placeholder={String(selectedLead.potential_amount || 18000)}
                  className="w-28 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  Виставити рахунок
                </button>
              </form>
            </div>

            {/* Negotiation History */}
            <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Історія переговорів
              </h3>
              <form onSubmit={handleAddInteraction} className="space-y-2">
                <div className="flex gap-2">
                  <select
                    value={interactionChannel}
                    onChange={(e) => setInteractionChannel(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="Telegram">Telegram</option>
                    <option value="Дзвінок">Дзвінок</option>
                    <option value="Email">Email</option>
                    <option value="Зустріч">Зустріч</option>
                  </select>
                  <input
                    type="text"
                    value={interactionMsg}
                    onChange={(e) => setInteractionMsg(e.target.value)}
                    placeholder="Зафіксувати результат переговорів..."
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Додати
                  </button>
                </div>
              </form>

              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {(selectedLead.interactions || []).map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-100 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center justify-between text-slate-400 mb-1">
                      <span>
                        {item.author} · {item.channel}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatDateTime(item.created_at)}
                      </span>
                    </div>
                    <div className="text-slate-700 dark:text-slate-200 whitespace-pre-line">
                      {item.message}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Create Lead Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Додати клієнта в CRM
              </h2>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateLead} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={newLeadForm.company_name}
                  onChange={(e) =>
                    setNewLeadForm({ ...newLeadForm, company_name: e.target.value })
                  }
                  placeholder="Назва компанії *"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  value={newLeadForm.contact_name}
                  onChange={(e) =>
                    setNewLeadForm({ ...newLeadForm, contact_name: e.target.value })
                  }
                  placeholder="Контактна особа"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={newLeadForm.contact_info}
                  onChange={(e) =>
                    setNewLeadForm({ ...newLeadForm, contact_info: e.target.value })
                  }
                  placeholder="Telegram / Телефон / Email *"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
                />
                <input
                  type="number"
                  min={0}
                  value={newLeadForm.potential_amount}
                  onChange={(e) =>
                    setNewLeadForm({ ...newLeadForm, potential_amount: e.target.value })
                  }
                  placeholder="Потенційна сума (₴)"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm font-mono tabular-nums text-slate-900 dark:text-white"
                />
              </div>
              <select
                value={newLeadForm.category}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, category: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
              >
                {BUSINESS_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <textarea
                rows={3}
                value={newLeadForm.needs}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, needs: e.target.value })}
                placeholder="Потреби та деталі запиту..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
              />
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Скасувати
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Створити картку
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
