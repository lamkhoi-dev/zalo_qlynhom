import { Check, LogOut, QrCode, RefreshCw, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { post, put, request, useApi } from '../api.ts';
import type { ZaloGroup, ZaloStatus } from '../api.ts';
import { Loaded, Modal, Notice, Page, dateTime, useAction } from '../ui.tsx';

export function ConnectPage() {
  const q = useApi<ZaloStatus>('/zalo');
  return (
    <Page title="Kết nối Zalo">
      <Loaded q={q}>
        {(z) => (z.state === 'off' || z.state === 'expired' || z.state === 'qr' || z.state === 'scanned' ? <SignIn z={z} /> : <Account z={z} />)}
      </Loaded>
    </Page>
  );
}

function SignIn({ z }: { z: ZaloStatus }) {
  const { busy, error, run } = useAction();
  const start = () => run(() => post('/zalo/login'));
  return (
    <div className="card grid items-center gap-8 p-6 md:grid-cols-[20rem_1fr] md:p-8">
      <div className="mx-auto grid size-72 place-items-center rounded-xl border border-line bg-sunk p-3 text-center md:size-80">
        {z.state === 'scanned' ? (
          <div>
            {z.me?.avatar && <img src={z.me.avatar} alt="" referrerPolicy="no-referrer" className="mx-auto mb-3 size-20 rounded-full" />}
            <p className="text-lg font-bold">{z.me?.name}</p>
            <p className="text-ink-2">Bấm Đăng nhập trên điện thoại</p>
          </div>
        ) : z.qr ? <img src={z.qr} alt="Mã QR đăng nhập Zalo" className="size-full rounded-lg bg-white object-contain [image-rendering:pixelated]" />
          : z.state === 'qr' ? <p className="text-ink-2">Đang lấy mã QR…</p>
          : <QrCode size="6rem" strokeWidth={1.25} className="text-[#b9c4cd]" aria-hidden />}
      </div>
      <div>
        <h2 className="mb-3 text-xl font-bold">Quét mã bằng nick Zalo đang ở trong nhóm</h2>
        <ol className="mb-5 list-decimal space-y-1.5 pl-5">
          <li>Bấm Lấy mã QR.</li>
          <li>Trên điện thoại mở Zalo, bấm biểu tượng quét QR ở góc trên và quét mã.</li>
          <li>Bấm Đăng nhập, rồi chọn nhóm cần canh.</li>
        </ol>
        {(error ?? z.error) && <div className="mb-4"><Notice tone="error">{error ?? z.error}</Notice></div>}
        {z.state === 'qr' || z.state === 'scanned' ? <button type="button" className="btn btn-line" disabled={busy} onClick={() => run(() => post('/zalo/cancel'))}>Huỷ</button>
          : <button type="button" className="btn btn-main" disabled={busy} onClick={start}><QrCode size="1.125rem" aria-hidden /> Lấy mã QR</button>}
        <p className="mt-5 text-[0.9375rem] text-ink-2">Mở trang này trên máy tính, quét bằng Zalo trên điện thoại của nick tool. Tool chỉ gửi tin báo và gỡ tin khi bật công tắc trong Cài đặt. Khi tool đang chạy, đừng mở Zalo Web bằng cùng nick này, Zalo sẽ ngắt một trong hai bên.</p>
      </div>
    </div>
  );
}

const LABEL: Partial<Record<ZaloStatus['state'], string>> = { connecting: 'Đang kết nối…', online: 'Đang kết nối', retrying: 'Mất kết nối, đang tự nối lại', elsewhere: 'Đã bị ngắt' };

function Account({ z }: { z: ZaloStatus }) {
  const { busy, error, run } = useAction();
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      <div className="card mb-4 flex flex-wrap items-center gap-4 p-4 md:p-5">
        {z.me?.avatar ? <img src={z.me.avatar} alt="" referrerPolicy="no-referrer" className="size-12 rounded-full" /> : <span className="grid size-12 place-items-center rounded-full bg-navy text-lg font-bold text-white">{(z.me?.name || 'Z').slice(0, 1).toUpperCase()}</span>}
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-bold">{z.me?.name || 'Nick Zalo'}</p>
          <p className={z.state === 'online' || z.state === 'connecting' ? 'text-ink-2' : 'font-semibold text-neg-ink'}>{LABEL[z.state]}{z.state === 'online' && z.lastMessageAt !== null && `, tin gần nhất ${dateTime(z.lastMessageAt)}`}</p>
        </div>
        {(z.state === 'elsewhere' || z.state === 'retrying') && <button type="button" className="btn btn-main" disabled={busy} onClick={() => run(() => post('/zalo/reconnect'))}>Nối lại</button>}
        <button type="button" className="btn btn-line" onClick={() => setLeaving(true)}><LogOut size="1rem" aria-hidden /> Đăng xuất</button>
      </div>
      {(error ?? z.error) && <div className="mb-4"><Notice tone={z.state === 'retrying' ? 'warn' : 'error'}>{error ?? z.error}</Notice></div>}
      {z.state === 'online' && <GroupPicker />}
      {leaving && (
        <Modal title="Đăng xuất nick Zalo" onClose={() => setLeaving(false)}>
          <p className="mb-4">Tool sẽ ngừng canh mọi nhóm. Điểm đã ghi vẫn giữ nguyên. Muốn canh tiếp phải quét lại mã QR.</p>
          <button type="button" className="btn btn-danger w-full" disabled={busy} onClick={() => run(() => post('/zalo/logout'))}>Đăng xuất</button>
        </Modal>
      )}
    </>
  );
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();

function GroupPicker() {
  const [groups, setGroups] = useState<ZaloGroup[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [find, setFind] = useState('');
  const { busy, error, run } = useAction();
  const load = (refresh = false) =>
    run(async () => {
      const list = await request<ZaloGroup[]>('GET', `/zalo/groups${refresh ? '?refresh=1' : ''}`);
      setGroups(list);
      setPicked(new Set(list.filter((g) => g.watched).map((g) => g.externalId)));
    });
  useEffect(() => void load(), []);

  if (!groups) return error ? <Notice tone="error">{error}</Notice> : <p className="py-10 text-center text-ink-2">Đang tải danh sách nhóm…</p>;
  const watched = groups.filter((g) => g.watched);
  const dirty = watched.length !== picked.size || watched.some((g) => !picked.has(g.externalId));
  const shown = groups.filter((g) => plain(g.name).includes(plain(find.trim()))).sort((a, b) => Number(b.watched) - Number(a.watched));
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-lg font-bold">Chọn nhóm để canh</h2>
        <label className="relative w-full sm:w-72">
          <Search size="1.0625rem" className="absolute top-1/2 left-3 -translate-y-1/2 text-ink-2" aria-hidden />
          <input type="search" className="field pl-9!" aria-label="Tìm nhóm" placeholder="Tìm nhóm" value={find} onChange={(e) => setFind(e.target.value)} />
        </label>
        <button type="button" className="btn btn-line" disabled={busy} onClick={() => load(true)}><RefreshCw size="1rem" aria-hidden /> Tải lại</button>
      </div>
      {shown.length === 0 ? <Notice>{groups.length === 0 ? 'Nick này chưa ở trong nhóm nào.' : 'Không có nhóm nào khớp.'}</Notice> : (
        <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((g) => {
            const on = picked.has(g.externalId);
            return (
              <li key={g.externalId}>
                <label className={`card flex cursor-pointer items-center gap-3 p-3 hover:border-navy has-focus-visible:outline-2 has-focus-visible:outline-pos ${on ? 'border-navy! bg-[#e9f0f6]!' : ''}`}>
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(g.externalId)} />
                  {g.avatar ? <img src={g.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-11 shrink-0 rounded-full" /> : <span className="grid size-11 shrink-0 place-items-center rounded-full bg-navy font-bold text-white">{g.name.slice(0, 1).toUpperCase()}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{g.name}</span>
                    <span className="block text-sm text-ink-2">
                      {g.members} người · {g.admin ? <span className="font-semibold text-pos">nick tool là phó nhóm</span> : <span className={on ? 'font-semibold text-neg-ink' : ''}>nick tool chưa là phó nhóm, chưa gỡ được tin</span>}
                    </span>
                  </span>
                  <span className={`grid size-6 shrink-0 place-items-center rounded-md border-2 ${on ? 'border-navy bg-navy text-white' : 'border-[#b9c4cd]'}`} aria-hidden>{on && <Check size="1rem" strokeWidth={3} />}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
      {dirty && (
        <div className="sticky bottom-19 mt-4 flex items-center justify-between gap-3 rounded-lg border border-line bg-surface p-2.5 pl-4 shadow-lg md:bottom-4">
          <span className="font-semibold">{picked.size === 0 ? 'Ngừng canh tất cả nhóm' : `Đã chọn ${picked.size} nhóm`}</span>
          <button type="button" className="btn btn-main disabled:opacity-100" disabled={busy} onClick={async () => {
            if (await run(() => put('/zalo/groups', { ids: [...picked] }))) {
              if (picked.size > 0) location.hash = '#/tin-nhom';
              else await load();
            }
          }}>{picked.size === 0 ? 'Lưu' : 'Bắt đầu canh'}</button>
        </div>
      )}
    </section>
  );
}
