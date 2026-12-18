import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { post, request, setLoggedOutHandler, startEvents } from '../api.ts';
import type { Me } from '../api.ts';
import { Notice, useAction } from '../ui.tsx';

/** Chưa đăng nhập thì chỉ hiện màn đăng nhập; đăng nhập rồi mới mở phần còn lại (và luồng sự kiện). */
export function Gate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const check = () => request<Me>('GET', '/auth/me').then(setMe, (e: Error) => setError(e.message));
  useEffect(() => {
    setLoggedOutHandler(() => setMe((m) => (m ? { ...m, loggedIn: false } : m)));
    void check();
  }, []);
  useEffect(() => {
    if (me?.loggedIn) startEvents();
  }, [me?.loggedIn]);
  if (error && !me) return <Center><Notice tone="error">{error}</Notice></Center>;
  if (!me) return null;
  if (me.loggedIn) return children;
  if (!me.hasPassword) return <Center><Notice tone="warn">Tool chưa đặt mật khẩu nên chỉ mở được trên máy đang chạy tool.</Notice></Center>;
  return <Login onDone={check} />;
}

function Center({ children }: { children: ReactNode }) {
  return <div className="grid min-h-dvh place-items-center bg-navy p-4">{children}</div>;
}

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Center>
      <form className="card w-full max-w-sm p-6" onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => post('/auth/login', { password }))) onDone();
      }}>
        <p className="mb-5 flex items-center gap-2.5 text-xl font-bold"><span className="plate" aria-hidden>0,5</span> Sổ điểm</p>
        <label htmlFor="pw" className="mb-1 block font-semibold">Mật khẩu</label>
        <input id="pw" type="password" autoComplete="current-password" autoFocus required className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
        <button className="btn btn-main mt-4 w-full" disabled={busy}>Đăng nhập</button>
        <p className="mt-3 text-sm text-ink-2">Đăng nhập một lần, máy này nhớ 30 ngày.</p>
      </form>
    </Center>
  );
}
