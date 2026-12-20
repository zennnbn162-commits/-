/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { onIdTokenChanged, signOut, type User } from 'firebase/auth';
import { AuthGate } from './components/AuthGate';
import { PublicProposalView } from './components/PublicProposalView';
import { PublicStudio } from './components/PublicStudio';
import { WorkspaceShell } from './components/WorkspaceShell';
import { ADMIN_EMAIL, auth, getOptionalAppCheckHeader } from './firebase';
import { setAppCheckHeaderProvider, setTokenProvider, setUnauthorizedHandler } from './lib/api';
import { ensureInitialDataBootstrapped } from './lib/firestoreStore';

function readProposalTokenFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const pathMatch = /^\/proposal\/([a-zA-Z0-9_-]{32,64})\/?$/.exec(window.location.pathname);
  if (pathMatch) return pathMatch[1];
  const hashMatch = /^#\/proposal\/([a-zA-Z0-9_-]{32,64})\/?$/.exec(window.location.hash);
  if (hashMatch) return hashMatch[1];
  return null;
}

export default function App() {
  const [proposalToken] = useState<string | null>(() => readProposalTokenFromLocation());
  const [darkMode, setDarkMode] = useState(true);
  const [viewMode, setViewMode] = useState<'public' | 'workspace'>('public');
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const bootstrappedUidRef = useRef<string | null>(null);

  const isAdmin =
    Boolean(user?.email && user.email.toLowerCase() === ADMIN_EMAIL && user.emailVerified);

  useEffect(() => {
    setTokenProvider(async (forceRefresh = false) => {
      const current = auth.currentUser;
      if (!current) return null;
      const freshToken = await current.getIdToken(forceRefresh);
      if (freshToken) {
        setToken((prev) => (prev === freshToken ? prev : freshToken));
      }
      return freshToken;
    });

    setAppCheckHeaderProvider(getOptionalAppCheckHeader);

    setUnauthorizedHandler((reason?: string) => {
      setSessionNotice(
        reason || 'Сесія недійсна або завершена. Увійдіть через Google повторно.'
      );
      setToken(null);
      setViewMode('workspace');
    });

    const unsubscribe = onIdTokenChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (
        nextUser &&
        nextUser.email?.toLowerCase() === ADMIN_EMAIL &&
        nextUser.emailVerified
      ) {
        const needsBootstrap = bootstrappedUidRef.current !== nextUser.uid;
        try {
          if (needsBootstrap) {
            setBootstrapping(true);
            setBootstrapError(null);
          }
          const idToken = await nextUser.getIdToken();
          setToken(idToken);
          setSessionNotice(null);
          if (needsBootstrap) {
            await ensureInitialDataBootstrapped();
            bootstrappedUidRef.current = nextUser.uid;
          }
        } catch (err) {
          setBootstrapError(
            err instanceof Error ? err.message : 'Не вдалося ініціалізувати базу Firestore.'
          );
        } finally {
          if (needsBootstrap) {
            setBootstrapping(false);
          }
          setAuthReady(true);
        }
      } else {
        bootstrappedUidRef.current = null;
        setToken(null);
        setAuthReady(true);
      }
    });

    return () => {
      unsubscribe();
      setAppCheckHeaderProvider(null);
      setTokenProvider(null);
      setUnauthorizedHandler(null);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (proposalToken) {
      root.classList.remove('dark');
      return;
    }
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode, proposalToken]);

  if (proposalToken) {
    return <PublicProposalView shareToken={proposalToken} />;
  }

  function openWorkspace() {
    setViewMode('workspace');
  }

  async function handleLogout() {
    await signOut(auth);
    bootstrappedUidRef.current = null;
    setToken(null);
    setSessionNotice(null);
    setViewMode('public');
  }

  if (viewMode === 'public') {
    return (
      <PublicStudio
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((prev) => !prev)}
        onOpenWorkspace={openWorkspace}
      />
    );
  }

  if (!authReady || bootstrapping) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#060A14] flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
        {bootstrapping
          ? 'Синхронізація робочої бази Firestore (NEXORA OS)...'
          : 'Перевірка авторизації Google у NEXORA OS...'}
      </div>
    );
  }

  if (bootstrapError) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#060A14] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-red-500/40 bg-white dark:bg-[#0C1322] p-6 space-y-4">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Помилка ініціалізації Firestore
          </h2>
          <p className="text-xs text-red-600 dark:text-red-300 break-words">{bootstrapError}</p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
            >
              Повторити
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Вийти
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user || !isAdmin || !token) {
    return (
      <AuthGate
        currentEmail={user?.email}
        emailVerified={Boolean(user?.emailVerified)}
        isWrongAccount={Boolean(user && !isAdmin)}
        sessionNotice={sessionNotice}
        onBackToSite={() => setViewMode('public')}
      />
    );
  }

  return (
    <WorkspaceShell
      token={token}
      darkMode={darkMode}
      onToggleTheme={() => setDarkMode((prev) => !prev)}
      onExitToPublic={() => setViewMode('public')}
      onLogout={handleLogout}
    />
  );
}
