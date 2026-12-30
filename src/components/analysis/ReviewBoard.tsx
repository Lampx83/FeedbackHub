"use client";

import { useState } from "react";
import type { ReviewSummary, ReviewView } from "@/lib/review-db";
import { ITEM_STATES, ITEM_STATE_TEXT, processApproved, type ItemState } from "@/lib/review";
import { api } from "../api";
import { formatDateTime } from "../format";
import { AddButton, ConfirmDialog, Modal } from "../ui/Modal";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, Textarea } from "../ui/primitives";
import { useLoader } from "../useLoader";
import { FIELD_TEXT, MarkBadge, Notes, show } from "./process-parts";
import { Dot, Legend, Segmented, StackBar, type Json, type Segment } from "./shared";

type Summary = Json<ReviewSummary>;
type View = Json<ReviewView>;
type Entry = View["entries"][number];
type Item = Entry["items"][number];
type Person = { id: string; name: string };
type List = { reviews: Summary[]; people: Person[]; me: string | null; canWrite: boolean };
type Detail = { review: View; people: Person[]; canWrite: boolean; canComment: boolean };
type BadgeInfo = { reviewId: string; name: string; at: string | null; state: "open" | "approved" | "changed" | "rejected" };
export type Badges = Record<string, BadgeInfo>;
type Proc = { id: string; code: string; name: string; section: string | null; steps: number; asked: number; badge?: BadgeInfo };

const day = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
const STATE_COLOR: Record<ItemState, string> = { agreed: "var(--st-pass)", returned: "var(--st-fail)", question: "var(--st-partial)", pending: "var(--st-none)" };
const segs = (c: Record<ItemState, number>): Segment[] => ITEM_STATES.map((k) => ({ key: k, label: ITEM_STATE_TEXT[k], value: c[k], color: STATE_COLOR[k] }));

export function ReviewBadge({ b }: { b: BadgeInfo }) {
  const [cls, text] = {
    open: ["bg-sky-100 text-sky-900 dark:bg-sky-400/15 dark:text-sky-300", "Đang rà soát"],
    approved: ["bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-300", `Đã duyệt${b.at ? ` ${day(b.at)}` : ""}`],
    changed: ["bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-300", "Đã sửa sau khi duyệt"],
    rejected: ["bg-surface-2 text-muted ring-1 ring-inset ring-line", "Chưa được duyệt"],
  }[b.state];
  return <Badge className={cls} title={`Vòng «${b.name}»`}>{text}</Badge>;
}

type BoardProps = { base: string; processes: Proc[]; onOpen: (id: string) => void; onOpenStep: (id: string) => void; onChanged: () => void };
export const ReviewBoard = ({ current, ...p }: BoardProps & { current: string }) => (current ? <ReviewDetail key={current} base={p.base} id={current} onBack={() => p.onOpen("")} onOpenStep={p.onOpenStep} onChanged={p.onChanged} /> : <ReviewList {...p} />);

function ReviewList({ base, processes, onOpen, onChanged }: BoardProps) {
  const { data, error } = useLoader<List>(`${base}/reviews`, 60000);
  const [creating, setCreating] = useState(false);
  if (error && !data) return <Alert tone="error">{error}</Alert>;
  if (!data) return <p className="py-8 text-center text-sm text-muted">Đang tải…</p>;
  return (
    <div>
      {data.canWrite && processes.length ? <div className="mb-3 flex justify-end"><AddButton onClick={() => setCreating(true)}>Mở vòng rà soát</AddButton></div> : null}
      {!data.reviews.length ? <EmptyState title="Chưa có vòng rà soát nào">{!data.canWrite ? "Khi BA mời bạn rà soát, vòng đó hiện ở đây." : processes.length ? "Mở một vòng để chốt bản quy trình đang có và mời các đơn vị xem từng bước." : "Thêm hoặc nhập bảng quy trình trước, rồi mở vòng rà soát."}</EmptyState> : null}
      <div className="space-y-3">
        {data.reviews.map((r) => {
          const mine = r.reviewers.find((x) => x.adminId === data.me && !x.removedAt);
          const left = mine && !r.closedAt ? r.total - mine.done : 0;
          return (
            <Card key={r.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <button type="button" onClick={() => onOpen(r.id)} className="text-left text-base font-semibold hover:text-brand">{r.name}</button>
                  <div className="text-[13px] text-muted">{r.processes} quy trình, {r.total} mục · {r.closedAt ? `chốt ${day(r.closedAt)}, duyệt ${r.approved}/${r.processes} quy trình` : <>mở {day(r.createdAt)}<Due at={r.dueAt} /></>}</div>
                </div>
                <Button size="sm" variant={left ? "primary" : "secondary"} onClick={() => onOpen(r.id)}>{left ? `Rà soát ${left} mục` : "Xem"}</Button>
              </div>
              <div className="mt-3"><StackBar segments={segs(r.count)} label={`Tình trạng vòng ${r.name}`} /><div className="mt-1.5"><Legend segments={segs(r.count)} hideZero /></div></div>
              {!r.closedAt ? <People r={r} /> : null}
            </Card>
          );
        })}
      </div>
      {creating ? <CreateDialog base={base} processes={processes} people={data.people} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); onChanged(); onOpen(id); }} /> : null}
    </div>
  );
}

function Due({ at }: { at: string | null }) {
  const [now] = useState(() => Date.now());
  if (!at) return null;
  return new Date(at).getTime() < now ? <span className="font-medium text-danger"> · quá hạn {day(at)}</span> : <> · hạn {day(at)}</>;
}

const People = ({ r }: { r: Pick<Summary, "reviewers" | "total"> }) => (
  <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
    {r.reviewers.map((x) => <span key={x.id}>{x.removedAt ? <><del>{x.name}</del> (đã rút{x.returned ? `, từng trả lại ${x.returned} mục` : ""})</> : <>{x.name} <strong className="tabular-nums text-fg">{x.done}/{r.total}</strong>{x.noAccess ? <span className="font-medium text-danger"> không còn quyền rà soát, cần rút khỏi vòng</span> : null}</>}</span>)}
  </p>
);

type Filter = "all" | "mine" | "returned" | "question";

function ReviewDetail({ base, id, onBack, onOpenStep, onChanged }: { base: string; id: string; onBack: () => void; onOpenStep: (id: string) => void; onChanged: () => void }) {
  const url = `${base}/reviews/${id}`;
  const { data, error, reload } = useLoader<Detail>(url, 60000);
  const [picked, setPicked] = useState<Filter | null>(null);
  // Giữ mục vừa quyết định tại chỗ, để danh sách không nhảy dưới tay người đang bấm.
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  // Giữ mã mục, không giữ nội dung: BA gửi lại trong lúc đang gõ lý do thì bấm lần nữa là theo bản mới.
  const [returningId, setReturningId] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [managing, setManaging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const back = <Button variant="ghost" size="sm" onClick={onBack} className="mb-2 -ml-2">← Mọi vòng rà soát</Button>;
  if (!data) return <div>{back}{error ? <Alert tone="error">{error}</Alert> : <p className="py-8 text-center text-sm text-muted">Đang tải…</p>}</div>;
  const { review: r, canWrite, canComment } = data;
  const open = !r.closedAt, canDecide = open && !!r.myReviewerId;
  const items = r.entries.flatMap((e) => e.items);
  const waiting = items.filter((i) => !i.mine);
  // Chọn một lần khi mở trang, để danh sách không tự nhảy khi vừa xem xong mục cuối.
  const filter = picked ?? (canDecide && waiting.length ? "mine" : "all");
  if (!picked) setPicked(filter);
  const returning = items.find((i) => i.id === returningId) ?? null;
  const match = (i: Item) => filter === "all" || touched.has(i.id) || (filter === "mine" ? !i.mine : i.state === filter);
  const edits = r.entries.reduce((n, e) => n + e.added + e.items.filter((i) => i.editing).length, 0);
  const ready = r.entries.filter((e) => processApproved(e.items.map((i) => i.state), e.askedGeneral));

  const refresh = async () => { await reload(); onChanged(); };
  async function decide(list: Item[], verdict: "agree" | "return", reason?: string): Promise<string | null> {
    if (busy) return "Đang ghi, đợi một chút";
    setBusy(true);
    const x = await api(`${url}/decisions`, { body: { items: list.map((i) => ({ id: i.id, version: i.version })), verdict, ...(reason ? { reason } : {}) } });
    if (x.ok) setTouched((s) => new Set([...s, ...list.map((i) => i.id)]));
    await reload();
    setBusy(false);
    return x.ok ? null : x.error;
  }
  const agree = async (list: Item[]) => { const e = await decide(list, "agree"); setMsg(e ? { tone: "error", text: e } : null); };
  async function resend() {
    setBusy(true);
    const x = await api<{ changed: number; added: number; dropped: number }>(url, { method: "PATCH", body: { resend: true } });
    setBusy(false);
    setMsg(x.ok ? { tone: "ok", text: `Đã gửi lại: ${x.data.changed} mục sửa, ${x.data.added} mục thêm, ${x.data.dropped} mục bỏ. Mục không đổi giữ nguyên quyết định.` } : { tone: "error", text: x.error });
    await refresh();
  }
  const pickFilter = (f: Filter) => { setPicked(f); setTouched(new Set()); };

  return (
    <div>
      {back}
      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-snug">{r.name}</h2>
            <p className="text-[13px] text-muted">{r.openedBy} mở {day(r.createdAt)}{open ? <Due at={r.dueAt} /> : ` · ${r.closedBy} chốt ${day(r.closedAt!)}, duyệt ${r.approved}/${r.processes} quy trình`}</p>
            {r.note ? <p className="mt-1.5 whitespace-pre-wrap break-words text-sm">{r.note}</p> : null}
          </div>
          {canWrite && open ? <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => setManaging(true)}>Người rà soát</Button><Button size="sm" icon="check" onClick={() => setClosing(true)}>Chốt vòng</Button></div> : null}
        </div>
        <div className="mt-3"><StackBar segments={segs(r.count)} label="Tình trạng các mục" /><div className="mt-1.5"><Legend segments={segs(r.count)} /></div></div>
        <People r={r} />
      </Card>
      {canWrite && edits ? <Alert tone="warn" className="mb-3"><span className="flex flex-wrap items-center justify-between gap-2"><span>Bảng có {edits} chỗ khác bản đang rà soát, chưa gửi cho người rà soát.</span><Button size="sm" icon="send" disabled={busy} onClick={() => void resend()}>Gửi lại bản mới</Button></span></Alert> : null}
      {msg ? <Alert tone={msg.tone} className="mb-3">{msg.text}</Alert> : null}
      <div className="mb-3">
        <Segmented<Filter> label="Lọc mục" value={filter} onChange={pickFilter} options={[...(canDecide ? [{ id: "mine" as const, label: `Chờ tôi (${waiting.length})` }] : []), { id: "all", label: `Tất cả (${items.length})` }, { id: "returned", label: `Bị trả lại (${r.count.returned})` }, { id: "question", label: `Chờ làm rõ (${r.count.question})` }]} />
      </div>
      {canDecide && filter === "mine" && !waiting.length ? <Alert tone="ok" className="mb-3">Bạn đã rà soát hết các mục của vòng này.</Alert> : null}
      <div className="space-y-4">
        {r.entries.map((e) => {
          const list = e.items.filter(match);
          // Đồng ý hàng loạt chỉ gồm mục đang hiện và chưa từng đổi: mục BA vừa sửa hay xin bỏ thì phải xem từng cái.
          const rest = canDecide ? list.filter((i) => !i.mine && !i.asked && i.version === 1) : [];
          if (!list.length && filter !== "all") return null;
          return (
            <Card key={e.id} className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <h3 className="font-semibold leading-snug">{e.code}. {e.name}</h3>
                  <p className="text-[13px] text-muted">{e.items.filter((i) => i.state === "agreed").length}/{e.items.length} mục đã đồng ý{!open ? (e.approved ? " · đã duyệt" : " · chưa được duyệt") : ""}{e.askedGeneral ? <span className="font-medium text-amber-700 dark:text-amber-300"> · còn câu hỏi chung nên chưa duyệt được</span> : null}</p>
                </div>
                {rest.length > 1 ? <Button size="sm" variant="secondary" icon="check" disabled={busy} onClick={() => void agree(rest)}>Đồng ý {rest.length} mục còn lại</Button> : null}
              </div>
              {e.askedGeneral || e.notes.length ? <details className="border-t border-line text-sm"><summary className={`cursor-pointer px-4 py-2 hover:text-fg ${e.askedGeneral ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted"}`}>{e.askedGeneral ? `Trả lời ${e.askedGeneral} điểm cần xác nhận ở phần chung` : `Trao đổi chung (${e.notes.length})`}</summary><div className="px-4 pb-4"><Notes notes={e.notes} base={base} processId={e.processId} canComment={canComment && open} reload={refresh} /></div></details> : null}
              {!list.length ? <p className="border-t border-line px-4 py-3 text-sm text-muted">Không còn mục nào trong vòng này.</p> : null}
              <ul>{list.map((i) => <ItemRow key={i.id} i={i} e={e} base={base} canDecide={canDecide} canComment={canComment && open} canWrite={canWrite && open} busy={busy} onAgree={() => void agree([i])} onReturn={() => setReturningId(i.id)} onOpenStep={onOpenStep} reload={refresh} />)}</ul>
            </Card>
          );
        })}
      </div>
      {!r.entries.some((e) => e.items.some(match)) && filter !== "mine" && filter !== "all" ? <EmptyState title="Không có mục nào" /> : null}
      <ConfirmDialog open={!!returning} title="Trả lại mục này?" message={returning ? <p>{titleOf(returning)}</p> : null} inputLabel="Cần sửa gì?" inputRequired confirmLabel="Trả lại" onCancel={() => setReturningId(null)}
        onConfirm={async (v) => { const x = await decide([returning!], "return", v); if (x) return x; setReturningId(null); setMsg(null); }} />
      <ConfirmDialog open={closing} title="Chốt vòng rà soát?" confirmLabel="Chốt vòng" onCancel={() => setClosing(false)}
        message={<div className="space-y-2">
          <p>{ready.length ? <>Được duyệt: <strong>{ready.map((e) => e.code).join(", ")}</strong>.</> : "Chưa quy trình nào đủ điều kiện duyệt."}</p>
          {ready.length < r.entries.length ? <p>Chưa được duyệt: {r.entries.filter((e) => !ready.includes(e)).map((e) => e.code).join(", ")}. Muốn duyệt tiếp thì mở vòng khác.</p> : null}
          {edits ? <p>Bản được duyệt là bản người rà soát đã xem, không gồm {edits} thay đổi chưa gửi.</p> : null}
          <p>Chốt rồi thì không ai đổi quyết định được nữa.</p>
        </div>}
        onConfirm={async () => { const x = await api(url, { method: "PATCH", body: { close: true } }); if (!x.ok) return x.error; setClosing(false); setMsg(null); await refresh(); }} />
      {managing ? <PeopleDialog url={url} r={r} people={data.people} onClose={() => setManaging(false)} reload={refresh} /> : null}
    </div>
  );
}

const titleOf = (i: Item) => (i.stepId ? `${i.content.code ? `${i.content.code}. ` : ""}${i.content.action}` : `Thông tin chung: ${i.content.name}`);
const Line = ({ label, v, k }: { label: string; v: unknown; k: string }) => (v == null || v === "" || (Array.isArray(v) && !v.length) ? null : <p className="whitespace-pre-wrap break-words"><span className="text-muted">{label}:</span> {show(k, v)}</p>);
const VERDICT_TEXT: Record<string, string> = { agree: "đồng ý", return: "trả lại" };

function ItemRow({ i, e, base, canDecide, canComment, canWrite, busy, onAgree, onReturn, onOpenStep, reload }: { i: Item; e: Entry; base: string; canDecide: boolean; canComment: boolean; canWrite: boolean; busy: boolean; onAgree: () => void; onReturn: () => void; onOpenStep: (id: string) => void; reload: () => Promise<void> }) {
  const c = i.content;
  const diff = Object.entries(i.diff ?? {});
  const past = i.decisions.filter((d) => !d.current);
  return (
    <li className="border-t border-line px-4 py-3 text-sm [contain-intrinsic-size:auto_10rem] [content-visibility:auto]">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-72 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
            {i.stepId ? <><span className="font-mono">{c.code ?? "–"}</span><span>{c.actor}</span></> : <span>Thông tin chung</span>}
            {c.mark !== "keep" ? <MarkBadge mark={String(c.mark)} /> : null}
            <Dot color={STATE_COLOR[i.state]}>{ITEM_STATE_TEXT[i.state]}</Dot>
            {i.removed ? <Badge className="bg-red-100 text-red-900 dark:bg-red-400/15 dark:text-red-300">Xin bỏ bước này</Badge> : null}
            {i.editing ? <span className="font-medium text-amber-700 dark:text-amber-300">{i.editing === "dropped" ? "BA đã bỏ bước này, chưa gửi lại" : "BA đang sửa, chưa gửi lại"}</span> : null}
          </div>
          <p className={`font-medium leading-snug ${c.mark === "remove" || i.removed ? "line-through opacity-70" : ""}`}>{i.stepId ? c.action : c.name}</p>
          <div className="space-y-0.5 text-[13.5px] leading-relaxed">
            {(i.stepId ? ["detail", "input", "output", "deadline", "nextCodes", "rejectTo"] : ["description", "inputs", "outputs", "deadline", "rules", "order"]).map((k) => <Line key={k} k={k} label={FIELD_TEXT[k]} v={c[k]} />)}
          </div>
          {diff.length ? (
            <div className="mt-1.5 rounded-lg border border-line bg-surface-2/60 px-3 py-2 text-[13px]">
              <p className="font-medium">{i.diffMine ? "Đã đổi so với bản bạn đã xem" : "Đã đổi so với bản trước"}</p>
              {diff.map(([k, [a, b]]) => <p key={k} className="mt-0.5 whitespace-pre-wrap break-words"><strong>{FIELD_TEXT[k] ?? k}:</strong> <del className="text-muted">{show(k, a)}</del> → {show(k, b)}</p>)}
            </div>
          ) : i.diffMine && !i.mine && !i.removed ? <p className="text-[13px] text-muted">Nội dung đã quay về như bản bạn từng xem.</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canWrite && i.stepId && !i.removed && i.editing !== "dropped" ? <Button size="sm" variant="ghost" icon="edit" iconOnly onClick={() => onOpenStep(i.stepId!)}>Mở bước trên bảng</Button> : null}
          {canDecide ? <>
            <Button size="sm" variant={i.mine === "return" ? "danger" : "secondary"} icon="undo" aria-pressed={i.mine === "return"} aria-label={`${i.mine === "return" ? "Đã trả lại" : "Trả lại"}: ${titleOf(i)}`} disabled={busy} onClick={onReturn}>{i.mine === "return" ? "Đã trả lại" : "Trả lại"}</Button>
            <Button size="sm" variant={i.mine === "agree" ? "primary" : "secondary"} icon="check" aria-pressed={i.mine === "agree"} aria-label={`${i.mine === "agree" ? "Đã đồng ý" : "Đồng ý"}: ${titleOf(i)}`} disabled={busy || i.asked > 0 || i.mine === "agree"} title={i.asked ? "Còn điểm cần xác nhận chưa trả lời" : undefined} onClick={onAgree}>{i.mine === "agree" ? "Đã đồng ý" : "Đồng ý"}</Button>
          </> : null}
        </div>
      </div>
      <Decisions list={i.decisions.filter((d) => d.current)} />
      {past.length ? <details className="mt-1 text-[13px]"><summary className="cursor-pointer text-muted hover:text-fg">Quyết định trước đó ({past.length})</summary><Decisions list={past} muted /></details> : null}
      {i.stepId && (canComment || i.notes.length) ? <details className="mt-1.5 text-[13px]"><summary className={`cursor-pointer hover:text-fg ${i.asked ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted"}`}>{i.asked ? `Trả lời ${i.asked} điểm cần xác nhận` : `Trao đổi${i.notes.length ? ` (${i.notes.length})` : ""}`}</summary><div className="mt-2 max-w-2xl"><Notes notes={i.notes} base={base} processId={e.processId} stepId={i.stepId} canComment={canComment} reload={reload} /></div></details> : null}
    </li>
  );
}

const Decisions = ({ list, muted }: { list: Item["decisions"]; muted?: boolean }) => list.length ? (
  <ul className={`mt-1.5 space-y-0.5 text-[13px] ${muted ? "text-muted" : ""}`}>
    {list.map((d) => <li key={d.id} className="whitespace-pre-wrap break-words"><strong className="font-medium">{d.name}</strong>{d.left ? " (đã rút)" : ""} {VERDICT_TEXT[d.verdict]} <span className="text-muted">({formatDateTime(d.createdAt)}{muted ? `, bản ${d.version}` : ""})</span>{d.reason ? `: ${d.reason}` : ""}</li>)}
  </ul>
) : null;

function PeopleDialog({ url, r, people, onClose, reload }: { url: string; r: View; people: Person[]; onClose: () => void; reload: () => Promise<void> }) {
  const [add, setAdd] = useState("");
  const [leaving, setLeaving] = useState<View["reviewers"][number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = r.reviewers.filter((x) => !x.removedAt);
  const free = people.filter((p) => !active.some((x) => x.adminId === p.id));
  async function send(body: object) {
    setBusy(true);
    const x = await api(url, { method: "PATCH", body });
    setError(x.ok ? null : x.error);
    if (x.ok) { setAdd(""); await reload(); }
    setBusy(false);
  }
  return (
    <Modal open size="sm" onClose={onClose} title="Người rà soát" description="Mọi người trong danh sách đều phải đồng ý thì mục mới được duyệt." footer={<Button onClick={onClose}>Xong</Button>}>
      <ul className="space-y-2 text-sm">{active.map((x) => <li key={x.id} className="flex items-center justify-between gap-2"><span>{x.name} <span className="tabular-nums text-muted">{x.done}/{r.total}</span></span>{active.length > 1 ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => (x.returned ? setLeaving(x) : void send({ removeReviewer: x.id }))}>Rút khỏi vòng</Button> : null}</li>)}</ul>
      {free.length ? <div className="mt-4 flex gap-2"><Select aria-label="Thêm người rà soát" value={add} onChange={(e) => setAdd(e.target.value)}><option value="">Chọn người để thêm</option>{free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select><Button disabled={!add || busy} onClick={() => void send({ addReviewer: add })}>Thêm</Button></div> : null}
      {error ? <Alert tone="error" className="mt-3">{error}</Alert> : null}
      <ConfirmDialog open={!!leaving} danger title={`Rút ${leaving?.name}?`} message={`Người này đang trả lại ${leaving?.returned} mục. Rút khỏi vòng thì các lần trả lại đó không còn được tính. Lịch sử và nhật ký vẫn ghi lại.`} confirmLabel="Rút khỏi vòng" onCancel={() => setLeaving(null)} onConfirm={async () => { await send({ removeReviewer: leaving!.id }); setLeaving(null); }} />
    </Modal>
  );
}

function CreateDialog({ base, processes, people, onClose, onCreated }: { base: string; processes: Proc[]; people: Person[]; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState(() => `Rà soát ${day(new Date().toISOString())}`);
  const [dueAt, setDueAt] = useState("");
  const [note, setNote] = useState("");
  const [procs, setProcs] = useState<ReadonlySet<string>>(new Set());
  const [who, setWho] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const free = processes.filter((p) => p.badge?.state !== "open");
  const flip = (set: ReadonlySet<string>, id: string) => { const n = new Set(set); if (!n.delete(id)) n.add(id); return n; };
  const asked = processes.filter((p) => procs.has(p.id) && p.asked).length;
  async function save() {
    setBusy(true);
    const r = await api<{ id: string }>(`${base}/reviews`, { body: { name, note, dueAt: dueAt || null, processIds: [...procs], reviewerIds: [...who] } });
    setBusy(false);
    if (r.ok) onCreated(r.data.id); else setError(r.error);
  }
  return (
    <Modal open size="lg" onClose={onClose} title="Mở vòng rà soát" description="Hub chụp lại bản hiện tại. Sửa bảng sau đó không ảnh hưởng, cho tới khi bạn bấm gửi lại." footer={<><Button variant="secondary" onClick={onClose}>Huỷ</Button><Button disabled={busy || !name.trim() || !procs.size || !who.size} onClick={() => void save()}>{busy ? <Spinner /> : null}Mở vòng</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Tên vòng"><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Hạn"><Input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} /></Field>
        <div className="sm:col-span-2"><Field label="Lời nhắn cho người rà soát"><Textarea rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
      </div>
      <fieldset className="mt-4 text-sm">
        <legend className="mb-1 flex w-full items-center justify-between gap-2 font-medium"><span>Quy trình ({procs.size})</span>{free.length > 1 ? <button type="button" className="text-[13px] font-medium text-brand hover:underline" onClick={() => setProcs(procs.size === free.length ? new Set() : new Set(free.map((p) => p.id)))}>{procs.size === free.length ? "Bỏ chọn hết" : "Chọn hết"}</button> : null}</legend>
        <div className="max-h-56 overflow-auto rounded-lg border border-line p-2">
          {processes.map((p) => { const off = p.badge?.state === "open"; return <label key={p.id} className={`flex items-start gap-2 py-0.5 ${off ? "text-muted" : ""}`}><input type="checkbox" className="mt-1" disabled={off} checked={procs.has(p.id)} onChange={() => setProcs((s) => flip(s, p.id))} /><span>{p.code}. {p.name} <span className="text-muted">({off ? `đang ở vòng «${p.badge!.name}»` : `${p.steps} bước${p.asked ? `, ${p.asked} điểm cần xác nhận` : ""}`})</span></span></label>; })}
        </div>
        {asked ? <p className="mt-1 text-[13px] text-amber-700 dark:text-amber-300">{asked} quy trình còn điểm cần xác nhận. Vẫn mở vòng được, nhưng trả lời hết thì mới duyệt được.</p> : null}
      </fieldset>
      <fieldset className="mt-4 text-sm">
        <legend className="mb-1 font-medium">Người rà soát ({who.size})</legend>
        <div className="max-h-44 overflow-auto rounded-lg border border-line p-2">{people.map((p) => <label key={p.id} className="flex items-center gap-2 py-0.5"><input type="checkbox" checked={who.has(p.id)} onChange={() => setWho((s) => flip(s, p.id))} />{p.name}</label>)}</div>
        <p className="mt-1 text-[13px] text-muted">Chưa thấy người cần mời? Quản trị hub thêm họ ở trang Tài khoản với vai trò “Rà soát nghiệp vụ”.</p>
      </fieldset>
      {error ? <Alert tone="error" className="mt-3">{error}</Alert> : null}
    </Modal>
  );
}
