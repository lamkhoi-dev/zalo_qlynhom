import { Send } from 'lucide-react';
import { useState } from 'react';
import { post, useApi } from '../api.ts';
import { Loaded, Notice, Page, Tabs, dateTime, shortDay, useAction } from '../ui.tsx';

type OutStatus = 'simulated' | 'held' | 'queued' | 'sending' | 'sent' | 'failed' | 'unknown' | 'skipped';
interface Out {
  id: number;
  text: string;
  status: OutStatus;
  kind: 'report' | 'group' | 'fallback' | 'manager' | 'notice' | 'test';
  day: string | null;
  error: string | null;
  attempts: number;
  sentAt: number | null;
  ts: number;
  groupName: string;
  member: string | null;
}
type ModStatus = 'flagged' | 'pending' | 'removing' | 'removed' | 'held' | 'skipped' | 'failed';
interface Mod {
  id: number;
  word: string;
  action: 'remove' | 'flag';
  status: ModStatus;
  error: string | null;
  ts: number;
  text: string;
  sender: string;
  groupName: string;
  botAdmin: number | null;
}

const OUT: Record<OutStatus, [string, string]> = {
  simulated: ['Nhóm thử, không gửi', 'text-ink-2'],
  held: ['Chưa gửi (công tắc đang tắt)', 'text-ink-2'],
  queued: ['Đang chờ tới lượt gửi', 'text-navy'],
  sending: ['Đang gửi', 'text-navy'],
  sent: ['Đã gửi', 'text-pos'],
  failed: ['Gửi không được', 'text-neg-ink'],
  unknown: ['Không rõ đã tới chưa', 'text-neg-ink'],
  skipped: ['Đã bỏ, không gửi', 'text-ink-2'],
};
const MOD: Record<ModStatus, [string, string]> = {
  flagged: ['Chỉ ghi lại', 'text-ink-2'],
  pending: ['Đang chờ gỡ', 'text-navy'],
  removing: ['Đang gỡ', 'text-navy'],
  removed: ['Đã gỡ', 'text-pos'],
  held: ['Chưa gỡ (công tắc đang tắt)', 'text-ink-2'],
  skipped: ['Không gỡ', 'text-ink-2'],
  failed: ['Gỡ không được', 'text-neg-ink'],
};
const KIND: Record<Out['kind'], string> = { report: 'Báo điểm', group: 'Báo điểm vào nhóm', fallback: 'Báo vào nhóm thay tin riêng', manager: 'Tổng kết cho quản lý', notice: 'Nhắc khi gỡ tin', test: 'Tin thử' };

export function OutboxPage() {
  const [tab, setTab] = useState<'out' | 'mod'>('out');
  return (
    <Page title="Tin báo và từ cấm">
      <div className="mb-4"><Tabs label="Loại" value={tab} onChange={setTab} items={[{ value: 'out', label: 'Tin báo điểm' }, { value: 'mod', label: 'Tin có từ cấm' }]} /></div>
      {tab === 'out' ? <OutList /> : <ModList />}
    </Page>
  );
}

function OutList() {
  const q = useApi<{ live: boolean; rows: Out[] }>('/outbox');
  const test = useAction();
  return (
    <Loaded q={q}>
      {({ live, rows }) => {
        const heldDays = [...new Set(rows.filter((o) => o.status === 'held' && o.day).map((o) => o.day!))].sort().reverse();
        return (
          <>
            <div className="mb-4 space-y-3">
              {live ? (
                <Notice>Tool đang được phép gửi. Mỗi tin cách nhau vài giây, tối đa 15 tin một phút để Zalo không khoá nick.</Notice>
              ) : (
                <Notice tone="warn">Công tắc gửi tin đang tắt: tin dưới đây chỉ soạn sẵn, chưa gửi cho ai. Bật ở <a className="font-semibold underline" href="#/cai-dat">Cài đặt</a>.</Notice>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {live && <button type="button" className="btn btn-line" disabled={test.busy} onClick={() => test.run(() => post('/outbox/test'))}><Send size="1rem" aria-hidden /> Gửi thử cho quản lý</button>}
                {live && heldDays.slice(0, 2).map((d) => <SendHeld key={d} day={d} />)}
              </div>
              {test.error && <Notice tone="error">{test.error}</Notice>}
            </div>
            {rows.length === 0 ? <Notice>Chưa có tin báo nào. Tin được soạn khi chốt điểm.</Notice> : (
              <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">{rows.map((o) => <OutCard key={o.id} o={o} live={live} />)}</ul>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

function SendHeld({ day }: { day: string }) {
  const { busy, error, run } = useAction();
  return (
    <>
      <button type="button" className="btn btn-main" disabled={busy} onClick={() => run(() => post('/outbox/send-held', { day }))}>Gửi các tin đang giữ của ngày {shortDay(day)}</button>
      {error && <span className="text-neg-ink">{error}</span>}
    </>
  );
}

function OutCard({ o, live }: { o: Out; live: boolean }) {
  const { busy, error, run } = useAction();
  const [label, tone] = OUT[o.status];
  const canSend = live && ['held', 'failed', 'unknown', 'skipped'].includes(o.status);
  const canSkip = ['held', 'queued', 'failed', 'unknown'].includes(o.status);
  return (
    <li className="card flex flex-col p-4">
      <p className="mb-2 text-[0.9375rem]"><span className="text-ink-2">{KIND[o.kind]} · gửi </span><b className="font-semibold">{o.member ?? `cả nhóm ${o.groupName}`}</b></p>
      <p className="rounded-lg bg-[#e3eefb] px-3 py-2.5 text-[0.9375rem] break-words whitespace-pre-line">{o.text}</p>
      <p className="mt-2 text-sm text-ink-2">
        Soạn {dateTime(o.ts)} · <b className={`font-semibold ${tone}`}>{label}</b>{o.sentAt && ` lúc ${dateTime(o.sentAt)}`}
      </p>
      {o.error && o.status !== 'sent' && <p className="mt-1 text-sm text-neg-ink">{o.error}</p>}
      {error && <p className="mt-1 text-sm text-neg-ink">{error}</p>}
      {(canSend || canSkip) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {canSend && <button type="button" className="btn btn-main" disabled={busy} onClick={() => run(() => post(`/outbox/${o.id}/send`))}>{o.status === 'held' ? 'Gửi' : 'Gửi lại'}</button>}
          {canSkip && <button type="button" className="btn btn-line" disabled={busy} onClick={() => run(() => post(`/outbox/${o.id}/skip`))}>Bỏ, không gửi</button>}
        </div>
      )}
    </li>
  );
}

function ModList() {
  const q = useApi<Mod[]>('/moderation');
  return (
    <Loaded q={q}>
      {(rows) => {
        const notAdmin = [...new Set(rows.filter((m) => m.botAdmin === 0).map((m) => m.groupName))];
        return (
          <>
            {notAdmin.length > 0 && <div className="mb-4"><Notice tone="warn">Nick tool chưa là phó nhóm ở {notAdmin.join(', ')} nên không gỡ được tin của người khác. Trưởng nhóm thêm nick tool làm phó nhóm rồi bấm Gỡ lại.</Notice></div>}
            {rows.length === 0 ? <Notice>Chưa có tin nào dính từ cấm. Sửa danh sách từ trong Cài đặt.</Notice> : (
              <ul className="card divide-y divide-line">{rows.map((m) => <ModRow key={m.id} m={m} />)}</ul>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

function ModRow({ m }: { m: Mod }) {
  const { busy, error, run } = useAction();
  const [label, tone] = MOD[m.status];
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="break-words">{m.text}</p>
        <p className="text-sm text-ink-2">
          {dateTime(m.ts)} · {m.sender} · {m.groupName} · từ “{m.word}” · <b className={`font-semibold ${tone}`}>{label}</b>{m.error && `: ${m.error}`}
        </p>
        {error && <p className="text-sm text-neg-ink">{error}</p>}
      </div>
      {['held', 'failed', 'flagged', 'skipped'].includes(m.status) && (
        <button type="button" className="btn btn-line" disabled={busy} onClick={() => run(() => post(`/moderation/${m.id}/remove`))}>{m.status === 'failed' ? 'Gỡ lại' : 'Gỡ tin này'}</button>
      )}
    </li>
  );
}
