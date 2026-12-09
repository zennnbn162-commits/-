import type { Request } from 'express';
import { redactSecrets } from '../security.ts';

export const OAUTH_BIND_COOKIE = 'nexora_oauth_bind';

export function sanitizeText(val: unknown, maxLen = 2000): string {
  if (typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function sanitizePositiveInt(val: unknown, fallback = 0, max = 100_000_000): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(max, Math.round(num));
}

export function isPlausibleContactInfo(val: string): boolean {
  const trimmed = val.trim();
  if (trimmed.length < 3 || trimmed.length > 180) return false;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return true;
  if (/^@[a-zA-Z0-9_]{3,64}$/.test(trimmed) || /t\.me\/[a-zA-Z0-9_]{3,64}/i.test(trimmed)) {
    return true;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 9 && digits.length <= 15) return true;
  return trimmed.length >= 5;
}

export function getRequestHostOrigin(req: Request): string | undefined {
  const host = req.get('host');
  if (!host) return undefined;
  const proto = req.protocol === 'https' || req.secure ? 'https' : 'http';
  return `${proto}://${host}`;
}

export function isHttpsRequest(req: Request): boolean {
  return req.secure || req.protocol === 'https';
}

export function extractBearerToken(req: Request): string {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return '';
  return auth.slice(7).trim();
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOAuthCallbackHtml(
  provider: 'instagram' | 'tiktok',
  ok: boolean,
  message: string,
  targetOrigin: string
): string {
  const cleanMsg = redactSecrets(message).slice(0, 300);
  const payload = JSON.stringify({
    type: ok ? 'OAUTH_AUTH_SUCCESS' : 'OAUTH_AUTH_ERROR',
    provider,
    message: cleanMsg,
  });
  const safeTargetOriginLiteral = JSON.stringify(targetOrigin);
  const safeMsg = escapeHtml(cleanMsg);
  return `<!doctype html>
<html lang="uk">
  <head><meta charset="utf-8"><title>NEXORA OAuth</title></head>
  <body style="font-family:system-ui,-apple-system,sans-serif;background:#060A14;color:#E2E8F0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;">
    <div style="max-width:420px;text-align:center;border:1px solid #1E293B;background:#0C1322;padding:24px;border-radius:12px;">
      <p style="font-size:15px;font-weight:600;margin:0 0 8px 0;">${safeMsg}</p>
      <p style="font-size:12px;color:#94A3B8;margin:0;">Вікно закриється автоматично…</p>
    </div>
    <script>
      try {
        var targetOrigin = ${safeTargetOriginLiteral} || window.location.origin;
        if (window.opener && targetOrigin && /^https?:\\/\\/[^*\\s]+$/.test(targetOrigin)) {
          window.opener.postMessage(${payload}, targetOrigin);
          setTimeout(function () { window.close(); }, 350);
        } else if (!window.opener) {
          window.location.href = '/';
        }
      } catch (e) {}
    </script>
  </body>
</html>`;
}
