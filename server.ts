import 'dotenv/config';
import dns from 'node:dns';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { createServer as createViteServer } from 'vite';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore on runtimes that do not support setDefaultResultOrder
}
import { closeSqliteDb } from './server/db.ts';
import type { FirestoreCrmClient } from './server/firestoreRest.ts';
import { correlationMiddleware, logError, logInfo, logWarn } from './server/logger.ts';
import { createAiRouter } from './server/routes/ai.ts';
import { createAuthRouter } from './server/routes/auth.ts';
import { createBotsRouter } from './server/routes/bots.ts';
import { createCrmRouter } from './server/routes/crm.ts';
import { createSystemHealthRouter } from './server/routes/health.ts';
import { createIntegrationsRouter } from './server/routes/integrations.ts';
import { createPublicRouter } from './server/routes/public.ts';
import {
  createRequireAuthMiddleware,
  type AppCheckVerifierLike,
  type FirebaseTokenVerifierLike,
} from './server/security.ts';
import { stateStore } from './server/stateStore.ts';
import { startBackgroundWorkers, stopBackgroundWorkers } from './server/workers/scheduler.ts';

const PORT = Number(process.env.PORT) || 3000;

export interface CreateNexoraAppOptions {
  withVite?: boolean;
  startWorkers?: boolean;
  firebaseVerifier?: FirebaseTokenVerifierLike;
  appCheckVerifier?: AppCheckVerifierLike;
  firestoreClient?: FirestoreCrmClient;
}

export async function createNexoraApp(options: CreateNexoraAppOptions = {}) {
  await stateStore.init();

  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  const authMiddleware = createRequireAuthMiddleware(options.firebaseVerifier);

  const rawTrustHops = process.env.TRUST_PROXY_HOPS?.trim();
  const trustHops = rawTrustHops
    ? Number(rawTrustHops)
    : process.env.K_SERVICE
      ? 1
      : 0;
  if (Number.isFinite(trustHops) && trustHops > 0) {
    const maxHops = Math.min(5, Math.floor(trustHops));
    app.set('trust proxy', (addr: string, hopIndex: number) => {
      if (hopIndex >= maxHops) return false;
      const clean = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
      return (
        clean === '127.0.0.1' ||
        clean === '::1' ||
        clean.startsWith('10.') ||
        clean.startsWith('192.168.') ||
        clean.startsWith('169.254.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(clean) ||
        /^f[cd][0-9a-f]{2}:/i.test(clean)
      );
    });
  } else {
    app.set('trust proxy', false);
  }
  app.disable('x-powered-by');

  app.use(correlationMiddleware);

  app.use((req: Request, res: Response, next: NextFunction) => {
    const startedAt = Date.now();
    res.on('finish', () => {
      if (!req.path.startsWith('/api') && !req.path.startsWith('/auth')) return;
      if (req.path === '/api/health' && res.statusCode < 400) return;
      const durationMs = Date.now() - startedAt;
      const meta = { status: res.statusCode, durationMs };
      if (res.statusCode >= 500) {
        logWarn('http.request', `${req.method} ${req.path} -> ${res.statusCode}`, meta);
      } else {
        logInfo('http.request', `${req.method} ${req.path} -> ${res.statusCode}`, meta);
      }
    });
    next();
  });

  app.use(
    helmet({
      xFrameOptions: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      strictTransportSecurity: isProd
        ? { maxAge: 31536000, includeSubDomains: true }
        : false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'self'", 'https://aistudio.google.com', 'https://*.google.com'],
          scriptSrc: [
            "'self'",
            "'unsafe-inline'",
            'https://apis.google.com',
            'https://www.google.com',
            'https://www.gstatic.com',
            'https://www.recaptcha.net',
          ],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          connectSrc: [
            "'self'",
            'https://*.googleapis.com',
            'https://*.firebaseio.com',
            'https://*.firebaseapp.com',
            'https://identitytoolkit.googleapis.com',
            'https://securetoken.googleapis.com',
            'https://firebaseappcheck.googleapis.com',
            'https://www.google.com',
            'https://www.recaptcha.net',
            'ws:',
            'wss:',
          ],
          frameSrc: [
            "'self'",
            'https://*.firebaseapp.com',
            'https://accounts.google.com',
            'https://www.google.com',
            'https://www.recaptcha.net',
          ],
        },
      },
    })
  );

  app.use(['/api', '/auth'], (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  const publicJsonParser = express.json({ limit: '16kb' });
  const defaultJsonParser = express.json({ limit: '512kb' });
  const largeMediaJsonParser = express.json({ limit: '4mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/public/')) {
      publicJsonParser(req, res, next);
      return;
    }
    if (
      req.path === '/api/integrations/imgbb/upload-base64' ||
      req.path === '/api/integrations/telegram/send-banner' ||
      req.path === '/api/integrations/marketing/publish' ||
      req.path === '/api/ai/send-outreach'
    ) {
      largeMediaJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'status' in err) {
      const status = Number((err as { status?: number }).status) || 400;
      if (status === 413) {
        res.status(413).json({
          error: 'Розмір запиту перевищує допустимий ліміт.',
          code: 'PAYLOAD_TOO_LARGE',
        });
        return;
      }
      if (err instanceof SyntaxError) {
        res.status(400).json({
          error: 'Некоректний JSON у тілі запиту.',
          code: 'INVALID_JSON',
        });
        return;
      }
    }
    next(err);
  });

  // Public & OAuth modular routers
  app.use(
    createPublicRouter({
      appCheckVerifier: options.appCheckVerifier,
      firestoreClient: options.firestoreClient,
    })
  );
  app.use(createAuthRouter());

  // Admin-authenticated API routers
  app.use('/api/crm', authMiddleware);
  app.use('/api/prospects', authMiddleware);
  app.use('/api/ai', authMiddleware);
  app.use('/api/botcraft', authMiddleware);
  app.use('/api/content', authMiddleware);
  app.use('/api/integrations', authMiddleware);
  app.use('/api/billboard', authMiddleware);
  app.use('/api/bot-hunter', authMiddleware);
  app.use('/api/workers', authMiddleware);
  app.use('/api/system', authMiddleware);

  app.use(createCrmRouter({ firestoreClient: options.firestoreClient }));
  app.use(createBotsRouter());
  app.use(createIntegrationsRouter());
  app.use(createAiRouter());
  app.use(createSystemHealthRouter());

  // Final safe error handler for API routes (no stack trace leaks)
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    logError('http.unhandled', err);
    if (res.headersSent) return;
    res.status(500).json({
      error: 'Внутрішня помилка сервера. Спробуйте повторити запит пізніше.',
      code: 'INTERNAL_SERVER_ERROR',
    });
  });

  // Vite Dev / Static Production Setup
  if (options.withVite !== false) {
    if (!isProd) {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  if (options.startWorkers) {
    startBackgroundWorkers();
  }

  return app;
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isEntrypoint) {
  createNexoraApp({ withVite: true, startWorkers: true })
    .then((app) => {
      const server = app.listen(PORT, '0.0.0.0', () => {
        logInfo('server.boot', `NEXORA DIGITAL LAB server running on http://0.0.0.0:${PORT}`, {
          backend: stateStore.getBackend(),
        });
      });

      const shutdown = (signal: string) => {
        logInfo('server.shutdown', `Отримано сигнал ${signal}, завершення роботи...`);
        stopBackgroundWorkers();
        server.close(() => {
          void stateStore.flushPendingWrites().finally(() => {
            closeSqliteDb();
            process.exit(0);
          });
        });
      };

      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));
    })
    .catch((err) => {
      logError('server.boot', err);
      process.exit(1);
    });
}
