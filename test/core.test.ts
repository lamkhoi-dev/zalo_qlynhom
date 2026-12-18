import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayEnd, dayOf, parseCloseTime } from '../server/core/day.ts';
import { csv, toMoney, transfers } from '../server/core/money.ts';
import { formatSigned, parsePoints, parsePrice } from '../server/core/points.ts';
import { classifyGiverReply, classifyReply, findBadWord, isCancel, isLooseCancel, isTransfer, looksLikeRide, stripMentions } from '../server/core/text.ts';

const pts = (s: string) => {
  const r = parsePoints(s);
  return [r.points === null ? null : r.points / 100, r.sure];
};

test('điểm: ba tin thật trong ảnh khách gửi', () => {
  assert.deepEqual(pts('Vf9 - 4:30 tiễn pc - nbai t2 400k. Freee'), [0, true]);
  assert.deepEqual(pts('Tiễn luôn ấu triệu ck 200k sd 0.5'), [0.5, true]);
  assert.deepEqual(pts('Hl T2 kvf5 biển trắng đón về Lotte liễu giai tk 300k 0,5'), [0.5, true]);
});

test('điểm: các cách ghi khác', () => {
  const cases: [string, number][] = [
    ['Đón T1 5h sáng mai về Mỹ Đình 250k 1đ', 1],
    ['9h30 cầu giấy nb 2 khách 300k sd1.5', 1.5],
    ['xe 7c nội bài hải phòng 1tr2 2 điểm', 2],
    ['SĐ: 1 tiễn nb 4h30 300k', 1],
    ['0.5 T2 về mỹ đình 300k', 0.5],
    ['Tiễn 5h T1 350k +0,5 nhé ae', 0.5],
    ['đón t2 về hà đông 300k 0,5 đ', 0.5],
    ['Nb về Ninh Bình 1.200.000đ sd 5', 5],
    ['Đi 3 điểm đón 500k sd 1', 1],
  ];
  for (const [s, v] of cases) assert.deepEqual(pts(s), [v, true], s);
});

test('điểm: tin nhiều dòng, và chữ đứng ngay sau số điểm', () => {
  const cases: [string, number, boolean][] = [
    ['Hl T2 kvf5 đón về Lotte 300k 0,5\nKhách 2 người, có trẻ nhỏ', 0.5, true],
    ['Đón T2 15h\nVề Mỹ Đình\n300k\nSd 1\n2 khách 3 vali', 1, true],
    ['Tiễn 4h Hà Đông - NB\n280k 1đ\nLh 0912345678', 1, true],
    ['Đón T1 250k free\nai đi ib', 0, true],
    ['Vừa hạ t1 > vinhome lb 270\n0,5', 0.5, true],
    ['Vừa hạ t1 > vinhome lb 270\n1', 1, true],
    ['X7\n13h15 hạ t2 => nguyễn thượng hiền in biển,WhatsApp \nCk320k 0,25', 0.25, true],
    ['Tiễn hà đông t2 280k 1\nkhách quen', 1, false],
    ['đón T2 300k 0,5 khách 2 người', 0.5, true],
    ['đón T2 300k sd 1 cho ae', 1, true],
  ];
  for (const [s, v, sure] of cases) assert.deepEqual(pts(s), [v, sure], s);
  for (const s of ['Đón T2 300k\n2 khách\n4h có mặt', 'Đón T2\n5 chỗ\n300k']) assert.deepEqual(pts(s), [null, false], s);
});

test('điểm: không chắc thì phải báo là không chắc', () => {
  assert.deepEqual(pts('Tiễn 4h hà đông t2 280k 1'), [1, false], 'số nguyên trần cuối tin');
  assert.deepEqual(pts('T2 300k sd 0.5, T1 400k sd 1'), [0.5, false], 'hai mức điểm khác nhau');
  assert.deepEqual(pts('đón số 5 Đ Láng 300k'), [5, false], 'số nhà trước chữ Đ');
  assert.deepEqual(parsePoints('đón t2 400k sd 7'), { points: null, sure: false, outOfRange: true });
});

test('điểm: những số không phải điểm', () => {
  for (const s of [
    'Cần xe đi Nội Bài 14h 2 khách 250k lh 0912345678',
    'sd 0912345678 đón t2 300k',
    'Giá 1.200.000đ bao xe Ninh Bình',
    '5 người đón T2 400k',
    'Đi 3 điểm đón 500k',
    'tour 2n1đ ninh bình 2tr',
    'tiễn 4.30 cầu giấy nb 300k',
    'cách 2.5 km, 300k',
    'bao xe 1.5tr',
    'ok a',
  ])
    assert.deepEqual(pts(s), [null, false], s);
});

test('giá', () => {
  const cases: [string, number | null][] = [
    ['400k. Freee', 400_000],
    ['ck 200k sd 0.5', 200_000],
    ['1tr2 2 điểm', 1_200_000],
    ['bao xe 1.5tr', 1_500_000],
    ['1.200.000đ', 1_200_000],
    ['250000', 250_000],
    ['lh 0912345678', null],
    ['đón lúc 14h', null],
  ];
  for (const [s, v] of cases) assert.equal(parsePrice(s), v, s);
});

test('trả lời của người nhận', () => {
  assert.equal(stripMentions('@Tuấn Phong OkA', [{ pos: 0, len: 11 }]), 'OkA');
  for (const s of ['OkA', 'ok', 'Ok a', 'okla', 'nhận', 'e nhận ạ', 'Em đi', 'để e', 'dạ ok a']) assert.equal(classifyReply(s), 'accept', s);
  for (const s of ['ok chưa a', 'còn ko a', 'ok ko?', 'mấy khách vậy a', 'ib e', '5 chỗ được k']) assert.equal(classifyReply(s), 'other', s);
  for (const s of ['huỷ giúp e', 'hủy nhé', 'e ko đi được', 'trả lịch a ơi', 'em không nhận nữa']) assert.equal(classifyReply(s), 'withdraw', s);
});

test('trả lời của người giao: chỉ "ok ib" là chốt', () => {
  for (const t of ['ok ib', 'Ok ib', 'OK IB nhé', 'okê b ib', 'okib', 'ok inbox e', 'ok a, ib nhé']) assert.equal(classifyGiverReply(t), 'confirm', t);
  for (const t of ['ok', 'ok b', 'ib e', 'chốt nhé', 'b nhận nhé', 'đang ở đâu đấy', 'ok biên hoà à']) assert.equal(classifyGiverReply(t), 'unclear', t);
  for (const t of ['hết rồi b', 'có người rồi', 'ko b ơi', 'sorry b']) assert.equal(classifyGiverReply(t), 'refuse', t);
});

test('huỷ, san điểm, nhận diện tin chạy xe', () => {
  assert.ok(isCancel('khách huỷ rồi ae'));
  assert.ok(isLooseCancel('Huỷ lịch ấu triệu nhé'));
  assert.ok(!isLooseCancel('lịch này không huỷ được nhé'));
  assert.ok(isTransfer('San điểm cho e 1đ'));
  assert.ok(!isTransfer('sân bay 1 điểm đón'));
  assert.ok(looksLikeRide('Tiễn luôn ấu triệu'));
  assert.ok(!looksLikeRide('tiền hôm qua mình 1 điểm'));
});

test('từ cấm giữ dấu: "các bác" không bị coi là bậy', () => {
  const words = ['cặc', 'vcl', 'đm'];
  assert.equal(findBadWord('chào các bác, đón T2', words), null);
  assert.equal(findBadWord('admin ơi', ['dm']), null);
  assert.equal(findBadWord('VCL lịch gì thế', words), 'vcl');
});

test('ngày điểm theo giờ chốt', () => {
  const at = (s: string) => Date.parse(`${s}+07:00`);
  const c22 = parseCloseTime('22:00');
  assert.equal(dayOf(at('2026-12-14T21:59:00'), c22), '2026-12-14');
  assert.equal(dayOf(at('2026-12-14T22:00:00'), c22), '2026-12-15');
  assert.equal(dayEnd('2026-12-14', c22), at('2026-12-14T22:00:00'));
  assert.equal(dayOf(at('2026-12-14T23:59:00'), 0), '2026-12-14');
  assert.equal(dayEnd('2026-12-14', 0), at('2026-12-15T00:00:00'));
  const c6 = parseCloseTime('06:00');
  assert.equal(dayOf(at('2026-12-15T05:59:00'), c6), '2026-12-14', 'ca đêm thuộc ngày bắt đầu ca');
  assert.equal(dayEnd('2026-12-14', c6), at('2026-12-15T06:00:00'));
  assert.throws(() => parseCloseTime('25:00'));
});

test('định dạng điểm', () => {
  assert.equal(formatSigned(50), '+0,5');
  assert.equal(formatSigned(-150), '-1,5');
  assert.equal(formatSigned(0), '0');
});

test('T01–T02 kết số: người âm chuyển cho người dương, ít lần chuyển nhất', () => {
  const b = (memberId: number, name: string, balance: number) => ({ memberId, name, balance });
  const rows = [b(1, 'A', 150), b(2, 'B', 50), b(3, 'C', -100), b(4, 'D', -50), b(5, 'E', -50)];
  const t = transfers(rows, 50_000).map((x) => `${x.from}→${x.to} ${x.amount}`);
  assert.deepEqual(t, ['D→B 25000', 'C→A 50000', 'E→A 25000'], 'khớp đúng số thì ghép trước');
  assert.equal(toMoney(-50, 50_000), -25_000);
  assert.deepEqual(
    transfers(rows, 50_000, 'Sếp').map((x) => `${x.from}→${x.to} ${x.amount}`),
    ['C→Sếp 50000', 'D→Sếp 25000', 'E→Sếp 25000', 'Sếp→A 75000', 'Sếp→B 25000'],
  );
  assert.deepEqual(transfers([], 50_000), []);
});

test('T07 CSV: có BOM, giữ tiếng Việt, ô có dấu phẩy và công thức được bọc an toàn', () => {
  const out = csv([['Người', 'Tin'], ['Mộc', 'Đón T2, 300k'], ['X', '=1+1'], ['Y', -0.5]]);
  assert.equal(out, '\uFEFFNgười,Tin\r\nMộc,"Đón T2, 300k"\r\nX,"\'=1+1"\r\nY,-0.5\r\n');
});
