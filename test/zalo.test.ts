import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { API, LoginQRCallbackEvent } from 'zca-js';
import { Db } from '../server/db.ts';
import { Engine } from '../server/engine.ts';
import { ZaloConnector } from '../server/zalo/connector.ts';
import { textOf, toIncoming } from '../server/zalo/map.ts';
import { Sender } from '../server/zalo/sender.ts';
import { saveSettings } from '../server/settings.ts';

const BOT = '9000';
const NOW = Date.parse('2026-12-14T10:00:00+07:00');
const at = (hhmm: string, day = '2026-12-14') => Date.parse(`${day}T${hhmm}:00+07:00`);
const G = 'g-1';

let seq = 0;
/** Một tin nhóm đúng dạng Zalo gửi về. */
function raw(uid: string, name: string, content: unknown, o: { ts?: number; quote?: any; group?: string; msgType?: string } = {}): any {
  const n = ++seq;
  return {
    msgId: `${5000 + n}`, cliMsgId: `${7000 + n}`, msgType: o.msgType ?? 'webchat', uidFrom: uid, idTo: o.group ?? G, dName: name, ts: String(o.ts ?? Date.now()), content, mentions: undefined,
    quote: o.quote ? { ownerId: o.quote.uidFrom, cliMsgId: Number(o.quote.cliMsgId), globalMsgId: Number(o.quote.msgId), ts: Number(o.quote.ts), msg: String(o.quote.content), fromD: o.quote.dName, cliMsgType: 1, attach: '', ttl: 0 } : undefined,
  };
}

class FakeListener extends EventEmitter {
  starts = 0;
  start() {
    this.starts++;
    queueMicrotask(() => this.emit('connected'));
  }
  stop() {
    queueMicrotask(() => this.emit('closed', 1000, ''));
  }
  requestOldMessages() {}
}
class FakeZalo {
  listener = new FakeListener();
  history: any[] = [];
  historyError: Error | null = null;
  calls: string[] = [];
  sent: { text: string; to: string; type: number; mentions: { pos: number; len: number; uid: string }[] }[] = [];
  deleted: { msgId: string; cliMsgId: string; uidFrom: string; threadId: string }[] = [];
  /** Lỗi cho lần gửi tới: `code` là Zalo từ chối, không có là rớt mạng. */
  sendError: (Error & { code?: number }) | null = null;
  adminIds: string[] = [];
  own = BOT;
  /** Mã chung getUserInfo trả về, giống nhau dù hỏi từ nick nào. */
  globals: Record<string, string> = { [BOT]: 'G-BOT', '1': 'G-PHONG', '2': 'G-MOC', '3': 'G-HM' };
  members: Record<string, string> = { [BOT]: 'Bot', '1': 'Phong', '2': 'Mộc', '3': 'HM' };
  api(): API {
    const me = this;
    const impl: Record<string, unknown> = {
      listener: this.listener,
      getOwnId: () => me.own,
      getContext: () => ({ imei: 'imei', userAgent: 'ua', cookie: { toJSON: () => ({ cookies: [{ key: 'zpsid', value: 'x' }] }) } }),
      fetchAccountInfo: async () => ({ profile: { displayName: 'Nick canh', avatar: '' } }),
      getAllGroups: async () => ({ gridVerMap: { [G]: '1', 'g-2': '1' } }),
      getGroupInfo: async (ids: string | string[]) => ({
        gridInfoMap: Object.fromEntries([ids].flat().map((id) => [id, { name: id === G ? 'Nội Bài 1-1' : 'Nhóm khác', avt: '', totalMember: Object.keys(me.members).length, creatorId: '1', adminIds: me.adminIds, memVerList: Object.keys(me.members).map((u) => `${u}_0`), currentMems: [] }])),
      }),
      getGroupMembersInfo: async (ids: string[]) => ({ profiles: Object.fromEntries(ids.filter((u) => me.members[u]).map((u) => [u, { displayName: me.members[u], zaloName: '', globalId: 'ZALO-TRA-CUNG-MOT-MA' }])) }),
      getCloudMessage: async () => {
        if (me.historyError) throw me.historyError;
        return { groupMsgs: [...me.history].reverse().map((data) => ({ data })), hasMore: 0, lastMsgId: '0', isOld: 0, isFiltered: 0 };
      },
      logout: async () => ({ status: true }),
      getUserInfo: async (ids: string | string[]) => ({
        unchanged_profiles: {}, phonebook_version: 0,
        changed_profiles: Object.fromEntries([ids].flat().filter((u) => me.globals[u]).map((u) => [`${u}_0`, { userId: u, globalId: me.globals[u], displayName: me.members[u] }])),
      }),
      sendMessage: async (c: { msg: string; mentions?: { pos: number; len: number; uid: string }[] }, to: string, type: number) => {
        const err = me.sendError;
        me.sendError = null;
        if (err) throw err;
        me.sent.push({ text: c.msg, to, type, mentions: c.mentions ?? [] });
        if (type === 1) me.say(BOT, c.msg, { group: to });
        return { message: { msgId: 1 }, attachment: [] };
      },
      deleteMessage: async (d: { data: { msgId: string; cliMsgId: string; uidFrom: string }; threadId: string }) => {
        me.deleted.push({ ...d.data, threadId: d.threadId });
        return { status: 0 };
      },
    };
    return new Proxy({}, {
      get: (_, k: string) => {
        if (k === 'then') return undefined;
        this.calls.push(k);
        if (!(k in impl)) throw new Error(`Gọi hàm ngoài dự kiến: ${k}`);
        return impl[k];
      },
    }) as API;
  }
  say(uid: string, content: string, o: Parameters<typeof raw>[3] = {}) {
    const m = raw(uid, this.members[uid] ?? `U${uid}`, content, o);
    this.listener.emit('message', { type: 1, threadId: m.idTo, data: m, isSelf: uid === BOT });
    return m;
  }
}

let dir: string;
let e: Engine;
let z: FakeZalo;
let con: ZaloConnector;
let resumed: number;
let qr: ((e: LoginQRCallbackEvent) => void) | null;
let finishQr: (api: API) => void;
const file = () => join(dir, 'zalo-session.json');
const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  await con.idle();
};
const gid = () => e.db.get<{ id: number }>("SELECT id FROM groups WHERE source = 'zalo' AND external_id = ?", G)!.id;
const net = (day = '2026-12-14') => Object.fromEntries(e.board(gid(), day).filter((r) => r.balance !== 0).map((r) => [r.name, r.balance / 100]));

beforeEach(() => {
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: NOW });
  mock.method(console, 'error', () => {});
  dir = mkdtempSync(join(tmpdir(), 'zalo-test-'));
  e = new Engine(new Db(':memory:'));
  z = new FakeZalo();
  seq = resumed = 0;
  qr = null;
  con = new ZaloConnector(e, file(), {
    qr: (cb) => {
      qr = cb;
      return new Promise((r) => (finishQr = r));
    },
    resume: async () => {
      resumed++;
      return z.api();
    },
  }, 0);
});
afterEach(() => {
  con.stop();
  mock.timers.reset();
  mock.restoreAll();
  rmSync(dir, { recursive: true, force: true });
});

async function connect(): Promise<void> {
  con.startQr();
  qr!({ type: 0, data: { code: 'c', image: 'AAAA', token: '', options: { enabledCheckOCR: false, enabledMultiLayer: false } }, actions: { saveToFile: async () => {}, retry: () => {}, abort: () => {} } });
  finishQr(z.api());
  await flush();
}
async function watch(...ids: string[]): Promise<void> {
  await con.listGroups();
  con.setWatched(ids);
  await flush();
}

test('quét QR: hiện mã, nối xong thì lưu phiên chỉ chủ máy đọc được', async () => {
  con.startQr();
  assert.equal(con.snapshot().state, 'qr');
  qr!({ type: 0, data: { code: 'c', image: 'AAAA', token: '', options: { enabledCheckOCR: false, enabledMultiLayer: false } }, actions: { saveToFile: async () => {}, retry: () => {}, abort: () => {} } });
  assert.equal(con.snapshot().qr, 'data:image/png;base64,AAAA');
  finishQr(z.api());
  await flush();
  assert.deepEqual([con.snapshot().state, con.snapshot().me?.name, con.snapshot().qr], ['online', 'Nick canh', null]);
  assert.equal(statSync(file()).mode & 0o777, 0o600);
  assert.throws(() => con.startQr(), /Đang nối/);
});

test('Zalo trả cùng một mã chung cho cả nhóm: vẫn tách đúng từng người', async () => {
  await connect();
  await watch(G);
  assert.deepEqual(e.board(gid(), '2026-12-14').map((r) => r.name).sort(), ['Bot', 'HM', 'Mộc', 'Phong']);
});

test('huỷ lúc đang chờ quét: lần đăng nhập về muộn không được dùng', async () => {
  con.startQr();
  con.cancelQr();
  finishQr(z.api());
  await flush();
  assert.equal(con.snapshot().state, 'off');
  assert.ok(!existsSync(file()));
});

test('tin thật trong nhóm được canh: tính điểm, chốt, thu hồi; nhóm khác bỏ qua', async () => {
  await connect();
  await watch(G);
  const trip = z.say('1', 'Tiễn luôn ấu triệu ck 200k sd 0.5');
  const ok1 = z.say('2', 'OkA', { quote: trip });
  const ok2 = z.say('3', 'ok', { quote: trip });
  z.say('1', 'Đón T2 300k 1đ', { group: 'g-2' });
  await flush();
  assert.deepEqual(net(), {}, 'chưa có "ok ib"');
  z.say('1', 'ok ib', { quote: ok1 });
  await flush();
  assert.deepEqual(net(), { Phong: 0.5, Mộc: -0.5 });
  z.say('1', 'ok ib', { quote: ok2 });
  await flush();
  assert.deepEqual(net(), { Phong: 0.5, HM: -0.5 });
  z.listener.emit('undo', { isGroup: true, threadId: G, data: { ts: String(Date.now()), content: { deleteMsg: 1, globalMsgId: Number(trip.msgId), cliMsgId: Number(trip.cliMsgId) } } });
  await flush();
  assert.deepEqual(net(), {});
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM trips')!.n, 1);
});

test('vừa chọn nhóm: lấy lại đủ 24 giờ qua, đúng thứ tự; ngày đã qua thì chốt lặng, không gửi tin báo', async () => {
  const deal = (h: string, day: string, text: string) => {
    const trip = raw('1', 'Phong', text, { ts: at(h, day) });
    const ok = raw('2', 'Mộc', 'ok a', { ts: at(h, day) + 60_000, quote: trip });
    return [trip, ok, raw('1', 'Phong', 'ok ib', { ts: at(h, day) + 120_000, quote: ok })];
  };
  z.history = [
    ...deal('09:00', '2026-12-13', 'Đón T2 300k 3đ'), // quá 24 giờ: bỏ
    ...deal('20:00', '2026-12-13', 'Đón T2 300k 2đ'), // ngày điểm 13/12 (trước giờ chốt 23:00), trong 24 giờ: tính
    ...deal('08:00', '2026-12-14', 'Đón T1 250k 1đ'),
  ];
  await connect();
  await watch(G);
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  assert.deepEqual(net('2026-12-13'), { Phong: 2, Mộc: -2 });
  assert.deepEqual(con.snapshot().groups, [{ id: gid(), ready: true, warning: null }]);
  assert.equal(e.db.get<{ role: string }>("SELECT gm.role FROM group_members gm JOIN members m ON m.id = gm.member_id WHERE m.name = 'Phong'")!.role, 'admin');
  assert.equal(e.closeDue(Date.now()), 1);
  assert.ok(e.db.get('SELECT 1 FROM closings WHERE group_id = ? AND day = ?', gid(), '2026-12-13'));
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM outbox')!.n, 0, 'ngày đã qua trước lúc chọn nhóm: không bắn tin báo');
  mock.timers.tick(14 * 3600_000); // tới 00:00 ngày 15: qua giờ chốt 23:00 ngày 14
  assert.equal(e.closeDue(Date.now()), 1);
  assert.deepEqual(e.db.all<{ name: string }>('SELECT m.name FROM outbox o JOIN members m ON m.id = o.member_id').map((r) => r.name), ['Mộc'], 'ngày đang canh thì báo người âm như thường');
});

test('rớt mạng: tự nối lại, lấy bù tin bị lỡ, không tính trùng', async () => {
  await connect();
  await watch(G);
  const trip = z.say('1', 'Đón T1 250k 1đ');
  await flush();
  z.listener.emit('closed', 1006, '');
  assert.equal(con.snapshot().state, 'retrying');
  assert.equal(con.isReady(gid()), false);
  const ok = raw('2', 'Mộc', 'ok a', { quote: trip });
  const ib = raw('1', 'Phong', 'ok ib', { quote: ok });
  z.history = [trip, ok, ib];
  mock.timers.tick(5_000);
  await flush();
  assert.equal(z.listener.starts, 2);
  assert.deepEqual([con.snapshot().state, con.isReady(gid())], ['online', true]);
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages')!.n, 3);
});

test('đang rớt mạng lúc tới giờ chốt: hoãn chốt tới khi lấy bù xong', async () => {
  await connect();
  await watch(G);
  const trip = z.say('1', 'Đón T1 250k 1đ');
  z.say('1', 'ok ib', { quote: z.say('2', 'ok', { quote: trip }) });
  await flush();
  z.listener.emit('closed', 1006, '');
  const ready = (id: number) => con.isReady(id);
  assert.equal(e.closeDue(at('23:05'), ready), 0);
  mock.timers.tick(5_000);
  await flush();
  assert.equal(e.closeDue(at('23:05'), ready), 1);
  assert.deepEqual(e.db.all<{ status: string }>('SELECT status FROM outbox').map((r) => r.status), ['held']);
});

test('nick mở ở Zalo Web nơi khác: dừng, không tự nối lại, bấm Nối lại thì chạy tiếp', async () => {
  await connect();
  z.listener.emit('closed', 3000, '');
  assert.equal(con.snapshot().state, 'elsewhere');
  mock.timers.tick(600_000);
  await flush();
  assert.deepEqual([z.listener.starts, resumed], [1, 0]);
  await con.reconnect();
  await flush();
  assert.deepEqual([con.snapshot().state, resumed], ['online', 1]);
});

test('không lấy được tin cũ: vẫn canh tiếp nhưng báo rõ khoảng có thể thiếu', async () => {
  z.historyError = new Error('hỏng');
  await connect();
  await watch(G);
  assert.match(con.snapshot().groups[0].warning!, /có thể bị thiếu/);
  z.say('1', 'Đón T1 250k 1đ');
  await flush();
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM trips')!.n, 1);
});

test('công tắc tổng tắt: từ cấm chỉ ghi "chưa gỡ", không gọi hàm gửi hay gỡ nào của Zalo', async () => {
  await connect();
  await watch(G);
  z.say('1', 'Đón T2 300k 1đ vcl');
  await flush();
  assert.equal(e.db.get<{ status: string }>('SELECT status FROM moderation')!.status, 'held');
  assert.equal(e.db.get<{ state: string }>('SELECT state FROM messages')!.state, 'ok');
  assert.deepEqual(z.calls.filter((c) => /send|delete|remove|add|change|kick|block/i.test(c)), []);
});

test('người rời nhóm: hết hiện ở danh sách, ngày còn điểm thì vẫn hiện', async () => {
  await connect();
  await watch(G);
  const trip = z.say('1', 'Đón T1 250k 1đ');
  z.say('1', 'ok ib', { quote: z.say('2', 'ok', { quote: trip }) });
  await flush();
  delete z.members['2'];
  delete z.members['3'];
  z.listener.emit('group_event', { type: 'leave', threadId: G });
  await flush();
  assert.deepEqual(e.board(gid(), '2026-12-14').map((r) => r.name).sort(), ['Bot', 'Mộc', 'Phong']);
  assert.deepEqual(e.board(gid(), '2026-12-15').map((r) => r.name).sort(), ['Bot', 'Phong']);
});

test('bỏ chọn nhóm: ngừng đọc, dữ liệu cũ còn; đăng xuất thì xoá phiên', async () => {
  await connect();
  await watch(G);
  z.say('1', 'Đón T1 250k 1đ');
  await flush();
  con.setWatched([]);
  z.say('1', 'Đón T2 250k 1đ');
  await flush();
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM trips')!.n, 1);
  assert.throws(() => con.setWatched(['la-hoac']), /không có trong danh sách/);
  await con.logout();
  assert.ok(!existsSync(file()));
  assert.equal(con.snapshot().state, 'off');
});

test('web chỉ hiện nhóm đang canh', async () => {
  const shown = () => e.db.all<{ name: string }>('SELECT name FROM shown_groups').map((r) => r.name);
  assert.deepEqual(shown(), []);
  await connect();
  await watch(G);
  assert.deepEqual(shown(), ['Nội Bài 1-1']);
  con.setWatched([]);
  assert.deepEqual(shown(), []);
});

test('lấy phần chữ của từng loại tin', () => {
  const t = (msgType: string, content: unknown) => textOf({ msgType, content } as any);
  assert.equal(t('webchat', ' ok a '), 'ok a');
  assert.equal(t('webchat', { title: 'Đón T2 300k 1đ', action: 'rtf' }), 'Đón T2 300k 1đ');
  assert.equal(t('chat.photo', { title: '', description: 'Tiễn 200k 0.5', href: 'x' }), 'Tiễn 200k 0.5');
  assert.equal(t('chat.photo', '{"title":"Tiễn 200k 0.5"}'), 'Tiễn 200k 0.5');
  assert.equal(t('chat.photo', { title: '', description: '' }), null);
  assert.equal(t('chat.sticker', { id: 1 }), null);
  assert.equal(t('chat.recommended', { title: 'Phong T2', action: 'recommened.user' }), null);
});

test('tin lịch sử trích dẫn người lạ thì không dựng lại tin gốc theo mã có thể sai', () => {
  const trip = raw('1', 'Phong', 'Đón T1 250k 1đ');
  const ok = raw('2', 'Mộc', 'ok', { quote: trip });
  const opt = { groupId: 1, ownId: BOT, watchFrom: 0, knows: () => false };
  assert.equal(toIncoming(ok, { ...opt, fromHistory: true })!.quote!.sender, undefined);
  assert.equal(toIncoming(ok, opt)!.quote!.sender!.uid, '1');
});

// --- Gửi tin và gỡ tin ---------------------------------------------------------

function sender(): Sender {
  return new Sender(e, { api: () => con.liveApi() }, () => 0);
}
/** Cho bộ gửi chạy hết việc, mỗi lần cách nhau đúng khoảng nghỉ. */
async function drain(s: Sender, max = 20): Promise<number> {
  let n = 0;
  for (let i = 0; i < max; i++) {
    mock.timers.tick(3000);
    if (!(await s.tick())) break;
    n++;
    await flush();
  }
  return n;
}
const outbox = () => e.db.all<{ kind: string; status: string; text: string }>('SELECT kind, status, text FROM outbox ORDER BY id');

test('G01–G03 công tắc bật: chốt xong nhắn riêng người âm và báo nhóm có @ đúng người', async () => {
  await connect();
  await watch(G);
  saveSettings(e.db, { liveActions: true, reportVia: 'both' });
  const trip = z.say('1', 'Đón T2 300k 1đ');
  z.say('1', 'ok ib', { quote: z.say('2', 'ok', { quote: trip }) });
  await flush();
  e.closeDay(gid(), '2026-12-14', Date.now());
  const s = sender();
  assert.equal(await drain(s), 2);
  assert.deepEqual(z.sent.map((m) => [m.to, m.type]), [['2', 0], [G, 1]]);
  assert.match(z.sent[0].text, /^Điểm ngày 14\/12 · Nội Bài 1-1\nMộc: -1 điểm/);
  const [m] = z.sent[1].mentions;
  assert.deepEqual([z.sent[1].text.slice(m.pos, m.pos + m.len), m.uid], ['@Mộc', '2']);
  assert.deepEqual(outbox().map((o) => o.status), ['sent', 'sent']);
  assert.equal(e.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE text LIKE 'Chốt điểm%'")!.n, 0, 'tin bot tự gửi không bị đọc lại');
});

test('G04 công tắc tắt: không gửi gì, tin giữ lại', async () => {
  await connect();
  await watch(G);
  const trip = z.say('1', 'Đón T2 300k 1đ');
  z.say('1', 'ok ib', { quote: z.say('2', 'ok', { quote: trip }) });
  await flush();
  e.closeDay(gid(), '2026-12-14', Date.now());
  assert.equal(await drain(sender()), 0);
  assert.deepEqual(outbox().map((o) => o.status), ['held']);
  assert.deepEqual(z.calls.filter((c) => /send|delete/.test(c)), []);
});

test('G05–G06 rớt mạng thì thử lại sau 1 phút; Zalo từ chối nhắn riêng thì báo vào nhóm', async () => {
  await connect();
  await watch(G);
  saveSettings(e.db, { liveActions: true });
  const trip = z.say('1', 'Đón T2 300k 1đ');
  z.say('1', 'ok ib', { quote: z.say('2', 'ok', { quote: trip }) });
  await flush();
  e.closeDay(gid(), '2026-12-14', Date.now());
  const s = sender();
  z.sendError = new Error('socket hang up');
  await drain(s);
  assert.deepEqual(outbox().map((o) => o.status), ['queued'], 'chờ thử lại');
  mock.timers.tick(60_000);
  z.sendError = Object.assign(new Error('Không thể gửi tin cho người lạ'), { code: 114 });
  await drain(s);
  assert.deepEqual(outbox().map((o) => [o.kind, o.status]), [['report', 'failed'], ['fallback', 'sent']]);
  assert.equal(z.sent[0].to, G);
  assert.match(z.sent[0].text, /^@Mộc Điểm ngày 14\/12: -1 điểm\n/);
  assert.equal(z.sent[0].mentions[0].uid, '2');
});

test('G07 máy tắt giữa lúc gửi: đánh dấu không rõ, không tự gửi lại', async () => {
  const g = e.upsertGroup('zalo', G, 'Nội Bài 1-1');
  e.enqueueOutbox({ groupId: g, memberId: null, text: 'x', kind: 'group', at: Date.now(), status: 'sending' });
  sender();
  assert.deepEqual(outbox().map((o) => o.status), ['unknown']);
});

test('G08 gửi đều tay: tối đa 15 việc mỗi phút', async () => {
  await connect();
  await watch(G);
  saveSettings(e.db, { liveActions: true });
  for (let i = 0; i < 20; i++) e.enqueueOutbox({ groupId: gid(), memberId: null, text: `tin ${i}`, kind: 'test', at: Date.now() });
  const s = sender();
  let n = 0;
  for (let i = 0; i < 20; i++) {
    mock.timers.tick(3000);
    if (await s.tick()) n++;
  }
  assert.equal(n, 15, '60 giây, cách nhau 3 giây, nhưng chỉ 15 tin');
});

test('X01–X04 gỡ tin bậy: cần bot là phó nhóm, không gỡ tin trưởng/phó nhóm, tin vẫn được tính trước khi gỡ', async () => {
  z.adminIds = [BOT];
  await connect();
  await watch(G);
  saveSettings(e.db, { liveActions: true, removeNotice: true });
  const trip = z.say('2', 'Đón T2 300k 1đ vcl');
  z.say('1', 'đm', { ts: Date.now() + 1 });
  await flush();
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM trips')!.n, 1, 'lịch có chữ bậy vẫn là lịch');
  const s = sender();
  await drain(s);
  assert.deepEqual(z.deleted, [{ msgId: trip.msgId, cliMsgId: trip.cliMsgId, uidFrom: '2', threadId: G }]);
  assert.deepEqual(e.db.all<{ status: string; error: string | null }>('SELECT status, error FROM moderation ORDER BY message_id').map((m) => [m.status, m.error]), [['removed', null], ['skipped', 'Tin của trưởng/phó nhóm']]);
  assert.match(z.sent[0].text, /^@Mộc tin nhắn có từ không phù hợp đã được gỡ/);
  // Zalo báo lại việc gỡ như một lần thu hồi: không được huỷ lịch.
  z.listener.emit('undo', { threadId: G, isGroup: true, data: { content: { deleteMsg: 1, globalMsgId: trip.msgId, cliMsgId: trip.cliMsgId } } });
  await flush();
  assert.equal(e.db.get<{ status: string }>('SELECT status FROM trips')!.status, 'open');
});

test('X05 bot không phải phó nhóm: báo rõ lý do, không gọi gỡ', async () => {
  await connect();
  await watch(G);
  saveSettings(e.db, { liveActions: true });
  z.say('2', 'vcl');
  await flush();
  await drain(sender());
  assert.deepEqual(z.deleted, []);
  assert.match(e.db.get<{ error: string }>('SELECT error FROM moderation')!.error, /chưa là phó nhóm/);
});

test('X06 tin quá 24 giờ thì không gỡ', async () => {
  z.adminIds = [BOT];
  await connect();
  await watch(G);
  saveSettings(e.db, { liveActions: true });
  z.say('2', 'vcl');
  await flush();
  mock.timers.tick(25 * 3600_000);
  await drain(sender());
  assert.deepEqual(z.deleted, []);
  assert.equal(e.db.get<{ status: string }>('SELECT status FROM moderation')!.status, 'skipped');
});

test('F01 đổi nick bot: nhận ra người cũ bằng mã chung, điểm không bị tách đôi', async () => {
  await connect();
  await watch(G);
  const a = z.say('1', 'Đón T2 300k 1đ');
  z.say('1', 'ok ib', { quote: z.say('2', 'ok', { quote: a }) });
  await flush();
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  await con.logout();
  // Nick mới thấy cùng những người đó dưới uid khác.
  z = new FakeZalo();
  z.own = '8000';
  z.members = { '8000': 'Bot 2', '21': 'Phong', '22': 'Mộc', '23': 'HM' };
  z.globals = { '8000': 'G-BOT2', '21': 'G-PHONG', '22': 'G-MOC', '23': 'G-HM' };
  await connect();
  await watch(G);
  const b = z.say('22', 'Đón T1 300k 1đ');
  z.say('22', 'ok ib', { quote: z.say('21', 'ok', { quote: b }) });
  await flush();
  assert.deepEqual(net(), {}, 'Phong và Mộc vẫn là hai người cũ: +1 −1 rồi −1 +1');
  assert.equal(e.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM members WHERE name IN ('Phong', 'Mộc', 'HM')")!.n, 3);
});

test('F02 Zalo trả cùng một mã chung cho mọi người: không gộp ai cả', async () => {
  z.globals = { [BOT]: 'X', '1': 'X', '2': 'X', '3': 'X' };
  await connect();
  await watch(G);
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM members WHERE global_id IS NOT NULL')!.n, 0);
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM members')!.n, 4);
});
