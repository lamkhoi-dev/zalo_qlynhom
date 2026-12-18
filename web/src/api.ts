import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export interface GroupSummary {
  id: number;
  name: string;
  trips: number;
  taken: number;
  points: number;
  closedAt: number | null;
  members: number;
  negative: number;
  lowest: { id: number; name: string; balance: number }[];
}
export interface Overview {
  day: string;
  today: string;
  closesAt: number;
  closeTime: string;
  autoClose: boolean;
  balanceMode: 'daily' | 'cumulative';
  groups: GroupSummary[];
  week: { day: string; trips: number }[];
  reviews: number;
  zalo: ZaloState;
}
export type ZaloState = 'off' | 'qr' | 'scanned' | 'connecting' | 'online' | 'retrying' | 'elsewhere' | 'expired';
export interface ZaloStatus {
  state: ZaloState;
  qr: string | null;
  me: { uid: string; name: string; avatar: string } | null;
  error: string | null;
  lastMessageAt: number | null;
  groups: { id: number; ready: boolean; warning: string | null }[];
}
export interface ZaloGroup {
  externalId: string;
  name: string;
  avatar: string;
  members: number;
  admin: boolean;
  watched: boolean;
}
export interface BoardRow {
  memberId: number;
  name: string;
  role: 'member' | 'admin';
  given: number;
  received: number;
  plus: number;
  minus: number;
  adjust: number;
  net: number;
  balance: number;
}
export interface Board {
  day: string;
  closedAt: number | null;
  changedAfterClose: boolean;
  balanceMode: 'daily' | 'cumulative';
  rows: BoardRow[];
}
export interface Entry {
  id: number;
  delta: number;
  reason: string;
  ts: number;
  tripId: number | null;
  text: string | null;
  other: string | null;
}
export interface Trip {
  id: number;
  groupId: number;
  groupName: string;
  points: number | null;
  price: number | null;
  status: 'open' | 'taken' | 'cancelled';
  decidedBy: 'giver' | 'admin' | null;
  day: string;
  ts: number;
  text: string;
  messageState: 'ok' | 'recalled' | 'removed';
  giverId: number;
  giver: string;
  receiverId: number | null;
  receiver: string | null;
  claims: { id: number; name: string; active: number }[];
  /** Người nhận báo lịch huỷ / trả lịch, chờ người giao xác nhận. */
  pendingKind: 'cancel' | 'return' | null;
  pendingText: string | null;
}
export type ReviewCode =
  | 'unsure_points' | 'out_of_range' | 'no_points' | 'loose_cancel' | 'cancel_request' | 'transfer' | 'released' | 'ib_no_trip'
  | 'receiver_cancel' | 'receiver_return' | 'receiver_recalled' | 'ib_unclear';
export interface Review {
  id: number;
  code: ReviewCode;
  groupId: number;
  groupName: string;
  ts: number;
  text: string;
  sender: string;
  trip: Trip | null;
  /** Báo huỷ rời: các lịch có thể là lịch được nói tới. */
  candidates: Trip[];
}
export interface Settings {
  closeTime: string;
  autoClose: boolean;
  balanceMode: 'daily' | 'cumulative';
  cancelRule: 'refund' | 'review';
  reportTo: 'negative' | 'all';
  reportVia: 'dm' | 'group' | 'both';
  inactiveDays: number;
  maxPoints: number;
  badWords: string[];
  badWordAction: 'remove' | 'flag';
  liveActions: boolean;
  receiverCancel: 'confirm' | 'immediate';
  idleCounts: 'posted' | 'taken';
  pointValue: number;
  payTo: 'positive' | 'manager';
  managerId: number | null;
  managerReport: boolean;
  removeAdmins: boolean;
  removeNotice: boolean;
}
export interface Me {
  hasPassword: boolean;
  loggedIn: boolean;
  local: boolean;
}
export interface ChatMessage {
  id: number;
  memberId: number;
  name: string;
  role: 'member' | 'admin';
  text: string;
  ts: number;
  state: 'ok' | 'recalled' | 'removed';
  badWord: string | null;
  quoteId: number | null;
  quoteText: string | null;
  quoteName: string | null;
  tripId: number | null;
  points: number | null;
  tripStatus: 'open' | 'taken' | 'cancelled' | null;
  receiver: string | null;
  /** Tên những người đã xin nhận. */
  waiting: string | null;
}

/** Phiên đăng nhập hết hạn giữa chừng thì cả trang quay về màn đăng nhập. */
let onLoggedOut: () => void = () => {};
export const setLoggedOutHandler = (fn: () => void) => {
  onLoggedOut = fn;
};

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch {
    throw new Error('Không kết nối được máy chủ');
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && data?.login) {
    stopEvents();
    onLoggedOut();
  }
  if (!res.ok) throw new Error(data?.error ?? `Máy chủ trả lỗi ${res.status}`);
  return data as T;
}
export const post = <T = unknown>(path: string, body: unknown = {}) => request<T>('POST', path, body);
export const patch = <T = unknown>(path: string, body: unknown) => request<T>('PATCH', path, body);
export const put = <T = unknown>(path: string, body: unknown) => request<T>('PUT', path, body);

// --- Một kết nối sự kiện dùng chung cho cả trang: có thay đổi thì các phần đang hiện tự tải lại ---
const listeners = new Set<() => void>();
let online = true;
const onlineListeners = new Set<() => void>();
const setOnline = (v: boolean) => {
  if (v === online) return;
  online = v;
  for (const l of onlineListeners) l();
};
let timer: ReturnType<typeof setTimeout> | null = null;
const fire = () => {
  timer ??= setTimeout(() => {
    timer = null;
    for (const l of listeners) l();
  }, 80);
};
let events: EventSource | null = null;
/** Mở luồng sự kiện sau khi đã đăng nhập. */
export function startEvents(): void {
  if (events) return;
  events = new EventSource('/api/events');
  events.addEventListener('change', fire);
  events.onopen = () => {
    if (!online) fire();
    setOnline(true);
  };
  events.onerror = () => {
    setOnline(false);
    // Máy chủ trả 401 thì trình duyệt đóng hẳn luồng: hỏi lại xem còn đăng nhập không.
    if (events?.readyState === EventSource.CLOSED) {
      stopEvents();
      void request('GET', '/auth/me').then((m) => ((m as Me).loggedIn ? startEvents() : onLoggedOut()), () => setTimeout(startEvents, 3000));
    }
  };
}
function stopEvents(): void {
  events?.close();
  events = null;
  setOnline(true);
}

export const useOnline = (): boolean =>
  useSyncExternalStore(
    (cb) => {
      onlineListeners.add(cb);
      return () => onlineListeners.delete(cb);
    },
    () => online,
  );

/** Tải dữ liệu và tự tải lại khi có thay đổi. Giữ kết quả cũ trong lúc tải để màn hình không nháy. */
export function useApi<T>(path: string): { data: T | null; error: string | null; stale: boolean } {
  const [state, setState] = useState<{ path: string; data: T | null; error: string | null }>({ path, data: null, error: null });
  const seq = useRef(0);
  const load = useCallback(() => {
    const n = ++seq.current;
    request<T>('GET', path).then(
      (data) => n === seq.current && setState({ path, data, error: null }),
      (e: Error) => n === seq.current && setState((s) => ({ path, data: s.path === path ? s.data : null, error: e.message })),
    );
  }, [path]);
  useEffect(() => {
    load();
    listeners.add(load);
    return () => {
      listeners.delete(load);
      seq.current++;
    };
  }, [load]);
  return { data: state.data, error: state.error, stale: state.path !== path };
}
