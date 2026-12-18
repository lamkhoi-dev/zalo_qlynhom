import { ArrowRight, Pencil } from 'lucide-react';
import { useState } from 'react';
import { patch, useApi } from '../api.ts';
import type { Board, Overview, Trip } from '../api.ts';
import { DayPicker, Loaded, Modal, Notice, Page, Plate, Tabs, clock, formatPoints, money, readNumber, useAction } from '../ui.tsx';


export function TripsPage({ overview }: { overview: Overview }) {
  const [day, setDay] = useState(overview.today);
  const [group, setGroup] = useState(0);
  const [editing, setEditing] = useState<Trip | null>(null);
  const q = useApi<Trip[]>(`/trips?day=${day}${group ? `&group=${group}` : ''}`);
  return (
    <Page title="Cuốc" actions={<DayPicker day={day} today={overview.today} onChange={setDay} />}>
      <div className="mb-4"><Tabs label="Nhóm" value={group} onChange={setGroup} items={[{ value: 0, label: 'Tất cả' }, ...overview.groups.map((g) => ({ value: g.id, label: g.name }))]} /></div>
      <Loaded q={q}>
        {(trips) =>
          trips.length === 0 ? <Notice>Ngày này chưa có lịch nào.</Notice> : (
            <ul className="card divide-y divide-line">
              {trips.map((t) => (
                <li key={t.id} className="grid grid-cols-[auto_1fr_auto] items-start gap-x-4 gap-y-1 px-4 py-3.5">
                  <Plate points={t.points} off={t.status === 'cancelled'} />
                  <div className="min-w-0">
                    <p className={`break-words ${t.status === 'cancelled' ? 'text-ink-2 line-through' : ''}`}>{t.text}</p>
                    <TripPeople t={t} />
                    <p className="mt-0.5 text-sm text-ink-2">{clock(t.ts)} · {t.groupName} · {money(t.price)}</p>
                  </div>
                  <button type="button" className="grid size-10 place-items-center rounded-lg text-ink-2 hover:bg-sunk hover:text-ink" aria-label={`Sửa lịch của ${t.giver}`} onClick={() => setEditing(t)}><Pencil size="1.0625rem" /></button>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
      {editing && <TripDialog trip={editing} onClose={() => setEditing(null)} />}
    </Page>
  );
}

export function TripPeople({ t }: { t: Trip }) {
  const waiting = t.claims.filter((c) => c.active).map((c) => c.name).join(', ');
  return (
    <>
    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[0.9375rem]">
      <b className="font-semibold">{t.giver}</b>
      <ArrowRight size="0.9375rem" className="text-ink-2" aria-label="giao cho" />
      {t.status === 'cancelled' ? <span className="text-ink-2">Đã huỷ{t.messageState === 'recalled' && ', tin bị thu hồi'}</span>
        : t.receiver ? <><b className="font-semibold">{t.receiver}</b>{t.decidedBy === 'admin' && <span className="text-sm text-ink-2">(quản lý chọn)</span>}</>
        : waiting ? <span className="text-ink-2"><b className="font-semibold text-ink">{waiting}</b> xin nhận, chờ người giao “ok ib”</span>
        : <span className="text-ink-2">Chưa có ai nhận</span>}
    </p>
    {t.pendingKind && t.status === 'taken' && (
      <span className="mt-1 inline-block rounded-md bg-warn-soft px-2 py-0.5 text-sm font-semibold">
        {t.receiver} {t.pendingKind === 'cancel' ? 'báo lịch huỷ' : 'trả lịch'}, chờ {t.giver} xác nhận
      </span>
    )}
    </>
  );
}

export function TripDialog({ trip: t, onClose }: { trip: Trip; onClose: () => void }) {
  const [points, setPoints] = useState(t.points === null ? '' : formatPoints(t.points));
  const [receiver, setReceiver] = useState(String(t.receiverId ?? ''));
  const { busy, error, run } = useAction();
  const board = useApi<Board>(`/groups/${t.groupId}/board?day=${t.day}`);
  const claimed = new Set(t.claims.map((c) => c.id));
  const others = (board.data?.rows ?? []).filter((r) => r.memberId !== t.giverId && !claimed.has(r.memberId)).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const save = async (body: object) => {
    if (await run(() => patch(`/trips/${t.id}`, body))) onClose();
  };
  return (
    <Modal title={`Lịch của ${t.giver}`} onClose={onClose}>
      <p className="mb-4 rounded-lg bg-sunk px-3 py-2.5">{t.text}</p>
      {t.status === 'cancelled' ? (
        <div className="space-y-4">
          <p className="text-ink-2">Lịch này đã huỷ, điểm đã hoàn.</p>
          {error && <Notice tone="error">{error}</Notice>}
          <button type="button" className="btn btn-line w-full" disabled={busy} onClick={() => save({ cancelled: false })}>Khôi phục lịch</button>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          void save({ ...(points.trim() ? { points: readNumber(points) } : {}), ...(receiver !== String(t.receiverId ?? '') ? { receiverId: receiver || null } : {}) });
        }}>
          <div className="grid grid-cols-[6rem_1fr] gap-3">
            <div><label htmlFor="tp" className="mb-1 block text-sm font-semibold">Điểm</label><input id="tp" inputMode="decimal" className="field" value={points} onChange={(e) => setPoints(e.target.value)} /></div>
            <div>
              <label htmlFor="tr" className="mb-1 block text-sm font-semibold">Người nhận</label>
              <select id="tr" className="field" value={receiver} onChange={(e) => setReceiver(e.target.value)}>
                <option value="">Chưa có</option>
                {t.claims.length > 0 && <optgroup label="Đã xin nhận">{t.claims.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (đã bỏ)'}</option>)}</optgroup>}
                <optgroup label="Người khác trong nhóm">{others.map((r) => <option key={r.memberId} value={r.memberId}>{r.name}</option>)}</optgroup>
              </select>
            </div>
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex gap-2">
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => save({ cancelled: true })}>Huỷ lịch, hoàn điểm</button>
            <button className="btn btn-main flex-1" disabled={busy}>Lưu</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
