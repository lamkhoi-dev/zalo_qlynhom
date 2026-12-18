import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Overview } from '../api.ts';
import { Page } from '../ui.tsx';

/** Tin ghim trong nhóm để thành viên biết cách ghi cho tool hiểu. */
export const pinnedRules = (closeTime: string) => `LUẬT GHI ĐIỂM (tool tự tính, không cần ai ghi sổ)
1. Đăng lịch: ghi giá và điểm (0 đến 5). Ví dụ: Đón T2 về Mỹ Đình 300k 0,5
2. Muốn nhận: trả lời (bấm giữ tin > Trả lời) vào tin lịch: ok
3. Người đăng chốt: trả lời vào câu "ok" của người nhận: ok ib
   Chỉ khi có "ok ib" mới tính: người đăng cộng điểm, người nhận trừ điểm.
4. Lịch huỷ: người nhận trả lời vào câu "ok ib": lịch huỷ. Người đăng trả lời lại: ok huỷ. Lúc đó mới hoàn điểm.
   Người đăng tự huỷ: trả lời vào tin lịch: huỷ
5. Không đi được: người nhận trả lời: trả lịch. Người đăng trả lời: ok. Lịch mở lại cho người khác.
6. Mỗi ngày tính lại từ 0, chốt lúc ${closeTime}. Ai âm điểm sẽ được tool nhắn riêng.
7. Tin có từ ngữ không phù hợp sẽ bị gỡ.`;

export function GuidePage({ overview }: { overview: Overview }) {
  const rules = pinnedRules(overview.closeTime);
  const [copied, setCopied] = useState(false);
  return (
    <Page title="Hướng dẫn">
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Section title="Làm một lần lúc bắt đầu">
          <ol className="list-decimal space-y-2 pl-5">
            <li>Tạo đủ các nhóm Zalo, thêm nick tool vào từng nhóm.</li>
            <li>Trưởng nhóm cho nick tool làm <b>phó nhóm</b> (để tool gỡ được tin bậy).</li>
            <li>Vào <a className="font-semibold text-navy underline" href="#/ket-noi">Kết nối Zalo</a>, quét mã QR bằng nick tool, chọn các nhóm cần canh.</li>
            <li>Vào <a className="font-semibold text-navy underline" href="#/cai-dat">Cài đặt</a>: giờ chốt, giá 1 điểm, chọn người quản lý, từ cấm.</li>
            <li>Ghim tin luật bên dưới vào từng nhóm.</li>
            <li>Bật công tắc “Cho tool gửi tin và gỡ tin”, rồi vào Tin báo bấm “Gửi thử cho quản lý” để chắc tool nhắn được.</li>
          </ol>
        </Section>
        <Section title="Tin ghim cho thành viên">
          <pre className="rounded-lg bg-sunk p-3 font-sans text-[0.9375rem] whitespace-pre-wrap">{rules}</pre>
          <button type="button" className="btn btn-main mt-3" onClick={() => void navigator.clipboard.writeText(rules).then(() => setCopied(true))}>
            {copied ? <Check size="1rem" aria-hidden /> : <Copy size="1rem" aria-hidden />} {copied ? 'Đã chép, dán vào nhóm rồi ghim' : 'Chép tin này'}
          </button>
        </Section>
        <Section title="Việc hằng ngày">
          <ul className="list-disc space-y-2 pl-5">
            <li><b>Cần xem</b>: những tin tool không chắc (không rõ điểm, người nhận báo huỷ mà người giao chưa trả lời…). Bấm một nút là xong.</li>
            <li><b>Bảng điểm</b>: điểm từng người trong ngày, bấm vào tên để xem từng lịch. Cộng, trừ tay khi cần.</li>
            <li><b>Kết số</b>: ai phải trả bao nhiêu, gợi ý ai chuyển cho ai; bấm “Đã trả” khi nhận được tiền.</li>
            <li><b>Tin báo</b>: tin tool đã gửi lúc chốt. Tin nào gửi không được thì bấm Gửi lại.</li>
            <li><b>Lâu không giao</b>: ai lâu ngày không giao lịch nào.</li>
          </ul>
        </Section>
        <Section title="Tool hiểu tin thế nào">
          <ul className="list-disc space-y-2 pl-5">
            <li>Điểm chỉ tính khi người đăng trả lời “ok ib”. Người khác nói “ok ib” không tính.</li>
            <li>Người đăng “ok ib” vào chính tin lịch của mình: nếu có @tên hoặc chỉ một người xin nhận thì giao người đó, còn lại đưa vào Cần xem.</li>
            <li>Người đăng thu hồi tin lịch là huỷ lịch; thu hồi câu “ok ib” là bỏ giao. Người nhận thu hồi câu “ok” sau khi đã được “ok ib” thì điểm vẫn giữ.</li>
            <li>Tin bậy vẫn được tính như thường (ví dụ báo huỷ), rồi mới bị gỡ.</li>
          </ul>
        </Section>
        <Section title="Khi có sự cố">
          <ul className="list-disc space-y-2 pl-5">
            <li>Thanh đỏ “Zalo đang mất kết nối”: vào Kết nối Zalo bấm Nối lại. Nick tool bị mở ở Zalo Web nơi khác thì đóng chỗ đó trước.</li>
            <li>Đổi sang nick tool khác: Đăng xuất nick cũ, quét QR nick mới, chọn lại nhóm. Tool tự nhận ra thành viên cũ, điểm không bị tách.</li>
            <li>Muốn giữ dữ liệu: Cài đặt → Tải bản sao lưu. Máy chủ cũng tự sao lưu mỗi đêm.</li>
          </ul>
        </Section>
      </div>
    </Page>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card p-5 text-[0.9375rem] leading-relaxed">
      <h2 className="mb-3 text-lg font-bold">{title}</h2>
      {children}
    </section>
  );
}
