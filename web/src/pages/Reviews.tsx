import { useState } from 'react';
import { patch, post, useApi } from '../api.ts';
import type { Review, ReviewCode, Trip } from '../api.ts';
import { Loaded, Notice, Page, Plate, clock, formatPoints, useAction } from '../ui.tsx';
import { TripDialog, TripPeople } from './Trips.tsx';

const REASON: Record<ReviewCode, (r: Review) => string> = {
  unsure_points: (r) => (r.trip?.points != null ? `Không chắc số điểm, đang tính tạm ${formatPoints(r.trip.points)}` : 'Không chắc số điểm'),
  out_of_range: () => 'Điểm ghi trong tin cao hơn mức cho phép, chưa tính',
  no_points: () => 'Đã có người nhận nhưng tin không ghi điểm, chưa tính',
  cancel_request: () => 'Người giao báo huỷ, điểm chưa hoàn',
  released: () => 'Người nhận đã bỏ hoặc bị từ chối, điểm đã hoàn',
  loose_cancel: () => 'Báo huỷ nhưng không trả lời vào lịch nào, chưa xử lý',
  ib_no_trip: () => 'Đã “ok ib” nhưng tool không nhận ra đây là lịch, chưa tính điểm',
  transfer: () => 'Tin san điểm, chưa có luật nên chưa tính',
  receiver_cancel: (r) => `${r.sender} báo lịch huỷ, chờ ${r.trip?.giver ?? 'người giao'} trả lời “ok huỷ”. Điểm vẫn đang tính`,
  receiver_return: (r) => `${r.sender} trả lịch, chờ ${r.trip?.giver ?? 'người giao'} trả lời “ok”. Điểm vẫn đang tính`,
  receiver_recalled: (r) => `${r.sender} thu hồi câu nhận sau khi đã được “ok ib”. Điểm vẫn giữ`,
  ib_unclear: () => 'Người giao “ok ib” vào chính tin lịch, có nhiều người xin nhận nên không biết giao ai',
};

export function ReviewsPage() {
  const q = useApi<Review[]>('/reviews');
  const [editing, setEditing] = useState<Trip | null>(null);
  return (
    <Page title="Cần xem lại">
      <Loaded q={q}>
        {(rows) =>
          rows.length === 0 ? <Notice>Không còn tin nào cần xem. Tool sẽ đưa vào đây những tin nó không chắc.</Notice> : (
            <ul className="grid gap-3 lg:grid-cols-2">{rows.map((r) => <Card key={r.id} r={r} onEdit={setEditing} />)}</ul>
          )
        }
      </Loaded>
      {editing && <TripDialog trip={editing} onClose={() => setEditing(null)} />}
    </Page>
  );
}

function Card({ r, onEdit }: { r: Review; onEdit: (t: Trip) => void }) {
  const { busy, error, run } = useAction();
  const done = () => run(() => post(`/reviews/${r.id}/done`));
  return (
    <li className="card flex flex-col p-4">
      <p className="mb-3 font-semibold">{REASON[r.code](r)}</p>
      <div className="mb-4 flex items-start gap-3 rounded-lg bg-sunk p-3">
        {r.trip && <Plate points={r.trip.points} />}
        <div className="min-w-0">
          <p className="break-words">{r.text}</p>
          {r.trip ? <TripPeople t={r.trip} /> : <p className="mt-1 text-[0.9375rem] font-semibold">{r.sender}</p>}
          <p className="text-sm text-ink-2">{clock(r.ts)} · {r.groupName}</p>
        </div>
      </div>
      {r.candidates.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 text-sm font-semibold text-ink-2">Có thể là lịch nào dưới đây:</p>
          <ul className="space-y-2">
            {r.candidates.map((t) => (
              <li key={t.id} className="flex items-center gap-3 rounded-lg border border-line p-2.5">
                <Plate points={t.points} />
                <span className="min-w-0 flex-1"><span className="block truncate">{t.text}</span><span className="text-sm text-ink-2">{clock(t.ts)}{t.receiver ? ` · ${t.receiver} nhận` : ' · chưa ai nhận'}</span></span>
                <button type="button" className="btn btn-danger" disabled={busy} onClick={() => run(async () => {
                  await patch(`/trips/${t.id}`, { cancelled: true });
                  await post(`/reviews/${r.id}/done`);
                })}>Huỷ lịch này</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <div className="mb-3"><Notice tone="error">{error}</Notice></div>}
      <div className="mt-auto flex flex-wrap gap-2">
        {(r.code === 'receiver_cancel' || r.code === 'receiver_return') && (
          <>
            <button type="button" className="btn btn-main" disabled={busy} onClick={() => run(() => post(`/trips/${r.trip!.id}/pending`, { accept: true }))}>
              {r.code === 'receiver_cancel' ? 'Huỷ lịch, hoàn điểm' : 'Mở lại lịch, hoàn điểm'}
            </button>
            <button type="button" className="btn btn-line" disabled={busy} onClick={() => run(() => post(`/trips/${r.trip!.id}/pending`, { accept: false }))}>Giữ nguyên</button>
          </>
        )}
        {r.code === 'cancel_request' && <button type="button" className="btn btn-main" disabled={busy} onClick={() => run(() => patch(`/trips/${r.trip!.id}`, { cancelled: true }))}>Huỷ lịch, hoàn điểm</button>}
        {r.code === 'unsure_points' && <button type="button" className="btn btn-main" disabled={busy} onClick={done}>Đúng {formatPoints(r.trip!.points!)} điểm</button>}
        {r.trip && !['cancel_request', 'receiver_cancel', 'receiver_return'].includes(r.code) && (
          <button type="button" className={`btn ${r.code === 'unsure_points' || r.code === 'receiver_recalled' ? 'btn-line' : 'btn-main'}`} onClick={() => onEdit(r.trip!)}>
            {r.code === 'released' || r.code === 'ib_unclear' ? 'Chọn người nhận' : 'Sửa lịch'}
          </button>
        )}
        {(r.code === 'transfer' || r.code === 'ib_no_trip') && <a className="btn btn-main" href={`#/diem/${r.groupId}`}>Mở bảng điểm để {r.code === 'transfer' ? 'chuyển' : 'cộng tay'}</a>}
        {r.code === 'loose_cancel' && <a className="btn btn-main" href="#/cuoc">Tìm lịch cần huỷ</a>}
        {r.code !== 'unsure_points' && r.code !== 'receiver_cancel' && r.code !== 'receiver_return' && <button type="button" className="btn btn-line" disabled={busy} onClick={done}>{r.code === 'receiver_recalled' ? 'Giữ điểm' : 'Bỏ qua'}</button>}
      </div>
    </li>
  );
}
