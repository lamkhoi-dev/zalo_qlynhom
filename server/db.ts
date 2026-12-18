import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// `ledger` chỉ thêm, không sửa, không xoá: mọi thay đổi là một dòng bù, nên luôn lần lại được vì sao điểm đổi.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,               -- 'sim' | 'zalo'
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (source, external_id)
);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);
-- Mỗi nick bot nhìn cùng một người ra một uid khác nhau.
CREATE TABLE IF NOT EXISTS member_uids (
  nick TEXT NOT NULL,
  uid TEXT NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id),
  PRIMARY KEY (nick, uid)
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id INTEGER NOT NULL REFERENCES groups(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  role TEXT NOT NULL DEFAULT 'member', -- 'member' | 'admin'
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, member_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  msg_id TEXT NOT NULL,
  cli_msg_id TEXT,
  member_id INTEGER NOT NULL REFERENCES members(id),
  text TEXT NOT NULL,
  ts INTEGER NOT NULL,
  quote_id INTEGER REFERENCES messages(id),
  state TEXT NOT NULL DEFAULT 'ok',   -- 'ok' | 'recalled' | 'removed' (bot gỡ)
  UNIQUE (group_id, msg_id)
);
CREATE INDEX IF NOT EXISTS messages_cli ON messages (group_id, cli_msg_id);
CREATE INDEX IF NOT EXISTS messages_ts ON messages (group_id, ts);
CREATE TABLE IF NOT EXISTS trips (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  message_id INTEGER NOT NULL UNIQUE REFERENCES messages(id),
  giver_id INTEGER NOT NULL REFERENCES members(id),
  receiver_id INTEGER REFERENCES members(id),
  points INTEGER,                     -- phần trăm điểm; null = tin không ghi
  price INTEGER,
  status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'taken' | 'cancelled'
  decided_by TEXT,                    -- 'giver' ("ok ib") | 'admin'
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS trips_day ON trips (group_id, day);
CREATE TABLE IF NOT EXISTS claims (
  trip_id INTEGER NOT NULL REFERENCES trips(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  message_id INTEGER NOT NULL REFERENCES messages(id),
  ts INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,  -- 0: đã tự bỏ hoặc bị người giao từ chối
  PRIMARY KEY (trip_id, member_id)
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  trip_id INTEGER REFERENCES trips(id),
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_day ON ledger (group_id, day);
CREATE INDEX IF NOT EXISTS ledger_trip ON ledger (trip_id);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  message_id INTEGER NOT NULL REFERENCES messages(id),
  trip_id INTEGER REFERENCES trips(id),
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'done'
  created_at INTEGER NOT NULL,
  UNIQUE (message_id, code)
);
CREATE TABLE IF NOT EXISTS closings (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  day TEXT NOT NULL,
  closed_at INTEGER NOT NULL,
  UNIQUE (group_id, day)
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  member_id INTEGER REFERENCES members(id), -- null: gửi vào nhóm
  text TEXT NOT NULL,
  -- 'simulated' (nhóm thử) | 'held' (công tắc gửi đang tắt) | 'queued' | 'sending' | 'sent' | 'failed'
  -- | 'unknown' (máy chủ tắt giữa lúc gửi, không rõ Zalo đã nhận chưa) | 'skipped' (quản lý bỏ)
  status TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS moderation (
  id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL UNIQUE REFERENCES messages(id),
  word TEXT NOT NULL,
  action TEXT NOT NULL,               -- 'remove' | 'flag'
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Kết số: phần tiền của một người trong một ngày đã trả (người âm) hoặc đã nhận (người dương). Bấm nhầm thì đánh dấu huỷ, không xoá.
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  day TEXT NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id),
  amount INTEGER NOT NULL,            -- đồng, luôn dương
  created_at INTEGER NOT NULL,
  voided_at INTEGER
);
CREATE INDEX IF NOT EXISTS payments_day ON payments (group_id, day);
-- Mật khẩu đã băm và các khoá khác: không bao giờ trả ra web.
CREATE TABLE IF NOT EXISTS secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
`;

// Cột thêm sau bản đầu tiên, để mở được CSDL cũ.
const ADDED: [table: string, column: string, def: string][] = [
  ['groups', 'watched', 'INTEGER NOT NULL DEFAULT 1'], // nhóm Zalo: đang canh hay không
  ['groups', 'watch_from', 'INTEGER NOT NULL DEFAULT 0'], // bỏ qua mọi tin trước mốc này
  ['group_members', 'left_at', 'INTEGER'],
  ['groups', 'bot_admin', 'INTEGER'],
  ['groups', 'selected_at', 'INTEGER'], // lúc bắt đầu canh nhóm: ngày điểm kết thúc trước mốc này thì chốt lặng, không gửi tin báo // nick bot là trưởng/phó nhóm: 1, không: 0, chưa biết: null
  ['messages', 'sender_uid', 'TEXT'], // uid người gửi nhìn từ nick bot, để gỡ tin đúng người
  ['members', 'global_id', 'TEXT'], // mã chung lấy từ getUserInfo, để đổi nick bot vẫn nhận ra người cũ
  ['trips', 'assign_msg', 'INTEGER'], // tin "ok ib" đã giao lịch (thu hồi tin này thì bỏ giao)
  ['trips', 'pending_kind', 'TEXT'], // người nhận báo: 'cancel' (lịch huỷ) | 'return' (trả lịch), chờ người giao xác nhận
  ['trips', 'pending_by', 'INTEGER'],
  ['trips', 'pending_msg', 'INTEGER'],
  ['outbox', 'kind', "TEXT NOT NULL DEFAULT 'report'"], // 'report' | 'group' | 'fallback' | 'manager' | 'notice' | 'test'
  ['outbox', 'day', 'TEXT'],
  ['outbox', 'mentions', 'TEXT'], // JSON [{memberId, pos, len}] cho tin gửi vào nhóm
  ['outbox', 'attempts', 'INTEGER NOT NULL DEFAULT 0'],
  ['outbox', 'next_at', 'INTEGER NOT NULL DEFAULT 0'],
  ['outbox', 'sent_at', 'INTEGER'],
  // 'flagged' (chỉ ghi lại) | 'pending' (chờ gỡ) | 'removing' | 'removed' | 'held' (công tắc tắt) | 'skipped' | 'failed'
  ['moderation', 'status', "TEXT NOT NULL DEFAULT 'flagged'"],
  ['moderation', 'error', 'TEXT'],
];
// Web chỉ hiện nhóm đang canh.
const VIEW = `
CREATE INDEX IF NOT EXISTS members_global ON members (global_id);
CREATE INDEX IF NOT EXISTS trips_pending ON trips (pending_msg);
CREATE INDEX IF NOT EXISTS trips_assign ON trips (assign_msg);
CREATE INDEX IF NOT EXISTS claims_msg ON claims (message_id);
CREATE INDEX IF NOT EXISTS outbox_queue ON outbox (status, next_at);
DROP VIEW IF EXISTS shown_groups;
CREATE VIEW shown_groups AS SELECT * FROM groups WHERE source = 'zalo' AND watched = 1;`;

export class Db {
  readonly raw: DatabaseSync;
  private depth = 0;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    this.raw.exec(SCHEMA);
    for (const [table, column, def] of ADDED) {
      if (!this.get('SELECT 1 FROM pragma_table_info(?) WHERE name = ?', table, column)) this.raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
    }
    this.raw.exec(VIEW);
  }

  all<T>(sql: string, ...args: (string | number | null)[]): T[] {
    return this.raw.prepare(sql).all(...args) as T[];
  }
  get<T>(sql: string, ...args: (string | number | null)[]): T | undefined {
    return this.raw.prepare(sql).get(...args) as T | undefined;
  }
  run(sql: string, ...args: (string | number | null)[]): { id: number; changes: number } {
    const r = this.raw.prepare(sql).run(...args);
    return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
  }

  get inTx(): boolean {
    return this.depth > 0;
  }

  /** Giao dịch; gọi lồng nhau thì nhập vào giao dịch ngoài cùng. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }

  close(): void {
    this.raw.close();
  }
}
