import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  Send,
} from 'lucide-react';
import { apiRequest, formatUah } from '../../lib/api';
import { buildContactSendLinks } from '../../lib/contactLinks';
import {
  appendStudioSignature,
  formatStudioSignature,
  loadStudioBrandCard,
  pickRecommendedMiniBanner,
  PROMO_MINI_BANNERS,
  renderBrandedMiniBannerToCanvas,
  saveStudioBrandCard,
  stripStudioSignature,
  type StudioBrandCard,
} from '../../lib/studioBrandCard';
import {
  addLeadInteraction,
  createInvoice,
  fetchAllServices,
  fetchLeads,
  updateLead,
} from '../../lib/firestoreStore';
import type { LeadItem, ServiceItem } from '../../types';

interface SalesAgentResult {
  needsAnalysis: string;
  recommendedServices: string[];
  estimatedBudgetUah: number;
  commercialProposal: string;
  outreachMessage: string;
  objectionHandlers: Array<{ objection: string; reply: string }>;
}

function normalizeSalesAgentResult(
  raw: unknown,
  fallbackBudget = 14000
): SalesAgentResult {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const recommendedServices = Array.isArray(obj.recommendedServices)
    ? obj.recommendedServices.filter(
        (s): s is string => typeof s === 'string' && s.trim().length > 0
      )
    : [];
  const objectionHandlers = Array.isArray(obj.objectionHandlers)
    ? obj.objectionHandlers
        .filter((h): h is Record<string, unknown> => Boolean(h) && typeof h === 'object')
        .map((h) => ({
          objection: typeof h.objection === 'string' ? h.objection : '',
          reply: typeof h.reply === 'string' ? h.reply : '',
        }))
        .filter((h) => h.objection || h.reply)
    : [];
  const budget = Number(obj.estimatedBudgetUah);
  return {
    needsAnalysis: typeof obj.needsAnalysis === 'string' ? obj.needsAnalysis : '',
    recommendedServices,
    estimatedBudgetUah:
      Number.isFinite(budget) && budget > 0 ? Math.round(budget) : fallbackBudget,
    commercialProposal:
      typeof obj.commercialProposal === 'string' ? obj.commercialProposal : '',
    outreachMessage:
      typeof obj.outreachMessage === 'string' ? obj.outreachMessage : '',
    objectionHandlers,
  };
}

function buildCampaignTemplateResult(
  lead: LeadItem,
  availableServices: ServiceItem[]
): SalesAgentResult {
  const tgBotService =
    availableServices.find((s) => s.id === 'srv_tg_bot') || availableServices[0];
  const budget = lead.potential_amount || tgBotService?.price_uah || 14000;
  const lowerName = lead.company_name.toLowerCase();
  const lowerCat = lead.category.toLowerCase();
  const isMobileTire =
    lowerCat.includes('сто') ||
    lowerName.includes('tsk') ||
    lowerName.includes('шиномонтаж');

  if (isMobileTire) {
    const outreachMessage = `Добрий день! 👋

Я представляю NEXORA DIGITAL LAB. Ми займаємося розробкою Telegram-ботів та автоматизацією бізнес-процесів.

Для мобільного шиномонтажу ${lead.company_name} можна зробити Telegram-бота, через якого клієнт зможе оформити заявку на виїзд, вказати автомобіль, розмір коліс, адресу або геолокацію та номер телефону.

Це дозволить зручніше приймати заявки та скоротити час на уточнення деталей у переписках.

Можу безкоштовно підготувати короткий прототип того, як такий бот міг би працювати саме для вашого шиномонтажу.

Якщо цікаво — покажу 🙂`;

    const commercialProposal = `КОМЕРЦІЙНА ПРОПОЗИЦІЯ — NEXORA DIGITAL LAB
Клієнт: ${lead.company_name} (${lead.contact_info})
Продукт: Telegram-бот для прийому заявок на виїзний шиномонтаж

1. Задача, яку вирішуємо:
${lead.needs || 'Прийом термінових заявок на виїзд із точною геолокацією, параметрами авто та розміром коліс без тривалих уточнень у дзвінках.'}

2. Покроковий сценарій для клієнта (6 кроків):
1) Вибір послуги (заміна / ремонт проколу / балансування).
2) Марка та модель автомобіля.
3) Радіус і розмір коліс.
4) Передача точної геолокації в Telegram або адреси.
5) Номер телефону в 1 клік.
6) Миттєве підтвердження заявки та сповіщення майстра в Telegram.

3. Термін та вартість:
- Запуск прототипу та налаштування: ${tgBotService?.timeline || '5–8 робочих днів'}.
- Орієнтовна вартість: ${formatUah(budget)}.`;

    return {
      needsAnalysis: `Високий потенціал автоматизації логістики виїзду для ${lead.company_name}. Бот прибирає ручні уточнення маршруту, марки авто та діаметра коліс, одразу формуючи готову картку виїзду в Telegram.`,
      recommendedServices: [tgBotService?.name || 'Telegram-боти для бізнесу'],
      estimatedBudgetUah: budget,
      commercialProposal,
      outreachMessage,
      objectionHandlers: [
        {
          objection: 'Нам зручніше приймати заявки по телефону.',
          reply:
            'Коли водій у стресі на трасі або на парковці, він часто не може пояснити точну адресу. У Telegram клієнт за 30 секунд скидає геолокацію та розмір шин, а ви все одно бачите його телефон і можете передзвонити вже з готовим розумінням виїзду.',
        },
        {
          objection: 'Зараз немає часу розбиратися із запуском.',
          reply:
            'Ми беремо на себе сценарій і налаштування під ключ. Спочатку безкоштовно покажемо готовий візуальний прототип саме для TSK MOBILE KHM, і ви оціните його за 2 хвилини.',
        },
      ],
    };
  }

  const outreachMessage = `Добрий день! 👋

Я представляю NEXORA DIGITAL LAB. Ми допомагаємо бізнесам автоматизувати запис клієнтів, заявки та відповіді на типові запитання через Telegram.

Побачив ${lead.company_name} і хотів запропонувати невелике рішення: Telegram-бот, через який клієнт зможе переглянути послуги, залишити заявку на запис та отримати інформацію без очікування відповіді адміністратора.

Можу безкоштовно показати, як такий бот міг би виглядати саме для вашого бізнесу, без зобов'язань.

Якщо цікаво — підготую короткий приклад 🙂`;

  const baseTemplate =
    tgBotService?.proposal_template ||
    `КОМЕРЦІЙНА ПРОПОЗИЦІЯ — NEXORA DIGITAL LAB
Послуга: Telegram-бот для запису клієнтів і заявок

1. Задача:
Автоматизуємо відповіді на типові питання про послуги та ціни, прийом заявок на запис 24/7 і сповіщення адміністратора.

2. Результат:
- Готовий Telegram-бот із каталогом послуг, прайсом і записом у 3 кліки;
- Зменшення навантаження на адміністратора в Instagram та месенджерах;
- Запуск за ${tgBotService?.timeline || '5–8 робочих днів'}.`;

  const commercialProposal = `Для компанії: ${lead.company_name} (${lead.contact_info})
Оцінка бюджету: ${formatUah(budget)}

${baseTemplate}`;

  return {
    needsAnalysis: `Для ${lead.company_name} (${lead.category}) основна точка росту — зняти повторювані запити щодо прайсу, послуг та вільних годин. Індивідуальний Telegram-бот дозволяє клієнту записатися самостійно, навіть у позаробочий час. ${lead.needs ? `Деталі запиту: ${lead.needs}` : ''}`,
    recommendedServices: [tgBotService?.name || 'Telegram-боти для бізнесу'],
    estimatedBudgetUah: budget,
    commercialProposal,
    outreachMessage,
    objectionHandlers: [
      {
        objection: 'У нас вже є адміністратор в Instagram, нам достатньо.',
        reply:
          'Бот не замінює адміністратора, а забирає 70% однотипних питань про ціни й адреси та приймає заявки вночі або коли адміністратор зайнятий з клієнтом. Пропоную спершу подивитися безкоштовний приклад саме під ваші послуги.',
      },
      {
        objection: 'Одразу бюджет 14 000 ₴ — це дорого.',
        reply:
          'На першому етапі ми не просимо передоплати — безкоштовно покажемо візуальний прототип бота для вашого салону/студії, щоб ви побачили сценарій наживо і порахували економію часу адміністратора.',
      },
    ],
  };
}

interface SalesAgentViewProps {
  token: string;
  initialLeadId?: string | null;
  onGoToCrm: () => void;
}

export function SalesAgentView({
  token,
  initialLeadId,
  onGoToCrm,
}: SalesAgentViewProps) {
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [selectedLeadId, setSelectedLeadId] = useState<string>(initialLeadId || '');
  const [loadingLeads, setLoadingLeads] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<SalesAgentResult | null>(null);
  const [outreachDraft, setOutreachDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedBanner, setCopiedBanner] = useState(false);

  const [brandCard, setBrandCard] = useState<StudioBrandCard>(() => loadStudioBrandCard());
  const [brandPanelOpen, setBrandPanelOpen] = useState(false);
  const [includeSignature, setIncludeSignature] = useState(true);
  const [attachBanner, setAttachBanner] = useState(true);
  const miniBannerCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    Promise.all([
      fetchLeads(),
      fetchAllServices(),
      apiRequest<{ landingUrl?: string }>('/api/billboard/autopilot', { token }).catch(() => null),
    ])
      .then(([list, srvList, bbStatus]) => {
        setLeads(list);
        setServices(srvList.filter((s) => s.is_active === 1));
        if (bbStatus?.landingUrl) {
          setBrandCard((prev) => {
            const next = loadStudioBrandCard(bbStatus.landingUrl);
            if (!prev.phones && next.websiteUrl !== prev.websiteUrl) {
              saveStudioBrandCard(next);
              return next;
            }
            return prev;
          });
        }
        if (initialLeadId) {
          setSelectedLeadId(initialLeadId);
        } else if (list.length > 0 && !selectedLeadId) {
          setSelectedLeadId(list[0].id);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Не вдалося завантажити список клієнтів.');
      })
      .finally(() => setLoadingLeads(false));
  }, [token, initialLeadId]);

  const currentLead = leads.find((l) => l.id === selectedLeadId);

  const activeMiniBanner = useMemo(() => {
    const hint = [
      currentLead?.category || '',
      currentLead?.company_name || '',
      currentLead?.needs || '',
      ...(result?.recommendedServices || []),
    ].join(' ');
    return pickRecommendedMiniBanner(hint, brandCard.promoBannerId);
  }, [currentLead, result, brandCard.promoBannerId]);

  useEffect(() => {
    const canvas = miniBannerCanvasRef.current;
    if (!canvas || !result) return;
    renderBrandedMiniBannerToCanvas(canvas, {
      card: brandCard,
      banner: activeMiniBanner,
      offerTitle: result.recommendedServices[0] || activeMiniBanner.defaultOffer,
      clientName: currentLead?.company_name,
      budgetLabel: result.estimatedBudgetUah
        ? `Від ${formatUah(result.estimatedBudgetUah)}`
        : undefined,
    });
  }, [result, brandCard, activeMiniBanner, currentLead]);

  function applySignatureIfEnabled(text: string, enabled = includeSignature, card = brandCard): string {
    return enabled ? appendStudioSignature(text, card) : stripStudioSignature(text);
  }

  function updateBrandCardField(patch: Partial<StudioBrandCard>) {
    setBrandCard((prev) => {
      const next = { ...prev, ...patch };
      saveStudioBrandCard(next);
      if (includeSignature) {
        setOutreachDraft((draft) =>
          draft.trim() ? appendStudioSignature(draft, next) : draft
        );
      }
      return next;
    });
  }

  function handleApplyCampaignTemplate() {
    if (!currentLead) return;
    setError(null);
    const tplResult = buildCampaignTemplateResult(currentLead, services);
    setResult(tplResult);
    setOutreachDraft(applySignatureIfEnabled(tplResult.outreachMessage));
    setStatusMessage(
      `Підставлено готовий шаблон кампанії для «${currentLead.company_name}» з контактами студії та міні-банером. Відредагуйте за потреби та надішліть.`
    );
  }

  async function handleAnalyzeLead() {
    if (!selectedLeadId || !currentLead) return;
    setGenerating(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await apiRequest<SalesAgentResult>('/api/ai/sales-agent', {
        method: 'POST',
        token,
        body: {
          companyName: currentLead.company_name,
          contactName: currentLead.contact_name,
          category: currentLead.category,
          needs: currentLead.needs,
          potentialAmount: currentLead.potential_amount,
          availableServices: services.map((s) => ({
            name: s.name,
            price_uah: s.price_uah,
            billing_type: s.billing_type,
            client_problem: s.client_problem,
            timeline: s.timeline,
          })),
        },
      });
      const normalized = normalizeSalesAgentResult(
        res,
        currentLead.potential_amount || 14000
      );
      if (normalized.needsAnalysis) {
        await updateLead(selectedLeadId, { ai_analysis: normalized.needsAnalysis });
      }
      setResult(normalized);
      setOutreachDraft(applySignatureIfEnabled(normalized.outreachMessage));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка AI Sales Agent.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveAsProposalInvoice() {
    if (!selectedLeadId || !result) return;
    setError(null);
    const servicesList = Array.isArray(result.recommendedServices)
      ? result.recommendedServices
      : [];
    const proposalTitle =
      servicesList.length > 0
        ? `КП: ${servicesList.slice(0, 2).join(' + ')}`
        : `КП для ${currentLead?.company_name || 'клієнта'}`;
    try {
      await createInvoice({
        leadId: selectedLeadId,
        title: proposalTitle,
        totalAmount: result.estimatedBudgetUah || 14000,
        aiProposalText: applySignatureIfEnabled(result.commercialProposal || ''),
      });
      setStatusMessage('Комерційну пропозицію (з контактами студії) та рахунок збережено в CRM.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка створення рахунку.');
    }
  }

  async function handleConfirmedSend() {
    if (!selectedLeadId || !currentLead || !outreachDraft.trim()) return;
    setError(null);
    try {
      const bannerDataUrl =
        attachBanner && miniBannerCanvasRef.current
          ? miniBannerCanvasRef.current.toDataURL('image/jpeg', 0.9)
          : '';
      const res = await apiRequest<{ deliveryNote: string }>('/api/ai/send-outreach', {
        method: 'POST',
        token,
        body: {
          companyName: currentLead.company_name,
          contactInfo: currentLead.contact_info,
          message: outreachDraft,
          confirmed: true,
          channel: 'Telegram',
          bannerImagePath: attachBanner ? activeMiniBanner.imagePath : '',
          bannerDataUrl,
        },
      });
      await addLeadInteraction(selectedLeadId, {
        author: 'AI Sales Agent (підтверджено)',
        channel: 'Telegram',
        message: `${outreachDraft}\n\n[${res.deliveryNote}]`,
      });
      if (currentLead.status === 'Новий') {
        await updateLead(selectedLeadId, { status: 'Контакт' });
        setLeads((prev) =>
          prev.map((l) => (l.id === selectedLeadId ? { ...l, status: 'Контакт' } : l))
        );
      }
      setConfirmSendOpen(false);
      setStatusMessage(res.deliveryNote);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося зафіксувати відправлення.');
    }
  }

  function handleCopyProposal() {
    if (!result) return;
    navigator.clipboard.writeText(applySignatureIfEnabled(result.commercialProposal));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function handleCopyMiniBannerImage() {
    const canvas = miniBannerCanvasRef.current;
    if (!canvas) return;
    setError(null);
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error('ClipboardItem unsupported');
      }
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) throw new Error('Blob failed');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopiedBanner(true);
      setStatusMessage('Міні-банер скопійовано як картинку — натисніть Ctrl+V у Telegram / WhatsApp / Viber.');
      setTimeout(() => setCopiedBanner(false), 2000);
    } catch {
      handleDownloadMiniBanner();
      setStatusMessage(
        'Ваш браузер не дозволяє копіювати зображення напряму в буфер — міні-банер одразу збережено як файл JPG.'
      );
    }
  }

  function handleDownloadMiniBanner() {
    const canvas = miniBannerCanvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    const link = document.createElement('a');
    link.href = dataUrl;
    const slug = (currentLead?.company_name || 'nexora')
      .toLowerCase()
      .replace(/[^a-z0-9а-яіїєґ]+/gi, '-')
      .slice(0, 30);
    link.download = `nexora-kp-banner-${slug}.jpg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          AI Sales Agent — Аналіз клієнтів та переговори
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Підбір послуг NEXORA, генерація персональної комерційної пропозиції, повідомлень та
          відповідей на заперечення з підтвердженням відправлення
        </p>
      </div>

      {/* Control Bar */}
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col lg:flex-row items-stretch lg:items-end gap-3">
        <div className="flex-1">
          <label
            htmlFor="agent-lead-select"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Оберіть клієнта з CRM
          </label>
          {loadingLeads ? (
            <div className="h-10 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
          ) : leads.length === 0 ? (
            <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-sm text-slate-500">
              <span>У CRM ще немає клієнтів</span>
              <button
                type="button"
                onClick={onGoToCrm}
                className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 underline cursor-pointer"
              >
                Перейти до CRM
              </button>
            </div>
          ) : (
            <select
              id="agent-lead-select"
              value={selectedLeadId}
              onChange={(e) => {
                setSelectedLeadId(e.target.value);
                setResult(null);
                setOutreachDraft('');
                setError(null);
                setStatusMessage(null);
              }}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            >
              {leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.company_name} ({l.category} · {l.status})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={!selectedLeadId || generating}
            onClick={handleApplyCampaignTemplate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-slate-800 dark:text-slate-100 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            <FileCheck2 className="w-4 h-4 text-cyan-500" />
            Шаблон кампанії (без AI)
          </button>

          <button
            type="button"
            disabled={!selectedLeadId || generating}
            onClick={handleAnalyzeLead}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            <Bot className="w-4 h-4" />
            {generating ? 'Аналізуємо...' : 'Сформувати КП через AI'}
          </button>
        </div>
      </div>

      {/* Studio Business Card & Auto-Signature Settings */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <Building2 className="w-4 h-4 text-cyan-500 shrink-0" />
            <span className="font-bold text-slate-900 dark:text-white">
              Автопідпис студії у КП та повідомленнях:
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              {brandCard.websiteUrl || 'сайт'} ·{' '}
              {brandCard.phones ? brandCard.phones : 'телефон ще не вказано'} · {brandCard.telegram}
            </span>
            {!brandCard.phones.trim() && (
              <button
                type="button"
                onClick={() => setBrandPanelOpen(true)}
                className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold text-[11px] cursor-pointer"
              >
                + Додати ваш номер телефону
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSignature}
                onChange={(e) => {
                  const nextVal = e.target.checked;
                  setIncludeSignature(nextVal);
                  setOutreachDraft((prev) =>
                    prev.trim()
                      ? nextVal
                        ? appendStudioSignature(prev, brandCard)
                        : stripStudioSignature(prev)
                      : prev
                  );
                }}
                className="rounded border-slate-400"
              />
              Додавати сайт і контакти автоматично
            </label>
            <button
              type="button"
              onClick={() => setBrandPanelOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {brandPanelOpen ? 'Згорнути візитку' : 'Налаштувати візитку'}
              {brandPanelOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {brandPanelOpen && (
          <div className="px-5 pb-5 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3 bg-slate-50/70 dark:bg-[#060A14]/60">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Назва студії
                </label>
                <input
                  type="text"
                  value={brandCard.companyName}
                  onChange={(e) => updateBrandCardField({ companyName: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Наш сайт (для посилання у КП)
                </label>
                <input
                  type="text"
                  value={brandCard.websiteUrl}
                  onChange={(e) => updateBrandCardField({ websiteUrl: e.target.value })}
                  placeholder="https://..."
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Номери телефонів (Viber / WhatsApp)
                </label>
                <input
                  type="text"
                  value={brandCard.phones}
                  onChange={(e) => updateBrandCardField({ phones: e.target.value })}
                  placeholder="+380 67 000 00 00"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Telegram & Instagram
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={brandCard.telegram}
                    onChange={(e) => updateBrandCardField({ telegram: e.target.value })}
                    placeholder="@bot"
                    className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-mono text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={brandCard.instagram}
                    onChange={(e) => updateBrandCardField({ instagram: e.target.value })}
                    placeholder="@inst"
                    className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Email студії
                </label>
                <input
                  type="email"
                  value={brandCard.email}
                  onChange={(e) => updateBrandCardField({ email: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Дані зберігаються автоматично і підставляються як у текст при натисканні «Вставити КП у повідомлення», так і на візуальний міні-банер нижче.
            </p>
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {statusMessage && (
        <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}

      {result && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Персоналізована комерційна пропозиція (КП)
                </h2>
                <span className="font-mono tabular-nums text-sm font-bold text-cyan-600 dark:text-cyan-400">
                  Оцінка: {formatUah(result.estimatedBudgetUah)}
                </span>
              </div>

              <div className="text-xs text-slate-500 dark:text-slate-400">
                Рекомендовані послуги:{' '}
                {Array.isArray(result.recommendedServices) && result.recommendedServices.length > 0
                  ? result.recommendedServices.join(' · ')
                  : 'Підбір під задачі клієнта'}
              </div>

              <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                {result.commercialProposal
                  ? applySignatureIfEnabled(result.commercialProposal)
                  : 'Комерційну пропозицію не сформовано.'}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    if (!result?.commercialProposal) return;
                    setOutreachDraft(applySignatureIfEnabled(result.commercialProposal));
                    setStatusMessage(
                      includeSignature
                        ? 'Повну КП разом із сайтом, телефонами та контактами студії підставлено в повідомлення нижче.'
                        : 'Текст повної КП підставлено у повідомлення клієнту нижче.'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 text-xs font-semibold hover:bg-cyan-500/20 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Вставити КП у повідомлення
                </button>
                <button
                  type="button"
                  onClick={handleCopyProposal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Скопійовано' : 'Копіювати текст КП'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveAsProposalInvoice}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Створити рахунок у CRM
                </button>
              </div>
            </div>

            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Повідомлення клієнту (відправка та фіксація в CRM)
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setOutreachDraft((prev) =>
                        prev.trim()
                          ? appendStudioSignature(prev, brandCard)
                          : formatStudioSignature(brandCard)
                      );
                      setStatusMessage('Контакти та сайт студії додано в кінець повідомлення.');
                    }}
                    className="px-2.5 py-1 rounded border border-cyan-500/40 bg-cyan-500/10 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300 cursor-pointer"
                  >
                    + Додати контакти студії
                  </button>
                  {currentLead?.contact_info && (
                    <span className="text-xs font-mono text-cyan-600 dark:text-cyan-400">
                      Контакт: {currentLead.contact_info}
                    </span>
                  )}
                </div>
              </div>
              <textarea
                rows={8}
                value={outreachDraft}
                onChange={(e) => setOutreachDraft(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
              />

              {/* Branded Mini-Banner / Business Card Preview */}
              <div className="p-4 rounded-xl border border-cyan-500/30 bg-slate-50 dark:bg-[#060A14] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                    <ImageIcon className="w-4 h-4 text-cyan-500" />
                    Промо-мінібанер / візитка до цієї пропозиції
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={attachBanner}
                      onChange={(e) => setAttachBanner(e.target.checked)}
                      className="rounded border-slate-400"
                    />
                    Додавати при відправці в Telegram
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateBrandCardField({ promoBannerId: 'auto' })}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold border cursor-pointer ${
                      brandCard.promoBannerId === 'auto'
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Авто під нішу
                  </button>
                  {PROMO_MINI_BANNERS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateBrandCardField({ promoBannerId: opt.id })}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold border cursor-pointer ${
                        brandCard.promoBannerId === opt.id
                          ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <div className="sm:col-span-7">
                    <canvas
                      ref={miniBannerCanvasRef}
                      className="w-full h-auto rounded-lg border border-slate-300 dark:border-slate-700 shadow-sm"
                    />
                  </div>
                  <div className="sm:col-span-5 space-y-2">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      Месенджери не вміють вставляти картинку всередину звичайного текстового поля, тому банер формується окремою карткою з вашим сайтом і номером. Натисніть «Копіювати банер» і вставте (<code className="font-mono">Ctrl+V</code>) у чат після тексту.
                    </p>
                    <div className="flex flex-col gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyMiniBannerImage}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        {copiedBanner ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedBanner ? 'Картинку скопійовано!' : 'Копіювати банер (картинку)'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadMiniBanner}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 bg-white dark:bg-[#0C1322] text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-cyan-500" />
                        Завантажити банер (JPG)
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              {(() => {
                const {
                  tgHref,
                  waHref,
                  viberHref,
                  smsHref,
                  telHref,
                  mailHref,
                  igHref,
                  fbHref,
                  portalHref,
                  portalLabel,
                  hint,
                } = buildContactSendLinks(
                  currentLead?.contact_info || '',
                  outreachDraft,
                  `Пропозиція для ${currentLead?.company_name || 'вашого бізнесу'} — NEXORA DIGITAL LAB`
                );

                return (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap gap-2">
                        {tgHref && (
                          <a
                            href={tgHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-xs font-semibold hover:bg-sky-500/20"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Відкрити Telegram клієнта
                          </a>
                        )}
                        {waHref && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-semibold hover:bg-emerald-500/20"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Написати в WhatsApp
                          </a>
                        )}
                        {viberHref && (
                          <a
                            href={viberHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              navigator.clipboard.writeText(outreachDraft);
                              setStatusMessage('Текст скопійовано — вставте його у відкритий чат Viber.');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-400 text-xs font-semibold hover:bg-purple-500/20"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Viber (текст скопіюється)
                          </a>
                        )}
                        {smsHref && (
                          <a
                            href={smsHref}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:border-cyan-500"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            SMS (з телефону / eSIM)
                          </a>
                        )}
                        {telHref && (
                          <a
                            href={telHref}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:border-cyan-500"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Подзвонити
                          </a>
                        )}
                        {mailHref && (
                          <a
                            href={mailHref}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-semibold hover:bg-indigo-500/20"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Надіслати Email
                          </a>
                        )}
                        {igHref && (
                          <a
                            href={igHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              navigator.clipboard.writeText(outreachDraft);
                              setStatusMessage('Текст скопійовано — вставте його в Direct відкритого профілю Instagram.');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-pink-500/40 bg-pink-500/10 text-pink-600 dark:text-pink-400 text-xs font-semibold hover:bg-pink-500/20"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Відкрити Instagram (текст скопіюється)
                          </a>
                        )}
                        {fbHref && (
                          <a
                            href={fbHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              navigator.clipboard.writeText(outreachDraft);
                              setStatusMessage('Текст скопійовано — вставте його у повідомлення на сторінці Facebook.');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-semibold hover:bg-blue-500/20"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Facebook (текст скопіюється)
                          </a>
                        )}
                        {portalHref && (
                          <a
                            href={portalHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              navigator.clipboard.writeText(outreachDraft);
                              setStatusMessage('Текст скопійовано в буфер — вставте його на відкритій сторінці.');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/20"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            {portalLabel}
                          </a>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2.5 ml-auto">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(outreachDraft);
                            setStatusMessage('Перше повідомлення скопійовано у буфер обміну.');
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Копіювати
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmSendOpen(true)}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Зафіксувати / надіслати через бот
                        </button>
                      </div>
                    </div>
                    {hint && (
                      <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
                        {hint}
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-6">
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Аналіз потреб бізнесу
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                {result.needsAnalysis}
              </p>
            </div>

            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Відповіді на типові заперечення
              </h2>
              <div className="space-y-4 divide-y divide-slate-100 dark:divide-slate-800">
                {(Array.isArray(result.objectionHandlers) ? result.objectionHandlers : []).map(
                  (item, i) => (
                    <div key={i} className={i > 0 ? 'pt-3' : ''}>
                      <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                        Заперечення: «{item.objection}»
                      </div>
                      <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">
                        {item.reply}
                      </p>
                    </div>
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmSendOpen && (() => {
        const directLinks = buildContactSendLinks(
          currentLead?.contact_info || '',
          outreachDraft,
          `Пропозиція для ${currentLead?.company_name || 'вашого бізнесу'} — NEXORA DIGITAL LAB`
        );
        const isNumericTgId = /^(?:tg:|chat_id:)?\s*(-?\d{5,16})$/i.test(
          (currentLead?.contact_info || '').trim()
        );
        return (
          <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
            <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] p-6 space-y-4">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Відправлення пропозиції клієнту
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {isNumericTgId
                  ? 'У клієнта вказано числовий Telegram chat_id — бот спробує доставити пропозицію напряму і зафіксує контакт у CRM.'
                  : 'Telegram/Instagram забороняють боту писати першим за @username або номером телефону. Щоб доставити пропозицію САМЕ клієнту, натисніть канал нижче (текст підставиться або скопіюється), а кнопка праворуч перешле чернетку вам у Telegram і зафіксує статус «Контакт» у CRM.'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {directLinks.tgHref && (
                  <a
                    href={directLinks.tgHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-xs font-semibold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Telegram
                  </a>
                )}
                {directLinks.waHref && (
                  <a
                    href={directLinks.waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-semibold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    WhatsApp
                  </a>
                )}
                {directLinks.viberHref && (
                  <a
                    href={directLinks.viberHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => navigator.clipboard.writeText(outreachDraft)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-400 text-xs font-semibold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Viber
                  </a>
                )}
                {directLinks.smsHref && (
                  <a
                    href={directLinks.smsHref}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    SMS
                  </a>
                )}
                {directLinks.mailHref && (
                  <a
                    href={directLinks.mailHref}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-semibold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Email
                  </a>
                )}
                {directLinks.igHref && (
                  <a
                    href={directLinks.igHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => navigator.clipboard.writeText(outreachDraft)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-pink-500/40 bg-pink-500/10 text-pink-600 dark:text-pink-400 text-xs font-semibold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Instagram
                  </a>
                )}
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 max-h-40 overflow-y-auto whitespace-pre-line">
                {outreachDraft}
              </div>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setConfirmSendOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Скасувати
                </button>
                <button
                  type="button"
                  onClick={handleConfirmedSend}
                  className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
                >
                  {isNumericTgId ? 'Надіслати клієнту' : 'В мій Telegram + CRM'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
