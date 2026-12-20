import { getCorrelationId, logWarn, redactSensitiveText } from './logger.ts';
import { safeFetchWithRedirects, type DnsLookupFn } from './security.ts';

export interface OutboundHttpOptions extends RequestInit {
  timeoutMs?: number;
  maxRedirects?: number;
  httpsOnly?: boolean;
  allowedHosts?: string[];
  allowSubdomains?: boolean;
  dnsLookup?: DnsLookupFn;
  fetchImpl?: typeof fetch;
  operation?: string;
  suppressErrorLog?: boolean;
}

function isAllowedHost(
  hostname: string,
  allowedHosts: string[],
  allowSubdomains = false
): boolean {
  const lowerHost = hostname.toLowerCase().replace(/\.+$/, '');
  return allowedHosts.some((allowed) => {
    const clean = allowed.toLowerCase().trim();
    if (!clean) return false;
    if (lowerHost === clean) return true;
    return allowSubdomains && lowerHost.endsWith(`.${clean}`);
  });
}

export async function httpRequest(
  rawUrl: string,
  options: OutboundHttpOptions = {}
): Promise<globalThis.Response> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Некоректний формат зовнішнього URL.');
  }

  if (options.allowedHosts && options.allowedHosts.length > 0) {
    if (!isAllowedHost(parsed.hostname, options.allowedHosts, options.allowSubdomains)) {
      throw new Error(
        `Хост ${parsed.hostname} не входить до списку дозволених (${options.allowedHosts.join(', ')}).`
      );
    }
  }

  const {
    timeoutMs = 8000,
    maxRedirects = 3,
    httpsOnly = true,
    allowedHosts: _allowedHosts,
    allowSubdomains: _allowSubdomains,
    dnsLookup,
    fetchImpl,
    operation = 'outbound.http',
    suppressErrorLog = false,
    ...requestInit
  } = options;

  try {
    return await safeFetchWithRedirects(rawUrl, requestInit, {
      maxRedirects,
      timeoutMs,
      httpsOnly,
      dnsLookup,
      fetchImpl: fetchImpl || globalThis.fetch,
    });
  } catch (err) {
    if (!suppressErrorLog) {
      const msg = err instanceof Error ? err.message : String(err);
      logWarn(operation, `Outbound HTTP request failed: ${redactSensitiveText(msg)}`, {
        host: parsed.hostname,
        correlationId: getCorrelationId(),
      });
    }
    throw err;
  }
}

export async function httpJson<T>(
  rawUrl: string,
  options: OutboundHttpOptions = {}
): Promise<{ ok: boolean; status: number; headers: Headers; data: T | null; rawText: string }> {
  const res = await httpRequest(rawUrl, options);
  const rawText = await res.text();
  let data: T | null = null;
  try {
    data = rawText ? (JSON.parse(rawText) as T) : null;
  } catch {
    data = null;
  }
  return {
    ok: res.ok,
    status: res.status,
    headers: res.headers,
    data,
    rawText,
  };
}
