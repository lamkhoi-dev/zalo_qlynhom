// Quy điểm ra tiền và gợi ý ai chuyển cho ai khi kết số.

export interface Balance {
  memberId: number;
  name: string;
  /** Phần trăm điểm (0,5 điểm = 50). */
  balance: number;
}
export interface Transfer {
  fromId: number | null;
  from: string;
  toId: number | null;
  to: string;
  amount: number;
}

/** Điểm (phần trăm) × giá 1 điểm → đồng. */
export const toMoney = (points: number, pointValue: number): number => Math.round((points * pointValue) / 100);

/**
 * Người âm chuyển cho người dương, ít lần chuyển nhất có thể:
 * cặp nào khớp đúng số tiền thì ghép trước, còn lại ghép người nợ nhiều nhất với người được nhiều nhất.
 * `manager`: thay vì chuyển chéo, ai âm nộp cho quản lý, quản lý trả lại người dương.
 */
export function transfers(rows: Balance[], pointValue: number, manager: string | null = null): Transfer[] {
  const pay = rows.filter((r) => r.balance < 0).map((r) => ({ id: r.memberId, name: r.name, left: toMoney(-r.balance, pointValue) }));
  const get = rows.filter((r) => r.balance > 0).map((r) => ({ id: r.memberId, name: r.name, left: toMoney(r.balance, pointValue) }));
  if (manager !== null) {
    return [
      ...pay.filter((p) => p.left > 0).map((p) => ({ fromId: p.id, from: p.name, toId: null, to: manager, amount: p.left })),
      ...get.filter((g) => g.left > 0).map((g) => ({ fromId: null, from: manager, toId: g.id, to: g.name, amount: g.left })),
    ];
  }
  const out: Transfer[] = [];
  for (const p of pay) {
    const g = get.find((x) => x.left === p.left && x.left > 0);
    if (!g || p.left === 0) continue;
    out.push({ fromId: p.id, from: p.name, toId: g.id, to: g.name, amount: p.left });
    p.left = g.left = 0;
  }
  for (;;) {
    const p = pay.filter((x) => x.left > 0).sort((a, b) => b.left - a.left)[0];
    const g = get.filter((x) => x.left > 0).sort((a, b) => b.left - a.left)[0];
    if (!p || !g) break;
    const amount = Math.min(p.left, g.left);
    out.push({ fromId: p.id, from: p.name, toId: g.id, to: g.name, amount });
    p.left -= amount;
    g.left -= amount;
  }
  return out;
}

/** Bảng CSV mở được bằng Excel (có BOM để giữ tiếng Việt, dấu phẩy, xuống dòng đúng). */
export function csv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    if (v === null) return '';
    if (typeof v === 'number' || /^-?\d+(?:[.,]\d+)?$/.test(v)) return /,/.test(String(v)) ? `"${v}"` : String(v);
    // Chữ bắt đầu bằng = + - @ thì Excel coi là công thức: thêm ' ở đầu.
    const s = /^[=+\-@]/.test(v) ? `'${v}` : v;
    return /[",\n\r;']/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
