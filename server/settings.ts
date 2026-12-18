import { parseCloseTime } from './core/day.ts';
import type { Db } from './db.ts';

export interface Settings {
  /** Giờ chốt điểm mỗi ngày, HH:MM giờ Việt Nam. */
  closeTime: string;
  autoClose: boolean;
  /** daily: mỗi ngày từ 0. cumulative: cộng dồn từ các ngày trước. */
  balanceMode: 'daily' | 'cumulative';
  /** refund: huỷ lịch thì hoàn điểm ngay. review: chờ người quản lý duyệt. */
  cancelRule: 'refund' | 'review';
  reportTo: 'negative' | 'all';
  reportVia: 'dm' | 'group' | 'both';
  inactiveDays: number;
  /** Mức điểm cao nhất của một lịch. */
  maxPoints: number;
  badWords: string[];
  badWordAction: 'remove' | 'flag';
  /** Công tắc tổng: cho tool gửi tin báo và gỡ tin trong nhóm Zalo thật. Tắt thì chỉ soạn sẵn, không đụng vào nhóm. */
  liveActions: boolean;
  /** Người nhận báo huỷ hoặc trả lịch. confirm: chờ người giao xác nhận. immediate: làm luôn. */
  receiverCancel: 'confirm' | 'immediate';
  /** "Không giao lịch" nghĩa là: posted = không đăng lịch nào; taken = không có lịch nào được "ok ib". */
  idleCounts: 'posted' | 'taken';
  /** Giá 1 điểm, đồng. 0: không quy ra tiền. */
  pointValue: number;
  /** Kết số: người âm chuyển cho người dương, hay nộp cho quản lý (quản lý trả lại người dương). */
  payTo: 'positive' | 'manager';
  /** Người nhận tin thử và báo cáo tổng kết (mã thành viên trong sổ). */
  managerId: number | null;
  /** Tới giờ chốt, nhắn cho quản lý tổng kết các nhóm và người lâu không giao lịch. */
  managerReport: boolean;
  /** Gỡ cả tin của trưởng, phó nhóm. */
  removeAdmins: boolean;
  /** Gỡ xong thì gửi một câu nhắc vào nhóm. */
  removeNotice: boolean;
}

export const DEFAULTS: Readonly<Settings> = Object.freeze({
  closeTime: '23:00',
  autoClose: true,
  balanceMode: 'daily',
  cancelRule: 'refund',
  reportTo: 'negative',
  reportVia: 'dm',
  inactiveDays: 4,
  maxPoints: 5,
  badWords: ['đm', 'đmm', 'dmm', 'đcm', 'dcm', 'đkm', 'vcl', 'vkl', 'vãi lồn', 'địt', 'đéo', 'lồn', 'buồi', 'cặc', 'óc chó', 'súc vật', 'đĩ'],
  badWordAction: 'remove',
  liveActions: false,
  receiverCancel: 'confirm',
  idleCounts: 'posted',
  pointValue: 0,
  payTo: 'positive',
  managerId: null,
  managerReport: false,
  removeAdmins: false,
  removeNotice: false,
});

export class InputError extends Error {}

const oneOf =
  <T extends string>(label: string, ...allowed: T[]) =>
  (v: unknown): T => {
    if (!allowed.includes(v as T)) throw new InputError(`${label} không hợp lệ`);
    return v as T;
  };
const bool = (label: string) => (v: unknown) => {
  if (typeof v !== 'boolean') throw new InputError(`${label} không hợp lệ`);
  return v;
};
const num = (label: string, min: number, max: number, int: boolean) => (v: unknown) => {
  if (typeof v !== 'number' || !(v >= min && v <= max) || (int && !Number.isInteger(v))) throw new InputError(`${label} phải từ ${min} đến ${max}`);
  return v;
};

const CHECK: { [K in keyof Settings]: (v: unknown) => Settings[K] } = {
  closeTime: (v) => {
    try {
      parseCloseTime(String(v));
    } catch {
      throw new InputError('Giờ chốt phải có dạng 23:00');
    }
    return String(v);
  },
  autoClose: bool('Tự động chốt'),
  balanceMode: oneOf('Cách cộng điểm', 'daily', 'cumulative'),
  cancelRule: oneOf('Cách xử lý huỷ lịch', 'refund', 'review'),
  reportTo: oneOf('Người nhận báo điểm', 'negative', 'all'),
  reportVia: oneOf('Cách gửi báo điểm', 'dm', 'group', 'both'),
  inactiveDays: num('Số ngày không giao lịch', 1, 60, true),
  maxPoints: num('Mức điểm cao nhất', 0.5, 50, false),
  badWords: (v) => {
    if (!Array.isArray(v) || v.length > 500 || v.some((x) => typeof x !== 'string' || x.length > 60)) throw new InputError('Danh sách từ cấm không hợp lệ');
    return [...new Set(v.map((x: string) => x.trim()).filter(Boolean))];
  },
  badWordAction: oneOf('Cách xử lý từ cấm', 'remove', 'flag'),
  liveActions: bool('Cho tool gửi tin và gỡ tin'),
  receiverCancel: oneOf('Khi người nhận báo huỷ', 'confirm', 'immediate'),
  idleCounts: oneOf('Cách tính không giao lịch', 'posted', 'taken'),
  pointValue: num('Giá 1 điểm', 0, 100_000_000, true),
  payTo: oneOf('Người âm trả cho ai', 'positive', 'manager'),
  managerId: (v) => (v === null ? null : num('Người nhận báo cáo', 1, Number.MAX_SAFE_INTEGER, true)(v)),
  managerReport: bool('Báo cáo cho quản lý'),
  removeAdmins: bool('Gỡ tin của trưởng, phó nhóm'),
  removeNotice: bool('Nhắc trong nhóm khi gỡ tin'),
};

export function loadSettings(db: Db): Settings {
  const saved = Object.fromEntries(db.all<{ key: string; value: string }>('SELECT key, value FROM settings').filter((r) => r.key in CHECK).map((r) => [r.key, JSON.parse(r.value)]));
  return { ...DEFAULTS, ...saved };
}

export function saveSettings(db: Db, patch: Record<string, unknown>): Settings {
  db.tx(() => {
    for (const [k, v] of Object.entries(patch)) {
      const check = CHECK[k as keyof Settings];
      if (!check) throw new InputError(`Không có cài đặt "${k}"`);
      db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, JSON.stringify(check(v)));
    }
  });
  return loadSettings(db);
}
