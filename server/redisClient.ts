import net from 'node:net';
import tls from 'node:tls';
import { logWarn } from './logger.ts';

type RedisPrimitive = string | number | null;
export type RedisReply = RedisPrimitive | RedisReply[];

interface PendingCommand {
  resolve: (value: RedisReply) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ParsedRespResult {
  value: RedisReply;
  nextOffset: number;
}

function encodeCommand(args: Array<string | number>): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`, 'utf8')];
  for (const arg of args) {
    const str = String(arg);
    const buf = Buffer.from(str, 'utf8');
    parts.push(Buffer.from(`$${buf.length}\r\n`, 'utf8'), buf, Buffer.from('\r\n', 'utf8'));
  }
  return Buffer.concat(parts);
}

function parseRespValue(buf: Buffer, offset = 0): ParsedRespResult | null {
  if (offset >= buf.length) return null;
  const prefix = String.fromCharCode(buf[offset]);
  const lineEnd = buf.indexOf('\r\n', offset + 1);
  if (lineEnd === -1) return null;

  const line = buf.slice(offset + 1, lineEnd).toString('utf8');

  if (prefix === '+') {
    return { value: line, nextOffset: lineEnd + 2 };
  }
  if (prefix === '-') {
    const err = new Error(`Redis error: ${line}`);
    (err as Error & { isRedisError?: boolean }).isRedisError = true;
    throw err;
  }
  if (prefix === ':') {
    return { value: Number(line), nextOffset: lineEnd + 2 };
  }
  if (prefix === '$') {
    const byteLen = Number(line);
    if (byteLen === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const payloadStart = lineEnd + 2;
    const payloadEnd = payloadStart + byteLen;
    if (buf.length < payloadEnd + 2) return null;
    return {
      value: buf.slice(payloadStart, payloadEnd).toString('utf8'),
      nextOffset: payloadEnd + 2,
    };
  }
  if (prefix === '*') {
    const count = Number(line);
    if (count === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const items: RedisReply[] = [];
    let cursor = lineEnd + 2;
    for (let i = 0; i < count; i++) {
      const parsed = parseRespValue(buf, cursor);
      if (!parsed) return null;
      items.push(parsed.value);
      cursor = parsed.nextOffset;
    }
    return { value: items, nextOffset: cursor };
  }

  throw new Error(`Unsupported RESP prefix: ${prefix}`);
}

export class RedisClient {
  private readonly url: URL;
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer = Buffer.alloc(0);
  private queue: PendingCommand[] = [];
  private connectPromise: Promise<void> | null = null;
  private closed = false;
  private authenticated = false;

  constructor(redisUrl: string) {
    this.url = new URL(redisUrl);
    if (this.url.protocol !== 'redis:' && this.url.protocol !== 'rediss:') {
      throw new Error(`Непідтримуваний протокол REDIS_URL: ${this.url.protocol}`);
    }
  }

  public isConnected(): boolean {
    return Boolean(this.socket && !this.socket.destroyed && this.authenticated);
  }

  public async connect(): Promise<void> {
    if (this.isConnected()) return;
    if (this.connectPromise) return this.connectPromise;
    this.closed = false;

    this.connectPromise = new Promise<void>((resolve, reject) => {
      const host = this.url.hostname || '127.0.0.1';
      const port = Number(this.url.port) || 6379;
      const useTls = this.url.protocol === 'rediss:';

      const socket = useTls
        ? tls.connect({ host, port, servername: host })
        : net.createConnection({ host, port });

      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.destroy();
          this.connectPromise = null;
          reject(new Error(`Таймаут підключення до Redis (${host}:${port})`));
        }
      }, 6000);

      socket.once('connect', async () => {
        clearTimeout(timeout);
        this.socket = socket;
        this.buffer = Buffer.alloc(0);

        socket.on('data', (chunk: Buffer) => this.handleData(chunk));
        socket.on('error', (err) => this.handleSocketClose(err));
        socket.on('close', () => this.handleSocketClose());

        try {
          const password = this.url.password ? decodeURIComponent(this.url.password) : '';
          const username = this.url.username ? decodeURIComponent(this.url.username) : '';
          if (password) {
            if (username) {
              await this.sendRaw(['AUTH', username, password]);
            } else {
              await this.sendRaw(['AUTH', password]);
            }
          }
          const dbPath = this.url.pathname.replace(/^\//, '').trim();
          if (dbPath && /^\d+$/.test(dbPath) && dbPath !== '0') {
            await this.sendRaw(['SELECT', Number(dbPath)]);
          }
          this.authenticated = true;
          this.connectPromise = null;
          if (!settled) {
            settled = true;
            resolve();
          }
        } catch (authErr) {
          this.connectPromise = null;
          socket.destroy();
          if (!settled) {
            settled = true;
            reject(authErr instanceof Error ? authErr : new Error(String(authErr)));
          }
        }
      });

      socket.once('error', (err) => {
        clearTimeout(timeout);
        this.connectPromise = null;
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
    });

    return this.connectPromise;
  }

  private handleData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.queue.length > 0 && this.buffer.length > 0) {
      let parsed: ParsedRespResult | null = null;
      try {
        // Handle inline RESP error frame cleanly without desynchronizing remaining buffer
        if (String.fromCharCode(this.buffer[0]) === '-') {
          const lineEnd = this.buffer.indexOf('\r\n', 1);
          if (lineEnd === -1) break;
          const errMsg = this.buffer.slice(1, lineEnd).toString('utf8');
          this.buffer = this.buffer.slice(lineEnd + 2);
          const pending = this.queue.shift();
          if (pending) {
            clearTimeout(pending.timer);
            pending.reject(new Error(`Redis error: ${errMsg}`));
          }
          continue;
        }
        parsed = parseRespValue(this.buffer, 0);
      } catch (err) {
        const pending = this.queue.shift();
        this.buffer = Buffer.alloc(0);
        if (pending) {
          clearTimeout(pending.timer);
          pending.reject(err instanceof Error ? err : new Error(String(err)));
        }
        break;
      }

      if (!parsed) break;
      this.buffer = this.buffer.slice(parsed.nextOffset);
      const pending = this.queue.shift();
      if (pending) {
        clearTimeout(pending.timer);
        pending.resolve(parsed.value);
      }
    }
  }

  private handleSocketClose(err?: Error): void {
    this.authenticated = false;
    this.socket = null;
    while (this.queue.length > 0) {
      const pending = this.queue.shift();
      if (pending) {
        clearTimeout(pending.timer);
        pending.reject(err || new Error('Redis з’єднання закрито.'));
      }
    }
    if (!this.closed && err) {
      logWarn('redis', `Redis socket closed: ${err.message}`);
    }
  }

  private sendRaw(args: Array<string | number>, timeoutMs = 5000): Promise<RedisReply> {
    if (!this.socket || this.socket.destroyed) {
      return Promise.reject(new Error('Redis socket недоступний.'));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.queue.findIndex((item) => item.timer === timer);
        if (idx !== -1) this.queue.splice(idx, 1);
        reject(new Error(`Таймаут команди Redis (${String(args[0])})`));
      }, timeoutMs);

      this.queue.push({ resolve, reject, timer });
      this.socket!.write(encodeCommand(args));
    });
  }

  public async command(args: Array<string | number>, timeoutMs = 5000): Promise<RedisReply> {
    await this.connect();
    return this.sendRaw(args, timeoutMs);
  }

  public async ping(): Promise<string> {
    const res = await this.command(['PING']);
    return String(res || '');
  }

  public async get(key: string): Promise<string | null> {
    const res = await this.command(['GET', key]);
    return res === null ? null : String(res);
  }

  public async set(
    key: string,
    value: string,
    options?: { pxMs?: number; nx?: boolean }
  ): Promise<boolean> {
    const args: Array<string | number> = ['SET', key, value];
    if (options?.pxMs && options.pxMs > 0) {
      args.push('PX', Math.round(options.pxMs));
    }
    if (options?.nx) {
      args.push('NX');
    }
    const res = await this.command(args);
    return res === 'OK';
  }

  public async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const res = await this.command(['DEL', ...keys]);
    return Number(res || 0);
  }

  public async rpush(key: string, ...values: string[]): Promise<number> {
    if (values.length === 0) return 0;
    const res = await this.command(['RPUSH', key, ...values]);
    return Number(res || 0);
  }

  public async lpop(key: string): Promise<string | null> {
    const res = await this.command(['LPOP', key]);
    return res === null ? null : String(res);
  }

  public async llen(key: string): Promise<number> {
    const res = await this.command(['LLEN', key]);
    return Number(res || 0);
  }

  public async lrange(key: string, start: number, stop: number): Promise<string[]> {
    const res = await this.command(['LRANGE', key, start, stop]);
    if (!Array.isArray(res)) return [];
    return res.map((x) => String(x ?? ''));
  }

  public async eval(
    script: string,
    keys: string[],
    args: Array<string | number>
  ): Promise<RedisReply> {
    return this.command(['EVAL', script, keys.length, ...keys, ...args]);
  }

  public async scanKeys(pattern: string, count = 200): Promise<string[]> {
    const found: string[] = [];
    let cursor = '0';
    do {
      const res = await this.command(['SCAN', cursor, 'MATCH', pattern, 'COUNT', count]);
      if (!Array.isArray(res) || res.length < 2) break;
      cursor = String(res[0] || '0');
      const batch = res[1];
      if (Array.isArray(batch)) {
        for (const item of batch) {
          if (typeof item === 'string') found.push(item);
        }
      }
    } while (cursor !== '0');
    return found;
  }

  public async disconnect(): Promise<void> {
    this.closed = true;
    this.authenticated = false;
    if (this.socket && !this.socket.destroyed) {
      try {
        await this.sendRaw(['QUIT'], 1000);
      } catch {
        // ignore quit errors
      }
      this.socket.destroy();
    }
    this.socket = null;
  }
}
