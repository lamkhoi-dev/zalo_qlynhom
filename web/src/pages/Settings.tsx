import { Download, LogOut } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { post, put, useApi } from '../api.ts';
import type { Settings } from '../api.ts';
import { Loaded, Notice, Page, useAction } from '../ui.tsx';

export function SettingsPage() {
  const q = useApi<Settings>('/settings');
  return (
    <Page title="Cài đặt">
      <Loaded q={q}>{(s) => <Form saved={s} />}</Loaded>
      <Account />
    </Page>
  );
}

function Form({ saved }: { saved: Settings }) {
  const [edits, setEdits] = useState<Partial<Settings>>({});
  const [words, setWords] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  const s = { ...saved, ...edits };
  const set = (p: Partial<Settings>) => {
    setDone(false);
    setEdits((e) => ({ ...e, ...p }));
  };
  const dirty = Object.keys(edits).length > 0 || words !== null;
  const members = useApi<{ id: number; name: string; groups: string }[]>('/members');
  const check = (key: 'removeAdmins' | 'removeNotice' | 'managerReport', text: string) => (
    <label className="flex cursor-pointer items-start gap-2.5"><input type="checkbox" className="mt-1 size-4 accent-navy" checked={s[key]} onChange={(e) => set({ [key]: e.target.checked })} /> <span>{text}</span></label>
  );
  const choice = <K extends 'balanceMode' | 'cancelRule' | 'reportTo' | 'reportVia' | 'receiverCancel' | 'idleCounts' | 'payTo' | 'badWordAction'>(key: K, label: string, options: [Settings[K], string][]) => (
    <fieldset>
      <legend className="mb-1.5 text-[0.9375rem] font-semibold">{label}</legend>
      <div className="space-y-1">
        {options.map(([v, text]) => (
          <label key={v} className="flex cursor-pointer items-start gap-2.5 rounded-md py-1">
            <input type="radio" name={key} className="mt-1 size-4 accent-navy" checked={s[key] === v} onChange={() => set({ [key]: v } as Partial<Settings>)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
  return (
    <form className="grid items-start gap-4 2xl:grid-cols-3" onSubmit={async (e) => {
      e.preventDefault();
      const body = { ...edits, ...(words !== null ? { badWords: words.split(/[\n,]/).map((w) => w.trim()).filter(Boolean) } : {}) };
      if (await run(() => put('/settings', body))) {
        setEdits({});
        setWords(null);
        setDone(true);
      }
    }}>
      <section className={`card col-span-full flex flex-wrap items-center justify-between gap-4 border-2 p-5 ${s.liveActions ? 'border-pos' : 'border-line'}`}>
        <div className="max-w-3xl">
          <h2 className="text-lg font-bold">Cho tool gửi tin và gỡ tin trong nhóm Zalo</h2>
          <p className="mt-1 text-[0.9375rem] text-ink-2">
            {s.liveActions
              ? 'Đang bật: tới giờ chốt tool tự nhắn báo điểm, gặp từ cấm thì tự gỡ tin.'
              : 'Đang tắt: tool chỉ đọc tin và tính điểm. Tin báo soạn sẵn ở mục Tin báo, chưa gửi cho ai, chưa gỡ tin nào.'}
          </p>
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold">
          <input type="checkbox" role="switch" className="size-5 accent-navy" checked={s.liveActions} onChange={(e) => set({ liveActions: e.target.checked })} /> {s.liveActions ? 'Đang bật' : 'Đang tắt'}
        </label>
      </section>
      <Section title="Chốt và báo điểm">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div><label htmlFor="ct" className="mb-1 block text-[0.9375rem] font-semibold">Giờ chốt mỗi ngày</label><input id="ct" type="time" required className="field w-36" value={s.closeTime} onChange={(e) => set({ closeTime: e.target.value })} /></div>
          <label className="flex min-h-10 cursor-pointer items-center gap-2.5"><input type="checkbox" className="size-4 accent-navy" checked={s.autoClose} onChange={(e) => set({ autoClose: e.target.checked })} /> Tự chốt khi tới giờ</label>
        </div>
        {choice('reportTo', 'Soạn tin báo cho ai', [['negative', 'Chỉ người âm điểm'], ['all', 'Tất cả người có phát sinh điểm']])}
        {choice('reportVia', 'Báo bằng cách nào', [['dm', 'Nhắn riêng từng người'], ['group', 'Gửi một tin vào nhóm, gắn tên từng người'], ['both', 'Cả hai']])}
        {choice('balanceMode', 'Cách cộng điểm', [['daily', 'Mỗi ngày bắt đầu lại từ 0'], ['cumulative', 'Cộng dồn từ các ngày trước']])}
      </Section>
      <Section title="Luật tính điểm">
        <div>
          <p className="mb-1.5 text-[0.9375rem] font-semibold">Khi nào tính điểm</p>
          <p>Khi người giao trả lời “ok ib” cho người xin nhận.</p>
        </div>
        {choice('cancelRule', 'Khi người giao huỷ lịch hoặc thu hồi tin', [['refund', 'Hoàn điểm ngay'], ['review', 'Đưa vào Cần xem lại, chờ duyệt']])}
        {choice('receiverCancel', 'Khi người nhận báo “lịch huỷ” hoặc “trả lịch”', [['confirm', 'Chờ người giao trả lời “ok” / “ok huỷ” rồi mới hoàn điểm'], ['immediate', 'Hoàn điểm ngay, không cần người giao xác nhận']])}
        <NumberField id="mp" label="Mức điểm cao nhất của một lịch" value={s.maxPoints} step={0.5} min={0.5} max={50} onChange={(v) => set({ maxPoints: v })} />
      </Section>
      <Section title="Quản lý nhóm">
        <NumberField id="id" label="Báo người không giao lịch từ (ngày)" value={s.inactiveDays} step={1} min={1} max={60} onChange={(v) => set({ inactiveDays: v })} />
        {choice('idleCounts', 'Thế nào là “có giao lịch”', [['posted', 'Có đăng lịch (không tính lịch đã huỷ)'], ['taken', 'Có lịch được người khác nhận (“ok ib”)']])}
        <div>
          <label htmlFor="bw" className="mb-1 block text-[0.9375rem] font-semibold">Từ cấm</label>
          <textarea id="bw" rows={3} className="field" value={words ?? s.badWords.join(', ')} onChange={(e) => { setDone(false); setWords(e.target.value); }} />
          <p className="mt-1 text-sm text-ink-2">Cách nhau bằng dấu phẩy. Khớp đúng dấu và trọn từ, muốn chặn cả dạng không dấu thì ghi thêm dạng đó.</p>
        </div>
        <TryWord words={words === null ? s.badWords : words.split(/[\n,]/).map((w) => w.trim()).filter(Boolean)} />
        {choice('badWordAction', 'Gặp từ cấm thì', [['remove', 'Gỡ tin khỏi nhóm (cần nick tool là phó nhóm)'], ['flag', 'Chỉ ghi lại, không gỡ']])}
        {check('removeAdmins', 'Gỡ cả tin của trưởng nhóm, phó nhóm')}
        {check('removeNotice', 'Gỡ xong thì nhắc người đó trong nhóm')}
      </Section>
      <Section title="Tiền">
        <div>
          <label htmlFor="pv" className="mb-1 block text-[0.9375rem] font-semibold">Giá 1 điểm (đồng)</label>
          <input id="pv" type="number" inputMode="numeric" min={0} step={1000} className="field w-40" value={Number.isNaN(s.pointValue) ? '' : s.pointValue} onChange={(e) => set({ pointValue: e.target.valueAsNumber })} />
          <p className="mt-1 text-sm text-ink-2">Để 0 nếu nhóm không quy điểm ra tiền.{s.pointValue > 0 && ` Ví dụ 0,5 điểm = ${(s.pointValue / 2).toLocaleString('vi-VN')}đ.`}</p>
        </div>
        {choice('payTo', 'Khi kết số, người âm trả cho ai', [['positive', 'Chuyển thẳng cho người dương'], ['manager', 'Nộp cho quản lý, quản lý trả lại người dương']])}
      </Section>
      <Section title="Báo cáo cho quản lý">
        <div>
          <label htmlFor="mg" className="mb-1 block text-[0.9375rem] font-semibold">Quản lý là ai</label>
          <select id="mg" className="field max-w-sm" value={s.managerId ?? ''} onChange={(e) => set({ managerId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Chưa chọn</option>
            {(members.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name} · {m.groups}</option>)}
          </select>
          <p className="mt-1 text-sm text-ink-2">Người này nhận tin thử và báo cáo tổng kết qua Zalo, và là người nhận tiền nếu chọn nộp cho quản lý.</p>
        </div>
        {check('managerReport', 'Tới giờ chốt, nhắn cho quản lý một tin tổng kết các nhóm và người lâu không giao lịch')}
      </Section>
      {error && <div className="col-span-full"><Notice tone="error">{error}</Notice></div>}
      {(dirty || done) && (
        <div className="sticky bottom-19 col-span-full flex items-center justify-between gap-3 rounded-lg border border-line bg-surface p-2.5 pl-4 shadow-lg md:bottom-4">
          <span role="status" className="font-semibold">{dirty ? 'Có thay đổi chưa lưu' : 'Đã lưu cài đặt'}</span>
          {dirty && <button className="btn btn-main disabled:opacity-100" disabled={busy}>Lưu cài đặt</button>}
        </div>
      )}
    </form>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card grid gap-5 p-5 md:grid-cols-[13rem_1fr] 2xl:grid-cols-1">
      <h2 className="text-lg font-bold">{title}</h2>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

function NumberField({ id, label, value, onChange, ...rest }: { id: string; label: string; value: number; step: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[0.9375rem] font-semibold">{label}</label>
      <input id={id} type="number" required className="field w-28" value={Number.isNaN(value) ? '' : value} onChange={(e) => onChange(e.target.valueAsNumber)} {...rest} />
    </div>
  );
}

function Account() {
  const me = useApi<{ hasPassword: boolean; local: boolean }>('/auth/me');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  const has = me.data?.hasPassword ?? true;
  return (
    <section className="card mt-4 grid gap-5 p-5 md:grid-cols-[13rem_1fr]">
      <h2 className="text-lg font-bold">Tài khoản và dữ liệu</h2>
      <div className="space-y-5">
        <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => {
          e.preventDefault();
          setDone(false);
          if (await run(() => post('/auth/password', { current, next }))) {
            setCurrent('');
            setNext('');
            setDone(true);
          }
        }}>
          {has && <div><label htmlFor="pw0" className="mb-1 block text-[0.9375rem] font-semibold">Mật khẩu hiện tại</label><input id="pw0" type="password" autoComplete="current-password" required className="field w-56" value={current} onChange={(e) => setCurrent(e.target.value)} /></div>}
          <div><label htmlFor="pw1" className="mb-1 block text-[0.9375rem] font-semibold">{has ? 'Mật khẩu mới' : 'Đặt mật khẩu'}</label><input id="pw1" type="password" autoComplete="new-password" required minLength={8} className="field w-56" value={next} onChange={(e) => setNext(e.target.value)} /></div>
          <button className="btn btn-line" disabled={busy}>{has ? 'Đổi mật khẩu' : 'Đặt mật khẩu'}</button>
        </form>
        {error && <Notice tone="error">{error}</Notice>}
        {done && <p role="status" className="font-semibold text-pos">Đã lưu mật khẩu. Các máy khác đang đăng nhập sẽ phải đăng nhập lại.</p>}
        <div className="flex flex-wrap gap-2">
          <a className="btn btn-line" href="/api/backup" download><Download size="1.125rem" aria-hidden /> Tải bản sao lưu dữ liệu</a>
          {has && <button type="button" className="btn btn-line" onClick={() => void post('/auth/logout').finally(() => location.reload())}><LogOut size="1.125rem" aria-hidden /> Đăng xuất</button>}
        </div>
        <p className="text-sm text-ink-2">Máy chủ tự sao lưu mỗi đêm và giữ 14 bản gần nhất. Nút trên tải ngay một bản về máy này.</p>
      </div>
    </section>
  );
}

function TryWord({ words }: { words: string[] }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ text: string; word: string | null } | null>(null);
  const { busy, error, run } = useAction();
  return (
    <div>
      <label htmlFor="try" className="mb-1 block text-[0.9375rem] font-semibold">Thử một câu</label>
      <div className="flex gap-2">
        <input id="try" className="field" value={text} placeholder="Gõ câu cần thử" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void run(async () => setResult({ text, ...(await post<{ word: string | null }>('/moderation/check', { text, words })) })))} />
        <button type="button" className="btn btn-line" disabled={busy || !text.trim()} onClick={() => run(async () => setResult({ text, ...(await post<{ word: string | null }>('/moderation/check', { text, words })) }))}>Thử</button>
      </div>
      {result && <p role="status" className={`mt-1 text-sm font-semibold ${result.word ? 'text-neg-ink' : 'text-pos'}`}>{result.word ? `Dính từ cấm “${result.word}”` : 'Không dính từ cấm nào'}</p>}
      {error && <p className="mt-1 text-sm text-neg-ink">{error}</p>}
    </div>
  );
}
