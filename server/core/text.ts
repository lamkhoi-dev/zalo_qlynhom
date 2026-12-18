// Hiểu chữ trong tin nhắn nhóm: có phải tin đăng lịch không, câu trả lời là nhận, từ chối hay chỉ hỏi.

/** Chữ thường, bỏ dấu, đ → d, gộp khoảng trắng. */
export function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
}

export interface MentionSpan {
  pos: number;
  len: number;
  /** Người được @ (Zalo gửi kèm). "-1" là @Tất cả. */
  uid?: string;
}

/** Bỏ phần "@Tên" trong tin trả lời, để "@Tuấn Phong OkA" còn "OkA". */
export function stripMentions(text: string, mentions: readonly MentionSpan[]): string {
  let out = text;
  for (const m of [...mentions].sort((a, b) => b.pos - a.pos)) out = out.slice(0, m.pos) + out.slice(m.pos + m.len);
  return out.trim();
}

const RIDE_WORDS =
  /(?:^|[^a-z0-9])(?:don|nb|nbai|noi bai|t1|t2|san bay|hl|hanh ly|bao xe|xe ghep|\d+ ?(?:khach|k)|[45679] ?(?:c|cho)|k?vf ?\d)(?![a-z0-9])/;

/** Có dấu hiệu là tin chạy xe. "Tiễn" phải xét có dấu, vì bỏ dấu thì trùng với "tiền". */
export function looksLikeRide(text: string): boolean {
  return RIDE_WORDS.test(fold(text)) || /(?:^|[^\p{L}])(?:tiễn|tiển|tien)(?![\p{L}])/iu.test(text.normalize('NFC'));
}

const QUESTION = /\?|(?:^| )(?:chua|ko|k|khong|hong|hem)(?: (?:a|ak|b|ban|bac|e|em|nhi|vay|the))?[ .!]*$/;
const WITHDRAW = /(?:^| )(?:huy|bo lich|tra lich|nha lich|(?:ko|k|khong) (?:nhan|di|chay|lam)(?: duoc| dc)?|ban (?:mat )?roi)(?![a-z])/;
const ACCEPT =
  /^(?:da |vang |u |uh )?(?:ok[a-z]*|oce|nhan|lay|chot|xin|de (?:e|em|m|minh|t|toi)|(?:e|em|m|minh|t|toi|a|anh|tao) (?:nhan|di|lay|chay|lam|don|xin|chot|ok[a-z]*))(?![a-z])/;

export type ReplyKind = 'accept' | 'withdraw' | 'other';

/** Người khác trả lời tin đăng lịch. */
export function classifyReply(text: string): ReplyKind {
  const t = fold(text);
  if (QUESTION.test(t) && !/(?:ko|k|khong) (?:nhan|di|chay|lam)/.test(t)) return 'other';
  if (WITHDRAW.test(t)) return 'withdraw';
  return ACCEPT.test(t) ? 'accept' : 'other';
}

/** "ok ib", "Ok ib nhé", "okê b ib", "okib": câu chốt của người giao. "ok" trơn hoặc "ib" trơn thì không phải. */
export const isOkIb = (t: string): boolean => /(?:^|[^a-z0-9])ok/.test(t) && /(?:^|[^a-z0-9])(?:ok[a-z]*?)?(?:ibx?|inb|inbox)(?![a-z0-9])/.test(t);

export type GiverReplyKind = 'confirm' | 'refuse' | 'unclear';

const REFUSE = /^(?:het|co (?:nguoi|xe|roi|b |ban |ng )|xong roi|ko|k|khong|sorry|sr|xin loi|tiec|huy|thoi)(?![a-z])|(?:het (?:lich|roi)|co (?:nguoi|xe|ng)(?: nhan)? roi)/;

/** Người giao trả lời lại một người: "ok ib" là chốt cho người đó, hay báo đã có người khác. */
export function classifyGiverReply(text: string): GiverReplyKind {
  const t = fold(text);
  if (isOkIb(t)) return 'confirm';
  return REFUSE.test(t) ? 'refuse' : 'unclear';
}

/** Người giao trả lời chính tin của mình để huỷ lịch. */
export const isCancel = (text: string): boolean => /(?:^| )(?:huy|bo lich|khach (?:huy|bo))(?![a-z])/.test(fold(text));

/** Người nhận (đã được "ok ib") nói gì đó về lịch: lịch bị huỷ, hay mình trả lại lịch. Người giao phải xác nhận. */
export function receiverNotice(text: string): 'cancel' | 'return' | null {
  const t = fold(text);
  const giveBack =
    /(?:^| )(?:tra (?:lai )?lich|nha lich|bo lich|nhuong lich|(?:ko|k|khong) (?:di|chay|nhan|lam|don)(?: (?:duoc|dc|nua|kip))?|ban (?:mat |viec )?roi|co viec)(?![a-z])/.test(t) ||
    /(?:^| )(?:e|em|minh|toi|cho e|cho em) huy|huy (?:giup|ho|cho) (?:e|em|minh)(?![a-z])/.test(t);
  if (giveBack) return 'return';
  return /(?:^| )(?:huy|khach (?:bo|doi|hoan))(?![a-z])/.test(t) ? 'cancel' : null;
}

/** Người giao đồng ý với tin báo của người nhận: "ok", "ok huỷ", "đc", "ừ". */
export const isAgree = (text: string): boolean => /^(?:ok[a-z]*|oce|okay|u|uh|um|uk|vang|da|duoc|dc|dong y|chuan|xac nhan|nhat tri)(?![a-z])/.test(fold(text));

/** Người giao không đồng ý: "ko", "chưa", "đâu có". */
export const isDisagree = (text: string): boolean => /^(?:ko|k|khong|chua|dung|sai|dau co|lam gi co)(?![a-z])/.test(fold(text));

/** Tin huỷ lịch đăng rời, không trả lời vào lịch nào. */
export const isLooseCancel = (text: string): boolean => /^huy(?![a-z])|(?:^| )(?:huy lich|lich huy)(?![a-z])/.test(fold(text));

/** Tin san/chuyển điểm giữa các thành viên: chưa có luật nên để người quản lý xử lý. */
export const isTransfer = (text: string): boolean => /(?:^| )(?:sang?|chuyen|cong|tru) (?:bot )?diem(?![a-z])/.test(fold(text));

/**
 * Từ cấm khớp trọn từ và GIỮ DẤU: bỏ dấu thì "các bác" sẽ bị coi là từ bậy.
 * Muốn chặn cả dạng không dấu thì thêm dạng đó vào danh sách.
 */
export function findBadWord(text: string, words: readonly string[]): string | null {
  const t = text.toLowerCase().normalize('NFC');
  for (const raw of words) {
    const w = raw.trim().toLowerCase().normalize('NFC');
    if (!w) continue;
    for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + 1)) {
      const before = t.slice(0, i).at(-1) ?? ' ';
      const after = t.charAt(i + w.length) || ' ';
      if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return raw.trim();
    }
  }
  return null;
}
