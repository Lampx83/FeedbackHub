"use client";

import { useEffect, useId, useRef, useState } from "react";
import { withBase } from "@/lib/base-path";
import { api } from "./api";
import { formatBytes, formatDateTime } from "./format";
import { useLoader } from "./useLoader";
import { ACTOR_LABEL, ROLE_LABEL, SOURCE_LABEL, VERDICT_LABEL, VERIFY_LABEL } from "./labels";
import { ConfirmDialog, Modal, useOverlay } from "./ui/Modal";
import { Alert, Badge, Button, Field, Input, KindBadge, Select, Spinner, StatusBadge, Textarea } from "./ui/primitives";
import { GUARDRAIL_LABEL, HUMAN_SETTABLE, KINDS, KIND_LABEL, PRIORITIES, PRIORITY_LABEL, type GuardrailKind, STATUS_LABEL, type Priority, type Status } from "@/lib/status";

type Message = { id: string; role: string; authorName: string | null; body: string; kind: string; createdAt: string };
type FbEvent = { id: string; kind: string; fromStatus: string | null; toStatus: string | null; actor: string; detail: unknown; createdAt: string };
type Attachment = { id: string; fileName: string; mimeType: string; sizeBytes: number };
export type Detail = {
  id: string;
  title: string;
  body: string | null;
  kind: string;
  type: string | null;
  status: string;
  reporterName: string;
  reporterEmail: string | null;
  reporterRole: string | null;
  adminNote: string | null;
  pagePath: string | null;
  pageUrl: string | null;
  scope: string;
  pageTarget: string | null;
  suggestion: { before?: string; after?: string } | null;
  contentRef: string | null;
  extra: unknown;
  source: string;
  refDensity: number;
  clarifyRounds: number;
  agentRuns: number;
  costUsd: number;
  rolledBack: boolean;
  guardrailKind?: string | null;
  guardrailDetail?: string | null;
  guardrailAt?: string | null;
  verifyResult: string | null;
  userVerdict: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  successCriteria: string | null;
  priority: string | null;
  planApproval: string | null;
  aiModel: string | null;
  claimedBy: string | null;
  createdAt: string;
  project: { slug: string; name: string; mode: string };
  messages: Message[];
  events: FbEvent[];
  attachments: Attachment[];
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-5 py-4">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-x-3 py-1 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-surface-2/50 px-3 py-2">
      <div className="text-[12px] text-muted">{label}</div>
      <div className="mt-0.5 text-sm font-semibold tabular-nums">{value}</div>
    </div>
  );
}

/** "đường dẫn CSS | đoạn chữ nhìn thấy" → tách ở dấu " | " đầu tiên. */
function splitTarget(t: string): { selector: string; text: string | null } {
  const i = t.indexOf(" | ");
  return i < 0 ? { selector: t, text: null } : { selector: t.slice(0, i), text: t.slice(i + 3) };
}

function eventText(e: FbEvent): string {
  if (e.kind === "created") return "Góp ý được tạo";
  if (e.kind === "status") {
    const f = e.fromStatus && e.fromStatus in STATUS_LABEL ? STATUS_LABEL[e.fromStatus as Status] : e.fromStatus;
    const t = e.toStatus && e.toStatus in STATUS_LABEL ? STATUS_LABEL[e.toStatus as Status] : e.toStatus;
    return `Đổi trạng thái: ${f ?? "—"} → ${t ?? "—"}`;
  }
  if (e.kind === "approval") {
    const d = e.detail as { approved?: boolean; by?: string } | null;
    return d?.approved ? `Đã duyệt${d.by ? ` bởi ${d.by}` : ""} — AI được phép xử lý` : "Bỏ duyệt";
  }
  if (e.kind === "edited") {
    const d = e.detail as { by?: string; fields?: string[] } | null;
    const names: Record<string, string> = { title: "tiêu đề", body: "nội dung", kind: "loại", priority: "mức ưu tiên" };
    return `Đã sửa ${(d?.fields ?? []).map((f) => names[f] ?? f).join(", ") || "góp ý"}${d?.by ? ` bởi ${d.by}` : ""}`;
  }
  if (e.kind === "followup") return (e.detail as { step?: string } | null)?.step === "close" ? "Hub tạm đóng vì người gửi chưa trả lời" : "Hub nhắc người gửi trả lời";
  if (e.kind === "webhook_fail") return "Gửi webhook cho ứng dụng thất bại";
  return e.kind;
}

export function FeedbackDrawer({ id, onClose, onChanged, onPrev, onNext }: { id: string; onClose: () => void; onChanged: () => void; onPrev?: () => void; onNext?: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useOverlay(true, onClose, panel);

  const { data, error, reload: load } = useLoader<{ feedback: Detail; canManage?: boolean; canWrite?: boolean; isReporter?: boolean }>(`/api/admin/feedback/${id}`, 15000);
  const similar = useLoader<{ items: { id: string; title: string; status: string; createdAt: string; lastReply: string | null }[] }>(`/api/admin/feedback/${id}/similar`).data?.items ?? [];
  const fb = data?.feedback ?? null;
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const timeline = useRef<HTMLDivElement>(null);

  async function setApproved(approved: boolean) {
    setBusy(true);
    setActionError(null);
    const r = await api(`/api/admin/feedback/${id}`, { method: "PATCH", body: { approved } });
    setBusy(false);
    if (!r.ok) return setActionError(r.error);
    await load();
    onChanged();
  }

  async function approvePlan() {
    setBusy(true);
    setActionError(null);
    const r = await api(`/api/admin/feedback/${id}`, { method: "PATCH", body: { planApproval: "approved" } });
    setBusy(false);
    if (!r.ok) return setActionError(r.error);
    await load();
    onChanged();
  }

  async function send(status: Status | null, message: string): Promise<string | void> {
    setBusy(true);
    setActionError(null);
    const r = await api(`/api/admin/feedback/${id}`, {
      method: "PATCH",
      body: { ...(status ? { status } : {}), ...(message.trim() ? { message: message.trim() } : {}) },
    });
    setBusy(false);
    if (!r.ok) {
      setActionError(r.error);
      return r.error;
    }
    setReply("");
    await load();
    onChanged();
  }

  function pickStatus(s: Status) {
    if (s === "rejected") return setRejecting(true);
    if (s === "awaiting_user" && !reply.trim()) {
      setActionError("Nhập câu hỏi cho người gửi trong ô trả lời trước khi chuyển sang “Chờ người gửi trả lời”.");
      return;
    }
    void send(s, reply);
  }

  const messages = fb?.messages ?? [];
  const lastMessageId = messages[messages.length - 1]?.id;
  useEffect(() => {
    if (lastMessageId) timeline.current?.scrollIntoView({ block: "nearest" });
  }, [lastMessageId]);

  const target = fb?.pageTarget ? splitTarget(fb.pageTarget) : null;
  const hasSuggestion = fb?.suggestion && (fb.suggestion.before || fb.suggestion.after);
  const extraObj = fb?.extra && typeof fb.extra === "object" ? (fb.extra as Record<string, unknown>) : null;
  const extraJson = fb?.extra && typeof fb.extra === "object" && Object.keys(fb.extra as object).length ? JSON.stringify(fb.extra, null, 2) : null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/45" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="flex h-dvh w-full flex-col border-l border-line bg-surface shadow-2xl outline-none sm:w-[36rem] lg:w-[42rem]">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="break-words text-base font-semibold leading-snug">
              {fb?.title ?? "Chi tiết góp ý"}
            </h2>
            {fb ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <StatusBadge status={fb.status} />
                <KindBadge kind={fb.kind} />
                {fb.approvedAt && fb.project.mode === "execute" ? <Badge className="bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-300">Đã duyệt</Badge> : null}
                {fb.type ? <Badge className="bg-surface-2 text-muted ring-1 ring-inset ring-line">{fb.type}</Badge> : null}
              </div>
            ) : null}
          </div>
          <div className="-mr-1 flex shrink-0 items-center gap-0.5">
          {fb && data?.canManage ? (
            <>
              <button type="button" onClick={() => setEditing(true)} aria-label="Sửa góp ý" title="Sửa góp ý" className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-fg">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
              </button>
              <button type="button" onClick={() => setDeleting(true)} aria-label="Chuyển vào thùng rác" title="Chuyển vào thùng rác" className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-danger">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3" /></svg>
              </button>
            </>
          ) : null}
          {onPrev || onNext ? (
            <>
              <button type="button" onClick={onPrev} disabled={!onPrev} aria-label="Góp ý trước (k)" title="Góp ý trước (k)" className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 15l6-6 6 6" /></svg>
              </button>
              <button type="button" onClick={onNext} disabled={!onNext} aria-label="Góp ý kế tiếp (j)" title="Góp ý kế tiếp (j)" className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
              </button>
            </>
          ) : null}
          <button type="button" onClick={onClose} aria-label="Đóng" className="shrink-0 rounded-md p-1 text-muted hover:bg-surface-2 hover:text-fg">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {error && !fb ? <div className="p-5"><Alert tone="error">{error}</Alert></div> : null}
          {!fb && !error ? <p className="p-8 text-center text-sm text-muted">Đang tải…</p> : null}
          {fb ? (
            <>
              {fb.guardrailKind ? (
                <div className="px-5 pt-4">
                  <Alert tone="warn">
                    <p className="font-medium">🚧 Hàng rào an toàn đã chặn lượt AI: {GUARDRAIL_LABEL[fb.guardrailKind as GuardrailKind] ?? fb.guardrailKind}</p>
                    {fb.guardrailDetail ? <p className="mt-1 whitespace-pre-wrap break-words text-[13px]">{fb.guardrailDetail}</p> : null}
                    {fb.guardrailAt ? <p className="mt-1 text-[12px] opacity-80">{formatDateTime(fb.guardrailAt)} · xem tin nhắn hệ thống bên dưới để biết nhánh giữ mã (nếu có).</p> : null}
                  </Alert>
                </div>
              ) : null}
              <Section title="Nội dung">
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{fb.body || <span className="text-muted">Không có mô tả chi tiết.</span>}</p>
                <dl className="mt-3">
                  <Row label="Dự án">{fb.project.name}</Row>
                  <Row label="Người gửi">
                    {fb.reporterName}
                    {fb.reporterRole ? <span className="text-muted"> · {fb.reporterRole}</span> : null}
                    {fb.reporterEmail ? <span className="block text-[13px] text-muted">{fb.reporterEmail}</span> : null}
                  </Row>
                  <Row label="Gửi lúc">{formatDateTime(fb.createdAt)}</Row>
                  <Row label="Nguồn">{SOURCE_LABEL[fb.source] ?? fb.source}</Row>
                </dl>
              </Section>

              {similar.length ? (
                <Section title={`Góp ý tương tự (${similar.length})`}>
                  <ul className="space-y-2">
                    {similar.map((s) => (
                      <li key={s.id} className="text-sm">
                        <a href={withBase(`/board?project=${encodeURIComponent(fb.project.slug)}&id=${encodeURIComponent(s.id)}`)} target="_blank" rel="noopener noreferrer" className="break-words font-medium text-brand underline-offset-2 hover:underline">{s.title}</a>
                        <span className="ml-2 inline-flex align-middle"><StatusBadge status={s.status} /></span>
                        <span className="block text-[13px] text-muted">{formatDateTime(s.createdAt)}{s.lastReply ? ` · Đã trả lời: ${s.lastReply}` : ""}</span>
                      </li>
                    ))}
                  </ul>
                </Section>
              ) : null}

              <Section title="Ngữ cảnh">
                <dl>
                  <Row label="Phạm vi">{fb.scope === "system" ? "Toàn hệ thống" : "Một trang cụ thể"}</Row>
                  {fb.pagePath ? (
                    <Row label="Trang">
                      {fb.pageUrl && /^https?:\/\//i.test(fb.pageUrl) ? (
                        <a href={fb.pageUrl} target="_blank" rel="noreferrer noopener" className="text-brand underline-offset-2 hover:underline">
                          {fb.pagePath}
                        </a>
                      ) : (
                        fb.pagePath
                      )}
                    </Row>
                  ) : null}
                  {extraObj?.pageTitle ? <Row label="Tiêu đề trang">{String(extraObj.pageTitle)}</Row> : null}
                  {fb.pageUrl ? (
                    <Row label="Địa chỉ đầy đủ">
                      <code className="break-all font-mono text-xs text-muted">{fb.pageUrl}</code>
                    </Row>
                  ) : null}
                  {target ? (
                    <Row label="Phần tử đã chỉ">
                      {target.text ? <span className="block">“{target.text}”</span> : null}
                      <code className="block break-all font-mono text-xs text-muted">{target.selector}</code>
                    </Row>
                  ) : null}
                  {fb.contentRef ? (
                    <Row label="Đối tượng nội dung">
                      <code className="font-mono text-[13px]">{fb.contentRef}</code>
                    </Row>
                  ) : null}
                  {fb.priority ? <Row label="Mức ưu tiên">{PRIORITY_LABEL[fb.priority as Priority] ?? fb.priority}</Row> : null}
                  {fb.successCriteria ? <Row label="Tiêu chí hoàn thành">{fb.successCriteria}</Row> : null}
                </dl>
                {hasSuggestion ? (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3">
                      <div className="mb-1 text-xs font-semibold text-red-700 dark:text-red-300">Chữ hiện tại</div>
                      <p className="whitespace-pre-wrap break-words text-sm">{fb.suggestion?.before || "—"}</p>
                    </div>
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                      <div className="mb-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">Sửa thành</div>
                      <p className="whitespace-pre-wrap break-words text-sm">{fb.suggestion?.after || "—"}</p>
                    </div>
                  </div>
                ) : null}
                {extraJson ? (
                  <details className="mt-3 text-sm">
                    <summary className="cursor-pointer text-muted">Dữ liệu riêng của ứng dụng</summary>
                    <pre className="mt-1 overflow-x-auto rounded-lg bg-surface-2 p-3 font-mono text-xs">{extraJson}</pre>
                  </details>
                ) : null}
              </Section>

              <Section title={`Tệp đính kèm (${fb.attachments.length})`}>
                {fb.attachments.length === 0 ? (
                  <p className="text-sm text-muted">Không có tệp đính kèm.</p>
                ) : (
                  <>
                    <div className="mb-3 flex flex-wrap gap-3">
                      {fb.attachments.filter((a) => a.mimeType.startsWith("image/")).map((a) => (
                        <a key={a.id} href={withBase(`/api/admin/attachments/${a.id}`)} target="_blank" rel="noopener noreferrer" title={a.fileName}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={withBase(`/api/admin/attachments/${a.id}`)} alt={a.fileName} loading="lazy" className="max-h-44 max-w-full rounded-lg border border-line object-contain" />
                        </a>
                      ))}
                    </div>
                    <ul className="divide-y divide-line rounded-lg border border-line">
                      {fb.attachments.map((a) => (
                        <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                          <a href={withBase(`/api/admin/attachments/${a.id}`)} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-brand underline-offset-2 hover:underline">
                            {a.fileName}
                          </a>
                          <span className="shrink-0 text-xs text-muted">
                            {a.mimeType} · {formatBytes(a.sizeBytes)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Section>

              <Section title="Chỉ số">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Metric label="Mật độ quy chiếu" value={fb.refDensity} />
                  <Metric label="Số vòng hỏi lại" value={fb.clarifyRounds} />
                  <Metric label="Số lượt chạy AI" value={fb.agentRuns} />
                  <Metric label="Chi phí" value={`$${fb.costUsd.toFixed(2)}`} />
                  <Metric label="Kết quả kiểm chứng" value={fb.verifyResult ? (VERIFY_LABEL[fb.verifyResult] ?? fb.verifyResult) : "—"} />
                  <Metric label="Người gửi xác nhận" value={fb.userVerdict ? (VERDICT_LABEL[fb.userVerdict] ?? fb.userVerdict) : "—"} />
                </div>
                {fb.aiModel || fb.claimedBy || fb.rolledBack || fb.planApproval ? (
                  <p className="mt-2 text-[13px] text-muted">
                    {[fb.aiModel ? `Mô hình: ${fb.aiModel}` : null, fb.claimedBy ? `Đang giữ việc: ${fb.claimedBy}` : null, fb.planApproval ? `Kế hoạch: ${fb.planApproval === "approved" ? "đã duyệt" : "chờ duyệt"}` : null, fb.rolledBack ? "Đã hoàn tác thay đổi" : null].filter(Boolean).join(" · ")}
                  </p>
                ) : null}
              </Section>

              <Section title={`Trao đổi (${messages.length})`}>
                {messages.length === 0 ? (
                  <p className="text-sm text-muted">Chưa có tin nhắn.</p>
                ) : (
                  <ol className="space-y-3">
                    {messages.map((m) => {
                      const muted = m.kind !== "chat";
                      return (
                        <li key={m.id} className={muted ? "opacity-75" : ""}>
                          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                            <span className={`font-semibold ${m.role === "admin" ? "text-brand" : m.role === "ai" ? "text-violet-700 dark:text-violet-300" : "text-fg"}`}>
                              {m.authorName || ROLE_LABEL[m.role] || m.role}
                            </span>
                            <span>{ROLE_LABEL[m.role] ?? m.role}</span>
                            {m.kind === "progress" ? <Badge className="bg-surface-2 text-muted">Tiến độ</Badge> : null}
                            {m.kind === "system" ? <Badge className="bg-surface-2 text-muted">Hệ thống</Badge> : null}
                            <span>{formatDateTime(m.createdAt)}</span>
                          </div>
                          <p className={`mt-1 whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm leading-relaxed ${m.role === "user" ? "bg-surface-2" : "bg-brand/10"}`}>{m.body}</p>
                        </li>
                      );
                    })}
                  </ol>
                )}
                <div ref={timeline} />
              </Section>

              <Section title="Sự kiện">
                <ol className="space-y-1.5 border-l border-line pl-4">
                  {fb.events.map((e) => (
                    <li key={e.id} className="relative text-sm">
                      <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-line" aria-hidden />
                      <span>{eventText(e)}</span>
                      <span className="block text-xs text-muted">
                        {ACTOR_LABEL[e.actor] ?? e.actor} · {formatDateTime(e.createdAt)}
                      </span>
                      {e.detail && typeof e.detail === "object" ? <code className="block break-all font-mono text-[11px] text-muted">{JSON.stringify(e.detail)}</code> : null}
                    </li>
                  ))}
                </ol>
              </Section>
            </>
          ) : null}
        </div>

        {fb && data?.canWrite === false ? (
          <div className="border-t border-line bg-surface px-5 py-3 text-[13px] text-muted">Bạn chỉ có quyền xem dự án này — không trả lời hay đổi trạng thái được.</div>
        ) : fb ? (
          <div className="space-y-2.5 border-t border-line bg-surface px-5 py-3">
            {actionError ? <Alert tone="error">{actionError}</Alert> : null}
            <Textarea value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Trả lời người gửi (hiện trong luồng trao đổi và gửi webhook cho ứng dụng)…" rows={2} aria-label="Trả lời người gửi" className="min-h-16 resize-y" />
            {data?.isReporter && fb.planApproval === "requested" && fb.status === "awaiting_user" ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2/50 px-3 py-2">
                <span className="min-w-0 flex-1 basis-56 text-[13px] leading-snug text-muted">AI đã trình kế hoạch ở phần trao đổi. Duyệt thì AI bắt đầu làm; muốn chỉnh thì trả lời bên trên.</span>
                <Button icon="check" size="sm" disabled={busy} onClick={() => void approvePlan()}>Duyệt kế hoạch</Button>
              </div>
            ) : null}
            {fb.project.mode !== "execute" ? null : data?.canManage === false ? (
              <p className="rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-[13px] text-muted">
                {fb.approvedAt ? "Yêu cầu đã được duyệt." : "Yêu cầu chưa được duyệt."} Vai trò của bạn trả lời được; duyệt và đổi trạng thái do quản trị dự án làm.
              </p>
            ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2/50 px-3 py-2">
              <span className="min-w-0 flex-1 basis-56 text-[13px] leading-snug text-muted">
                {fb.approvedAt ? <>Đã duyệt{fb.approvedBy ? ` bởi ${fb.approvedBy}` : ""} ({formatDateTime(fb.approvedAt)}): AI của dự án được phép đọc và xử lý góp ý này.</> : "Chưa duyệt. Nếu dự án bật “cần duyệt”, AI chưa thấy góp ý này — hãy đọc kỹ rồi duyệt."}
              </span>
              <Button icon={fb.approvedAt ? "x" : "check"} size="sm" variant={fb.approvedAt ? "secondary" : "primary"} disabled={busy} onClick={() => void setApproved(!fb.approvedAt)}>
                {fb.approvedAt ? "Bỏ duyệt" : "Duyệt để AI xử lý"}
              </Button>
            </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              <Button icon="send" size="sm" onClick={() => void send(null, reply)} disabled={busy || !reply.trim()}>
                {busy ? <Spinner /> : null}
                Gửi trả lời
              </Button>
              {data?.canManage === false ? null : (
                <>
                  <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden />
                  <span className="text-[13px] text-muted">Đổi trạng thái:</span>
                  {HUMAN_SETTABLE.map((s) => (
                    <Button key={s} size="sm" variant={fb.status === s ? "primary" : "secondary"} disabled={busy || fb.status === s} onClick={() => pickStatus(s)}>
                      {STATUS_LABEL[s]}
                    </Button>
                  ))}
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {fb && editing ? (
        <EditDialog
          fb={fb}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await load();
            onChanged();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting}
        danger
        title="Chuyển góp ý này vào thùng rác?"
        message="Góp ý biến mất khỏi bảng và AI không còn thấy. Bạn khôi phục lại hoặc xoá hẳn được ở trang Thùng rác."
        confirmLabel="Chuyển vào thùng rác"
        onCancel={() => setDeleting(false)}
        onConfirm={async () => {
          const r = await api(`/api/admin/feedback/${id}`, { method: "DELETE" });
          if (!r.ok) return r.error;
          setDeleting(false);
          onChanged();
          onClose();
        }}
      />
      <ConfirmDialog
        open={rejecting}
        danger
        title="Không thực hiện góp ý này?"
        message="Góp ý chuyển sang “Không thực hiện” và người gửi nhận được lý do bên dưới."
        inputLabel="Lý do (gửi cho người gửi)"
        inputRequired
        inputInitial={reply}
        confirmLabel="Không thực hiện"
        onCancel={() => setRejecting(false)}
        onConfirm={async (reason) => {
          const err = await send("rejected", reason);
          if (typeof err === "string") return err;
          setRejecting(false);
        }}
      />
    </div>
  );
}

/** Sửa nội dung góp ý: tiêu đề, mô tả, loại, mức ưu tiên (quản trị dự án). Mỗi lần sửa ghi một dòng vào nhật ký của góp ý. */
function EditDialog({ fb, onClose, onSaved }: { fb: Detail; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [title, setTitle] = useState(fb.title);
  const [body, setBody] = useState(fb.body ?? "");
  const [kind, setKind] = useState(fb.kind);
  const [priority, setPriority] = useState(fb.priority ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const r = await api(`/api/admin/feedback/${fb.id}`, {
      method: "PATCH",
      body: { title: title.trim(), body: body.trim() ? body : null, kind, priority: priority || null },
    });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    await onSaved();
  }

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title="Sửa góp ý"
      description="Người gửi vẫn thấy bản đã sửa. Lịch sử sửa nằm trong nhật ký của góp ý."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Huỷ
          </Button>
          <Button icon="save" onClick={() => void save()} disabled={busy || title.trim().length < 4}>
            {busy ? <Spinner /> : null}
            Lưu
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Tiêu đề">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </Field>
        <Field label="Mô tả chi tiết">
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={7} className="resize-y" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Loại">
            <Select value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Mức ưu tiên">
            <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="">Chưa đặt</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {error ? <Alert tone="error">{error}</Alert> : null}
      </div>
    </Modal>
  );
}
