// Bộ xử lý tin nhóm: tin vào → lịch, người nhận, sổ điểm, mục cần xem lại, chốt ngày.
// Không biết gì về Zalo: khung chat giả lập và Zalo thật đều đưa vào cùng một kiểu `IncomingMessage`.

import { EventEmitter } from 'node:events';
import { DAY_MS, addDays, dayEnd, dayOf, parseCloseTime, shortDay } from './core/day.ts';
import { formatPoints, formatSigned, parseBarePrice, parsePoints, parsePrice } from './core/points.ts';
import { classifyGiverReply, classifyReply, findBadWord, isAgree, isCancel, isDisagree, isLooseCancel, isTransfer, looksLikeRide, receiverNotice, stripMentions } from './core/text.ts';
import type { MentionSpan } from './core/text.ts';
import type { Db } from './db.ts';
import { InputError, loadSettings } from './settings.ts';
import type { Settings } from './settings.ts';

export interface Sender {
  uid: string;
  name: string;
  /** Mã chung của người này trên Zalo, giống nhau dù nhìn từ nick nào. */
  globalId?: string;
}

export interface IncomingMessage {
  groupId: number;
  /** Nick bot đang đọc tin ('sim' với khung giả lập). */
  nick: string;
  msgId: string;
  cliMsgId?: string | null;
  sender: Sender;
  text: string;
  ts: number;
  mentions?: MentionSpan[];
  /** Tin được trả lời. Zalo gửi kèm cả nội dung, nên thiếu tin gốc vẫn dựng lại được. */
  quote?: { msgId?: string | null; cliMsgId?: string | null; sender?: Sender; text?: string; ts?: number } | null;
}

interface MessageRow {
  id: number;
  group_id: number;
  member_id: number;
  text: string;
  ts: number;
  quote_id: number | null;
  state: string;
}
export interface TripRow {
  id: number;
  group_id: number;
  message_id: number;
  giver_id: number;
  receiver_id: number | null;
  points: number | null;
  price: number | null;
  status: 'open' | 'taken' | 'cancelled';
  decided_by: string | null;
  day: string;
  created_at: number;
  assign_msg: number | null;
  pending_kind: 'cancel' | 'return' | null;
  pending_by: number | null;
  pending_msg: number | null;
}
interface Claim {
  trip_id: number;
  member_id: number;
  ts: number;
  active: number;
}

/** Lý do một tin cần người quản lý xem lại. */
export type ReviewCode =
  | 'unsure_points' | 'out_of_range' | 'no_points' | 'loose_cancel' | 'cancel_request' | 'transfer' | 'released' | 'ib_no_trip'
  /** Người nhận báo lịch huỷ / trả lịch, chờ người giao xác nhận. */
  | 'receiver_cancel' | 'receiver_return'
  /** Người nhận thu hồi câu "ok" sau khi đã được "ok ib": điểm giữ nguyên. */
  | 'receiver_recalled'
  /** Người giao "ok ib" vào chính tin lịch mà không rõ cho ai. */
  | 'ib_unclear';
const PENDING_REVIEWS: ReviewCode[] = ['receiver_cancel', 'receiver_return'];

export interface BoardRow {
  memberId: number;
  name: string;
  role: string;
  given: number;
  received: number;
  plus: number;
  minus: number;
  adjust: number;
  net: number;
  /** Số dùng để báo điểm: bằng `net`, hoặc cộng cả các ngày trước nếu chọn cộng dồn. */
  balance: number;
}

export class Engine extends EventEmitter<{ change: [] }> {
  readonly db: Db;

  constructor(db: Db) {
    super();
    this.setMaxListeners(100); // mỗi tab web đang mở là một người nghe
    this.db = db;
  }

  get settings(): Settings {
    return loadSettings(this.db);
  }

  private commit<T>(fn: () => T): T {
    const r = this.db.tx(fn);
    if (!this.db.inTx) this.emit('change');
    return r;
  }

  // --- Nhóm và thành viên ---------------------------------------------------

  upsertGroup(source: 'sim' | 'zalo', externalId: string, name: string): number {
    this.db.run('INSERT INTO groups (source, external_id, name) VALUES (?, ?, ?) ON CONFLICT (source, external_id) DO UPDATE SET name = excluded.name', source, externalId, name);
    return this.db.get<{ id: number }>('SELECT id FROM groups WHERE source = ? AND external_id = ?', source, externalId)!.id;
  }

  /**
   * Một uid (nhìn từ một nick) là một người. Mỗi nick thấy uid khác nhau, nên khi đổi nick bot thì nhận ra người cũ
   * bằng mã chung `globalId` lấy từ getUserInfo (không dùng mã trong danh sách thành viên: Zalo trả cùng một mã cho mọi người).
   */
  resolveMember(nick: string, s: Sender): number {
    let id = this.db.get<{ member_id: number }>('SELECT member_id FROM member_uids WHERE nick = ? AND uid = ?', nick, s.uid)?.member_id;
    if (id === undefined && s.globalId) {
      // Người cũ thấy qua nick khác, mà nick này chưa gắn uid nào cho họ.
      id = this.db.get<{ id: number }>(
        'SELECT m.id FROM members m WHERE m.global_id = ? AND NOT EXISTS (SELECT 1 FROM member_uids u WHERE u.member_id = m.id AND u.nick = ?) ORDER BY m.id LIMIT 1',
        s.globalId, nick,
      )?.id;
      if (id !== undefined) this.db.run('INSERT INTO member_uids (nick, uid, member_id) VALUES (?, ?, ?)', nick, s.uid, id);
    }
    if (id === undefined) {
      id = this.db.run('INSERT INTO members (name, global_id) VALUES (?, ?)', s.name || 'Chưa rõ tên', s.globalId ?? null).id;
      this.db.run('INSERT INTO member_uids (nick, uid, member_id) VALUES (?, ?, ?)', nick, s.uid, id);
    } else if (s.globalId) {
      this.db.run('UPDATE members SET global_id = ? WHERE id = ? AND global_id IS NULL AND NOT EXISTS (SELECT 1 FROM members WHERE global_id = ?)', s.globalId, id, s.globalId);
    }
    if (s.name) this.db.run('UPDATE members SET name = ? WHERE id = ? AND name <> ?', s.name, id, s.name);
    return id;
  }

  joinGroup(groupId: number, memberId: number, at: number, role: 'member' | 'admin' = 'member'): void {
    this.db.run('INSERT INTO group_members (group_id, member_id, role, joined_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', groupId, memberId, role, at);
  }

  /** Cập nhật danh sách thành viên từ Zalo. `complete`: danh sách đủ, nên ai vắng mặt là đã rời nhóm (điểm cũ vẫn giữ). */
  syncMembers(groupId: number, nick: string, people: (Sender & { admin: boolean })[], complete: boolean, at: number): void {
    this.commit(() => {
      const seen = new Set<number>();
      for (const p of people) {
        const id = this.resolveMember(nick, p);
        seen.add(id);
        this.db.run(
          'INSERT INTO group_members (group_id, member_id, role, joined_at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role, joined_at = CASE WHEN left_at IS NULL THEN joined_at ELSE excluded.joined_at END, left_at = NULL',
          groupId, id, p.admin ? 'admin' : 'member', at,
        );
      }
      if (!complete) return;
      for (const { id } of this.db.all<{ id: number }>('SELECT member_id AS id FROM group_members WHERE group_id = ? AND left_at IS NULL', groupId)) {
        if (!seen.has(id)) this.db.run('UPDATE group_members SET left_at = ? WHERE group_id = ? AND member_id = ?', at, groupId, id);
      }
    });
  }

  // --- Tin vào --------------------------------------------------------------

  /** Xử lý một tin. Tin đã có (Zalo phát bù) thì bỏ qua. Trả về mã tin, null nếu trùng. */
  ingest(m: IncomingMessage): number | null {
    return this.commit(() => this.ingestInTx(m));
  }

  private ingestInTx(m: IncomingMessage): number | null {
    if (this.db.get('SELECT 1 FROM messages WHERE group_id = ? AND msg_id = ?', m.groupId, m.msgId)) return null;
    const cfg = this.settings;
    const senderId = this.resolveMember(m.nick, m.sender);
    this.joinGroup(m.groupId, senderId, m.ts);
    const quoted = m.quote ? this.findQuoted(m) : null;
    const { id } = this.db.run(
      'INSERT INTO messages (group_id, msg_id, cli_msg_id, member_id, sender_uid, text, ts, quote_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      m.groupId, m.msgId, m.cliMsgId ?? null, senderId, m.sender.uid, m.text, m.ts, quoted?.id ?? null,
    );
    const msg: MessageRow = { id, group_id: m.groupId, member_id: senderId, text: m.text, ts: m.ts, quote_id: quoted?.id ?? null, state: 'ok' };
    const mentioned = this.mentioned(m, senderId);
    const reply = stripMentions(m.text, m.mentions ?? []);
    if (!(quoted && (this.handleReply(msg, quoted, reply, cfg, mentioned) || this.flagLostIb(msg, quoted, reply)))) this.handlePost(msg, reply, cfg, mentioned);
    // Tin có từ bậy vẫn được tính như thường ("lịch huỷ" kèm chữ bậy vẫn là huỷ), rồi mới gỡ.
    const bad = findBadWord(m.text, cfg.badWords);
    if (bad) this.moderate(msg, bad, cfg);
    return id;
  }

  /** Ghi tin có từ bậy. Nhóm Zalo thật thì xếp chờ gỡ (việc gỡ do phần nối Zalo làm, khi công tắc tổng bật). */
  private moderate(msg: MessageRow, word: string, cfg: Settings): void {
    // Nhóm thật: công tắc tổng tắt thì chỉ ghi "chưa gỡ", không động vào Zalo.
    const status = cfg.badWordAction === 'flag' ? 'flagged' : !this.isReal(msg.group_id) ? 'removed' : cfg.liveActions ? 'pending' : 'held';
    this.db.run('INSERT INTO moderation (message_id, word, action, status, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', msg.id, word, cfg.badWordAction, status, msg.ts);
    if (status === 'removed') this.db.run("UPDATE messages SET state = 'removed' WHERE id = ?", msg.id);
  }

  /** Những người được @ trong tin (trừ người gửi và @Tất cả). */
  private mentioned(m: IncomingMessage, senderId: number): number[] {
    const out: number[] = [];
    for (const x of m.mentions ?? []) {
      if (!x.uid || x.uid === '-1') continue;
      const known = this.db.get<{ member_id: number }>('SELECT member_id FROM member_uids WHERE nick = ? AND uid = ?', m.nick, x.uid)?.member_id;
      const id = known ?? this.resolveMember(m.nick, { uid: x.uid, name: m.text.slice(x.pos, x.pos + x.len).replace(/^@/, '').trim() });
      if (known === undefined) this.joinGroup(m.groupId, id, m.ts);
      if (id !== senderId && !out.includes(id)) out.push(id);
    }
    return out;
  }

  private isReal(groupId: number): boolean {
    return this.db.get<{ source: string }>('SELECT source FROM groups WHERE id = ?', groupId)?.source === 'zalo';
  }

  private findQuoted(m: IncomingMessage): MessageRow | null {
    const q = m.quote!;
    const cols = 'id, group_id, member_id, text, ts, quote_id, state';
    const found =
      (q.msgId && this.db.get<MessageRow>(`SELECT ${cols} FROM messages WHERE group_id = ? AND msg_id = ?`, m.groupId, q.msgId)) ||
      (q.cliMsgId && this.db.get<MessageRow>(`SELECT ${cols} FROM messages WHERE group_id = ? AND cli_msg_id = ?`, m.groupId, q.cliMsgId));
    if (found) return found;
    // Bot vào nhóm sau, hoặc rớt mạng đúng lúc tin gốc được gửi: dựng lại từ phần trích dẫn.
    if (!q.text || !q.sender || !(q.msgId || q.cliMsgId)) return null;
    const id = this.ingestInTx({
      groupId: m.groupId, nick: m.nick, msgId: q.msgId ?? `q-${q.cliMsgId}`, cliMsgId: q.cliMsgId, sender: q.sender, text: q.text, ts: q.ts ?? m.ts,
    });
    return id === null ? null : this.db.get<MessageRow>(`SELECT ${cols} FROM messages WHERE id = ?`, id)!;
  }

  private tripOfMessage(messageId: number): TripRow | undefined {
    return this.db.get<TripRow>('SELECT * FROM trips WHERE message_id = ?', messageId);
  }

  /** Lịch mà một tin thuộc về: tin đăng lịch, câu xin nhận (kể cả câu "@A ok" không trả lời), câu "ok ib", tin báo huỷ. */
  private tripOfLink(messageId: number): TripRow | undefined {
    return (
      this.tripOfMessage(messageId) ??
      this.db.get<TripRow>('SELECT t.* FROM claims c JOIN trips t ON t.id = c.trip_id WHERE c.message_id = ? ORDER BY c.ts DESC LIMIT 1', messageId) ??
      this.db.get<TripRow>('SELECT * FROM trips WHERE assign_msg = ?1 OR pending_msg = ?1 LIMIT 1', messageId)
    );
  }

  private trip(id: number): TripRow {
    const t = this.db.get<TripRow>('SELECT * FROM trips WHERE id = ?', id);
    if (!t) throw new InputError('Không tìm thấy lịch này');
    return t;
  }

  /** Lần ngược chuỗi trả lời tới tin đăng lịch: "huỷ giúp e" thường trả lời vào câu chốt, không trả lời thẳng vào lịch. */
  private tripInChain(from: MessageRow): TripRow | undefined {
    let id: number | null = from.id;
    for (let i = 0; id !== null && i < 20; i++) {
      const trip = this.tripOfLink(id);
      if (trip) return trip;
      id = this.db.get<{ quote_id: number | null }>('SELECT quote_id FROM messages WHERE id = ?', id)?.quote_id ?? null;
    }
    return undefined;
  }

  /** Trả về true nếu tin là câu trả lời liên quan tới một lịch. */
  private handleReply(msg: MessageRow, quoted: MessageRow, text: string, cfg: Settings, mentioned: number[]): boolean {
    const trip = this.tripInChain(quoted);
    // Trả lời kèm đủ giá và điểm là đăng lịch mới, không phải nói về lịch cũ.
    if (!trip || (parsePrice(text) !== null && parsePoints(text).points !== null)) return false;
    if (trip.status === 'cancelled') return true;

    if (msg.member_id === trip.giver_id) this.giverReply(trip, msg, quoted, text, cfg, mentioned);
    else if (trip.status === 'taken' && msg.member_id === trip.receiver_id) {
      const kind = receiverNotice(text);
      if (kind) this.receiverNotice(trip, msg, kind, cfg);
    } else {
      const kind = classifyReply(text);
      if (kind === 'withdraw') this.dropClaim(trip, msg.member_id, msg);
      // "ok a" chỉ là xin nhận khi trả lời thẳng vào lịch; trả lời câu "hết rồi b" thì không.
      else if (kind === 'accept' && quoted.id === trip.message_id) this.claim(trip, msg);
    }
    return true;
  }

  /** "ok ib" là thứ duy nhất sinh điểm. Không lần ra lịch (tin đăng viết lạ, hoặc người nhận ok mà không trả lời vào lịch) thì phải báo, kẻo mất điểm âm thầm. */
  private flagLostIb(msg: MessageRow, quoted: MessageRow, text: string): boolean {
    if (quoted.member_id === msg.member_id || classifyGiverReply(text) !== 'confirm') return false;
    let root = quoted;
    for (let i = 0; root.quote_id !== null && i < 20; i++) root = this.db.get<MessageRow>('SELECT * FROM messages WHERE id = ?', root.quote_id)!;
    // Câu được trả lời là "ok" hoặc "@Người giao ok" (bỏ phần @tên của người giao ở đầu ra rồi mới xét).
    const giver = this.db.get<{ name: string }>('SELECT name FROM members WHERE id = ?', msg.member_id)!.name;
    const asked = root.text.startsWith(`@${giver}`) ? root.text.slice(giver.length + 1) : root.text;
    if (root.member_id !== msg.member_id && !(root.id === quoted.id && classifyReply(asked) === 'accept')) return false;
    this.review(msg.group_id, root.id, null, 'ib_no_trip', msg.ts);
    return true;
  }

  /** Mọi thay đổi điểm do người giao quyết: "ok ib" là giao, "huỷ" / "ok huỷ" là huỷ. */
  private giverReply(trip: TripRow, msg: MessageRow, quoted: MessageRow, text: string, cfg: Settings, mentioned: number[]): void {
    // Trả lời vào tin người nhận báo huỷ hoặc trả lịch.
    if (trip.pending_msg !== null && quoted.id === trip.pending_msg) {
      if (isCancel(text)) this.cancelTrip(trip, msg, cfg);
      else if (isAgree(text)) this.applyPending(trip, msg, cfg);
      else if (isDisagree(text)) this.clearPending(trip.id);
      return;
    }
    if (isCancel(text)) return this.cancelTrip(trip, msg, cfg);
    const kind = classifyGiverReply(text);
    if (kind === 'unclear') return;
    // Trả lời chính tin của mình mà nói "hết rồi @A nhận rồi" là báo cho người khác, không phải từ chối A.
    if (kind === 'refuse' && quoted.member_id === trip.giver_id) return;
    // Trả lời câu của ai thì là người đó; trả lời chính tin của mình thì xem người được @, rồi tới người duy nhất đang xin nhận.
    let target = quoted.member_id !== trip.giver_id ? quoted.member_id : (mentioned.find((m) => m !== trip.giver_id) ?? null);
    if (target === null && kind === 'confirm') {
      const asking = this.db.all<{ m: number }>('SELECT member_id AS m FROM claims WHERE trip_id = ? AND active = 1', trip.id);
      if (asking.length !== 1) return this.review(trip.group_id, msg.id, trip.id, 'ib_unclear', msg.ts);
      target = asking[0].m;
    }
    if (target === null) return;
    if (kind === 'confirm') this.assign(trip, target, 'giver', msg.ts, msg.id);
    else this.dropClaim(trip, target, msg);
  }

  /** Người nhận báo lịch huỷ hoặc trả lịch: ghi lại, chờ người giao xác nhận (hoặc làm luôn nếu cài đặt cho phép). */
  private receiverNotice(trip: TripRow, msg: MessageRow, kind: 'cancel' | 'return', cfg: Settings): void {
    this.db.run('UPDATE trips SET pending_kind = ?, pending_by = ?, pending_msg = ? WHERE id = ?', kind, msg.member_id, msg.id, trip.id);
    if (cfg.receiverCancel === 'immediate') return this.applyPending(this.trip(trip.id), msg, cfg);
    this.review(trip.group_id, msg.id, trip.id, kind === 'cancel' ? 'receiver_cancel' : 'receiver_return', msg.ts);
  }

  /** Làm theo tin báo của người nhận: huỷ lịch, hoặc mở lại lịch cho người khác nhận. */
  private applyPending(trip: TripRow, msg: { ts: number }, cfg: Settings): void {
    if (trip.pending_kind === 'cancel') this.cancelTrip(trip, msg, cfg);
    else if (trip.pending_kind === 'return') {
      if (trip.receiver_id !== null) this.db.run('UPDATE claims SET active = 0 WHERE trip_id = ? AND member_id = ?', trip.id, trip.receiver_id);
      this.unassign(trip, 'Người nhận trả lịch', msg.ts);
    }
  }

  private clearPending(tripId: number): void {
    this.db.run('UPDATE trips SET pending_kind = NULL, pending_by = NULL, pending_msg = NULL WHERE id = ?', tripId);
    this.closeReviews(tripId, ...PENDING_REVIEWS);
  }

  /** Quản lý xử lý tin báo của người nhận trên web: đồng ý thì làm theo, không thì giữ nguyên. */
  resolvePending(tripId: number, accept: boolean, at: number): void {
    this.commit(() => {
      const t = this.trip(tripId);
      if (t.pending_kind === null) throw new InputError('Lịch này không có tin báo nào đang chờ');
      if (accept) this.applyPending(t, { ts: at }, { ...this.settings, cancelRule: 'refund' });
      else this.clearPending(t.id);
    });
  }

  /** Mới xin nhận: ghi lại để hiện "chờ ok ib", chưa tính điểm. */
  private claim(trip: TripRow, msg: MessageRow): void {
    this.db.run(
      'INSERT INTO claims (trip_id, member_id, message_id, ts) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET active = 1, ts = excluded.ts, message_id = excluded.message_id',
      trip.id, msg.member_id, msg.id, msg.ts,
    );
  }

  /** Người xin nhận tự bỏ, hoặc người giao từ chối: đang giao người đó thì lịch mở lại. */
  private dropClaim(trip: TripRow, memberId: number, msg: { ts: number }): void {
    this.db.run('UPDATE claims SET active = 0 WHERE trip_id = ? AND member_id = ?', trip.id, memberId);
    if (trip.receiver_id !== memberId) return;
    this.unassign(trip, 'Người nhận bỏ lịch', msg.ts);
    this.review(trip.group_id, trip.message_id, trip.id, 'released', msg.ts);
  }

  private unassign(trip: TripRow, reason: string, at: number): void {
    this.db.run("UPDATE trips SET receiver_id = NULL, status = 'open', decided_by = NULL, assign_msg = NULL, pending_kind = NULL, pending_by = NULL, pending_msg = NULL WHERE id = ?", trip.id);
    this.syncLedger(trip.id, reason, at);
    this.closeReviews(trip.id, ...PENDING_REVIEWS, 'receiver_recalled');
  }

  private assign(trip: TripRow, receiverId: number, by: 'giver' | 'admin', at: number, assignMsg: number | null): void {
    this.db.run(
      "UPDATE trips SET receiver_id = ?, status = 'taken', decided_by = ?, assign_msg = ?, pending_kind = NULL, pending_by = NULL, pending_msg = NULL WHERE id = ?",
      receiverId, by, assignMsg, trip.id,
    );
    const moved = trip.receiver_id !== null && trip.receiver_id !== receiverId;
    this.syncLedger(trip.id, moved ? 'Chuyển người nhận' : 'Giao lịch', at);
    this.closeReviews(trip.id, 'released', 'ib_unclear', 'receiver_recalled', ...PENDING_REVIEWS);
    if (trip.points === null) this.review(trip.group_id, trip.message_id, trip.id, 'no_points', at);
  }

  private cancelTrip(trip: TripRow, msg: { ts: number }, cfg: Settings): void {
    // Chưa ai nhận thì chưa có điểm, huỷ luôn không cần duyệt.
    if (cfg.cancelRule === 'review' && trip.status === 'taken') {
      this.review(trip.group_id, trip.message_id, trip.id, 'cancel_request', msg.ts);
      return;
    }
    this.setCancelled(trip.id, msg.ts);
  }

  private setCancelled(tripId: number, at: number): void {
    this.db.run("UPDATE trips SET status = 'cancelled', pending_kind = NULL, pending_by = NULL, pending_msg = NULL WHERE id = ?", tripId);
    this.syncLedger(tripId, 'Huỷ lịch, hoàn điểm', at);
    this.closeReviews(tripId);
  }

  private handlePost(msg: MessageRow, reply: string, cfg: Settings, mentioned: number[]): void {
    // Người giao viết rời "@A ok ib" (không bấm trả lời): giao cho A ở lịch đang mở trong 30 phút mà A đã xin nhận.
    if (mentioned.length > 0 && classifyGiverReply(reply) === 'confirm' && parsePrice(msg.text) === null) {
      const asked = this.db.all<TripRow>(
        `SELECT t.* FROM trips t JOIN claims c ON c.trip_id = t.id AND c.member_id = ? AND c.active = 1
         WHERE t.group_id = ? AND t.giver_id = ? AND t.status = 'open' AND t.created_at BETWEEN ? AND ?`,
        mentioned[0], msg.group_id, msg.member_id, msg.ts - 30 * 60_000, msg.ts,
      );
      if (asked.length === 1) this.assign(asked[0], mentioned[0], 'giver', msg.ts, msg.id);
      else this.review(msg.group_id, msg.id, null, 'ib_no_trip', msg.ts);
      return;
    }
    // "@A ok" không trả lời vào lịch: gắn vào lịch đang mở duy nhất của A trong 30 phút. Không chắc thì thôi,
    // để tới lúc A "ok ib" thì báo Cần xem.
    if (mentioned.length > 0 && classifyReply(reply) === 'accept' && parsePrice(msg.text) === null && parsePoints(msg.text).points === null) {
      const open = this.db.all<TripRow>(
        "SELECT * FROM trips WHERE group_id = ? AND giver_id = ? AND status = 'open' AND created_at BETWEEN ? AND ?",
        msg.group_id, mentioned[0], msg.ts - 30 * 60_000, msg.ts,
      );
      if (open.length === 1) this.claim(open[0], msg);
      return;
    }
    if (isTransfer(msg.text)) return this.review(msg.group_id, msg.id, null, 'transfer', msg.ts);
    if (isLooseCancel(msg.text)) return this.review(msg.group_id, msg.id, null, 'loose_cancel', msg.ts);

    const p = parsePoints(msg.text, Math.round(cfg.maxPoints * 100));
    const price = parsePrice(msg.text) ?? (p.points !== null ? parseBarePrice(msg.text) : null);
    const ride = looksLikeRide(msg.text);
    const hasPoints = p.points !== null || p.outOfRange;
    if (!(hasPoints ? ride || price !== null : ride && price !== null)) return;

    const { id } = this.db.run(
      'INSERT INTO trips (group_id, message_id, giver_id, points, price, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      msg.group_id, msg.id, msg.member_id, p.points, price, this.openDay(msg.group_id, msg.ts, cfg), msg.ts,
    );
    if (p.outOfRange) this.review(msg.group_id, msg.id, id, 'out_of_range', msg.ts);
    else if (p.points !== null && !p.sure) this.review(msg.group_id, msg.id, id, 'unsure_points', msg.ts);
  }

  /** Tin bị thu hồi (người gửi tự rút, hoặc trưởng/phó nhóm xoá). */
  recall(groupId: number, ref: { msgId?: string | null; cliMsgId?: string | null }, at: number): void {
    this.commit(() => {
      const msg =
        (ref.msgId && this.db.get<MessageRow>('SELECT * FROM messages WHERE group_id = ? AND msg_id = ?', groupId, ref.msgId)) ||
        (ref.cliMsgId && this.db.get<MessageRow>('SELECT * FROM messages WHERE group_id = ? AND cli_msg_id = ?', groupId, ref.cliMsgId));
      if (!msg || msg.state !== 'ok') return;
      // Bot gỡ tin bậy thì Zalo cũng báo về như một lần thu hồi, nhưng đó không phải người gửi rút lại.
      const mod = this.db.get<{ status: string }>('SELECT status FROM moderation WHERE message_id = ?', msg.id);
      if (mod?.status === 'removing' || mod?.status === 'removed') return;
      if (mod?.status === 'pending') this.db.run("UPDATE moderation SET status = 'skipped', error = 'Người gửi đã tự thu hồi' WHERE message_id = ?", msg.id);
      this.db.run("UPDATE messages SET state = 'recalled' WHERE id = ?", msg.id);
      const when = { ts: at };

      const trip = this.tripOfMessage(msg.id);
      if (trip) {
        if (trip.status !== 'cancelled') this.cancelTrip(trip, when, this.settings);
        return;
      }
      const assigned = this.db.get<TripRow>("SELECT * FROM trips WHERE assign_msg = ? AND status = 'taken'", msg.id);
      if (assigned) return this.unassign(assigned, 'Người giao thu hồi “ok ib”', at);
      const pending = this.db.get<TripRow>('SELECT * FROM trips WHERE pending_msg = ?', msg.id);
      if (pending) return this.clearPending(pending.id);
      const claim = this.db.get<Claim>('SELECT * FROM claims WHERE message_id = ? AND active = 1', msg.id);
      if (!claim) return;
      const t = this.trip(claim.trip_id);
      // Đã được "ok ib" rồi thì người nhận không tự xoá được điểm âm bằng cách rút câu "ok".
      if (t.status === 'taken' && t.receiver_id === claim.member_id) this.review(t.group_id, msg.id, t.id, 'receiver_recalled', at);
      else this.dropClaim(t, claim.member_id, when);
    });
  }

  // --- Sổ điểm --------------------------------------------------------------

  /** Ghi dòng bù sao cho tổng điểm của lịch trong sổ đúng với trạng thái hiện tại. Gọi lại bao nhiêu lần cũng được. */
  private syncLedger(tripId: number, reason: string, at: number): void {
    const t = this.trip(tripId);
    const want = new Map<number, number>();
    if (t.status === 'taken' && t.receiver_id !== null && t.points) {
      want.set(t.giver_id, t.points);
      want.set(t.receiver_id, -t.points);
    }
    const have = new Map(this.db.all<{ m: number; s: number }>('SELECT member_id AS m, SUM(delta) AS s FROM ledger WHERE trip_id = ? GROUP BY member_id', tripId).map((r) => [r.m, r.s]));
    for (const m of new Set([...want.keys(), ...have.keys()])) {
      const diff = (want.get(m) ?? 0) - (have.get(m) ?? 0);
      if (diff !== 0) this.db.run('INSERT INTO ledger (group_id, member_id, trip_id, delta, reason, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', t.group_id, m, tripId, diff, reason === 'Giao lịch' && m !== t.giver_id ? 'Nhận lịch' : reason, t.day, at);
    }
  }

  private isClosed(groupId: number, day: string): boolean {
    return this.db.get('SELECT 1 FROM closings WHERE group_id = ? AND day = ?', groupId, day) !== undefined;
  }

  /** Ngày điểm của một thời điểm; ngày đó đã chốt rồi (chốt sớm bằng tay) thì tính sang ngày kế. */
  openDay(groupId: number, ts: number, cfg = this.settings): string {
    let day = dayOf(ts, parseCloseTime(cfg.closeTime));
    while (this.isClosed(groupId, day)) day = addDays(day, 1);
    return day;
  }

  board(groupId: number, day: string): BoardRow[] {
    const cumulative = this.settings.balanceMode === 'cumulative';
    const rows = this.db.all<Omit<BoardRow, 'balance'> & { before: number; leftAt: number | null }>(
      `SELECT m.id AS memberId, m.name, gm.role, gm.left_at AS leftAt,
         (SELECT COUNT(*) FROM trips t WHERE t.group_id = gm.group_id AND t.day = ?2 AND t.giver_id = m.id AND t.status <> 'cancelled') AS given,
         (SELECT COUNT(*) FROM trips t WHERE t.group_id = gm.group_id AND t.day = ?2 AND t.receiver_id = m.id AND t.status = 'taken') AS received,
         (SELECT COALESCE(SUM(points), 0) FROM trips t WHERE t.group_id = gm.group_id AND t.day = ?2 AND t.giver_id = m.id AND t.status = 'taken') AS plus,
         (SELECT COALESCE(SUM(points), 0) FROM trips t WHERE t.group_id = gm.group_id AND t.day = ?2 AND t.receiver_id = m.id AND t.status = 'taken') AS minus,
         (SELECT COALESCE(SUM(delta), 0) FROM ledger l WHERE l.group_id = gm.group_id AND l.day = ?2 AND l.member_id = m.id AND l.trip_id IS NULL) AS adjust,
         (SELECT COALESCE(SUM(delta), 0) FROM ledger l WHERE l.group_id = gm.group_id AND l.day = ?2 AND l.member_id = m.id) AS net,
         (SELECT COALESCE(SUM(delta), 0) FROM ledger l WHERE l.group_id = gm.group_id AND l.day < ?2 AND l.member_id = m.id) AS before
       FROM group_members gm JOIN members m ON m.id = gm.member_id
       WHERE gm.group_id = ?1 ORDER BY net DESC, given DESC, m.name`,
      groupId, day,
    );
    return rows
      .map(({ before, leftAt, ...r }) => ({ leftAt, r: { ...r, balance: r.net + (cumulative ? before : 0) } }))
      // Người đã rời nhóm chỉ hiện ở những ngày còn dính điểm.
      .filter(({ leftAt, r }) => leftAt === null || r.given > 0 || r.received > 0 || r.net !== 0 || r.balance !== 0)
      .map(({ r }) => r)
      .sort((a, b) => b.balance - a.balance);
  }

  // --- Người quản lý xử lý --------------------------------------------------

  private review(groupId: number, messageId: number, tripId: number | null, code: ReviewCode, at: number): void {
    this.db.run(
      "INSERT INTO reviews (group_id, message_id, trip_id, code, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (message_id, code) DO UPDATE SET status = 'open', created_at = excluded.created_at",
      groupId, messageId, tripId, code, at,
    );
  }

  private closeReviews(tripId: number, ...codes: ReviewCode[]): void {
    const only = codes.length > 0 ? ` AND code IN (${codes.map(() => '?').join(', ')})` : '';
    this.db.run(`UPDATE reviews SET status = 'done' WHERE trip_id = ?${only}`, tripId, ...codes);
  }

  finishReview(id: number): void {
    this.commit(() => {
      if (this.db.run("UPDATE reviews SET status = 'done' WHERE id = ?", id).changes === 0) throw new InputError('Không tìm thấy mục này');
    });
  }

  /** Sửa tay một lịch: điểm, người nhận, huỷ hoặc mở lại. */
  editTrip(id: number, patch: { points?: number; receiverId?: number | null; cancelled?: boolean }, at: number): void {
    this.commit(() => {
      const t = this.trip(id);
      const max = Math.round(this.settings.maxPoints * 100);
      if (patch.points !== undefined) {
        if (!Number.isInteger(patch.points) || patch.points < 0 || patch.points > max) throw new InputError(`Điểm phải từ 0 đến ${formatPoints(max)}`);
        this.db.run('UPDATE trips SET points = ? WHERE id = ?', patch.points, id);
      }
      if (patch.receiverId !== undefined) {
        if (patch.receiverId === t.giver_id) throw new InputError('Người nhận phải khác người giao');
        if (patch.receiverId !== null && !this.db.get('SELECT 1 FROM group_members WHERE group_id = ? AND member_id = ?', t.group_id, patch.receiverId)) throw new InputError('Người này không ở trong nhóm');
        this.db.run('UPDATE trips SET receiver_id = ?, decided_by = ?, status = ? WHERE id = ?', patch.receiverId, patch.receiverId === null ? null : 'admin', patch.receiverId === null ? 'open' : 'taken', id);
      }
      if (patch.cancelled !== undefined) {
        this.db.run("UPDATE trips SET status = CASE WHEN ? = 1 THEN 'cancelled' WHEN receiver_id IS NULL THEN 'open' ELSE 'taken' END WHERE id = ?", patch.cancelled ? 1 : 0, id);
      }
      this.db.run('UPDATE trips SET pending_kind = NULL, pending_by = NULL, pending_msg = NULL WHERE id = ?', id);
      if (patch.receiverId !== undefined) this.db.run('UPDATE trips SET assign_msg = NULL WHERE id = ?', id);
      this.syncLedger(id, 'Quản lý sửa', at);
      this.closeReviews(id);
      const now = this.trip(id);
      if (now.status === 'taken' && now.points === null) this.review(now.group_id, now.message_id, id, 'no_points', at);
    });
  }

  /** Cộng/trừ tay, hoặc chuyển điểm từ người này sang người kia. */
  adjust(p: { groupId: number; fromId?: number | null; toId?: number | null; points: number; note: string }, at: number): void {
    this.commit(() => {
      if (!Number.isInteger(p.points) || p.points <= 0 || p.points > 10_000) throw new InputError('Số điểm phải lớn hơn 0 và không quá 100');
      if (!p.fromId && !p.toId) throw new InputError('Hãy chọn người được cộng hoặc bị trừ');
      if (p.fromId === p.toId) throw new InputError('Hai người phải khác nhau');
      const note = p.note.trim();
      if (!note) throw new InputError('Hãy ghi lý do');
      for (const m of [p.fromId, p.toId]) {
        if (m && !this.db.get('SELECT 1 FROM group_members WHERE group_id = ? AND member_id = ?', p.groupId, m)) throw new InputError('Người này không ở trong nhóm');
      }
      const day = this.openDay(p.groupId, at);
      const add = (m: number, d: number) => this.db.run('INSERT INTO ledger (group_id, member_id, trip_id, delta, reason, day, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?)', p.groupId, m, d, note, day, at);
      if (p.fromId) add(p.fromId, -p.points);
      if (p.toId) add(p.toId, p.points);
    });
  }

  // --- Chốt ngày ------------------------------------------------------------

  /**
   * Chốt một ngày của một nhóm và xếp tin báo điểm. Mỗi ngày chỉ chốt được một lần.
   * `silent`: chỉ chốt sổ, không soạn tin báo (ngày đã qua từ trước lúc bắt đầu canh nhóm).
   */
  closeDay(groupId: number, day: string, at: number, silent = false): { messages: number } {
    return this.commit(() => {
      if (this.isClosed(groupId, day)) throw new InputError(`Ngày ${shortDay(day)} đã chốt rồi`);
      if (!this.db.get('SELECT 1 FROM groups WHERE id = ?', groupId)) throw new InputError('Không tìm thấy nhóm');
      this.db.run('INSERT INTO closings (group_id, day, closed_at) VALUES (?, ?, ?)', groupId, day, at);
      return { messages: silent ? 0 : this.queueReports(groupId, day, at, false) };
    });
  }

  /** Ngày đã chốt mà sau đó có sửa: soạn lại tin báo điểm của ngày đó. */
  resendReport(groupId: number, day: string, at: number): { messages: number } {
    return this.commit(() => {
      if (!this.isClosed(groupId, day)) throw new InputError(`Ngày ${shortDay(day)} chưa chốt`);
      return { messages: this.queueReports(groupId, day, at, true) };
    });
  }

  /** Trạng thái của tin vừa soạn: nhóm thử thì giả lập; công tắc tổng tắt thì giữ lại; bật thì xếp hàng gửi. */
  outboxStatus(groupId: number): 'simulated' | 'held' | 'queued' {
    if (!this.isReal(groupId)) return 'simulated';
    return this.settings.liveActions ? 'queued' : 'held';
  }

  /** Thêm một tin vào hàng gửi. memberId null: gửi vào nhóm. */
  enqueueOutbox(o: { groupId: number; memberId: number | null; text: string; kind: string; day?: string | null; mentions?: MentionRef[] | null; at: number; status?: string }): number {
    const status = o.status ?? this.outboxStatus(o.groupId);
    const { id } = this.db.run(
      'INSERT INTO outbox (group_id, member_id, text, status, kind, day, mentions, created_at, next_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      o.groupId, o.memberId, o.text, status, o.kind, o.day ?? null, o.mentions ? JSON.stringify(o.mentions) : null, o.at, o.at,
    );
    if (!this.db.inTx) this.emit('change');
    return id;
  }

  private queueReports(groupId: number, day: string, at: number, update: boolean): number {
    const group = this.db.get<{ name: string }>('SELECT name FROM groups WHERE id = ?', groupId)!;
    const cfg = this.settings;
    const active = this.board(groupId, day).filter((r) => r.given > 0 || r.received > 0 || r.adjust !== 0 || r.balance !== 0);
    const to = cfg.reportTo === 'all' ? active : active.filter((r) => r.balance < 0);
    const head = update ? '(Cập nhật) ' : '';
    let messages = 0;
    if (cfg.reportVia !== 'group') {
      // Nick tool cũng có thể là một thành viên (khách quét bằng nick chính): không tự nhắn riêng cho chính mình.
      for (const r of to.filter((x) => !this.isBotNick(x.memberId))) {
        this.enqueueOutbox({ groupId, memberId: r.memberId, text: head + reportText(group.name, day, r), kind: 'report', day, at });
        messages++;
      }
    }
    if (cfg.reportVia !== 'dm' && to.length > 0) {
      const { text, mentions } = mentionLines(`${head}Chốt điểm ${shortDay(day)} · ${group.name}`, to.map((r) => ({ memberId: r.memberId, name: r.name, tail: formatSigned(r.balance) })));
      this.enqueueOutbox({ groupId, memberId: null, text, kind: 'group', day, mentions, at });
      messages++;
    }
    return messages;
  }

  /**
   * Chốt mọi ngày đã quá giờ mà chưa chốt (kể cả khi máy vừa tắt qua giờ chốt). Ngày không có lịch thì bỏ qua.
   * `ready`: nhóm đã đọc đủ tin chưa. Đang rớt mạng mà chốt thì số báo ra sẽ thiếu, nên hoãn tới khi lấy bù xong.
   */
  closeDue(now: number, ready: (groupId: number) => boolean = () => true): number {
    const cfg = this.settings;
    if (!cfg.autoClose) return 0;
    const closeMin = parseCloseTime(cfg.closeTime);
    const days = this.db.all<{ g: number; day: string }>(
      `SELECT DISTINCT l.group_id AS g, l.day FROM ledger l
       WHERE NOT EXISTS (SELECT 1 FROM closings c WHERE c.group_id = l.group_id AND c.day = l.day) ORDER BY l.day`,
    );
    const due = days.filter((d) => dayEnd(d.day, closeMin) <= now && ready(d.g));
    const selected = (g: number) => this.db.get<{ t: number | null }>('SELECT selected_at AS t FROM groups WHERE id = ?', g)?.t ?? 0;
    // Ngày đã hết trước lúc bắt đầu canh nhóm (tin lấy bù khi vừa chọn nhóm): chốt lặng, không bắn tin báo cho cả nhóm.
    const silent = (d: { g: number; day: string }) => dayEnd(d.day, closeMin) <= selected(d.g);
    for (const d of due) this.closeDay(d.g, d.day, now, silent(d));
    for (const day of new Set(due.filter((d) => !silent(d)).map((d) => d.day))) this.managerReport(day, now);
    return due.length;
  }

  /** Tổng kết một ngày cho quản lý: từng nhóm, người âm, người lâu không giao lịch. Mỗi ngày một tin. */
  managerReport(day: string, at: number): boolean {
    const cfg = this.settings;
    if (!cfg.managerReport || cfg.managerId === null) return false;
    if (this.db.get("SELECT 1 FROM outbox WHERE kind = 'manager' AND day = ?", day)) return false;
    const groups = this.db.all<{ id: number; name: string }>('SELECT g.id, g.name FROM groups g JOIN closings c ON c.group_id = g.id AND c.day = ? WHERE g.watched = 1 ORDER BY g.id', day);
    if (groups.length === 0) return false;
    const lines = [`Tổng kết ngày ${shortDay(day)}`];
    for (const g of groups) {
      const n = this.db.get<{ trips: number; taken: number }>("SELECT COUNT(*) AS trips, COALESCE(SUM(status = 'taken'), 0) AS taken FROM trips WHERE group_id = ? AND day = ? AND status <> 'cancelled'", g.id, day)!;
      const neg = this.board(g.id, day).filter((r) => r.balance < 0).reverse();
      lines.push(`• ${g.name}: ${n.trips} lịch, ${n.taken} đã giao.${neg.length ? ` Âm: ${neg.map((r) => `${r.name} ${formatSigned(r.balance)}`).join(', ')}` : ''}`);
    }
    const idle = this.idle(at).filter((r) => groups.some((g) => g.id === r.groupId));
    if (idle.length) lines.push(`Từ ${cfg.inactiveDays} ngày không giao lịch: ${idle.slice(0, 30).map((r) => `${r.name} (${r.groupName}, ${r.days} ngày)`).join(', ')}${idle.length > 30 ? `… và ${idle.length - 30} người nữa` : ''}`);
    this.enqueueOutbox({ groupId: groups[0].id, memberId: cfg.managerId, text: lines.join('\n'), kind: 'manager', day, at, status: groups.every((g) => !this.isReal(g.id)) ? 'simulated' : undefined });
    return true;
  }

  /** Người lâu không giao lịch trong các nhóm đang canh. Chưa giao lần nào thì tính từ lúc vào nhóm (hoặc lúc bot thấy lần đầu). */
  idle(now: number): IdleRow[] {
    const cfg = this.settings;
    const rows = this.db.all<Omit<IdleRow, 'days'> & { joinedAt: number }>(
      `SELECT g.id AS groupId, g.name AS groupName, m.id AS memberId, m.name, gm.joined_at AS joinedAt,
         (SELECT MAX(t.created_at) FROM trips t WHERE t.group_id = g.id AND t.giver_id = m.id AND t.status <> 'cancelled') AS lastPosted,
         (SELECT MAX(t.created_at) FROM trips t WHERE t.group_id = g.id AND t.giver_id = m.id AND t.status = 'taken') AS lastGiven,
         (SELECT MAX(t.created_at) FROM trips t WHERE t.group_id = g.id AND t.receiver_id = m.id AND t.status = 'taken') AS lastReceived
       FROM group_members gm JOIN groups g ON g.id = gm.group_id JOIN members m ON m.id = gm.member_id
       WHERE gm.left_at IS NULL AND g.watched = 1 AND (g.source = 'sim' OR g.source = 'zalo')
         AND NOT EXISTS (SELECT 1 FROM member_uids u WHERE u.member_id = m.id AND u.uid = u.nick)`,
    );
    return rows
      .map(({ joinedAt, ...r }) => ({ ...r, days: Math.floor((now - ((cfg.idleCounts === 'taken' ? r.lastGiven : r.lastPosted) ?? joinedAt)) / DAY_MS) }))
      .filter((r) => r.days >= cfg.inactiveDays)
      .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, 'vi'));
  }

  /** Tin nick bot vừa tự gửi vào nhóm, Zalo phát lại cho chính nó: không đọc như tin của thành viên. */
  isBotEcho(groupId: number, text: string, ts: number): boolean {
    return this.db.get("SELECT 1 FROM outbox WHERE group_id = ? AND member_id IS NULL AND text = ? AND status IN ('sending', 'sent') AND created_at > ?", groupId, text, ts - DAY_MS) !== undefined;
  }

  /** Người này chính là một nick tool (uid trùng mã nick). */
  isBotNick(memberId: number): boolean {
    return this.db.get('SELECT 1 FROM member_uids WHERE member_id = ? AND uid = nick', memberId) !== undefined;
  }

  /** Mã thành viên → uid của họ nhìn từ nick bot đang chạy. */
  uidOf(memberId: number, nick: string): string | null {
    return this.db.get<{ uid: string }>('SELECT uid FROM member_uids WHERE member_id = ? AND nick = ?', memberId, nick)?.uid ?? null;
  }
}

export interface IdleRow {
  groupId: number;
  groupName: string;
  memberId: number;
  name: string;
  /** Lần đăng lịch gần nhất (không tính lịch huỷ). */
  lastPosted: number | null;
  /** Lần giao được lịch gần nhất (có "ok ib"). */
  lastGiven: number | null;
  lastReceived: number | null;
  days: number;
}

/** Một người được @ trong tin gửi vào nhóm. */
export interface MentionRef {
  memberId: number;
  pos: number;
  len: number;
}

/** Tin nhiều dòng "@Tên: …", kèm vị trí từng chỗ @ để Zalo gắn thẻ đúng người. */
export function mentionLines(title: string, rows: { memberId: number; name: string; tail: string }[]): { text: string; mentions: MentionRef[] } {
  let text = title;
  const mentions: MentionRef[] = [];
  for (const r of rows) {
    text += '\n';
    mentions.push({ memberId: r.memberId, pos: text.length, len: r.name.length + 1 });
    text += `@${r.name}: ${r.tail}`;
  }
  return { text, mentions };
}

function reportText(group: string, day: string, r: BoardRow): string {
  const lines = [`Điểm ngày ${shortDay(day)} · ${group}`, `${r.name}: ${formatSigned(r.balance)} điểm`, `Giao ${r.given} lịch (${formatSigned(r.plus)}), nhận ${r.received} lịch (${formatSigned(-r.minus)})`];
  if (r.adjust !== 0) lines.push(`Điều chỉnh: ${formatSigned(r.adjust)}`);
  if (r.balance !== r.net) lines.push(`Các ngày trước: ${formatSigned(r.balance - r.net)}`);
  return lines.join('\n');
}
