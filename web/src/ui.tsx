import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { addDays, shortDay } from '../../server/core/day.ts';
import { formatPoints, formatSigned } from '../../server/core/points.ts';

export { addDays, formatPoints, formatSigned, shortDay };

export const money = (v: number | null): string => (v === null ? 'Không ghi giá' : `${v.toLocaleString('vi-VN')}đ`);
const VN = { timeZone: 'Asia/Ho_Chi_Minh' } as const;
export const clock = (ts: number): string => new Date(ts).toLocaleTimeString('vi-VN', { ...VN, hour: '2-digit', minute: '2-digit' });
export const dateTime = (ts: number): string => `${clock(ts)} ngày ${shortDay(new Date(ts).toLocaleDateString('en-CA', VN))}`;

/** Nhập "0,5" hoặc "0.5". */
export const readNumber = (s: string): number => (s.trim() === '' ? NaN : Number(s.trim().replace(',', '.')));

export function Plate({ points, off }: { points: number | null; off?: boolean }) {
  if (points === null) return <span className="plate plate-empty" title="Tin không ghi điểm">?</span>;
  return <span className={`plate ${off ? 'plate-off' : ''}`} title={`${formatPoints(points)} điểm`}>{formatPoints(points)}</span>;
}

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[104rem] px-4 pt-4 pb-28 md:px-8 md:pt-7 md:pb-10">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function Notice({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'error' | 'warn' }) {
  const cls = { plain: 'bg-sunk border-line text-ink-2', error: 'bg-neg-soft border-[#efc3bf] text-neg-ink', warn: 'bg-warn-soft border-[#ecd48a] text-ink' }[tone];
  return <div role={tone === 'error' ? 'alert' : undefined} className={`rounded-lg border px-4 py-3 text-[0.9375rem] ${cls}`}>{children}</div>;
}

/** Bọc phần phụ thuộc dữ liệu: đang tải, lỗi, hoặc có dữ liệu (mờ đi khi đang đổi bộ lọc). */
export function Loaded<T>({ q, children }: { q: { data: T | null; error: string | null; stale: boolean }; children: (d: T) => ReactNode }) {
  if (q.data === null) return q.error ? <Notice tone="error">{q.error}</Notice> : <p className="py-10 text-center text-ink-2">Đang tải…</p>;
  return (
    <div className={`transition-opacity ${q.stale ? 'opacity-50' : ''}`}>
      {q.error && <div className="mb-3"><Notice tone="error">{q.error}. Đang hiện số liệu cũ.</Notice></div>}
      {children(q.data)}
    </div>
  );
}

export function Tabs<T extends string | number>({ items, value, onChange, label }: { items: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
      {items.map((it) => (
        <button key={it.value} type="button" aria-pressed={it.value === value} onClick={() => onChange(it.value)}
          className={`min-h-10 shrink-0 rounded-lg border px-3.5 text-[0.9375rem] font-semibold ${it.value === value ? 'border-navy bg-navy text-white' : 'border-line bg-surface text-ink hover:border-[#b9c4cd]'}`}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function DayPicker({ day, today, onChange }: { day: string; today: string; onChange: (d: string) => void }) {
  return (
    <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-0.5">
      <button type="button" className="grid size-9 place-items-center rounded-md hover:bg-sunk" aria-label="Ngày trước" onClick={() => onChange(addDays(day, -1))}><ChevronLeft size="1.125rem" /></button>
      <label className="relative min-w-28 cursor-pointer text-center text-[0.9375rem] font-semibold">
        {day === today ? `Hôm nay ${shortDay(day)}` : `Ngày ${shortDay(day)}`}
        <input type="date" aria-label="Chọn ngày" className="absolute inset-0 cursor-pointer opacity-0" value={day} max={today} onClick={(e) => e.currentTarget.showPicker?.()} onChange={(e) => e.target.value && e.target.value <= today && onChange(e.target.value)} />
      </label>
      <button type="button" className="grid size-9 place-items-center rounded-md hover:bg-sunk" aria-label="Ngày sau" disabled={day >= today} onClick={() => onChange(addDays(day, 1))}><ChevronRight size="1.125rem" /></button>
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()} aria-label={title}
      className="w-[min(30rem,calc(100vw-2rem))] rounded-xl bg-surface p-0 text-ink shadow-2xl">
      <div className="p-5">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" aria-label="Đóng" className="-mt-1.5 -mr-1.5 grid size-9 place-items-center rounded-md hover:bg-sunk" onClick={() => ref.current!.close()}><X size="1.125rem" /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** Sáng lên một lúc khi `value` đổi, không sáng lúc mới mở trang. */
export function Flash({ value, className = '', children }: { value: string | number; className?: string; children: ReactNode }) {
  const [seen, setSeen] = useState({ value, n: 0 });
  if (seen.value !== value) setSeen({ value, n: seen.n + 1 });
  return <span key={seen.n} className={`${className} ${seen.n > 0 ? 'bump' : ''}`}>{children}</span>;
}

/** Chạy một thao tác gửi lên máy chủ: khoá nút trong lúc chạy, giữ lỗi để hiện ra. */
export function useAction(): { busy: boolean; error: string | null; run: (fn: () => Promise<unknown>) => Promise<boolean> } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}
