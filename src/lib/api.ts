let unauthorizedHandler: (() => void) | null = null;
let tokenProvider: ((forceRefresh?: boolean) => Promise<string | null>) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function setTokenProvider(
  provider: ((forceRefresh?: boolean) => Promise<string | null>) | null
): void {
  tokenProvider = provider;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
  } = {}
): Promise<T> {
  async function execute(forceRefresh: boolean): Promise<{ res: Response; usedToken: string | null }> {
    let activeToken: string | null = options.token ?? null;
    if (options.token && tokenProvider) {
      const fresh = await tokenProvider(forceRefresh);
      if (fresh) activeToken = fresh;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (activeToken) {
      headers['Authorization'] = `Bearer ${activeToken}`;
    }

    const res = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    return { res, usedToken: activeToken };
  }

  let { res, usedToken } = await execute(false);

  if (res.status === 401 && options.token && tokenProvider) {
    const retried = await execute(true);
    res = retried.res;
    usedToken = retried.usedToken;
  }

  let data: unknown = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }

  if (!res.ok) {
    if (res.status === 401 && usedToken && unauthorizedHandler) {
      unauthorizedHandler();
    }
    const errObj = data as { error?: string };
    if (res.status === 403 && !errObj?.error) {
      throw new Error('Доступ заборонено (403). Перевірте права адміністратора NEXORA OS.');
    }
    throw new Error(errObj?.error || `Помилка запиту (${res.status})`);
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
