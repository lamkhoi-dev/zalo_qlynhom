// Sao lưu CSDL: mỗi đêm một bản, giữ 14 bản gần nhất. VACUUM INTO chép nguyên vẹn kể cả lúc đang ghi.

import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db.ts';

const KEEP = 14;

export function backupNow(db: Db, dir: string, now = new Date()): string {
  mkdirSync(dir, { recursive: true });
  const stamp = now.toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).replace(/[: ]/g, '-');
  const file = join(dir, `so-diem-${stamp}.db`);
  rmSync(file, { force: true });
  db.raw.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const all = readdirSync(dir).filter((f) => /^so-diem-.*\.db$/.test(f)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP))) rmSync(join(dir, old), { force: true });
  return file;
}

/** Bản sao lưu mới nhất của hôm nay (giờ VN) đã có chưa. */
export function backedUpToday(dir: string, now = new Date()): boolean {
  const day = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  try {
    return readdirSync(dir).some((f) => f.startsWith(`so-diem-${day}`));
  } catch {
    return false;
  }
}
