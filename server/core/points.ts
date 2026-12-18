// Đọc điểm và giá trong tin đăng lịch. Tin không theo cú pháp nên mỗi kết quả kèm độ chắc:
// `sure: false` thì vẫn tính tạm nhưng đưa vào mục "Cần xem lại".
// Điểm lưu bằng phần trăm điểm (0,5 điểm = 50) để cộng trừ không lệch số lẻ.

import { fold } from './text.ts';

export interface PointsResult {
  /** Phần trăm điểm, null nếu không đọc được. */
  points: number | null;
  sure: boolean;
  /** Tin có ghi điểm nhưng lớn hơn mức cho phép. */
  outOfRange: boolean;
}

const NONE: PointsResult = { points: null, sure: false, outOfRange: false };

const NUM = '(\\d{1,2}(?:[.,]\\d{1,2})?)';
// Đơn vị đứng sau số thì số đó không phải điểm: 400k, 1,5tr, 2.5km, 4h…
// Không có "khách", "người", "chỗ": số lẻ hoặc số sau chữ "sd" mà gặp chữ đó thì là sang ý khác ("0,5 khách 2 người").
const UNIT = '(?:k|km|tr|trieu|cu|h|g|gio|m|tan|l|lit)(?![a-z])';
const END = `(?!\\d|[.,:]\\d|\\s*${UNIT}|%)`;

/** "sd 0.5", "sđ: 1", "điểm 1,5". */
const RE_LABEL = new RegExp(`(?:^|[^a-z0-9])(?:sd|diem)\\s*[:=]?\\s*\\+?${NUM}${END}`, 'g');
/** "1 điểm", nhưng không phải "3 điểm đón". */
const RE_WORD = new RegExp(`(?:^|[^a-z0-9.,:])${NUM}\\s*diem(?![a-z])(?!\\s*(?:don|tra|dung|den|dau|cuoi|hen|di|ve)(?![a-z]))`, 'g');
/** "1đ", "0,5 đ". Số tiền như "250.000đ" không lọt vì phía trước là chữ số hoặc dấu chấm. */
const RE_D = new RegExp(`(?:^|[^a-z0-9.,:])${NUM}(\\s*)d(?![a-z0-9])`, 'g');
const RE_FREE = /(?:^|[^a-z0-9])(?:fre+|mien phi)(?![a-z])/g;
/** Số lẻ đứng một mình: 0.5, 1,5, 0.25. Không nhận 4.30, 5.15 vì đó thường là giờ. */
const RE_DECIMAL = new RegExp(`(?:^|[^a-z0-9.,:/])[+-]?([0-5][.,](?:0|5|25|50|75))${END}`, 'g');
/** Dòng cuối chỉ có mỗi con số: "…lb 270" xuống dòng "0,5" hoặc "1". */
const RE_OWN_LINE = /\|\s*\+?([0-5](?:[.,]\d{1,2})?)[\s.!]*$/;
/** Số nguyên cuối dòng, ngay sau giá: "280k 1". */
const RE_TAIL = /(?:\d\s*(?:k|tr)|\d{3}|\dd)\s+([0-5])[\s.!]*(?:\||$)/;

const toCents = (s: string): number => Math.round(Number(s.replace(',', '.')) * 100);

export function parsePoints(text: string, maxCents = 500): PointsResult {
  // Giữ ranh giới dòng bằng dấu | để số cuối dòng này không dính vào chữ đầu dòng sau.
  const t = fold(text.replace(/[\r\n]+/g, ' | '));
  const strong: number[] = [];
  const weak: number[] = [];
  for (const m of t.matchAll(RE_LABEL)) strong.push(toCents(m[1]));
  for (const m of t.matchAll(RE_WORD)) strong.push(toCents(m[1]));
  for (const m of t.matchAll(RE_D)) {
    // "0,5 đ" chắc; "5 Đ. Láng" (số nguyên + cách + đ) dễ là địa chỉ.
    (m[2] === '' || /[.,]/.test(m[1]) ? strong : weak).push(toCents(m[1]));
  }
  for (const _ of t.matchAll(RE_FREE)) strong.push(0);
  const hasPrice = parsePrice(text) !== null;
  for (const m of t.matchAll(RE_DECIMAL)) {
    const atEnd = /^[\s.!]*(?:\||$)/.test(t.slice(m.index + m[0].length));
    (hasPrice || atEnd ? strong : weak).push(toCents(m[1]));
  }
  if (strong.length === 0) {
    const own = t.match(RE_OWN_LINE);
    if (own) strong.push(toCents(own[1]));
  }
  if (strong.length === 0 && weak.length === 0) {
    const tail = t.match(RE_TAIL);
    if (tail) weak.push(toCents(tail[1]));
  }

  const all = [...new Set(strong.length > 0 ? strong : weak)];
  if (all.length === 0) return NONE;
  const inRange = all.filter((v) => v <= maxCents);
  if (inRange.length === 0) return { points: null, sure: false, outOfRange: true };
  return { points: inRange[0], sure: strong.length > 0 && all.length === 1, outOfRange: false };
}

const MIN_PRICE = 10_000;
const MAX_PRICE = 50_000_000;

/** Giá (đồng) ghi sớm nhất trong tin. Số trần như "400" thì bỏ qua vì dễ nhầm. */
export function parsePrice(text: string): number | null {
  const t = fold(text);
  let best: { at: number; value: number } | null = null;
  const add = (at: number, value: number) => {
    const v = Math.round(value);
    if (v >= MIN_PRICE && v <= MAX_PRICE && (!best || at < best.at)) best = { at, value: v };
  };
  const n = (s: string) => Number(s.replace(',', '.'));
  for (const m of t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:trieu|tr|cu)(\d{1,3})?(?![a-z0-9])/g)) {
    add(m.index, (n(m[1]) + (m[2] ? Number(m[2]) / 10 ** m[2].length : 0)) * 1_000_000);
  }
  for (const m of t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:k|nghin|ngan|ng)(?![a-z0-9])/g)) add(m.index, n(m[1]) * 1000);
  for (const m of t.matchAll(/(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+)(?![.,]?\d)/g)) add(m.index, Number(m[1].replace(/[.,]/g, '')));
  for (const m of t.matchAll(/(?<![\d.,])(\d{5,8})(?![.,]?\d)/g)) if (Number(m[1]) % 1000 === 0) add(m.index, Number(m[1]));
  return (best as { value: number } | null)?.value ?? null;
}

/** Giá ghi trống đơn vị ngay trước số điểm hoặc ở cuối dòng: "vinhome lb 270" là 270k. Dễ nhầm với số nhà nên chỉ dùng khi tin có ghi điểm. */
export function parseBarePrice(text: string): number | null {
  const t = fold(text.replace(/[\r\n]+/g, ' | '));
  const m = t.match(/(?<![\d.,:/])([1-9]\d0)(?=\s*(?:\||$|sd|fre|[0-5](?:[.,]\d{1,2})?\s*d?(?:iem)?[\s.!]*(?:\||$)))/);
  return m ? Number(m[1]) * 1000 : null;
}

export const formatPoints = (cents: number): string => {
  const s = (Math.abs(cents) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  return cents < 0 ? `-${s}` : s;
};
export const formatSigned = (cents: number): string => (cents > 0 ? `+${formatPoints(cents)}` : formatPoints(cents));
