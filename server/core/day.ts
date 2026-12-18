// "Ngày điểm" tính theo giờ chốt, không theo nửa đêm: chốt 22:00 thì lịch lúc 22:30 thuộc ngày hôm sau.
// Việt Nam cố định UTC+7 (không đổi giờ mùa) nên cộng trừ thẳng, không phụ thuộc múi giờ của máy chủ.

const VN = 7 * 3_600_000;
const MIN = 60_000;
export const DAY_MS = 86_400_000;

export function parseCloseTime(hhmm: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) throw new Error(`Giờ chốt không hợp lệ: ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Chốt buổi chiều/tối: ngày điểm là ngày chốt. Chốt nửa đêm tới trưa: ngày điểm là ngày bắt đầu ca. */
const shift = (closeMin: number): number => (closeMin > 720 ? 1440 - closeMin : -closeMin) * MIN;

/** Ngày điểm (YYYY-MM-DD) chứa thời điểm `ts`. */
export const dayOf = (ts: number, closeMin: number): string => new Date(ts + VN + shift(closeMin)).toISOString().slice(0, 10);

/** Thời điểm chốt của một ngày điểm. */
export const dayEnd = (day: string, closeMin: number): number => Date.parse(`${day}T00:00:00Z`) + DAY_MS - VN - shift(closeMin);

export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** 2026-12-14 → 14/12 */
export const shortDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
