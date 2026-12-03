import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-sec-test-'));
process.env.NEXORA_DATA_DIR = tempDataDir;
process.env.TRUST_PROXY_HOPS = '0';
process.env.ENCRYPTION_MASTER_KEY = 'a'.repeat(16) + 'B1!cD2@eF3#gH4$iJ5%kL6^mN7&oP8*q';
process.env.APP_URL = 'https://nexora.example.com';
process.env.META_APP_ID = 'meta-test-app-id';
process.env.META_APP_SECRET = 'meta-test-app-secret-value';
process.env.TIKTOK_CLIENT_KEY = 'tiktok-test-client-key';
process.env.TIKTOK_CLIENT_SECRET = 'tiktok-test-client-secret-value';

let securityMod: typeof import('../server/security.ts');
let dbMod: typeof import('../server/db.ts');
let integrationsMod: typeof import('../server/integrations.ts');
let oauthMod: typeof import('../server/socialOAuthService.ts');
let serverMod: typeof import('../server.ts');
let httpServer: http.Server | null = null;
let baseUrl = '';

before(async () => {
  securityMod = await import('../server/security.ts');
  dbMod = await import('../server/db.ts');
  integrationsMod = await import('../server/integrations.ts');
  oauthMod = await import('../server/socialOAuthService.ts');
  serverMod = await import('../server.ts');

  const app = await serverMod.createNexoraApp({ withVite: false });
  await new Promise<void>((resolve) => {
    httpServer = app.listen(0, '127.0.0.1', () => {
      const addr = httpServer!.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (httpServer) {
    await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
  }
  try {
    dbMod?.db?.close();
  } catch {
    // ignore close error
  }
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

test('SSRF protection blocks private/reserved IPv4, IPv6, metadata, and obfuscated IPs', () => {
  const blockedIps = [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.10',
    '100.64.0.1',
    '169.254.169.254',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '64:ff9b::1',
  ];
  for (const ip of blockedIps) {
    assert.equal(securityMod.isPrivateOrReservedIp(ip), true, `Expected IP ${ip} to be blocked`);
  }

  assert.equal(securityMod.isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(securityMod.isPrivateOrReservedIp('2606:4700:4700::1111'), false);

  const blockedUrls = [
    'http://127.0.0.1:3000/api/health',
    'http://localhost/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://[::1]/',
    'http://[fe80::1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://0x7f000001/',
    'http://2130706433/',
    'ftp://example.com/file.png',
    'https://user:pass@example.com/',
  ];
  for (const url of blockedUrls) {
    assert.equal(securityMod.isSafeHttpUrl(url), false, `Expected URL ${url} to be rejected`);
  }

  assert.equal(securityMod.isSafeHttpUrl('https://t.me/s/freelance_ua', { httpsOnly: true }), true);
  assert.equal(securityMod.isSafeHttpUrl('http://example.com/image.png', { httpsOnly: true }), false);
});

test('SSRF async DNS resolution and redirect hop checks block private DNS & 302 metadata redirects', async () => {
  await assert.rejects(
    securityMod.assertSafeOutboundUrl('https://rebind.attacker.example/img.png', {
      httpsOnly: true,
      dnsLookup: async () => [{ address: '127.0.0.1' }],
    }),
    /SSRF/
  );

  const redirectRes = new Response('', {
    status: 302,
    headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
  });

  await assert.rejects(
    securityMod.safeFetchWithRedirects(
      'https://public.example.com/banner.jpg',
      {},
      {
        dnsLookup: async () => [{ address: '93.184.216.34' }],
        fetchImpl: async () => redirectRes,
      }
    ),
    /Заборонений|приватних/
  );
});

test('Encryption enforces strong production key, supports iv:tag:cipher and ENCRYPTION_PREVIOUS_KEYS rotation', () => {
  const prevMaster = process.env.ENCRYPTION_MASTER_KEY;
  const prevSession = process.env.SESSION_SECRET;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevPreviousKeys = process.env.ENCRYPTION_PREVIOUS_KEYS;

  try {
    const oldKey = 'OldKeySecretValue_MustBeAtLeast32Chars!!';
    const newKey = 'NewKeySecretValue_MustBeAtLeast32Chars!!';

    process.env.ENCRYPTION_MASTER_KEY = oldKey;
    securityMod.resetMasterKeyCacheForTests();
    const cipherOld = securityMod.encryptSecret('tg_bot_token_123456');
    assert.match(cipherOld, /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);

    // Rotate to new key while old key is in ENCRYPTION_PREVIOUS_KEYS
    process.env.ENCRYPTION_MASTER_KEY = newKey;
    process.env.ENCRYPTION_PREVIOUS_KEYS = oldKey;
    securityMod.resetMasterKeyCacheForTests();

    assert.equal(securityMod.decryptSecret(cipherOld), 'tg_bot_token_123456');

    const rotatedStore = new Map<string, string>();
    const rotSummary = securityMod.rotateEncryptedValues(
      [{ key: 'telegram_bot_token_enc', value: cipherOld }],
      (k, v) => rotatedStore.set(k, v)
    );
    assert.equal(rotSummary.rotated, 1);
    assert.equal(rotSummary.failed.length, 0);

    delete process.env.ENCRYPTION_PREVIOUS_KEYS;
    const rotatedVal = rotatedStore.get('telegram_bot_token_enc')!;
    assert.equal(securityMod.decryptSecret(rotatedVal), 'tg_bot_token_123456');

    // In production without master key and without data/.master.key, must fail closed
    delete process.env.ENCRYPTION_MASTER_KEY;
    delete process.env.SESSION_SECRET;
    process.env.NODE_ENV = 'production';
    securityMod.resetMasterKeyCacheForTests();
    assert.throws(() => securityMod.getMasterKey(), /production/);
  } finally {
    process.env.ENCRYPTION_MASTER_KEY = prevMaster;
    if (prevSession === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSession;
    if (prevPreviousKeys === undefined) delete process.env.ENCRYPTION_PREVIOUS_KEYS;
    else process.env.ENCRYPTION_PREVIOUS_KEYS = prevPreviousKeys;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    securityMod.resetMasterKeyCacheForTests();
  }
});

test('Log and error redaction scrubs Telegram tokens, Bearer tokens, and secret query parameters', () => {
  const raw =
    'Fetch failed at https://api.telegram.org/bot99887766:AAFakeSecretTokenValue/getMe Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig ?client_secret=supersecret123';
  const scrubbed = securityMod.redactSecrets(raw);
  assert.equal(scrubbed.includes('AAFakeSecretTokenValue'), false);
  assert.equal(scrubbed.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(scrubbed.includes('supersecret123'), false);
  assert.match(scrubbed, /\/bot\[REDACTED\]/);
  assert.match(scrubbed, /Bearer \[REDACTED\]/);
});

test('OAuth state enforces single-use, session binding cookie, redirect allowlist, PKCE, and fail-closed verification', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // Seed valid pre-existing Meta & TikTok tokens to prove failed re-auth/refresh does NOT overwrite them
    integrationsMod.saveMetaToken('valid_meta_token_existing', '@existing_ig');
    integrationsMod.saveTikTokToken('valid_tiktok_token_existing', 'Existing TikTok');
    dbMod.setSetting('tiktok_refresh_token_enc', securityMod.encryptSecret('valid_tiktok_refresh'));

    // Untrusted origin is ignored in favor of APP_URL allowlist
    const authRes = oauthMod.socialOAuthService.buildAuthorizationUrl('tiktok', {
      initiatorUid: 'admin-uid-1',
      requestedOrigin: 'https://evil-attacker.example.com',
      requestHostOrigin: 'https://nexora.example.com',
    });
    assert.equal(authRes.ok, true);
    assert.equal(authRes.targetOrigin, 'https://nexora.example.com');
    assert.ok(authRes.url?.startsWith('https://nexora.example.com/auth/tiktok/start?ticket='));

    const startTicket = new URL(authRes.url!).searchParams.get('ticket')!;
    const redeemed = oauthMod.socialOAuthService.redeemStartTicket('tiktok', startTicket);
    assert.equal(redeemed.ok, true);
    assert.ok(redeemed.authUrl?.includes('code_challenge_method=S256'));

    // Ticket cannot be reused
    const replayTicket = oauthMod.socialOAuthService.redeemStartTicket('tiktok', startTicket);
    assert.equal(replayTicket.ok, false);

    const providerState = new URL(redeemed.authUrl!).searchParams.get('state')!;

    // Test mismatched session cookie fails AND consumes state (single-use)
    const badBind = await oauthMod.socialOAuthService.exchangeCallbackCode(
      'tiktok',
      'auth-code-1',
      providerState,
      'f'.repeat(48)
    );
    assert.equal(badBind.ok, false);

    // State replay after failure must also fail
    const replayedState = await oauthMod.socialOAuthService.exchangeCallbackCode(
      'tiktok',
      'auth-code-1',
      providerState,
      redeemed.bindNonce
    );
    assert.equal(replayedState.ok, false);

    // Now test fail-closed when TikTok token exchange returns an unverified token
    const authRes2 = oauthMod.socialOAuthService.buildAuthorizationUrl('tiktok', {
      initiatorUid: 'admin-uid-1',
      requestedOrigin: 'https://nexora.example.com',
    });
    const ticket2 = new URL(authRes2.url!).searchParams.get('ticket')!;
    const redeemed2 = oauthMod.socialOAuthService.redeemStartTicket('tiktok', ticket2);
    const state2 = new URL(redeemed2.authUrl!).searchParams.get('state')!;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('open.tiktokapis.com/v2/oauth/token/')) {
        const bodyStr = String(init?.body || '');
        assert.ok(bodyStr.includes('code_verifier=') || bodyStr.includes('grant_type=refresh_token'));
        return new Response(
          JSON.stringify({ access_token: 'bad_tiktok_token', refresh_token: 'bad_refresh', expires_in: 3600 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('open.tiktokapis.com/v2/user/info/')) {
        return new Response(
          JSON.stringify({ error: { code: 'access_token_invalid', message: 'Invalid token' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const failedExchange = await oauthMod.socialOAuthService.exchangeCallbackCode(
      'tiktok',
      'auth-code-2',
      state2,
      redeemed2.bindNonce
    );
    assert.equal(failedExchange.ok, false);

    // Refresh flow fail-closed check
    const failedRefresh = await oauthMod.socialOAuthService.refreshTikTokAccessToken();
    assert.equal(failedRefresh.ok, false);

    // Pre-existing valid tokens MUST remain intact
    assert.equal(integrationsMod.resolveTikTokConfig().token, 'valid_tiktok_token_existing');
    assert.equal(
      securityMod.decryptSecret(dbMod.getSetting('tiktok_refresh_token_enc')!),
      'valid_tiktok_refresh'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('HTTP server sets security headers, protects admin endpoints, enforces rate limits/dedup, and avoids wildcard postMessage', async () => {
  // 1. Security headers + Cache-Control on /api/health
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('x-powered-by'), null);
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(healthRes.headers.get('cache-control') || '', /no-store/);
  assert.match(healthRes.headers.get('content-security-policy') || '', /frame-ancestors 'self'/);

  // 2. Protected routes reject unauthenticated calls with 401
  for (const [method, endpoint] of [
    ['GET', '/api/integrations'],
    ['GET', '/api/integrations/status'],
    ['GET', '/api/integrations/meta/oauth-url'],
    ['POST', '/api/prospects/search'],
    ['POST', '/api/ai/sales-agent'],
  ] as const) {
    const r = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'POST' ? '{}' : undefined,
    });
    assert.equal(r.status, 401, `Expected 401 on ${method} ${endpoint}`);
  }

  // 3. Public inquiry validation + honeypot + dedup + spoofed X-Forwarded-For rate limit
  const badHoneypot = await fetch(`${baseUrl}/api/public/notify-lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Spam Co',
      contactInfo: '@spam_bot',
      websiteUrl: 'https://spam.example',
      submittedAfterMs: 2000,
    }),
  });
  assert.equal(badHoneypot.status, 400);

  const uniqueTag = crypto.randomUUID().slice(0, 8);
  const validPayload = {
    leadId: `lead_${uniqueTag}`,
    companyName: `Studio ${uniqueTag}`,
    contactName: 'Олена',
    contactInfo: `+38067${Math.floor(1000000 + Math.random() * 8999999)}`,
    needs: 'Потрібен Telegram-бот для запису',
    submittedAfterMs: 3500,
  };

  const firstRes = await fetch(`${baseUrl}/api/public/notify-lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
    body: JSON.stringify(validPayload),
  });
  assert.equal(firstRes.status, 200);
  const firstJson = (await firstRes.json()) as { ok: boolean; deduplicated?: boolean };
  assert.equal(firstJson.ok, true);

  // Duplicate leadId returns deduplicated: true without sending extra notifications
  const dupRes = await fetch(`${baseUrl}/api/public/notify-lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9' },
    body: JSON.stringify(validPayload),
  });
  assert.equal(dupRes.status, 200);
  const dupJson = (await dupRes.json()) as { deduplicated?: boolean };
  assert.equal(dupJson.deduplicated, true);

  // Rate limit still triggers despite changing spoofed X-Forwarded-For headers
  let hit429 = false;
  for (let i = 0; i < 6; i++) {
    const res = await fetch(`${baseUrl}/api/public/notify-lead`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': `203.0.113.${10 + i}`,
      },
      body: JSON.stringify({
        companyName: `Burst ${i}`,
        contactInfo: `user${i}_${uniqueTag}@example.com`,
        needs: `Запит ${i} (${uniqueTag})`,
        submittedAfterMs: 3000,
      }),
    });
    if (res.status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true, 'Expected rate limiter to block burst even with spoofed X-Forwarded-For');

  // 4. Proxied mode (TRUST_PROXY_HOPS=1) ignores leftmost spoofed X-Forwarded-For and tracks rightmost real client IP
  const prevTrustHops = process.env.TRUST_PROXY_HOPS;
  process.env.TRUST_PROXY_HOPS = '1';
  let proxyServer: http.Server | null = null;
  try {
    const proxiedApp = await serverMod.createNexoraApp({ withVite: false });
    const proxiedBaseUrl = await new Promise<string>((resolve) => {
      proxyServer = proxiedApp.listen(0, '127.0.0.1', () => {
        const addr = proxyServer!.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    let proxyHit429 = false;
    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${proxiedBaseUrl}/api/public/notify-lead`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Leftmost IP rotated by attacker, rightmost IP appended by trusted proxy
          'X-Forwarded-For': `203.0.113.${50 + i}, 198.51.100.77`,
        },
        body: JSON.stringify({
          companyName: `ProxiedBurst ${i}`,
          contactInfo: `proxied${i}_${uniqueTag}@example.com`,
          needs: `Запит ${i} (${uniqueTag})`,
          submittedAfterMs: 3000,
        }),
      });
      if (res.status === 429) {
        proxyHit429 = true;
        break;
      }
    }
    assert.equal(proxyHit429, true, 'Expected proxied rightmost-hop rate limiter to ignore leftmost spoofed IP');
  } finally {
    if (proxyServer) {
      await new Promise<void>((resolve) => proxyServer!.close(() => resolve()));
    }
    if (prevTrustHops === undefined) delete process.env.TRUST_PROXY_HOPS;
    else process.env.TRUST_PROXY_HOPS = prevTrustHops;
  }

  // 5. OAuth callback HTML uses exact targetOrigin, never wildcard '*', and never includes tokens
  const oauthCbRes = await fetch(`${baseUrl}/auth/meta/callback?error=access_denied`);
  assert.equal(oauthCbRes.status, 400);
  const html = await oauthCbRes.text();
  assert.equal(html.includes("postMessage") && html.includes("targetOrigin"), true);
  assert.doesNotMatch(html, /postMessage\([^;]*,\s*['"]\*['"]\s*\)/);
  assert.equal(html.includes('meta-test-app-secret-value'), false);
});
