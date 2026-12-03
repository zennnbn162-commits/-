import { useState } from 'react';
import { ArrowLeft, LogOut, ShieldCheck, UserCheck } from 'lucide-react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { ADMIN_EMAIL, auth, googleProvider } from '../firebase';

interface AuthGateProps {
  currentEmail?: string | null;
  emailVerified?: boolean;
  isWrongAccount?: boolean;
  sessionNotice?: string | null;
  onBackToSite: () => void;
}

export function AuthGate({
  currentEmail,
  emailVerified = true,
  isWrongAccount = false,
  sessionNotice,
  onBackToSite,
}: AuthGateProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGoogleSignIn() {
    setError(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Вікно входу Google було закрито. Натисніть кнопку ще раз для входу.');
      } else if (code === 'auth/popup-blocked') {
        setError('Браузер заблокував спливаюче вікно Google Sign-In. Дозвольте pop-up для цього сайту.');
      } else if (code === 'auth/unauthorized-domain') {
        setError(
          `Домен ${window.location.hostname} ще не додано в Authorized domains у Firebase Authentication.`
        );
      } else {
        setError(err instanceof Error ? err.message : 'Помилка авторизації через Google.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleSwitchAccount() {
    setError(null);
    setLoading(true);
    try {
      await signOut(auth);
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setError(err instanceof Error ? err.message : 'Не вдалося змінити обліковий запис.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#060A14] flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] p-8">
        <button
          type="button"
          onClick={onBackToSite}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white mb-6 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Повернутися на сайт студії
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="p-2.5 rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Вхід до NEXORA OS
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Захищена операційна панель з постійною базою Cloud Firestore
            </p>
          </div>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-300 mb-5 leading-relaxed">
          Авторизація відбувається через Google-акаунт власника ({ADMIN_EMAIL}). Пароль більше не
          скидається при перезапуску сервера — усі ліди CRM, рахунки та боти BotCraft постійно
          зберігаються у хмарі.
        </p>

        {sessionNotice && (
          <div className="mb-4 p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200">
            {sessionNotice}
          </div>
        )}

        {isWrongAccount && (
          <div className="mb-5 p-3.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 space-y-2">
            <div>
              {currentEmail?.toLowerCase() === ADMIN_EMAIL && !emailVerified ? (
                <>
                  Email облікового запису <span className="font-mono font-semibold">{currentEmail}</span>{' '}
                  не підтверджено у Google/Firebase (`email_verified=false`).
                </>
              ) : (
                <>
                  Ви увійшли як <span className="font-mono font-semibold">{currentEmail}</span>, але
                  робочий простір NEXORA OS відкрито лише для адміністратора{' '}
                  <span className="font-mono font-semibold">{ADMIN_EMAIL}</span>.
                </>
              )}
            </div>
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={loading}
              className="inline-flex items-center gap-1.5 font-semibold underline cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Вийти та увійти потрібним Google-акаунтом
            </button>
          </div>
        )}

        {error && (
          <div className="mb-4 p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={isWrongAccount ? handleSwitchAccount : handleGoogleSignIn}
          disabled={loading}
          className="w-full py-3 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <UserCheck className="w-4 h-4" />
          {loading ? 'Виконується вхід...' : 'Увійти через Google'}
        </button>
      </div>
    </div>
  );
}
