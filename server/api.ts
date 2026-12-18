import { Hono } from 'hono';
import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { addDays, dayEnd, dayOf, parseCloseTime } from './core/day.ts';
import { csv, toMoney, transfers } from './core/money.ts';
import { formatPoints } from './core/points.ts';
import { findBadWord } from './core/text.ts';
import type { Engine } from './engine.ts';
import { InputError, saveSettings } from './settings.ts';
import type { ZaloConnector } from './zalo/connector.ts';

const int = (v: unknown, label: string): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new InputError(`${label} không hợp lệ`);
  return n;
};
const optInt = (v: unknown, label: string): number | null => (v === null || v === undefined || v === '' ? null : int(v, label));
async function body(c: Context): Promise<Record<string, unknown>> {
  const b: unknown = await c.req.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new InputError('Dữ liệu gửi lên không hợp lệ');
  return b as Record<string, unknown>;
}
/** Điểm người dùng nhập (0,5) → phần trăm điểm (50). */
const cents = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new InputError('Số điểm không hợp lệ');
  return Math.round(v * 100);
};

const TRIP_SQL = `
  SELECT t.id, t.group_id AS groupId, g.name AS groupName, t.message_id AS messageId, t.points, t.price, t.status, t.decided_by AS decidedBy, t.day, t.created_at AS ts,
    x.text, x.state AS messageState, t.giver_id AS giverId, a.name AS giver, t.receiver_id AS receiverId, b.name AS receiver,
    t.pending_kind AS pendingKind, (SELECT p.text FROM messages p WHERE p.id = t.pending_msg) AS pendingText,
    (SELECT json_group_array(json_object('id', c.member_id, 'name', m.name, 'active', c.active)) FROM claims c JOIN members m ON m.id = c.member_id WHERE c.trip_id = t.id) AS claims
  FROM trips t JOIN shown_groups g ON g.id = t.group_id JOIN messages x ON x.id = t.message_id JOIN members a ON a.id = t.giver_id LEFT JOIN members b ON b.id = t.receiver_id`;
const readTrip = (r: Record<string, unknown>) => ({ ...r, claims: JSON.parse(r.claims as string) });

export function createApi(engine: Engine, zalo: ZaloConnector): Hono {
  const { db } = engine;
  const app = new Hono();

  app.onError((e, c) => {
    if (e instanceof InputError) return c.json({ error: e.message }, 400);
    console.error(e);
    return c.json({ error: 'Máy chủ gặp lỗi, hãy thử lại' }, 500);
  });

  const today = () => dayOf(Date.now(), parseCloseTime(engine.settings.closeTime));
  const dayParam = (c: Context): string => {
    const d = c.req.query('day');
    if (!d) return today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new InputError('Ngày không hợp lệ');
    return d;
  };
  const closedAt = (groupId: number, day: string) => db.get<{ t: number }>('SELECT closed_at AS t FROM closings WHERE group_id = ? AND day = ?', groupId, day)?.t ?? null;

  app.get('/overview', (c) => {
    const day = dayParam(c);
    const groups = db.all<{ id: number; name: string; source: string }>('SELECT id, name, source FROM shown_groups ORDER BY id').map((g) => {
      const board = engine.board(g.id, day);
      const n = db.get<{ trips: number; taken: number; points: number }>(
        "SELECT COUNT(*) AS trips, COALESCE(SUM(status = 'taken'), 0) AS taken, COALESCE(SUM(CASE WHEN status = 'taken' THEN points END), 0) AS points FROM trips WHERE group_id = ? AND day = ? AND status <> 'cancelled'",
        g.id, day,
      )!;
      return {
        ...g, ...n, closedAt: closedAt(g.id, day), members: board.length,
        negative: board.filter((r) => r.balance < 0).length,
        lowest: board.filter((r) => r.balance < 0).slice(-3).reverse().map((r) => ({ id: r.memberId, name: r.name, balance: r.balance })),
      };
    });
    const from = addDays(day, -6);
    const counts = new Map(db.all<{ day: string; n: number }>("SELECT t.day, COUNT(*) AS n FROM trips t JOIN shown_groups g ON g.id = t.group_id WHERE t.status <> 'cancelled' AND t.day BETWEEN ? AND ? GROUP BY t.day", from, day).map((r) => [r.day, r.n]));
    const week = Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => ({ day: d, trips: counts.get(d) ?? 0 }));
    const reviews = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM reviews r JOIN shown_groups g ON g.id = r.group_id WHERE r.status = 'open'")!.n;
    const { closeTime, autoClose, balanceMode } = engine.settings;
    return c.json({ day, today: today(), closesAt: dayEnd(day, parseCloseTime(closeTime)), closeTime, autoClose, balanceMode, groups, week, reviews, zalo: zalo.snapshot().state });
  });

  app.get('/groups/:id/board', (c) => {
    const id = int(c.req.param('id'), 'Nhóm');
    const day = dayParam(c);
    const closed = closedAt(id, day);
    const changed = closed !== null && db.get('SELECT 1 FROM ledger WHERE group_id = ? AND day = ? AND created_at > ?', id, day, closed) !== undefined;
    return c.json({ day, closedAt: closed, changedAfterClose: changed, balanceMode: engine.settings.balanceMode, rows: engine.board(id, day) });
  });

  app.get('/groups/:id/members/:member/entries', (c) =>
    c.json(
      db.all(
        `SELECT l.id, l.delta, l.reason, l.created_at AS ts, l.trip_id AS tripId, x.text,
           CASE WHEN t.giver_id = l.member_id THEN b.name ELSE a.name END AS other
         FROM ledger l LEFT JOIN trips t ON t.id = l.trip_id LEFT JOIN messages x ON x.id = t.message_id
         LEFT JOIN members a ON a.id = t.giver_id LEFT JOIN members b ON b.id = t.receiver_id
         WHERE l.group_id = ? AND l.member_id = ? AND l.day = ? ORDER BY l.id`,
        int(c.req.param('id'), 'Nhóm'), int(c.req.param('member'), 'Thành viên'), dayParam(c),
      ),
    ),
  );

  app.post('/groups/:id/close', async (c) => {
    const id = int(c.req.param('id'), 'Nhóm');
    const b = await body(c);
    if (typeof b.day !== 'string' || b.day !== today()) throw new InputError('Chỉ chốt tay được ngày hiện tại');
    return c.json(engine.closeDay(id, b.day, Date.now()));
  });

  app.get('/trips', (c) => {
    const group = optInt(c.req.query('group'), 'Nhóm');
    return c.json(db.all<Record<string, unknown>>(`${TRIP_SQL} WHERE t.day = ? AND (? IS NULL OR t.group_id = ?) ORDER BY t.created_at DESC`, dayParam(c), group, group).map(readTrip));
  });

  app.patch('/trips/:id', async (c) => {
    const b = await body(c);
    engine.editTrip(
      int(c.req.param('id'), 'Lịch'),
      {
        ...(b.points !== undefined ? { points: cents(b.points) } : {}),
        ...(b.receiverId !== undefined ? { receiverId: optInt(b.receiverId, 'Người nhận') } : {}),
        ...(b.cancelled !== undefined ? { cancelled: b.cancelled === true } : {}),
      },
      Date.now(),
    );
    return c.json({ ok: true });
  });

  /** Người nhận báo huỷ / trả lịch mà người giao chưa trả lời: quản lý quyết thay. */
  app.post('/trips/:id/pending', async (c) => {
    const b = await body(c);
    engine.resolvePending(int(c.req.param('id'), 'Lịch'), b.accept === true, Date.now());
    return c.json({ ok: true });
  });

  app.get('/reviews', (c) => {
    const rows = db.all<{ id: number; code: string; tripId: number | null; groupId: number; senderId: number; ts: number }>(
      `SELECT r.id, r.code, r.trip_id AS tripId, r.group_id AS groupId, g.name AS groupName, r.created_at AS ts, x.text, m.name AS sender, x.member_id AS senderId
       FROM reviews r JOIN shown_groups g ON g.id = r.group_id JOIN messages x ON x.id = r.message_id JOIN members m ON m.id = x.member_id
       WHERE r.status = 'open' ORDER BY r.created_at DESC`,
    );
    return c.json(rows.map(({ senderId, ...r }) => ({
      ...r,
      trip: r.tripId === null ? null : readTrip(db.get<Record<string, unknown>>(`${TRIP_SQL} WHERE t.id = ?`, r.tripId)!),
      // Báo huỷ không trả lời vào lịch nào: gợi ý các lịch chưa huỷ của chính người đó trong 6 giờ trước.
      candidates: r.code !== 'loose_cancel' ? [] : db.all<Record<string, unknown>>(
        `${TRIP_SQL} WHERE t.group_id = ? AND t.giver_id = ? AND t.status <> 'cancelled' AND t.created_at BETWEEN ? AND ? ORDER BY t.created_at DESC LIMIT 5`,
        r.groupId, senderId, r.ts - 6 * 3600_000, r.ts,
      ).map(readTrip),
    })));
  });
  app.post('/reviews/:id/done', (c) => {
    engine.finishReview(int(c.req.param('id'), 'Mục'));
    return c.json({ ok: true });
  });

  app.post('/adjust', async (c) => {
    const b = await body(c);
    engine.adjust(
      { groupId: int(b.groupId, 'Nhóm'), fromId: optInt(b.fromId, 'Người bị trừ'), toId: optInt(b.toId, 'Người được cộng'), points: cents(b.points), note: String(b.note ?? '').slice(0, 200) },
      Date.now(),
    );
    return c.json({ ok: true });
  });

  /** Người lâu không giao lịch. Chưa giao lần nào thì tính từ lúc vào nhóm (hoặc lúc bot thấy lần đầu). */
  app.get('/inactive', (c) => {
    const shown = new Set(db.all<{ id: number }>('SELECT id FROM shown_groups').map((g) => g.id));
    return c.json({ threshold: engine.settings.inactiveDays, counts: engine.settings.idleCounts, rows: engine.idle(Date.now()).filter((r) => shown.has(r.groupId)) });
  });

  // --- Tin gửi đi và gỡ tin ---
  app.get('/outbox', (c) =>
    c.json({
      live: engine.settings.liveActions,
      rows: db.all(
        `SELECT o.id, o.text, o.status, o.kind, o.day, o.error, o.attempts, o.sent_at AS sentAt, o.created_at AS ts, g.name AS groupName, m.name AS member
         FROM outbox o JOIN groups g ON g.id = o.group_id LEFT JOIN members m ON m.id = o.member_id
         WHERE g.source = 'zalo' AND (g.watched = 1 OR o.kind IN ('manager', 'test'))
         ORDER BY o.created_at DESC, o.id DESC LIMIT 300`,
      ),
    }),
  );
  const outboxRow = (c: Context) => {
    const id = int(c.req.param('id'), 'Tin');
    const row = db.get<{ status: string }>('SELECT status FROM outbox WHERE id = ?', id);
    if (!row) throw new InputError('Không tìm thấy tin');
    return { id, status: row.status };
  };
  /** Gửi (lại) một tin: tin đang giữ vì công tắc tắt, tin lỗi, tin không rõ đã tới chưa. */
  app.post('/outbox/:id/send', (c) => {
    const o = outboxRow(c);
    if (!['held', 'failed', 'unknown', 'skipped'].includes(o.status)) throw new InputError('Tin này đang gửi hoặc đã gửi rồi');
    if (!engine.settings.liveActions) throw new InputError('Hãy bật "Cho tool gửi tin và gỡ tin" trong Cài đặt trước');
    db.run("UPDATE outbox SET status = 'queued', attempts = 0, next_at = ?, error = NULL WHERE id = ?", Date.now(), o.id);
    engine.emit('change');
    return c.json({ ok: true });
  });
  app.post('/outbox/:id/skip', (c) => {
    const o = outboxRow(c);
    if (o.status === 'sent' || o.status === 'sending') throw new InputError('Tin này đang gửi hoặc đã gửi rồi');
    db.run("UPDATE outbox SET status = 'skipped' WHERE id = ?", o.id);
    engine.emit('change');
    return c.json({ ok: true });
  });
  /** Gửi tất cả tin đang giữ của một ngày (sau khi vừa bật công tắc). */
  app.post('/outbox/send-held', async (c) => {
    const b = await body(c);
    if (typeof b.day !== 'string') throw new InputError('Thiếu ngày');
    if (!engine.settings.liveActions) throw new InputError('Hãy bật "Cho tool gửi tin và gỡ tin" trong Cài đặt trước');
    const r = db.run("UPDATE outbox SET status = 'queued', attempts = 0, next_at = ? WHERE status = 'held' AND day = ?", Date.now(), b.day);
    engine.emit('change');
    return c.json({ queued: r.changes });
  });
  /** Gửi thử một tin riêng cho quản lý, để biết nick bot nhắn được. */
  app.post('/outbox/test', (c) => {
    const cfg = engine.settings;
    if (!cfg.liveActions) throw new InputError('Hãy bật "Cho tool gửi tin và gỡ tin" trong Cài đặt trước');
    if (cfg.managerId === null) throw new InputError('Hãy chọn người nhận báo cáo trong Cài đặt trước');
    const g = db.get<{ id: number }>('SELECT id FROM shown_groups ORDER BY id LIMIT 1');
    if (!g) throw new InputError('Chưa canh nhóm nào');
    const at = Date.now();
    engine.enqueueOutbox({ groupId: g.id, memberId: cfg.managerId, text: `Tin thử từ tool sổ điểm lúc ${new Date(at).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}. Nhận được tin này là tool nhắn riêng được.`, kind: 'test', at, status: 'queued' });
    return c.json({ ok: true });
  });
  app.post('/groups/:id/resend', async (c) => {
    const b = await body(c);
    if (typeof b.day !== 'string') throw new InputError('Thiếu ngày');
    return c.json(engine.resendReport(int(c.req.param('id'), 'Nhóm'), b.day, Date.now()));
  });

  app.get('/moderation', (c) =>
    c.json(
      db.all(
        `SELECT d.id, d.word, d.action, d.status, d.error, d.created_at AS ts, x.text, m.name AS sender, g.name AS groupName, g.bot_admin AS botAdmin
         FROM moderation d JOIN messages x ON x.id = d.message_id JOIN members m ON m.id = x.member_id JOIN shown_groups g ON g.id = x.group_id ORDER BY d.created_at DESC LIMIT 200`,
      ),
    ),
  );
  /** Thử một câu với danh sách từ cấm (có thể là danh sách đang sửa, chưa lưu). */
  app.post('/moderation/check', async (c) => {
    const b = await body(c);
    if (typeof b.text !== 'string') throw new InputError('Nhập câu cần thử');
    const words = Array.isArray(b.words) ? b.words.filter((w): w is string => typeof w === 'string') : engine.settings.badWords;
    return c.json({ word: findBadWord(b.text, words) });
  });
  app.post('/moderation/:id/remove', (c) => {
    const id = int(c.req.param('id'), 'Mục');
    if (!engine.settings.liveActions) throw new InputError('Hãy bật "Cho tool gửi tin và gỡ tin" trong Cài đặt trước');
    const r = db.run("UPDATE moderation SET status = 'pending', error = NULL WHERE id = ? AND status IN ('held', 'failed', 'flagged', 'skipped')", id);
    if (!r.changes) throw new InputError('Tin này đã gỡ hoặc đang gỡ');
    engine.emit('change');
    return c.json({ ok: true });
  });

  // --- Tiền: kết số, thống kê, xuất file ---
  const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
  const managerName = () => {
    const id = engine.settings.managerId;
    return (id !== null && db.get<{ name: string }>('SELECT name FROM members WHERE id = ?', id)?.name) || 'Quản lý';
  };
  app.get('/groups/:id/settle', (c) => {
    const id = int(c.req.param('id'), 'Nhóm');
    const day = dayParam(c);
    const { pointValue, payTo } = engine.settings;
    const rows = engine.board(id, day).filter((r) => r.balance !== 0);
    const paid = new Map(
      db.all<{ m: number; amount: number; at: number }>('SELECT member_id AS m, amount, created_at AS at FROM payments WHERE group_id = ? AND day = ? AND voided_at IS NULL', id, day).map((p) => [p.m, p]),
    );
    return c.json({
      day, pointValue, payTo, manager: managerName(), closedAt: closedAt(id, day),
      // paidAmount: số đã trả lúc bấm. Lịch bị sửa sau đó thì khác số hiện tại, web hiện phần chênh.
      rows: rows.map((r) => ({ memberId: r.memberId, name: r.name, balance: r.balance, amount: toMoney(r.balance, pointValue), paidAt: paid.get(r.memberId)?.at ?? null, paidAmount: paid.get(r.memberId)?.amount ?? null })),
      transfers: pointValue > 0 ? transfers(rows, pointValue, payTo === 'manager' ? managerName() : null) : [],
    });
  });
  /** Đánh dấu một người đã trả (người âm) / đã nhận (người dương). Bỏ đánh dấu thì giữ dòng cũ, ghi lúc huỷ. */
  app.post('/groups/:id/payments', async (c) => {
    const id = int(c.req.param('id'), 'Nhóm');
    const b = await body(c);
    if (!isDay(b.day)) throw new InputError('Ngày không hợp lệ');
    const member = int(b.memberId, 'Người');
    const row = engine.board(id, b.day).find((r) => r.memberId === member);
    if (!row || row.balance === 0) throw new InputError('Người này không có điểm trong ngày đó');
    const now = Date.now();
    db.tx(() => {
      db.run('UPDATE payments SET voided_at = ? WHERE group_id = ? AND day = ? AND member_id = ? AND voided_at IS NULL', now, id, b.day as string, member);
      if (b.paid === true) db.run('INSERT INTO payments (group_id, day, member_id, amount, created_at) VALUES (?, ?, ?, ?, ?)', id, b.day as string, member, Math.abs(toMoney(row.balance, engine.settings.pointValue)), now);
    });
    engine.emit('change');
    return c.json({ ok: true });
  });

  const range = (c: Context) => {
    const from = c.req.query('from') ?? today();
    const to = c.req.query('to') ?? today();
    if (!isDay(from) || !isDay(to) || from > to) throw new InputError('Khoảng ngày không hợp lệ');
    if (Date.parse(to) - Date.parse(from) > 366 * 86_400_000) throw new InputError('Chọn tối đa một năm');
    return { from, to, group: optInt(c.req.query('group'), 'Nhóm') };
  };
  const memberStats = (from: string, to: string, group: number | null) =>
    db.all<{ groupId: number; groupName: string; memberId: number; name: string; given: number; received: number; plus: number; minus: number; adjust: number; net: number }>(
      `SELECT g.id AS groupId, g.name AS groupName, m.id AS memberId, m.name,
         (SELECT COUNT(*) FROM trips t WHERE t.group_id = g.id AND t.giver_id = m.id AND t.status = 'taken' AND t.day BETWEEN ?1 AND ?2) AS given,
         (SELECT COUNT(*) FROM trips t WHERE t.group_id = g.id AND t.receiver_id = m.id AND t.status = 'taken' AND t.day BETWEEN ?1 AND ?2) AS received,
         (SELECT COALESCE(SUM(points), 0) FROM trips t WHERE t.group_id = g.id AND t.giver_id = m.id AND t.status = 'taken' AND t.day BETWEEN ?1 AND ?2) AS plus,
         (SELECT COALESCE(SUM(points), 0) FROM trips t WHERE t.group_id = g.id AND t.receiver_id = m.id AND t.status = 'taken' AND t.day BETWEEN ?1 AND ?2) AS minus,
         (SELECT COALESCE(SUM(delta), 0) FROM ledger l WHERE l.group_id = g.id AND l.member_id = m.id AND l.trip_id IS NULL AND l.day BETWEEN ?1 AND ?2) AS adjust,
         (SELECT COALESCE(SUM(delta), 0) FROM ledger l WHERE l.group_id = g.id AND l.member_id = m.id AND l.day BETWEEN ?1 AND ?2) AS net
       FROM group_members gm JOIN shown_groups g ON g.id = gm.group_id JOIN members m ON m.id = gm.member_id
       WHERE (?3 IS NULL OR g.id = ?3)`,
      from, to, group,
    ).filter((r) => r.given || r.received || r.net || r.adjust);
  app.get('/stats', (c) => {
    const { from, to, group } = range(c);
    const totals = db.get<{ posted: number; taken: number; cancelled: number; open: number; revenue: number; points: number }>(
      `SELECT COUNT(*) AS posted, COALESCE(SUM(status = 'taken'), 0) AS taken, COALESCE(SUM(status = 'cancelled'), 0) AS cancelled, COALESCE(SUM(status = 'open'), 0) AS open,
         COALESCE(SUM(CASE WHEN status = 'taken' THEN price END), 0) AS revenue, COALESCE(SUM(CASE WHEN status = 'taken' THEN points END), 0) AS points
       FROM trips t JOIN shown_groups g ON g.id = t.group_id WHERE t.day BETWEEN ? AND ? AND (? IS NULL OR t.group_id = ?)`,
      from, to, group, group,
    )!;
    const byDay = db.all<{ day: string; taken: number; revenue: number }>(
      `SELECT t.day, COALESCE(SUM(status = 'taken'), 0) AS taken, COALESCE(SUM(CASE WHEN status = 'taken' THEN price END), 0) AS revenue
       FROM trips t JOIN shown_groups g ON g.id = t.group_id WHERE t.day BETWEEN ? AND ? AND (? IS NULL OR t.group_id = ?) GROUP BY t.day ORDER BY t.day`,
      from, to, group, group,
    );
    const pv = engine.settings.pointValue;
    const members = memberStats(from, to, group).map((r) => ({ ...r, amount: toMoney(r.net, pv) })).sort((a, b) => b.net - a.net || b.given - a.given);
    return c.json({ from, to, pointValue: pv, totals, byDay, members });
  });
  app.get('/export.csv', (c) => {
    const { from, to, group } = range(c);
    const pts = (n: number | null) => (n === null ? '' : formatPoints(n));
    let rows: (string | number | null)[][];
    if (c.req.query('what') === 'members') {
      const pv = engine.settings.pointValue;
      rows = [['Nhóm', 'Người', 'Giao (lịch)', 'Nhận (lịch)', 'Điểm cộng', 'Điểm trừ', 'Điều chỉnh', 'Điểm', ...(pv > 0 ? ['Tiền (đồng)'] : [])]];
      for (const r of memberStats(from, to, group)) rows.push([r.groupName, r.name, r.given, r.received, pts(r.plus), pts(r.minus), pts(r.adjust), pts(r.net), ...(pv > 0 ? [toMoney(r.net, pv)] : [])]);
    } else {
      rows = [['Ngày', 'Giờ', 'Nhóm', 'Người giao', 'Người nhận', 'Điểm', 'Giá (đồng)', 'Trạng thái', 'Tin gốc']];
      const status: Record<string, string> = { open: 'Chưa ai nhận', taken: 'Đã giao', cancelled: 'Đã huỷ' };
      for (const t of db.all<Record<string, unknown>>(`${TRIP_SQL} WHERE t.day BETWEEN ? AND ? AND (? IS NULL OR t.group_id = ?) ORDER BY t.created_at`, from, to, group, group)) {
        const time = new Date(t.ts as number).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
        rows.push([t.day as string, time, t.groupName as string, t.giver as string, (t.receiver as string | null) ?? '', pts(t.points as number | null), (t.price as number | null) ?? '', status[t.status as string], t.text as string]);
      }
    }
    const name = `${c.req.query('what') === 'members' ? 'diem-theo-nguoi' : 'lich'}-${from}-den-${to}.csv`;
    return c.body(csv(rows), 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` });
  });

  /** Mọi người trong các nhóm đang canh, để chọn người nhận báo cáo. */
  app.get('/members', (c) =>
    c.json(
      db.all(
        `SELECT m.id, m.name, group_concat(g.name, ', ') AS groups FROM members m JOIN group_members gm ON gm.member_id = m.id AND gm.left_at IS NULL
         JOIN shown_groups g ON g.id = gm.group_id GROUP BY m.id ORDER BY m.name`,
      ),
    ),
  );

  app.get('/settings', (c) => c.json(engine.settings));
  app.put('/settings', async (c) => {
    const s = saveSettings(db, await body(c));
    engine.emit('change');
    return c.json(s);
  });

  /** Tin trong một nhóm kèm cách tool hiểu từng tin. */
  app.get('/groups/:id/messages', (c) => {
    const g = int(c.req.param('id'), 'Nhóm');
    const rows = db.all(
      `SELECT x.id, x.member_id AS memberId, m.name, gm.role, x.text, x.ts, x.state, d.word AS badWord,
         q.id AS quoteId, q.text AS quoteText, qm.name AS quoteName,
         t.id AS tripId, t.points, t.status AS tripStatus, r.name AS receiver,
         (SELECT group_concat(cm.name, ', ') FROM claims c JOIN members cm ON cm.id = c.member_id WHERE c.trip_id = t.id AND c.active = 1) AS waiting
       FROM messages x JOIN members m ON m.id = x.member_id JOIN group_members gm ON gm.group_id = x.group_id AND gm.member_id = m.id
       LEFT JOIN messages q ON q.id = x.quote_id LEFT JOIN members qm ON qm.id = q.member_id
       LEFT JOIN trips t ON t.message_id = x.id LEFT JOIN members r ON r.id = t.receiver_id LEFT JOIN moderation d ON d.message_id = x.id
       WHERE x.group_id = ? ORDER BY x.ts DESC, x.id DESC LIMIT 60`,
      g,
    );
    return c.json(rows.reverse());
  });
  // --- Nối Zalo thật ---
  app.get('/zalo', (c) => c.json(zalo.snapshot()));
  app.post('/zalo/login', (c) => {
    zalo.startQr();
    return c.json({ ok: true });
  });
  app.post('/zalo/cancel', (c) => {
    zalo.cancelQr();
    return c.json({ ok: true });
  });
  app.post('/zalo/reconnect', async (c) => {
    await zalo.reconnect();
    return c.json({ ok: true });
  });
  app.post('/zalo/logout', async (c) => {
    await zalo.logout();
    return c.json({ ok: true });
  });
  app.get('/zalo/groups', async (c) => c.json(await zalo.listGroups(c.req.query('refresh') === '1')));
  app.put('/zalo/groups', async (c) => {
    const { ids } = await body(c);
    if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) throw new InputError('Danh sách nhóm không hợp lệ');
    zalo.setWatched(ids as string[]);
    return c.json({ ok: true });
  });

  /** Báo cho web biết có thay đổi để tải lại. Không gửi nội dung. */
  app.get('/events', (c) =>
    streamSSE(c, async (stream) => {
      const onChange = () => void stream.writeSSE({ event: 'change', data: '' }).catch(() => {});
      engine.on('change', onChange);
      stream.onAbort(() => void engine.off('change', onChange));
      while (!stream.aborted) {
        await stream.writeSSE({ event: 'ping', data: '' });
        await stream.sleep(25_000);
      }
    }),
  );

  app.all('*', (c) => c.json({ error: 'Không có địa chỉ này' }, 404));
  return app;
}
