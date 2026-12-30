"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { withBase } from "@/lib/base-path";
import { FN_STATUSES, FN_STATUS_TEXT, type FnStatus } from "@/lib/testing";
import { SYSTEM_TEXT, type SystemStatus } from "@/lib/process";
import { Modal, useOverlay } from "../ui/Modal";
import { Alert, Button, Field, Input, Select, Spinner } from "../ui/primitives";

/** Dữ liệu sau khi qua JSON: Date thành chuỗi. */
export type Json<T> = T extends Date ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T;

export type ProjectOption = { slug: string; name: string };

export const FN_COLOR: Record<FnStatus, string> = { pass: "var(--st-pass)", partial: "var(--st-partial)", fail: "var(--st-fail)", blocked: "var(--st-blocked)", untested: "var(--st-none)" };
const FN_SIGN: Record<FnStatus, string> = { pass: "✓", partial: "◐", fail: "✕", blocked: "–", untested: "·" };
export const SYSTEM_COLOR: Record<SystemStatus, string> = { yes: FN_COLOR.pass, partial: FN_COLOR.partial, no: FN_COLOR.fail, unknown: FN_COLOR.untested };

/** Trạng thái = chấm màu + chữ; không bao giờ chỉ có màu. */
export function Dot({ color, children, title }: { color: string; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px]">
      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
      {children}
    </span>
  );
}
export const FnBadge = ({ status }: { status: FnStatus }) => <Dot color={FN_COLOR[status]}>{FN_STATUS_TEXT[status]}</Dot>;
export const SystemBadge = ({ status }: { status: SystemStatus }) => <Dot color={SYSTEM_COLOR[status]}>{SYSTEM_TEXT[status]}</Dot>;
export const Sign = ({ status, label }: { status: FnStatus; label: string }) => (
  <span className="inline-flex h-6 w-6 items-center justify-center rounded-md text-sm font-bold" style={{ background: `color-mix(in srgb, ${FN_COLOR[status]} 24%, transparent)`, color: "var(--fg)" }}>
    <span aria-hidden>{FN_SIGN[status]}</span>
    <span className="sr-only">{label}</span>
  </span>
);

export type Segment = { key: string; label: string; value: number; color: string; href?: string };
export const fnSegments = (s: Record<FnStatus, number>, href?: (k: FnStatus) => string): Segment[] => FN_STATUSES.map((k) => ({ key: k, label: FN_STATUS_TEXT[k], value: s[k], color: FN_COLOR[k], href: href?.(k) }));

/** Thanh chồng một dòng: khe 2px giữa các phần, di chuột hiện số. `max` cho phép so độ dài giữa nhiều dòng. */
export function StackBar({ segments, max, label }: { segments: Segment[]; max?: number; label: string }) {
  const total = segments.reduce((n, s) => n + s.value, 0);
  const [tip, setTip] = useState<string | null>(null);
  const text = segments.filter((s) => s.value).map((s) => `${s.label} ${s.value}`).join(", ");
  return (
    <div className="relative">
      <div role="img" aria-label={`${label}: ${text || "chưa có dữ liệu"}`} className="flex h-3 gap-[2px] overflow-hidden rounded bg-surface-2" style={{ width: `${max ? Math.max(2, (total / max) * 100) : 100}%` }}>
        {segments.filter((s) => s.value).map((s) => {
          const p = { style: { flexGrow: s.value, flexBasis: 0, minWidth: 4, background: s.color }, onPointerEnter: () => setTip(`${s.label}: ${s.value}`), onPointerLeave: () => setTip(null) };
          return s.href ? <Link key={s.key} href={s.href} tabIndex={-1} aria-hidden {...p} /> : <span key={s.key} {...p} />;
        })}
      </div>
      {tip ? <div className="pointer-events-none absolute -top-8 left-0 z-10 whitespace-nowrap rounded-md border border-line bg-surface px-2 py-1 text-xs shadow">{tip}</div> : null}
    </div>
  );
}

/** Chú giải kèm số; bấm được khi có đường dẫn. */
export function Legend({ segments, hideZero }: { segments: Segment[]; hideZero?: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {segments.filter((s) => !hideZero || s.value).map((s) => {
        const body = <Dot color={s.color}>{s.label} <strong className="tabular-nums">{s.value}</strong></Dot>;
        return <li key={s.key}>{s.href && s.value ? <Link href={s.href} className="hover:underline">{body}</Link> : body}</li>;
      })}
    </ul>
  );
}

export function ProjectSelect({ path, projects, value }: { path: string; projects: ProjectOption[]; value: string }) {
  const router = useRouter();
  if (projects.length < 2) return null;
  return (
    <Select aria-label="Chọn dự án" value={value} onChange={(e) => router.push(`${path}?project=${encodeURIComponent(e.target.value)}`)} className="w-auto max-w-full">
      {projects.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
    </Select>
  );
}

/** Nút chọn một trong vài kiểu xem. */
export function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-lg border border-line">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)} className={`whitespace-nowrap px-3 py-1.5 text-sm transition ${value === o.id ? "bg-brand/15 font-medium text-brand" : "text-muted hover:bg-surface-2"}`}>{o.label}</button>
      ))}
    </div>
  );
}

/** Khung chi tiết trượt từ phải. */
export function SidePanel({ title, sub, onClose, children, actions }: { title: string; sub?: React.ReactNode; onClose: () => void; children: React.ReactNode; actions?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useOverlay(true, onClose, ref);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/45" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className="flex h-dvh w-full flex-col border-l border-line bg-surface shadow-2xl outline-none sm:w-[36rem] lg:w-[42rem]">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={id} className="break-words text-base font-semibold leading-snug">{title}</h2>
            {sub ? <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">{sub}</div> : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {actions}
            <Button variant="ghost" size="sm" icon="x" iconOnly onClick={onClose}>Đóng</Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

export function Prose({ label, text }: { label: string; text: string | null | undefined }) {
  if (!text) return null;
  return (
    <div>
      <h3 className="text-[13px] font-medium text-muted">{label}</h3>
      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>
    </div>
  );
}

type Counts = { created: number; changed: number; same: number };
type Preview = {
  dry: boolean;
  count: { processes?: Counts; steps?: Counts; notes?: number; functions?: Counts; results?: Counts; kept?: number };
  preview?: { code: string; name: string; state: string; steps: { code: string | null; actor: string; action: string; state: string }[] }[];
  testers?: { name: string; results: number; verdicts: number }[];
  warnings: string[];
};
const STATE_TEXT: Record<string, string> = { created: "thêm mới", changed: "cập nhật", same: "không đổi" };
const countText = (label: string, c: Counts) => `${label}: thêm ${c.created}, cập nhật ${c.changed}, không đổi ${c.same}`;

/** Nút Tải Excel + Nhập Excel. Nhập luôn qua bước xem trước; không bao giờ xoá dữ liệu trên hub. */
export function SheetButtons({ slug, kind, rounds, roundId, canWrite, onDone }: { slug: string; kind: "process" | "test"; rounds?: string[]; roundId?: string; canWrite: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const base = `/api/admin/projects/${encodeURIComponent(slug)}/sheet`;
  return (
    <>
      <a href={withBase(`${base}?kind=${kind}${roundId ? `&round=${roundId}` : ""}`)} download className="inline-flex items-center rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium hover:bg-surface-2">Tải Excel</a>
      {canWrite ? <Button variant="secondary" icon="upload" onClick={() => setOpen(true)}>Nhập Excel</Button> : null}
      {open ? <ImportDialog base={base} kind={kind} rounds={rounds ?? []} onClose={() => setOpen(false)} onDone={onDone} /> : null}
    </>
  );
}

function ImportDialog({ base, kind, rounds, onClose, onDone }: { base: string; kind: "process" | "test"; rounds: string[]; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [round, setRound] = useState(rounds[0] ?? "Đợt 1");
  const [res, setRes] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const listId = useId();

  async function send(apply: boolean) {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    const f = new FormData();
    f.set("file", file);
    f.set("kind", kind);
    f.set("round", round);
    if (apply) f.set("apply", "1");
    try {
      const r = await fetch(withBase(base), { method: "POST", body: f, credentials: "same-origin" });
      const d = (await r.json().catch(() => ({}))) as Preview & { error?: string };
      if (!r.ok) setError(d.error ?? `Lỗi ${r.status}`);
      else { setRes(d); if (apply) onDone(); }
    } catch { setError("Không kết nối được máy chủ"); }
    setBusy(false);
  }
  const c = res?.count;
  return (
    <Modal open size="lg" onClose={busy ? () => {} : onClose} title={kind === "process" ? "Nhập bảng quy trình từ Excel" : "Nhập kết quả kiểm từ Excel"}
      description={kind === "process" ? "Đọc được bảng nhóm phân tích đang dùng và bảng tải từ hub." : "Đọc được bảng nhóm kiểm thử đang dùng: mỗi trang tính là một người kiểm."}
      footer={res && !res.dry ? <Button onClick={onClose}>Xong</Button> : (
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Huỷ</Button>
          {res ? <Button onClick={() => void send(true)} disabled={busy}>{busy ? <Spinner /> : null}Ghi vào hub</Button> : <Button onClick={() => void send(false)} disabled={!file || busy || (kind === "test" && !round.trim())}>{busy ? <Spinner /> : null}Xem trước</Button>}
        </>
      )}>
      <div className="space-y-4">
        {res && !res.dry ? <Alert tone="ok">Đã nhập xong.</Alert> : null}
        {!res || res.dry ? (
          <>
            <Field label="Tệp Excel (.xlsx, tối đa 8 MB)"><Input type="file" accept=".xlsx" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRes(null); setError(null); }} /></Field>
            {kind === "test" ? (
              <Field label="Ghi vào đợt kiểm" hint="Gõ tên mới để tạo đợt mới."><Input value={round} list={listId} maxLength={120} onChange={(e) => { setRound(e.target.value); setRes(null); }} /><datalist id={listId}>{rounds.map((r) => <option key={r} value={r} />)}</datalist></Field>
            ) : null}
          </>
        ) : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        {res && c ? (
          <div className="space-y-3 text-sm">
            <ul className="list-disc space-y-1 pl-5">
              {c.processes ? <li>{countText("Quy trình", c.processes)}</li> : null}
              {c.steps ? <li>{countText("Bước", c.steps)}</li> : null}
              {c.notes ? <li>Trao đổi và điểm cần xác nhận: thêm {c.notes}</li> : null}
              {c.functions ? <li>{countText("Chức năng", c.functions)}</li> : null}
              {c.results ? <li>{countText("Kết quả kiểm", c.results)}</li> : null}
              {c.kept ? <li>Giữ nguyên {c.kept} kết quả do người kiểm tự ghi trên hub</li> : null}
            </ul>
            {res.dry ? <p className="text-muted">Chưa ghi gì. Việc nhập chỉ thêm và cập nhật, không xoá mục nào đang có trên hub.</p> : null}
            {res.testers?.length ? <p>Người kiểm: {res.testers.map((t) => `${t.name} (${t.results} dòng, ${t.verdicts} kết luận)`).join("; ")}</p> : null}
            {res.warnings.map((w) => <Alert key={w} tone="warn">{w}</Alert>)}
            {res.preview?.length ? (
              <div className="max-h-72 overflow-auto rounded-lg border border-line">
                {res.preview.map((p) => (
                  <details key={p.code} className="border-b border-line last:border-0">
                    <summary className="cursor-pointer px-3 py-2"><strong>{p.code}.</strong> {p.name} <span className="text-muted">({STATE_TEXT[p.state]}, {p.steps.length} bước)</span></summary>
                    <ul className="px-3 pb-2 text-[13px]">{p.steps.map((s, i) => <li key={i} className="py-0.5"><span className="text-muted">{s.code ?? "–"} · {s.actor}:</span> {s.action} <span className="text-muted">({STATE_TEXT[s.state]})</span></li>)}</ul>
                  </details>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
