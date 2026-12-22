"use client";

import { useState } from "react";
import { api } from "../api";
import { CLOSE_GRACE_DAYS, DEFAULT_FOLLOW_UP } from "@/lib/followup";
import { Alert, Button, Card, Field, Input, Select, Spinner, Switch, TagsInput } from "../ui/primitives";
import { SaveBar, useSaveBar } from "./SaveBar";
import type { ProjectData, Save } from "./types";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Thông báo ra ngoài khi có góp ý mới: email và/hoặc webhook (Slack, Discord, Teams, Mattermost, n8n…). Chuông trong bảng điều khiển luôn có. */
export function NotifyTab({ project, save, mailConfigured }: { project: ProjectData; save: Save; mailConfigured: boolean }) {
  const [on, setOn] = useState(project.notify.on);
  const [emails, setEmails] = useState(project.notify.emails);
  const [hook, setHook] = useState(project.notify.webhookUrl ?? "");
  const bar = useSaveBar(save);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ email: string; webhook: string } | null>(null);
  const [testErr, setTestErr] = useState<string | null>(null);

  const dirty = on !== project.notify.on || !same(emails, project.notify.emails) || hook.trim() !== (project.notify.webhookUrl ?? "");
  const hookErr = hook.trim() && !/^https:\/\/\S+$/.test(hook.trim()) ? "Cần địa chỉ bắt đầu bằng https://" : null;

  async function test() {
    setTesting(true);
    setResult(null);
    setTestErr(null);
    const r = await api<{ result: { email: string; webhook: string } }>(`/api/admin/projects/${project.slug}/notify-test`, { method: "POST", body: {} });
    setTesting(false);
    if (r.ok) setResult(r.data.result);
    else setTestErr(r.error);
  }

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <h2 className="text-base font-semibold">Chuông trong bảng điều khiển</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Luôn bật: mọi người được gán vào dự án thấy góp ý mới và trả lời của người gửi ở biểu tượng chuông (góc trên thanh bên), kèm số chưa đọc, tiêu đề tab “(3) …” và — nếu bật — thông báo trên màn hình khi hub đang mở. Bên dưới là kênh <strong>gửi ra ngoài</strong> để nhận cả khi không mở hub.
        </p>
      </Card>

      <Card className="p-5">
        <h2 className="text-base font-semibold">Gửi ra ngoài</h2>
        <div className="mt-4 space-y-5">
          <Field label="Khi nào gửi" hint="Câu hỏi thuần và góp ý do máy tự lập không gây thông báo.">
            <Select value={on} onChange={(e) => setOn(e.target.value as typeof on)}>
              <option value="all">Mọi góp ý mới và mọi trả lời của người gửi</option>
              <option value="bugs">Chỉ báo lỗi (loại “Lỗi”)</option>
              <option value="off">Tắt (chỉ dùng chuông)</option>
            </Select>
          </Field>
          <Field label="Email nhận thông báo" hint="Tối đa 10 địa chỉ. Email chỉ có tiêu đề, người gửi và đường dẫn về hub (văn bản thuần).">
            <TagsInput value={emails} onChange={setEmails} validate={(v) => (EMAIL.test(v) ? null : "Email không hợp lệ")} placeholder="ten@congty.com  (Enter để thêm)" />
          </Field>
          {emails.length && !mailConfigured ? (
            <Alert tone="warn">Máy chủ hub chưa cấu hình gửi email. Người quản trị hub cần đặt biến môi trường <code className="font-mono">HUB_SMTP_URL</code> (vd. <code className="font-mono">smtps://user:pass@smtp.example.com:465</code>) và <code className="font-mono">HUB_MAIL_FROM</code> rồi khởi động lại. Webhook bên dưới dùng được ngay.</Alert>
          ) : null}
          <Field
            label="Webhook chat (Slack, Discord, Teams, Mattermost, n8n…)"
            hint={<>Dán địa chỉ “Incoming Webhook” https://… Hub gửi JSON có <code className="font-mono">text</code> (Slack, Teams, Mattermost), <code className="font-mono">content</code> (Discord) và các trường có cấu trúc cho tự động hoá. Không gọi được địa chỉ nội bộ.</>}
            error={hookErr}
          >
            <Input value={hook} onChange={(e) => setHook(e.target.value)} placeholder="https://hooks.slack.com/services/…" inputMode="url" />
          </Field>
        </div>
        <SaveBar
          dirty={dirty}
          busy={bar.busy}
          error={bar.error}
          saved={bar.saved}
          disabledReason={hookErr}
          onSave={() => void bar.run({ notify: { on, emails, webhookUrl: hook.trim() || null } })}
          onReset={() => { setOn(project.notify.on); setEmails(project.notify.emails); setHook(project.notify.webhookUrl ?? ""); }}
        />
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Button icon="bell" variant="secondary" onClick={() => void test()} disabled={testing || dirty || (!project.notify.emails.length && !project.notify.webhookUrl)}>
            {testing ? <Spinner /> : null}
            Gửi thử
          </Button>
          <span className="text-[13px] text-muted">{dirty ? "Lưu thay đổi trước rồi mới gửi thử." : "Gửi một thông báo mẫu theo cấu hình đã lưu."}</span>
        </div>
        {testErr ? <Alert tone="error" className="mt-3">{testErr}</Alert> : null}
        {result ? (
          <Alert tone={result.email.startsWith("lỗi") || result.webhook.startsWith("lỗi") ? "warn" : "ok"} className="mt-3">
            Email: {result.email}. Webhook: {result.webhook}.
          </Alert>
        ) : null}
      </Card>

      <FollowUpCard project={project} save={save} />
    </div>
  );
}

/** Hub tự nhắc người gửi đang nợ câu trả lời; tạm đóng là tuỳ chọn riêng. */
function FollowUpCard({ project, save }: { project: ProjectData; save: Save }) {
  const cur = project.features.followUp ?? DEFAULT_FOLLOW_UP;
  const [enabled, setEnabled] = useState(cur.enabled);
  const [remind, setRemind] = useState(String(cur.remindDays));
  const [closing, setClosing] = useState(cur.closeDays !== null);
  const [close, setClose] = useState(String(cur.closeDays ?? 30));
  const bar = useSaveBar(save);
  const next = { enabled, remindDays: Number(remind), closeDays: closing ? Number(close) : null };
  const whole = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
  const remindErr = whole(next.remindDays, 3, 90) ? null : "Nhập số ngày từ 3 đến 90";
  const closeErr = next.closeDays === null ? null : !whole(next.closeDays, 10, 365) ? "Nhập số ngày từ 10 đến 365" : next.closeDays < next.remindDays + CLOSE_GRACE_DAYS ? `Phải sau ngày nhắc ít nhất ${CLOSE_GRACE_DAYS} ngày` : null;

  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold">Tự nhắc người gửi</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        Khi góp ý đang “Chờ người gửi trả lời” mà họ im lặng, mỗi sáng hub gửi một lời nhắc (một lần, tên “AI Agent”) vào phần trao đổi. Tin này đi qua các kênh sẵn có: widget, webhook của ứng dụng và thông báo đẩy của người gửi.
      </p>
      <div className="mt-2">
        <Switch checked={enabled} onChange={setEnabled} label="Tự nhắc khi người gửi chưa trả lời" description="Mỗi sáng xử lý tối đa 20 góp ý của dự án, cũ nhất trước." />
      </div>
      {enabled ? (
        <div className="mt-4 space-y-4">
          <Field label="Nhắc sau bao nhiêu ngày im lặng" error={remindErr}>
            <Input value={remind} onChange={(e) => setRemind(e.target.value)} inputMode="numeric" className="max-w-28" />
          </Field>
          <Switch checked={closing} onChange={setClosing} label="Tạm đóng nếu vẫn không trả lời" description="Chỉ đóng sau khi đã nhắc ít nhất 7 ngày. Người gửi nhắn lại thì góp ý tự mở lại." />
          {closing ? (
            <Field label="Tạm đóng sau bao nhiêu ngày im lặng" error={closeErr}>
              <Input value={close} onChange={(e) => setClose(e.target.value)} inputMode="numeric" className="max-w-28" />
            </Field>
          ) : null}
        </div>
      ) : null}
      <SaveBar
        dirty={!same(next, cur)}
        busy={bar.busy}
        error={bar.error}
        saved={bar.saved}
        disabledReason={remindErr ?? closeErr}
        onSave={() => void bar.run({ features: { followUp: next } })}
        onReset={() => { setEnabled(cur.enabled); setRemind(String(cur.remindDays)); setClosing(cur.closeDays !== null); setClose(String(cur.closeDays ?? 30)); }}
      />
    </Card>
  );
}
