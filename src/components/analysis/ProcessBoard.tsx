"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ProcessView } from "@/lib/analysis-db";
import { layoutFlow, MARKS, MARK_TEXT, SYSTEM_TEXT, type Mark } from "@/lib/process";
import { api } from "../api";
import { formatDateTime, timeAgo } from "../format";
import { AddButton, ConfirmDialog, Modal } from "../ui/Modal";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, SearchInput, Select, Spinner, Textarea, Toolbar } from "../ui/primitives";
import { useLoader } from "../useLoader";
import { FnBadge, Legend, ProjectSelect, Prose, Segmented, SheetButtons, SidePanel, StackBar, SystemBadge, SYSTEM_COLOR, type Json, type ProjectOption, type Segment } from "./shared";

type Proc = Json<ProcessView>;
type Step = Proc["steps"][number];
type Note = Proc["notes"][number];
type Fn = { id: string; code: string; name: string };
type Data = { processes: Proc[]; functions: Fn[]; canWrite: boolean; canComment: boolean };
type View = "table" | "roles" | "flow";
const VIEWS: { id: View; label: string }[] = [{ id: "table", label: "Bảng bước" }, { id: "roles", label: "Theo vai trò" }, { id: "flow", label: "Sơ đồ" }];
const FILTERS = [["", "Mọi bước"], ["question", "Còn điểm cần xác nhận"], ["nofn", "Chưa nối chức năng"], ["no", "Hệ thống chưa có"], ["partial", "Hệ thống có một phần"], ["unknown", "Chưa rõ hệ thống"], ["changed", "Sửa, bổ sung, thừa"]] as const;

const MARK_CLS: Record<Mark, string> = {
  keep: "bg-surface-2 text-muted ring-1 ring-inset ring-line",
  edit: "bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-300",
  add: "bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-300",
  remove: "bg-red-100 text-red-900 dark:bg-red-400/15 dark:text-red-300",
};
const MarkBadge = ({ mark }: { mark: string }) => <Badge className={MARK_CLS[mark as Mark] ?? MARK_CLS.keep}>{MARK_TEXT[mark as Mark] ?? mark}</Badge>;
const openQuestions = (notes: Note[]) => notes.filter((n) => n.kind === "question" && !n.answeredAt).length;

export function ProcessBoard({ slug, projects, initial }: { slug: string; projects: ProjectOption[]; initial: { view: string; filter: string; step: string } }) {
  const base = `/api/admin/projects/${encodeURIComponent(slug)}`;
  const { data, error, reload } = useLoader<Data>(`${base}/process`, 60000);
  const [view, setView] = useState<View>(VIEWS.some((v) => v.id === initial.view) ? (initial.view as View) : "table");
  const [filter, setFilter] = useState(FILTERS.some((f) => f[0] === initial.filter) ? initial.filter : "");
  const [q, setQ] = useState("");
  const [stepId, setStepId] = useState(initial.step);
  const [procEdit, setProcEdit] = useState<Proc | "new" | null>(null);
  const [adding, setAdding] = useState<Proc | null>(null);

  const all = useMemo(() => data?.processes ?? [], [data]);
  const shown = useMemo(() => {
    const k = q.normalize("NFC").trim().toLowerCase();
    const hit = (...t: (string | null)[]) => !k || t.some((x) => x?.normalize("NFC").toLowerCase().includes(k));
    const ok = (s: Step) =>
      !filter || (filter === "question" ? openQuestions(s.notes) > 0 : filter === "nofn" ? !s.functions.length && s.mark !== "remove" : filter === "changed" ? s.mark !== "keep" : s.system === filter);
    return all
      .map((p) => {
        const whole = hit(p.code, p.name);
        return { p, steps: p.steps.filter((s) => ok(s) && (whole || hit(s.code, s.actor, s.action, s.detail))), whole: whole && (!filter || (filter === "question" && openQuestions(p.notes) > 0)) };
      })
      .filter((x) => x.steps.length || x.whole);
  }, [all, q, filter]);

  const steps = all.flatMap((p) => p.steps);
  const live = steps.filter((s) => s.mark !== "remove");
  const seg: Segment[] = (["yes", "partial", "no", "unknown"] as const).map((k) => ({ key: k, label: SYSTEM_TEXT[k], value: live.filter((s) => s.system === k).length, color: SYSTEM_COLOR[k] }));
  const asked = all.reduce((n, p) => n + openQuestions(p.notes) + p.steps.reduce((m, s) => m + openQuestions(s.notes), 0), 0);
  const cur = all.flatMap((p) => p.steps.map((s) => ({ p, s }))).find((x) => x.s.id === stepId) ?? null;

  return (
    <div>
      <PageHeader title="Quy trình nghiệp vụ" description="Bảng là bản chính; sơ đồ được vẽ tự động từ bảng. Bấm một bước để xem chi tiết, trao đổi và nối với chức năng.">
        <div className="flex flex-wrap items-center gap-2">
          <ProjectSelect path="/process" projects={projects} value={slug} />
          <SheetButtons slug={slug} kind="process" canWrite={!!data?.canWrite} onDone={() => void reload()} />
        </div>
      </PageHeader>
      {error ? <Alert tone="error" className="mb-3">{error}</Alert> : null}
      {!data && !error ? <p className="py-8 text-center text-sm text-muted">Đang tải…</p> : null}
      {data ? (
        <>
          {live.length ? (
            <Card className="mb-4 p-4">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span><strong>{all.length}</strong> quy trình, <strong>{live.length}</strong> bước. Hệ thống đã đáp ứng tới đâu:</span>
                <span className="text-muted">
                  {live.filter((s) => !s.functions.length).length ? <button type="button" className="hover:underline" onClick={() => setFilter("nofn")}>{live.filter((s) => !s.functions.length).length} bước chưa nối chức năng</button> : "Mọi bước đã nối chức năng"}
                  {asked ? <> · <button type="button" className="font-medium text-amber-700 hover:underline dark:text-amber-300" onClick={() => setFilter("question")}>{asked} điểm cần xác nhận</button></> : null}
                </span>
              </div>
              <StackBar segments={seg} label="Mức đáp ứng của hệ thống" />
              <div className="mt-2"><Legend segments={seg} /></div>
            </Card>
          ) : null}
          <Toolbar
            left={<>
              <SearchInput value={q} onChange={setQ} placeholder="Tìm quy trình, bước, vai trò" />
              <Select aria-label="Lọc bước" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-auto max-w-full">{FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
              <Segmented label="Kiểu xem" options={VIEWS} value={view} onChange={setView} />
            </>}
            right={data.canWrite ? <AddButton onClick={() => setProcEdit("new")}>Thêm quy trình</AddButton> : null}
          />
          {!all.length ? <EmptyState title="Chưa có quy trình nào">{data.canWrite ? "Nhập tệp Excel đang dùng, hoặc thêm từng quy trình." : "Nhóm phân tích chưa đưa bảng quy trình lên."}</EmptyState> : !shown.length ? <EmptyState title="Không có bước nào khớp bộ lọc" /> : null}
          {view === "flow" && shown.length ? <p className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted"><span>Nét liền: bước tiếp đã khai</span><span>Nét chấm: tạm nối theo thứ tự bảng</span><span>Nét đứt đỏ: quay về khi không đạt</span><span>Vạch màu bên trái ô: mức đáp ứng của hệ thống</span></p> : null}
          <div className="space-y-4">
            {shown.map(({ p, steps: list }) => (
              <Card key={p.id} className="overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-60">
                    {p.section ? <div className="text-[13px] text-muted">{p.section}</div> : null}
                    <h2 className="text-base font-semibold leading-snug">{p.code}. {p.name}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted"><MarkBadge mark={p.mark} />{p.steps.length} bước{p.deadline ? ` · thời hạn ${p.deadline}` : ""}</div>
                  </div>
                  {data.canWrite ? <div className="flex gap-1.5"><Button size="sm" variant="secondary" icon="plus" onClick={() => setAdding(p)}>Thêm bước</Button><Button size="sm" variant="secondary" icon="edit" iconOnly onClick={() => setProcEdit(p)}>Sửa quy trình</Button></div> : null}
                </div>
                <ProcessInfo p={p} base={base} canComment={data.canComment} reload={reload} />
                {list.length ? view === "table" ? <StepTable steps={list} onOpen={setStepId} /> : view === "roles" ? <RoleTable steps={list} onOpen={setStepId} /> : <FlowChart steps={p.steps} onOpen={setStepId} /> : null}
              </Card>
            ))}
          </div>
        </>
      ) : null}
      {procEdit && data ? <ProcessForm base={base} p={procEdit === "new" ? null : procEdit} onClose={() => setProcEdit(null)} onSaved={() => { setProcEdit(null); void reload(); }} /> : null}
      {adding && data ? <StepForm base={base} p={adding} step={null} functions={data.functions} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); void reload(); }} /> : null}
      {cur && data ? <StepPanel key={cur.s.id} base={base} slug={slug} p={cur.p} s={cur.s} data={data} onClose={() => setStepId("")} reload={reload} /> : null}
    </div>
  );
}

function ProcessInfo({ p, base, canComment, reload }: { p: Proc; base: string; canComment: boolean; reload: () => Promise<void> }) {
  const asked = openQuestions(p.notes);
  if (!canComment && !p.description && !p.rules && !p.inputs && !p.outputs && !p.systemNote && !p.itStatus && !p.notes.length) return null;
  return (
    <details className="border-t border-line text-sm">
      <summary className="cursor-pointer px-4 py-2 text-muted hover:text-fg">Mô tả và trao đổi chung{p.notes.length ? ` (${p.notes.length})` : ""}{asked ? <span className="ml-1.5 font-medium text-amber-700 dark:text-amber-300">{asked} điểm cần xác nhận</span> : null}</summary>
      <div className="space-y-3 px-4 pb-4">
        <Prose label="Mô tả" text={p.description} />
        <Prose label="Đầu vào" text={p.inputs} />
        <Prose label="Đầu ra" text={p.outputs} />
        <Prose label="Quy tắc nghiệp vụ" text={p.rules} />
        <Prose label="Hiện trạng ứng dụng CNTT" text={p.itStatus} />
        <Prose label="Ghi nhận trên hệ thống" text={p.systemNote} />
        <Prose label="Nguồn" text={p.source} />
        <Notes notes={p.notes} base={base} processId={p.id} canComment={canComment} reload={reload} />
      </div>
    </details>
  );
}

const th = "px-3 py-2 text-left text-[13px] font-medium text-muted";

function StepTable({ steps, onOpen }: { steps: Step[]; onOpen: (id: string) => void }) {
  return (
    <div className="overflow-x-auto border-t border-line">
      <table className="w-full min-w-[52rem] text-sm">
        <thead className="bg-surface-2/60"><tr><th className={`${th} pl-4`}>Mã</th><th className={th}>Ai làm</th><th className={th}>Việc</th><th className={th}>Vào → ra</th><th className={th}>Thời hạn</th><th className={th}>Đánh dấu</th><th className={th}>Hệ thống</th><th className={th}>Chức năng</th></tr></thead>
        <tbody>
          {steps.map((s) => {
            const asked = openQuestions(s.notes);
            return (
              <tr key={s.id} onClick={() => onOpen(s.id)} className="cursor-pointer border-t border-line align-top hover:bg-surface-2/60">
                <td className="whitespace-nowrap px-3 py-2 pl-4 font-mono text-[13px]">{s.code ?? "–"}</td>
                <td className="px-3 py-2">{s.actor}</td>
                <td className="px-3 py-2">
                  <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(s.id); }} className={`text-left font-medium hover:text-brand ${s.mark === "remove" ? "line-through opacity-70" : ""}`}>{s.action}</button>
                  {asked ? <div className="mt-0.5 text-[13px] font-medium text-amber-700 dark:text-amber-300">{asked} điểm cần xác nhận</div> : null}
                  {s.notes.length > asked ? <div className="mt-0.5 text-[13px] text-muted">{s.notes.length - asked} trao đổi</div> : null}
                </td>
                <td className="px-3 py-2 text-[13px] text-muted">{s.input || s.output ? `${s.input ?? "…"} → ${s.output ?? "…"}` : "–"}</td>
                <td className="px-3 py-2 text-[13px]">{s.deadline ?? "–"}</td>
                <td className="px-3 py-2"><MarkBadge mark={s.mark} /></td>
                <td className="px-3 py-2"><SystemBadge status={s.system} /></td>
                <td className="px-3 py-2 font-mono text-[13px]">{s.functions.length ? s.functions.map((f) => f.code).join(", ") : <span className="whitespace-nowrap font-sans text-muted">chưa nối</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Mỗi vai trò một cột, giống bảng Excel nhóm phân tích đang dùng. */
function RoleTable({ steps, onOpen }: { steps: Step[]; onOpen: (id: string) => void }) {
  const actors = [...new Set(steps.map((s) => s.actor))];
  return (
    <div className="overflow-x-auto border-t border-line">
      <table className="w-full table-fixed text-sm" style={{ minWidth: `${actors.length * 14}rem` }}>
        <thead className="bg-surface-2/60"><tr>{actors.map((a) => <th key={a} className={`${th} border-r border-line last:border-0`}>{a}</th>)}</tr></thead>
        <tbody><tr className="align-top">
          {actors.map((a) => (
            <td key={a} className="space-y-2 border-r border-line p-2 last:border-0">
              {steps.filter((s) => s.actor === a).map((s) => (
                <button key={s.id} type="button" onClick={() => onOpen(s.id)} className="block w-full rounded-lg border border-line border-l-4 bg-surface px-2.5 py-2 text-left hover:border-brand/60" style={{ borderLeftColor: SYSTEM_COLOR[s.system] }}>
                  <span className="flex flex-wrap items-center gap-1.5"><span className="font-mono text-xs text-muted">{s.code ?? "–"}</span>{s.mark !== "keep" ? <MarkBadge mark={s.mark} /> : null}</span>
                  <span className={`mt-0.5 block leading-snug ${s.mark === "remove" ? "line-through opacity-70" : ""}`}>{s.action}</span>
                  <span className="mt-0.5 block text-xs text-muted">Hệ thống: {SYSTEM_TEXT[s.system].toLowerCase()}</span>
                </button>
              ))}
            </td>
          ))}
        </tr></tbody>
      </table>
    </div>
  );
}

/** Sơ đồ làn bơi vẽ từ bảng: nét liền = bước tiếp đã khai, nét chấm = mới nối theo thứ tự, nét đứt đỏ = quay về khi không đạt. */
function FlowChart({ steps, onOpen }: { steps: Step[]; onOpen: (id: string) => void }) {
  const f = useMemo(() => layoutFlow(steps), [steps]);
  const byId = new Map(steps.map((s) => [s.id, s]));
  const LW = 120, CW = 190, RH = 104, BW = 158, BH = 72, W = LW + f.cols * CW + 10, H = f.lanes.length * RH;
  const pos = new Map(f.nodes.map((n) => [n.id, { x: LW + n.col * CW + (CW - BW) / 2, y: n.lane * RH + (RH - BH) / 2 }]));
  const path = (from: string, to: string) => {
    const a = pos.get(from)!, b = pos.get(to)!;
    if (b.x > a.x) {
      const x1 = a.x + BW, y1 = a.y + BH / 2, x2 = b.x - 5, y2 = b.y + BH / 2;
      // Cùng làn mà cách xa thì vòng xuống dưới để không đi xuyên qua ô ở giữa.
      if (a.y === b.y && b.x - a.x > CW) return `M${a.x + BW / 2},${a.y + BH} v8 H${b.x + BW / 2} v-3`;
      const mid = x2 - (CW - BW) / 2;
      return `M${x1},${y1} H${mid} V${y2} H${x2}`;
    }
    const x1 = a.x + BW / 2 - 16, x2 = b.x + BW / 2 + 16;
    return a.y === b.y ? `M${x1},${a.y} v-9 H${x2} v4` : a.y > b.y ? `M${x1},${a.y} V${b.y + BH + 12} H${x2} V${b.y + BH + 5}` : `M${x1},${a.y + BH} V${b.y - 12} H${x2} V${b.y - 5}`;
  };
  if (!f.nodes.length) return null;
  return (
    <div className="border-t border-line">
      <div className="overflow-x-auto">
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block" role="group" aria-label="Sơ đồ quy trình theo vai trò. Nội dung đầy đủ có ở kiểu xem Bảng bước.">
          <defs>{(["fg", "reject"] as const).map((k) => <marker key={k} id={`arrow-${k}`} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill={k === "fg" ? "var(--muted)" : "var(--st-fail)"} /></marker>)}</defs>
          {f.lanes.map((l, i) => (
            <g key={l}>
              <rect x="0" y={i * RH} width={W} height={RH} fill={i % 2 ? "var(--surface)" : "var(--surface-2)"} opacity={i % 2 ? 1 : 0.55} />
              <foreignObject x="0" y={i * RH} width={LW - 8} height={RH}><div className="flex h-full items-center overflow-hidden pl-3 text-[13px] font-medium leading-tight">{l}</div></foreignObject>
            </g>
          ))}
          {f.edges.map((e, i) => <path key={i} d={path(e.from, e.to)} fill="none" stroke={e.kind === "reject" ? "var(--st-fail)" : "var(--muted)"} strokeWidth="1.5" strokeDasharray={e.kind === "implied" ? "2 4" : e.kind === "reject" ? "6 4" : undefined} markerEnd={`url(#arrow-${e.kind === "reject" ? "reject" : "fg"})`} />)}
          {f.nodes.map((n) => {
            const s = byId.get(n.id)!, p = pos.get(n.id)!;
            return (
              <foreignObject key={n.id} x={p.x} y={p.y} width={BW} height={BH}>
                <button type="button" onClick={() => onOpen(s.id)} title={`${s.code ? `${s.code}. ` : ""}${s.action} (hệ thống: ${SYSTEM_TEXT[s.system].toLowerCase()})`} className="h-full w-full overflow-hidden rounded-lg border border-line border-l-4 bg-surface px-2 py-1 text-left hover:border-brand" style={{ borderLeftColor: SYSTEM_COLOR[s.system] }}>
                  <span className="block truncate font-mono text-[11px] text-muted">{s.code ?? "–"}{s.mark !== "keep" ? ` · ${MARK_TEXT[s.mark as Mark]}` : ""}</span>
                  <span className="line-clamp-3 text-[12.5px] leading-tight">{s.action}</span>
                </button>
              </foreignObject>
            );
          })}
        </svg>
      </div>
      {f.undeclared ? <p className="border-t border-line px-4 py-2 text-[13px] text-muted">Chưa bước nào khai bước tiếp, nên sơ đồ chỉ nối trong từng vai trò. Mở một bước, bấm Sửa và điền “Bước tiếp” để thấy luồng giữa các vai trò.</p> : null}
      {f.missing.length ? <p className="border-t border-line px-4 py-2 text-[13px] font-medium text-amber-700 dark:text-amber-300">Không thấy bước có mã: {f.missing.join(", ")}</p> : null}
    </div>
  );
}

function Notes({ notes, base, processId, stepId, canComment, reload }: { notes: Note[]; base: string; processId: string; stepId?: string; canComment: boolean; reload: () => Promise<void> }) {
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

const FIELD_TEXT: Record<string, string> = { code: "Mã", actor: "Ai làm", action: "Việc", detail: "Chi tiết", input: "Đầu vào", output: "Đầu ra", deadline: "Thời hạn", nextCodes: "Bước tiếp", rejectTo: "Quay về khi không đạt", mark: "Đánh dấu", source: "Nguồn", systemNote: "Ghi nhận trên hệ thống" };
type Rev = { id: string; byName: string; createdAt: string; changes: Record<string, [unknown, unknown]> };
const show = (k: string, v: unknown) => (Array.isArray(v) ? v.join(", ") : k === "mark" ? MARK_TEXT[v as Mark] : v == null ? "" : String(v)) || "(trống)";

function StepPanel({ base, slug, p, s, data, onClose, reload }: { base: string; slug: string; p: Proc; s: Step; data: Data; onClose: () => void; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revs, setRevs] = useState<Rev[] | null>(null);
  useEffect(() => {
    if (!s.revisions) return;
    let alive = true;
    void api<{ revisions: Rev[] }>(`${base}/steps/${s.id}`).then((r) => { if (alive && r.ok) setRevs(r.data.revisions); });
    return () => { alive = false; };
  }, [base, s.id, s.revisions]);
  async function move(dir: "up" | "down") {
    const r = await api(`${base}/steps/${s.id}`, { method: "PATCH", body: { move: dir } });
    setError(r.ok ? null : r.error);
    if (r.ok) await reload();
  }
  return (
    <SidePanel title={`${s.code ? `${s.code}. ` : ""}${s.action}`} onClose={onClose}
      sub={<><span>{p.code}. {p.name}</span><MarkBadge mark={s.mark} /><SystemBadge status={s.system} /></>}
      actions={data.canWrite ? <><Button size="sm" variant="ghost" icon="up" iconOnly onClick={() => void move("up")}>Lên trên</Button><Button size="sm" variant="ghost" icon="down" iconOnly onClick={() => void move("down")}>Xuống dưới</Button><Button size="sm" variant="ghost" icon="edit" iconOnly onClick={() => setEditing(true)}>Sửa bước</Button><Button size="sm" variant="ghost" icon="trash" iconOnly onClick={() => setArchiving(true)}>Lưu trữ bước</Button></> : null}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Prose label="Ai làm" text={s.actor} />
      <Prose label="Chi tiết" text={s.detail} />
      <Prose label="Đầu vào" text={s.input} />
      <Prose label="Đầu ra" text={s.output} />
      <Prose label="Thời hạn" text={s.deadline} />
      <Prose label="Bước tiếp" text={s.nextCodes.join(", ")} />
      <Prose label="Quay về khi không đạt" text={s.rejectTo} />
      <Prose label="Ghi nhận trên hệ thống" text={s.systemNote} />
      <Prose label="Nguồn" text={s.source} />
      <div>
        <h3 className="text-[13px] font-medium text-muted">Chức năng trên hệ thống</h3>
        {s.functions.length ? <ul className="mt-1 space-y-1 text-sm">{s.functions.map((f) => <li key={f.id} className="flex flex-wrap items-center gap-2"><Link href={`/testing?project=${encodeURIComponent(slug)}&fn=${f.id}`} className="hover:text-brand"><span className="font-mono text-[13px]">{f.code}</span> {f.name}</Link><FnBadge status={f.status} /></li>)}</ul> : <p className="mt-0.5 text-sm text-muted">Chưa nối chức năng nào{data.canWrite ? ". Bấm Sửa để nối." : "."}</p>}
      </div>
      <Notes notes={s.notes} base={base} processId={p.id} stepId={s.id} canComment={data.canComment} reload={reload} />
      {revs?.length ? (
        <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-fg">Lịch sử sửa ({revs.length})</summary>
          <ul className="mt-2 space-y-2">{revs.map((r) => <li key={r.id} className="rounded-lg border border-line px-3 py-2"><div className="text-[13px] text-muted">{r.byName} · {timeAgo(r.createdAt)}</div>{Object.entries(r.changes).map(([k, [a, b]]) => <p key={k} className="mt-1 whitespace-pre-wrap break-words text-[13px]"><strong>{FIELD_TEXT[k] ?? k}:</strong> <del className="text-muted">{show(k, a)}</del> → {show(k, b)}</p>)}</li>)}</ul>
        </details>
      ) : null}
      {editing ? <StepForm base={base} p={p} step={s} functions={data.functions} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload(); }} /> : null}
      <ConfirmDialog open={archiving} danger title="Lưu trữ bước này?" message="Bước ẩn khỏi bảng và sơ đồ. Dữ liệu không bị xoá." confirmLabel="Lưu trữ" onCancel={() => setArchiving(false)}
        onConfirm={async () => { const r = await api(`${base}/steps/${s.id}`, { method: "DELETE" }); if (!r.ok) return r.error; onClose(); await reload(); }} />
    </SidePanel>
  );
}

/** Giá trị ban đầu của các ô chữ. */
const pick = (o: object | null, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, ((o as Record<string, unknown> | null)?.[k] as string | null) ?? ""])) as Record<string, string>;
const useForm = (init: Record<string, string>) => {
  const [v, setV] = useState(init);
  return { v, bind: (k: string) => ({ value: v[k], onChange: (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value })) }) };
};
const MarkSelect = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <Select {...p}>{MARKS.map((m) => <option key={m} value={m}>{MARK_TEXT[m]}</option>)}</Select>;

function ProcessForm({ base, p, onClose, onSaved }: { base: string; p: Proc | null; onClose: () => void; onSaved: () => void }) {
  const { v, bind } = useForm({ ...pick(p, ["code", "name", "section", "description", "inputs", "outputs", "deadline", "rules", "itStatus", "source", "systemNote"]), mark: p?.mark ?? "keep" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  async function save() {
    setBusy(true);
    const r = await api(p ? `${base}/process/${p.id}` : `${base}/process`, { method: p ? "PATCH" : "POST", body: v });
    setBusy(false);
    if (r.ok) onSaved(); else setError(r.error);
  }
  return (
    <Modal open size="lg" onClose={onClose} title={p ? "Sửa quy trình" : "Thêm quy trình"} footer={<>{p ? <Button variant="ghost" icon="trash" className="mr-auto" onClick={() => setArchiving(true)}>Lưu trữ</Button> : null}<Button variant="secondary" onClick={onClose}>Huỷ</Button><Button disabled={busy || !v.code.trim() || !v.name.trim()} onClick={() => void save()}>{busy ? <Spinner /> : null}Lưu</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Mã"><Input maxLength={40} {...bind("code")} /></Field>
        <Field label="Đánh dấu"><MarkSelect {...bind("mark")} /></Field>
        <div className="sm:col-span-2"><Field label="Tên quy trình"><Input maxLength={300} {...bind("name")} /></Field></div>
        <Field label="Nhóm"><Input maxLength={200} {...bind("section")} /></Field>
        <Field label="Thời hạn"><Input maxLength={1000} {...bind("deadline")} /></Field>
        <div className="sm:col-span-2"><Field label="Mô tả"><Textarea rows={3} {...bind("description")} /></Field></div>
        <Field label="Đầu vào"><Textarea rows={2} {...bind("inputs")} /></Field>
        <Field label="Đầu ra"><Textarea rows={2} {...bind("outputs")} /></Field>
        <div className="sm:col-span-2"><Field label="Quy tắc nghiệp vụ"><Textarea rows={3} {...bind("rules")} /></Field></div>
        <Field label="Hiện trạng ứng dụng CNTT"><Textarea rows={2} {...bind("itStatus")} /></Field>
        <Field label="Ghi nhận trên hệ thống"><Textarea rows={2} {...bind("systemNote")} /></Field>
        <div className="sm:col-span-2"><Field label="Nguồn"><Input maxLength={1000} {...bind("source")} /></Field></div>
      </div>
      {error ? <Alert tone="error" className="mt-3">{error}</Alert> : null}
      <ConfirmDialog open={archiving} danger title="Lưu trữ quy trình này?" message="Quy trình và các bước ẩn khỏi bảng. Dữ liệu không bị xoá; nhập lại Excel có mã này thì hiện trở lại." confirmLabel="Lưu trữ" onCancel={() => setArchiving(false)}
        onConfirm={async () => { const r = await api(`${base}/process/${p!.id}`, { method: "DELETE" }); if (!r.ok) return r.error; onSaved(); }} />
    </Modal>
  );
}

function StepForm({ base, p, step, functions, onClose, onSaved }: { base: string; p: Proc; step: Step | null; functions: Fn[]; onClose: () => void; onSaved: () => void }) {
  const { v, bind } = useForm({ ...pick(step, ["code", "actor", "action", "detail", "input", "output", "deadline", "rejectTo", "source", "systemNote"]), nextCodes: step?.nextCodes.join(", ") ?? "", mark: step?.mark ?? "keep" });
  const [fns, setFns] = useState<Set<string>>(() => new Set(step?.functions.map((f) => f.id)));
  const [fq, setFq] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actors = [...new Set(p.steps.map((s) => s.actor))];
  async function save() {
    setBusy(true);
    const body = { ...v, nextCodes: v.nextCodes.split(",").map((x) => x.trim()).filter(Boolean), functionIds: [...fns] };
    const r = await api(step ? `${base}/steps/${step.id}` : `${base}/steps`, { method: step ? "PATCH" : "POST", body: step ? body : { ...body, processId: p.id } });
    setBusy(false);
    if (r.ok) onSaved(); else setError(r.error);
  }
  const list = functions.filter((f) => fns.has(f.id) || !fq.trim() || `${f.code} ${f.name}`.toLowerCase().includes(fq.trim().toLowerCase()));
  return (
    <Modal open size="lg" onClose={onClose} title={step ? "Sửa bước" : "Thêm bước"} description={`${p.code}. ${p.name}`} footer={<><Button variant="secondary" onClick={onClose}>Huỷ</Button><Button disabled={busy || !v.actor.trim() || !v.action.trim()} onClick={() => void save()}>{busy ? <Spinner /> : null}Lưu</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Mã bước"><Input maxLength={40} {...bind("code")} /></Field>
        <Field label="Ai làm"><Input maxLength={120} list="fh-actors" {...bind("actor")} /></Field>
        <datalist id="fh-actors">{actors.map((a) => <option key={a} value={a} />)}</datalist>
        <div className="sm:col-span-2"><Field label="Việc"><Input maxLength={300} {...bind("action")} /></Field></div>
        <div className="sm:col-span-2"><Field label="Chi tiết"><Textarea rows={4} {...bind("detail")} /></Field></div>
        <Field label="Đầu vào"><Textarea rows={2} {...bind("input")} /></Field>
        <Field label="Đầu ra"><Textarea rows={2} {...bind("output")} /></Field>
        <Field label="Thời hạn"><Input maxLength={1000} {...bind("deadline")} /></Field>
        <Field label="Đánh dấu"><MarkSelect {...bind("mark")} /></Field>
        <Field label="Bước tiếp" hint="Mã bước, cách nhau dấu phẩy. Để trống thì sơ đồ tạm nối theo thứ tự."><Input {...bind("nextCodes")} /></Field>
        <Field label="Quay về khi không đạt" hint="Mã bước quay về."><Input maxLength={40} {...bind("rejectTo")} /></Field>
        <Field label="Ghi nhận trên hệ thống"><Textarea rows={2} {...bind("systemNote")} /></Field>
        <Field label="Nguồn"><Input maxLength={1000} {...bind("source")} /></Field>
      </div>
      <fieldset className="mt-4 text-sm">
        <legend className="mb-1 font-medium">Chức năng thực hiện bước này ({fns.size})</legend>
        {functions.length ? (
          <>
            <Input aria-label="Tìm chức năng" value={fq} onChange={(e) => setFq(e.target.value)} placeholder="Tìm theo mã hoặc tên" />
            <div className="mt-1.5 max-h-44 overflow-auto rounded-lg border border-line p-2">
              {list.map((f) => <label key={f.id} className="flex items-start gap-2 py-0.5"><input type="checkbox" className="mt-1" checked={fns.has(f.id)} onChange={(e) => setFns((s) => { const n = new Set(s); if (e.target.checked) n.add(f.id); else n.delete(f.id); return n; })} /><span><span className="font-mono text-[13px]">{f.code}</span> {f.name}</span></label>)}
            </div>
          </>
        ) : <p className="text-muted">Dự án chưa có danh mục chức năng. Thêm ở trang Kiểm thử.</p>}
      </fieldset>
      {error ? <Alert tone="error" className="mt-3">{error}</Alert> : null}
    </Modal>
  );
}
