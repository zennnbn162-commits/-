import { useEffect, useState, type FormEvent } from 'react';
import { Calendar, Image as ImageIcon, Plus, Sparkles, Trash2 } from 'lucide-react';
import { apiRequest, formatShortDate } from '../../lib/api';
import { marketingOAuthClient } from '../../services/marketingOAuthClient';
import {
  BannerGenerator,
  type BannerExportPayload,
  type BannerExternalSeed,
} from './BannerGenerator';
import {
  createContentItem,
  deleteContentItem,
  fetchContentItems,
  triggerFirestoreAutomation,
  updateContentItem,
} from '../../lib/firestoreStore';
import type { ContentItem } from '../../types';

interface ContentStudioViewProps {
  token: string;
  onSendBannerToMarketingHub?: (payload: BannerExportPayload & { mediaUrl?: string }) => void;
}

interface GeneratedPack {
  headline: string;
  telegramPost: string;
  instagramPost: string;
  tiktokScript: string;
  adCopy: string;
  hashtags: string;
}

export function ContentStudioView({ token, onSendBannerToMarketingHub }: ContentStudioViewProps) {
  const [items, setItems] = useState<ContentItem[]>([]);
  const [imgbbConfigured, setImgbbConfigured] = useState(false);
  const [telegramReady, setTelegramReady] = useState(false);
  const [telegramAdsVerified, setTelegramAdsVerified] = useState(false);
  const [topic, setTopic] = useState('');
  const [offer, setOffer] = useState('Telegram-магазин BotCraft + CRM-автоматизація');
  const [targetAudience, setTargetAudience] = useState('Власники магазинів одягу та інтернет-магазинів');
  const [tone, setTone] = useState('Експертний, орієнтований на прибуток');
  const [scheduledDate, setScheduledDate] = useState(
    new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  );

  const [generating, setGenerating] = useState(false);
  const [pack, setPack] = useState<GeneratedPack | null>(null);
  const [bannerSeed, setBannerSeed] = useState<BannerExternalSeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [manualOpen, setManualOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    title: '',
    platform: 'Telegram',
    content_type: 'Пост у канал',
    body: '',
    hashtags: '#nexora #botcraft #автоматизація',
    scheduled_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  });

  async function loadContent() {
    try {
      const list = await fetchContentItems();
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося завантажити календар контенту.');
    }
  }

  useEffect(() => {
    loadContent();
    Promise.all([
      marketingOAuthClient.getBillboardStatus(token).catch(() => null),
      marketingOAuthClient.getIntegrationsStatus(token).catch(() => null),
    ]).then(([bb, ints]) => {
      if (bb) setImgbbConfigured(Boolean(bb.imgbbConfigured));
      if (ints?.telegram) {
        setTelegramReady(Boolean(ints.telegram.connected));
        setTelegramAdsVerified(Boolean(ints.telegram.adsChatVerified));
      }
    });
  }, [token]);

  async function handleGenerate(e: FormEvent) {
    e.preventDefault();
    if (!topic.trim()) return;
    setGenerating(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await apiRequest<GeneratedPack>('/api/content/generate', {
        method: 'POST',
        token,
        body: { topic, offer, targetAudience, tone },
      });
      await triggerFirestoreAutomation('content.generated', { topic }, token);
      setPack(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка генерації контенту.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveToSchedule(platform: string, contentType: string, body: string) {
    if (!pack) return;
    setError(null);
    try {
      await createContentItem({
        title: pack.headline,
        topic,
        platform,
        content_type: contentType,
        body,
        hashtags: pack.hashtags,
        scheduled_date: scheduledDate,
      });
      setSavedNotice(`Матеріал для ${platform} додано до планувальника на ${scheduledDate}.`);
      await loadContent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося зберегти публікацію.');
    }
  }

  async function handleUpdateStatus(id: string, status: string) {
    setError(null);
    try {
      await updateContentItem(id, { status });
      await loadContent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити статус матеріалу.');
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      await deleteContentItem(id);
      await loadContent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося видалити матеріал.');
    }
  }

  async function handleCreateManual(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);
    try {
      await createContentItem({
        title: manualForm.title,
        topic: manualForm.title,
        platform: manualForm.platform,
        content_type: manualForm.content_type,
        body: manualForm.body,
        hashtags: manualForm.hashtags,
        scheduled_date: manualForm.scheduled_date,
      });
      setManualForm({
        title: '',
        platform: 'Telegram',
        content_type: 'Пост у канал',
        body: '',
        hashtags: '#nexora #botcraft #автоматизація',
        scheduled_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      });
      setManualOpen(false);
      setSavedNotice('Публікацію вручну додано до календаря.');
      await loadContent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося додати публікацію.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          AI Content Studio & Планувальник публікацій
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Генерація єдиного рекламного посилу з автоматичною адаптацією під Telegram, Instagram,
          TikTok і таргетовану рекламу
        </p>
      </div>

      <form
        onSubmit={handleGenerate}
        className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Тема або ідея кампанії *
            </label>
            <input
              type="text"
              required
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Наприклад: Як збільшити повторні продажі через Telegram-бот"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Ключова пропозиція / Продукт
            </label>
            <input
              type="text"
              value={offer}
              onChange={(e) => setOffer(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Цільова аудиторія
            </label>
            <input
              type="text"
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Дата в планувальнику
            </label>
            <input
              type="date"
              value={scheduledDate}
              onChange={(e) => setScheduledDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm font-mono text-slate-900 dark:text-white"
            />
          </div>
          <button
            type="submit"
            disabled={generating}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            {generating ? 'Генеруємо...' : 'Згенерувати під усі платформи'}
          </button>
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={() => setManualOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {manualOpen ? 'Приховати ручне додавання' : 'Додати публікацію вручну в календар (без AI)'}
          </button>
        </div>
      </form>

      {manualOpen && (
        <form
          onSubmit={handleCreateManual}
          className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4"
        >
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Нова публікація в контент-план
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Заголовок *
              </label>
              <input
                type="text"
                required
                value={manualForm.title}
                onChange={(e) => setManualForm({ ...manualForm, title: e.target.value })}
                placeholder="Кейс: Telegram-бот для салонів краси у Хмельницькому"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Платформа
              </label>
              <select
                value={manualForm.platform}
                onChange={(e) => setManualForm({ ...manualForm, platform: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
              >
                <option value="Telegram">Telegram</option>
                <option value="Instagram">Instagram</option>
                <option value="TikTok">TikTok</option>
                <option value="Реклама">Реклама</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Дата публікації
              </label>
              <input
                type="date"
                value={manualForm.scheduled_date}
                onChange={(e) => setManualForm({ ...manualForm, scheduled_date: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Текст публікації *
            </label>
            <textarea
              rows={3}
              required
              value={manualForm.body}
              onChange={(e) => setManualForm({ ...manualForm, body: e.target.value })}
              placeholder="Готовий текст посту або сценарію..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <input
              type="text"
              value={manualForm.hashtags}
              onChange={(e) => setManualForm({ ...manualForm, hashtags: e.target.value })}
              placeholder="#nexora #botcraft"
              className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
            >
              Зберегти в календар
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}
      {savedNotice && (
        <div className="p-3.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-sm text-emerald-700 dark:text-emerald-300">
          {savedNotice}
        </div>
      )}

      {pack && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs text-cyan-600 dark:text-cyan-400 font-semibold">Заголовок</div>
              <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
                {pack.headline}
              </div>
              <div className="mt-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                {pack.hashtags}
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setBannerSeed({
                  badge: 'NEXORA DIGITAL LAB',
                  headline: pack.headline,
                  subheadline: pack.adCopy.slice(0, 140),
                  ctaText: 'Залишити заявку',
                  hashtags: pack.hashtags,
                  seedKey: Date.now(),
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold shrink-0 cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Перенести в генератор банерів
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {[
              { platform: 'Telegram', type: 'Пост у канал', body: pack.telegramPost },
              { platform: 'Instagram', type: 'Допис / Карусель', body: pack.instagramPost },
              { platform: 'TikTok', type: 'Сценарій відео', body: pack.tiktokScript },
              { platform: 'Реклама', type: 'Таргетований креатив', body: pack.adCopy },
            ].map((card) => (
              <div
                key={card.platform}
                className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 mb-2">
                    {card.platform} · {card.type}
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                    {card.body}
                  </p>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleSaveToSchedule(card.platform, card.type, card.body)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    Додати в календар
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <BannerGenerator
        token={token}
        imgbbConfigured={imgbbConfigured}
        telegramReady={telegramReady}
        telegramAdsVerified={telegramAdsVerified}
        externalSeed={bannerSeed}
        useInPostLabel={
          imgbbConfigured
            ? 'Завантажити в CDN і в Marketing Hub'
            : 'Передати в Marketing Hub'
        }
        onUseInPost={
          onSendBannerToMarketingHub
            ? async (payload) => {
                setError(null);
                let mediaUrl = '';
                if (imgbbConfigured) {
                  const uploaded = await marketingOAuthClient.uploadBannerBase64ToImgbb(
                    payload.imageDataUrl,
                    payload.fileName,
                    token
                  );
                  mediaUrl = uploaded.url;
                }
                onSendBannerToMarketingHub({
                  ...payload,
                  mediaUrl: mediaUrl || undefined,
                });
              }
            : undefined
        }
        onSaveToCalendar={async (payload) => {
          setError(null);
          await createContentItem({
            title: payload.title,
            topic: topic.trim() || payload.title,
            platform: payload.platform,
            content_type: 'Банер + Пост',
            body: payload.caption,
            hashtags: payload.hashtags,
            scheduled_date: scheduledDate,
          });
          setSavedNotice(`Банер і пост «${payload.title}» додано в контент-план на ${scheduledDate}.`);
          await loadContent();
        }}
      />

      {/* Content Calendar & Scheduler Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Календар публікацій і контент-план
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            Матеріалів: {items.length}
          </span>
        </div>

        {items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Контент-план порожній. Згенеруйте матеріали вище та збережіть потрібні формати у
            календар.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((item) => (
              <div
                key={item.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {item.platform} · {item.content_type} ·{' '}
                    <span className="font-mono tabular-nums">
                      {formatShortDate(item.scheduled_date)}
                    </span>
                  </div>
                  <div className="font-semibold text-sm text-slate-900 dark:text-white">
                    {item.title}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                    {item.body}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={item.status}
                    onChange={(e) => handleUpdateStatus(item.id, e.target.value)}
                    className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <option value="Чернетка">Чернетка</option>
                    <option value="Заплановано">Заплановано</option>
                    <option value="Опубліковано">Опубліковано</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
