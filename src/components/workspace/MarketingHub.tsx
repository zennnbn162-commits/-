import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Bot,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  HelpCircle,
  Image as ImageIcon,
  Instagram,
  Play,
  Power,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
  Trash2,
  TrendingUp,
  Unplug,
  UploadCloud,
  Video,
  Workflow,
} from 'lucide-react';
import { ApiRequestError, formatDateTime, formatShortDate, formatUah } from '../../lib/api';
import { marketingOAuthClient } from '../../services/marketingOAuthClient';
import { BannerGenerator, type BannerExportPayload } from './BannerGenerator';
import {
  createContentItem,
  deleteContentItem,
  fetchAdCampaigns,
  fetchAutomation,
  fetchContentItems,
  toggleAutomationRule,
  updateContentItem,
} from '../../lib/firestoreStore';
import type {
  AdCampaign,
  AutomationRule,
  BillboardAutopilotStatus,
  ContentItem,
  IntegrationsStatus,
  SocialMarketingAnalytics,
} from '../../types';

export interface PendingMarketingBanner extends BannerExportPayload {
  mediaUrl?: string;
  seedKey: number;
}

interface MarketingHubProps {
  token: string;
  onNavigateTab: (tabId: string) => void;
  pendingBanner?: PendingMarketingBanner | null;
  onClearPendingBanner?: () => void;
}

const NEXORA_AD_CREATIVES = [
  {
    id: 'creative-main-page',
    title: 'Головна сторінка NEXORA DIGITAL LAB — прийом заявок під ключ',
    badge: 'Головна 1:1',
    platform: 'Instagram' as const,
    imagePath: '/src/assets/images/nexora_main_page_ad_square_1795702384362.jpg',
    fileName: 'nexora-main-page-1x1.jpg',
    hashtags: '#nexoradigitallab #розробкасайтів #crm #telegrambot #автоматизаціябізнесу',
    caption:
      'Потрібні стабільні заявки з сайту, Telegram та реклами без ручної рутини?\n\nНа головній сторінці NEXORA DIGITAL LAB зібрано всі наші рішення під ключ: швидкі сайти, CRM-воронки, Telegram-боти й магазини BotCraft (від 790 ₴/міс), AI-агенти продажів та налаштування реклами Meta / TikTok.\n\nПереходьте на головну сторінку та залишайте заявку — підготуємо розрахунок і план запуску за 24 години.',
  },
  {
    id: 'creative-botcraft',
    title: 'Telegram-боти та автозапис клієнтів 24/7',
    badge: 'Instagram 1:1',
    platform: 'Instagram' as const,
    imagePath: '/src/assets/images/nexora_botcraft_ad_1795650410861.jpg',
    fileName: 'nexora-botcraft-1x1.jpg',
    hashtags: '#nexora #telegrambot #автоматизація #ботдлябізнесу #crm',
    caption:
      'Втрачаєте заявки, коли клієнти пишуть увечері або на вихідних?\n\nКоманда NEXORA DIGITAL LAB за 5–8 днів запускає комерційного Telegram-бота під ваш бізнес: запис клієнтів, каталог, відповіді на типові питання та миттєва передача замовлення вам у Telegram і CRM.\n\nНапишіть нам у директ «БОТ» — покажемо прототип саме під вашу нішу.',
  },
  {
    id: 'creative-crm-ai',
    title: 'AI-агент продажів та CRM-система під ключ',
    badge: 'Instagram 3:4',
    platform: 'Instagram' as const,
    imagePath: '/src/assets/images/nexora_crm_ai_ad_1795650411067.jpg',
    fileName: 'nexora-ai-crm-3x4.jpg',
    hashtags: '#nexora #aicrm #продажі #автоматизаціябізнесу #малийбізнес',
    caption:
      'Скільки лідів губиться між таблицею, месенджерами та виставленням рахунків?\n\nNEXORA DIGITAL LAB об’єднує сайт, CRM, AI-агента продажів і Telegram-сповіщення в єдину систему: кожен лід одразу фіксується, отримує персоналізовану пропозицію та доводиться до оплати.\n\nЗалишайте заявку за посиланням у профілі або пишіть у директ.',
  },
  {
    id: 'creative-ecosystem',
    title: 'Цифрова інфраструктура NEXORA: сайт + бот + реклама',
    badge: 'Stories / Обкладинка 9:16',
    platform: 'Instagram' as const,
    imagePath: '/src/assets/images/nexora_ecosystem_reels_1795650411386.jpg',
    fileName: 'nexora-ecosystem-9x16.jpg',
    hashtags: '#nexoradigitallab #діджиталізація #сайти #чатботи #таргет',
    caption:
      'Потрібен стабільний потік заявок, а не розрізнені інструменти?\n\nNEXORA DIGITAL LAB створює комплексну цифрову інфраструктуру під ключ: швидкий сайт, Telegram-бот або магазин, CRM, AI-асистент та запуск реклами Meta / TikTok із прозорою аналітикою.\n\nНапишіть «АУДИТ» у директ — підберемо оптимальний запуск під ваш бюджет.',
  },
] as const;

const MEDIA_URL_STORAGE_KEY = 'nexora_marketing_media_urls';

function loadStoredMediaUrls(): Record<string, string> {
  try {
    const raw = localStorage.getItem(MEDIA_URL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.trim()) {
        clean[k] = v.trim();
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function MarketingHub({
  token,
  onNavigateTab,
  pendingBanner,
  onClearPendingBanner,
}: MarketingHubProps) {
  const [integrations, setIntegrations] = useState<IntegrationsStatus | null>(null);
  const [analytics, setAnalytics] = useState<SocialMarketingAnalytics | null>(null);
  const [campaigns, setCampaigns] = useState<AdCampaign[]>([]);
  const [contentItems, setContentItems] = useState<ContentItem[]>([]);
  const [rules, setRules] = useState<AutomationRule[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshingAnalytics, setRefreshingAnalytics] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [metaToken, setMetaToken] = useState('');
  const [tiktokToken, setTiktokToken] = useState('');
  const [busySocial, setBusySocial] = useState<string | null>(null);
  const [showMetaHelp, setShowMetaHelp] = useState(false);
  const [showTikTokHelp, setShowTikTokHelp] = useState(false);

  const [platformFilter, setPlatformFilter] = useState<'Усі' | 'Instagram' | 'TikTok' | 'Telegram'>('Усі');

  const [postForm, setPostForm] = useState({
    platform: 'Instagram' as 'Instagram' | 'TikTok' | 'Telegram',
    title: '',
    caption: '',
    hashtags: '#nexora #botcraft #бізнес',
    mediaUrl: '',
    privacyLevel: 'SELF_ONLY' as 'SELF_ONLY' | 'PUBLIC_TO_EVERYONE',
    scheduledDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  });
  const [attachedBannerDataUrl, setAttachedBannerDataUrl] = useState<string>('');
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [publishUrlByItem, setPublishUrlByItem] = useState<Record<string, string>>(() =>
    loadStoredMediaUrls()
  );

  useEffect(() => {
    try {
      localStorage.setItem(MEDIA_URL_STORAGE_KEY, JSON.stringify(publishUrlByItem));
    } catch {
      // Ignore storage quota errors
    }
  }, [publishUrlByItem]);

  useEffect(() => {
    if (!pendingBanner) return;
    setPostForm((prev) => ({
      ...prev,
      platform: pendingBanner.mediaUrl ? pendingBanner.platform : 'Telegram',
      title: pendingBanner.title,
      caption: pendingBanner.caption,
      hashtags: pendingBanner.hashtags,
      mediaUrl: pendingBanner.mediaUrl || prev.mediaUrl,
    }));
    setAttachedBannerDataUrl(pendingBanner.imageDataUrl || '');
    setNotice(
      pendingBanner.mediaUrl
        ? `Банер «${pendingBanner.title}» із AI Content Studio завантажено в CDN (${pendingBanner.mediaUrl}) і підставлено у форму публікації нижче.`
        : `Банер «${pendingBanner.title}» із AI Content Studio прикріплено до форми публікації нижче (готовий для миттєвої публікації в Telegram).`
    );
    onClearPendingBanner?.();
  }, [pendingBanner?.seedKey]);

  const [billboard, setBillboard] = useState<BillboardAutopilotStatus | null>(null);
  const [tgAdsChatInput, setTgAdsChatInput] = useState('');
  const [imgbbKeyInput, setImgbbKeyInput] = useState('');
  const [landingUrlInput, setLandingUrlInput] = useState('');
  const [billboardBusy, setBillboardBusy] = useState<string | null>(null);

  async function loadAll(withLiveSocial = true) {
    try {
      const [intStatus, campaignList, itemsList, autoData, bbStatus] = await Promise.all([
        marketingOAuthClient.getIntegrationsStatus(token),
        fetchAdCampaigns(),
        fetchContentItems(),
        fetchAutomation(),
        marketingOAuthClient.getBillboardStatus(token),
      ]);
      setIntegrations(intStatus);
      setCampaigns(campaignList);
      setContentItems(itemsList);
      setRules(autoData.rules);
      setBillboard(bbStatus);
      setTgAdsChatInput(intStatus.telegram?.adsChatId || bbStatus.telegramAdsChatId || '');
      setLandingUrlInput((prev) => bbStatus.landingUrl || prev || window.location.origin);

      if (withLiveSocial) {
        const liveStats = await marketingOAuthClient.getMarketingAnalytics(token);
        setAnalytics(liveStats);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося завантажити дані Marketing Hub.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRefreshAnalytics() {
    setRefreshingAnalytics(true);
    setError(null);
    try {
      await loadAll(true);
      setNotice('Аналітику Meta (Instagram), TikTok та Автопілот білборду синхронізовано.');
    } finally {
      setRefreshingAnalytics(false);
    }
  }

  async function handleUpdateBillboard(patch: {
    enabled?: boolean;
    intervalMinutes?: number;
    channels?: { telegram?: boolean; instagram?: boolean };
    useAiGeneration?: boolean;
    landingUrl?: string;
    imgbbApiKey?: string;
  }) {
    setError(null);
    setNotice(null);
    setBillboardBusy('config');
    try {
      const next = await marketingOAuthClient.updateBillboardConfig(patch, token);
      setBillboard(next);
      if (typeof next.landingUrl === 'string') {
        setLandingUrlInput(next.landingUrl || window.location.origin);
      }
      if (patch.imgbbApiKey) {
        setImgbbKeyInput('');
        const syncRes = await marketingOAuthClient.syncBillboardMedia(token);
        setBillboard(syncRes.status);
        setNotice(
          `ImgBB підключено! Автоматично завантажено в CDN банерів: ${syncRes.synced}/${syncRes.total}.`
        );
      } else if (typeof patch.landingUrl === 'string') {
        setNotice('Посилання головної сторінки збережено — автопілот автоматично додаватиме його в рекламу.');
      } else if (typeof patch.enabled === 'boolean') {
        setNotice(
          patch.enabled
            ? 'Автоматизований білборд NEXORA увімкнено — публікації підуть за розкладом автоматично.'
            : 'Автопілот білборду поставлено на паузу.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити налаштування білборду.');
    } finally {
      setBillboardBusy(null);
    }
  }

  async function handleSyncBillboardMedia() {
    setError(null);
    setNotice(null);
    setBillboardBusy('sync');
    try {
      const res = await marketingOAuthClient.syncBillboardMedia(token);
      setBillboard(res.status);
      setNotice(`Готово: у CDN синхронізовано ${res.synced}/${res.total} рекламних банерів.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося автозавантажити банери.');
    } finally {
      setBillboardBusy(null);
    }
  }

  async function handleRunBillboardNow() {
    setError(null);
    setNotice(null);
    setBillboardBusy('run');
    try {
      const res = await marketingOAuthClient.runBillboardNow(token);
      setBillboard(res.status);
      if (res.ok) {
        setNotice(
          `Білборд опублікував слот «${res.log.slotTitle}» (TG: ${res.log.telegramStatus} · IG: ${res.log.instagramStatus}).`
        );
        await loadAll(true);
      } else {
        setError(
          `Цикл «${res.log.slotTitle}» не опубліковано. TG: ${res.log.telegramStatus}. IG: ${res.log.instagramStatus}.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка запуску циклу білборду.');
    } finally {
      setBillboardBusy(null);
    }
  }

  async function handleSaveAdsGroupId() {
    setError(null);
    setNotice(null);
    setBillboardBusy('tg-ads-save');
    try {
      await marketingOAuthClient.saveTelegramAdsChatId(tgAdsChatInput, token);
      setNotice(
        'Telegram Chat ID для рекламної групи збережено (особистий Chat ID для заявок і Радара не змінено). Виконайте «Тест рекламної групи» перед автопублікацією.'
      );
      await loadAll(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося зберегти Chat ID рекламної групи.');
    } finally {
      setBillboardBusy(null);
    }
  }

  async function handleTestAdsGroup() {
    setError(null);
    setNotice(null);
    setBillboardBusy('tg-ads-test');
    try {
      const res = await marketingOAuthClient.testTelegramAdsGroup(tgAdsChatInput, token);
      const r = res.result;
      setNotice(
        `Тест рекламної групи «${r.chatTitle || r.chatId}» (${r.chatId}) успішний! Бот @${r.botUsername || 'nexora'} має доступ (${r.botStatus}), автопублікацію реклами дозволено.`
      );
      await loadAll(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося перевірити рекламну групу Telegram.');
      await loadAll(false);
    } finally {
      setBillboardBusy(null);
    }
  }

  useEffect(() => {
    loadAll(true);
  }, [token]);

  useEffect(() => {
    return marketingOAuthClient.subscribeOAuth2Messages(
      (evt) => {
        setError(null);
        setNotice(
          evt.message ||
            `${evt.provider === 'tiktok' ? 'TikTok' : 'Instagram / Meta'} успішно підключено!`
        );
        loadAll(true);
      },
      (msg) => {
        setError(msg);
      }
    );
  }, [token]);

  async function handleConnectOAuth(provider: 'meta' | 'tiktok') {
    setError(null);
    setNotice(null);
    setBusySocial(`${provider}-oauth`);
    try {
      await marketingOAuthClient.startOAuth2Popup(provider, token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося відкрити OAuth2-авторизацію.');
      const isAuthErr =
        err instanceof ApiRequestError && (err.status === 401 || err.status === 403 || err.status === 503);
      if (!isAuthErr) {
        if (provider === 'meta') setShowMetaHelp(true);
        else setShowTikTokHelp(true);
      }
    } finally {
      setBusySocial(null);
    }
  }

  async function handleSaveInstagram(e: FormEvent) {
    e.preventDefault();
    if (!metaToken.trim()) return;
    setError(null);
    setNotice(null);
    setBusySocial('meta-save');
    try {
      const res = await marketingOAuthClient.connectWithAccessToken('instagram', metaToken, token);
      setMetaToken('');
      setNotice(
        `Instagram / Meta підключено${res.accountLabel ? ` (${res.accountLabel})` : ''} та зашифровано!`
      );
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося перевірити токен Instagram / Meta.');
    } finally {
      setBusySocial(null);
    }
  }

  async function handleTestInstagram() {
    setError(null);
    setNotice(null);
    setBusySocial('meta-test');
    try {
      const res = await marketingOAuthClient.testConnection('instagram', token);
      setNotice(
        `З’єднання з Meta Graph API активне${res.accountLabel ? `: ${res.accountLabel}` : '.'}`
      );
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка перевірки Instagram / Meta.');
    } finally {
      setBusySocial(null);
    }
  }

  async function handleDisconnectInstagram() {
    setError(null);
    setNotice(null);
    try {
      await marketingOAuthClient.disconnect('instagram', token);
      setNotice('Instagram / Meta відключено.');
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося відключити Instagram / Meta.');
    }
  }

  async function handleSaveTikTok(e: FormEvent) {
    e.preventDefault();
    if (!tiktokToken.trim()) return;
    setError(null);
    setNotice(null);
    setBusySocial('tiktok-save');
    try {
      const res = await marketingOAuthClient.connectWithAccessToken('tiktok', tiktokToken, token);
      setTiktokToken('');
      setNotice(
        `TikTok підключено${res.accountLabel ? ` (${res.accountLabel})` : ''} та зашифровано!`
      );
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося перевірити токен TikTok.');
    } finally {
      setBusySocial(null);
    }
  }

  async function handleTestTikTok() {
    setError(null);
    setNotice(null);
    setBusySocial('tiktok-test');
    try {
      const res = await marketingOAuthClient.testConnection('tiktok', token);
      setNotice(`З’єднання з TikTok API активне${res.accountLabel ? `: ${res.accountLabel}` : '.'}`);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка перевірки TikTok.');
    } finally {
      setBusySocial(null);
    }
  }

  async function handleRefreshTikTok() {
    setError(null);
    setNotice(null);
    setBusySocial('tiktok-refresh');
    try {
      const res = await marketingOAuthClient.refreshTikTokToken(token);
      setNotice(
        `Токен TikTok оновлено через OAuth2 refresh_token${res.expiresAt ? ` (дійсний до ${formatShortDate(res.expiresAt)})` : '.'}`
      );
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити TikTok токен.');
    } finally {
      setBusySocial(null);
    }
  }

  async function handleDisconnectTikTok() {
    setError(null);
    setNotice(null);
    try {
      await marketingOAuthClient.disconnect('tiktok', token);
      setNotice('TikTok відключено.');
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося відключити TikTok.');
    }
  }

  async function handleSchedulePost(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const contentType =
        postForm.platform === 'TikTok'
          ? 'Коротке відео'
          : postForm.platform === 'Telegram'
            ? 'Рекламний пост'
            : 'Допис / Reels';
      const id = await createContentItem({
        title: postForm.title,
        topic: postForm.title,
        platform: postForm.platform,
        content_type: contentType,
        body: postForm.caption,
        hashtags: postForm.hashtags,
        scheduled_date: postForm.scheduledDate,
      });
      if (postForm.mediaUrl.trim()) {
        setPublishUrlByItem((prev) => ({ ...prev, [id]: postForm.mediaUrl.trim() }));
      }
      setPostForm((prev) => ({ ...prev, title: '', caption: '', mediaUrl: '' }));
      setNotice(`Публікацію для ${postForm.platform} заплановано у чергу на ${postForm.scheduledDate}.`);
      await loadAll(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося додати публікацію.');
    }
  }

  async function handlePublishFormNow() {
    setError(null);
    setNotice(null);
    if (!postForm.caption.trim()) {
      setError('Введіть текст публікації перед відправленням.');
      return;
    }
    setPublishingId('new');
    try {
      const fullCaption = [postForm.caption.trim(), postForm.hashtags.trim()]
        .filter(Boolean)
        .join('\n\n');
      const res = await marketingOAuthClient.publishPost(
        {
          platform: postForm.platform,
          caption: fullCaption,
          mediaUrl: postForm.mediaUrl.trim(),
          imageDataUrl: attachedBannerDataUrl || undefined,
          privacyLevel: postForm.privacyLevel,
        },
        token
      );
      const contentType =
        postForm.platform === 'TikTok'
          ? 'Коротке відео'
          : postForm.platform === 'Telegram'
            ? 'Рекламний пост'
            : 'Допис / Reels';
      const createdId = await createContentItem({
        title: postForm.title.trim() || `${postForm.platform}: Автопублікація`,
        topic: postForm.title.trim() || 'Marketing Hub',
        platform: postForm.platform,
        content_type: contentType,
        body: postForm.caption,
        hashtags: postForm.hashtags,
        scheduled_date: new Date().toISOString().slice(0, 10),
      });
      await updateContentItem(createdId, { status: 'Опубліковано' });
      setPostForm((prev) => ({ ...prev, title: '', caption: '', mediaUrl: '' }));
      setAttachedBannerDataUrl('');
      setNotice(res.message || `Пост опубліковано в ${postForm.platform} та зафіксовано в плані.`);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося опублікувати через API.');
    } finally {
      setPublishingId(null);
    }
  }

  async function handlePublishExisting(item: ContentItem) {
    const platform: 'Instagram' | 'TikTok' | 'Telegram' =
      item.platform === 'TikTok'
        ? 'TikTok'
        : item.platform === 'Telegram'
          ? 'Telegram'
          : 'Instagram';
    const mediaUrl = (publishUrlByItem[item.id] || postForm.mediaUrl || '').trim();
    setError(null);
    setNotice(null);
    setPublishingId(item.id);
    try {
      const fullCaption = [item.body, item.hashtags].filter(Boolean).join('\n\n');
      const res = await marketingOAuthClient.publishPost(
        {
          platform,
          caption: fullCaption,
          mediaUrl,
          privacyLevel: postForm.privacyLevel,
        },
        token
      );
      await updateContentItem(item.id, { status: 'Опубліковано' });
      setNotice(res.message || `Пост «${item.title}» опубліковано в ${platform}.`);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка API-публікації.');
    } finally {
      setPublishingId(null);
    }
  }

  async function handleStatusChange(id: string, status: string) {
    try {
      await updateContentItem(id, { status });
      await loadAll(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити статус поста.');
    }
  }

  async function handleDeletePost(id: string) {
    try {
      await deleteContentItem(id);
      setPublishUrlByItem((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await loadAll(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося видалити публікацію.');
    }
  }

  async function handleToggleRule(rule: AutomationRule) {
    try {
      await toggleAutomationRule(rule.id, rule.is_enabled === 1 ? 0 : 1);
      await loadAll(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося змінити правило автоматизації.');
    }
  }

  const socialPosts = useMemo(
    () =>
      contentItems.filter(
        (i) => i.platform === 'Instagram' || i.platform === 'TikTok' || i.platform === 'Telegram'
      ),
    [contentItems]
  );

  const filteredPosts = useMemo(() => {
    if (platformFilter === 'Усі') return socialPosts;
    return socialPosts.filter((i) => i.platform === platformFilter);
  }, [socialPosts, platformFilter]);

  const metrics = useMemo(() => {
    const metaConnected = Boolean(integrations?.instagram.connected);
    const tiktokConnected = Boolean(integrations?.tiktok.connected);
    const totalImpressions = campaigns.reduce((acc, c) => acc + (c.impressions || 0), 0);
    const totalClicks = campaigns.reduce((acc, c) => acc + (c.clicks || 0), 0);
    const totalConversions = campaigns.reduce((acc, c) => acc + (c.conversions || 0), 0);
    const totalSpent = campaigns.reduce((acc, c) => acc + (c.spent || 0), 0);

    const hasLiveMetaAds =
      analytics?.meta.adImpressions30d !== null &&
      analytics?.meta.adImpressions30d !== undefined;
    const displayedImpressions = hasLiveMetaAds
      ? (analytics?.meta.adImpressions30d ?? 0)
      : totalImpressions;
    const displayedClicks = hasLiveMetaAds
      ? (analytics?.meta.adClicks30d ?? totalClicks)
      : totalClicks;
    const displayedCtr =
      displayedImpressions > 0
        ? ((displayedClicks / displayedImpressions) * 100).toFixed(2)
        : '0.00';

    const igCount = contentItems.filter((i) => i.platform === 'Instagram').length;
    const ttCount = contentItems.filter((i) => i.platform === 'TikTok').length;
    const tgCount = contentItems.filter((i) => i.platform === 'Telegram').length;
    const publishedCount = contentItems.filter((i) => i.status === 'Опубліковано').length;
    const scheduledCount = contentItems.filter((i) => i.status === 'Заплановано').length;

    const metaAdSpent = campaigns
      .filter((c) => c.platform.toLowerCase().includes('meta') || c.platform.toLowerCase().includes('instagram'))
      .reduce((acc, c) => acc + (c.total_budget || 0), 0);
    const tiktokAdSpent = campaigns
      .filter((c) => c.platform.toLowerCase().includes('tiktok'))
      .reduce((acc, c) => acc + (c.total_budget || 0), 0);

    return {
      connectedSocialCount: (metaConnected ? 1 : 0) + (tiktokConnected ? 1 : 0),
      totalImpressions,
      totalClicks,
      totalConversions,
      totalSpent,
      hasLiveMetaAds,
      displayedImpressions,
      displayedClicks,
      displayedCtr,
      igCount,
      ttCount,
      tgCount,
      publishedCount,
      scheduledCount,
      metaAdSpent,
      tiktokAdSpent,
    };
  }, [integrations, analytics, campaigns, contentItems]);

  const maxChannelPosts = Math.max(1, metrics.igCount, metrics.ttCount, metrics.tgCount);
  const marketingRules = rules.filter(
    (r) =>
      r.trigger_event.includes('content') ||
      r.trigger_event.includes('campaign') ||
      r.trigger_event.includes('lead')
  );

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-10 w-64 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Share2 className="w-6 h-6 text-cyan-500" />
            Marketing Hub — Аналітика та автоматизація постів
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Єдиний центр для аналітики Meta (Instagram) і TikTok, підключення API та автоматичного
            постингу з планувальника
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshingAnalytics}
            onClick={handleRefreshAnalytics}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingAnalytics ? 'animate-spin' : ''}`} />
            {refreshingAnalytics ? 'Синхронізація...' : 'Оновити аналітику'}
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('content')}
            className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
          >
            AI Content Studio
          </button>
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

      {/* Top KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Підключені соцмережі API
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
            {metrics.connectedSocialCount} / 2
          </div>
          <div className="mt-1 text-xs text-cyan-600 dark:text-cyan-400">
            Meta + TikTok · TG-бот:{' '}
            {integrations?.telegram.connected ? 'підкл.' : 'не підкл.'}
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Контент-черга постів
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
            {contentItems.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Заплановано: {metrics.scheduledCount} · Опубліковано: {metrics.publishedCount}
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {metrics.hasLiveMetaAds ? 'Покази Meta Ads (30д)' : 'Покази та трафік (CRM)'}
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
            {metrics.displayedImpressions.toLocaleString('uk-UA')}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Кліків: {metrics.displayedClicks} · CTR {metrics.displayedCtr}%
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Бюджети та витрати (CRM)
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
            {formatUah(metrics.totalSpent)}
          </div>
          <div className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">
            Конверсій: {metrics.totalConversions} · Кампаній: {campaigns.length}
          </div>
        </div>
      </div>

      {/* Marketing Hub Channel & Key Readiness Check */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-900 dark:text-white">
            Готовність інтеграцій Marketing Hub (що реально підключено зараз)
          </div>
          {!integrations?.telegram.connected && (
            <button
              type="button"
              onClick={() => onNavigateTab('ads')}
              className="px-3 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[11px] font-semibold text-amber-700 dark:text-amber-300 cursor-pointer"
            >
              Налаштувати Telegram-бота →
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-800 dark:text-slate-200">Telegram Bot</div>
            <div
              className={`mt-0.5 text-[11px] font-medium ${
                integrations?.telegram.connected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {integrations?.telegram.connected
                ? `Токен є (${integrations.telegram.maskedToken})`
                : 'Токен не задано'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-800 dark:text-slate-200">Telegram Ads Група</div>
            <div
              className={`mt-0.5 text-[11px] font-medium ${
                integrations?.telegram.adsChatVerified
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {integrations?.telegram.adsChatVerified
                ? `Підтверджено (${integrations.telegram.adsChatId})`
                : integrations?.telegram.adsChatId
                  ? `Не підтверджено (${integrations.telegram.adsChatId})`
                  : 'Chat ID не вказано'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-800 dark:text-slate-200">Meta / Instagram</div>
            <div
              className={`mt-0.5 text-[11px] font-medium ${
                integrations?.instagram.connected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {integrations?.instagram.connected
                ? integrations.instagram.accountLabel || 'Токен підключено'
                : integrations?.instagram.oauthConfigured
                  ? 'OAuth готовий · токен не підкл.'
                  : 'Потрібен Token або Meta OAuth'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-800 dark:text-slate-200">TikTok API</div>
            <div
              className={`mt-0.5 text-[11px] font-medium ${
                integrations?.tiktok.connected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {integrations?.tiktok.connected
                ? integrations.tiktok.accountLabel || 'Токен підключено'
                : integrations?.tiktok.oauthConfigured
                  ? 'OAuth готовий · токен не підкл.'
                  : 'Потрібен Token або TikTok OAuth'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-800 dark:text-slate-200">ImgBB CDN & Gemini AI</div>
            <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
              ImgBB:{' '}
              <span
                className={
                  billboard?.imgbbConfigured
                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                    : 'text-amber-600 dark:text-amber-400 font-medium'
                }
              >
                {billboard?.imgbbConfigured
                  ? 'OK'
                  : `кеш ${billboard?.cachedBannersCount ?? 0}/${billboard?.totalBannersCount ?? 4}`}
              </span>
              {' · '}AI:{' '}
              <span
                className={
                  integrations?.gemini.connected || billboard?.geminiConfigured
                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                    : 'text-amber-600 dark:text-amber-400 font-medium'
                }
              >
                {integrations?.gemini.connected || billboard?.geminiConfigured ? 'OK' : 'немає ключа'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Automated Billboard Autopilot Control Center */}
      {billboard && (
        <div className="p-6 rounded-xl border border-cyan-500/30 bg-white dark:bg-[#0C1322] space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Bot className="w-5 h-5 text-cyan-500" />
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Автоматизований Білборд NEXORA (Автопілот)
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded text-xs font-semibold ${
                    billboard.enabled
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {billboard.enabled ? 'АКТИВНИЙ' : 'ПАУЗА'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Сервер сам по колу підбирає оффери NEXORA DIGITAL LAB ({billboard.slotsCount} слотів),
                генерує свіжі тексти та публікує банери в Telegram і Instagram без ручного введення.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={billboardBusy !== null}
                onClick={() => handleUpdateBillboard({ enabled: !billboard.enabled })}
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60 ${
                  billboard.enabled
                    ? 'border border-amber-500/50 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                {billboard.enabled ? 'Зупинити Автопілот' : 'Увімкнути Автопілот'}
              </button>

              <button
                type="button"
                disabled={billboardBusy !== null || billboard.isRunningNow}
                onClick={handleRunBillboardNow}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <Play className="w-3.5 h-3.5" />
                {billboardBusy === 'run' || billboard.isRunningNow
                  ? 'Публікуємо цикл...'
                  : 'Опублікувати слот зараз (1 клік)'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            {/* Schedule & Channels */}
            <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Частота публікацій
                </label>
                <select
                  value={billboard.intervalMinutes}
                  disabled={billboardBusy === 'config'}
                  onChange={(e) =>
                    handleUpdateBillboard({ intervalMinutes: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-medium text-slate-900 dark:text-white"
                >
                  <option value={60}>Щогодини (тестовий режим)</option>
                  <option value={360}>Кожні 6 годин</option>
                  <option value={720}>Кожні 12 годин (2 рази/день)</option>
                  <option value={1440}>Раз на 24 години</option>
                  <option value={2880}>Раз на 2 дні</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Канали автопостингу
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={billboard.channels.telegram}
                    onChange={(e) =>
                      handleUpdateBillboard({
                        channels: { ...billboard.channels, telegram: e.target.checked },
                      })
                    }
                    className="rounded border-slate-400"
                  />
                  Telegram (автофото + текст){' '}
                  <span
                    className={`text-[10px] font-semibold ${
                      billboard.telegramReady
                        ? 'text-emerald-500'
                        : 'text-amber-500'
                    }`}
                  >
                    {billboard.telegramReady ? 'готово' : 'очікує тест групи'}
                  </span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={billboard.channels.instagram}
                    onChange={(e) =>
                      handleUpdateBillboard({
                        channels: { ...billboard.channels, instagram: e.target.checked },
                      })
                    }
                    className="rounded border-slate-400"
                  />
                  Instagram (@nexoratreid){' '}
                  <span className="text-[10px] text-cyan-500 font-semibold">
                    {billboard.instagramReady ? 'токен є' : 'не підкл.'}
                  </span>
                </label>
              </div>

              <div className="sm:col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Telegram Chat ID для рекламної групи
                  </label>
                  <span
                    className={`text-[10px] font-semibold ${
                      billboard.telegramAdsVerified
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {billboard.telegramAdsVerified
                      ? 'Підтверджено (автопублікація дозволена)'
                      : 'Автопублікацію заблоковано до успішного тесту'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={tgAdsChatInput}
                    onChange={(e) => setTgAdsChatInput(e.target.value)}
                    placeholder="-1004336110025"
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-mono text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={billboardBusy !== null}
                    onClick={handleSaveAdsGroupId}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Зберегти ID
                  </button>
                  <button
                    type="button"
                    disabled={billboardBusy !== null}
                    onClick={handleTestAdsGroup}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 disabled:opacity-60 text-cyan-700 dark:text-cyan-300 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3 h-3" />
                    {billboardBusy === 'tg-ads-test' ? 'Тест...' : 'Тест рекламної групи'}
                  </button>
                </div>
                {(!integrations?.telegram.connected || integrations?.telegram.adsLastError) && (
                  <div className="text-[11px] text-amber-600 dark:text-amber-400 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {integrations?.telegram.adsLastError ||
                        'Спочатку вкажіть робочий TELEGRAM_BOT_TOKEN (від @BotFather), інакше тест групи поверне 401.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('ads')}
                      className="underline font-semibold cursor-pointer"
                    >
                      Відкрити налаштування Telegram-бота
                    </button>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={billboard.useAiGeneration}
                    onChange={(e) =>
                      handleUpdateBillboard({ useAiGeneration: e.target.checked })
                    }
                    className="rounded border-slate-400"
                  />
                  <Sparkles className="w-3.5 h-3.5 text-cyan-500" />
                  Генерувати свіжі тексти через AI
                </label>

                <div className="text-[11px] font-mono text-slate-500 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  {billboard.enabled && billboard.nextRunAt
                    ? `Наступний: ${formatDateTime(billboard.nextRunAt)}`
                    : `Наступний слот: ${billboard.nextSlot.title}`}
                </div>
              </div>
            </div>

            {/* Zero-touch CDN sync for Instagram */}
            <div className="md:col-span-5 p-4 rounded-xl bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <UploadCloud className="w-4 h-4 text-cyan-500" />
                  Авто-CDN банерів для Instagram
                </div>
                <span className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400">
                  {billboard.cachedBannersCount} / {billboard.totalBannersCount} у CDN
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {billboard.imgbbConfigured
                  ? `ImgBB підключено (${billboard.maskedImgbbKey || 'активно'}) — сервер сам завантажує банери без вашої участі.`
                  : 'Один раз додайте безкоштовний ключ з api.imgbb.com — і Instagram-білборд публікуватиме картинки повністю автоматично.'}
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={imgbbKeyInput}
                  onChange={(e) => setImgbbKeyInput(e.target.value)}
                  placeholder={
                    billboard.imgbbConfigured
                      ? billboard.maskedImgbbKey || 'Оновити ImgBB API Key'
                      : 'Вставте ImgBB API Key (api.imgbb.com)'
                  }
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-mono text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={!imgbbKeyInput.trim() || billboardBusy !== null}
                  onClick={() => handleUpdateBillboard({ imgbbApiKey: imgbbKeyInput })}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Підключити
                </button>
                {billboard.imgbbConfigured &&
                  billboard.cachedBannersCount < billboard.totalBannersCount && (
                    <button
                      type="button"
                      disabled={billboardBusy !== null}
                      onClick={handleSyncBillboardMedia}
                      className="px-2.5 py-1.5 rounded-lg border border-cyan-500/40 text-xs font-semibold text-cyan-600 dark:text-cyan-400 cursor-pointer whitespace-nowrap"
                    >
                      Залити {billboard.totalBannersCount} банери
                    </button>
                  )}
              </div>
            </div>
          </div>

          {billboard.logs.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Останні запуски білборду (всього опубліковано циклів: {billboard.totalPublished})
                </span>
                <span className="text-slate-500">{billboard.lastStatus}</span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14]">
                {billboard.logs.slice(0, 5).map((entry) => (
                  <div
                    key={entry.id}
                    className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-slate-500 shrink-0">
                        {formatDateTime(entry.timestamp)}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px] font-semibold">
                        {entry.trigger === 'auto' ? 'АВТО' : 'РУЧН'}
                      </span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {entry.slotTitle}
                      </span>
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 shrink-0">
                      TG: <strong className="text-slate-700 dark:text-slate-200">{entry.telegramStatus}</strong> · IG:{' '}
                      <strong className="text-slate-700 dark:text-slate-200">{entry.instagramStatus}</strong>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Meta & TikTok API Connection + Live Analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Meta (Instagram) Card */}
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-gradient-to-br from-pink-500/20 to-violet-500/20 text-pink-500">
                <Instagram className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Meta / Instagram Graph & Ads API
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {analytics?.meta.igUsername ||
                    integrations?.instagram.accountLabel ||
                    'Підключення бізнес-профілю та реклами'}
                  {integrations?.instagram.connected && integrations.instagram.source === 'env'
                    ? ' · із .env / Secrets'
                    : ''}
                  {integrations?.instagram.expiresAt
                    ? ` · дійсний до ${formatShortDate(integrations.instagram.expiresAt)}`
                    : ''}
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded text-xs font-semibold ${
                integrations?.instagram.connected
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
              }`}
            >
              {integrations?.instagram.connected ? 'Підключено' : 'Не підключено'}
            </span>
          </div>

          {/* Live Meta Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Підписники IG</div>
              <div className="mt-1 font-mono font-bold text-sm text-slate-900 dark:text-white">
                {analytics?.meta.followersCount !== null &&
                analytics?.meta.followersCount !== undefined
                  ? analytics.meta.followersCount.toLocaleString('uk-UA')
                  : '—'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Медіа IG</div>
              <div className="mt-1 font-mono font-bold text-sm text-slate-900 dark:text-white">
                {analytics?.meta.mediaCount !== null && analytics?.meta.mediaCount !== undefined
                  ? analytics.meta.mediaCount.toLocaleString('uk-UA')
                  : '—'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Витрати Ads (30д)</div>
              <div className="mt-1 font-mono font-bold text-sm text-slate-900 dark:text-white">
                {analytics?.meta.adSpend30d !== null && analytics?.meta.adSpend30d !== undefined
                  ? `${analytics.meta.adSpend30d} ${analytics.meta.adCurrency}`
                  : '—'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">План бюджету CRM</div>
              <div className="mt-1 font-mono font-bold text-sm text-cyan-600 dark:text-cyan-400">
                {formatUah(metrics.metaAdSpent)}
              </div>
            </div>
          </div>

          {analytics?.meta.note && (
            <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {analytics.meta.note}
            </div>
          )}

          {analytics?.meta.recentMedia && analytics.meta.recentMedia.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Останні публікації з Instagram API:
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14]">
                {analytics.meta.recentMedia.map((m) => (
                  <div key={m.id} className="p-2.5 flex items-center justify-between gap-3 text-xs">
                    <span className="truncate text-slate-700 dark:text-slate-200">
                      {m.caption}
                    </span>
                    <span className="font-mono text-slate-500 shrink-0">
                      ♥ {m.likes} · 💬 {m.comments}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Meta OAuth + Token Controls */}
          <form onSubmit={handleSaveInstagram} className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={busySocial === 'meta-oauth'}
              onClick={() => handleConnectOAuth('meta')}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-gradient-to-r from-pink-600 to-violet-600 hover:opacity-90 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {busySocial === 'meta-oauth'
                ? 'Відкриваємо Meta...'
                : integrations?.instagram.connected
                  ? 'Перепідключити через Meta OAuth'
                  : 'Підключити через Meta OAuth'}
            </button>
            {integrations && !integrations.instagram.oauthConfigured && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Meta OAuth потребує <code className="font-mono">META_APP_ID</code> і <code className="font-mono">META_APP_SECRET</code> у Secrets. Без них використовуйте поле Access Token нижче.
              </p>
            )}

            <div className="flex gap-2">
              <input
                type="password"
                value={metaToken}
                onChange={(e) => setMetaToken(e.target.value)}
                placeholder={
                  integrations?.instagram.maskedToken || 'Або вставте Meta / Instagram Access Token'
                }
                className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={!metaToken.trim() || busySocial === 'meta-save'}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {busySocial === 'meta-save' ? '...' : 'Зберегти'}
              </button>
              {integrations?.instagram.connected && (
                <>
                  <button
                    type="button"
                    disabled={busySocial === 'meta-test'}
                    onClick={handleTestInstagram}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Тест
                  </button>
                  <button
                    type="button"
                    onClick={handleDisconnectInstagram}
                    title="Відключити Meta / Instagram"
                    className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-red-500 cursor-pointer"
                  >
                    <Unplug className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowMetaHelp((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-cyan-500 cursor-pointer"
            >
              <HelpCircle className="w-3 h-3" />
              {showMetaHelp ? 'Сховати OAuth Redirect URI' : 'Показати OAuth Redirect URI та Secrets'}
            </button>

            {showMetaHelp && (
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <div className="flex items-center gap-1">
                  <code className="flex-1 truncate font-mono text-[10px] text-cyan-600 dark:text-cyan-400">
                    {`${window.location.origin}/auth/meta/callback`}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}/auth/meta/callback`);
                      setNotice('Meta Redirect URI скопійовано.');
                    }}
                    className="p-1 text-slate-400 hover:text-cyan-500 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                </div>
                <div>
                  Secrets: <code className="font-mono">META_APP_ID</code>,{' '}
                  <code className="font-mono">META_APP_SECRET</code> (або{' '}
                  <code className="font-mono">META_ACCESS_TOKEN</code>).
                </div>
              </div>
            )}
          </form>
        </div>

        {/* TikTok Card */}
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-slate-900 text-white dark:bg-slate-800">
                <Video className="w-5 h-5 text-cyan-400" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  TikTok Content & Business API
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {analytics?.tiktok.displayName ||
                    integrations?.tiktok.accountLabel ||
                    'Автопублікація відео та перегляд статистики'}
                  {integrations?.tiktok.connected && integrations.tiktok.source === 'env'
                    ? ' · із .env / Secrets'
                    : ''}
                  {integrations?.tiktok.expiresAt
                    ? ` · дійсний до ${formatShortDate(integrations.tiktok.expiresAt)}`
                    : ''}
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded text-xs font-semibold ${
                integrations?.tiktok.connected
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
              }`}
            >
              {integrations?.tiktok.connected ? 'Підключено' : 'Не підключено'}
            </span>
          </div>

          {/* Live TikTok Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Підписники TT</div>
              <div className="mt-1 font-mono font-bold text-sm text-slate-900 dark:text-white">
                {analytics?.tiktok.followersCount !== null &&
                analytics?.tiktok.followersCount !== undefined
                  ? analytics.tiktok.followersCount.toLocaleString('uk-UA')
                  : '—'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Усього лайків</div>
              <div className="mt-1 font-mono font-bold text-sm text-slate-900 dark:text-white">
                {analytics?.tiktok.likesCount !== null &&
                analytics?.tiktok.likesCount !== undefined
                  ? analytics.tiktok.likesCount.toLocaleString('uk-UA')
                  : '—'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Відео в профілі</div>
              <div className="mt-1 font-mono font-bold text-sm text-slate-900 dark:text-white">
                {analytics?.tiktok.videoCount !== null &&
                analytics?.tiktok.videoCount !== undefined
                  ? analytics.tiktok.videoCount.toLocaleString('uk-UA')
                  : '—'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">План бюджету CRM</div>
              <div className="mt-1 font-mono font-bold text-sm text-cyan-600 dark:text-cyan-400">
                {formatUah(metrics.tiktokAdSpent)}
              </div>
            </div>
          </div>

          {analytics?.tiktok.note && (
            <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {analytics.tiktok.note}
            </div>
          )}

          {analytics?.tiktok.recentVideos && analytics.tiktok.recentVideos.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Останні відео з TikTok API:
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14]">
                {analytics.tiktok.recentVideos.map((v) => (
                  <div key={v.id} className="p-2.5 flex items-center justify-between gap-3 text-xs">
                    <span className="truncate text-slate-700 dark:text-slate-200">
                      {v.caption}
                    </span>
                    <span className="font-mono text-slate-500 shrink-0">
                      👁 {v.views ?? 0} · ♥ {v.likes} · ↗ {v.shares ?? 0}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TikTok OAuth + Token Controls */}
          <form onSubmit={handleSaveTikTok} className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={busySocial === 'tiktok-oauth'}
              onClick={() => handleConnectOAuth('tiktok')}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {busySocial === 'tiktok-oauth'
                ? 'Відкриваємо TikTok...'
                : integrations?.tiktok.connected
                  ? 'Перепідключити через TikTok OAuth'
                  : 'Підключити через TikTok OAuth'}
            </button>
            {integrations && !integrations.tiktok.oauthConfigured && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                TikTok OAuth потребує <code className="font-mono">TIKTOK_CLIENT_KEY</code> і <code className="font-mono">TIKTOK_CLIENT_SECRET</code> у Secrets. Без них використовуйте поле Access Token нижче.
              </p>
            )}

            <div className="flex gap-2">
              <input
                type="password"
                value={tiktokToken}
                onChange={(e) => setTiktokToken(e.target.value)}
                placeholder={integrations?.tiktok.maskedToken || 'Або вставте TikTok Access Token'}
                className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={!tiktokToken.trim() || busySocial === 'tiktok-save'}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {busySocial === 'tiktok-save' ? '...' : 'Зберегти'}
              </button>
              {integrations?.tiktok.connected && (
                <>
                  {integrations.tiktok.hasRefreshToken && (
                    <button
                      type="button"
                      disabled={busySocial === 'tiktok-refresh'}
                      onClick={handleRefreshTikTok}
                      title="Оновити OAuth2 Access Token через refresh_token"
                      className="px-3 py-2 rounded-lg border border-cyan-500/40 text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/10 cursor-pointer whitespace-nowrap"
                    >
                      {busySocial === 'tiktok-refresh' ? '...' : 'Оновити токен'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busySocial === 'tiktok-test'}
                    onClick={handleTestTikTok}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Тест
                  </button>
                  <button
                    type="button"
                    onClick={handleDisconnectTikTok}
                    title="Відключити TikTok"
                    className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-red-500 cursor-pointer"
                  >
                    <Unplug className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowTikTokHelp((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-cyan-500 cursor-pointer"
            >
              <HelpCircle className="w-3 h-3" />
              {showTikTokHelp ? 'Сховати OAuth Redirect URI' : 'Показати OAuth Redirect URI та Secrets'}
            </button>

            {showTikTokHelp && (
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <div className="flex items-center gap-1">
                  <code className="flex-1 truncate font-mono text-[10px] text-cyan-600 dark:text-cyan-400">
                    {`${window.location.origin}/auth/tiktok/callback`}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}/auth/tiktok/callback`);
                      setNotice('TikTok Redirect URI скопійовано.');
                    }}
                    className="p-1 text-slate-400 hover:text-cyan-500 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                </div>
                <div>
                  Secrets: <code className="font-mono">TIKTOK_CLIENT_KEY</code>,{' '}
                  <code className="font-mono">TIKTOK_CLIENT_SECRET</code> (або{' '}
                  <code className="font-mono">TIKTOK_ACCESS_TOKEN</code>).
                </div>
              </div>
            )}
          </form>
        </div>
      </div>

      {/* Main Page Promo Kit & UTM Links */}
      <div className="p-6 rounded-xl border border-cyan-500/30 bg-white dark:bg-[#0C1322] space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ExternalLink className="w-4 h-4 text-cyan-500" />
              Рекламний набір для головної сторінки NEXORA DIGITAL LAB
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ведіть трафік із реклами прямо на форму заявки головної сторінки з автоматичною фіксацією рекламного джерела (UTM) у CRM та Telegram
            </p>
          </div>
          <a
            href="/#order-form"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5 text-cyan-500" />
            Відкрити головну сторінку
          </a>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Landing URL & UTM Generator */}
          <div className="lg:col-span-7 space-y-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 space-y-2.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Публічна адреса головної сторінки (додається в рекламу та автопілот):
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={landingUrlInput}
                  onChange={(e) => setLandingUrlInput(e.target.value)}
                  placeholder="https://your-nexora-domain.com"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-mono text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={!landingUrlInput.trim() || billboardBusy !== null}
                  onClick={() => handleUpdateBillboard({ landingUrl: landingUrlInput })}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Зберегти URL в автопілот
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Щоб клієнти з зовнішньої реклами бачили головну сторінку без авторизації, вкажіть публічний Shared/Deploy URL додатку або ваш власний домен.
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Готові рекламні посилання на форму заявки (UTM-мітки передаються у CRM):
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  {
                    label: 'Instagram Ads / Шапка профілю',
                    source: 'instagram',
                    medium: 'cpc',
                  },
                  {
                    label: 'Telegram канал / Розсилка',
                    source: 'telegram',
                    medium: 'billboard',
                  },
                  {
                    label: 'TikTok Ads / Біо профілю',
                    source: 'tiktok',
                    medium: 'cpc',
                  },
                ].map((ch) => {
                  const base = (landingUrlInput || window.location.origin).trim().replace(/\/+$/, '').replace(/#.*$/, '');
                  const tracked = `${base}/?utm_source=${ch.source}&utm_medium=${ch.medium}&utm_campaign=nexora_main#order-form`;
                  return (
                    <button
                      key={ch.source}
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(tracked);
                        setNotice(`Скопійовано UTM-посилання для ${ch.label}: ${tracked}`);
                      }}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] hover:border-cyan-500 text-left space-y-1 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1 text-xs font-semibold text-slate-900 dark:text-white">
                        <span className="truncate">{ch.label}</span>
                        <Copy className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 truncate">{tracked}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Готовий текст таргетованої реклами (Meta Ads / TikTok / Telegram)
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const base = (landingUrlInput || window.location.origin).trim().replace(/\/+$/, '').replace(/#.*$/, '');
                    const link = `${base}/?utm_source=meta_ads&utm_campaign=nexora_main#order-form`;
                    const adCopy = `Заголовок: Цифрова інфраструктура NEXORA DIGITAL LAB під ключ\n\nТекст оголошення:\nВтрачаєте клієнтів через ручну обробку заявок і розрізнені таблиці?\n\nNEXORA DIGITAL LAB запускає за 5–14 днів:\n— Комерційні сайти та лендінги з CRM\n— Telegram-ботів і магазини BotCraft (від 790 ₴/міс)\n— AI-агента продажів для миттєвих КП\n— Налаштування реклами Meta та TikTok\n\nПереходьте на головну сторінку та залишайте заявку — підготуємо розрахунок за 24 години:\n${link}`;
                    navigator.clipboard.writeText(adCopy);
                    setNotice('Повний рекламний текст для головної сторінки скопійовано в буфер обміну.');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  Скопіювати текст оголошення
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                <strong>Заголовок:</strong> Цифрова інфраструктура NEXORA DIGITAL LAB під ключ · <strong>Кнопка CTA:</strong> Залишити заявку · <strong>Аудиторія:</strong> власники бізнесу, інтернет-магазини, б’юті, СТО та сервіси України (24–45 р.).
              </p>
            </div>
          </div>

          {/* Right: 16:9 Wide Promo Banner */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] overflow-hidden flex flex-col">
            <div className="relative aspect-video bg-[#060A14] overflow-hidden">
              <img
                src="/src/assets/images/nexora_main_page_hero_promo_1795702367653.jpg"
                alt="Широкий банер головної сторінки NEXORA DIGITAL LAB"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-slate-950/80 border border-slate-700/80 text-[10px] font-semibold text-cyan-300">
                Широкий банер 16:9 · Meta / Сайт / Telegram
              </span>
            </div>
            <div className="p-4 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  Промо-банер головної сторінки NEXORA DIGITAL LAB
                </div>
                <div className="text-[11px] text-slate-500">
                  Для Facebook Link Ads, Telegram-постів та презентації
                </div>
              </div>
              <a
                href="/src/assets/images/nexora_main_page_hero_promo_1795702367653.jpg"
                download="nexora-main-page-16x9.jpg"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                JPG 16:9
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Banner Studio (Generate & Download PNG/JPG) */}
      <BannerGenerator
        token={token}
        imgbbConfigured={Boolean(billboard?.imgbbConfigured)}
        telegramReady={Boolean(integrations?.telegram?.connected)}
        telegramAdsVerified={Boolean(integrations?.telegram?.adsChatVerified)}
        useInPostLabel={
          billboard?.imgbbConfigured
            ? 'Завантажити в CDN та підставити у форму'
            : 'Прикріпити банер у форму публікації нижче'
        }
        onUseInPost={async (payload) => {
          setError(null);
          let publicUrl = '';
          if (billboard?.imgbbConfigured) {
            const uploaded = await marketingOAuthClient.uploadBannerBase64ToImgbb(
              payload.imageDataUrl,
              payload.fileName,
              token
            );
            publicUrl = uploaded.url;
          }
          setAttachedBannerDataUrl(payload.imageDataUrl);
          setPostForm((prev) => ({
            ...prev,
            platform: publicUrl ? payload.platform : 'Telegram',
            title: payload.title,
            caption: payload.caption,
            hashtags: payload.hashtags,
            mediaUrl: publicUrl || prev.mediaUrl,
          }));
          setNotice(
            publicUrl
              ? `Банер «${payload.title}» завантажено на ImgBB CDN (${publicUrl}) та підставлено у форму публікації нижче.`
              : `Банер «${payload.title}» прикріплено у форму публікації нижче (можна одразу опублікувати в Telegram або скачати JPG).`
          );
        }}
      />

      {/* Ready NEXORA DIGITAL LAB Ad Creatives */}
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-cyan-500" />
              Готові рекламні креативи NEXORA DIGITAL LAB
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Натисніть «Підставити в пост», щоб автоматично заповнити форму публікації, або завантажте JPG для таргетованої реклами
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {NEXORA_AD_CREATIVES.map((creative) => (
            <div
              key={creative.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] overflow-hidden flex flex-col"
            >
              <div className="relative aspect-[4/3] bg-[#060A14] overflow-hidden">
                <img
                  src={creative.imagePath}
                  alt={creative.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-slate-950/80 border border-slate-700/80 text-[10px] font-semibold text-cyan-300">
                  {creative.badge}
                </span>
              </div>
              <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    {creative.title}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-3">
                    {creative.caption}
                  </p>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const isPrivateOrigin = /ais-dev-|ais-pre-|localhost|127\.0\.0\.1/i.test(
                        window.location.origin
                      );
                      const fullUrl = `${window.location.origin}${creative.imagePath}`;
                      setPostForm((prev) => ({
                        ...prev,
                        platform: prev.platform === 'Telegram' ? 'Telegram' : creative.platform,
                        title: creative.title,
                        caption: creative.caption,
                        hashtags: creative.hashtags,
                        mediaUrl: isPrivateOrigin ? creative.imagePath : fullUrl,
                      }));
                      setNotice(
                        isPrivateOrigin
                          ? `Креатив «${creative.title}» підставлено разом із локальним банером (сервер автоматично використає ImgBB CDN для Instagram або надішле файл напряму в Telegram).`
                          : `Креатив «${creative.title}» підставлено у форму публікації нижче.`
                      );
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Send className="w-3 h-3" />
                    Підставити в пост
                  </button>
                  <a
                    href={creative.imagePath}
                    download={creative.fileName}
                    title="Завантажити JPG"
                    className="inline-flex items-center justify-center p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-cyan-500 hover:text-cyan-500"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Analytics Breakdown + Post Automation Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Channel Breakdown & Automation Rules */}
        <div className="lg:col-span-5 space-y-6">
          <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-cyan-500" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Розподіл публікацій за каналами
              </h2>
            </div>
            <div className="space-y-3">
              {[
                { label: 'Instagram (Meta)', count: metrics.igCount, color: 'bg-pink-500' },
                { label: 'TikTok', count: metrics.ttCount, color: 'bg-cyan-500' },
                { label: 'Telegram', count: metrics.tgCount, color: 'bg-blue-500' },
              ].map((row) => (
                <div key={row.label} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {row.label}
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {row.count}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${row.color}`}
                      style={{ width: `${Math.round((row.count / maxChannelPosts) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Workflow className="w-4 h-4 text-cyan-500" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Тригери автомаркетингу
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('automation')}
                className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                Усі правила
              </button>
            </div>
            {marketingRules.length === 0 ? (
              <div className="text-xs text-slate-500">Правила автоматизації не знайдені.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {marketingRules.map((r) => (
                  <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {r.name}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {r.trigger_event} · запусків: {r.runs_count}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleRule(r)}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold shrink-0 cursor-pointer ${
                        r.is_enabled === 1
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      {r.is_enabled === 1 ? 'Увімкнено' : 'Вимкнено'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Post Automation Composer */}
        <form
          onSubmit={handleSchedulePost}
          className="lg:col-span-7 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-cyan-500" />
              Автоматизація постів у Instagram, TikTok & Telegram
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Черга Firestore + API-публікація
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Платформа
              </label>
              <select
                value={postForm.platform}
                onChange={(e) =>
                  setPostForm({
                    ...postForm,
                    platform: e.target.value as 'Instagram' | 'TikTok' | 'Telegram',
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
              >
                <option value="Instagram">Instagram (Meta)</option>
                <option value="Telegram">Telegram (рекламна група)</option>
                <option value="TikTok">TikTok (відео .mp4)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Дата в черзі
              </label>
              <input
                type="date"
                value={postForm.scheduledDate}
                onChange={(e) => setPostForm({ ...postForm, scheduledDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm font-mono text-slate-900 dark:text-white"
              />
            </div>
            {postForm.platform === 'TikTok' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Видимість TikTok
                </label>
                <select
                  value={postForm.privacyLevel}
                  onChange={(e) =>
                    setPostForm({
                      ...postForm,
                      privacyLevel: e.target.value as 'SELF_ONLY' | 'PUBLIC_TO_EVERYONE',
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
                >
                  <option value="SELF_ONLY">Приватне (SELF_ONLY)</option>
                  <option value="PUBLIC_TO_EVERYONE">Публічне (PUBLIC)</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Хештеги
                </label>
                <input
                  type="text"
                  value={postForm.hashtags}
                  onChange={(e) => setPostForm({ ...postForm, hashtags: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Заголовок кампанії / посту *
            </label>
            <input
              type="text"
              required
              value={postForm.title}
              onChange={(e) => setPostForm({ ...postForm, title: e.target.value })}
              placeholder="Наприклад: Автозапис у Telegram для салонів Хмельницького"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Текст посту / підпис *
            </label>
            <textarea
              rows={3}
              required
              value={postForm.caption}
              onChange={(e) => setPostForm({ ...postForm, caption: e.target.value })}
              placeholder="Опишіть оффер, біль клієнта та заклик перейти у Telegram-бот..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
            />
          </div>

          {attachedBannerDataUrl && (
            <div className="p-3 rounded-lg border border-cyan-500/40 bg-slate-50 dark:bg-[#060A14] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={attachedBannerDataUrl}
                  alt="Прикріплений банер"
                  className="w-12 h-12 rounded object-cover border border-slate-300 dark:border-slate-700 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    Банер зі студії прикріплено до посту
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Для Telegram надішлеться напряму; для Instagram потрібен ImgBB CDN URL вище
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAttachedBannerDataUrl('')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-red-500 hover:text-red-500 text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Прибрати
              </button>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {postForm.platform === 'Telegram'
                ? 'HTTPS URL фото або локальний банер (опційно — порожньо = текстовий пост)'
                : postForm.platform === 'TikTok'
                  ? 'Публічний HTTPS URL відео (.mp4 / .mov) для TikTok API *'
                  : 'Публічний HTTPS URL медіа або локальний банер (JPEG / Reels)'}
            </label>
            <input
              type="text"
              value={postForm.mediaUrl}
              onChange={(e) => setPostForm({ ...postForm, mediaUrl: e.target.value })}
              placeholder={
                postForm.platform === 'TikTok'
                  ? 'https://your-cdn.com/nexora-promo.mp4'
                  : 'https://i.ibb.co/.../nexora-banner.jpg'
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {postForm.platform === 'Telegram' ? (
                <>
                  Публікація йде виключно у підтверджену рекламну групу ({integrations?.telegram.adsChatId || 'Chat ID не вказано'}). Для тексту можна залишити поле порожнім.
                </>
              ) : postForm.platform === 'TikTok' ? (
                <>
                  TikTok Content Posting API приймає лише прямий HTTPS-лінк на відео <strong>.mp4 / .mov</strong> (статичні .jpg-банери через TikTok API не публікуються).
                </>
              ) : (
                <>
                  Для Instagram фото має бути саме у форматі <strong>JPEG (.jpg)</strong> за прямим публічним посиланням без авторизації (наприклад, <em>Direct link</em> із ImgBB або Cloudinary, а не <code>ais-dev-...</code> чи HTML-сторінка).
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap justify-end gap-3 pt-1">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5 text-cyan-500" />
              Запланувати у чергу
            </button>
            <button
              type="button"
              disabled={publishingId === 'new'}
              onClick={handlePublishFormNow}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {publishingId === 'new' ? 'Публікуємо...' : `Опублікувати в ${postForm.platform} через API`}
            </button>
          </div>
        </form>
      </div>

      {/* Post Automation Queue Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Черга постів для автоматизації ({filteredPosts.length})
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {(['Усі', 'Instagram', 'TikTok', 'Telegram'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setPlatformFilter(tab)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                  platformFilter === tab
                    ? 'bg-cyan-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {filteredPosts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            У черзі ще немає постів. Додайте публікацію вище або згенеруйте контент-пак у AI Content Studio.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredPosts.map((item) => {
              const supportsApiPublish =
                item.platform === 'Instagram' ||
                item.platform === 'TikTok' ||
                item.platform === 'Telegram';
              return (
                <div
                  key={item.id}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-cyan-600 dark:text-cyan-400">
                        {item.platform}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">{item.content_type}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-500">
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

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {supportsApiPublish && item.status !== 'Опубліковано' && (
                      <>
                        <input
                          type="text"
                          value={publishUrlByItem[item.id] || ''}
                          onChange={(e) =>
                            setPublishUrlByItem((prev) => ({
                              ...prev,
                              [item.id]: e.target.value,
                            }))
                          }
                          placeholder={
                            item.platform === 'Telegram'
                              ? 'URL фото (опційно)...'
                              : item.platform === 'TikTok'
                                ? 'HTTPS URL .mp4 відео...'
                                : 'HTTPS URL медіа для API...'
                          }
                          className="w-44 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-[11px] font-mono text-slate-900 dark:text-white"
                        />
                        <button
                          type="button"
                          disabled={publishingId === item.id}
                          onClick={() => handlePublishExisting(item)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          {publishingId === item.id ? '...' : 'Опублікувати'}
                        </button>
                      </>
                    )}

                    {item.status === 'Опубліковано' && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 px-2">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Опубліковано
                      </span>
                    )}

                    <select
                      value={item.status}
                      onChange={(e) => handleStatusChange(item.id, e.target.value)}
                      className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-medium text-slate-800 dark:text-slate-200"
                    >
                      <option value="Чернетка">Чернетка</option>
                      <option value="Заплановано">Заплановано</option>
                      <option value="Опубліковано">Опубліковано</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => handleDeletePost(item.id)}
                      title="Видалити пост"
                      className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
