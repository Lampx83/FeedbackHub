"use client";

import { useState } from "react";
import { api } from "./api";
import { timeAgo } from "./format";
import { useLoader } from "./useLoader";
import { ConfirmDialog } from "./ui/Modal";
import { Alert, Button, Card, EmptyState, KindBadge, PageHeader, Select, StatusBadge, Toolbar } from "./ui/primitives";

type Item = {
  id: string;
  title: string;
  kind: string;
  status: string;
  reporterName: string;
  createdAt: string;
  deletedAt: string;
  deletedBy: string | null;
  project: { slug: string; name: string };
  _count: { messages: number; attachments: number };
};

/** Thùng rác góp ý: khôi phục hoặc xoá hẳn (chỉ quản trị dự án). Góp ý trong thùng rác ẩn khỏi mọi bảng và khỏi AI. */
export function TrashBoard({ projects }: { projects: { slug: string; name: string }[] }) {
  const [project, setProject] = useState("");
  const { data, error, reload } = useLoader<{ items: Item[] }>(`/api/admin/feedback/trash${project ? `?project=${encodeURIComponent(project)}` : ""}`, 30000);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [purging, setPurging] = useState(false);

  const items = data?.items ?? [];
  const chosen = items.filter((i) => picked.has(i.id)).map((i) => i.id);
  const allOn = items.length > 0 && chosen.length === items.length;
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function run(action: "restore" | "purge"): Promise<string | void> {
    setBusy(true);
    setErr(null);
    const r = await api<{ changed: number; skipped: { id: string; reason: string }[] }>("/api/admin/feedback/trash", { method: "POST", body: { ids: chosen, action } });
    setBusy(false);
    if (!r.ok) {
      setErr(r.error);
      return r.error;
    }
    setNote(`${action === "restore" ? "Đã khôi phục" : "Đã xoá hẳn"} ${r.data.changed} góp ý${r.data.skipped.length ? `, bỏ qua ${r.data.skipped.length} (không đủ quyền)` : ""}.`);
    setPicked(new Set());
    void reload();
  }

  return (
    <>
      <PageHeader title="Thùng rác" description="Góp ý đã bỏ vào thùng rác: ẩn khỏi bảng góp ý, thống kê và AI. Khôi phục để đưa về như cũ, hoặc xoá hẳn (không hoàn tác; tệp đính kèm cũng bị xoá). Mọi thao tác được ghi vào nhật ký hệ thống." />
      <Toolbar
        left={
          <Select aria-label="Lọc theo dự án" value={project} onChange={(e) => { setProject(e.target.value); setPicked(new Set()); }} className="w-auto max-w-full">
            <option value="">Mọi dự án</option>
            {projects.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
          </Select>
        }
        right={
          items.length ? (
            <>
              <Button icon="checkAll" variant="secondary" size="sm" onClick={() => setPicked(allOn ? new Set() : new Set(items.map((i) => i.id)))}>{allOn ? "Bỏ chọn" : "Chọn tất cả"}</Button>
              <Button icon="restore" size="sm" disabled={busy || chosen.length === 0} onClick={() => void run("restore")}>Khôi phục{chosen.length ? ` (${chosen.length})` : ""}</Button>
              <Button icon="trash" variant="secondary" size="sm" disabled={busy || chosen.length === 0} onClick={() => setPurging(true)}>Xoá hẳn{chosen.length ? ` (${chosen.length})` : ""}</Button>
            </>
          ) : undefined
        }
      />
      {error || err ? <Alert tone="error" className="mb-3">{err ?? error}</Alert> : null}
      {note ? <Alert tone="ok" className="mb-3">{note}</Alert> : null}
      {!data && !error ? <p className="py-10 text-center text-sm text-muted">Đang tải…</p> : null}
      {data && items.length === 0 ? <EmptyState title="Thùng rác trống">Góp ý bạn chuyển vào thùng rác sẽ nằm ở đây.</EmptyState> : null}
      {items.length ? (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {items.map((it) => (
              <li key={it.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                <input type="checkbox" aria-label={`Chọn: ${it.title}`} className="mt-1 size-4 shrink-0" checked={picked.has(it.id)} onChange={() => toggle(it.id)} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <span className="min-w-0 flex-1 basis-56 break-words font-medium leading-snug">{it.title}</span>
                    <span className="flex shrink-0 items-center gap-1.5"><KindBadge kind={it.kind} /><StatusBadge status={it.status} /></span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-muted" suppressHydrationWarning>
                    <span className="font-medium text-fg/80">{it.project.name}</span>
                    <span>{it.reporterName}</span>
                    <span>Bỏ vào thùng rác {timeAgo(it.deletedAt)}{it.deletedBy ? ` bởi ${it.deletedBy}` : ""}</span>
                    {it._count.messages ? <span>{it._count.messages} tin nhắn</span> : null}
                    {it._count.attachments ? <span>{it._count.attachments} tệp</span> : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <ConfirmDialog
        open={purging}
        danger
        title={`Xoá hẳn ${chosen.length} góp ý?`}
        message="Góp ý cùng trao đổi, nhật ký và tệp đính kèm bị xoá khỏi hệ thống và không khôi phục được."
        confirmLabel="Xoá vĩnh viễn"
        onCancel={() => setPurging(false)}
        onConfirm={async () => {
          const e = await run("purge");
          if (typeof e === "string") return e;
          setPurging(false);
        }}
      />
    </>
  );
}
