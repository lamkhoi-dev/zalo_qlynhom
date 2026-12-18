import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import type { Hono } from 'hono';
import { createApp } from '../server/app.ts';
import { Auth } from '../server/auth.ts';
import { Db } from '../server/db.ts';
import { Engine } from '../server/engine.ts';
import { saveSettings } from '../server/settings.ts';
import { ZaloConnector } from '../server/zalo/connector.ts';

let dir: string;
let e: Engine;
let app: Hono;
let auth: Auth;
const HOST = 'http://so-diem.vn';

function build(password?: string, behindProxy = true) {
  auth = new Auth(e.db, password);
  const zalo = new ZaloConnector(e, join(dir, 'zalo-session.json'), { qr: () => new Promise(() => {}), resume: () => new Promise(() => {}) }, 0);
  app = createApp({ engine: e, zalo, auth, behindProxy, dist: null, tempDir: join(dir, 'tai-ve') });
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'api-test-'));
  e = new Engine(new Db(':memory:'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Gọi API như trình duyệt: cùng nguồn, mang cookie nếu có. */
async function call(path: string, o: { method?: string; body?: unknown; cookie?: string; ip?: string; base?: string } = {}) {
  const base = o.base ?? HOST;
  const res = await app.request(`${base}${path}`, {
    method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
    headers: { 'content-type': 'application/json', origin: base, 'x-forwarded-for': o.ip ?? '1.2.3.4', 'x-forwarded-proto': 'https', ...(o.cookie ? { cookie: o.cookie } : {}) },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  return { status: res.status, json: res.headers.get('content-type')?.includes('json') ? await res.json() : null, res };
}
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0];

test('S01–S02 chưa đăng nhập thì API khoá; đăng nhập đúng thì cookie dùng được 30 ngày', async () => {
  build('mat-khau-dai');
  assert.equal((await call('/api/overview')).status, 401);
  assert.equal((await call('/api/auth/me')).json.loggedIn, false);
  const ok = await call('/api/auth/login', { body: { password: 'mat-khau-dai' } });
  assert.equal(ok.status, 200);
  const set = ok.res.headers.get('set-cookie')!;
  assert.match(set, /HttpOnly/);
  assert.match(set, /Secure/);
  assert.match(set, /Max-Age=2592000/);
  const cookie = cookieOf(ok.res);
  assert.equal((await call('/api/overview', { cookie })).status, 200);
  await call('/api/auth/logout', { body: {}, cookie });
  assert.equal((await call('/api/overview', { cookie })).status, 401, 'đăng xuất xong cookie hết dùng được');
});

test('S03 sai 5 lần thì khoá 15 phút, kể cả nhập đúng; máy khác không bị khoá', async () => {
  build('mat-khau-dai');
  for (let i = 0; i < 4; i++) assert.match((await call('/api/auth/login', { body: { password: 'sai' } })).json.error, /Sai mật khẩu/);
  assert.match((await call('/api/auth/login', { body: { password: 'sai' } })).json.error, /15 phút/);
  assert.equal((await call('/api/auth/login', { body: { password: 'mat-khau-dai' } })).status, 400);
  assert.equal((await call('/api/auth/login', { body: { password: 'mat-khau-dai' }, ip: '5.6.7.8' })).status, 200);
});

test('S04 đổi mật khẩu: cần mật khẩu cũ, các phiên khác bị đăng xuất', async () => {
  build('mat-khau-dai');
  const a = cookieOf((await call('/api/auth/login', { body: { password: 'mat-khau-dai' } })).res);
  const b = cookieOf((await call('/api/auth/login', { body: { password: 'mat-khau-dai' } })).res);
  assert.equal((await call('/api/auth/password', { body: { current: 'sai-roi', next: 'mat-khau-moi' }, cookie: a })).status, 400);
  assert.match((await call('/api/auth/password', { body: { current: 'mat-khau-dai', next: 'ngan' }, cookie: a })).json.error, /ít nhất 8/);
  assert.equal((await call('/api/auth/password', { body: { current: 'mat-khau-dai', next: 'mat-khau-moi' }, cookie: a })).status, 200);
  assert.equal((await call('/api/overview', { cookie: a })).status, 200);
  assert.equal((await call('/api/overview', { cookie: b })).status, 401);
  assert.equal((await call('/api/auth/login', { body: { password: 'mat-khau-moi' }, ip: '9.9.9.9' })).status, 200);
});

test('chưa đặt mật khẩu: chỉ mở được từ chính máy chạy tool, trang khác không gọi được', async () => {
  build(undefined, false);
  assert.equal((await call('/api/overview')).status, 403);
  assert.equal((await call('/api/overview', { base: 'http://127.0.0.1:4310' })).status, 200);
  const evil = await app.request('http://127.0.0.1:4310/api/settings', { method: 'PUT', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://evil.com' }, body: 'a=1' });
  assert.equal(evil.status, 403);
});

/** Nhóm Zalo đang canh, có một lịch Phong giao cho Mộc 1 điểm. */
function seed(): { g: number; phong: number; moc: number } {
  const g = e.upsertGroup('zalo', 'z1', 'Nội Bài 1');
  e.db.run('UPDATE groups SET watched = 1 WHERE id = ?', g);
  let n = 0;
  const say = (uid: string, text: string, re?: string) => {
    const msgId = `m${++n}`;
    e.ingest({ groupId: g, nick: 'bot', msgId, cliMsgId: `c${n}`, sender: { uid, name: uid }, text, ts: Date.now() - 60_000 + n, quote: re ? { msgId: re } : null });
    return msgId;
  };
  say('Phong', 'ok ib', say('Mộc', 'ok', say('Phong', 'Đón T2 300k 1đ')));
  say('Phong', 'ok ib', say('HM', 'ok', say('Phong', 'Tiễn T1 250k 0,5')));
  // Nick tool cũng là một thành viên (uid trùng tên nick): nhận lịch thì vẫn phải hiện trong thống kê.
  say('Phong', 'ok ib', say('bot', 'ok', say('Phong', 'Đón NB 200k 0')));
  const id = (name: string) => e.db.get<{ id: number }>('SELECT id FROM members WHERE name = ?', name)!.id;
  return { g, phong: id('Phong'), moc: id('Mộc') };
}

test('T03–T06 kết số trên web: quy ra tiền, gợi ý chuyển, đánh dấu đã trả và bỏ đánh dấu', async () => {
  build('mat-khau-dai');
  const cookie = cookieOf((await call('/api/auth/login', { body: { password: 'mat-khau-dai' } })).res);
  const { g, moc } = seed();
  saveSettings(e.db, { pointValue: 50_000 });
  const s = (await call(`/api/groups/${g}/settle`, { cookie })).json;
  assert.deepEqual(s.rows.map((r: { name: string; amount: number }) => [r.name, r.amount]), [['Phong', 75_000], ['HM', -25_000], ['Mộc', -50_000]]);
  assert.deepEqual(s.transfers.map((t: { from: string; to: string; amount: number }) => `${t.from}→${t.to} ${t.amount}`), ['Mộc→Phong 50000', 'HM→Phong 25000']);
  await call(`/api/groups/${g}/payments`, { body: { day: s.day, memberId: moc, paid: true }, cookie });
  assert.notEqual((await call(`/api/groups/${g}/settle`, { cookie })).json.rows[2].paidAt, null);
  await call(`/api/groups/${g}/payments`, { body: { day: s.day, memberId: moc, paid: false }, cookie });
  assert.equal((await call(`/api/groups/${g}/settle`, { cookie })).json.rows[2].paidAt, null);
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM payments')!.n, 1, 'bỏ đánh dấu thì giữ dòng cũ, chỉ ghi lúc huỷ');
  // T05: đã trả rồi mới sửa lịch thì thấy được số đã trả khác số phải trả.
  await call(`/api/groups/${g}/payments`, { body: { day: s.day, memberId: moc, paid: true }, cookie });
  e.editTrip(1, { points: 200 }, Date.now());
  const after = (await call(`/api/groups/${g}/settle`, { cookie })).json.rows.find((r: { memberId: number }) => r.memberId === moc);
  assert.deepEqual([after.amount, after.paidAmount], [-100_000, 50_000]);
  e.editTrip(1, { points: 100 }, Date.now());
  // X05: thử một câu với danh sách từ đang sửa.
  assert.deepEqual((await call('/api/moderation/check', { body: { text: 'nói gì vậy dbcl', words: ['dbcl'] }, cookie })).json, { word: 'dbcl' });
  assert.deepEqual((await call('/api/moderation/check', { body: { text: 'các bác đi đường mòn' }, cookie })).json, { word: null });
  const stats = (await call(`/api/stats?from=${s.day}&to=${s.day}`, { cookie })).json;
  assert.deepEqual(stats.totals, { posted: 3, taken: 3, cancelled: 0, open: 0, revenue: 750_000, points: 150 });
  assert.deepEqual(stats.members.map((m: { name: string; received: number }) => `${m.name} ${m.received}`), ['Phong 0', 'bot 1', 'HM 1', 'Mộc 1']);
  const file = await call(`/api/export.csv?from=${s.day}&to=${s.day}&what=members`, { cookie });
  const bytes = Buffer.from(await file.res.arrayBuffer());
  assert.match(file.res.headers.get('content-disposition')!, /diem-theo-nguoi/);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'có BOM để Excel đọc đúng tiếng Việt');
  assert.equal(bytes.subarray(3).toString(), 'Nhóm,Người,Giao (lịch),Nhận (lịch),Điểm cộng,Điểm trừ,Điều chỉnh,Điểm,Tiền (đồng)\r\nNội Bài 1,Phong,3,0,"1,5",0,0,"1,5",75000\r\nNội Bài 1,Mộc,0,1,0,1,0,-1,-50000\r\nNội Bài 1,HM,0,1,0,"0,5",0,"-0,5",-25000\r\nNội Bài 1,bot,0,1,0,0,0,0,0\r\n');
});

test('W tin báo: công tắc tắt thì không cho bấm gửi; bật rồi gửi được tin đang giữ', async () => {
  build('mat-khau-dai');
  const cookie = cookieOf((await call('/api/auth/login', { body: { password: 'mat-khau-dai' } })).res);
  const { g } = seed();
  const day = (await call(`/api/groups/${g}/settle`, { cookie })).json.day;
  e.closeDay(g, day, Date.now());
  const list = (await call('/api/outbox', { cookie })).json;
  assert.deepEqual([list.live, list.rows.map((r: { status: string }) => r.status)], [false, ['held', 'held']]);
  assert.match((await call(`/api/outbox/${list.rows[0].id}/send`, { body: {}, cookie })).json.error, /bật/);
  saveSettings(e.db, { liveActions: true });
  assert.deepEqual((await call('/api/outbox/send-held', { body: { day }, cookie })).json, { queued: 2 });
  assert.match((await call('/api/outbox/test', { body: {}, cookie })).json.error, /người nhận báo cáo/);
});

test('tải bản sao lưu: ra đúng một tệp CSDL đọc được', async () => {
  build('mat-khau-dai');
  const cookie = cookieOf((await call('/api/auth/login', { body: { password: 'mat-khau-dai' } })).res);
  seed();
  const r = await call('/api/backup', { cookie });
  const buf = Buffer.from(await r.res.arrayBuffer());
  assert.equal(buf.subarray(0, 15).toString(), 'SQLite format 3');
  const path = join(dir, 'tai.db');
  (await import('node:fs')).writeFileSync(path, buf);
  const copy = new Db(path);
  assert.equal(copy.get<{ n: number }>('SELECT COUNT(*) AS n FROM trips')!.n, 3);
  copy.close();
});
