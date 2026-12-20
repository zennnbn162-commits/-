import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

export interface RequestLogContext {
  correlationId: string;
  method?: string;
  path?: string;
}

const requestContextStorage = new AsyncLocalStorage<RequestLogContext>();

export interface StructuredLogEntry {
  ts: string;
  level: 'info' | 'warn' | 'error';
  scope: string;
  correlationId: string;
  method?: string;
  path?: string;
  message: string;
  meta?: Record<string, unknown>;
}

const MAX_RECENT_LOGS = 120;
const recentLogs: StructuredLogEntry[] = [];

export function getRecentLogs(opts?: {
  levels?: Array<'info' | 'warn' | 'error'>;
  limit?: number;
}): StructuredLogEntry[] {
  const allowed = opts?.levels ? new Set(opts.levels) : null;
  const limit = Math.min(MAX_RECENT_LOGS, Math.max(1, opts?.limit ?? 50));
  const out: StructuredLogEntry[] = [];
  for (let i = recentLogs.length - 1; i >= 0 && out.length < limit; i--) {
    const entry = recentLogs[i];
    if (!allowed || allowed.has(entry.level)) {
      out.push(entry);
    }
  }
  return out;
}

const ENV_SECRET_NAMES = [
  'GEMINI_API_KEY',
  'API_KEY',
  'TELEGRAM_BOT_TOKEN',
  'META_APP_SECRET',
  'META_ACCESS_TOKEN',
  'TIKTOK_CLIENT_SECRET',
  'TIKTOK_ACCESS_TOKEN',
  'IMGBB_API_KEY',
  'ENCRYPTION_MASTER_KEY',
  'ENCRYPTION_PREVIOUS_KEYS',
  'SESSION_SECRET',
  'NEXORA_ADMIN_PASSCODE',
  'REDIS_URL',
];

export function redactSensitiveText(input: string): string {
  if (!input) return '';
  let sanitized = input
    .replace(/\/bot\d+:[A-Za-z0-9_-]{10,}/gi, '/bot[REDACTED]')
    .replace(/\b\d{7,12}:[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_BOT_TOKEN]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/\bEAA[0-9A-Za-z]{20,}\b/g, '[REDACTED_META_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]{8,}/gi, '$1[REDACTED]')
    .replace(
      /([?&](?:access_token|refresh_token|client_secret|key|code|api_key|token)=)[^&\s]+/gi,
      '$1[REDACTED]'
    )
    .replace(
      /("(?:access_token|refresh_token|client_secret|bot_token|apiKey|password|secret)"\s*:\s*")[^"]+"/gi,
      '$1[REDACTED]"'
    )
    .replace(/(redis(?:s)?:\/\/[^:@\s]+:)[^@\s]+@/gi, '$1[REDACTED]@');

  for (const envName of ENV_SECRET_NAMES) {
    const val = process.env[envName]?.trim();
    if (val && val.length >= 8 && sanitized.includes(val)) {
      sanitized = sanitized.split(val).join('[REDACTED]');
    }
  }

  return sanitized;
}

export function getCorrelationId(): string {
  return requestContextStorage.getStore()?.correlationId || 'system';
}

export function runWithCorrelation<T>(
  ctx: Partial<RequestLogContext>,
  fn: () => T
): T {
  const correlationId =
    typeof ctx.correlationId === 'string' && ctx.correlationId.trim()
      ? ctx.correlationId.trim()
      : crypto.randomUUID();
  return requestContextStorage.run(
    {
      correlationId,
      method: ctx.method,
      path: ctx.path,
    },
    fn
  );
}

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(meta)) {
    if (/(token|secret|password|api_?key|authorization)/i.test(key)) {
      out[key] = '[REDACTED]';
      continue;
    }
    if (typeof val === 'string') {
      out[key] = redactSensitiveText(val);
    } else if (val instanceof Error) {
      out[key] = redactSensitiveText(val.message);
    } else {
      out[key] = val;
    }
  }
  return out;
}

function writeStructuredLog(
  level: 'info' | 'warn' | 'error',
  scope: string,
  message: string,
  meta?: Record<string, unknown>
): void {
  const ctx = requestContextStorage.getStore();
  const payload: StructuredLogEntry = {
    ts: new Date().toISOString(),
    level,
    scope,
    correlationId: ctx?.correlationId || 'system',
    ...(ctx?.method ? { method: ctx.method } : {}),
    ...(ctx?.path ? { path: ctx.path } : {}),
    message: redactSensitiveText(message),
    ...(meta ? { meta: sanitizeMeta(meta) } : {}),
  };
  recentLogs.push(payload);
  if (recentLogs.length > MAX_RECENT_LOGS) {
    recentLogs.splice(0, recentLogs.length - MAX_RECENT_LOGS);
  }
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function logInfo(scope: string, message: string, meta?: Record<string, unknown>): void {
  writeStructuredLog('info', scope, message, meta);
}

export function logWarn(scope: string, message: string, meta?: Record<string, unknown>): void {
  writeStructuredLog('warn', scope, message, meta);
}

export function logError(
  scope: string,
  errOrMessage: unknown,
  meta?: Record<string, unknown>
): void {
  const msg =
    errOrMessage instanceof Error
      ? errOrMessage.message
      : String(errOrMessage || 'Unknown error');
  writeStructuredLog('error', scope, msg, meta);
}

export function correlationMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const incomingId = req.header('x-request-id') || req.header('x-correlation-id') || '';
  const cleanId = /^[a-zA-Z0-9_-]{4,64}$/.test(incomingId.trim())
    ? incomingId.trim()
    : crypto.randomUUID();

  res.setHeader('X-Request-Id', cleanId);
  res.setHeader('X-Correlation-Id', cleanId);

  const startedAt = Date.now();
  runWithCorrelation(
    {
      correlationId: cleanId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
    },
    () => {
      res.on('finish', () => {
        if (!req.originalUrl.startsWith('/api') && !req.originalUrl.startsWith('/auth')) {
          return;
        }
        const durationMs = Date.now() - startedAt;
        const level =
          res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
        writeStructuredLog(level, 'http.request', `${req.method} ${req.originalUrl.split('?')[0]}`, {
          statusCode: res.statusCode,
          durationMs,
        });
      });
      next();
    }
  );
}
