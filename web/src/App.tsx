import { BookOpen, ChartColumn, CircleAlert, Clock3, HandCoins, LayoutDashboard, Link2, MessageSquareText, MoreHorizontal, Route, Send, Settings as Gear, TableProperties, WifiOff } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useApi, useOnline } from './api.ts';
import type { Overview } from './api.ts';
import { BoardPage } from './pages/Board.tsx';
import { ConnectPage } from './pages/Connect.tsx';
import { GuidePage } from './pages/Guide.tsx';
import { IdlePage } from './pages/Idle.tsx';
import { LivePage } from './pages/Live.tsx';
import { OutboxPage } from './pages/Outbox.tsx';
import { OverviewPage } from './pages/Overview.tsx';
import { ReviewsPage } from './pages/Reviews.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { SettlePage } from './pages/Settle.tsx';
import { StatsPage } from './pages/Stats.tsx';
import { TripsPage } from './pages/Trips.tsx';
import { Loaded, Page } from './ui.tsx';

const NAV: { path: string; label: string; icon: LucideIcon; main?: boolean }[] = [
  { path: '', label: 'Tổng quan', icon: LayoutDashboard, main: true },
  { path: 'tin-nhom', label: 'Tin nhóm', icon: MessageSquareText },
  { path: 'diem', label: 'Bảng điểm', icon: TableProperties, main: true },
  { path: 'cuoc', label: 'Cuốc', icon: Route, main: true },
  { path: 'can-xem', label: 'Cần xem', icon: CircleAlert, main: true },
  { path: 'ket-so', label: 'Kết số', icon: HandCoins },
  { path: 'thong-ke', label: 'Thống kê', icon: ChartColumn },
  { path: 'lau-khong-giao', label: 'Lâu không giao', icon: Clock3 },
  { path: 'tin-bao', label: 'Tin báo và từ cấm', icon: Send },
  { path: 'ket-noi', label: 'Kết nối Zalo', icon: Link2 },
  { path: 'cai-dat', label: 'Cài đặt', icon: Gear },
  { path: 'huong-dan', label: 'Hướng dẫn', icon: BookOpen },
];

export interface Route {
  page: string;
  group: number | null;
}
const readRoute = (): Route => {
  const [page = '', group] = location.hash.replace(/^#\/?/, '').split('/');
  return { page, group: group && /^\d+$/.test(group) ? Number(group) : null };
};

export function App() {
  const [route, setRoute] = useState(readRoute);
  const online = useOnline();
  const overview = useApi<Overview>('/overview');
  useEffect(() => {
    const on = () => {
      setRoute(readRoute());
      window.scrollTo(0, 0);
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  const reviews = overview.data?.reviews ?? 0;
  // Chưa canh nhóm nào thì chưa có gì để xem: đưa thẳng tới chỗ nối Zalo.
  const page = overview.data?.groups.length === 0 && !['cai-dat', 'them', 'huong-dan'].includes(route.page) ? 'ket-noi' : route.page;
  const isMore = page === 'them' || !NAV.find((n) => n.path === page)?.main;

  const link = (n: (typeof NAV)[number], cls: string, size: number) => (
    <a key={n.path} href={`#/${n.path}`} aria-current={page === n.path ? 'page' : undefined} className={cls}>
      <span className="relative">
        <n.icon size={size} strokeWidth={2} aria-hidden />
        {n.path === 'can-xem' && reviews > 0 && <span className="absolute -top-2 -right-3 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-plate px-1 text-[0.6875rem] leading-none font-bold text-ink">{reviews}</span>}
      </span>
      <span>{n.label}</span>
    </a>
  );

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="hidden bg-navy text-white md:block">
        <nav aria-label="Menu chính" className="sticky top-0 flex h-dvh flex-col gap-1 overflow-y-auto p-4">
          <a href="#/" className="mb-5 flex items-center gap-2.5 px-2 pt-2 text-lg font-bold">
            <span className="plate" aria-hidden>0,5</span> Sổ điểm
          </a>
          {NAV.map((n) => link(n, 'flex min-h-11 items-center gap-4 rounded-lg px-3 font-medium text-white/80 hover:bg-white/10 hover:text-white aria-[current=page]:bg-white/15 aria-[current=page]:text-white', 19))}
        </nav>
      </aside>

      <main className="min-w-0">
        {!online && (
          <div role="status" className="sticky top-0 z-20 flex items-center justify-center gap-2 bg-neg-ink px-4 py-2 text-sm font-semibold text-white">
            <WifiOff size="1rem" aria-hidden /> Mất kết nối máy chủ, số liệu có thể đã cũ. Đang nối lại…
          </div>
        )}
        {online && page !== 'ket-noi' && (overview.data?.groups.length ?? 0) > 0 && overview.data?.zalo !== 'online' && overview.data?.zalo !== 'connecting' && (
          <a href="#/ket-noi" className="sticky top-0 z-20 flex items-center justify-center gap-2 bg-neg-ink px-4 py-2 text-sm font-semibold text-white underline-offset-2 hover:underline">
            <WifiOff size="1rem" aria-hidden /> Zalo đang mất kết nối, tool chưa đọc được tin mới. Xem chi tiết
          </a>
        )}
        {route.page === 'them' ? (
          <Page title="Thêm">
            <div className="card divide-y divide-line">
              {NAV.filter((n) => !n.main).map((n) => link(n, 'flex min-h-14 items-center gap-4 px-4 font-medium', 20))}
            </div>
          </Page>
        ) : (
          <Loaded q={overview}>{(o) => <Screen route={{ ...route, page }} overview={o} />}</Loaded>
        )}
      </main>

      <nav aria-label="Menu chính" className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV.filter((n) => n.main).map((n) => link(n, TAB, 21))}
        <a href="#/them" aria-current={isMore ? 'page' : undefined} className={TAB}>
          <MoreHorizontal size="1.3125rem" aria-hidden />
          <span>Thêm</span>
        </a>
      </nav>
    </div>
  );
}

const TAB = 'flex min-h-15 flex-col items-center justify-center gap-1 text-xs font-medium text-ink-2 aria-[current=page]:font-bold aria-[current=page]:text-navy';

function Screen({ route, overview }: { route: Route; overview: Overview }) {
  switch (route.page) {
    case '':
      return <OverviewPage overview={overview} />;
    case 'ket-noi':
      return <ConnectPage />;
    case 'tin-nhom':
      return <LivePage overview={overview} group={route.group} />;
    case 'diem':
      return <BoardPage key={route.group ?? 0} overview={overview} group={route.group} />;
    case 'cuoc':
      return <TripsPage overview={overview} />;
    case 'can-xem':
      return <ReviewsPage />;
    case 'ket-so':
      return <SettlePage key={route.group ?? 0} overview={overview} group={route.group} />;
    case 'thong-ke':
      return <StatsPage overview={overview} />;
    case 'huong-dan':
      return <GuidePage overview={overview} />;
    case 'lau-khong-giao':
      return <IdlePage />;
    case 'tin-bao':
      return <OutboxPage />;
    case 'cai-dat':
      return <SettingsPage />;
    default:
      return (
        <Page title="Không có trang này">
          <a className="btn btn-main" href="#/">Về Tổng quan</a>
        </Page>
      );
  }
}
