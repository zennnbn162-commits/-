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
    ['GET', '/api/bot-hunter'],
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

test('Firebase Auth diagnostics classify errors, verify project alignment, enforce admin/email_verified, and handle IAM revocation checks safely', async () => {
  const projectInfo = securityMod.getFirebaseProjectInfo();
  assert.equal(projectInfo.projectId, 'mesmerizing-valve-9k4jk');
  assert.equal(projectInfo.placeholderDetected, false);

  // 1 & 2. Valid Google sign-in token for ADMIN_EMAIL passes with revocationChecked=true when supported
  const adminOkVerifier = {
    async verifyIdToken(_token: string, checkRevoked?: boolean) {
      return {
        uid: 'admin-uid-ok',
        email: securityMod.ADMIN_EMAIL,
        email_verified: true,
        aud: projectInfo.projectId,
        iss: `https://securetoken.google.com/${projectInfo.projectId}`,
        _checked: Boolean(checkRevoked),
      };
    },
  };
  const validAdminRes = await securityMod.verifyFirebaseTokenDetailed('valid-admin-jwt', adminOkVerifier);
  assert.equal(validAdminRes.ok, true);
  assert.equal(validAdminRes.user?.isAdmin, true);
  assert.equal(validAdminRes.user?.emailVerified, true);
  assert.equal(validAdminRes.user?.revocationChecked, true);

  // 3. Expired token -> token_expired (401)
  const expiredErr = Object.assign(new Error('Firebase ID token has expired. Get a fresh ID token.'), {
    code: 'auth/id-token-expired',
  });
  const expiredRes = await securityMod.verifyFirebaseTokenDetailed('expired-jwt', {
    async verifyIdToken() {
      throw expiredErr;
    },
  });
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.reason, 'token_expired');
  assert.equal(expiredRes.status, 401);
  assert.equal(expiredRes.errorCode, 'AUTH_TOKEN_EXPIRED');

  // 4. Revoked token -> token_revoked (401), NO cryptographic fallback even in compatibility mode
  let revokedFallbackCalled = false;
  const revokedErr = Object.assign(new Error('Firebase ID token has been revoked.'), {
    code: 'auth/id-token-revoked',
  });
  const revokedRes = await securityMod.verifyFirebaseTokenDetailed('revoked-jwt', {
    async verifyIdToken(_t: string, checkRevoked?: boolean) {
      if (checkRevoked) throw revokedErr;
      revokedFallbackCalled = true;
      return { uid: 'admin', email: securityMod.ADMIN_EMAIL, email_verified: true };
    },
  });
  assert.equal(revokedRes.ok, false);
  assert.equal(revokedRes.reason, 'token_revoked');
  assert.equal(revokedRes.status, 401);
  assert.equal(revokedFallbackCalled, false);

  // 5. Wrong Firebase Project ID / aud / iss mismatch -> audience_mismatch / issuer_mismatch (401)
  const wrongAudRes = await securityMod.verifyFirebaseTokenDetailed('wrong-aud-jwt', {
    async verifyIdToken() {
      return {
        uid: 'admin-uid-ok',
        email: securityMod.ADMIN_EMAIL,
        email_verified: true,
        aud: 'another-firebase-project',
        iss: 'https://securetoken.google.com/another-firebase-project',
      };
    },
  });
  assert.equal(wrongAudRes.ok, false);
  assert.equal(wrongAudRes.reason, 'audience_mismatch');
  assert.equal(wrongAudRes.status, 401);

  const sdkAudErr = Object.assign(
    new Error('Firebase ID token has incorrect "aud" (audience) claim.'),
    { code: 'auth/argument-error' }
  );
  assert.equal(securityMod.classifyFirebaseAuthError(sdkAudErr), 'audience_mismatch');

  // 6. Missing IAM permissions / Identity Toolkit API disabled on runtime container:
  // (a) Compatibility mode (default): falls back ONLY to verifyIdToken(token, false) and preserves cryptographic check
  const prevStrict = process.env.FIREBASE_REQUIRE_REVOCATION_CHECK;
  try {
    delete process.env.FIREBASE_REQUIRE_REVOCATION_CHECK;
    securityMod.resetFirebaseCacheForTests();

    const aiStudioIamErr = Object.assign(
      new Error(
        '//console.developers.google.com/apis/api/identitytoolkit.googleapis.com/overview?project=685839532557 then retry.'
      ),
      { code: 'auth/internal-error' }
    );
    const iamPermErr = Object.assign(new Error('7 PERMISSION_DENIED: Insufficient permission'), {
      code: 'auth/insufficient-permission',
    });

    assert.equal(securityMod.classifyFirebaseAuthError(aiStudioIamErr), 'missing_iam_permissions');
    assert.equal(securityMod.classifyFirebaseAuthError(iamPermErr), 'missing_iam_permissions');

    const iamFallbackVerifier = {
      async verifyIdToken(_t: string, checkRevoked?: boolean) {
        if (checkRevoked) throw aiStudioIamErr;
        return {
          uid: 'admin-uid-fallback',
          email: securityMod.ADMIN_EMAIL,
          email_verified: true,
          aud: projectInfo.projectId,
          iss: `https://securetoken.google.com/${projectInfo.projectId}`,
        };
      },
    };
    const fallbackOk = await securityMod.verifyFirebaseTokenDetailed('valid-jwt-no-iam', iamFallbackVerifier);
    assert.equal(fallbackOk.ok, true);
    assert.equal(fallbackOk.user?.isAdmin, true);
    assert.equal(fallbackOk.user?.revocationChecked, false);

    // Even in fallback mode, an expired/invalid JWT when checkRevoked=false MUST still fail closed
    const expiredFallbackRes = await securityMod.verifyFirebaseTokenDetailed('expired-no-iam', {
      async verifyIdToken(_t: string, checkRevoked?: boolean) {
        if (checkRevoked) throw aiStudioIamErr;
        throw expiredErr;
      },
    });
    assert.equal(expiredFallbackRes.ok, false);
    assert.equal(expiredFallbackRes.reason, 'token_expired');

    // (b) Strict mode: missing IAM returns 503 missing_iam_permissions, NOT 401 "Сесія недійсна"
    process.env.FIREBASE_REQUIRE_REVOCATION_CHECK = 'true';
    const strictIamRes = await securityMod.verifyFirebaseTokenDetailed('valid-jwt-no-iam', iamFallbackVerifier);
    assert.equal(strictIamRes.ok, false);
    assert.equal(strictIamRes.reason, 'missing_iam_permissions');
    assert.equal(strictIamRes.status, 503);
    assert.equal(strictIamRes.errorCode, 'AUTH_REVOCATION_IAM_UNAVAILABLE');
  } finally {
    if (prevStrict === undefined) delete process.env.FIREBASE_REQUIRE_REVOCATION_CHECK;
    else process.env.FIREBASE_REQUIRE_REVOCATION_CHECK = prevStrict;
    securityMod.resetFirebaseCacheForTests();
  }
});

test('Authorized Lead Finder, Integrations, unverified email, non-admin, and IAM-fallback HTTP endpoints behave accurately', async () => {
  const projectInfo = securityMod.getFirebaseProjectInfo();
  const aiStudioIamErr = Object.assign(
    new Error(
      'Identity Toolkit API has not been used in project 685839532557 before or it is disabled: identitytoolkit.googleapis.com'
    ),
    { code: 'auth/internal-error' }
  );

  const mockVerifier = {
    async verifyIdToken(token: string, checkRevoked?: boolean) {
      if (token === 'admin-valid-iam-fallback') {
        if (checkRevoked) throw aiStudioIamErr;
        return {
          uid: 'admin-uid-live',
          email: securityMod.ADMIN_EMAIL,
          email_verified: true,
          aud: projectInfo.projectId,
          iss: `https://securetoken.google.com/${projectInfo.projectId}`,
        };
      }
      if (token === 'admin-unverified-email') {
        return {
          uid: 'admin-unverified',
          email: securityMod.ADMIN_EMAIL,
          email_verified: false,
          aud: projectInfo.projectId,
        };
      }
      if (token === 'non-admin-verified') {
        return {
          uid: 'guest-uid',
          email: 'stranger@example.com',
          email_verified: true,
          aud: projectInfo.projectId,
        };
      }
      if (token === 'expired-token') {
        throw Object.assign(new Error('Firebase ID token has expired.'), {
          code: 'auth/id-token-expired',
        });
      }
      if (token === 'revoked-token') {
        throw Object.assign(new Error('Firebase ID token has been revoked.'), {
          code: 'auth/id-token-revoked',
        });
      }
      throw Object.assign(new Error('Invalid signature'), {
        code: 'auth/argument-error',
      });
    },
  };

  const prevStrict = process.env.FIREBASE_REQUIRE_REVOCATION_CHECK;
  delete process.env.FIREBASE_REQUIRE_REVOCATION_CHECK;

  const authedApp = await serverMod.createNexoraApp({
    withVite: false,
    firebaseVerifier: mockVerifier,
  });
  let testServer: http.Server | null = null;
  try {
    const testBaseUrl = await new Promise<string>((resolve) => {
      testServer = authedApp.listen(0, '127.0.0.1', () => {
        const addr = testServer!.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    // 7. Unverified email -> 403 AUTH_EMAIL_UNVERIFIED
    const unverifiedRes = await fetch(`${testBaseUrl}/api/bot-hunter`, {
      headers: { Authorization: 'Bearer admin-unverified-email' },
    });
    assert.equal(unverifiedRes.status, 403);
    const unverifiedJson = (await unverifiedRes.json()) as { code?: string };
    assert.equal(unverifiedJson.code, 'AUTH_EMAIL_UNVERIFIED');

    // 8. Non-admin verified user -> 403 AUTH_FORBIDDEN_ADMIN
    const nonAdminRes = await fetch(`${testBaseUrl}/api/integrations/status`, {
      headers: { Authorization: 'Bearer non-admin-verified' },
    });
    assert.equal(nonAdminRes.status, 403);
    const nonAdminJson = (await nonAdminRes.json()) as { code?: string };
    assert.equal(nonAdminJson.code, 'AUTH_FORBIDDEN_ADMIN');

    // 11. Authorized admin access to Lead Finder endpoints succeeds even under AI Studio checkRevoked IAM error
    const hunterRes = await fetch(`${testBaseUrl}/api/bot-hunter`, {
      headers: { Authorization: 'Bearer admin-valid-iam-fallback' },
    });
    assert.equal(hunterRes.status, 200);
    const hunterJson = (await hunterRes.json()) as { config?: unknown; results?: unknown[] };
    assert.ok(hunterJson.config);
    assert.ok(Array.isArray(hunterJson.results));

    const statusRes = await fetch(`${testBaseUrl}/api/integrations/status`, {
      headers: { Authorization: 'Bearer admin-valid-iam-fallback' },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { gemini?: unknown; telegram?: unknown };
    assert.ok(statusJson.gemini);
    assert.ok(statusJson.telegram);

    const metaOauthRes = await fetch(`${testBaseUrl}/api/integrations/meta/oauth-url`, {
      headers: { Authorization: 'Bearer admin-valid-iam-fallback' },
    });
    assert.equal(metaOauthRes.status, 200);
    const metaOauthJson = (await metaOauthRes.json()) as { url?: string };
    assert.ok(metaOauthJson.url?.startsWith('https://nexora.example.com/auth/meta/start?ticket='));

    // Revoked & expired tokens remain strictly rejected with 401
    const revHttp = await fetch(`${testBaseUrl}/api/bot-hunter`, {
      headers: { Authorization: 'Bearer revoked-token' },
    });
    assert.equal(revHttp.status, 401);

    const expHttp = await fetch(`${testBaseUrl}/api/bot-hunter`, {
      headers: { Authorization: 'Bearer expired-token' },
    });
    assert.equal(expHttp.status, 401);
  } finally {
    if (testServer) {
      await new Promise<void>((resolve) => testServer!.close(() => resolve()));
    }
    if (prevStrict === undefined) delete process.env.FIREBASE_REQUIRE_REVOCATION_CHECK;
    else process.env.FIREBASE_REQUIRE_REVOCATION_CHECK = prevStrict;
  }
});

test('Client apiRequest refreshes Firebase ID token once on 401, avoids retry loops, and preserves session on 403/503', async () => {
  const apiMod = await import('../src/lib/api.ts');
  const originalFetch = globalThis.fetch;

  try {
    // 9 & 10. 401 -> force refresh once -> retry succeeds
    let fetchCalls = 0;
    let refreshCalls = 0;
    let unauthorizedCalled = 0;
    let currentToken = 'stale-token-1';

    apiMod.setTokenProvider(async (forceRefresh = false) => {
      if (forceRefresh) {
        refreshCalls++;
        currentToken = 'fresh-token-2';
      }
      return currentToken;
    });
    apiMod.setUnauthorizedHandler(() => {
      unauthorizedCalled++;
    });

    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      fetchCalls++;
      const authHeader = (init?.headers as Record<string, string>)?.['Authorization'];
      if (authHeader === 'Bearer stale-token-1') {
        return new Response(JSON.stringify({ error: 'Token expired', code: 'AUTH_TOKEN_EXPIRED' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (authHeader === 'Bearer fresh-token-2') {
        return new Response(JSON.stringify({ ok: true, results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 401 });
    }) as typeof fetch;

    const okResult = await apiMod.apiRequest<{ ok: boolean }>('/api/bot-hunter', {
      token: 'stale-token-1',
    });
    assert.equal(okResult.ok, true);
    assert.equal(fetchCalls, 2);
    assert.equal(refreshCalls, 1);
    assert.equal(unauthorizedCalled, 0);

    // Persistent 401 triggers at most ONE retry (total 2 fetches) and calls unauthorizedHandler once
    fetchCalls = 0;
    refreshCalls = 0;
    unauthorizedCalled = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response(JSON.stringify({ error: 'Token revoked', code: 'AUTH_TOKEN_REVOKED' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await assert.rejects(
      apiMod.apiRequest('/api/bot-hunter', { token: 'stale-token-1' }),
      (err: unknown) =>
        err instanceof apiMod.ApiRequestError &&
        err.status === 401 &&
        err.code === 'AUTH_TOKEN_REVOKED'
    );
    assert.equal(fetchCalls, 2);
    assert.equal(refreshCalls, 1);
    assert.equal(unauthorizedCalled, 1);

    // 403 / 503 does NOT trigger unauthorizedHandler or unnecessary token refresh retry
    fetchCalls = 0;
    refreshCalls = 0;
    unauthorizedCalled = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response(
        JSON.stringify({ error: 'IAM unavailable', code: 'AUTH_REVOCATION_IAM_UNAVAILABLE' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await assert.rejects(
      apiMod.apiRequest('/api/bot-hunter', { token: 'fresh-token-2' }),
      (err: unknown) => err instanceof apiMod.ApiRequestError && err.status === 503
    );
    assert.equal(fetchCalls, 1);
    assert.equal(refreshCalls, 0);
    assert.equal(unauthorizedCalled, 0);

    // 12. Protected /api/integrations* calls WITHOUT options.token auto-resolve via tokenProvider(false) and retry once on 401
    fetchCalls = 0;
    refreshCalls = 0;
    unauthorizedCalled = 0;
    let providerCalls = 0;
    currentToken = 'stale-auto-token';

    apiMod.setTokenProvider(async (forceRefresh = false) => {
      providerCalls++;
      if (forceRefresh) {
        refreshCalls++;
        currentToken = 'fresh-auto-token';
      }
      return currentToken;
    });

    const seenPaths: string[] = [];
    const seenAuths: Array<string | undefined> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      fetchCalls++;
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const authHeader = (init?.headers as Record<string, string>)?.['Authorization'];
      seenPaths.push(urlStr);
      seenAuths.push(authHeader);

      if (urlStr === '/api/public/notify-lead') {
        assert.equal(authHeader, undefined);
        return new Response(JSON.stringify({ ok: true, sent: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (urlStr === '/api/integrations/marketing-analytics' && authHeader === 'Bearer stale-auto-token') {
        return new Response(JSON.stringify({ error: 'Token expired', code: 'AUTH_TOKEN_EXPIRED' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (authHeader === 'Bearer fresh-auto-token' || authHeader === 'Bearer stale-auto-token') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
    }) as typeof fetch;

    await apiMod.apiRequest('/api/integrations'); // options.token omitted
    await apiMod.apiRequest('/api/integrations/status', { token: '' }); // empty string token
    await apiMod.apiRequest('/api/integrations/marketing-analytics'); // triggers 401 -> single refresh -> 200
    assert.equal(refreshCalls, 1);
    assert.equal(unauthorizedCalled, 0);
    assert.deepEqual(seenAuths.slice(0, 4), [
      'Bearer stale-auto-token',
      'Bearer stale-auto-token',
      'Bearer stale-auto-token',
      'Bearer fresh-auto-token',
    ]);

    // Public route does not query tokenProvider or send Authorization
    const providerBeforePublic = providerCalls;
    await apiMod.apiRequest('/api/public/notify-lead', {
      method: 'POST',
      body: { companyName: 'Test', contactInfo: '+380671234567' },
    });
    assert.equal(providerCalls, providerBeforePublic);
    assert.equal(seenPaths.at(-1), '/api/public/notify-lead');
    assert.equal(seenAuths.at(-1), undefined);
  } finally {
    apiMod.setTokenProvider(null);
    apiMod.setUnauthorizedHandler(null);
    globalThis.fetch = originalFetch;
  }
});

test('Integrations endpoints protect all routes with Firebase auth and never mask Telegram 401 as NEXORA Auth 401', async () => {
  const projectInfo = securityMod.getFirebaseProjectInfo();
  const mockVerifier = {
    async verifyIdToken(token: string) {
      if (token === 'admin-valid-token') {
        return {
          uid: 'admin-uid-int',
          email: securityMod.ADMIN_EMAIL,
          email_verified: true,
          aud: projectInfo.projectId,
          iss: `https://securetoken.google.com/${projectInfo.projectId}`,
        };
      }
      throw Object.assign(new Error('Invalid token'), { code: 'auth/argument-error' });
    },
  };

  const prevTgToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevTgChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  process.env.TELEGRAM_BOT_TOKEN = '123456:FakeRejectedBotToken';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '8873150893';
  const originalFetch = globalThis.fetch;

  const authedApp = await serverMod.createNexoraApp({
    withVite: false,
    firebaseVerifier: mockVerifier,
  });
  let testServer: http.Server | null = null;
  try {
    const testBaseUrl = await new Promise<string>((resolve) => {
      testServer = authedApp.listen(0, '127.0.0.1', () => {
        const addr = testServer!.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    // All protected integration routes must reject unauthenticated requests with 401 AUTH_MISSING_TOKEN
    for (const [method, endpoint] of [
      ['GET', '/api/integrations'],
      ['GET', '/api/integrations/status'],
      ['GET', '/api/integrations/marketing-analytics'],
      ['POST', '/api/integrations/telegram/test'],
      ['POST', '/api/integrations/instagram/test'],
      ['POST', '/api/integrations/tiktok/test'],
      ['POST', '/api/integrations/marketing/publish'],
      ['POST', '/api/integrations/imgbb/upload-base64'],
      ['POST', '/api/content/banner-copy'],
    ] as const) {
      const r = await fetch(`${testBaseUrl}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'POST' ? '{}' : undefined,
      });
      assert.equal(r.status, 401, `Expected 401 on ${method} ${endpoint}`);
      const j = (await r.json()) as { code?: string };
      assert.equal(j.code, 'AUTH_MISSING_TOKEN');
    }

    // Valid admin token reaches /api/integrations and /api/integrations/status with 200
    const listRes = await fetch(`${testBaseUrl}/api/integrations`, {
      headers: { Authorization: 'Bearer admin-valid-token' },
    });
    assert.equal(listRes.status, 200);
    const statusRes = await fetch(`${testBaseUrl}/api/integrations/status`, {
      headers: { Authorization: 'Bearer admin-valid-token' },
    });
    assert.equal(statusRes.status, 200);

    // Mock upstream Telegram API returning 401 Unauthorized: backend MUST return 400 + clear Telegram message (never HTTP 401 or bare "Unauthorized")
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://api.telegram.org/')) {
        return new Response(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const tgTestRes = await fetch(`${testBaseUrl}/api/integrations/telegram/test`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-valid-token' },
    });
    assert.equal(tgTestRes.status, 400);
    const tgTestJson = (await tgTestRes.json()) as { error?: string; externalProvider?: string };
    assert.equal(tgTestJson.externalProvider, 'telegram');
    assert.notEqual(tgTestJson.error, 'Unauthorized');
    assert.match(tgTestJson.error || '', /Telegram Bot API/);

    const tgSaveRes = await fetch(`${testBaseUrl}/api/integrations/telegram`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bot_token: '999999:InvalidTokenTest' }),
    });
    assert.equal(tgSaveRes.status, 400);
    const tgSaveJson = (await tgSaveRes.json()) as { error?: string; externalProvider?: string };
    assert.equal(tgSaveJson.externalProvider, 'telegram');
    assert.match(tgSaveJson.error || '', /Telegram Bot API/);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevTgToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevTgToken;
    if (prevTgChat === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    else process.env.TELEGRAM_ADMIN_CHAT_ID = prevTgChat;
    if (testServer) {
      await new Promise<void>((resolve) => testServer!.close(() => resolve()));
    }
  }
});

test('Telegram ads group (-1004336110025) stays isolated from personal Radar chatId and gates auto-publishing until group test passes', async () => {
  const projectInfo = securityMod.getFirebaseProjectInfo();
  const billboardMod = await import('../server/billboardAutopilot.ts');
  const mockVerifier = {
    async verifyIdToken(token: string) {
      if (token === 'admin-valid-token') {
        return {
          uid: 'admin-uid-ads',
          email: securityMod.ADMIN_EMAIL,
          email_verified: true,
          aud: projectInfo.projectId,
          iss: `https://securetoken.google.com/${projectInfo.projectId}`,
        };
      }
      throw Object.assign(new Error('Invalid token'), { code: 'auth/argument-error' });
    },
  };

  const prevTgToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevTgChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  process.env.TELEGRAM_BOT_TOKEN = '9287954677:TestBotTokenValue';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '8873150893';
  dbMod.setSetting('telegram_admin_chat_id', '8873150893');
  dbMod.setSetting('telegram_ads_verified_chat_id', '');
  dbMod.setSetting('telegram_ads_verified_at', '');
  const originalFetch = globalThis.fetch;

  const authedApp = await serverMod.createNexoraApp({
    withVite: false,
    firebaseVerifier: mockVerifier,
  });
  let testServer: http.Server | null = null;

  try {
    const testBaseUrl = await new Promise<string>((resolve) => {
      testServer = authedApp.listen(0, '127.0.0.1', () => {
        const addr = testServer!.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    // 1. Default seeded adsChatId is -1004336110025 while personal chatId remains 8873150893
    const initInt = await fetch(`${testBaseUrl}/api/integrations`, {
      headers: { Authorization: 'Bearer admin-valid-token' },
    });
    assert.equal(initInt.status, 200);
    const initJson = (await initInt.json()) as {
      telegram: { chatId: string; adsChatId: string; adsChatVerified: boolean };
    };
    assert.equal(initJson.telegram.chatId, '8873150893');
    assert.equal(initJson.telegram.adsChatId, '-1004336110025');
    assert.equal(initJson.telegram.adsChatVerified, false);

    // 2. Endpoint requires auth
    const unauthTestRes = await fetch(`${testBaseUrl}/api/integrations/telegram/test-ads-group`, {
      method: 'POST',
    });
    assert.equal(unauthTestRes.status, 401);

    // 3. Cannot enable Telegram-only autopilot or auto-publish before group test succeeds
    const blockEnableRes = await fetch(`${testBaseUrl}/api/billboard/autopilot/config`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        enabled: true,
        channels: { telegram: true, instagram: false },
      }),
    });
    assert.equal(blockEnableRes.status, 400);

    const sentTargets: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://api.telegram.org/')) {
        if (url.includes('/getMe')) {
          return new Response(
            JSON.stringify({ ok: true, result: { id: 9287954677, username: 'nexora2026_admin_bot' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/getChat?')) {
          return new Response(
            JSON.stringify({
              ok: true,
              result: { id: -1004336110025, type: 'channel', title: 'NEXORA ADMIN CHAT' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/getChatMember?')) {
          return new Response(
            JSON.stringify({
              ok: true,
              result: { status: 'administrator', can_post_messages: false },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/sendMessage') || url.includes('/sendPhoto')) {
          let chatTarget = '';
          if (typeof init?.body === 'string') {
            chatTarget = String((JSON.parse(init.body) as { chat_id?: string }).chat_id || '');
          } else if (init?.body instanceof FormData) {
            chatTarget = String(init.body.get('chat_id') || '');
          }
          sentTargets.push(chatTarget);
          return new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    // Even forced auto-cycle does not send Telegram ad when unverified
    await billboardMod.updateBillboardAutopilotConfig({
      channels: { telegram: true, instagram: false },
      useAiGeneration: false,
    });
    const gatedRun = await billboardMod.runBillboardCycle('auto');
    assert.equal(gatedRun.ok, false);
    assert.match(gatedRun.log.telegramStatus, /Заблоковано автопублікацію/);
    assert.equal(sentTargets.length, 0);

    // 4. Test fails cleanly if bot lacks can_post_messages in channel
    const noPermRes = await fetch(`${testBaseUrl}/api/integrations/telegram/test-ads-group`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ads_chat_id: '-1004336110025' }),
    });
    assert.equal(noPermRes.status, 400);
    const noPermJson = (await noPermRes.json()) as {
      error?: string;
      status: { telegram: { adsChatVerified: boolean; chatId: string } };
    };
    assert.match(noPermJson.error || '', /can_post_messages|публікац/i);
    assert.equal(noPermJson.status.telegram.adsChatVerified, false);
    assert.equal(noPermJson.status.telegram.chatId, '8873150893');

    // 5. Grant can_post_messages: true -> Test succeeds -> Auto ad publishes to -1004336110025 while personal test still goes to 8873150893
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://api.telegram.org/')) {
        if (url.includes('/getMe')) {
          return new Response(
            JSON.stringify({ ok: true, result: { id: 9287954677, username: 'nexora2026_admin_bot' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/getChat?')) {
          return new Response(
            JSON.stringify({
              ok: true,
              result: { id: -1004336110025, type: 'channel', title: 'NEXORA ADMIN CHAT' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/getChatMember?')) {
          return new Response(
            JSON.stringify({
              ok: true,
              result: { status: 'administrator', can_post_messages: true },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/sendMessage') || url.includes('/sendPhoto')) {
          let chatTarget = '';
          if (typeof init?.body === 'string') {
            chatTarget = String((JSON.parse(init.body) as { chat_id?: string }).chat_id || '');
          } else if (init?.body instanceof FormData) {
            chatTarget = String(init.body.get('chat_id') || '');
          }
          sentTargets.push(chatTarget);
          return new Response(JSON.stringify({ ok: true, result: { message_id: 888 } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const okTestRes = await fetch(`${testBaseUrl}/api/integrations/telegram/test-ads-group`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ads_chat_id: '-1004336110025' }),
    });
    assert.equal(okTestRes.status, 200);
    const okTestJson = (await okTestRes.json()) as {
      ok: boolean;
      result: { chatId: string; testMessageSent: boolean; canSendMessages: boolean; messageId?: number };
      status: { telegram: { chatId: string; adsChatId: string; adsChatVerified: boolean } };
    };
    assert.equal(okTestJson.ok, true);
    assert.equal(okTestJson.result.testMessageSent, true);
    assert.equal(okTestJson.result.canSendMessages, true);
    assert.equal(okTestJson.result.messageId, 888);
    assert.equal(okTestJson.status.telegram.adsChatVerified, true);
    assert.equal(okTestJson.status.telegram.chatId, '8873150893');
    assert.equal(sentTargets.at(-1), '-1004336110025');

    // Now auto ad cycle sends strictly to -1004336110025
    const autoAdRes = await billboardMod.runBillboardCycle('auto');
    assert.equal(autoAdRes.ok, true);
    assert.match(autoAdRes.log.telegramStatus, /-1004336110025/);
    assert.equal(sentTargets.at(-1), '-1004336110025');

    // Personal Radar/Leads test continues sending strictly to 8873150893
    const personalTestRes = await fetch(`${testBaseUrl}/api/integrations/telegram/test`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-valid-token' },
    });
    assert.equal(personalTestRes.status, 200);
    assert.equal(sentTargets.at(-1), '8873150893');

    // Changing ads_chat_id invalidates verification while keeping personal chatId unchanged
    await fetch(`${testBaseUrl}/api/integrations/telegram`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ads_chat_id: '-1009999999999' }),
    });
    const afterChangeRes = await fetch(`${testBaseUrl}/api/integrations`, {
      headers: { Authorization: 'Bearer admin-valid-token' },
    });
    const afterChangeJson = (await afterChangeRes.json()) as {
      telegram: { chatId: string; adsChatId: string; adsChatVerified: boolean };
    };
    assert.equal(afterChangeJson.telegram.chatId, '8873150893');
    assert.equal(afterChangeJson.telegram.adsChatId, '-1009999999999');
    assert.equal(afterChangeJson.telegram.adsChatVerified, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevTgToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevTgToken;
    if (prevTgChat === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    else process.env.TELEGRAM_ADMIN_CHAT_ID = prevTgChat;
    if (testServer) {
      await new Promise<void>((resolve) => testServer!.close(() => resolve()));
    }
  }
});

test('Marketing Hub publish rejects static images on TikTok and gates Telegram posts strictly to verified adsChatId', async () => {
  const projectInfo = securityMod.getFirebaseProjectInfo();
  const mockVerifier = {
    async verifyIdToken(token: string) {
      if (token === 'admin-valid-token') {
        return {
          uid: 'admin-uid-mh',
          email: securityMod.ADMIN_EMAIL,
          email_verified: true,
          aud: projectInfo.projectId,
          iss: `https://securetoken.google.com/${projectInfo.projectId}`,
        };
      }
      throw Object.assign(new Error('Invalid token'), { code: 'auth/argument-error' });
    },
  };

  const prevTgToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevTgChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  const prevTtToken = process.env.TIKTOK_ACCESS_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = '9287954677:TestBotTokenValue';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '8873150893';
  process.env.TIKTOK_ACCESS_TOKEN = 'tiktok-test-token';
  dbMod.setSetting('telegram_admin_chat_id', '8873150893');
  dbMod.setSetting('telegram_ads_chat_id', '-1004336110025');
  dbMod.setSetting('telegram_ads_verified_chat_id', '');
  dbMod.setSetting('telegram_ads_verified_at', '');
  const originalFetch = globalThis.fetch;

  const authedApp = await serverMod.createNexoraApp({
    withVite: false,
    firebaseVerifier: mockVerifier,
  });
  let testServer: http.Server | null = null;
  const sentTargets: string[] = [];

  try {
    const testBaseUrl = await new Promise<string>((resolve) => {
      testServer = authedApp.listen(0, '127.0.0.1', () => {
        const addr = testServer!.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    // 1. Static .jpg/.png URL must be rejected for TikTok before hitting TikTok API
    const ttJpgRes = await fetch(`${testBaseUrl}/api/integrations/marketing/publish`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        platform: 'TikTok',
        caption: 'Банер 9:16',
        mediaUrl: 'https://i.ibb.co/example/banner-9x16.jpg',
      }),
    });
    assert.equal(ttJpgRes.status, 400);
    const ttJpgJson = (await ttJpgRes.json()) as { error?: string };
    assert.match(ttJpgJson.error || '', /\.mp4|статичних зображень/i);

    // 2. Unverified Telegram ads group must fail closed and NEVER send to personal chatId
    const tgBlockedRes = await fetch(`${testBaseUrl}/api/integrations/marketing/publish`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        platform: 'Telegram',
        caption: 'Тестовий пост у Telegram',
        mediaUrl: '',
      }),
    });
    assert.equal(tgBlockedRes.status, 400);
    const tgBlockedJson = (await tgBlockedRes.json()) as { error?: string };
    assert.match(tgBlockedJson.error || '', /не підтверджено/i);
    assert.equal(sentTargets.length, 0);

    // 3. Verified Telegram ads group publishes strictly to -1004336110025 (text + local banner)
    dbMod.setSetting('telegram_ads_verified_chat_id', '-1004336110025');
    dbMod.setSetting('telegram_ads_verified_at', new Date().toISOString());

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://api.telegram.org/')) {
        let chatTarget = '';
        if (typeof init?.body === 'string') {
          chatTarget = String((JSON.parse(init.body) as { chat_id?: string }).chat_id || '');
        } else if (init?.body instanceof FormData) {
          chatTarget = String(init.body.get('chat_id') || '');
        }
        sentTargets.push(chatTarget);
        return new Response(JSON.stringify({ ok: true, result: { message_id: 901 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const tgTextRes = await fetch(`${testBaseUrl}/api/integrations/marketing/publish`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        platform: 'Telegram',
        caption: 'Офіційний пост у рекламну групу NEXORA',
        mediaUrl: '',
      }),
    });
    assert.equal(tgTextRes.status, 200);
    assert.equal(sentTargets.at(-1), '-1004336110025');

    const tgPhotoRes = await fetch(`${testBaseUrl}/api/integrations/marketing/publish`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        platform: 'Telegram',
        caption: 'Банер NEXORA BotCraft у Telegram',
        mediaUrl: '/src/assets/images/nexora_botcraft_ad_1795650410861.jpg',
      }),
    });
    assert.equal(tgPhotoRes.status, 200);
    assert.equal(sentTargets.at(-1), '-1004336110025');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevTgToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevTgToken;
    if (prevTgChat === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    else process.env.TELEGRAM_ADMIN_CHAT_ID = prevTgChat;
    if (prevTtToken === undefined) delete process.env.TIKTOK_ACCESS_TOKEN;
    else process.env.TIKTOK_ACCESS_TOKEN = prevTtToken;
    if (testServer) {
      await new Promise<void>((resolve) => testServer!.close(() => resolve()));
    }
  }
});
