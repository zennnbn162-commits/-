import { useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Link2,
  ListChecks,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, formatDateTime, formatUah } from '../../lib/api';
import { exportLeadsToCsv } from '../../lib/contactImport';
import { buildContactSendLinks } from '../../lib/contactLinks';
import { ContactImportModal } from './ContactImportModal';
import { ContactQueueModal } from './ContactQueueModal';
import { appendStudioSignature, loadStudioBrandCard } from '../../lib/studioBrandCard';
import {
  addLeadInteraction,
  buildLeadReminderSnapshot,
  buildPublicProposalUrl,
  createInvoice,
  createLead,
  deleteInvoice,
  deleteLead,
  fetchAdminPublicProposals,
  fetchInvoices,
  fetchLeads,
  payInvoice,
  publishPublicProposal,
  revokePublicProposal,
  syncLeadRemindersToServer,
  updateLead,
} from '../../lib/firestoreStore';
import { PublicProposalView } from '../PublicProposalView';
import {
  BUSINESS_CATEGORIES,
  LEAD_STATUSES,
  type DailyReminderSummary,
  type InvoiceItem,
  type LeadItem,
  type LeadStatus,
  type ProposalActivityState,
  type PublicProposalItem,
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
  const [sourceFilter, setSourceFilter] = useState<string>('Усі');
  const [searchQ, setSearchQ] = useState('');
  const [selectedLead, setSelectedLead] = useState<LeadItem | null>(null);

  const [showNewModal, setShowNewModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [queueSnapshot, setQueueSnapshot] = useState<{ title: string; leads: LeadItem[] } | null>(null);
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

  const [publicProposals, setPublicProposals] = useState<PublicProposalItem[]>([]);
  const [proposalEvents, setProposalEvents] = useState<Record<string, ProposalActivityState>>({});
  const [busyProposalInvId, setBusyProposalInvId] = useState<string | null>(null);
  const [copiedLinkInvId, setCopiedLinkInvId] = useState<string | null>(null);
  const [previewProposalToken, setPreviewProposalToken] = useState<string | null>(null);

  const [reminderSummary, setReminderSummary] = useState<DailyReminderSummary | null>(null);
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderTime, setReminderTime] = useState('09:00');
  const [reminderStaleDays, setReminderStaleDays] = useState('3');
  const [reminderIncludeStale, setReminderIncludeStale] = useState(true);
  const [reminderBusy, setReminderBusy] = useState(false);

  function applyReminderSummary(summary: DailyReminderSummary | null) {
    if (!summary) return;
    setReminderSummary(summary);
    setReminderEnabled(summary.config.enabled);
    setReminderTime(summary.config.sendTimeKyiv || '09:00');
    setReminderIncludeStale(summary.config.includeStaleProposals);
    setReminderStaleDays(String(summary.config.staleProposalDays || 3));
  }

  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      const [leadsList, invoicesList, proposalsList, eventsRes] = await Promise.all([
        fetchLeads(),
        fetchInvoices(),
        fetchAdminPublicProposals().catch(() => [] as PublicProposalItem[]),
        apiRequest<{
          events?: Record<string, ProposalActivityState> | ProposalActivityState[];
        }>('/api/crm/proposals/events', {
          token,
        }).catch(() => ({ events: {} as Record<string, ProposalActivityState> })),
      ]);
      setLeads(leadsList);
      setInvoices(invoicesList);
      setPublicProposals(proposalsList);

      const eventsMap: Record<string, ProposalActivityState> = {};
      const rawEvents = eventsRes?.events;
      const eventsList = Array.isArray(rawEvents)
        ? rawEvents
        : rawEvents && typeof rawEvents === 'object'
          ? Object.values(rawEvents)
          : [];
      for (const evt of eventsList) {
        if (evt?.token) eventsMap[evt.token] = evt;
      }
      setProposalEvents(eventsMap);

      if (selectedLead) {
        const updated = leadsList.find((l) => l.id === selectedLead.id) || null;
        setSelectedLead(updated);
      }

      syncLeadRemindersToServer(leadsList, token).then((synced) => {
        if (synced) applyReminderSummary(synced);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося завантажити CRM.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    apiRequest<DailyReminderSummary>('/api/crm/reminders', { token })
      .then((summary) => applyReminderSummary(summary))
      .catch(() => {
        // Non-blocking initial summary fetch
      });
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

  async function handlePublishProposalLink(inv: InvoiceItem) {
    if (!selectedLead) return;
    setBusyProposalInvId(inv.id);
    setError(null);
    try {
      const existing = publicProposals.find((p) => p.invoice_id === inv.id);
      const brand = loadStudioBrandCard();
      const published = await publishPublicProposal({
        invoice: inv,
        lead: selectedLead,
        brand,
        existingToken: existing?.shareToken,
      });
      const shareUrl = buildPublicProposalUrl(published.shareToken);
      setPublicProposals((prev) => {
        const next = prev.filter((p) => p.invoice_id !== inv.id);
        return [published, ...next];
      });
      await navigator.clipboard.writeText(shareUrl).catch(() => {});
      setCopiedLinkInvId(inv.id);
      setTimeout(() => setCopiedLinkInvId((curr) => (curr === inv.id ? null : curr)), 2200);
      setWorkflowNotice(
        existing
          ? `Публічну сторінку ${inv.invoice_number} оновлено. Посилання скопійовано.`
          : `Створено публічне посилання для ${inv.invoice_number} і скопійовано в буфер.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося створити публічне посилання.');
    } finally {
      setBusyProposalInvId(null);
    }
  }

  async function handleRevokeProposalLink(shareToken: string, invoiceNumber: string) {
    setError(null);
    try {
      await revokePublicProposal(shareToken, token);
      setPublicProposals((prev) => prev.filter((p) => p.shareToken !== shareToken));
      setProposalEvents((prev) => {
        const copy = { ...prev };
        delete copy[shareToken];
        return copy;
      });
      setWorkflowNotice(`Публічне посилання для ${invoiceNumber} відкликано.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося відкликати посилання.');
    }
  }

  async function handleSaveReminderConfig() {
    setReminderBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; summary: DailyReminderSummary }>(
        '/api/crm/reminders/config',
        {
          method: 'POST',
          token,
          body: {
            enabled: reminderEnabled,
            sendTimeKyiv: reminderTime,
            includeStaleProposals: reminderIncludeStale,
            staleProposalDays: Math.min(30, Math.max(1, Number(reminderStaleDays) || 3)),
          },
        }
      );
      applyReminderSummary(res.summary);
      setWorkflowNotice(
        reminderEnabled
          ? `Щоденні Telegram-нагадування збережено (${reminderTime} за Києвом).`
          : 'Щоденні Telegram-нагадування вимкнено.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося зберегти налаштування нагадувань.');
    } finally {
      setReminderBusy(false);
    }
  }

  async function handleSendReminderNow() {
    setReminderBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; sent: boolean; summary: DailyReminderSummary }>(
        '/api/crm/reminders/send-now',
        {
          method: 'POST',
          token,
          body: { leads: buildLeadReminderSnapshot(leads) },
        }
      );
      applyReminderSummary(res.summary);
      setWorkflowNotice('Зведення по лідах надіслано в Telegram.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося надіслати Telegram-звіт.');
    } finally {
      setReminderBusy(false);
    }
  }

  const availableSources = Array.from(
    new Set(leads.map((l) => (l.source || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'uk'));

  const filteredLeads = leads.filter((l) => {
    const matchStatus = statusFilter === 'Усі' || l.status === statusFilter;
    const matchSource = sourceFilter === 'Усі' || l.source === sourceFilter;
    const q = searchQ.trim().toLowerCase();
    const matchQ =
      !q ||
      l.company_name.toLowerCase().includes(q) ||
      l.contact_name.toLowerCase().includes(q) ||
      l.contact_info.toLowerCase().includes(q);
    return matchStatus && matchSource && matchQ;
  });

  function handleExportCsv() {
    const csv = exportLeadsToCsv(filteredLeads);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexora-crm-contacts-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setWorkflowNotice(`Експортовано контактів у CSV: ${filteredLeads.length}.`);
  }

  function handleOpenQueue() {
    const list = filteredLeads.length > 0 ? filteredLeads : leads.filter((l) => l.status === 'Новий');
    const label =
      sourceFilter !== 'Усі'
        ? sourceFilter
        : statusFilter !== 'Усі'
          ? `Статус: ${statusFilter}`
          : 'Відфільтровані контакти';
    setQueueSnapshot({ title: label, leads: list });
  }

  const selectedLeadInvoices = selectedLead
    ? invoices.filter((inv) => inv.lead_id === selectedLead.id)
    : [];

  if (previewProposalToken) {
    return (
      <div className="-m-4 sm:-m-6 lg:-m-8 print:m-0">
        <PublicProposalView
          shareToken={previewProposalToken}
          isPreview
          onClosePreview={() => setPreviewProposalToken(null)}
        />
      </div>
    );
  }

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

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] hover:border-cyan-500 text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-cyan-500" />
            Завантажити контакти
          </button>
          <button
            type="button"
            disabled={leads.length === 0}
            onClick={handleOpenQueue}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <ListChecks className="w-3.5 h-3.5" />
            Працювати по черзі
          </button>
          <button
            type="button"
            disabled={filteredLeads.length === 0}
            onClick={handleExportCsv}
            title="Експортувати поточний список у CSV"
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] hover:border-cyan-500 text-slate-700 dark:text-slate-200 disabled:opacity-40 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Новий клієнт
          </button>
        </div>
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

      {/* Daily Telegram Lead Reminders Bar */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Bell className="w-4 h-4 text-cyan-500" />
              Щоденні Telegram-нагадування по лідах
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {reminderSummary ? (
                <>
                  Прострочено:{' '}
                  <span
                    className={
                      reminderSummary.overdueCount > 0
                        ? 'font-semibold text-red-600 dark:text-red-400'
                        : 'font-semibold text-slate-700 dark:text-slate-200'
                    }
                  >
                    {reminderSummary.overdueCount}
                  </span>{' '}
                  · На сьогодні:{' '}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {reminderSummary.todayCount}
                  </span>{' '}
                  · КП без відповіді {reminderStaleDays}+ дн.:{' '}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {reminderSummary.staleProposalsCount}
                  </span>
                  {reminderSummary.config.lastSentAt
                    ? ` · Останнє: ${formatDateTime(reminderSummary.config.lastSentAt)}`
                    : ' · Ще не надсилалося'}
                </>
              ) : (
                'Автоматичне ранкове зведення за київським часом (Europe/Kyiv)'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={reminderEnabled}
                onChange={(e) => setReminderEnabled(e.target.checked)}
                className="accent-cyan-600"
              />
              Увімкнено
            </label>

            <input
              type="time"
              value={reminderTime}
              onChange={(e) => setReminderTime(e.target.value)}
              aria-label="Час відправки (Київ)"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] font-mono tabular-nums text-xs text-slate-900 dark:text-white"
            />

            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={reminderIncludeStale}
                onChange={(e) => setReminderIncludeStale(e.target.checked)}
                className="accent-cyan-600"
              />
              КП без відповіді від
            </label>

            <input
              type="number"
              min={1}
              max={30}
              value={reminderStaleDays}
              onChange={(e) => setReminderStaleDays(e.target.value)}
              className="w-14 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] font-mono tabular-nums text-xs text-slate-900 dark:text-white text-center"
              aria-label="Кількість днів без відповіді"
            />
            <span className="text-slate-500 dark:text-slate-400">дн.</span>

            <button
              type="button"
              disabled={reminderBusy}
              onClick={handleSaveReminderConfig}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-cyan-500 disabled:opacity-50 cursor-pointer"
            >
              Зберегти
            </button>

            <button
              type="button"
              disabled={reminderBusy}
              onClick={handleSendReminderNow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Надіслати зараз
            </button>
          </div>
        </div>
        {reminderSummary?.config.lastStatus && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-2">
            Статус розсилки ({reminderSummary.nowTimeKyiv} Київ): {reminderSummary.config.lastStatus}
          </div>
        )}
      </section>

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

        <div className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto">
          {availableSources.length > 0 && (
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              aria-label="Фільтр за джерелом"
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              <option value="Усі">Усі джерела</option>
              {availableSources.map((src) => (
                <option key={src} value={src}>
                  {src}
                </option>
              ))}
            </select>
          )}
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
                      {links.smsHref && (
                        <a
                          href={links.smsHref}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-[11px] font-semibold hover:border-cyan-500"
                        >
                          <ExternalLink className="w-3 h-3" />
                          SMS
                        </a>
                      )}
                      {links.telHref && (
                        <a
                          href={links.telHref}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-semibold hover:border-cyan-500"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Дзвінок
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
                    const linkedProposal = publicProposals.find((p) => p.invoice_id === inv.id);
                    const proposalUrl = linkedProposal
                      ? buildPublicProposalUrl(linkedProposal.shareToken)
                      : '';
                    const proposalEvent = linkedProposal
                      ? proposalEvents[linkedProposal.shareToken]
                      : undefined;
                    const baseProposalText = (inv.ai_proposal_text || '').trim()
                      ? inv.ai_proposal_text.trim()
                      : `Добрий день! Надсилаємо пропозицію від NEXORA DIGITAL LAB:\n${inv.title}\nНомер: ${inv.invoice_number}\nОрієнтовна сума: ${formatUah(inv.total_amount)}`;
                    const proposalText = proposalUrl
                      ? `${baseProposalText}\n\nПереглянути пропозицію / PDF:\n${proposalUrl}`
                      : baseProposalText;
                    const { tgHref, waHref, viberHref, smsHref, mailHref, igHref, fbHref, portalHref, portalLabel } =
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

                        {/* Public Proposal / PDF Share Controls */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyProposalInvId === inv.id}
                              onClick={() => handlePublishProposalLink(inv)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 font-semibold hover:bg-cyan-500/20 disabled:opacity-50 cursor-pointer"
                            >
                              <Link2 className="w-3 h-3" />
                              {busyProposalInvId === inv.id
                                ? 'Публікація...'
                                : copiedLinkInvId === inv.id
                                  ? 'Посилання скопійовано'
                                  : linkedProposal
                                    ? 'Оновити посилання'
                                    : 'Посилання / PDF'}
                            </button>

                            {linkedProposal && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setPreviewProposalToken(linkedProposal.shareToken)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold hover:border-cyan-500 cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  Перегляд / PDF
                                </button>
                                <a
                                  href={proposalUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-medium hover:border-cyan-500"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  Відкрити
                                </a>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRevokeProposalLink(
                                      linkedProposal.shareToken,
                                      inv.invoice_number
                                    )
                                  }
                                  className="px-2 py-1 text-red-600 dark:text-red-400 hover:underline font-medium cursor-pointer"
                                >
                                  Відкликати
                                </button>
                              </>
                            )}
                          </div>

                          {linkedProposal && (
                            <div className="text-slate-500 dark:text-slate-400 tabular-nums">
                              {proposalEvent?.accepted ? (
                                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                  Підтверджено клієнтом ({formatDateTime(proposalEvent.acceptedAt)})
                                  {proposalEvent.acceptedByName
                                    ? ` · ${proposalEvent.acceptedByName}`
                                    : ''}
                                </span>
                              ) : proposalEvent && proposalEvent.viewedCount > 0 ? (
                                <span>
                                  Переглянуто: {proposalEvent.viewedCount} · Останній:{' '}
                                  {formatDateTime(proposalEvent.lastViewedAt)}
                                </span>
                              ) : (
                                <span>Публічне посилання активне · ще не відкрито</span>
                              )}
                            </div>
                          )}
                        </div>
                        {proposalEvent?.accepted && proposalEvent.acceptedComment && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 px-2.5 py-1.5 rounded">
                            Коментар клієнта: {proposalEvent.acceptedComment}
                          </div>
                        )}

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
                          {smsHref && (
                            <a
                              href={smsHref}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-[11px] font-semibold hover:border-cyan-500"
                            >
                              <ExternalLink className="w-3 h-3" />
                              SMS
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

      {showImportModal && (
        <ContactImportModal
          existingLeads={leads}
          onClose={() => setShowImportModal(false)}
          onImported={async ({ count, source }) => {
            setShowImportModal(false);
            setSourceFilter(source);
            setStatusFilter('Новий');
            setWorkflowNotice(
              `Імпортовано контактів у CRM: ${count} (джерело: «${source}»). Натисніть «Працювати по черзі», щоб почати розсилку.`
            );
            await loadData();
          }}
        />
      )}

      {queueSnapshot && (
        <ContactQueueModal
          leads={queueSnapshot.leads}
          title={queueSnapshot.title}
          onClose={() => setQueueSnapshot(null)}
          onChanged={loadData}
          onOpenAiAgentForLead={onOpenAiAgentForLead}
        />
      )}
    </div>
  );
}
