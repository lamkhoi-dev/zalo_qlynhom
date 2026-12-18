import { useEffect, useRef, useState } from 'react';
import { useApi } from '../api.ts';
import type { Board, ChatMessage, Overview, ZaloStatus } from '../api.ts';
import { Flash, Loaded, Notice, Page, Plate, Tabs, clock, formatSigned } from '../ui.tsx';

const NAME_COLORS = ['#a8326b', '#1b6f8c', '#7a4bb5', '#2f7a3d', '#a4550f', '#3a5bb8'];

/** Tin thật trong nhóm, dưới mỗi lịch là điểm và người nhận tool đã ghi. */
export function LivePage({ overview, group }: { overview: Overview; group: number | null }) {
  const id = overview.groups.find((g) => g.id === group)?.id ?? overview.groups[0].id;
  const zalo = useApi<ZaloStatus>('/zalo');
  const state = zalo.data?.groups.find((g) => g.id === id);
  return (
    <Page title="Tin nhóm">
      <div className="mb-4"><Tabs label="Nhóm" value={id} onChange={(v) => (location.hash = `#/tin-nhom/${v}`)} items={overview.groups.map((g) => ({ value: g.id, label: g.name }))} /></div>
      {zalo.data?.state === 'online' && state && !state.ready && <div className="mb-4"><Notice>Đang lấy danh sách thành viên và tin từ đầu ngày…</Notice></div>}
      {state?.warning && <div className="mb-4"><Notice tone="warn">{state.warning}</Notice></div>}
      <Room key={id} groupId={id} />
    </Page>
  );
}

function Room({ groupId }: { groupId: number }) {
  const chat = useApi<ChatMessage[]>(`/groups/${groupId}/messages`);
  const board = useApi<Board>(`/groups/${groupId}/board`);
  return (
    <div className="grid items-start gap-3 lg:grid-cols-[1fr_21rem] lg:gap-4">
      {/* Điện thoại: một dải điểm cuộn ngang phía trên, để thấy điểm nhảy ngay khi có tin. */}
      <section aria-label="Điểm hôm nay" className="card min-w-0 p-2 lg:order-last lg:max-h-[calc(100dvh-11rem)] lg:overflow-y-auto lg:p-4">
        <h2 className="mb-2 hidden text-lg font-bold lg:block">Điểm hôm nay</h2>
        <Loaded q={board}>
          {(b) => {
            const rows = b.rows.filter((r) => r.given > 0 || r.received > 0 || r.balance !== 0 || r.adjust !== 0);
            return rows.length === 0 ? <p className="px-1 text-ink-2">Chưa ai có điểm.</p> : (
              <ul className="flex gap-4 overflow-x-auto px-1 [scrollbar-width:none] lg:block">
                {rows.map((r) => (
                  <li key={r.memberId} className="flex shrink-0 flex-col whitespace-nowrap lg:flex-row lg:items-center lg:justify-between lg:gap-3 lg:py-1">
                    <span className="text-xs text-ink-2 lg:truncate lg:text-base lg:text-ink">{r.name}</span>
                    <Flash value={r.balance} className={`num w-fit rounded font-bold lg:px-1.5 lg:text-lg ${r.balance < 0 ? 'text-neg-ink' : r.balance === 0 ? 'text-ink-2' : ''}`}>{formatSigned(r.balance)}</Flash>
                  </li>
                ))}
              </ul>
            );
          }}
        </Loaded>
      </section>
      <Loaded q={chat}>{(messages) => <Feed messages={messages} />}</Loaded>
    </div>
  );
}

function Feed({ messages }: { messages: ChatMessage[] }) {
  const list = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const last = messages.at(-1)?.id;
  // Đang đọc tin cũ thì không giật xuống cuối.
  useEffect(() => {
    if (atEnd) list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [last]);
  if (messages.length === 0) return <Notice>Chưa có tin nào từ đầu ngày điểm tới giờ. Có tin mới trong nhóm sẽ hiện ngay ở đây.</Notice>;
  return (
    <div className="relative">
      <div ref={list} role="log" aria-label="Tin nhắn trong nhóm" tabIndex={0} onScroll={(e) => setAtEnd(e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 80)}
        className="card h-[calc(100dvh-18rem)] min-h-96 space-y-2.5 overflow-y-auto bg-[#dfe6ec]! p-3 md:p-4 lg:h-[calc(100dvh-11rem)]">
        {messages.map((m) => <Bubble key={m.id} m={m} />)}
      </div>
      {!atEnd && <button type="button" className="btn btn-main absolute bottom-4 left-1/2 -translate-x-1/2 shadow-lg" onClick={() => list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' })}>Xuống tin mới nhất</button>}
    </div>
  );
}

function Bubble({ m }: { m: ChatMessage }) {
  return (
    <div className="w-fit max-w-[min(38rem,94%)]">
      <div className="rounded-lg bg-surface px-3.5 py-2 shadow-sm">
        <p className="flex items-baseline justify-between gap-6 text-sm font-semibold" style={{ color: NAME_COLORS[m.memberId % NAME_COLORS.length] }}>{m.name}<span className="num text-xs font-normal text-ink-2">{clock(m.ts)}</span></p>
        {m.quoteId !== null && <p className="my-1 line-clamp-2 border-l-2 border-pos pl-2 text-sm text-ink-2"><b className="font-semibold text-ink">{m.quoteName}</b>: {m.quoteText}</p>}
        <p className={`break-words whitespace-pre-line ${m.state === 'ok' ? '' : 'text-ink-2 line-through'}`}>{m.text}</p>
        {m.state === 'recalled' && <p className="text-sm font-semibold text-ink-2">Đã thu hồi</p>}
        {m.badWord && <p className="text-sm font-semibold text-neg-ink">Có từ cấm “{m.badWord}”</p>}
      </div>
      {m.tripId !== null && (
        <Flash value={`${m.tripStatus}-${m.receiver}-${m.points}-${m.waiting}`} className="mt-1 flex w-fit items-center gap-2 rounded-md px-1 text-[0.9375rem] font-medium">
          <Plate points={m.points} off={m.tripStatus === 'cancelled'} />
          {m.tripStatus === 'cancelled' ? 'Đã huỷ, hoàn điểm' : m.receiver ? <span>Người nhận: <b>{m.receiver}</b></span> : m.waiting ? <span><b>{m.waiting}</b> xin nhận, chờ người giao “ok ib”</span> : 'Đã ghi lịch, chưa có ai nhận'}
        </Flash>
      )}
    </div>
  );
}
