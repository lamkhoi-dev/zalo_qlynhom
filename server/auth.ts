// Đăng nhập web bằng một mật khẩu chung cho quản lý. Mật khẩu băm scrypt, phiên lưu trong cookie 30 ngày.
// Sai 5 lần trong 15 phút thì khoá 15 phút (theo địa chỉ máy).

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Db } from './db.ts';
import { InputError } from './settings.ts';

const COOKIE = 'sd_session';
const SESSION_MS = 30 * 24 * 3600_000;
const LOCK_MS = 15 * 60_000;
const MAX_FAILS = 5;
export const MIN_PASSWORD = 8;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export class Auth {
  private readonly db: Db;
  private readonly fails = new Map<string, number[]>();

  constructor(db: Db, initial?: string) {
    this.db = db;
    // Lần đầu chạy trên máy chủ: lấy mật khẩu từ biến môi trường. Đổi trên web rồi thì biến đó không còn tác dụng.
    if (initial && !this.hasPassword) this.store(initial);
  }

  get hasPassword(): boolean {
    return this.db.get("SELECT 1 FROM secrets WHERE key = 'password'") !== undefined;
  }

  private store(password: string): void {
    if (password.length < MIN_PASSWORD) throw new InputError(`Mật khẩu ít nhất ${MIN_PASSWORD} ký tự`);
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 32);
    this.db.run("INSERT INTO secrets (key, value) VALUES ('password', ?) ON CONFLICT DO UPDATE SET value = excluded.value", `${salt.toString('hex')}:${hash.toString('hex')}`);
  }

  private check(password: string): boolean {
    const v = this.db.get<{ value: string }>("SELECT value FROM secrets WHERE key = 'password'")?.value;
    if (!v) return false;
    const [salt, hash] = v.split(':').map((x) => Buffer.from(x, 'hex'));
    return timingSafeEqual(scryptSync(password, salt, 32), hash);
  }

  /** Còn bị khoá bao lâu (mili giây), 0 là không khoá. */
  lockedFor(ip: string, now = Date.now()): number {
    const list = (this.fails.get(ip) ?? []).filter((t) => t > now - LOCK_MS);
    this.fails.set(ip, list);
    return list.length >= MAX_FAILS ? list[list.length - MAX_FAILS] + LOCK_MS - now : 0;
  }

  login(ip: string, password: string, now = Date.now()): string {
    const wait = this.lockedFor(ip, now);
    if (wait > 0) throw new InputError(`Sai quá nhiều lần, thử lại sau ${Math.ceil(wait / 60_000)} phút`);
    if (!this.check(password)) {
      this.fails.get(ip)!.push(now);
      const left = MAX_FAILS - this.fails.get(ip)!.length;
      throw new InputError(left > 0 ? `Sai mật khẩu (còn ${left} lần thử)` : 'Sai quá nhiều lần, thử lại sau 15 phút');
    }
    this.fails.delete(ip);
    const token = randomBytes(32).toString('base64url');
    this.db.run('DELETE FROM sessions WHERE expires_at < ?', now);
    this.db.run('INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)', sha(token), now, now + SESSION_MS);
    return token;
  }

  valid(token: string | undefined, now = Date.now()): boolean {
    return !!token && this.db.get('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?', sha(token), now) !== undefined;
  }

  logout(token: string | undefined): void {
    if (token) this.db.run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
  }

  /** Đổi mật khẩu: mọi phiên khác bị đăng xuất. */
  change(current: string, next: string, keep: string | undefined): void {
    if (this.hasPassword && !this.check(current)) throw new InputError('Mật khẩu hiện tại không đúng');
    this.store(next);
    this.db.run('DELETE FROM sessions WHERE token_hash <> ?', keep ? sha(keep) : '');
  }
}

/** Địa chỉ máy người dùng. Sau Caddy thì lấy từ X-Forwarded-For do Caddy đặt. */
export function clientIp(c: Context, behindProxy: boolean): string {
  if (behindProxy) {
    const xff = c.req.header('x-forwarded-for');
    if (xff) return xff.split(',').at(-1)!.trim();
  }
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? 'local';
}

const isLocalHost = (c: Context) => {
  const host = new URL(c.req.url).hostname;
  return host === '127.0.0.1' || host === 'localhost';
};

/**
 * Chặn API khi chưa đăng nhập. Chưa đặt mật khẩu thì chỉ mở được từ chính máy này (chạy thử trên máy).
 */
export function guard(auth: Auth): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.path.startsWith('/api/auth/')) return next();
    if (auth.hasPassword) return auth.valid(getCookie(c, COOKIE)) ? next() : c.json({ error: 'Cần đăng nhập', login: true }, 401);
    return isLocalHost(c) ? next() : c.json({ error: 'Chưa đặt mật khẩu nên chỉ mở được từ máy chạy tool' }, 403);
  };
}

export function authApi(auth: Auth, behindProxy: boolean): Hono {
  const app = new Hono();
  app.onError((e, c) => (e instanceof InputError ? c.json({ error: e.message }, 400) : (console.error(e), c.json({ error: 'Máy chủ gặp lỗi' }, 500))));
  const secure = (c: Context) => c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:';
  const read = async (c: Context) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;

  app.get('/me', (c) => {
    const has = auth.hasPassword;
    return c.json({ hasPassword: has, loggedIn: has ? auth.valid(getCookie(c, COOKIE)) : isLocalHost(c), local: isLocalHost(c) });
  });
  app.post('/login', async (c) => {
    const b = await read(c);
    if (typeof b.password !== 'string' || !b.password) throw new InputError('Nhập mật khẩu');
    const token = auth.login(clientIp(c, behindProxy), b.password);
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', secure: secure(c), path: '/', maxAge: SESSION_MS / 1000 });
    return c.json({ ok: true });
  });
  app.post('/logout', (c) => {
    auth.logout(getCookie(c, COOKIE));
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true });
  });
  app.post('/password', async (c) => {
    const token = getCookie(c, COOKIE);
    // Đã có mật khẩu thì phải đang đăng nhập; chưa có thì chỉ đặt được từ chính máy chạy tool.
    if (auth.hasPassword ? !auth.valid(token) : !isLocalHost(c)) return c.json({ error: 'Cần đăng nhập' }, 401);
    const b = await read(c);
    if (typeof b.next !== 'string') throw new InputError('Nhập mật khẩu mới');
    auth.change(typeof b.current === 'string' ? b.current : '', b.next, token);
    if (!auth.valid(token)) {
      // Vừa đặt mật khẩu lần đầu: đăng nhập luôn.
      setCookie(c, COOKIE, auth.login(clientIp(c, behindProxy), b.next), { httpOnly: true, sameSite: 'Lax', secure: secure(c), path: '/', maxAge: SESSION_MS / 1000 });
    }
    return c.json({ ok: true });
  });
  return app;
}
