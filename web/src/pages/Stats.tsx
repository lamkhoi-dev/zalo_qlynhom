import { Download } from 'lucide-react';
import { useState } from 'react';
import { useApi } from '../api.ts';
import type { Overview } from '../api.ts';
import { Loaded, Notice, Page, Tabs, addDays, formatPoints, formatSigned, shortDay } from '../ui.tsx';

interface Stats {
  from: string;
  to: string;
  pointValue: number;
  totals: { posted: number; taken: number; cancelled: number; open: number; revenue: number; points: number };
  byDay: { day: string; taken: number; revenue: number }[];
  members: { groupId: number; groupName: string; memberId: number; name: string; given: number; received: number; plus: number; minus: number; adjust: number; net: number; amount: number }[];
}
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

export function StatsPage({ overview }: { overview: Overview }) {
  const [to, setTo] = useState(overview.today);
  const [from, setFrom] = useState(addDays(overview.today, -6));
  const [group, setGroup] = useState(0);
  const query = `from=${from}&to=${to}${group ? `&group=${group}` : ''}`;
  const q = useApi<Stats>(`/stats?${query}`);
  const preset = (days: number) => {
    setTo(overview.today);
    setFrom(addDays(overview.today, -(days - 1)));
  };
  return (
    <Page title="Thống kê">
      <div className="card mb-4 flex flex-wrap items-end gap-3 p-4">
        <div><label htmlFor="f" className="mb-1 block text-sm font-semibold">Từ ngày</label><input id="f" type="date" className="field w-40" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></div>
        <div><label htmlFor="t" className="mb-1 block text-sm font-semibold">Đến ngày</label><input id="t" type="date" className="field w-40" value={to} min={from} max={overview.today} onChange={(e) => e.target.value && setTo(e.target.value)} /></div>
        <div className="flex gap-2">
          <button type="button" className="btn btn-line" onClick={() => preset(7)}>7 ngày</button>
          <button type="button" className="btn btn-line" onClick={() => preset(30)}>30 ngày</button>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <a className="btn btn-line" href={`/api/export.csv?${query}&what=trips`} download><Download size="1rem" aria-hidden /> Tải danh sách lịch</a>
          <a className="btn btn-line" href={`/api/export.csv?${query}&what=members`} download><Download size="1rem" aria-hidden /> Tải điểm theo người</a>
        </div>
      </div>
      {overview.groups.length > 1 && (
        <div className="mb-4"><Tabs label="Nhóm" value={group} onChange={setGroup} items={[{ value: 0, label: 'Tất cả nhóm' }, ...overview.groups.map((g) => ({ value: g.id, label: g.name }))]} /></div>
      )}
      <Loaded q={q}>
        {(s) => (
          <>
            <dl className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Tile label="Lịch đã giao" value={String(s.totals.taken)} note={`trên ${s.totals.posted} lịch đăng`} />
              <Tile label="Lịch huỷ" value={String(s.totals.cancelled)} note={`${s.totals.open} lịch không ai nhận`} />
              <Tile label="Tổng điểm đã giao" value={formatPoints(s.totals.points)} note={s.pointValue > 0 ? vnd(Math.round((s.totals.points * s.pointValue) / 100)) : 'chưa đặt giá điểm'} />
              <Tile label="Tổng giá cuốc đã giao" value={vnd(s.totals.revenue)} note="theo giá ghi trong tin" />
            </dl>
            <div className="grid items-start gap-4 xl:grid-cols-[2fr_1fr]">
              <section className="card overflow-x-auto">
                <h2 className="px-4 pt-4 pb-2 text-lg font-bold">Theo người · {shortDay(s.from)} đến {shortDay(s.to)}</h2>
                {s.members.length === 0 ? <p className="px-4 pb-5 text-ink-2">Khoảng này chưa có lịch nào.</p> : (
                  <table className="w-full min-w-[36rem] text-[0.9375rem]">
                    <thead className="border-y border-line bg-sunk text-left text-sm text-ink-2">
                      <tr><th className="px-4 py-2 font-semibold">Người</th><th className="px-2 text-right font-semibold">Giao</th><th className="px-2 text-right font-semibold">Nhận</th><th className="px-2 text-right font-semibold">Điểm</th>{s.pointValue > 0 && <th className="px-4 text-right font-semibold">Tiền</th>}</tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {s.members.map((m) => (
                        <tr key={`${m.groupId}-${m.memberId}`}>
                          <td className="px-4 py-2.5"><b className="font-semibold">{m.name}</b>{group === 0 && overview.groups.length > 1 && <span className="text-sm text-ink-2"> · {m.groupName}</span>}</td>
                          <td className="num px-2 text-right">{m.given}</td>
                          <td className="num px-2 text-right">{m.received}</td>
                          <td className={`num px-2 text-right font-bold ${m.net < 0 ? 'text-neg-ink' : m.net > 0 ? 'text-pos' : ''}`}>{formatSigned(m.net)}</td>
                          {s.pointValue > 0 && <td className="num px-4 text-right">{m.amount < 0 ? '−' : ''}{vnd(Math.abs(m.amount))}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
              <section className="card p-4">
                <h2 className="mb-2 text-lg font-bold">Theo ngày</h2>
                {s.byDay.length === 0 ? <p className="text-ink-2">Chưa có lịch nào.</p> : (
                  <ul className="divide-y divide-line">
                    {[...s.byDay].reverse().map((d) => (
                      <li key={d.day} className="flex justify-between gap-3 py-2"><span className="font-semibold">{shortDay(d.day)}</span><span className="num text-ink-2">{d.taken} lịch · {vnd(d.revenue)}</span></li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
            {s.members.length > 0 && <p className="mt-3 text-sm text-ink-2">“Giao” là số lịch đã được “ok ib”. File tải về mở được bằng Excel.</p>}
          </>
        )}
      </Loaded>
      {from > to && <Notice tone="error">Ngày bắt đầu phải trước ngày kết thúc.</Notice>}
    </Page>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="card p-4">
      <dt className="text-sm font-semibold text-ink-2">{label}</dt>
      <dd className="num mt-1 text-2xl font-bold">{value}</dd>
      <dd className="text-sm text-ink-2">{note}</dd>
    </div>
  );
}
