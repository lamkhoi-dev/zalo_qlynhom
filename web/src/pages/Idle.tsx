import { useApi } from '../api.ts';
import { Loaded, Notice, Page, dateTime } from '../ui.tsx';

interface Idle {
  threshold: number;
  counts: 'posted' | 'taken';
  rows: { groupId: number; groupName: string; memberId: number; name: string; days: number; lastPosted: number | null; lastGiven: number | null; lastReceived: number | null }[];
}
const when = (ts: number | null, none: string, label: string) => (ts === null ? none : `${label} ${dateTime(ts)}`);

export function IdlePage() {
  const q = useApi<Idle>('/inactive');
  return (
    <Page title="Lâu không giao lịch">
      <Loaded q={q}>
        {({ threshold, counts, rows }) => (
          <>
            <p className="-mt-2 mb-4 text-ink-2">Từ {threshold} ngày trở lên {counts === 'posted' ? 'không đăng lịch nào' : 'không có lịch nào được người khác nhận'} trong nhóm. Chưa giao lần nào thì tính từ lúc tool thấy người đó trong nhóm. <a href="#/cai-dat" className="font-semibold text-navy underline underline-offset-2">Đổi số ngày</a></p>
            {rows.length === 0 ? <Notice>Ai cũng có giao lịch trong {threshold} ngày qua.</Notice> : (
              <ul className="card divide-y divide-line">
                {rows.map((r) => (
                  <li key={`${r.groupId}-${r.memberId}`} className="grid grid-cols-[1fr_auto] items-center gap-4 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{r.name} <span className="font-normal text-ink-2">· {r.groupName}</span></p>
                      <p className="text-sm text-ink-2">
                        {when(r.lastPosted, 'Chưa đăng lịch nào', 'Đăng lịch gần nhất')}. {when(r.lastGiven, 'Chưa giao được lịch nào', 'Giao được gần nhất')}. {when(r.lastReceived, 'Chưa nhận lịch nào', 'Nhận gần nhất')}.
                      </p>
                    </div>
                    <span className="text-right whitespace-nowrap"><b className="text-xl">{r.days}</b> ngày</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Loaded>
    </Page>
  );
}
