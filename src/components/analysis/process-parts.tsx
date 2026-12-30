"use client";

/** Phần dùng chung của bảng quy trình và vòng rà soát. */
import { useState } from "react";
import type { ProcessView } from "@/lib/analysis-db";
import { MARK_TEXT, type Mark } from "@/lib/process";
import { api } from "../api";
import { formatDateTime } from "../format";
import { ConfirmDialog } from "../ui/Modal";
import { Badge, Button, Input, Textarea } from "../ui/primitives";
import type { Json } from "./shared";

export type Note = Json<ProcessView>["notes"][number];

const MARK_CLS: Record<Mark, string> = {
  keep: "bg-surface-2 text-muted ring-1 ring-inset ring-line",
  edit: "bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-300",
  add: "bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-300",
  remove: "bg-red-100 text-red-900 dark:bg-red-400/15 dark:text-red-300",
};
export const MarkBadge = ({ mark }: { mark: string }) => <Badge className={MARK_CLS[mark as Mark] ?? MARK_CLS.keep}>{MARK_TEXT[mark as Mark] ?? mark}</Badge>;
export const openQuestions = (notes: Note[]) => notes.filter((n) => n.kind === "question" && !n.answeredAt).length;

export function Notes({ notes, base, processId, stepId, canComment, reload }: { notes: Note[]; base: string; processId: string; stepId?: string; canComment: boolean; reload: () => Promise<void> }) {
  const [body, setBody] = useState("");
  const [question, setQuestion] = useState(false);
  const [askWho, setAskWho] = useState("");
  const [answer, setAnswer] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function add() {
    if (!body.trim() || busy) return;
    setBusy(true);
    const r = await api(`${base}/notes`, { body: { processId, ...(stepId ? { stepId } : {}), kind: question ? "question" : "comment", body, ...(question && askWho.trim() ? { askWho } : {}) } });
    setBusy(false);
    setError(r.ok ? null : r.error);
    if (r.ok) { setBody(""); setAskWho(""); setQuestion(false); await reload(); }
  }
  return (
    <div>
      <h3 className="text-[13px] font-medium text-muted">Trao đổi và điểm cần xác nhận</h3>
      <ul className="mt-1.5 space-y-2">
        {notes.map((n) => (
          <li key={n.id} className={`rounded-lg border px-3 py-2 text-sm ${n.kind === "question" && !n.answeredAt ? "border-amber-500/50 bg-amber-500/10" : "border-line"}`}>
            <div className="text-[13px] text-muted">{n.authorName} · {formatDateTime(n.createdAt)}{n.kind === "question" ? ` · cần xác nhận${n.askWho ? ` (hỏi ${n.askWho})` : ""}` : ""}</div>
            <p className="mt-0.5 whitespace-pre-wrap break-words">{n.body}</p>
            {n.answeredAt ? <div className="mt-1.5 border-l-2 border-line pl-2.5"><div className="text-[13px] text-muted">{n.answeredBy} trả lời · {formatDateTime(n.answeredAt)}</div><p className="whitespace-pre-wrap break-words">{n.answer}</p></div> : null}
            {n.kind === "question" && canComment ? <button type="button" className="mt-1 text-[13px] font-medium text-brand hover:underline" onClick={() => setAnswer(n)}>{n.answeredAt ? "Sửa câu trả lời" : "Trả lời"}</button> : null}
          </li>
        ))}
        {!notes.length ? <li className="text-sm text-muted">Chưa có trao đổi nào.</li> : null}
      </ul>
      {canComment ? (
        <div className="mt-2 space-y-2">
          <Textarea aria-label="Nội dung trao đổi" rows={2} maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Viết trao đổi hoặc điểm cần xác nhận" />
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={question} onChange={(e) => setQuestion(e.target.checked)} />Cần xác nhận</label>
            {question ? <Input aria-label="Hỏi ai" value={askWho} maxLength={120} onChange={(e) => setAskWho(e.target.value)} placeholder="Hỏi ai (tuỳ chọn)" className="w-44" /> : null}
            <Button size="sm" icon="send" disabled={!body.trim() || busy} onClick={() => void add()} className="ml-auto">Gửi</Button>
          </div>
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        </div>
      ) : null}
      <ConfirmDialog open={!!answer} title="Trả lời điểm cần xác nhận" message={<p className="whitespace-pre-wrap">{answer?.body}</p>} inputLabel="Câu trả lời" inputRequired inputInitial={answer?.answer ?? ""} confirmLabel="Lưu câu trả lời" onCancel={() => setAnswer(null)}
        onConfirm={async (v) => { const r = await api(`${base}/notes/${answer!.id}`, { method: "PATCH", body: { answer: v } }); if (!r.ok) return r.error; setAnswer(null); await reload(); }} />
    </div>
  );
}

export const FIELD_TEXT: Record<string, string> = { code: "Mã", actor: "Ai làm", action: "Việc", detail: "Chi tiết", input: "Đầu vào", output: "Đầu ra", deadline: "Thời hạn", nextCodes: "Bước tiếp", rejectTo: "Quay về khi không đạt", mark: "Đánh dấu", source: "Nguồn", systemNote: "Ghi nhận trên hệ thống", name: "Tên quy trình", description: "Mô tả", inputs: "Đầu vào", outputs: "Đầu ra", rules: "Quy tắc nghiệp vụ", order: "Thứ tự bước" };
export const show = (k: string, v: unknown) => (Array.isArray(v) ? v.join(", ") : k === "mark" ? MARK_TEXT[v as Mark] : v == null ? "" : String(v)) || "(trống)";
