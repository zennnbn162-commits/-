export class ApiRequestError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

let unauthorizedHandler: ((reason?: string) => void) | null = null;
let tokenProvider: ((forceRefresh?: boolean) => Promise<string | null>) | null = null;
let appCheckHeaderProvider: (() => Promise<Record<string, string>>) | null = null;

export function setUnauthorizedHandler(handler: ((reason?: string) => void) | null): void {
  unauthorizedHandler = handler;
}

export function setTokenProvider(
  provider: ((forceRefresh?: boolean) => Promise<string | null>) | null
): void {
  tokenProvider = provider;
}

export function setAppCheckHeaderProvider(
  provider: (() => Promise<Record<string, string>>) | null
): void {
  appCheckHeaderProvider = provider;
}

export function isPublicApiPath(path: string): boolean {
  const normalized = path.split('?')[0];
  return normalized === '/api/health' || normalized.startsWith('/api/public/');
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
    public?: boolean;
  } = {}
): Promise<T> {
  const isProtectedRequest = options.public !== true && !isPublicApiPath(path);

  async function resolveToken(forceRefresh: boolean): Promise<{
    token: string | null;
    refreshFailed?: boolean;
    sessionMissing?: boolean;
  }> {
    const fallbackToken: string | null = options.token || null;
    if (!isProtectedRequest) {
      return { token: null };
    }
    if (!tokenProvider) {
      return { token: fallbackToken };
    }
    try {
      const fresh = await tokenProvider(forceRefresh);
      if (fresh) {
        return { token: fresh };
      }
      return {
        token: forceRefresh ? null : fallbackToken,
        sessionMissing: forceRefresh,
      };
    } catch {
      return {
        token: forceRefresh ? null : fallbackToken,
        refreshFailed: forceRefresh,
      };
    }
  }

  async function sendWithToken(activeToken: string | null): Promise<Response> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (!isProtectedRequest && appCheckHeaderProvider) {
      try {
        const extra = await appCheckHeaderProvider();
        Object.assign(headers, extra);
      } catch {
        // App Check header optional unless enforced by server
      }
    }
    if (isProtectedRequest && activeToken) {
      headers['Authorization'] = `Bearer ${activeToken}`;
    }

    return fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  }

  const initial = await resolveToken(false);
  let usedToken = initial.token;
  let res = await sendWithToken(usedToken);
  let retried = false;

  if (res.status === 401 && isProtectedRequest && tokenProvider && !retried) {
    retried = true;
    const refreshed = await resolveToken(true);
    if (refreshed.refreshFailed) {
      throw new ApiRequestError(
        'Мережева помилка при оновленні токена Google. Перевірте з’єднання та повторіть запит.',
        503,
        'CLIENT_TOKEN_REFRESH_NETWORK_ERROR'
      );
    }
    if (refreshed.sessionMissing || !refreshed.token) {
      const msg = usedToken
        ? 'Сесію Google завершено. Увійдіть повторно.'
        : 'Необхідна авторизація в NEXORA OS. Увійдіть через Google.';
      unauthorizedHandler?.(msg);
      throw new ApiRequestError(
        msg,
        401,
        usedToken ? 'AUTH_SESSION_ENDED' : 'AUTH_MISSING_TOKEN'
      );
    }
    usedToken = refreshed.token;
    res = await sendWithToken(usedToken);
  }

  let data: unknown = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }

  if (!res.ok) {
    const errObj = data as { error?: string; code?: string };
    if (res.status === 401 && isProtectedRequest && unauthorizedHandler) {
      unauthorizedHandler(
        errObj?.error || 'Сесія недійсна або завершена. Увійдіть через Google повторно.'
      );
    }
    if (res.status === 403 && !errObj?.error) {
      throw new ApiRequestError(
        'Доступ заборонено (403). Перевірте права адміністратора NEXORA OS.',
        403,
        errObj?.code
      );
    }
    if (res.status === 503 && !errObj?.error) {
      throw new ApiRequestError(
        'Сервіс перевірки доступу тимчасово недоступний (503). Спробуйте пізніше.',
        503,
        errObj?.code
      );
    }
    throw new ApiRequestError(
      errObj?.error || `Помилка запиту (${res.status})`,
      res.status,
      errObj?.code
    );
  }

  return data as T;
}

export function formatUah(amount: number): string {
  return new Intl.NumberFormat('uk-UA').format(Math.round(amount || 0)) + ' ₴';
}

export function formatShortDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function safeExternalUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
