// Phần duy nhất được ghi vào Zalo: gửi tin báo điểm và gỡ tin có từ cấm.
// Chỉ chạy khi công tắc tổng "Cho tool gửi tin và gỡ tin" bật. Tắt thì không gọi hàm nào của Zalo.
// Mỗi việc ghi trạng thái vào CSDL trước khi gọi Zalo, nên máy tắt giữa chừng thì biết việc nào "không rõ" đã xong chưa.

import { ThreadType } from 'zca-js';
import type { API } from 'zca-js';
import type { Engine, MentionRef } from '../engine.ts';

/** Nghỉ giữa hai lần gửi/gỡ, mili giây. Zalo khoá nick gửi dồn dập. */
const GAP_MIN = 3000;
const GAP_MAX = 6000;
const PER_MINUTE = 15;
/** Lỗi đường truyền thì thử lại sau 1, 5, 15 phút. */
const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000];
/** Zalo chỉ cho gỡ tin trong khoảng này. */
const REMOVE_WINDOW = 24 * 3600_000;

interface OutboxRow {
  id: number;
  group_id: number;
  member_id: number | null;
  text: string;
  kind: string;
  day: string | null;
  mentions: string | null;
  attempts: number;
  external_id: string;
  member_name: string | null;
}
interface ModRow {
  message_id: number;
  group_id: number;
  external_id: string;
  msg_id: string;
  cli_msg_id: string | null;
  sender_uid: string | null;
  member_id: number;
  name: string;
  ts: number;
  bot_admin: number | null;
  role: string | null;
}

export interface SenderHost {
  /** API của nick đang chạy, chỉ khi đang online. */
  api(): API | null;
}

export class Sender {
  private readonly engine: Engine;
  private readonly host: SenderHost;
  private readonly random: () => number;
  private busy = false;
  private nextAt = 0;
  private recent: number[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(engine: Engine, host: SenderHost, random: () => number = Math.random) {
    this.engine = engine;
    this.host = host;
    this.random = random;
    this.recover();
  }

  /** Máy vừa bật lại: tin đang gửi dở thì không biết Zalo đã nhận chưa, không gửi lại kẻo trùng. */
  private recover(): void {
    const { db } = this.engine;
    db.run("UPDATE outbox SET status = 'unknown', error = 'Máy tắt đúng lúc đang gửi, không rõ đã tới chưa' WHERE status = 'sending'");
    // Gỡ hai lần không sao (lần sau Zalo báo không có tin), nên gỡ dở thì gỡ lại.
    db.run("UPDATE moderation SET status = 'pending' WHERE status = 'removing'");
  }

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), 1000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Làm một việc nếu tới lượt. Trả về true nếu đã làm. */
  async tick(now = Date.now()): Promise<boolean> {
    if (this.busy || now < this.nextAt || !this.engine.settings.liveActions) return false;
    const api = this.host.api();
    if (!api) return false;
    this.recent = this.recent.filter((t) => t > now - 60_000);
    if (this.recent.length >= PER_MINUTE) return false;
    const job = this.nextRemoval(now) ?? this.nextMessage(now);
    if (!job) return false;
    this.busy = true;
    let called = false;
    try {
      called = await job(api);
    } finally {
      this.busy = false;
      // Chỉ những lần thật sự gọi Zalo mới tính vào giới hạn và phải nghỉ.
      if (called) {
        this.recent.push(now);
        this.nextAt = Date.now() + GAP_MIN + Math.floor(this.random() * (GAP_MAX - GAP_MIN));
      }
      this.engine.emit('change');
    }
    return true;
  }

  // --- Gửi tin --------------------------------------------------------------

  private nextMessage(now: number): ((api: API) => Promise<boolean>) | null {
    const row = this.engine.db.get<OutboxRow>(
      `SELECT o.id, o.group_id, o.member_id, o.text, o.kind, o.day, o.mentions, o.attempts, g.external_id, m.name AS member_name
       FROM outbox o JOIN groups g ON g.id = o.group_id LEFT JOIN members m ON m.id = o.member_id
       WHERE o.status = 'queued' AND o.next_at <= ? AND g.source = 'zalo' ORDER BY o.next_at, o.id LIMIT 1`,
      now,
    );
    return row ? (api) => this.send(api, row) : null;
  }

  /** Trả về true nếu đã gọi Zalo. */
  private async send(api: API, o: OutboxRow): Promise<boolean> {
    const { db } = this.engine;
    const nick = api.getOwnId();
    let threadId: string;
    let type: ThreadType;
    let mentions: { pos: number; len: number; uid: string }[] = [];
    if (o.member_id === null) {
      threadId = o.external_id;
      type = ThreadType.Group;
      const refs = o.mentions ? (JSON.parse(o.mentions) as MentionRef[]) : [];
      mentions = refs.flatMap((r) => {
        const uid = this.engine.uidOf(r.memberId, nick);
        return uid ? [{ pos: r.pos, len: r.len, uid }] : [];
      });
    } else {
      const uid = this.engine.uidOf(o.member_id, nick);
      if (!uid) {
        this.fail(o, 'Nick bot chưa biết người này (chưa thấy trong nhóm)', true);
        return false;
      }
      if (uid === nick) {
        db.run("UPDATE outbox SET status = 'skipped', error = 'Đây là chính nick tool, không tự nhắn cho mình' WHERE id = ?", o.id);
        return false;
      }
      threadId = uid;
      type = ThreadType.User;
    }
    db.run("UPDATE outbox SET status = 'sending', attempts = attempts + 1 WHERE id = ?", o.id);
    try {
      await api.sendMessage(mentions.length ? { msg: o.text, mentions } : { msg: o.text }, threadId, type);
      db.run("UPDATE outbox SET status = 'sent', sent_at = ?, error = NULL WHERE id = ?", Date.now(), o.id);
      return true;
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      // Zalo trả mã lỗi là đã từ chối (chặn người lạ, không còn là bạn…): thử lại cũng vậy.
      const rejected = typeof code === 'number';
      if (!rejected && o.attempts + 1 <= RETRY_MS.length) {
        db.run("UPDATE outbox SET status = 'queued', next_at = ?, error = ? WHERE id = ?", Date.now() + RETRY_MS[o.attempts], errorText(e), o.id);
        return true;
      }
      this.fail(o, errorText(e), rejected);
      return true;
    }
  }

  /** Hỏng hẳn. Tin báo riêng thì chuyển sang nhắn vào nhóm có @ người đó, để họ vẫn biết điểm. */
  private fail(o: OutboxRow, error: string, fallback: boolean): void {
    const { db } = this.engine;
    db.run("UPDATE outbox SET status = 'failed', error = ? WHERE id = ?", error, o.id);
    if (!fallback || o.member_id === null || o.kind !== 'report' || o.member_name === null) return;
    const name = o.member_name;
    const [title, first, ...rest] = o.text.split('\n');
    const text = [`@${name} ${title.replace(/ · .*$/, '')}: ${(first ?? '').replace(new RegExp(`^${escape(name)}: `), '')}`, ...rest, '(Tool chưa nhắn riêng được cho bạn nên báo ở đây.)'].join('\n');
    this.engine.enqueueOutbox({ groupId: o.group_id, memberId: null, text, kind: 'fallback', day: o.day, mentions: [{ memberId: o.member_id, pos: 0, len: name.length + 1 }], at: Date.now(), status: 'queued' });
  }

  // --- Gỡ tin ---------------------------------------------------------------

  private nextRemoval(now: number): ((api: API) => Promise<boolean>) | null {
    const row = this.engine.db.get<ModRow>(
      `SELECT d.message_id, x.group_id, g.external_id, x.msg_id, x.cli_msg_id, x.sender_uid, x.member_id, m.name, x.ts, g.bot_admin, gm.role
       FROM moderation d JOIN messages x ON x.id = d.message_id JOIN groups g ON g.id = x.group_id JOIN members m ON m.id = x.member_id
       LEFT JOIN group_members gm ON gm.group_id = x.group_id AND gm.member_id = x.member_id
       WHERE d.status = 'pending' AND g.source = 'zalo' ORDER BY d.created_at LIMIT 1`,
    );
    return row ? (api) => this.remove(api, row, now) : null;
  }

  private async remove(api: API, r: ModRow, now: number): Promise<boolean> {
    const { db } = this.engine;
    const cfg = this.engine.settings;
    const skip = (status: 'skipped' | 'failed', why: string): false => {
      db.run('UPDATE moderation SET status = ?, error = ? WHERE message_id = ?', status, why, r.message_id);
      return false;
    };
    if (now - r.ts > REMOVE_WINDOW) return skip('skipped', 'Tin quá 24 giờ, Zalo không cho gỡ');
    if (r.role === 'admin' && !cfg.removeAdmins) return skip('skipped', 'Tin của trưởng/phó nhóm');
    if (r.bot_admin === 0) return skip('failed', 'Nick bot chưa là phó nhóm nên không gỡ được tin người khác');
    if (!r.cli_msg_id || !r.sender_uid) return skip('failed', 'Thiếu mã tin, không gỡ được');
    db.run("UPDATE moderation SET status = 'removing' WHERE message_id = ?", r.message_id);
    try {
      await api.deleteMessage({ data: { cliMsgId: r.cli_msg_id, msgId: r.msg_id, uidFrom: r.sender_uid }, threadId: r.external_id, type: ThreadType.Group }, false);
      db.tx(() => {
        db.run("UPDATE moderation SET status = 'removed', error = NULL WHERE message_id = ?", r.message_id);
        db.run("UPDATE messages SET state = 'removed' WHERE id = ?", r.message_id);
        if (cfg.removeNotice) {
          this.engine.enqueueOutbox({ groupId: r.group_id, memberId: null, text: `@${r.name} tin nhắn có từ không phù hợp đã được gỡ.`, kind: 'notice', mentions: [{ memberId: r.member_id, pos: 0, len: r.name.length + 1 }], at: Date.now(), status: 'queued' });
        }
      });
    } catch (e) {
      skip('failed', errorText(e));
    }
    return true;
  }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
