import { ArrowRight, Check } from 'lucide-react';
import { useState } from 'react';
import { post, useApi } from '../api.ts';
import type { Overview } from '../api.ts';
import { DayPicker, Loaded, Notice, Page, Tabs, dateTime, formatSigned, shortDay, useAction } from '../ui.tsx';

interface Settle {
  day: string;
  pointValue: number;
  payTo: 'positive' | 'manager';
  manager: string;
  closedAt: number | null;
  rows: { memberId: number; name: string; balance: number; amount: number; paidAt: number | null; paidAmount: number | null }[];
  transfers: { fromId: number | null; from: string; toId: number | null; to: string; amount: number }[];
}
const vnd = (n: number) => `${Math.abs(n).toLocaleString('vi-VN')}đ`;

export function SettlePage({ overview, group }: { overview: Overview; group: number | null }) {
  const groupId = overview.groups.find((g) => g.id === group)?.id ?? overview.groups[0]?.id;
  const [day, setDay] = useState(overview.today);
  if (groupId === undefined) return <Page title="Kết số"><Notice>Chưa có nhóm nào.</Notice></Page>;
  return (
    <Page title="Kết số" actions={<DayPicker day={day} today={overview.today} onChange={setDay} />}>
      <div className="mb-4">
        <Tabs label="Nhóm" value={groupId} items={overview.groups.map((g) => ({ value: g.id, label: g.name }))} onChange={(id) => (location.hash = `#/ket-so/${id}`)} />
      </div>
      <SettleView groupId={groupId} day={day} />
    </Page>
  );
}

function SettleView({ groupId, day }: { groupId: number; day: string }) {
  const q = useApi<Settle>(`/groups/${groupId}/settle?day=${day}`);
  return (
    <Loaded q={q}>
      {(s) => {
        const money = s.pointValue > 0;
        const owe = s.rows.filter((r) => r.balance < 0);
        const done = s.rows.filter((r) => r.paidAt !== null).length;
        return (
          <div className="grid items-start gap-4 xl:grid-cols-[1.3fr_1fr]">
            <section className="card overflow-hidden">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
                <h2 className="text-lg font-bold">Ngày {shortDay(s.day)}</h2>
                <p className="text-sm text-ink-2">{s.closedAt ? `Đã chốt lúc ${dateTime(s.closedAt)}` : 'Chưa chốt, số còn thay đổi'} · {done}/{s.rows.length} người đã xong</p>
              </div>
              {!money && <div className="p-4 pb-0"><Notice>Chưa đặt giá 1 điểm nên chỉ hiện điểm. Đặt giá ở <a className="font-semibold underline" href="#/cai-dat">Cài đặt</a> để tính ra tiền.</Notice></div>}
              {s.rows.length === 0 ? <p className="px-4 py-6 text-center text-ink-2">Ngày này không ai âm dương điểm.</p> : (
                <ul className="divide-y divide-line">
                  {s.rows.map((r) => <Line key={r.memberId} r={r} groupId={groupId} day={s.day} money={money} />)}
                </ul>
              )}
            </section>
            {money && (
              <section className="card p-4">
                <h2 className="mb-1 text-lg font-bold">Gợi ý chuyển tiền</h2>
                <p className="mb-3 text-sm text-ink-2">
                  {s.payTo === 'manager' ? `Người âm nộp cho ${s.manager}, ${s.manager} trả lại người dương.` : `${owe.length} người âm chuyển thẳng cho người dương, ít lần chuyển nhất.`}
                </p>
                {s.transfers.length === 0 ? <p className="text-ink-2">Không có khoản nào.</p> : (
                  <ul className="space-y-2">
                    {s.transfers.map((t, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-x-2 rounded-lg bg-sunk px-3 py-2.5">
                        <b className="font-semibold">{t.from}</b>
                        <ArrowRight size="1rem" className="text-ink-2" aria-label="chuyển cho" />
                        <b className="font-semibold">{t.to}</b>
                        <span className="num ml-auto font-bold">{vnd(t.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        );
      }}
    </Loaded>
  );
}

function Line({ r, groupId, day, money }: { r: Settle['rows'][number]; groupId: number; day: string; money: boolean }) {
  const { busy, error, run } = useAction();
  const neg = r.balance < 0;
  const paid = r.paidAt !== null;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{r.name}</p>
        <p className="text-sm text-ink-2">{paid ? `${neg ? 'Đã trả' : 'Đã nhận'} ${money ? vnd(r.paidAmount ?? 0) + ' ' : ''}lúc ${dateTime(r.paidAt!)}` : neg ? 'Chưa trả' : 'Chưa nhận'}</p>
        {paid && money && r.paidAmount !== null && r.paidAmount !== Math.abs(r.amount) && (
          <p className="text-sm font-semibold text-neg-ink">
            Lịch đã sửa sau khi {neg ? 'trả' : 'nhận'}: {Math.abs(r.amount) > r.paidAmount ? `còn ${neg ? 'phải trả' : 'được nhận'} thêm` : `phải ${neg ? 'nhận lại' : 'trả lại'}`} {vnd(Math.abs(Math.abs(r.amount) - r.paidAmount))}
          </p>
        )}
        {error && <p className="text-sm text-neg-ink">{error}</p>}
      </div>
      <div className="text-right">
        <p className={`num text-lg font-bold ${neg ? 'text-neg-ink' : 'text-pos'}`}>{formatSigned(r.balance)} điểm</p>
        {money && <p className="num text-sm text-ink-2">{neg ? 'Phải trả' : 'Được nhận'} {vnd(r.amount)}</p>}
      </div>
      <button type="button" aria-pressed={paid} disabled={busy} onClick={() => run(() => post(`/groups/${groupId}/payments`, { day, memberId: r.memberId, paid: !paid }))}
        className={`btn min-w-28 ${paid ? 'btn-main' : 'btn-line'}`}>
        {paid && <Check size="1rem" aria-hidden />}{neg ? 'Đã trả' : 'Đã nhận'}
      </button>
    </li>
  );
}
