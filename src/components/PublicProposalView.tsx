import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, Mail, Phone, Printer, Send } from 'lucide-react';
import { apiRequest, formatDateTime, formatUah, safeExternalUrl } from '../lib/api';
import { fetchPublicProposalByToken } from '../lib/firestoreStore';
import type { PublicProposalItem } from '../types';

interface PublicProposalViewProps {
  shareToken: string;
  isPreview?: boolean;
  onClosePreview?: () => void;
}

function buildTelegramHref(raw: string): string | null {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) {
    return safeExternalUrl(cleaned);
  }
  const handle = cleaned.replace(/[^a-zA-Z0-9_]/g, '');
  if (!handle) return null;
  return `https://t.me/${handle}`;
}

function buildInstagramHref(raw: string): string | null {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) {
    return safeExternalUrl(cleaned);
  }
  const handle = cleaned.replace(/[^a-zA-Z0-9._]/g, '');
  if (!handle) return null;
  return `https://instagram.com/${handle}`;
}

function buildPhoneHref(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, '');
  if (digits.length < 7) return null;
  return `tel:${digits}`;
}

function buildEmailHref(raw: string): string | null {
  const email = raw.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return `mailto:${email}`;
}

function formatDateOnly(isoDate: string): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return formatDateTime(isoDate);
  return `${match[3]}.${match[2]}.${match[1]}`;
}

export function PublicProposalView({
  shareToken,
  isPreview = false,
  onClosePreview,
}: PublicProposalViewProps) {
  const [proposal, setProposal] = useState<PublicProposalItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [showConfirmForm, setShowConfirmForm] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [acceptedAt, setAcceptedAt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [clientName, setClientName] = useState('');
  const [clientContact, setClientContact] = useState('');
  const [clientComment, setClientComment] = useState('');

  const confirmSectionRef = useRef<HTMLDivElement | null>(null);
  const trackedViewRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNotFound(false);

    fetchPublicProposalByToken(shareToken)
      .then((docData) => {
        if (!active) return;
        if (!docData) {
          setNotFound(true);
          setProposal(null);
        } else {
          setProposal(docData);
          setClientName(docData.client_contact_name || '');
          document.title = `${docData.invoice_number} — ${docData.title}`;
        }
      })
      .catch(() => {
        if (!active) return;
        setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [shareToken]);

  useEffect(() => {
    if (!proposal || isPreview || trackedViewRef.current === proposal.shareToken) return;
    trackedViewRef.current = proposal.shareToken;

    const storageKey = `prop_viewed_${proposal.shareToken}`;
    try {
      if (sessionStorage.getItem(storageKey)) return;
      sessionStorage.setItem(storageKey, '1');
    } catch {
      // Ignore storage access errors in restricted browsers
    }

    apiRequest<{ accepted?: boolean; acceptedAt?: string }>(
      `/api/public/proposals/${encodeURIComponent(proposal.shareToken)}/event`,
      {
        method: 'POST',
        public: true,
        body: {
          event: 'viewed',
          invoiceId: proposal.invoice_id,
          invoiceNumber: proposal.invoice_number,
          clientCompany: proposal.client_company,
          totalAmount: proposal.total_amount,
        },
      }
    )
      .then((res) => {
        if (res.accepted) {
          setAccepted(true);
          if (res.acceptedAt) setAcceptedAt(res.acceptedAt);
        }
      })
      .catch(() => {
        // Non-blocking view telemetry
      });
  }, [proposal, isPreview]);

  function openConfirmBox() {
    setShowConfirmForm(true);
    setSubmitError(null);
    requestAnimationFrame(() => {
      confirmSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  async function handleAcceptSubmit(e: FormEvent) {
    e.preventDefault();
    if (!proposal) return;
    const trimmedName = clientName.trim();
    const trimmedContact = clientContact.trim();
    if (!trimmedName || !trimmedContact) {
      setSubmitError('Будь ласка, вкажіть ваше ім’я та контакт для зв’язку.');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await apiRequest<{ ok: boolean; accepted?: boolean; acceptedAt?: string }>(
        `/api/public/proposals/${encodeURIComponent(proposal.shareToken)}/event`,
        {
          method: 'POST',
          public: true,
          body: {
            event: 'accepted',
            invoiceId: proposal.invoice_id,
            invoiceNumber: proposal.invoice_number,
            clientCompany: proposal.client_company,
            totalAmount: proposal.total_amount,
            acceptedByName: trimmedName,
            acceptedContact: trimmedContact,
            acceptedComment: clientComment.trim(),
          },
        }
      );
      if (res.ok) {
        setAccepted(true);
        setAcceptedAt(res.acceptedAt || new Date().toISOString());
        setShowConfirmForm(false);
      } else {
        setSubmitError('Не вдалося зафіксувати підтвердження. Спробуйте ще раз.');
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Помилка відправки. Спробуйте трохи пізніше.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-600 flex items-center justify-center p-6 text-sm">
        Завантаження комерційної пропозиції...
      </div>
    );
  }

  if (notFound || !proposal) {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-900 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 p-8 space-y-4">
          <h1 className="text-xl font-bold tracking-tight">Посилання недійсне або відкликане</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Ця комерційна пропозиція більше не доступна за вказаною адресою. Зверніться до менеджера,
            щоб отримати оновлене посилання.
          </p>
          {isPreview && onClosePreview && (
            <button
              type="button"
              onClick={onClosePreview}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-xs font-semibold cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Назад у CRM
            </button>
          )}
        </div>
      </div>
    );
  }

  const websiteHref = safeExternalUrl(proposal.studio_website);
  const telegramHref = buildTelegramHref(proposal.studio_telegram);
  const instagramHref = buildInstagramHref(proposal.studio_instagram);
  const phoneHref = buildPhoneHref(proposal.studio_phone);
  const emailHref = buildEmailHref(proposal.studio_email);

  const isPaid = proposal.status === 'Оплачено';
  const displayStatus = isPaid
    ? 'Оплачено'
    : accepted
      ? 'Підтверджено клієнтом'
      : proposal.status;

  const statusColorClass = isPaid || accepted
    ? 'text-emerald-700'
    : proposal.status === 'Чернетка'
      ? 'text-slate-600'
      : 'text-sky-700';

  return (
    <div className="proposal-print-backdrop min-h-screen bg-slate-100 text-slate-900 py-8 px-4 sm:px-6">
      {/* Screen-only Action Bar */}
      <div className="no-print max-w-[210mm] mx-auto mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {isPreview && onClosePreview && (
            <button
              type="button"
              onClick={onClosePreview}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Назад у CRM
            </button>
          )}
          <span className="text-xs text-slate-600">
            {isPreview ? 'Попередній перегляд клієнтського документа' : 'Офіційний документ для клієнта'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-900 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Завантажити PDF / Друк
          </button>
          {!isPaid && !accepted && !isPreview && (
            <button
              type="button"
              onClick={openConfirmBox}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Підтвердити пропозицію
            </button>
          )}
        </div>
      </div>

      {/* A4 Editorial Paper Sheet */}
      <article className="proposal-print-sheet max-w-[210mm] mx-auto bg-white border border-slate-200 shadow-sm px-8 sm:px-14 py-10 sm:py-14 space-y-10">
        {/* Document Header */}
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 border-b border-slate-900 pb-7">
          <div className="space-y-1.5">
            <div className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 font-display">
              {proposal.studio_name}
            </div>
            {proposal.studio_tagline && (
              <p className="text-xs text-slate-500">{proposal.studio_tagline}</p>
            )}
          </div>

          <div className="sm:text-right space-y-1">
            <div className="text-xs uppercase tracking-[0.14em] text-slate-500 font-semibold">
              Комерційна пропозиція / Рахунок
            </div>
            <div className="text-base font-mono tabular-nums font-bold text-slate-900">
              {proposal.invoice_number}
            </div>
            <div className="text-xs text-slate-600 tabular-nums">
              Дата: {formatDateOnly(proposal.created_at)}
              {proposal.valid_until ? ` · Дійсна до: ${formatDateOnly(proposal.valid_until)}` : ''}
            </div>
          </div>
        </header>

        {/* Recipient & Status */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-6 pb-2">
          <div className="space-y-1">
            <div className="text-[11px] uppercase tracking-[0.12em] text-slate-400 font-semibold">
              Для кого
            </div>
            <div className="text-lg font-bold text-slate-900">{proposal.client_company}</div>
            {proposal.client_contact_name && (
              <div className="text-sm text-slate-600">{proposal.client_contact_name}</div>
            )}
          </div>

          <div className="sm:text-right space-y-1">
            <div className="text-[11px] uppercase tracking-[0.12em] text-slate-400 font-semibold">
              Статус документа
            </div>
            <div className={`text-sm font-bold ${statusColorClass}`}>{displayStatus}</div>
            {accepted && acceptedAt && (
              <div className="text-xs text-slate-500 tabular-nums">
                Підтверджено: {formatDateTime(acceptedAt)}
              </div>
            )}
          </div>
        </section>

        {/* Title & Proposal Text */}
        <section className="space-y-4">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 font-display text-balance">
            {proposal.title}
          </h1>

          {proposal.proposal_text && (
            <div className="text-sm leading-7 text-slate-700 whitespace-pre-line border-t border-slate-200 pt-5">
              {proposal.proposal_text}
            </div>
          )}
        </section>

        {/* Line Items Table */}
        <section className="proposal-print-avoid-break space-y-4">
          <div className="text-[11px] uppercase tracking-[0.12em] text-slate-400 font-semibold">
            Склад робіт та вартість
          </div>

          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-y border-slate-900 text-xs uppercase tracking-[0.08em] text-slate-600">
                <th className="py-3 pr-4 font-semibold">Послуга / Етап</th>
                <th className="py-3 pl-4 font-semibold text-right w-40">Вартість</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {proposal.items.map((item, idx) => (
                <tr key={`${idx}-${item.name}`}>
                  <td className="py-3.5 pr-4 text-sm text-slate-800">{item.name}</td>
                  <td className="py-3.5 pl-4 text-sm font-mono tabular-nums font-medium text-slate-900 text-right whitespace-nowrap">
                    {formatUah(item.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-900">
                <td className="pt-4 pr-4 text-sm font-bold text-slate-900">Разом до сплати</td>
                <td className="pt-4 pl-4 text-xl font-mono tabular-nums font-bold text-slate-900 text-right whitespace-nowrap">
                  {formatUah(proposal.total_amount)}
                </td>
              </tr>
            </tfoot>
          </table>
        </section>

        {/* Acceptance Confirmation Block (screen only when interactive) */}
        <div ref={confirmSectionRef} className="no-print">
          {accepted && (
            <div className="border border-emerald-200 bg-emerald-50 p-5 space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-emerald-800">
                <CheckCircle2 className="w-4 h-4" />
                Пропозицію підтверджено
              </div>
              <p className="text-xs text-emerald-700 leading-relaxed">
                Дякуємо! Ми отримали ваше підтвердження та зв’яжемося найближчим часом для старту робіт.
              </p>
            </div>
          )}

          {!isPaid && !accepted && !isPreview && showConfirmForm && (
            <form
              onSubmit={handleAcceptSubmit}
              className="border border-slate-300 bg-slate-50 p-6 space-y-4"
            >
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900">
                  Підтвердити пропозицію {proposal.invoice_number}
                </h2>
                <p className="text-xs text-slate-600">
                  Менеджер миттєво отримає сповіщення та погодить деталі запуску.
                </p>
              </div>

              {submitError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 px-3 py-2">
                  {submitError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Ваше ім’я *"
                  className="px-3 py-2 border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-slate-900"
                />
                <input
                  type="text"
                  required
                  value={clientContact}
                  onChange={(e) => setClientContact(e.target.value)}
                  placeholder="Телефон, Telegram або Email *"
                  className="px-3 py-2 border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-slate-900"
                />
              </div>

              <textarea
                rows={2}
                value={clientComment}
                onChange={(e) => setClientComment(e.target.value)}
                placeholder="Коментар або зручний час для зв’язку (необов’язково)"
                className="w-full px-3 py-2 border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-slate-900"
              />

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {submitting ? 'Надсилання...' : 'Надіслати підтвердження'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfirmForm(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Скасувати
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Studio Contact Footer */}
        <footer className="proposal-print-avoid-break border-t border-slate-200 pt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-slate-600">
          <div className="space-y-1">
            <div className="font-semibold text-slate-900">{proposal.studio_name}</div>
            {websiteHref ? (
              <a
                href={websiteHref}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline text-slate-600 block"
              >
                {proposal.studio_website}
              </a>
            ) : (
              proposal.studio_website && <div>{proposal.studio_website}</div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:justify-end">
            {phoneHref && (
              <a
                href={phoneHref}
                className="inline-flex items-center gap-1.5 hover:text-slate-900 tabular-nums"
              >
                <Phone className="w-3.5 h-3.5" />
                {proposal.studio_phone}
              </a>
            )}
            {emailHref && (
              <a
                href={emailHref}
                className="inline-flex items-center gap-1.5 hover:text-slate-900"
              >
                <Mail className="w-3.5 h-3.5" />
                {proposal.studio_email}
              </a>
            )}
            {telegramHref && (
              <a
                href={telegramHref}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-slate-900"
              >
                Telegram: {proposal.studio_telegram}
              </a>
            )}
            {instagramHref && (
              <a
                href={instagramHref}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-slate-900"
              >
                Instagram: {proposal.studio_instagram}
              </a>
            )}
          </div>
        </footer>
      </article>
    </div>
  );
}
