// Đổi tin Zalo (kiểu của zca-js) sang kiểu chung của bộ xử lý. Hàm thuần, không gọi mạng.

import type { TGroupMessage } from 'zca-js';
import type { IncomingMessage } from '../engine.ts';

const id = (v: unknown): string | null => {
  const s = v === null || v === undefined ? '' : String(v);
  return s === '' || s === '0' ? null : s;
};

const parseObject = (s: string): object | null => {
  try {
    const v: unknown = JSON.parse(s);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};

/** Phần chữ người ta gõ. Tin chữ có định dạng, ảnh và liên kết nằm trong `title` hoặc `description`; nhãn dán, thoại, tệp thì không có chữ. */
export function textOf(m: Pick<TGroupMessage, 'msgType' | 'content'>): string | null {
  let content: unknown = m.content;
  if (typeof content === 'string') {
    if (m.msgType === 'webchat') return content.trim() || null;
    // Tin lấy từ lịch sử có thể để phần đính kèm ở dạng chuỗi JSON.
    const raw = content;
    content = parseObject(raw);
    if (!content) return raw.trim() || null;
  }
  if (!content || typeof content !== 'object' || !['webchat', 'chat.photo', 'chat.link', 'chat.recommended'].includes(m.msgType)) return null;
  const c = content as Record<string, unknown>;
  if (String(c.action ?? '').includes('user')) return null; // danh thiếp
  for (const v of [c.title, c.description]) if (typeof v === 'string' && v.trim()) return v.trim();
  return null;
}

export interface MapOptions {
  groupId: number;
  ownId: string;
  watchFrom: number;
  /** Người này đã có trong sổ chưa. */
  knows: (uid: string) => boolean;
  /** Tin lấy từ lịch sử: mã người được trả lời có thể bị làm tròn số, chỉ tin khi khớp người đã biết. */
  fromHistory?: boolean;
}

export function toIncoming(m: TGroupMessage, o: MapOptions): IncomingMessage | null {
  const text = textOf(m);
  const msgId = id(m.msgId);
  const ts = Number(m.ts);
  if (text === null || msgId === null || !Number.isFinite(ts) || ts < o.watchFrom) return null;
  const uid = id(m.uidFrom) ?? o.ownId;

  let quote: IncomingMessage['quote'] = null;
  if (m.quote) {
    const owner = id(m.quote.ownerId) ?? o.ownId;
    const qts = Number(m.quote.ts);
    // Tin gốc từ trước lúc bắt đầu canh thì không dựng lại, kẻo sinh ra điểm cho ngày chưa theo dõi.
    const canRebuild = qts >= o.watchFrom && typeof m.quote.msg === 'string' && m.quote.msg.trim() !== '' && (!o.fromHistory || o.knows(owner));
    quote = {
      msgId: id(m.quote.globalMsgId),
      cliMsgId: id(m.quote.cliMsgId),
      ...(canRebuild ? { sender: { uid: owner, name: m.quote.fromD ?? '' }, text: m.quote.msg, ts: qts } : {}),
    };
  }
  return {
    groupId: o.groupId, nick: o.ownId, msgId, cliMsgId: id(m.cliMsgId), sender: { uid, name: m.dName ?? '' }, text, ts,
    mentions: (m.mentions ?? []).map(({ pos, len, uid }) => ({ pos, len, uid: String(uid) })), quote,
  };
}

/** Tin báo thu hồi: trỏ tới tin bị thu hồi. */
export function toRecall(content: unknown): { msgId: string | null; cliMsgId: string | null } | null {
  if (!content || typeof content !== 'object' || !('deleteMsg' in content)) return null;
  const c = content as Record<string, unknown>;
  return { msgId: id(c.globalMsgId), cliMsgId: id(c.cliMsgId) };
}
