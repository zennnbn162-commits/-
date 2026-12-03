# Security Summary

**Reviewed Files**: 17
**Issues Resolved**: 10

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Public Form Spoofing & Flood | `server.ts`, `server/db.ts`, `src/components/PublicStudio.tsx` | 155–338 | Trusted arbitrary `X-Forwarded-For` headers directly (`trust proxy`), used in-memory rate limits bypassed across restarts/instances, and lacked anti-spam or duplicate inquiry guards. | High | Fixed | Replaced with trusted-hop/socket-aware `trust proxy`, atomic SQLite-backed centralized `rate_limits` & `inquiry_dedup` tables, honeypot + submission timing check, strict field bounds, and optional Firebase App Check (`X-Firebase-AppCheck`). |
| OAuth Token & State Fail-Open | `server/socialOAuthService.ts`, `server/db.ts` | 321–708 | OAuth state resided in volatile process memory without browser-session binding or redirect allowlist locking, and failed token verification/refresh risks overwriting or accepting unverified credentials. | High | Fixed | Moved OAuth state into persistent single-use SQLite storage (`oauth_states`) with 10-minute TTL, first-party `/auth/:provider/start` cookie binding (`sha256(uid:nonce)`), exact `redirect_uri` allowlist, TikTok PKCE `S256`, and strict fail-closed `verifyMetaToken`/`verifyTikTokToken` preserving prior valid tokens on error. |
| Wildcard `postMessage` & Unvalidated Receiver | `server.ts`, `src/services/marketingOAuthClient.ts` | 114–149, 114–160 | OAuth callback posted completion messages using wildcard `'*'` and the client listener accepted arbitrary `.run.app` or `localhost` origins without validating `event.source`. | High | Fixed | Emitted `targetOrigin` strictly from allowlisted origins in `renderOAuthCallbackHtml` (with zero secret/token payload), and enforced exact `event.origin`, `event.source === activeOAuthPopup`, and strict schema checks on receipt. |
| SSRF via DNS Rebinding, IPv6, or Redirects | `server/security.ts`, `server/integrations.ts`, `server/demandMatcher.ts`, `server/billboardAutopilot.ts` | 455–685 | URL checks could be bypassed via IPv6 (`::1`, `fc00::`, `fe80::`, `::ffff:`), obfuscated numeric IPs, DNS resolution to internal hosts, or HTTP 3xx redirects to cloud metadata endpoints. | High | Fixed | Implemented comprehensive IPv4/IPv6 CIDR & obfuscated IP rejection, DNS resolution validation (`assertSafeOutboundUrl`), and manual hop-by-hop redirect inspection (`safeFetchWithRedirects`) stripping credentials cross-origin. |
| Encryption Master Key & Key Rotation | `server/security.ts` | 202–403 | Ephemeral key generation could silently occur in production if environment keys were unset, with no key rotation mechanism. | High | Needs Follow-Up | Enforced minimum key length and placeholder checks, disallowed silent ephemeral key generation in `NODE_ENV=production`, preserved backwards-compatible `iv:tag:cipher` decryption, and added `ENCRYPTION_PREVIOUS_KEYS` + `rotateEncryptedValues()`. Production requires setting `ENCRYPTION_MASTER_KEY` in Secrets. |
| Missing Security Headers & Cache Controls | `server.ts` | 159–212 | Express responses lacked `helmet` CSP/XSS/HSTS/Referrer-Policy headers and explicit `Cache-Control: no-store` on API and auth routes. | Medium | Fixed | Added `helmet` with iframe-compatible CSP (`frame-ancestors`), `COOP: same-origin-allow-popups`, `Referrer-Policy`, production HSTS, disabled `x-powered-by`, and set `Cache-Control: no-store` on `/api/*` and `/auth/*`. |
| Auth Token Revocation & Frontend Error Handling | `server/security.ts`, `src/lib/api.ts` | 83–185 | ID token verification did not attempt revocation checks or handle Starter Tier IAM limitations cleanly. | Medium | Needs Follow-Up | Added `verifyIdToken(token, true)` revocation checking with fail-closed rejection on revoked/disabled accounts and safe Starter Tier IAM fallback (`FIREBASE_REQUIRE_REVOCATION_CHECK=true` enables strict mode on owned GCP projects). |
| Secret & PII Exposure in Logs/Errors | `server/security.ts`, `server/botLeadHunter.ts`, `server/integrations.ts`, `src/firebase.ts` | 410–445 | Telegram `/bot<token>` URLs, Bearer headers, or admin email could appear in error logs. | Medium | Fixed | Added `redactSecrets()` and `safeLogError()` across backend HTTP/bot/OAuth handlers and masked admin email in production client Firestore error logs. |
| Public Lead Rules Bounds | `firestore.rules`, `security_spec.md` | 97–106, 458–467 | Public lead creations allowed non-empty `reminder_at` and up to 100M UAH, and `/system/{docId}` lacked explicit `delete: if false`. | Low | Fixed | Tightened `isValidPublicLeadCreate` (`reminder_at == ''`, `potential_amount <= 10000000`) and locked `/system/{docId}` (`bootstrapped == true`, `allow delete: if false`), verified with ESLint and deployed via `DeployRules`. |
| Unauthenticated `/api/integrations/status` Mismatch | `server.ts` | 549 | Frontend call to `/api/integrations/status` fell through to the Vite SPA HTML fallback instead of the protected API handler. | Low | Fixed | Bound `GET /api/integrations/status` to the `requireAuth`-protected integrations handler returning `401` when unauthenticated. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts`, `server/integrations.ts`, `server/ai.ts` | All Gemini, Telegram, Meta, TikTok, and ImgBB secrets stay server-side in `process.env` or AES-256-GCM encrypted SQLite settings. |
| Database Queries | `server/db.ts` | SQLite queries use parameterized prepared statements and atomic `BEGIN IMMEDIATE` transactions. |
| Access Control | `server.ts`, `server/security.ts`, `firestore.rules` | Admin API endpoints require verified Firebase ID tokens belonging strictly to `zennnbn162@gmail.com`; Firestore enforces default-deny and verified admin identity. |
| Telegram Outbound Pacing | `server/integrations.ts` | Outbound Telegram Bot API sends share a persistent SQLite rate limiter (`tg_outbound_global`) preventing notification flooding. |

## PoC Verification

### Spoofed `X-Forwarded-For` & Duplicate Flood Bypass on `/api/public/notify-lead`

#### Summary
| Field | Value |
|---|---|
| Issue Type | Rate Limit Bypass / Unauthenticated Spam Flood |
| Impact | High |
| Affected File | `server.ts:155-338`, `server/db.ts:235-320` |
| Test Scenario | Sending repeated `POST /api/public/notify-lead` bursts with rotating `X-Forwarded-For` headers (`203.0.113.10..15`) and duplicate `leadId` payloads, plus a filled honeypot `websiteUrl`. |

#### How It Was Fixed
Configured socket-aware `trust proxy` (ignoring untrusted `X-Forwarded-For` hops), persisted rate-limit counters (`rate_limits`) and deduplication keys (`inquiry_dedup`) in SQLite, added honeypot and timing guards, and attached optional Firebase App Check verification.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request with `websiteUrl` filled enters `/api/public/notify-lead` (`server.ts:234`). | Blocked immediately with HTTP `400`. |
| 2 | Repeated request with identical `leadId` reaches `registerDeduplication` (`server.ts:298`). | Returns `{ ok: true, sent: false, deduplicated: true }` without triggering Telegram. |
| 3 | Burst of 6 requests with rotating leftmost `X-Forwarded-For` reaches `normalizeClientIp` + `consumeRateLimit` (`server.ts:249-256`). | Ignores spoofed headers and returns HTTP `429` with `Retry-After`. |

#### Conclusion
**Fix Verified** — Rotating spoofed `X-Forwarded-For` headers or replaying identical leads can no longer bypass rate limits or flood Telegram notifications.

---

### SSRF via DNS Rebinding, IPv6, and HTTP 302 Metadata Redirect

#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Forgery (SSRF) |
| Impact | High |
| Affected File | `server/security.ts:455-685`, `server/integrations.ts`, `server/demandMatcher.ts` |
| Test Scenario | Supplying `http://169.254.169.254/latest/meta-data/`, `http://[::ffff:169.254.169.254]/`, a domain resolving via DNS to `127.0.0.1`, and a public URL returning `HTTP 302` to `http://169.254.169.254/latest/meta-data/`. |

#### How It Was Fixed
Added comprehensive IPv4/IPv6 private CIDR checks, pre-flight DNS record inspection (`assertSafeOutboundUrl`), and hop-by-hop manual redirect validation (`safeFetchWithRedirects`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | IP literals (`::1`, `fc00::1`, `::ffff:169.254.169.254`) and `0x7f000001` enter `isSafeHttpUrl` (`server/security.ts:525`). | Rejected immediately (`false`). |
| 2 | Hostname DNS lookup resolving to `127.0.0.1` enters `assertSafeOutboundUrl` (`server/security.ts:604`). | Throws SSRF validation error before `fetch()`. |
| 3 | Public URL returns `302 Location: http://169.254.169.254/latest/meta-data/` inside `safeFetchWithRedirects` (`server/security.ts:654`). | Cancels response body and rejects next hop in `assertSafeOutboundUrl`. |

#### Conclusion
**Fix Verified** — Direct private IPv4/IPv6 targets, DNS-rebound hostnames, and HTTP redirect hops to internal metadata endpoints are all blocked prior to data retrieval.

---

### OAuth State Replay, Cookie Mismatch, Fail-Open Token Verification, and Wildcard `postMessage`

#### Summary
| Field | Value |
|---|---|
| Issue Type | OAuth CSRF / Fail-Open Token Replacement / Cross-Origin `postMessage` |
| Impact | High |
| Affected File | `server/socialOAuthService.ts:321-708`, `server.ts:114-149`, `src/services/marketingOAuthClient.ts:91-162` |
| Test Scenario | Reusing an OAuth `state` parameter, submitting a mismatched `nexora_oauth_bind` cookie, returning an invalid TikTok token during exchange/refresh, and inspecting `/auth/meta/callback` HTML. |

#### How It Was Fixed
Stored OAuth states and PKCE verifiers in atomic single-use SQLite rows (`oauth_states`), bound authorization flows to first-party `HttpOnly` cookies via `/auth/:provider/start`, enforced fail-closed token verification preserving prior valid tokens, and replaced `postMessage(..., '*')` with exact allowlisted `targetOrigin` plus strict client `event.origin`/`event.source` verification.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Callback presents mismatched `nexora_oauth_bind` cookie (`server/socialOAuthService.ts:396`). | Fails binding check and deletes consumed state so replay also fails. |
| 2 | Token exchange or refresh receives `ok: false` from `verifyTikTokToken` (`server/socialOAuthService.ts:579, 676`). | Aborts update; pre-existing valid access & refresh tokens remain intact. |
| 3 | `/auth/meta/callback` renders completion HTML (`server.ts:114`). | Posts status only to validated `targetOrigin` with zero secrets or wildcard `'*'`. |

#### Conclusion
**Fix Verified** — OAuth states cannot be replayed or hijacked across sessions, failed verifications preserve active connections, and cross-window messages are strictly origin- and source-bound.
