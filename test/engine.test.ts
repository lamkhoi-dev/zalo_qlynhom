import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Db } from '../server/db.ts';
import { Engine } from '../server/engine.ts';
import { saveSettings } from '../server/settings.ts';

const at = (hhmm: string, day = '2026-12-14') => Date.parse(`${day}T${hhmm}:00+07:00`);
const DAY = '2026-12-14';

let e: Engine;
let g: number;
let seq = 0;

beforeEach(() => {
  e = new Engine(new Db(':memory:'));
  g = e.upsertGroup('sim', 'g1', 'Nhóm thử');
  seq = 0;
});

/** Gửi tin; `re` là mã tin được trả lời, `tag` là những người được @ ở đầu tin. Trả về mã tin. */
function say(who: string, text: string, o: { re?: string; t?: string; day?: string; group?: number; tag?: string[] } = {}): string {
  const msgId = `m${++seq}`;
  let full = '';
  const mentions = (o.tag ?? []).map((name) => {
    const pos = full.length;
    full += `@${name} `;
    return { pos, len: name.length + 1, uid: name };
  });
  full += text;
  e.ingest({ groupId: o.group ?? g, nick: 'sim', msgId, cliMsgId: `c${seq}`, sender: { uid: who, name: who }, text: full, mentions, ts: at(o.t ?? '10:00', o.day) + seq * 1000, quote: o.re ? { msgId: o.re } : null });
  return msgId;
}
const tripRow = (msgId: string) => e.db.get<{ id: number; status: string; pending_kind: string | null }>('SELECT t.id, t.status, t.pending_kind FROM trips t JOIN messages x ON x.id = t.message_id WHERE x.msg_id = ?', msgId)!;
/** Một người ok rồi người giao trả lời "ok ib": lúc đó mới tính điểm. Trả về mã tin "ok ib". */
function deal(who: string, trip: string, o: { t?: string; day?: string; group?: number } = {}): string {
  const ok = say(who, 'ok', { re: trip, ...o });
  const giver = e.db.get<{ name: string }>('SELECT m.name FROM messages x JOIN members m ON m.id = x.member_id WHERE x.msg_id = ?', trip)!.name;
  return say(giver, 'ok ib', { re: ok, ...o });
}
const net = (day = DAY, group = g) => Object.fromEntries(e.board(group, day).filter((r) => r.balance !== 0).map((r) => [r.name, r.balance / 100]));
const reviews = () => e.db.all<{ code: string }>("SELECT code FROM reviews WHERE status = 'open' ORDER BY id").map((r) => r.code);
const ledgerSum = () => e.db.get<{ s: number }>('SELECT COALESCE(SUM(delta), 0) AS s FROM ledger')!.s;

test('đúng đoạn chat thật 14/12: chỉ tính khi người giao trả lời "ok ib"', () => {
  say('Thịnh', 'A');
  const a = say('Thịnh', 'Vừa hạ t1 > vinhome lb 270\n0,5');
  const okA = say('Bon', 'ok', { re: a });
  assert.deepEqual(net(), {}, 'mới xin nhận, chưa tính');
  say('Thịnh', 'ok ib', { re: okA });
  assert.deepEqual(net(), { 'Thịnh': 0.5, 'Bon': -0.5 });
  const b = say('Thịnh', 'X7\n13h15 hạ t2 => nguyễn thượng hiền in biển,WhatsApp \nCk320k 0,25');
  const okB = say('Bon', 'ok', { re: b });
  say('Thịnh', 'Ok ib', { re: okB });
  assert.deepEqual(net(), { 'Thịnh': 0.75, 'Bon': -0.75 });
  assert.deepEqual(reviews(), []);
  assert.deepEqual(e.db.all<{ price: number }>('SELECT price FROM trips ORDER BY id').map((t) => t.price), [270_000, 320_000]);
});

test('người giao trả lời "ok" trơn hay câu khác thì chưa tính; người khác nói "ok ib" cũng không tính', () => {
  const trip = say('Phong', 'Đón T2 300k 1đ');
  const ok = say('Mộc', 'ok', { re: trip });
  for (const t of ['ok', 'ok b', 'chốt nhé', 'xe b mấy chỗ']) say('Phong', t, { re: ok });
  say('HM', 'ok ib', { re: ok });
  say('HM', 'ok ib', { re: trip });
  assert.deepEqual(net(), {});
  say('Phong', 'okê ib a nhé', { re: ok });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
});

test('"ok ib" mà không nhận ra lịch gốc: đưa vào cần xem, không im lặng bỏ qua', () => {
  const odd = say('Phong', 'ai rảnh qua bx Mỹ Đình giúp mình với');
  say('Phong', 'ok ib', { re: say('Mộc', 'ok', { re: odd }) });
  assert.deepEqual(reviews(), ['ib_no_trip']);
  assert.equal(e.db.get<{ text: string }>('SELECT x.text FROM reviews r JOIN messages x ON x.id = r.message_id')!.text, 'ai rảnh qua bx Mỹ Đình giúp mình với');
  say('HM', 'ok ib', { re: say('Mộc', 'mai cafe ko') });
  assert.deepEqual(reviews(), ['ib_no_trip'], 'chuyện phiếm thì thôi');
});

test('hai người ok: điểm vào người được "ok ib"; "ok ib" lại cho người khác thì chuyển', () => {
  const trip = say('Phong', 'Tiễn ấu triệu 200k sd 0.5');
  const ok1 = say('Mộc', 'ok', { re: trip });
  const ok2 = say('HM', 'ok', { re: trip });
  say('Phong', 'ok ib', { re: ok2 });
  assert.deepEqual(net(), { Phong: 0.5, HM: -0.5 });
  say('Phong', 'ok ib', { re: ok1 });
  assert.deepEqual(net(), { Phong: 0.5, Mộc: -0.5 });
  assert.equal(ledgerSum(), 0);
});

test('đã "ok ib" rồi người giao từ chối: lịch mở lại, hoàn điểm, báo cần xem', () => {
  const trip = say('Phong', 'Đón T2 300k 1đ');
  const ok = say('Mộc', 'ok', { re: trip });
  say('Phong', 'ok ib', { re: ok });
  const no = say('Phong', 'có người rồi b', { re: ok });
  assert.deepEqual(net(), {});
  assert.deepEqual(reviews(), ['released']);
  say('Mộc', 'ok a', { re: no });
  assert.deepEqual(net(), {});
});

test('huỷ lịch hoàn điểm: người giao báo huỷ, trả lời vào câu ok, hoặc thu hồi tin', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  deal('Mộc', a);
  say('Phong', 'khách huỷ rồi', { re: a });
  const b = say('Phong', 'Tiễn T1 300k 0.5');
  const okB = deal('Mộc', b);
  assert.deepEqual(net(), { Phong: 0.5, Mộc: -0.5 });
  say('Phong', 'khách huỷ rồi b ơi', { re: okB });
  const c = say('Phong', 'Đón nb 400k 2đ');
  deal('Mộc', c);
  assert.deepEqual(net(), { Phong: 2, Mộc: -2 });
  e.recall(g, { msgId: c }, at('11:00'));
  assert.deepEqual(net(), {});
  assert.equal(ledgerSum(), 0);
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM ledger')!.n, 12, 'sổ giữ đủ 6 dòng ghi và 6 dòng bù');
  deal('HM', c);
  assert.deepEqual(net(), {}, 'lịch đã huỷ thì không nhận được nữa');
});

test('H01–H02 đúng ảnh 17/12: người nhận báo "lịch hủy", người giao "Ok huỷ" thì mới hoàn điểm', () => {
  const trip = say('Thịnh', 'Vừa hạ t1 > vinhome lb 270\n0,5');
  const ib = deal('Bon', trip);
  assert.deepEqual(net(), { Thịnh: 0.5, 'Bon': -0.5 });
  const notice = say('Bon', 'lịch hủy dbcl', { re: ib, tag: ['Thịnh'] });
  assert.deepEqual(net(), { Thịnh: 0.5, 'Bon': -0.5 }, 'người giao chưa xác nhận thì điểm giữ nguyên');
  assert.deepEqual(reviews(), ['receiver_cancel']);
  assert.deepEqual({ ...tripRow(trip) }, { id: 1, status: 'taken', pending_kind: 'cancel' });
  say('Thịnh', 'Ok huỷ', { re: notice, tag: ['Bon'] });
  assert.deepEqual(net(), {});
  assert.equal(tripRow(trip).status, 'cancelled');
  assert.deepEqual(reviews(), []);
  assert.equal(ledgerSum(), 0);
});

test('H03 người giao trả lời "ok" trơn vào tin báo huỷ; người giao nói "ko" thì giữ nguyên', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  say('Phong', 'ok', { re: say('Mộc', 'khách huỷ rồi a', { re: deal('Mộc', a) }) });
  assert.deepEqual(net(), {});
  const b = say('Phong', 'Đón T1 300k 0,5');
  const notice = say('Mộc', 'lịch huỷ', { re: deal('Mộc', b) });
  say('Phong', 'ko b, khách vẫn đi', { re: notice });
  assert.deepEqual(net(), { Phong: 0.5, Mộc: -0.5 });
  assert.equal(tripRow(b).pending_kind, null);
  assert.deepEqual(reviews(), []);
});

test('H04 không ai xác nhận: điểm vẫn tính, quản lý bấm trên web', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  say('Mộc', 'huỷ', { re: deal('Mộc', a) });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  assert.throws(() => e.resolvePending(99, true, at('12:00')), /Không tìm thấy/);
  e.resolvePending(1, false, at('12:00'));
  assert.deepEqual(reviews(), []);
  assert.throws(() => e.resolvePending(1, true, at('12:00')), /không có tin báo/);
  say('Mộc', 'lịch huỷ rồi', { re: a });
  e.resolvePending(1, true, at('12:05'));
  assert.deepEqual(net(), {});
  assert.equal(tripRow(a).status, 'cancelled');
});

test('H05 người nhận trả lịch: người giao ok thì lịch mở lại cho người khác', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  const notice = say('Mộc', 'e trả lịch nhé, xe hỏng', { re: deal('Mộc', a) });
  assert.deepEqual(reviews(), ['receiver_return']);
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  say('Phong', 'ok b', { re: notice });
  assert.deepEqual(net(), {});
  assert.equal(tripRow(a).status, 'open');
  deal('HM', a);
  assert.deepEqual(net(), { Phong: 1, HM: -1 });
  assert.equal(ledgerSum(), 0);
});

test('H08–H09 người ngoài nói "huỷ" thì thôi; người mới xin nhận nói "e huỷ" thì bỏ xin nhận', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  const ib = deal('Mộc', a);
  say('HM', 'huỷ à', { re: ib });
  say('HM', 'lịch huỷ', { re: a });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  assert.deepEqual(reviews(), []);
  const b = say('Phong', 'Đón T1 300k 0,5');
  say('HM', 'e huỷ nhé', { re: say('HM', 'ok', { re: b }) });
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM claims WHERE trip_id = 2 AND active = 1')!.n, 0);
});

test('H12 cài đặt "người nhận báo huỷ là huỷ luôn"', () => {
  saveSettings(e.db, { receiverCancel: 'immediate' });
  const a = say('Phong', 'Đón T2 300k 1đ');
  say('Mộc', 'lịch hủy', { re: deal('Mộc', a) });
  assert.deepEqual(net(), {});
  assert.equal(tripRow(a).status, 'cancelled');
});

test('H14 tin báo huỷ có từ bậy: vẫn tính là báo huỷ, rồi gỡ tin', () => {
  saveSettings(e.db, { badWords: ['vcl'] });
  const a = say('Phong', 'Đón T2 300k 1đ');
  const notice = say('Mộc', 'lịch huỷ vcl', { re: deal('Mộc', a) });
  assert.equal(tripRow(a).pending_kind, 'cancel');
  assert.equal(e.db.get<{ state: string }>('SELECT state FROM messages WHERE msg_id = ?', notice)!.state, 'removed');
});

test('TH02 người giao thu hồi "ok ib": bỏ giao, hoàn điểm, lịch mở lại', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  const ib = deal('Mộc', a);
  e.recall(g, { msgId: ib }, at('11:00'));
  assert.deepEqual(net(), {});
  assert.equal(tripRow(a).status, 'open');
});

test('TH03–TH04 người nhận thu hồi "ok": trước "ok ib" thì bỏ xin nhận, sau "ok ib" thì điểm giữ nguyên', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  const ok = say('Mộc', 'ok', { re: a });
  e.recall(g, { msgId: ok }, at('10:30'));
  assert.equal(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM claims WHERE active = 1')!.n, 0);
  const ok2 = say('HM', 'ok', { re: a });
  say('Phong', 'ok ib', { re: ok2 });
  e.recall(g, { msgId: ok2 }, at('11:00'));
  assert.deepEqual(net(), { Phong: 1, HM: -1 });
  assert.deepEqual(reviews(), ['receiver_recalled']);
});

test('TH05 bot gỡ tin bậy thì không bị hiểu là người gửi thu hồi', () => {
  saveSettings(e.db, { badWords: ['vcl'] });
  const zg = e.upsertGroup('zalo', 'z1', 'Nhóm thật');
  const a = say('Phong', 'Đón T2 300k 1đ nhanh vcl', { group: zg });
  deal('Mộc', a, { group: zg });
  assert.equal(e.db.get<{ status: string }>('SELECT status FROM moderation')!.status, 'held', 'nhóm thật, công tắc tắt: chưa gỡ');
  saveSettings(e.db, { liveActions: true });
  e.db.run("UPDATE moderation SET status = 'removing'");
  e.recall(zg, { msgId: a }, at('11:00'));
  assert.deepEqual(net(DAY, zg), { Phong: 1, Mộc: -1 });
  const b = say('Phong', 'Đón T1 300k 0,5 vcl', { group: zg });
  e.recall(zg, { msgId: b }, at('11:05'));
  assert.equal(tripRow(b).status, 'cancelled', 'người gửi tự thu hồi trước khi bot kịp gỡ thì là huỷ');
  assert.equal(e.db.get<{ status: string }>('SELECT status FROM moderation WHERE message_id = (SELECT id FROM messages WHERE msg_id = ?)', b)!.status, 'skipped');
});

test('L08–L10 người giao "ok ib" vào chính tin lịch', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  say('Phong', 'ok ib', { re: a, tag: ['Mộc'] });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 }, 'có @tên thì giao cho người đó');
  const b = say('Phong', 'Đón T1 300k 0,5');
  say('HM', 'ok', { re: b });
  say('Phong', 'ok ib', { re: b });
  assert.deepEqual(net(), { Phong: 1.5, Mộc: -1, HM: -0.5 }, 'chỉ một người xin nhận thì là người đó');
  const c = say('Phong', 'Tiễn NB 250k 0,5');
  say('HM', 'ok', { re: c });
  say('Mộc', 'e nhận', { re: c });
  say('Phong', 'ok ib', { re: c });
  assert.deepEqual(net(), { Phong: 1.5, Mộc: -1, HM: -0.5 }, 'hai người xin nhận mà không @ ai thì không đoán');
  assert.deepEqual(reviews(), ['ib_unclear']);
});

test('L11–L12 "@A ok" không trả lời vào lịch', () => {
  const a = say('Phong', 'Đón T2 300k 1đ', { t: '09:50' });
  const ok = say('Mộc', 'ok', { tag: ['Phong'] });
  say('Phong', 'ok ib', { re: ok });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 }, 'A có đúng một lịch đang mở trong 30 phút');
  assert.equal(tripRow(a).status, 'taken');
  say('HM', 'Đón T1 300k 0,5', { t: '09:55' });
  say('HM', 'Tiễn NB 250k 0,5', { t: '09:56' });
  say('HM', 'ok ib', { re: say('Mộc', 'ok', { tag: ['HM'] }) });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 }, 'A có hai lịch đang mở thì không đoán');
  assert.deepEqual(reviews(), ['ib_no_trip']);
});

test('L13 "@A ok ib" viết rời; "hết rồi @A nhận rồi" vào chính tin lịch không bỏ giao A', () => {
  const a = say('Phong', 'Đón T2 300k 1đ', { t: '09:50' });
  say('Mộc', 'ok', { re: a });
  say('Phong', 'ok ib', { tag: ['Mộc'] });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  say('Phong', 'hết rồi nhé, nhận rồi', { re: a, tag: ['Mộc'] });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  say('Phong', 'ok ib', { tag: ['HM'] });
  assert.deepEqual(reviews(), ['ib_no_trip'], 'HM chưa xin nhận lịch nào của Phong');
});

test('nick tool cũng là thành viên: không tự nhắn riêng cho mình, tin nhóm vẫn có tên', () => {
  const zg = e.upsertGroup('zalo', 'z1', 'Nhóm thật');
  saveSettings(e.db, { reportVia: 'both', reportTo: 'all' });
  // Trong bộ test, nick tool là "sim": người có uid "sim" chính là nick tool.
  deal('Mộc', say('sim', 'Đón T2 300k 1đ', { group: zg }), { group: zg });
  e.closeDay(zg, DAY, at('23:00'));
  const rows = e.db.all<{ member: string | null; text: string }>('SELECT m.name AS member, o.text FROM outbox o LEFT JOIN members m ON m.id = o.member_id ORDER BY o.id');
  assert.deepEqual(rows.map((r) => r.member), ['Mộc', null]);
  assert.match(rows[1].text, /@sim: \+1\n@Mộc: -1/);
});

test('N07 đổi giờ chốt giữa ngày: không mất điểm, không chốt hai lần', () => {
  deal('Mộc', say('Phong', 'Đón T2 300k 1đ'));
  saveSettings(e.db, { closeTime: '22:00' });
  assert.equal(e.closeDue(at('21:59')), 0);
  assert.equal(e.closeDue(at('22:01')), 1);
  saveSettings(e.db, { closeTime: '23:00' });
  assert.equal(e.closeDue(at('23:01')), 0);
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
});

test('N08 sửa lịch của ngày đã chốt: soạn lại tin báo "(Cập nhật)"', () => {
  deal('Mộc', say('Phong', 'Đón T2 300k 1đ'));
  assert.throws(() => e.resendReport(g, DAY, at('12:00')), /chưa chốt/);
  e.closeDay(g, DAY, at('23:00'));
  e.editTrip(1, { points: 50 }, at('23:10'));
  assert.deepEqual(e.resendReport(g, DAY, at('23:11')), { messages: 1 });
  const last = e.db.get<{ text: string }>('SELECT text FROM outbox ORDER BY id DESC LIMIT 1')!.text;
  assert.match(last, /^\(Cập nhật\) Điểm ngày 14\/12 · Nhóm thử\nMộc: -0,5 điểm/);
});

test('N12 lâu không giao lịch: tính theo lịch đã đăng, hoặc theo lịch đã giao được', () => {
  const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
  say('Phong', 'Đón T2 300k 1đ', { day: day(8) });
  deal('Phong', say('Mộc', 'Đón T2 300k 1đ', { day: day(9) }), { day: day(9) });
  say('Mộc', 'Đón T1 250k 0,5', { day: day(13) });
  const now = at('12:00', day(14));
  const names = () => e.idle(now).map((r) => `${r.name} ${r.days}`);
  assert.deepEqual(names(), ['Phong 6'], 'Mộc vừa đăng lịch hôm 13');
  saveSettings(e.db, { idleCounts: 'taken' });
  assert.deepEqual(names(), ['Phong 6', 'Mộc 5'], 'lịch hôm 13 của Mộc chưa ai nhận');
});

test('huỷ cần duyệt: điểm giữ nguyên tới khi quản lý bấm huỷ', () => {
  saveSettings(e.db, { cancelRule: 'review' });
  const trip = say('Phong', 'Đón T2 300k 1đ');
  deal('Mộc', trip);
  say('Phong', 'huỷ', { re: trip });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  assert.deepEqual(reviews(), ['cancel_request']);
  e.editTrip(1, { cancelled: true }, at('12:00'));
  assert.deepEqual(net(), {});
  assert.deepEqual(reviews(), []);
});

test('cần xem lại: điểm không chắc, vượt mức, không ghi điểm, san điểm, huỷ không trả lời', () => {
  const unsure = say('Phong', 'Tiễn hà đông t2 280k 1');
  deal('Mộc', unsure);
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 }, 'vẫn tính tạm');
  say('Phong', 'Đón t2 400k sd 7');
  const none = say('Phong', 'Đón T2 về Mỹ Đình 250k');
  assert.deepEqual(reviews(), ['unsure_points', 'out_of_range'], 'lịch không ghi điểm mà chưa ai nhận thì chưa cần báo');
  deal('HM', none);
  say('Mộc', 'San điểm cho e 1đ');
  say('Phong', 'Huỷ lịch ấu triệu');
  assert.deepEqual(reviews(), ['unsure_points', 'out_of_range', 'no_points', 'transfer', 'loose_cancel']);
  e.editTrip(3, { points: 50 }, at('12:00'));
  assert.deepEqual(net(), { Phong: 1.5, Mộc: -1, HM: -0.5 });
});

test('tin phát bù trùng thì bỏ qua; thiếu tin gốc thì dựng lại từ phần trích dẫn', () => {
  const post = { groupId: g, nick: 'sim', msgId: 'x1', sender: { uid: 'P', name: 'Phong' }, text: 'Đón T2 300k 1đ', ts: at('09:00') };
  const ok = { groupId: g, nick: 'sim', msgId: 'x2', sender: { uid: 'M', name: 'Mộc' }, text: '@Phong ok', mentions: [{ pos: 0, len: 6 }], ts: at('09:01'), quote: { msgId: 'x1', sender: post.sender, text: post.text, ts: post.ts } };
  const ib = { groupId: g, nick: 'sim', msgId: 'x3', sender: post.sender, text: '@Mộc ok ib', mentions: [{ pos: 0, len: 4 }], ts: at('09:02'), quote: { msgId: 'x2', sender: ok.sender, text: ok.text, ts: ok.ts } };
  assert.notEqual(e.ingest(ok), null);
  e.ingest(ib);
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  for (const m of [post, ok, ib]) assert.equal(e.ingest(m), null);
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
});

test('mỗi uid của một nick là một người riêng', () => {
  const a = e.resolveMember('bot1', { uid: '111', name: 'Phong' });
  assert.notEqual(e.resolveMember('bot1', { uid: '222', name: 'Phong' }), a, 'trùng tên vẫn là hai người');
  assert.notEqual(e.resolveMember('bot2', { uid: '111', name: 'Phong' }), a, 'uid chỉ có nghĩa trong một nick');
  assert.equal(e.resolveMember('bot1', { uid: '111', name: 'Phong T2' }), a);
});

test('ba nhóm tách riêng điểm', () => {
  const g2 = e.upsertGroup('sim', 'g2', 'Nhóm 2');
  const a = say('Phong', 'Đón T2 300k 1đ');
  deal('Mộc', a);
  const b = say('Mộc', 'Đón T2 300k 2đ', { group: g2 });
  deal('Phong', b, { group: g2 });
  assert.deepEqual(net(), { Phong: 1, Mộc: -1 });
  assert.deepEqual(net(DAY, g2), { Phong: -2, Mộc: 2 });
});

test('từ cấm: vẫn tính nghĩa của tin rồi mới gỡ; chọn chỉ đánh dấu thì không gỡ', () => {
  saveSettings(e.db, { badWords: ['vcl'] });
  say('Phong', 'Đón T2 300k 1đ nhanh vcl');
  assert.equal(e.db.get<{ state: string }>('SELECT state FROM messages')!.state, 'removed');
  assert.equal(e.db.all('SELECT * FROM trips').length, 1);
  saveSettings(e.db, { badWordAction: 'flag' });
  say('Phong', 'chán vcl');
  assert.deepEqual(e.db.all<{ status: string }>('SELECT status FROM moderation ORDER BY id').map((m) => m.status), ['removed', 'flagged']);
  assert.equal(e.db.get<{ state: string }>('SELECT state FROM messages ORDER BY id DESC')!.state, 'ok');
});

test('tin báo nhóm thật: công tắc tắt thì giữ lại, bật thì xếp hàng gửi; tin nhóm có vị trí @ đúng', () => {
  const zg = e.upsertGroup('zalo', 'z1', 'Nhóm thật');
  saveSettings(e.db, { reportVia: 'both' });
  deal('Mộc', say('Phong', 'Đón T2 300k 1đ', { group: zg }), { group: zg });
  e.closeDay(zg, DAY, at('23:00'));
  assert.deepEqual(e.db.all<{ status: string }>('SELECT status FROM outbox').map((o) => o.status), ['held', 'held']);
  saveSettings(e.db, { liveActions: true });
  deal('Mộc', say('Phong', 'Đón T2 300k 0,5', { group: zg, t: '23:30' }), { group: zg, t: '23:30' });
  e.closeDay(zg, '2026-12-15', at('23:00', '2026-12-15'));
  const group = e.db.get<{ status: string; text: string; mentions: string }>("SELECT status, text, mentions FROM outbox WHERE kind = 'group' ORDER BY id DESC")!;
  assert.equal(group.status, 'queued');
  const [m] = JSON.parse(group.mentions) as { pos: number; len: number }[];
  assert.equal(group.text.slice(m.pos, m.pos + m.len), '@Mộc');
});

test('báo cáo cho quản lý: tới giờ chốt, một tin tổng kết các nhóm và người lâu không giao', () => {
  const boss = e.resolveMember('sim', { uid: 'Sếp', name: 'Sếp' });
  e.joinGroup(g, boss, at('09:00', '2026-12-01'));
  saveSettings(e.db, { managerReport: true, managerId: boss });
  deal('Mộc', say('Phong', 'Đón T2 300k 1đ'));
  e.closeDue(at('23:01'));
  e.closeDue(at('23:05'));
  const rows = e.db.all<{ text: string; member_id: number }>("SELECT text, member_id FROM outbox WHERE kind = 'manager'");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].member_id, boss);
  assert.equal(rows[0].text, 'Tổng kết ngày 14/12\n• Nhóm thử: 1 lịch, 1 đã giao. Âm: Mộc -1\nTừ 4 ngày không giao lịch: Sếp (Nhóm thử, 13 ngày)');
});

test('chốt ngày: chỉ báo người âm, mỗi ngày một lần, lịch sau chốt sang ngày mới từ 0', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  deal('Mộc', a);
  assert.equal(e.closeDue(at('22:59')), 0);
  assert.equal(e.closeDue(at('23:00')), 1);
  assert.equal(e.closeDue(at('23:05')), 0);
  const out = e.db.all<{ text: string; status: string }>('SELECT text, status FROM outbox');
  assert.deepEqual(out.map((o) => ({ ...o })), [{ status: 'simulated', text: 'Điểm ngày 14/12 · Nhóm thử\nMộc: -1 điểm\nGiao 0 lịch (0), nhận 1 lịch (-1)' }]);
  assert.throws(() => e.closeDay(g, DAY, at('23:10')), /đã chốt/);

  const b = say('Mộc', 'Đón T1 300k 0.5', { t: '23:30' });
  deal('Phong', b, { t: '23:31' });
  assert.deepEqual(net('2026-12-15'), { Mộc: 0.5, Phong: -0.5 });
  saveSettings(e.db, { balanceMode: 'cumulative' });
  assert.deepEqual(net('2026-12-15'), { Phong: 0.5, Mộc: -0.5 });
});

test('chốt sớm bằng tay: lịch tới sau vẫn được tính, sang ngày kế', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  deal('Mộc', a);
  e.closeDay(g, DAY, at('12:00'));
  const b = say('Phong', 'Đón T2 300k 2đ', { t: '13:00' });
  deal('Mộc', b, { t: '13:01' });
  assert.deepEqual(net(DAY), { Phong: 1, Mộc: -1 });
  assert.deepEqual(net('2026-12-15'), { Phong: 2, Mộc: -2 });
});

test('báo vào nhóm và báo tất cả', () => {
  saveSettings(e.db, { reportVia: 'both', reportTo: 'all' });
  const a = say('Phong', 'Đón T2 300k 1đ');
  deal('Mộc', a);
  assert.deepEqual(e.closeDay(g, DAY, at('23:00')), { messages: 3 });
  assert.equal(e.db.get<{ text: string }>('SELECT text FROM outbox WHERE member_id IS NULL')!.text, 'Chốt điểm 14/12 · Nhóm thử\n@Phong: +1\n@Mộc: -1');
});

test('quản lý chuyển điểm và sửa lịch; tổng sổ luôn bằng 0', () => {
  const a = say('Phong', 'Đón T2 300k 1đ');
  deal('Mộc', a);
  say('HM', 'chào ae');
  const id = (n: string) => e.db.get<{ id: number }>('SELECT id FROM members WHERE name = ?', n)!.id;
  e.adjust({ groupId: g, fromId: id('Phong'), toId: id('Mộc'), points: 50, note: 'San điểm' }, at('12:00'));
  assert.deepEqual(net(), { Phong: 0.5, Mộc: -0.5 });
  e.editTrip(1, { receiverId: id('HM') }, at('12:01'));
  assert.deepEqual(net(), { Phong: 0.5, Mộc: 0.5, HM: -1 });
  assert.equal(ledgerSum(), 0);
  assert.throws(() => e.editTrip(1, { receiverId: id('Phong') }, at('12:02')), /khác người giao/);
  assert.throws(() => e.editTrip(1, { points: 900 }, at('12:02')), /từ 0 đến 5/);
  assert.throws(() => e.adjust({ groupId: g, toId: id('Mộc'), points: 50, note: ' ' }, at('12:00')), /lý do/);
});

test('cài đặt sai thì không lưu gì cả', () => {
  assert.throws(() => saveSettings(e.db, { inactiveDays: 7, closeTime: '99:00' }), /23:00/);
  assert.equal(e.settings.inactiveDays, 4);
});
