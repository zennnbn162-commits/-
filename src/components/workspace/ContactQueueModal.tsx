import { useMemo, useState } from 'react';
import {
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  MessageSquare,
  Phone,
  SkipForward,
  X,
} from 'lucide-react';
import { formatUah } from '../../lib/api';
import { buildContactSendLinks } from '../../lib/contactLinks';
import { addLeadInteraction, updateLead } from '../../lib/firestoreStore';
import { appendStudioSignature, loadStudioBrandCard } from '../../lib/studioBrandCard';
import type { LeadItem, LeadStatus } from '../../types';

const DEFAULT_TEMPLATE =
  'Добрий день{name_comma}! Я представляю NEXORA DIGITAL LAB.\n\nПобачив {company} ({category}) і хотів запропонувати практичну автоматизацію: Telegram-бот або сайт для прийому заявок та відповідей клієнтам 24/7.\n\nМожу безкоштовно показати короткий приклад саме для вашого бізнесу. Підкажіть, чи актуально?';

function renderTemplate(template: string, lead: LeadItem, includeSig: boolean): string {
  const hasPersonalName =
    lead.contact_name && lead.contact_name.trim() !== lead.company_name.trim();
  const rendered = template
    .replace(/\{name_comma\}/g, hasPersonalName ? `, ${lead.contact_name.trim()}` : '')
    .replace(/\{name\}/g, hasPersonalName ? lead.contact_name.trim() : lead.company_name.trim())
    .replace(/\{company\}/g, lead.company_name.trim())
    .replace(/\{category\}/g, lead.category.trim())
    .replace(/\{amount\}/g, lead.potential_amount ? formatUah(lead.potential_amount) : 'за домовленістю');
  return includeSig ? appendStudioSignature(rendered, loadStudioBrandCard()) : rendered;
}

function addDaysIsoDate(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

interface ContactQueueModalProps {
  leads: LeadItem[];
  title: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onOpenAiAgentForLead: (leadId: string) => void;
}

export function ContactQueueModal({
  leads,
  title,
  onClose,
  onChanged,
  onOpenAiAgentForLead,
}: ContactQueueModalProps) {
  const [index, setIndex] = useState(0);
  const [template, setTemplate] = useState(DEFAULT_TEMPLATE);
  const [includeSig, setIncludeSig] = useState(true);
  const [showTemplateEditor, setShowTemplateEditor] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState('Telegram');
  const [saving, setSaving] = useState(false);
  const [processedCount, setProcessedCount] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const currentLead = leads[index] || null;
  const draftMessage = useMemo(
    () => (currentLead ? renderTemplate(template, currentLead, includeSig) : ''),
    [currentLead, template, includeSig]
  );
  const links = useMemo(
    () =>
      currentLead
        ? buildContactSendLinks(
            currentLead.contact_info,
            draftMessage,
            `Пропозиція для ${currentLead.company_name} — NEXORA DIGITAL LAB`
          )
        : null,
    [currentLead, draftMessage]
  );

  function goNext() {
    setFeedback(null);
    setError(null);
    if (index < leads.length - 1) {
      setIndex((i) => i + 1);
    } else {
      setIndex(leads.length);
    }
  }

  function goPrev() {
    setFeedback(null);
    setError(null);
    setIndex((i) => Math.max(0, i - 1));
  }

  async function recordOutcome(params: {
    status: LeadStatus;
    note: string;
    reminderDays?: number;
    channel?: string;
    nextAction?: string;
  }) {
    if (!currentLead) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      await addLeadInteraction(currentLead.id, {
        author: 'Черга контактів',
        channel: params.channel || selectedChannel,
        message: params.note,
      });
      await updateLead(currentLead.id, {
        status: params.status,
        ...(params.reminderDays ? { reminder_at: addDaysIsoDate(params.reminderDays) } : {}),
        ...(params.nextAction ? { next_action: params.nextAction } : {}),
      });
      setProcessedCount((c) => c + 1);
      await onChanged();
      goNext();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося зберегти результат.');
    } finally {
      setSaving(false);
    }
  }

  const finished = index >= leads.length;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-3xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] p-6 space-y-5 my-auto max-h-[92vh] flex flex-col">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Робота по черзі: {title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
              {leads.length === 0
                ? 'Список порожній'
                : finished
                  ? `Готово · опрацьовано в сесії: ${processedCount}`
                  : `Контакт ${index + 1} з ${leads.length} · опрацьовано: ${processedCount}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Progress bar */}
        {leads.length > 0 && (
          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-cyan-600 transition-all duration-200"
              style={{ width: `${Math.min(100, (Math.min(index, leads.length) / leads.length) * 100)}%` }}
            />
          </div>
        )}

        <div className="overflow-y-auto space-y-4 pr-1 flex-1">
          {error && (
            <div className="p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
              {error}
            </div>
          )}
          {feedback && (
            <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300">
              {feedback}
            </div>
          )}

          {leads.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              За поточним фільтром немає контактів. Змініть фільтр або завантажте нові контакти.
            </div>
          ) : finished ? (
            <div className="py-10 text-center space-y-3">
              <div className="text-lg font-bold text-slate-900 dark:text-white">
                Чергу пройдено
              </div>
              <p className="text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                Зафіксовано контактів у цій сесії: {processedCount}. Усі зміни збережено в CRM.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
              >
                Повернутися до CRM
              </button>
            </div>
          ) : currentLead && links ? (
            <>
              {/* Current lead header */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs text-cyan-600 dark:text-cyan-400 font-semibold">
                    {currentLead.category} · {currentLead.source} · {currentLead.status}
                  </div>
                  <h3 className="text-xl font-bold text-slate-900 dark:text-white truncate">
                    {currentLead.company_name}
                  </h3>
                  <div className="text-xs font-mono text-slate-700 dark:text-slate-300 break-all">
                    {currentLead.contact_name !== currentLead.company_name
                      ? `${currentLead.contact_name} · `
                      : ''}
                    {currentLead.contact_info}
                  </div>
                  {currentLead.needs && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                      {currentLead.needs}
                    </p>
                  )}
                </div>

                <div className="flex flex-col items-start sm:items-end gap-2 shrink-0">
                  <div className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-white">
                    {formatUah(currentLead.potential_amount)}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAiAgentForLead(currentLead.id);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 text-xs font-semibold hover:bg-cyan-500/20 cursor-pointer whitespace-nowrap"
                  >
                    <Bot className="w-3.5 h-3.5" />
                    Персональне КП (AI)
                  </button>
                </div>
              </div>

              {/* Template toggle & preview */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-3">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      Готове повідомлення для цього контакту
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowTemplateEditor((v) => !v)}
                      className="text-cyan-600 dark:text-cyan-400 hover:underline font-medium cursor-pointer"
                    >
                      {showTemplateEditor ? 'Сховати шаблон' : 'Редагувати шаблон для всіх'}
                    </button>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeSig}
                      onChange={(e) => setIncludeSig(e.target.checked)}
                      className="accent-cyan-600"
                    />
                    Автопідпис студії
                  </label>
                </div>

                {showTemplateEditor && (
                  <div className="space-y-1.5 p-3 rounded-lg border border-cyan-500/30 bg-cyan-500/5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Змінні: <code className="font-mono">{'{company}'}</code>,{' '}
                      <code className="font-mono">{'{name}'}</code>,{' '}
                      <code className="font-mono">{'{name_comma}'}</code>,{' '}
                      <code className="font-mono">{'{category}'}</code>,{' '}
                      <code className="font-mono">{'{amount}'}</code>
                    </div>
                    <textarea
                      rows={4}
                      value={template}
                      onChange={(e) => setTemplate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                )}

                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed max-h-40 overflow-y-auto">
                  {draftMessage}
                </div>
              </div>

              {/* 1-click channel send buttons */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  1. Надішліть клієнту в зручному каналі:
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(draftMessage);
                      setFeedback('Текст скопійовано у буфер обміну.');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Копіювати текст
                  </button>
                  {links.tgHref && (
                    <a
                      href={links.tgHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setSelectedChannel('Telegram')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-xs font-semibold hover:bg-sky-500/20"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Telegram
                    </a>
                  )}
                  {links.waHref && (
                    <a
                      href={links.waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setSelectedChannel('WhatsApp')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-semibold hover:bg-emerald-500/20"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      WhatsApp
                    </a>
                  )}
                  {links.viberHref && (
                    <a
                      href={links.viberHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        setSelectedChannel('Viber');
                        navigator.clipboard.writeText(draftMessage);
                        setFeedback('Текст скопійовано — вставте його у чат Viber.');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-400 text-xs font-semibold hover:bg-purple-500/20"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Viber
                    </a>
                  )}
                  {links.smsHref && (
                    <a
                      href={links.smsHref}
                      onClick={() => setSelectedChannel('SMS')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:border-cyan-500"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      SMS (eSIM)
                    </a>
                  )}
                  {links.telHref && (
                    <a
                      href={links.telHref}
                      onClick={() => setSelectedChannel('Дзвінок')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:border-cyan-500"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Подзвонити
                    </a>
                  )}
                  {links.mailHref && (
                    <a
                      href={links.mailHref}
                      onClick={() => setSelectedChannel('Email')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-semibold hover:bg-indigo-500/20"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Email
                    </a>
                  )}
                  {links.igHref && (
                    <a
                      href={links.igHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        setSelectedChannel('Instagram');
                        navigator.clipboard.writeText(draftMessage);
                        setFeedback('Текст скопійовано — вставте в Instagram Direct.');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-pink-500/40 bg-pink-500/10 text-pink-600 dark:text-pink-400 text-xs font-semibold hover:bg-pink-500/20"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Instagram
                    </a>
                  )}
                  {links.fbHref && (
                    <a
                      href={links.fbHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        setSelectedChannel('Facebook');
                        navigator.clipboard.writeText(draftMessage);
                        setFeedback('Текст скопійовано — вставте у Facebook.');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-semibold hover:bg-blue-500/20"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Facebook
                    </a>
                  )}
                  {links.portalHref && (
                    <a
                      href={links.portalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        navigator.clipboard.writeText(draftMessage);
                        setFeedback('Текст скопійовано — вставте на сторінці.');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/20"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {links.portalLabel}
                    </a>
                  )}
                </div>
                {links.hint && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">{links.hint}</p>
                )}
              </div>

              {/* Outcome buttons */}
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  2. Зафіксуйте результат і перейдіть далі:
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      recordOutcome({
                        status: 'Контакт',
                        note: `Надіслано першу пропозицію (${selectedChannel}).`,
                        reminderDays: 3,
                        nextAction: 'Нагадати про пропозицію (follow-up)',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Надіслано → Далі
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      recordOutcome({
                        status: 'Контакт',
                        note: `Не вдалося зв’язатися (${selectedChannel}). Поставлено нагадування на повторний контакт.`,
                        reminderDays: 2,
                        nextAction: 'Повторний контакт / дзвінок',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    Повторити через 2 дні
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      recordOutcome({
                        status: 'Переговори',
                        note: `Клієнт зацікавився (${selectedChannel}). Переведено в переговори.`,
                        reminderDays: 1,
                        nextAction: 'Уточнити деталі та надіслати КП',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Зацікавився → Переговори
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={goNext}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold cursor-pointer"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                    Пропустити
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Footer nav */}
        <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            disabled={index <= 0}
            onClick={goPrev}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            Попередній
          </button>
          <button
            type="button"
            disabled={finished}
            onClick={goNext}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 disabled:opacity-40 cursor-pointer"
          >
            Наступний
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
