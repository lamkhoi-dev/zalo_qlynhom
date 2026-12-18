// Nối một nick Zalo: quét QR, giữ kết nối, đọc tin của các nhóm được chọn rồi đưa vào bộ xử lý.
// CHỈ ĐỌC: file này không gọi hàm nào gửi tin, gỡ tin hay thay đổi nhóm. Việc gửi và gỡ nằm riêng ở sender.ts.

import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { GroupEventType, LoginQRCallbackEventType, ThreadType, Zalo } from 'zca-js';
import type { API, Credentials, GroupInfo, LoginQRCallbackEvent, TGroupMessage } from 'zca-js';
import { DAY_MS } from '../core/day.ts';
import type { Engine, Sender } from '../engine.ts';
import { InputError } from '../settings.ts';
import { toIncoming, toRecall } from './map.ts';

export type ZaloState = 'off' | 'qr' | 'scanned' | 'connecting' | 'online' | 'retrying' | 'elsewhere' | 'expired';
export interface ZaloStatus {
  state: ZaloState;
  /** Ảnh mã QR dạng data URL. */
  qr: string | null;
  me: { uid: string; name: string; avatar: string } | null;
  error: string | null;
  lastMessageAt: number | null;
  groups: { id: number; ready: boolean; warning: string | null }[];
}
export interface ZaloGroup {
  externalId: string;
  name: string;
  avatar: string;
  members: number;
  admin: boolean;
}
interface Watched {
  id: number;
  externalId: string;
  name: string;
  watchFrom: number;
}

/** Hai cách mở phiên. Tách ra để test thay bằng bản giả. */
export interface Opener {
  qr(onEvent: (e: LoginQRCallbackEvent) => void): Promise<API>;
  resume(c: Credentials): Promise<API>;
}
const zca = (): Zalo => new Zalo({ selfListen: true, checkUpdate: false, logging: false });
const realOpener: Opener = {
  qr: (onEvent) => zca().loginQR(undefined, onEvent),
  resume: (c) => zca().login(c),
};

const RETRY_MS = [5_000, 15_000, 30_000, 60_000, 120_000];
const SWEEP_MS = 5 * 60_000;
const MAX_PAGES = 40; // 50 tin mỗi trang
const MAX_GROUPS = 10;
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** zca-js báo lỗi này khi Zalo không nhận cookie nữa; lỗi mạng thì mang tên khác. */
const isAuthError = (e: unknown): boolean => /Đăng nhập thất bại|Khởi tạo ngữ cảnh|Missing required params/.test(errorText(e));

export class ZaloConnector {
  private readonly engine: Engine;
  private readonly file: string;
  private readonly open: Opener;
  private readonly pause: number;

  private status: Omit<ZaloStatus, 'groups'> = { state: 'off', qr: null, me: null, error: null, lastMessageAt: null };
  private api: API | null = null;
  /** Tăng lên mỗi lần đổi ý (huỷ, đăng xuất, nối lại): việc của lượt cũ về muộn thì bỏ. */
  private run = 0;
  private abortQr: (() => void) | null = null;
  private watched = new Map<string, Watched>();
  private ready = new Set<number>();
  private warnings = new Map<number, string>();
  private listed: ZaloGroup[] | null = null;
  /** Mọi việc đụng tới sổ chạy lần lượt theo hàng này, nên tin lấy bù luôn vào trước tin mới. */
  private queue: Promise<void> = Promise.resolve();
  private attempt = 0;
  private authFails = 0;
  private connectedAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private seen = new Map<string, number>();
  private seenTimer: ReturnType<typeof setInterval> | null = null;

  /** Bật nhật ký đếm tin theo hội thoại (để soát nhóm không thấy tin). */
  startTrace(): void {
    this.seenTimer ??= setInterval(() => {
      if (this.seen.size === 0) return console.log('Zalo: 1 phút qua không nhận tin nào');
      console.log(`Zalo: 1 phút qua nhận: ${[...this.seen].map(([k, n]) => `${k}: ${n}`).join(' · ')}`);
      this.seen.clear();
    }, 60_000);
  }

  constructor(engine: Engine, file: string, open: Opener = realOpener, pause = 300) {
    this.engine = engine;
    this.file = file;
    this.open = open;
    this.pause = pause;
    this.loadWatched();
  }

  // --- Trạng thái -----------------------------------------------------------

  snapshot(): ZaloStatus {
    return { ...this.status, groups: [...this.watched.values()].map((g) => ({ id: g.id, ready: this.ready.has(g.id), warning: this.warnings.get(g.id) ?? null })) };
  }

  /** Nhóm đã đọc đủ tin tới hiện tại chưa. */
  isReady(groupId: number): boolean {
    return this.ready.has(groupId);
  }

  private set(patch: Partial<Omit<ZaloStatus, 'groups'>>): void {
    this.status = { ...this.status, ...patch };
    this.engine.emit('change');
  }

  private enqueue(fn: () => Promise<void> | void): Promise<void> {
    const run = this.run;
    this.queue = this.queue.then(async () => {
      if (run !== this.run) return;
      try {
        await fn();
      } catch (e) {
        console.error('Zalo: xử lý lỗi:', errorText(e));
      }
    });
    return this.queue;
  }

  /** Chờ làm xong mọi việc đang xếp hàng (dùng trong test). */
  idle(): Promise<void> {
    return this.queue;
  }

  // --- Đăng nhập ------------------------------------------------------------

  /** Mở lại phiên đã lưu khi khởi động. */
  async resume(): Promise<void> {
    if (!existsSync(this.file)) return;
    const run = this.reset('connecting');
    try {
      await this.attach(await this.open.resume(this.readSession()), run);
    } catch (e) {
      if (run === this.run) this.connectFailed(e);
    }
  }

  startQr(): void {
    if (this.api || this.retryTimer) throw new InputError('Đang nối một nick rồi, hãy đăng xuất nick đó trước');
    const run = this.reset('qr');
    this.set({ me: null });
    void this.qrFlow(run);
  }

  private async qrFlow(run: number): Promise<void> {
    const end = (error: string) => {
      if (run !== this.run) return;
      this.run++;
      this.abortQr = null;
      this.set({ state: 'off', qr: null, error });
    };
    try {
      const api = await this.open.qr((e) => {
        if (run !== this.run) return void e.actions?.abort();
        switch (e.type) {
          case LoginQRCallbackEventType.QRCodeGenerated:
            this.abortQr = () => void e.actions.abort();
            return this.set({ qr: `data:image/png;base64,${e.data.image}` });
          case LoginQRCallbackEventType.QRCodeScanned:
            return this.set({ state: 'scanned', qr: null, me: { uid: '', name: e.data.display_name, avatar: e.data.avatar } });
          case LoginQRCallbackEventType.QRCodeExpired:
            return end('Mã QR đã hết hạn, hãy lấy mã mới');
          case LoginQRCallbackEventType.QRCodeDeclined:
            return end('Điện thoại đã từ chối đăng nhập');
        }
      });
      this.abortQr = null;
      await this.attach(api, run);
    } catch (e) {
      if (run === this.run) console.error('Zalo: đăng nhập QR lỗi:', errorText(e));
      end('Không đăng nhập được Zalo, hãy lấy mã mới và thử lại');
    }
  }

  cancelQr(): void {
    if (this.status.state !== 'qr' && this.status.state !== 'scanned') return;
    const abort = this.abortQr;
    this.reset('off');
    this.set({ me: null });
    abort?.();
  }

  /** Người dùng bấm Nối lại (sau khi bị Zalo Web chiếm phiên, hoặc không muốn chờ). */
  async reconnect(): Promise<void> {
    if (!existsSync(this.file)) throw new InputError('Chưa có nick nào, hãy quét mã QR');
    if (this.status.state === 'online') return;
    this.attempt = this.authFails = 0;
    await this.resume();
  }

  async logout(): Promise<void> {
    const api = this.api;
    this.reset('off');
    this.set({ me: null, lastMessageAt: null });
    rmSync(this.file, { force: true });
    this.listed = null;
    // Báo Zalo huỷ phiên này. Không được cũng không sao, phiên trên máy đã xoá.
    await api?.logout().catch((e: unknown) => console.error('Zalo: huỷ phiên phía Zalo không được:', errorText(e)));
  }

  /** Tắt máy chủ: ngắt kết nối, giữ phiên cho lần sau. */
  stop(): void {
    if (this.seenTimer) clearInterval(this.seenTimer);
    this.seenTimer = null;
    this.reset('off');
  }

  private reset(state: ZaloState): number {
    const api = this.api;
    this.api = null;
    this.run++;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.retryTimer = this.sweepTimer = null;
    this.ready.clear();
    this.abortQr = null;
    api?.listener.stop();
    this.set({ state, qr: null, error: null });
    return this.run;
  }

  private readSession(): Credentials {
    return JSON.parse(readFileSync(this.file, 'utf8')) as Credentials;
  }

  /** Phiên đăng nhập có giá trị như mật khẩu: chỉ chủ máy đọc được file. */
  private saveSession(api: API): void {
    const ctx = api.getContext();
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ imei: ctx.imei, userAgent: ctx.userAgent, cookie: ctx.cookie.toJSON()?.cookies ?? [] }), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }

  // --- Kết nối --------------------------------------------------------------

  private async attach(api: API, run: number): Promise<void> {
    if (run !== this.run) return void api.listener.stop();
    this.api = api;
    this.saveSession(api);
    const uid = api.getOwnId();
    this.set({ state: 'connecting', qr: null, me: { uid, name: this.status.me?.name ?? '', avatar: this.status.me?.avatar ?? '' } });
    const profile = await api.fetchAccountInfo().then((r) => r.profile, () => null);
    if (run !== this.run) return;
    if (profile) this.set({ me: { uid, name: profile.displayName || profile.zaloName, avatar: profile.avatar } });

    const on = api.listener;
    const live = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
      if (run === this.run) fn(...a);
    };
    on.on('connected', live(() => {
      this.connectedAt = Date.now();
      this.authFails = 0;
      this.set({ state: 'online', error: null });
      for (const g of this.watched.values()) void this.enqueue(() => this.prepare(g));
    }));
    on.on('cipher_key', live(() => {
      // Cách lấy bù thứ hai của Zalo, phòng khi dịch vụ lịch sử không trả tin.
      const last = this.engine.db.get<{ id: string }>("SELECT x.msg_id AS id FROM messages x JOIN groups g ON g.id = x.group_id AND g.source = 'zalo' AND g.watched = 1 ORDER BY x.ts DESC LIMIT 1")?.id;
      on.requestOldMessages(ThreadType.Group, last ?? null);
    }));
    on.on('old_messages', live((list, type) => {
      if (type !== ThreadType.Group) return;
      const sorted = list.map((m) => m.data as TGroupMessage).sort(byTime);
      void this.enqueue(() => {
        for (const m of sorted) this.take(m);
      });
    }));
    on.on('message', live((m) => {
      // Nhật ký soát: đếm tin Zalo đẩy về theo từng hội thoại, in mỗi phút.
      const key = `${m.type === ThreadType.Group ? 'nhóm' : 'riêng'} ${m.threadId}${this.watched.has(m.threadId) ? ' (đang canh)' : ''} [${(m.data as { msgType?: string }).msgType ?? '?'}]`;
      this.seen.set(key, (this.seen.get(key) ?? 0) + 1);
      if (m.type !== ThreadType.Group || !this.watched.has(m.threadId)) return;
      void this.enqueue(() => {
        this.take(m.data);
        this.status.lastMessageAt = Date.now();
      });
    }));
    on.on('undo', live((u) => {
      if (u.isGroup) void this.enqueue(() => this.takeRecall(u.threadId, u.data.content, Number(u.data.ts)));
    }));
    on.on('group_event', live((e) => {
      const g = this.watched.get(e.threadId);
      const changes: string[] = [GroupEventType.JOIN, GroupEventType.LEAVE, GroupEventType.REMOVE_MEMBER, GroupEventType.BLOCK_MEMBER, GroupEventType.ADD_ADMIN, GroupEventType.REMOVE_ADMIN, GroupEventType.UPDATE];
      if (g && changes.includes(e.type)) void this.enqueue(() => this.syncMembers(g));
    }));
    on.on('error', live((e) => console.error('Zalo: lỗi kết nối:', errorText(e))));
    on.on('closed', live((code) => this.closed(Number(code))));
    on.start();

    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = setInterval(() => this.sweep(), SWEEP_MS);
  }

  private closed(code: number): void {
    this.ready.clear();
    if (code === 3000 || code === 3003) {
      // Không tự nối lại: nối lại sẽ đá ngược Zalo Web mà người dùng đang mở.
      this.reset('elsewhere');
      this.set({ error: code === 3000 ? 'Nick này vừa được mở ở Zalo Web nơi khác nên tool bị ngắt. Đóng Zalo Web ở đó rồi bấm Nối lại.' : 'Zalo đã ngắt nick này. Mở Zalo trên điện thoại kiểm tra nick rồi bấm Nối lại.' });
      return;
    }
    console.error(`Zalo: mất kết nối (mã ${code})`);
    if (Date.now() - this.connectedAt > 60_000) this.attempt = 0;
    this.scheduleRetry();
  }

  private connectFailed(e: unknown): void {
    console.error('Zalo: nối lại không được:', errorText(e));
    if (isAuthError(e) && ++this.authFails >= 3) {
      this.reset('expired');
      this.set({ error: 'Phiên Zalo đã hết hạn, hãy quét lại mã QR.' });
      return;
    }
    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    const wait = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)];
    this.attempt++;
    const run = this.run;
    this.set({ state: 'retrying', error: 'Mất kết nối Zalo, đang tự nối lại. Tin trong lúc này sẽ được lấy bù.' });
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (run !== this.run) return;
      // Vài lần đầu mở lại đường truyền cũ; vẫn hỏng thì đăng nhập lại bằng phiên đã lưu.
      if (this.api && this.attempt <= 3) this.api.listener.start();
      else void this.resume();
    }, wait);
  }

  // --- Nhóm -----------------------------------------------------------------

  private loadWatched(): void {
    const rows = this.engine.db.all<Watched>("SELECT id, external_id AS externalId, name, watch_from AS watchFrom FROM groups WHERE source = 'zalo' AND watched = 1");
    this.watched = new Map(rows.map((g) => [g.externalId, g]));
  }

  private online(): API {
    if (!this.api || this.status.state !== 'online') throw new InputError('Chưa nối Zalo');
    return this.api;
  }

  /** Cho bộ gửi: API khi đang online, không thì null. */
  liveApi(): API | null {
    return this.api && this.status.state === 'online' ? this.api : null;
  }

  async listGroups(refresh = false): Promise<(ZaloGroup & { watched: boolean })[]> {
    const api = this.online();
    if (!this.listed || refresh) {
      const ids = Object.keys((await api.getAllGroups()).gridVerMap);
      const out: ZaloGroup[] = [];
      for (let i = 0; i < ids.length; i += 50) {
        if (i > 0) await this.sleep();
        const { gridInfoMap } = await api.getGroupInfo(ids.slice(i, i + 50));
        for (const [externalId, g] of Object.entries(gridInfoMap)) {
          out.push({ externalId, name: g.name || 'Nhóm chưa đặt tên', avatar: g.avt, members: g.totalMember, admin: admins(g).has(api.getOwnId()) });
          this.engine.db.run("UPDATE groups SET bot_admin = ? WHERE source = 'zalo' AND external_id = ?", admins(g).has(api.getOwnId()) ? 1 : 0, externalId);
        }
      }
      this.listed = out.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    }
    return this.listed.map((g) => ({ ...g, watched: this.watched.has(g.externalId) }));
  }

  /** Chọn lại danh sách nhóm cần canh. Nhóm bỏ chọn thì ngừng đọc, dữ liệu cũ vẫn giữ. */
  setWatched(externalIds: string[]): void {
    this.online();
    const ids = [...new Set(externalIds)];
    if (ids.length > MAX_GROUPS) throw new InputError(`Chọn tối đa ${MAX_GROUPS} nhóm`);
    const known = new Map((this.listed ?? []).map((g) => [g.externalId, g]));
    const { db } = this.engine;
    const before = new Set(this.watched.keys());
    db.tx(() => {
      db.run("UPDATE groups SET watched = 0 WHERE source = 'zalo'");
      for (const ext of ids) {
        const name = known.get(ext)?.name ?? this.watched.get(ext)?.name;
        if (name === undefined) throw new InputError('Nhóm không có trong danh sách, hãy tải lại');
        const id = this.engine.upsertGroup('zalo', ext, name);
        // Lần đầu canh thì lấy lại đủ tin 24 giờ qua (tool chạy 24/24, giờ chốt chỉ là lúc gửi báo và sang ngày mới).
        const now = Date.now();
        db.run(
          'UPDATE groups SET watched = 1, selected_at = CASE WHEN watch_from = 0 THEN ? ELSE selected_at END, watch_from = CASE WHEN watch_from = 0 THEN ? ELSE watch_from END WHERE id = ?',
          now, now - DAY_MS, id,
        );
      }
    });
    this.loadWatched();
    const keep = new Set([...this.watched.values()].map((g) => g.id));
    for (const id of [...this.ready]) if (!keep.has(id)) this.ready.delete(id);
    for (const g of this.watched.values()) if (!before.has(g.externalId)) void this.enqueue(() => this.prepare(g));
    this.engine.emit('change');
  }

  /** Trước khi nhận tin mới: lấy danh sách thành viên rồi lấy bù tin cũ. */
  private async prepare(g: Watched): Promise<void> {
    if (!this.watched.has(g.externalId)) return;
    this.warnings.delete(g.id);
    try {
      await this.syncMembers(g);
    } catch (e) {
      console.error('Zalo: không tải được thành viên:', errorText(e));
      this.warnings.set(g.id, 'Chưa tải được danh sách thành viên, tên sẽ hiện dần theo tin nhắn.');
    }
    const run = this.run;
    await this.catchUp(g);
    if (run !== this.run || this.status.state !== 'online') return;
    this.ready.add(g.id);
    this.engine.emit('change');
  }

  private async syncMembers(g: Watched): Promise<void> {
    const api = this.online();
    const nick = api.getOwnId();
    const info = (await api.getGroupInfo(g.externalId)).gridInfoMap[g.externalId];
    if (!info) throw new Error('nick không còn trong nhóm');
    if (info.name) this.engine.upsertGroup('zalo', g.externalId, info.name);
    const uids = [...new Set([...(info.memVerList ?? []).map((v) => String(v).split('_')[0]), ...(info.currentMems ?? []).map((m) => m.id)])].filter(Boolean);
    const isAdmin = admins(info);
    this.engine.db.run('UPDATE groups SET bot_admin = ? WHERE id = ?', isAdmin.has(nick) ? 1 : 0, g.id);
    // Người lạ với nick này, và người quen mà chưa có mã chung (dữ liệu cũ): hỏi thêm mã chung để đổi nick bot vẫn nhận ra.
    const unknown = uids.filter((u) => !this.knows(nick, u));
    const noGlobal = uids.filter((u) => this.knows(nick, u) && this.engine.db.get('SELECT 1 FROM member_uids u JOIN members m ON m.id = u.member_id WHERE u.nick = ? AND u.uid = ? AND m.global_id IS NULL', nick, u));
    const fresh = await this.profiles(unknown);
    const global = await this.globalIds([...unknown, ...noGlobal]);
    this.engine.syncMembers(
      g.id, nick,
      uids.map((uid) => ({ ...(fresh.get(uid) ?? { uid, name: '' }), globalId: global.get(uid), admin: isAdmin.has(uid) })),
      uids.length >= info.totalMember, Date.now(),
    );
  }

  /** Mã chung từng người (getUserInfo). Lỗi thì bỏ qua: chỉ mất khả năng nhận ra người cũ khi đổi nick. */
  private async globalIds(uids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    try {
      for (let i = 0; i < uids.length; i += 50) {
        if (i > 0) await this.sleep();
        const batch = uids.slice(i, i + 50);
        const { changed_profiles: p = {} } = await this.online().getUserInfo(batch);
        const got = batch.map((u) => [u, (p[u] ?? p[`${u}_0`])?.globalId] as const).filter((x): x is readonly [string, string] => typeof x[1] === 'string' && x[1] !== '');
        // Phòng trường hợp Zalo trả cùng một mã cho nhiều người như ở danh sách thành viên: không tin cả lô.
        if (new Set(got.map(([, gid]) => gid)).size !== got.length) continue;
        for (const [u, gid] of got) out.set(u, gid);
      }
    } catch (e) {
      console.error('Zalo: không lấy được mã chung:', errorText(e));
    }
    return out;
  }

  private knows(nick: string, uid: string): boolean {
    return this.engine.db.get('SELECT 1 FROM member_uids WHERE nick = ? AND uid = ?', nick, uid) !== undefined;
  }

  private async profiles(uids: string[]): Promise<Map<string, Sender>> {
    const out = new Map<string, Sender>();
    for (let i = 0; i < uids.length; i += 50) {
      if (i > 0) await this.sleep();
      const { profiles } = await this.online().getGroupMembersInfo(uids.slice(i, i + 50));
      for (const [key, p] of Object.entries(profiles)) {
        const uid = key.split('_')[0];
        out.set(uid, { uid, name: p.displayName || p.zaloName });
      }
    }
    return out;
  }

  // --- Tin ------------------------------------------------------------------

  /** Trả về true nếu là tin mới. */
  private take(m: TGroupMessage, fromHistory = false): boolean {
    const g = this.watched.get(m.idTo);
    const api = this.api;
    if (!g || !api) return false;
    const recalled = toRecall(m.content);
    if (recalled) {
      this.takeRecall(m.idTo, m.content, Number(m.ts));
      return false;
    }
    const nick = api.getOwnId();
    const msg = toIncoming(m, { groupId: g.id, ownId: nick, watchFrom: g.watchFrom, fromHistory, knows: (uid) => this.knows(nick, uid) });
    if (!msg || (msg.sender.uid === nick && this.engine.isBotEcho(g.id, msg.text, msg.ts))) return false;
    return this.engine.ingest(msg) !== null;
  }

  private takeRecall(threadId: string, content: unknown, ts: number): void {
    const g = this.watched.get(threadId);
    const ref = toRecall(content);
    if (g && ref) this.engine.recall(g.id, ref, Number.isFinite(ts) ? ts : Date.now());
  }

  /** Lấy tin từ lần đọc gần nhất tới giờ, đưa vào theo đúng thứ tự thời gian. Trả về số tin bị sót quá một phút. */
  private async catchUp(g: Watched): Promise<number> {
    const api = this.online();
    const last = this.engine.db.get<{ t: number | null }>('SELECT MAX(ts) AS t FROM messages WHERE group_id = ?', g.id)?.t ?? 0;
    const now = Date.now();
    const since = Math.max(g.watchFrom, last - 10 * 60_000, now - 7 * DAY_MS);
    const got: TGroupMessage[] = [];
    let complete = false;
    let pages = 0;
    let failure = '';
    try {
      let cursor: string | undefined;
      let isOld = 0;
      for (let page = 0; page < MAX_PAGES && !complete; page++) {
        if (page > 0) await this.sleep();
        const r = await api.getCloudMessage(g.externalId, cursor, { isOld });
        pages++;
        const list = r.groupMsgs.map((m) => m.data);
        got.push(...list);
        complete = !r.hasMore || r.lastMsgId === cursor || (list.length === 0 && Boolean(r.isFiltered)) || list.some((m) => Number(m.ts) < since);
        cursor = r.lastMsgId;
        isOld = r.isOld;
      }
      if (!complete) this.warnings.set(g.id, 'Nhóm có quá nhiều tin cũ nên chưa lấy bù hết, điểm những ngày trước có thể thiếu.');
    } catch (e) {
      failure = `lỗi ${String((e as { code?: unknown }).code ?? '')} ${errorText(e)}`;
      if ((e as { code?: unknown }).code !== -69) {
        console.error('Zalo: không lấy được tin cũ:', errorText(e));
        const at = (t: number) => new Date(t).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
        this.warnings.set(g.id, `Không lấy được tin cũ. Tin từ ${at(last || g.watchFrom)} đến ${at(now)} có thể bị thiếu.`);
      }
    }
    let missed = 0;
    let added = 0;
    const kept = got.filter((x) => Number(x.ts) >= since);
    for (const m of kept.sort(byTime)) {
      const fresh = this.take(m, true);
      if (fresh) added++;
      if (fresh && Number(m.ts) < now - 60_000) missed++;
    }
    // Nhật ký để soát khi một nhóm không thấy tin: Zalo trả bao nhiêu, loại gì, giữ được bao nhiêu.
    const kinds = [...new Set(kept.map((m) => m.msgType))].join(',');
    console.log(`Zalo: lấy bù "${g.name}": ${pages} trang, Zalo trả ${got.length} tin, trong khoảng cần lấy ${kept.length} (${kinds || 'không có'}), ghi mới ${added}${failure ? `, ${failure}` : ''}`);
    return missed;
  }

  /** Soát định kỳ: máy vừa ngủ dậy hoặc đường truyền chết ngầm thì vẫn lấy lại được tin, rồi mở đường truyền mới. */
  private sweep(): void {
    if (!this.api || this.status.state !== 'online' || Date.now() - this.connectedAt < SWEEP_MS) return;
    this.saveSession(this.api); // Zalo đổi cookie dần theo thời gian
    void this.enqueue(async () => {
      let missed = 0;
      for (const g of this.watched.values()) missed += await this.catchUp(g);
      if (missed > 0) {
        console.error(`Zalo: soát thấy ${missed} tin bị sót, mở lại đường truyền`);
        this.api?.listener.stop();
      }
    });
  }

  private sleep(): Promise<void> {
    return new Promise((r) => setTimeout(r, this.pause));
  }
}

/** Trùng mili giây thì theo mã tin, vì mã tin Zalo tăng dần. */
const byTime = (a: TGroupMessage, b: TGroupMessage): number => Number(a.ts) - Number(b.ts) || Number(a.msgId) - Number(b.msgId);
const admins = (g: GroupInfo): Set<string> => new Set([g.creatorId, ...(g.adminIds ?? [])]);
