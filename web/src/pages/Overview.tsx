import { ChevronRight, CircleAlert } from 'lucide-react';
import { useState } from 'react';
import type { GroupSummary, Overview } from '../api.ts';
import { Page, clock, formatPoints, formatSigned, shortDay } from '../ui.tsx';

export function OverviewPage({ overview: o }: { overview: Overview }) {
  const trips = o.groups.reduce((s, g) => s + g.trips, 0);
  const points = o.groups.reduce((s, g) => s + g.points, 0);
  const negative = o.groups.reduce((s, g) => s + g.negative, 0);
  return (
    <Page title={`Hôm nay ${shortDay(o.day)}`}>
      <p className="-mt-2 mb-5 text-ink-2">
        {o.autoClose ? `Tự chốt điểm lúc ${o.closeTime}.` : `Giờ chốt ${o.closeTime}, đang tắt tự chốt.`} {o.balanceMode === 'daily' ? 'Mỗi ngày tính lại từ 0.' : 'Điểm cộng dồn từ các ngày trước.'}
      </p>

      {o.reviews > 0 && (
        <a href="#/can-xem" className="mb-4 flex items-center gap-3 rounded-lg border border-[#ecd48a] bg-warn-soft px-4 py-3 font-semibold hover:border-ink">
          <CircleAlert size="1.25rem" aria-hidden />
          <span className="flex-1">{o.reviews} tin cần xem lại</span>
          <ChevronRight size="1.125rem" aria-hidden />
        </a>
      )}

      <div className="card mb-4 grid gap-x-8 gap-y-5 p-5 md:grid-cols-[auto_1fr]">
        <dl className="grid grid-cols-3 gap-6 md:grid-cols-1 md:gap-4 md:border-r md:border-line md:pr-10">
          <Stat label="Lịch đã đăng" value={String(trips)} />
          <Stat label="Điểm đã giao" value={formatPoints(points)} />
          <Stat label="Lượt bị âm" value={String(negative)} />
        </dl>
        <WeekChart week={o.week} today={o.today} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {o.groups.map((g) => <GroupCard key={g.id} g={g} />)}
      </div>
    </Page>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="text-3xl font-bold">{value}</dd>
    </div>
  );
}

function GroupCard({ g }: { g: GroupSummary }) {
  return (
    <a href={`#/diem/${g.id}`} className="card flex flex-col p-5 hover:border-navy">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{g.name}</h2>
        <ChevronRight size="1.125rem" className="shrink-0 text-ink-2" aria-hidden />
      </div>
      <p className="mb-4 text-[0.9375rem] text-ink-2">
        {g.trips} lịch, {g.taken} đã có người nhận{g.closedAt !== null && `. Đã chốt ${clock(g.closedAt)}`}
      </p>
      {g.negative === 0 ? (
        <p className="border-t border-line pt-3 text-[0.9375rem] text-ink-2">Chưa ai bị âm điểm.</p>
      ) : (
        <ul className="border-t border-line pt-3">
          {g.lowest.map((m) => (
            <li key={m.id} className="flex justify-between gap-3 py-0.5">
              <span className="truncate">{m.name}</span>
              <span className="num font-semibold text-neg-ink">{formatSigned(m.balance)}</span>
            </li>
          ))}
          {g.negative > g.lowest.length && <li className="pt-1 text-sm text-ink-2">và {g.negative - g.lowest.length} người khác</li>}
        </ul>
      )}
    </a>
  );
}

/** Số lịch 7 ngày: một dãy, một màu. Ghi số ở ngày cao nhất và hôm nay, các ngày khác xem khi trỏ hoặc chọn. */
function WeekChart({ week, today }: { week: Overview['week']; today: string }) {
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(1, ...week.map((d) => d.trips));
  const top = week.findIndex((d) => d.trips === max);
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 text-sm text-ink-2">Số lịch 7 ngày gần đây, tất cả nhóm</figcaption>
      <div className="grid h-36 grid-cols-7 border-b border-[#b9c4cd]">
        {week.map((d, i) => {
          const show = active === d.day || (active === null && (d.day === today || i === top));
          return (
            <div key={d.day} tabIndex={0} role="img" aria-label={`${shortDay(d.day)}: ${d.trips} lịch`} className="group flex h-full flex-col items-center justify-end"
              onPointerEnter={() => setActive(d.day)} onPointerLeave={() => setActive(null)} onFocus={() => setActive(d.day)} onBlur={() => setActive(null)}>
              <span className={`mb-1 text-sm font-semibold ${show ? '' : 'invisible'}`}>{d.trips}</span>
              <span className={`w-6 rounded-t bg-pos ${active === d.day ? 'brightness-115' : ''}`} style={{ height: `${(d.trips / max) * 78}%` }} />
            </div>
          );
        })}
      </div>
      <div className="num grid grid-cols-7 pt-1.5 text-center text-xs text-ink-2" aria-hidden>
        {week.map((d) => <span key={d.day} className={d.day === today ? 'font-bold text-ink' : ''}>{shortDay(d.day)}</span>)}
      </div>
    </figure>
  );
}
