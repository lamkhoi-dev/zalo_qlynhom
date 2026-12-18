import { ArrowLeftRight, ChevronDown, Lock } from 'lucide-react';
import { useState } from 'react';
import { post, useApi } from '../api.ts';
import type { Board, BoardRow, Entry, Overview } from '../api.ts';
import { DayPicker, Flash, Loaded, Modal, Notice, Page, Tabs, clock, dateTime, formatSigned, readNumber, shortDay, useAction } from '../ui.tsx';

export function BoardPage({ overview, group }: { overview: Overview; group: number | null }) {
  const groupId = overview.groups.find((g) => g.id === group)?.id ?? overview.groups[0]?.id;
  const [day, setDay] = useState(overview.today);
  const [dialog, setDialog] = useState<'adjust' | 'close' | null>(null);
  if (groupId === undefined) return <Page title="Bảng điểm"><Notice>Chưa có nhóm nào.</Notice></Page>;
  return (
    <Page title="Bảng điểm" actions={<DayPicker day={day} today={overview.today} onChange={setDay} />}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Nhóm" value={groupId} items={overview.groups.map((g) => ({ value: g.id, label: g.name }))} onChange={(id) => (location.hash = `#/diem/${id}`)} />
        {day === overview.today && (
          <div className="flex gap-2">
            <button type="button" className="btn btn-line" onClick={() => setDialog('adjust')}><ArrowLeftRight size="1.0625rem" aria-hidden /> Cộng, trừ tay</button>
            <button type="button" className="btn btn-main" onClick={() => setDialog('close')}><Lock size="1rem" aria-hidden /> Chốt ngay</button>
          </div>
        )}
      </div>
      <BoardTable groupId={groupId} day={day} dialog={dialog} onClose={() => setDialog(null)} />
    </Page>
  );
}

function BoardTable({ groupId, day, dialog, onClose }: { groupId: number; day: string; dialog: 'adjust' | 'close' | null; onClose: () => void }) {
  const q = useApi<Board>(`/groups/${groupId}/board?day=${day}`);
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  return (
    <Loaded q={q}>
      {(b) => {
        // Nhóm thật có cả trăm người: mặc định chỉ hiện ai có lịch hoặc có điểm.
        const busy = b.rows.filter((r) => r.given > 0 || r.received > 0 || r.balance !== 0 || r.adjust !== 0);
        const rows = all ? b.rows : busy;
        return (
        <>
          {b.closedAt !== null && (
            <div className="mb-4">
              <Notice tone={b.changedAfterClose ? 'warn' : 'plain'}>
                Ngày {shortDay(b.day)} đã chốt lúc {dateTime(b.closedAt)}.{b.changedAfterClose && ' Sau khi chốt có lịch bị sửa hoặc huỷ, nên số dưới đây khác với số đã báo.'}
                {b.changedAfterClose && <Resend groupId={groupId} day={b.day} />}
              </Notice>
            </div>
          )}
          <div className="card overflow-hidden">
            <div className="grid grid-cols-[1fr_4.5rem_1.25rem] items-center gap-3 border-b border-line bg-sunk px-4 py-2.5 text-sm font-semibold text-ink-2 md:grid-cols-[minmax(9rem,1.3fr)_2fr_3.5rem_3.5rem_4.5rem_1.25rem]">
              <span>Thành viên</span>
              <span className="hidden grid-cols-2 md:grid"><span className="pr-2 text-right">Âm</span><span className="pl-2">Dư</span></span>
              <span className="hidden text-right md:block">Giao</span>
              <span className="hidden text-right md:block">Nhận</span>
              <span className="text-right">Điểm</span>
              <span />
            </div>
            <ul className="divide-y divide-line">
              {rows.length === 0 && <li className="px-4 py-6 text-center text-ink-2">Ngày này chưa ai có điểm.</li>}
              {rows.map((r) => (
                <Row key={r.memberId} r={r} max={Math.max(100, ...b.rows.map((x) => Math.abs(x.balance)))} groupId={groupId} day={b.day} cumulative={b.balanceMode === 'cumulative'}
                  open={open === r.memberId} onToggle={() => setOpen(open === r.memberId ? null : r.memberId)} />
              ))}
            </ul>
            {b.rows.length > busy.length && <button type="button" className="w-full border-t border-line px-4 py-3 font-semibold text-navy hover:bg-sunk" onClick={() => setAll(!all)}>{all ? 'Ẩn người chưa có lịch' : `Hiện thêm ${b.rows.length - busy.length} người chưa có lịch`}</button>}
          </div>
          {dialog === 'adjust' && <AdjustDialog groupId={groupId} rows={b.rows} onClose={onClose} />}
          {dialog === 'close' && <CloseDialog groupId={groupId} day={b.day} rows={b.rows} closed={b.closedAt !== null} onClose={onClose} />}
        </>
        );
      }}
    </Loaded>
  );
}

function Row({ r, max, groupId, day, cumulative, open, onToggle }: { r: BoardRow; max: number; groupId: number; day: string; cumulative: boolean; open: boolean; onToggle: () => void }) {
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={onToggle}
        className="grid w-full grid-cols-[1fr_4.5rem_1.25rem] items-center gap-3 px-4 py-3 text-left hover:bg-sunk md:grid-cols-[minmax(9rem,1.3fr)_2fr_3.5rem_3.5rem_4.5rem_1.25rem]">
        <span className="min-w-0">
          <span className="block truncate font-semibold">{r.name}{r.role === 'admin' && <span className="ml-2 text-sm font-medium text-ink-2">Quản trị nhóm</span>}</span>
          <span className="block text-sm text-ink-2 md:hidden">Giao {r.given}, nhận {r.received}</span>
        </span>
        <PointBar value={r.balance} max={max} />
        <span className="num hidden text-right md:block">{r.given}</span>
        <span className="num hidden text-right md:block">{r.received}</span>
        <Flash value={r.balance} className={`num rounded px-1 text-right text-lg font-bold ${r.balance < 0 ? 'text-neg-ink' : ''}`}>{formatSigned(r.balance)}</Flash>
        <ChevronDown size="1.125rem" aria-hidden className={`text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="border-t border-line bg-sunk px-4 py-3">
          {cumulative && <p className="mb-2 text-sm text-ink-2">Trong ngày {formatSigned(r.net)}, các ngày trước {formatSigned(r.balance - r.net)}.</p>}
          <Entries groupId={groupId} memberId={r.memberId} day={day} />
        </div>
      )}
    </li>
  );
}

/** Thanh hai chiều quanh mốc 0: âm sang trái, dư sang phải. Số chính xác nằm ở cột Điểm cùng dòng. */
function PointBar({ value, max }: { value: number; max: number }) {
  const w = `${(Math.abs(value) / max) * 100}%`;
  return (
    <span className="hidden h-5 grid-cols-2 md:grid" aria-hidden>
      <span className="flex items-center justify-end border-r border-[#b9c4cd]">{value < 0 && <span className="h-3 rounded-l bg-neg" style={{ width: w }} />}</span>
      <span className="flex items-center">{value > 0 && <span className="h-3 rounded-r bg-pos" style={{ width: w }} />}</span>
    </span>
  );
}

function Entries({ groupId, memberId, day }: { groupId: number; memberId: number; day: string }) {
  const q = useApi<Entry[]>(`/groups/${groupId}/members/${memberId}/entries?day=${day}`);
  return (
    <Loaded q={q}>
      {(rows) =>
        rows.length === 0 ? <p className="text-[0.9375rem] text-ink-2">Không có dòng điểm nào trong ngày này.</p> : (
          <ul className="space-y-2">
            {rows.map((e) => (
              <li key={e.id} className="grid grid-cols-[3rem_1fr_auto] gap-3 text-[0.9375rem]">
                <span className="num text-ink-2">{clock(e.ts)}</span>
                <span className="min-w-0">
                  <span className="font-medium">{e.reason}</span>{e.other && <span className="text-ink-2"> · với {e.other}</span>}
                  {e.text && <span className="block truncate text-ink-2">{e.text}</span>}
                </span>
                <span className={`num font-semibold ${e.delta < 0 ? 'text-neg-ink' : ''}`}>{formatSigned(e.delta)}</span>
              </li>
            ))}
          </ul>
        )
      }
    </Loaded>
  );
}

function AdjustDialog({ groupId, rows, onClose }: { groupId: number; rows: BoardRow[]; onClose: () => void }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [points, setPoints] = useState('0,5');
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const people = [...rows].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const select = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">{label}</label>
      <select id={id} className="field" value={value} onChange={(e) => set(e.target.value)}>
        <option value="">Không có</option>
        {people.map((p) => <option key={p.memberId} value={p.memberId}>{p.name}</option>)}
      </select>
    </div>
  );
  return (
    <Modal title="Cộng, trừ điểm bằng tay" onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => post('/adjust', { groupId, fromId: from || null, toId: to || null, points: readNumber(points), note }))) onClose();
      }}>
        <p className="text-[0.9375rem] text-ink-2">Chọn cả hai người để chuyển điểm (san điểm), hoặc chỉ một người để cộng hay trừ.</p>
        <div className="grid grid-cols-2 gap-3">{select('from', 'Người bị trừ', from, setFrom)}{select('to', 'Người được cộng', to, setTo)}</div>
        <div className="grid grid-cols-[6rem_1fr] gap-3">
          <div><label htmlFor="pts" className="mb-1 block text-sm font-semibold">Số điểm</label><input id="pts" inputMode="decimal" className="field" value={points} onChange={(e) => setPoints(e.target.value)} /></div>
          <div><label htmlFor="note" className="mb-1 block text-sm font-semibold">Lý do</label><input id="note" className="field" maxLength={200} placeholder="Ví dụ: san điểm" value={note} onChange={(e) => setNote(e.target.value)} /></div>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <button className="btn btn-main w-full" disabled={busy}>Lưu</button>
      </form>
    </Modal>
  );
}

function CloseDialog({ groupId, day, rows, closed, onClose }: { groupId: number; day: string; rows: BoardRow[]; closed: boolean; onClose: () => void }) {
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState<number | null>(null);
  const negative = rows.filter((r) => r.balance < 0).length;
  return (
    <Modal title={`Chốt điểm ngày ${shortDay(day)}`} onClose={onClose}>
      {sent !== null ? (
        <div className="space-y-4">
          <p>Đã chốt và soạn {sent} tin báo điểm. Tool đang chỉ đọc nên chưa gửi tin nào ra Zalo.</p>
          <a href="#/tin-bao" className="btn btn-main w-full">Xem tin báo</a>
        </div>
      ) : closed ? (
        <Notice>Ngày này đã chốt rồi. Lịch mới đang tính sang ngày kế.</Notice>
      ) : (
        <div className="space-y-4">
          <p>Đang có {negative} người âm điểm. Chốt xong thì lịch mới trong hôm nay sẽ tính sang ngày mai, và không mở lại ngày này được.</p>
          {error && <Notice tone="error">{error}</Notice>}
          <button type="button" className="btn btn-main w-full" disabled={busy} onClick={() => run(async () => setSent((await post<{ messages: number }>(`/groups/${groupId}/close`, { day })).messages))}>Chốt điểm</button>
        </div>
      )}
    </Modal>
  );
}

/** Ngày đã chốt mà sau đó có sửa: soạn lại tin báo "(Cập nhật)" theo số mới. */
function Resend({ groupId, day }: { groupId: number; day: string }) {
  const { busy, error, run } = useAction();
  const [n, setN] = useState<number | null>(null);
  return (
    <span className="mt-2 flex flex-wrap items-center gap-3">
      <button type="button" className="btn btn-line" disabled={busy || n !== null} onClick={() => run(async () => setN((await post<{ messages: number }>(`/groups/${groupId}/resend`, { day })).messages))}>Soạn lại tin báo theo số mới</button>
      {n !== null && <span role="status">Đã soạn {n} tin, xem ở mục <a className="font-semibold underline" href="#/tin-bao">Tin báo</a>.</span>}
      {error && <span className="text-neg-ink">{error}</span>}
    </span>
  );
}
