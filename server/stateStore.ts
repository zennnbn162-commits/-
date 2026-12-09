import crypto from 'node:crypto';
import {
  assertNoPlaintextSecretSetting,
  getSqliteDb,
  isForbiddenPlaintextSettingKey,
  isSqliteDisabledByManagedPolicy,
  looksLikeRawSecretValue,
  nowIso,
  registerStateStoreBridge,
  sqliteConsumeOAuthStartTicket,
  sqliteConsumeOAuthStateRecord,
  sqliteConsumeRateLimit,
  sqliteCreateOAuthStateRecord,
  sqliteGetSetting,
  sqliteRegisterDeduplication,
  sqliteSetSetting,
  type RateLimitDecision,
  type StoredOAuthState,
} from './db.ts';
import { logError, logInfo, logWarn } from './logger.ts';
import { RedisClient, type RedisReply } from './redisClient.ts';
import { getMasterKey } from './security.ts';

export type StateBackend = 'redis' | 'sqlite';

export interface RedisLikeClient {
  isConnected(): boolean;
  ping(): Promise<string>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { pxMs?: number; nx?: boolean }): Promise<boolean>;
  del(...keys: string[]): Promise<number>;
  rpush(key: string, ...values: string[]): Promise<number>;
  lpop(key: string): Promise<string | null>;
  llen(key: string): Promise<number>;
  lrange(key: string, start: number, stop: number): Promise<string[]>;
  eval(script: string, keys: string[], args: Array<string | number>): Promise<RedisReply>;
  scanKeys(pattern: string, count?: number): Promise<string[]>;
  disconnect(): Promise<void>;
}

const SETTING_PREFIX = 'nexora:setting:';
const RATE_PREFIX = 'nexora:rate:';
const DEDUP_PREFIX = 'nexora:dedup:';
const OAUTH_STATE_PREFIX = 'nexora:oauth:state:';
const OAUTH_TICKET_PREFIX = 'nexora:oauth:ticket:';
const LOCK_PREFIX = 'nexora:lock:';
const AUTOMATION_RULES_KEY = 'nexora:automation:rules';
const AUTOMATION_LOGS_KEY = 'nexora:automation:logs';

const LUA_RATE_LIMIT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local pttl = redis.call('PTTL', KEYS[1])
if pttl < 0 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
  pttl = tonumber(ARGV[1])
end
return {current, pttl}
`;

const LUA_GET_DEL = `
local val = redis.call('GET', KEYS[1])
if val then
  redis.call('DEL', KEYS[1])
end
return val
`;

const LUA_RELEASE_LOCK = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export interface StoredAutomationRule {
  id: string;
  name: string;
  trigger_event: string;
  condition_desc: string;
  action_type: string;
  is_enabled: number;
  runs_count: number;
  last_run_at: string;
  created_at: string;
}

export interface StoredAutomationLog {
  id: string;
  rule_id: string;
  rule_name: string;
  trigger_event: string;
  status: string;
  retries: number;
  detail: string;
  created_at: string;
}

const DEFAULT_AUTOMATION_RULES: StoredAutomationRule[] = [
  {
    id: 'rule_lead_telegram',
    name: 'Нова заявка → Запис у CRM та сповіщення в Telegram',
    trigger_event: 'lead.created',
    condition_desc: 'Будь-яка нова заявка з сайту або пошуку лідів',
    action_type: 'telegram_notify_and_log',
    is_enabled: 1,
    runs_count: 0,
    last_run_at: '',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'rule_lead_ai_proposal',
    name: 'Новий клієнт → Підготовка чернетки пропозиції',
    trigger_event: 'lead.created',
    condition_desc: 'Якщо зазначено потреби або сума ≥ 10 000 ₴',
    action_type: 'prepare_proposal_draft',
    is_enabled: 1,
    runs_count: 0,
    last_run_at: '',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'rule_payment_update',
    name: 'Оплата рахунку → Оновлення статусу замовлення на «Оплата»',
    trigger_event: 'invoice.paid',
    condition_desc: 'При підтвердженні фактичної оплати з перевіркою дублю',
    action_type: 'mark_lead_paid',
    is_enabled: 1,
    runs_count: 0,
    last_run_at: '',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'rule_content_adapt',
    name: 'Новий контент → Збереження планувальника публікацій',
    trigger_event: 'content.generated',
    condition_desc: 'Автоматичне додавання адаптацій у календар',
    action_type: 'schedule_content_sync',
    is_enabled: 1,
    runs_count: 0,
    last_run_at: '',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'rule_ad_alert',
    name: 'Неефективна реклама → Сповіщення про перевитрату',
    trigger_event: 'campaign.evaluated',
    condition_desc: 'Витрати > 70% бюджету без конверсій',
    action_type: 'telegram_alert_ad_efficiency',
    is_enabled: 1,
    runs_count: 0,
    last_run_at: '',
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

class StateStore {
  private initialized = false;
  private backend: StateBackend = 'sqlite';
  private redis: RedisLikeClient | null = null;
  private settingsCache = new Map<string, string>();
  private pendingWrites = new Set<Promise<void>>();
  private localRateLimits = new Map<string, { windowStart: number; count: number }>();
  private localDedup = new Map<string, number>();
  private localOAuthByState = new Map<string, StoredOAuthState & { ticketUsed: boolean }>();
  private localOAuthTicketToState = new Map<string, string>();
  private localLocks = new Map<string, { token: string; expiresAt: number }>();
  private localQueues = new Map<string, string[]>();
  private plaintextViolationsScrubbed = 0;

  private trackWrite(promise: Promise<void>): void {
    const tracked = promise
      .catch((err) => {
        logError('stateStore.write', err);
      })
      .finally(() => {
        this.pendingWrites.delete(tracked);
      });
    this.pendingWrites.add(tracked);
  }

  public isRedisActive(): boolean {
    return this.backend === 'redis' && this.redis !== null;
  }

  public getBackend(): StateBackend {
    return this.backend;
  }

  public getStatus(): {
    initialized: boolean;
    backend: StateBackend;
    redisConnected: boolean;
    pendingWrites: number;
    plaintextViolationsScrubbed: number;
  } {
    return {
      initialized: this.initialized,
      backend: this.backend,
      redisConnected: this.redis ? this.redis.isConnected() : false,
      pendingWrites: this.pendingWrites.size,
      plaintextViolationsScrubbed: this.plaintextViolationsScrubbed,
    };
  }

  public async init(options: { redisClient?: RedisLikeClient; forceReinit?: boolean } = {}): Promise<void> {
    if (this.initialized && !options.forceReinit && !options.redisClient) {
      return;
    }

    const requireManagedStore = process.env.REQUIRE_MANAGED_STORE === 'true';
    const redisUrl = process.env.REDIS_URL?.trim() || '';

    if (requireManagedStore) {
      if (!redisUrl && !options.redisClient) {
        throw new Error(
          'REQUIRE_MANAGED_STORE=true вимагає REDIS_URL (керований Redis) і забороняє локальний SQLite.'
        );
      }
      // Validate ENCRYPTION_MASTER_KEY upfront in managed/stateless mode
      getMasterKey();
    }

    if (options.redisClient || redisUrl) {
      const client = options.redisClient || new RedisClient(redisUrl);
      const pong = await client.ping();
      if (pong.toUpperCase() !== 'PONG') {
        throw new Error('Redis не відповів PONG при ініціалізації stateStore.');
      }
      this.redis = client;
      this.backend = 'redis';
      this.settingsCache.clear();

      const keys = await client.scanKeys(`${SETTING_PREFIX}*`);
      let scrubbed = 0;
      for (const fullKey of keys) {
        const settingKey = fullKey.slice(SETTING_PREFIX.length);
        const val = await client.get(fullKey);
        if (val === null) continue;
        if (
          (val !== '' && isForbiddenPlaintextSettingKey(settingKey)) ||
          (!settingKey.endsWith('_enc') && looksLikeRawSecretValue(val))
        ) {
          await client.del(fullKey);
          scrubbed++;
          continue;
        }
        this.settingsCache.set(settingKey, val);
      }
      this.plaintextViolationsScrubbed = scrubbed;
      if (scrubbed > 0) {
        logWarn('stateStore.secrets', `Очищено ${scrubbed} відкритих секретів у Redis stateStore.`);
      }

      if (!this.settingsCache.has('telegram_ads_chat_id')) {
        await this.setSettingAsync('telegram_ads_chat_id', '-1004336110025');
      }

      this.registerBridge();
      this.initialized = true;
      logInfo('stateStore.init', 'StateStore ініціалізовано у керованому режимі Redis.');
      return;
    }

    // Dev/test SQLite fallback (lazy initialization)
    if (isSqliteDisabledByManagedPolicy()) {
      throw new Error('SQLite заборонено політикою керованого сховища.');
    }

    this.redis = null;
    this.backend = 'sqlite';
    getSqliteDb();
    this.registerBridge();
    this.initialized = true;
    logInfo('stateStore.init', 'StateStore ініціалізовано у локальному dev-режимі SQLite.');
  }

  private registerBridge(): void {
    registerStateStoreBridge({
      getSetting: (k) => this.getSetting(k),
      setSetting: (k, v) => this.setSetting(k, v),
      consumeRateLimit: (k, m, w) => this.consumeRateLimit(k, m, w),
      registerDeduplication: (h, t) => this.registerDeduplication(h, t),
      createOAuthStateRecord: (r) => this.createOAuthStateRecord(r),
      consumeOAuthStartTicket: (t, p) => this.consumeOAuthStartTicket(t, p),
      consumeOAuthStateRecord: (s, p) => this.consumeOAuthStateRecord(s, p),
    });
  }

  public async resetForTests(): Promise<void> {
    await this.flushPendingWrites();
    if (this.redis) {
      try {
        await this.redis.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }
    this.redis = null;
    this.initialized = false;
    this.backend = 'sqlite';
    this.settingsCache.clear();
    this.localRateLimits.clear();
    this.localDedup.clear();
    this.localOAuthByState.clear();
    this.localOAuthTicketToState.clear();
    this.localLocks.clear();
    this.localQueues.clear();
    this.plaintextViolationsScrubbed = 0;
    registerStateStoreBridge(null);
  }

  public async flushPendingWrites(): Promise<void> {
    if (this.pendingWrites.size === 0) return;
    await Promise.allSettled([...this.pendingWrites]);
  }

  public getSetting(key: string): string | null {
    if (this.isRedisActive()) {
      const val = this.settingsCache.get(key);
      return val === undefined ? null : val;
    }
    return sqliteGetSetting(key);
  }

  public async getSettingAsync(key: string): Promise<string | null> {
    if (this.isRedisActive() && this.redis) {
      const val = await this.redis.get(`${SETTING_PREFIX}${key}`);
      if (val !== null) {
        this.settingsCache.set(key, val);
      } else {
        this.settingsCache.delete(key);
      }
      return val;
    }
    return sqliteGetSetting(key);
  }

  public setSetting(key: string, value: string): void {
    assertNoPlaintextSecretSetting(key, value);
    if (this.isRedisActive() && this.redis) {
      this.settingsCache.set(key, value);
      this.trackWrite(
        this.redis.set(`${SETTING_PREFIX}${key}`, value).then(() => undefined)
      );
      return;
    }
    sqliteSetSetting(key, value);
  }

  public async setSettingAsync(key: string, value: string): Promise<void> {
    assertNoPlaintextSecretSetting(key, value);
    if (this.isRedisActive() && this.redis) {
      this.settingsCache.set(key, value);
      await this.redis.set(`${SETTING_PREFIX}${key}`, value);
      return;
    }
    sqliteSetSetting(key, value);
  }

  public consumeRateLimit(key: string, maxRequests: number, windowMs: number): RateLimitDecision {
    if (!this.isRedisActive()) {
      return sqliteConsumeRateLimit(key, maxRequests, windowMs);
    }

    const now = Date.now();
    const existing = this.localRateLimits.get(key);
    if (!existing || now - existing.windowStart >= windowMs) {
      this.localRateLimits.set(key, { windowStart: now, count: 1 });
      this.trackWrite(this.consumeRateLimitAsync(key, maxRequests, windowMs).then(() => undefined));
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - 1),
        retryAfterSec: Math.ceil(windowMs / 1000),
      };
    }

    if (existing.count >= maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - existing.windowStart)) / 1000)),
      };
    }

    existing.count += 1;
    this.trackWrite(this.consumeRateLimitAsync(key, maxRequests, windowMs).then(() => undefined));
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - existing.count),
      retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - existing.windowStart)) / 1000)),
    };
  }

  public async consumeRateLimitAsync(
    key: string,
    maxRequests: number,
    windowMs: number
  ): Promise<RateLimitDecision> {
    if (this.isRedisActive() && this.redis) {
      const reply = await this.redis.eval(LUA_RATE_LIMIT, [`${RATE_PREFIX}${key}`], [windowMs]);
      const arr = Array.isArray(reply) ? reply : [1, windowMs];
      const count = Number(arr[0] || 1);
      const pttl = Math.max(1000, Number(arr[1] || windowMs));
      if (count > maxRequests) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.ceil(pttl / 1000),
        };
      }
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - count),
        retryAfterSec: Math.ceil(pttl / 1000),
      };
    }
    return sqliteConsumeRateLimit(key, maxRequests, windowMs);
  }

  public registerDeduplication(keyHash: string, ttlMs: number): boolean {
    if (!this.isRedisActive()) {
      return sqliteRegisterDeduplication(keyHash, ttlMs);
    }
    const now = Date.now();
    const exp = this.localDedup.get(keyHash);
    if (exp && exp > now) {
      return false;
    }
    this.localDedup.set(keyHash, now + ttlMs);
    if (this.redis) {
      this.trackWrite(
        this.redis.set(`${DEDUP_PREFIX}${keyHash}`, '1', { pxMs: ttlMs, nx: true }).then(() => undefined)
      );
    }
    return true;
  }

  public async registerDeduplicationAsync(keyHash: string, ttlMs: number): Promise<boolean> {
    if (this.isRedisActive() && this.redis) {
      const acquired = await this.redis.set(`${DEDUP_PREFIX}${keyHash}`, '1', {
        pxMs: ttlMs,
        nx: true,
      });
      if (acquired) {
        this.localDedup.set(keyHash, Date.now() + ttlMs);
      }
      return acquired;
    }
    return sqliteRegisterDeduplication(keyHash, ttlMs);
  }

  public createOAuthStateRecord(record: StoredOAuthState): void {
    if (!this.isRedisActive()) {
      sqliteCreateOAuthStateRecord(record);
      return;
    }
    const ttlMs = Math.max(1000, record.expiresAt - Date.now());
    this.localOAuthByState.set(record.state, { ...record, ticketUsed: false });
    if (record.startTicket) {
      this.localOAuthTicketToState.set(record.startTicket, record.state);
    }
    if (this.redis) {
      const stateKey = `${OAUTH_STATE_PREFIX}${record.state}`;
      const serialized = JSON.stringify(record);
      this.trackWrite(this.redis.set(stateKey, serialized, { pxMs: ttlMs }).then(() => undefined));
      if (record.startTicket) {
        const ticketKey = `${OAUTH_TICKET_PREFIX}${record.startTicket}`;
        this.trackWrite(this.redis.set(ticketKey, serialized, { pxMs: ttlMs }).then(() => undefined));
      }
    }
  }

  public consumeOAuthStartTicket(
    startTicket: string,
    provider: 'meta' | 'tiktok'
  ): {
    state: string;
    redirectUri: string;
    authUrl: string;
    codeVerifier: string;
    initiatorUid: string;
    sessionHash: string;
    expiresAt: number;
  } | null {
    if (!this.isRedisActive()) {
      return sqliteConsumeOAuthStartTicket(startTicket, provider);
    }
    if (!startTicket) return null;
    const state = this.localOAuthTicketToState.get(startTicket);
    if (!state) return null;
    this.localOAuthTicketToState.delete(startTicket);
    const rec = this.localOAuthByState.get(state);
    if (!rec || rec.ticketUsed || rec.provider !== provider || rec.expiresAt <= Date.now() || !rec.authUrl) {
      return null;
    }
    rec.ticketUsed = true;
    rec.startTicket = '';
    if (this.redis) {
      this.trackWrite(this.redis.del(`${OAUTH_TICKET_PREFIX}${startTicket}`).then(() => undefined));
    }
    return {
      state: rec.state,
      redirectUri: rec.redirectUri,
      authUrl: rec.authUrl,
      codeVerifier: rec.codeVerifier,
      initiatorUid: rec.initiatorUid,
      sessionHash: rec.sessionHash,
      expiresAt: rec.expiresAt,
    };
  }

  public async consumeOAuthStartTicketAsync(
    startTicket: string,
    provider: 'meta' | 'tiktok'
  ): Promise<{
    state: string;
    redirectUri: string;
    authUrl: string;
    codeVerifier: string;
    initiatorUid: string;
    sessionHash: string;
    expiresAt: number;
  } | null> {
    if (!this.isRedisActive() || !this.redis) {
      return sqliteConsumeOAuthStartTicket(startTicket, provider);
    }
    if (!startTicket) return null;
    const raw = await this.redis.eval(LUA_GET_DEL, [`${OAUTH_TICKET_PREFIX}${startTicket}`], []);
    if (typeof raw !== 'string' || !raw) {
      return null;
    }
    try {
      const rec = JSON.parse(raw) as StoredOAuthState;
      this.localOAuthTicketToState.delete(startTicket);
      if (rec.provider !== provider || rec.expiresAt <= Date.now() || !rec.authUrl) {
        return null;
      }
      return {
        state: rec.state,
        redirectUri: rec.redirectUri,
        authUrl: rec.authUrl,
        codeVerifier: rec.codeVerifier,
        initiatorUid: rec.initiatorUid,
        sessionHash: rec.sessionHash,
        expiresAt: rec.expiresAt,
      };
    } catch {
      return null;
    }
  }

  public consumeOAuthStateRecord(state: string, provider: 'meta' | 'tiktok'): StoredOAuthState | null {
    if (!this.isRedisActive()) {
      return sqliteConsumeOAuthStateRecord(state, provider);
    }
    if (!state) return null;
    const rec = this.localOAuthByState.get(state);
    this.localOAuthByState.delete(state);
    if (this.redis) {
      this.trackWrite(this.redis.del(`${OAUTH_STATE_PREFIX}${state}`).then(() => undefined));
    }
    if (!rec || rec.provider !== provider || rec.expiresAt <= Date.now()) {
      return null;
    }
    return {
      state: rec.state,
      startTicket: rec.startTicket,
      provider: rec.provider,
      redirectUri: rec.redirectUri,
      targetOrigin: rec.targetOrigin,
      authUrl: rec.authUrl,
      codeVerifier: rec.codeVerifier,
      initiatorUid: rec.initiatorUid,
      sessionHash: rec.sessionHash,
      expiresAt: rec.expiresAt,
    };
  }

  public async consumeOAuthStateRecordAsync(
    state: string,
    provider: 'meta' | 'tiktok'
  ): Promise<StoredOAuthState | null> {
    if (!this.isRedisActive() || !this.redis) {
      return sqliteConsumeOAuthStateRecord(state, provider);
    }
    if (!state) return null;
    const raw = await this.redis.eval(LUA_GET_DEL, [`${OAUTH_STATE_PREFIX}${state}`], []);
    this.localOAuthByState.delete(state);
    if (typeof raw !== 'string' || !raw) return null;
    try {
      const rec = JSON.parse(raw) as StoredOAuthState;
      if (rec.provider !== provider || rec.expiresAt <= Date.now()) return null;
      return rec;
    } catch {
      return null;
    }
  }

  public async acquireLock(lockName: string, ttlMs = 60_000): Promise<string | null> {
    const token = crypto.randomUUID();
    if (this.isRedisActive() && this.redis) {
      const ok = await this.redis.set(`${LOCK_PREFIX}${lockName}`, token, { pxMs: ttlMs, nx: true });
      return ok ? token : null;
    }
    const now = Date.now();
    const existing = this.localLocks.get(lockName);
    if (existing && existing.expiresAt > now) {
      return null;
    }
    this.localLocks.set(lockName, { token, expiresAt: now + ttlMs });
    return token;
  }

  public async releaseLock(lockName: string, token: string): Promise<void> {
    if (!token) return;
    if (this.isRedisActive() && this.redis) {
      try {
        await this.redis.eval(LUA_RELEASE_LOCK, [`${LOCK_PREFIX}${lockName}`], [token]);
      } catch (err) {
        logWarn('stateStore.lock', `Помилка звільнення Redis-блокування ${lockName}: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }
    const existing = this.localLocks.get(lockName);
    if (existing && existing.token === token) {
      this.localLocks.delete(lockName);
    }
  }

  public async enqueueQueueItem(queueName: string, payload: string): Promise<number> {
    const fullKey = `nexora:queue:${queueName}`;
    if (this.isRedisActive() && this.redis) {
      return this.redis.rpush(fullKey, payload);
    }
    const list = this.localQueues.get(fullKey) || [];
    list.push(payload);
    this.localQueues.set(fullKey, list);
    return list.length;
  }

  public async dequeueQueueItem(queueName: string): Promise<string | null> {
    const fullKey = `nexora:queue:${queueName}`;
    if (this.isRedisActive() && this.redis) {
      return this.redis.lpop(fullKey);
    }
    const list = this.localQueues.get(fullKey) || [];
    const next = list.shift() ?? null;
    this.localQueues.set(fullKey, list);
    return next;
  }

  public async listQueueItems(queueName: string, limit = 50): Promise<string[]> {
    const fullKey = `nexora:queue:${queueName}`;
    if (this.isRedisActive() && this.redis) {
      return this.redis.lrange(fullKey, 0, Math.max(0, limit - 1));
    }
    const list = this.localQueues.get(fullKey) || [];
    return list.slice(0, limit);
  }

  public async getAutomationRules(): Promise<StoredAutomationRule[]> {
    if (this.isRedisActive() && this.redis) {
      const raw = await this.redis.get(AUTOMATION_RULES_KEY);
      if (raw) {
        try {
          return JSON.parse(raw) as StoredAutomationRule[];
        } catch {
          // fallback to defaults
        }
      }
      await this.redis.set(AUTOMATION_RULES_KEY, JSON.stringify(DEFAULT_AUTOMATION_RULES));
      return DEFAULT_AUTOMATION_RULES.map((r) => ({ ...r }));
    }
    return DEFAULT_AUTOMATION_RULES.map((r) => ({ ...r }));
  }

  public async saveAutomationRules(rules: StoredAutomationRule[]): Promise<void> {
    if (this.isRedisActive() && this.redis) {
      await this.redis.set(AUTOMATION_RULES_KEY, JSON.stringify(rules));
    }
  }

  public async appendAutomationLog(entry: StoredAutomationLog): Promise<void> {
    if (this.isRedisActive() && this.redis) {
      const raw = await this.redis.get(AUTOMATION_LOGS_KEY);
      let logs: StoredAutomationLog[] = [];
      if (raw) {
        try {
          logs = JSON.parse(raw) as StoredAutomationLog[];
        } catch {
          logs = [];
        }
      }
      logs.unshift(entry);
      if (logs.length > 200) logs = logs.slice(0, 200);
      await this.redis.set(AUTOMATION_LOGS_KEY, JSON.stringify(logs));
    }
  }

  public async getAutomationLogs(limit = 50): Promise<StoredAutomationLog[]> {
    if (this.isRedisActive() && this.redis) {
      const raw = await this.redis.get(AUTOMATION_LOGS_KEY);
      if (!raw) return [];
      try {
        const parsed = JSON.parse(raw) as StoredAutomationLog[];
        return parsed.slice(0, limit);
      } catch {
        return [];
      }
    }
    return [];
  }
}

export const stateStore = new StateStore();
export { nowIso };
