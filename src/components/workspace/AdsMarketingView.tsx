import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  HelpCircle,
  Pause,
  Play,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Unplug,
} from 'lucide-react';
import { ApiRequestError, apiRequest, formatUah } from '../../lib/api';
import { marketingOAuthClient } from '../../services/marketingOAuthClient';
import {
  confirmAdCampaignBudget,
  createAdCampaign,
  deleteAdCampaign,
  fetchAdCampaigns,
  updateAdCampaignStatus,
} from '../../lib/firestoreStore';
import type { AdCampaign, IntegrationsStatus } from '../../types';

interface DetectedChat {
  id: string;
  title: string;
  type: string;
  username?: string;
}

interface AdsMarketingViewProps {
  token: string;
}

export function AdsMarketingView({ token }: AdsMarketingViewProps) {
  const [campaigns, setCampaigns] = useState<AdCampaign[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [tgToken, setTgToken] = useState('');
  const [tgChatId, setTgChatId] = useState('');
  const [tgAdsChatId, setTgAdsChatId] = useState('');
  const [detectedChats, setDetectedChats] = useState<DetectedChat[]>([]);
  const [detectingChats, setDetectingChats] = useState(false);
  const [testingAdsGroup, setTestingAdsGroup] = useState(false);

  const [metaToken, setMetaToken] = useState('');
  const [tiktokToken, setTiktokToken] = useState('');
  const [busySocial, setBusySocial] = useState<string | null>(null);
  const [showMetaHelp, setShowMetaHelp] = useState(false);
  const [showTikTokHelp, setShowTikTokHelp] = useState(false);

  const [campaignForm, setCampaignForm] = useState({
    name: '',
    platform: 'Meta Ads (Instagram)',
    objective: 'Ліди та заявки',
    audience: 'Власники бізнесу, 25–45, Україна',
    daily_budget: '500',
    total_budget: '7500',
  });

  const [confirmCampaign, setConfirmCampaign] = useState<AdCampaign | null>(null);

  async function loadAll() {
    try {
      const [campaignList, intStatus] = await Promise.all([
        fetchAdCampaigns(),
        apiRequest<IntegrationsStatus>('/api/integrations', { token }),
      ]);
      setCampaigns(campaignList);
      setIntegrations(intStatus);
      setError(null);
      if (intStatus?.telegram?.chatId) {
        setTgChatId(intStatus.telegram.chatId);
      }
      if (intStatus?.telegram?.adsChatId !== undefined) {
        setTgAdsChatId(intStatus.telegram.adsChatId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося завантажити дані реклами.');
    }
  }

  useEffect(() => {
    loadAll();
  }, [token]);

  useEffect(() => {
    return marketingOAuthClient.subscribeOAuth2Messages(
      (evt) => {
        setError(null);
        setNotice(
          evt.message ||
            `${evt.provider === 'tiktok' ? 'TikTok' : 'Instagram / Meta'} успішно підключено!`
        );
        loadAll();
      },
      (msg) => {
        setError(msg);
      }
    );
  }, [token]);

  async function handleSaveTelegram(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/integrations/telegram', {
        method: 'POST',
        token,
        body: {
          bot_token: tgToken,
          chat_id: tgChatId,
          ads_chat_id: tgAdsChatId,
        },
      });
      setTgToken('');
      setNotice('Налаштування Telegram Bot API та каналів перевірено та безпечно збережено.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка перевірки Telegram.');
    }
  }

  async function handleTestTelegram() {
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/integrations/telegram/test', { method: 'POST', token });
      setNotice('Тестове повідомлення надіслано у ваш особистий Telegram (заявки та Радар).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося надіслати тестове повідомлення.');
    }
  }

  async function handleTestAdsGroup() {
    setError(null);
    setNotice(null);
    setTestingAdsGroup(true);
    try {
      const res = await marketingOAuthClient.testTelegramAdsGroup(tgAdsChatId, token);
      const r = res.result;
      setNotice(
        `Рекламну групу «${r.chatTitle || r.chatId}» (${r.chatId}) підтверджено! Роль бота: ${r.botStatus || 'ok'}, тестове повідомлення надіслано${r.messageId ? ` (ID: ${r.messageId})` : ''}. Автопублікацію реклами розблоковано.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося перевірити рекламну групу Telegram.');
      await loadAll();
    } finally {
      setTestingAdsGroup(false);
    }
  }

  async function handleDetectChats() {
    setError(null);
    setNotice(null);
    setDetectingChats(true);
    try {
      const res = await apiRequest<{ chats: DetectedChat[] }>(
        '/api/integrations/telegram/detect-chats',
        {
          method: 'POST',
          token,
          body: { bot_token: tgToken },
        }
      );
      setDetectedChats(res.chats || []);
      if (!res.chats?.length) {
        setNotice(
          'Оновлень не знайдено. Надішліть /start боту у приватному чаті або повідомлення у групі з ботом, а потім повторіть пошук.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося визначити Chat ID.');
    } finally {
      setDetectingChats(false);
    }
  }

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
      await loadAll();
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
      await loadAll();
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
      await loadAll();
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
      await loadAll();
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
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка перевірки TikTok.');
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
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося відключити TikTok.');
    }
  }

  async function handleCreateCampaign(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await createAdCampaign({
        ...campaignForm,
        daily_budget: Number(campaignForm.daily_budget || 0),
        total_budget: Number(campaignForm.total_budget || 0),
      });
      setCampaignForm({
        name: '',
        platform: 'Meta Ads (Instagram)',
        objective: 'Ліди та заявки',
        audience: 'Власники бізнесу, 25–45, Україна',
        daily_budget: '500',
        total_budget: '7500',
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося створити кампанію.');
    }
  }

  async function handleConfirmBudgetAndLaunch() {
    if (!confirmCampaign) return;
    setError(null);
    try {
      await confirmAdCampaignBudget(confirmCampaign.id);
      setNotice(
        `Бюджет кампанії «${confirmCampaign.name}» (${formatUah(confirmCampaign.total_budget)}) підтверджено.`
      );
      setConfirmCampaign(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка підтвердження бюджету.');
    }
  }

  async function handleToggleCampaignStatus(c: AdCampaign) {
    setError(null);
    const nextStatus = c.status === 'Активна' ? 'Призупинено' : 'Активна';
    try {
      await updateAdCampaignStatus(c.id, nextStatus);
      setNotice(`Статус кампанії «${c.name}» змінено на «${nextStatus}».`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося оновити статус кампанії.');
    }
  }

  async function handleDeleteCampaign(id: string) {
    setError(null);
    try {
      await deleteAdCampaign(id);
      setNotice('Рекламну кампанію видалено.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося видалити кампанію.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Маркетингові канали та Рекламний центр
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Офіційні API-підключення Instagram (Meta), TikTok і Telegram та контроль рекламних
          бюджетів перед запуском
        </p>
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

      {/* Honest Integration Connections */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <form
          onSubmit={handleSaveTelegram}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Telegram Bot API</h2>
            <span
              className={`text-xs font-semibold ${
                integrations?.telegram.connected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {integrations?.telegram.connected ? 'Підключено' : 'Не підключено'}
            </span>
          </div>
          <input
            type="password"
            value={tgToken}
            onChange={(e) => setTgToken(e.target.value)}
            placeholder={
              integrations?.telegram.maskedToken || 'Токен бота (@BotFather)'
            }
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
          />
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Особистий Chat ID (заявки, контакти та Радар)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={tgChatId}
                onChange={(e) => setTgChatId(e.target.value)}
                placeholder="Особистий ID для лідів та Радара"
                className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={detectingChats}
                onClick={handleDetectChats}
                title="Знайти Chat ID з останніх повідомлень боту"
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 whitespace-nowrap cursor-pointer"
              >
                <Search className="w-3 h-3" />
                {detectingChats ? '...' : 'Знайти ID'}
              </button>
            </div>
          </div>

          <div className="space-y-1 pt-1 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Telegram Chat ID для рекламної групи
              </label>
              <span
                className={`text-[10px] font-semibold ${
                  integrations?.telegram.adsChatVerified
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {integrations?.telegram.adsChatVerified
                  ? 'Групу підтверджено'
                  : 'Очікує тест групи'}
              </span>
            </div>
            <input
              type="text"
              value={tgAdsChatId}
              onChange={(e) => setTgAdsChatId(e.target.value)}
              placeholder="-1004336110025"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Рекламні пости NEXORA публікуються лише сюди; заявки й Радар лишаються в особистому чаті.
            </p>
          </div>

          {detectedChats.length > 0 && (
            <div className="space-y-1 p-2 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Оберіть знайдений чат і натисніть «Зберегти»:
              </div>
              {detectedChats.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setTgChatId(c.id)}
                  className="w-full text-left px-2 py-1 rounded hover:bg-cyan-500/10 text-xs flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                    {c.title} ({c.type})
                  </span>
                  <span className="font-mono text-cyan-600 dark:text-cyan-400 shrink-0">
                    {c.id}
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="flex-1 py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
            >
              Зберегти
            </button>
            <button
              type="button"
              onClick={handleTestTelegram}
              title="Надіслати тестове повідомлення в особистий чат (Радар / заявки)"
              className="inline-flex items-center gap-1 py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <Send className="w-3 h-3" />
              Тест
            </button>
            <button
              type="button"
              disabled={testingAdsGroup}
              onClick={handleTestAdsGroup}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-semibold text-cyan-700 dark:text-cyan-300 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              {testingAdsGroup ? 'Перевірка доступу та відправка...' : 'Тест рекламної групи'}
            </button>
          </div>
        </form>

        <form
          onSubmit={handleSaveInstagram}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Instagram / Meta Ads
            </h2>
            <span
              className={`text-xs font-semibold ${
                integrations?.instagram.connected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {integrations?.instagram.connected ? 'Підключено' : 'Не підключено'}
            </span>
          </div>

          {integrations?.instagram.accountLabel && (
            <div className="text-xs font-medium text-cyan-600 dark:text-cyan-400 truncate">
              Акаунт: {integrations.instagram.accountLabel}
            </div>
          )}

          <button
            type="button"
            disabled={busySocial === 'meta-oauth'}
            onClick={() => handleConnectOAuth('meta')}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-gradient-to-r from-pink-600 to-violet-600 hover:opacity-90 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {busySocial === 'meta-oauth'
              ? 'Відкриваємо Meta...'
              : 'Підключити через Meta OAuth'}
          </button>

          <input
            type="password"
            value={metaToken}
            onChange={(e) => setMetaToken(e.target.value)}
            placeholder={
              integrations?.instagram.maskedToken || 'Або вставте Meta / Instagram Access Token'
            }
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
          />

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!metaToken.trim() || busySocial === 'meta-save'}
              className="flex-1 py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {busySocial === 'meta-save' ? 'Перевірка...' : 'Зберегти токен'}
            </button>
            {integrations?.instagram.connected && (
              <>
                <button
                  type="button"
                  disabled={busySocial === 'meta-test'}
                  onClick={handleTestInstagram}
                  className="py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Тест
                </button>
                <button
                  type="button"
                  onClick={handleDisconnectInstagram}
                  title="Відключити Instagram"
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
            {showMetaHelp ? 'Сховати налаштування OAuth' : 'Як налаштувати Meta OAuth / Token'}
          </button>

          {showMetaHelp && (
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <div>
                1. У Meta Developers додайте Redirect URI:
              </div>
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
                2. Додайте в Secrets <code className="font-mono">META_APP_ID</code> та{' '}
                <code className="font-mono">META_APP_SECRET</code> — або вставте токен із Graph API
                Explorer вище.
              </div>
            </div>
          )}
        </form>

        <form
          onSubmit={handleSaveTikTok}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              TikTok Business & Ads API
            </h2>
            <span
              className={`text-xs font-semibold ${
                integrations?.tiktok.connected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {integrations?.tiktok.connected ? 'Підключено' : 'Не підключено'}
            </span>
          </div>

          {integrations?.tiktok.accountLabel && (
            <div className="text-xs font-medium text-cyan-600 dark:text-cyan-400 truncate">
              Акаунт: {integrations.tiktok.accountLabel}
            </div>
          )}

          <button
            type="button"
            disabled={busySocial === 'tiktok-oauth'}
            onClick={() => handleConnectOAuth('tiktok')}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {busySocial === 'tiktok-oauth'
              ? 'Відкриваємо TikTok...'
              : 'Підключити через TikTok OAuth'}
          </button>

          <input
            type="password"
            value={tiktokToken}
            onChange={(e) => setTiktokToken(e.target.value)}
            placeholder={
              integrations?.tiktok.maskedToken || 'Або вставте TikTok Access Token'
            }
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
          />

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!tiktokToken.trim() || busySocial === 'tiktok-save'}
              className="flex-1 py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {busySocial === 'tiktok-save' ? 'Перевірка...' : 'Зберегти токен'}
            </button>
            {integrations?.tiktok.connected && (
              <>
                <button
                  type="button"
                  disabled={busySocial === 'tiktok-test'}
                  onClick={handleTestTikTok}
                  className="py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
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
            {showTikTokHelp ? 'Сховати налаштування OAuth' : 'Як налаштувати TikTok OAuth / Token'}
          </button>

          {showTikTokHelp && (
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#060A14] border border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <div>
                1. У TikTok Developers додайте Redirect URI:
              </div>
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
                2. Додайте в Secrets <code className="font-mono">TIKTOK_CLIENT_KEY</code> та{' '}
                <code className="font-mono">TIKTOK_CLIENT_SECRET</code> — або вставте Access Token
                вище.
              </div>
            </div>
          )}
        </form>
      </div>

      {/* Quick Main Page Ad Campaign Presets */}
      <div className="p-5 rounded-xl border border-cyan-500/30 bg-white dark:bg-[#0C1322] space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Швидкий запуск реклами головної сторінки NEXORA DIGITAL LAB
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Оберіть готовий шаблон, щоб підставити аудиторію, ціль та бюджет для трафіку на форму заявки головної сторінки
            </p>
          </div>
          <span className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400 shrink-0">
            Ціль: #order-form
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            {
              label: 'Meta Ads → Головна сторінка (Ліди під ключ)',
              name: 'NEXORA DIGITAL LAB — Заявки з головної (Meta)',
              platform: 'Meta Ads (Instagram)',
              objective: 'Ліди та заявки',
              audience: 'Власники малого та середнього бізнесу, 24–45, Україна',
              daily_budget: '600',
              total_budget: '9000',
            },
            {
              label: 'TikTok Ads → Сайти, CRM та боти BotCraft',
              name: 'NEXORA DIGITAL LAB — Головна сторінка (TikTok)',
              platform: 'TikTok Ads',
              objective: 'Трафік на форму заявки',
              audience: 'Підприємці, інтернет-магазини, б’юті та сервіси, 22–42',
              daily_budget: '450',
              total_budget: '6750',
            },
            {
              label: 'Telegram Ads → Автоматизація бізнесу NEXORA',
              name: 'NEXORA DIGITAL LAB — Залучення клієнтів (Telegram)',
              platform: 'Telegram Ads',
              objective: 'Ліди та заявки',
              audience: 'Бізнес-канали, e-commerce та локальні підприємці України',
              daily_budget: '500',
              total_budget: '7500',
            },
          ].map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() => {
                setCampaignForm({
                  name: preset.name,
                  platform: preset.platform,
                  objective: preset.objective,
                  audience: preset.audience,
                  daily_budget: preset.daily_budget,
                  total_budget: preset.total_budget,
                });
                setNotice(`Підставлено шаблон «${preset.name}». Натисніть «Створити» нижче.`);
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] hover:border-cyan-500 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Create Campaign */}
      <form
        onSubmit={handleCreateCampaign}
        className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
      >
        <div className="md:col-span-3">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Назва кампанії *
          </label>
          <input
            type="text"
            required
            value={campaignForm.name}
            onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })}
            placeholder="Лідогенерація BotCraft"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
          />
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Платформа
          </label>
          <select
            value={campaignForm.platform}
            onChange={(e) => setCampaignForm({ ...campaignForm, platform: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm text-slate-900 dark:text-white"
          >
            <option value="Meta Ads (Instagram)">Meta Ads (Instagram)</option>
            <option value="TikTok Ads">TikTok Ads</option>
            <option value="Telegram Ads">Telegram Ads</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Денний бюджет (₴)
          </label>
          <input
            type="number"
            min={1}
            value={campaignForm.daily_budget}
            onChange={(e) => setCampaignForm({ ...campaignForm, daily_budget: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm font-mono tabular-nums text-slate-900 dark:text-white"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Загальний (₴)
          </label>
          <input
            type="number"
            min={1}
            value={campaignForm.total_budget}
            onChange={(e) => setCampaignForm({ ...campaignForm, total_budget: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-sm font-mono tabular-nums text-slate-900 dark:text-white"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Створити
          </button>
        </div>
      </form>

      {/* Campaigns Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Рекламні кампанії та витрати
          </h2>
        </div>

        {campaigns.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Рекламних кампаній ще не створено. Додайте кампанію вище — платний запуск можливий
            лише після вашого явного підтвердження бюджету.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Кампанія</th>
                  <th className="py-3 px-4">Статус</th>
                  <th className="py-3 px-4 text-right">Бюджет</th>
                  <th className="py-3 px-4 text-right">Покази / Кліки</th>
                  <th className="py-3 px-4 text-right">Витрати</th>
                  <th className="py-3 px-4 text-right">Дія</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {campaigns.map((c) => (
                  <tr key={c.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{c.name}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {c.platform} · {c.audience}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={
                          c.status === 'Активна'
                            ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400 font-medium'
                        }
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatUah(c.total_budget)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                      {c.impressions} / {c.clicks} ({c.conversions} конв.)
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                      {formatUah(c.spent)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        {c.budget_confirmed === 0 ? (
                          <button
                            type="button"
                            onClick={() => setConfirmCampaign(c)}
                            className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
                          >
                            Підтвердити бюджет
                          </button>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Затверджено
                            </span>
                            <button
                              type="button"
                              onClick={() => handleToggleCampaignStatus(c)}
                              title={c.status === 'Активна' ? 'Призупинити' : 'Активувати'}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer"
                            >
                              {c.status === 'Активна' ? (
                                <>
                                  <Pause className="w-3 h-3" />
                                  Пауза
                                </>
                              ) : (
                                <>
                                  <Play className="w-3 h-3" />
                                  Запустити
                                </>
                              )}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteCampaign(c.id)}
                          title="Видалити кампанію"
                          className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirmCampaign && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] p-6 space-y-4">
            <div className="flex items-center gap-2 text-amber-500">
              <ShieldAlert className="w-5 h-5" />
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Підтвердження рекламного бюджету
              </h3>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Ви підтверджуєте виділення{' '}
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {formatUah(confirmCampaign.total_budget)}
              </span>{' '}
              (до {formatUah(confirmCampaign.daily_budget)}/день) для кампанії «
              {confirmCampaign.name}» на платформі {confirmCampaign.platform}?
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmCampaign(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Скасувати
              </button>
              <button
                type="button"
                onClick={handleConfirmBudgetAndLaunch}
                className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
              >
                Підтвердити бюджет і активувати
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
