"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import { api } from "./api";
import { DELIVER_LABEL, MODE_LABEL, isHttpOrigin, slugify } from "./labels";
import { isRecent, timeAgo } from "./format";
import { AddButton, Modal } from "./ui/Modal";
import { SecretDialog } from "./ui/SecretDialog";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, SearchInput, Spinner, TagsInput, Toolbar } from "./ui/primitives";

export type ProjectCard = { slug: string; name: string; mode: string; deliver: string; workerSeenAt: string | null; integratedAt: string | null; domains: string[]; openCount: number; totalCount: number };

type View = "table" | "cards";
const VIEW_KEY = "hub.projects.view";
const viewListeners = new Set<() => void>();
/** Kiểu xem nhớ theo trình duyệt (mặc định: bảng). Lỗi đọc/ghi bộ nhớ trình duyệt thì dùng mặc định. */
function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "cards" ? "cards" : "table";
  } catch {
    return "table";
  }
}
function useView(): [View, (v: View) => void] {
  const view = useSyncExternalStore(
    (cb) => {
      viewListeners.add(cb);
      return () => void viewListeners.delete(cb);
    },
    readView,
    () => "table" as View,
  );
  const set = (v: View) => {
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* không lưu được thì thôi */
    }
    viewListeners.forEach((l) => l());
  };
  return [view, set];
}

type SortKey = "name" | "mode" | "open" | "total" | "integration" | "worker";

export function ProjectGrid({ projects, total, canCreate = true }: { projects: ProjectCard[]; total: number; canCreate?: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<{ slug: string; name: string; secret: string } | null>(null);
  const [view, setView] = useView();
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });

  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    const list = n ? projects.filter((p) => p.name.toLowerCase().includes(n) || p.slug.includes(n)) : projects;
    const val = (p: ProjectCard): string | number => (sort.key === "name" ? p.name.toLowerCase() : sort.key === "mode" ? p.mode : sort.key === "open" ? p.openCount : sort.key === "total" ? p.totalCount : sort.key === "integration" ? (p.integratedAt ? new Date(p.integratedAt).getTime() : 0) : p.workerSeenAt ? new Date(p.workerSeenAt).getTime() : 0);
    return [...list].sort((x, y) => {
      const a = val(x);
      const b = val(y);
      return (a < b ? -1 : a > b ? 1 : 0) * sort.dir;
    });
  }, [projects, q, sort]);
  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "name" || key === "mode" ? 1 : -1 }));

  return (
    <>
      <PageHeader
        title="Dự án"
        description={`Mỗi dòng là một ứng dụng đang dùng hub để thu góp ý. Bấm vào dự án để xem chi tiết. Hiện có ${projects.length} dự án và ${total} góp ý. Số "đang mở" không tính câu hỏi thuần.`}
      />
      <Toolbar left={<SearchInput value={q} onChange={setQ} placeholder="Tìm dự án theo tên hoặc mã…" />} right={
          <>
            <div role="group" aria-label="Kiểu xem" className="flex overflow-hidden rounded-lg border border-line text-[13px]">
              {(["table", "cards"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`px-3 py-1.5 ${view === v ? "bg-brand/15 font-medium text-brand" : "text-muted hover:bg-surface-2"}`}>
                  {v === "table" ? "Bảng" : "Thẻ"}
                </button>
              ))}
            </div>
            {canCreate ? <AddButton onClick={() => setAdding(true)}>Thêm dự án</AddButton> : null}
          </>
        }
      />

      {projects.length === 0 ? (
        <EmptyState title="Chưa có dự án nào">{canCreate ? "Bấm “Thêm dự án” để kết nối ứng dụng đầu tiên." : "Bạn chưa được gán dự án nào. Nhờ quản trị hub gán dự án cho tài khoản của bạn."}</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState title="Không có dự án khớp từ khoá" />
      ) : view === "table" ? (
        <ProjectTable rows={shown} sort={sort} onSort={sortBy} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => (
            <li key={p.slug}>
              <ProjectCardView p={p} />
            </li>
          ))}
        </ul>
      )}

      <AddProjectDialog
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={(c) => {
          setAdding(false);
          setCreated(c);
          router.refresh();
        }}
      />
      <SecretDialog
        open={!!created}
        onClose={() => {
          const slug = created?.slug;
          setCreated(null);
          if (slug) router.push(`/projects/${slug}`);
        }}
        title={`Dự án “${created?.name ?? ""}” đã được tạo`}
        value={created?.secret ?? ""}
        warning="Khoá ký token này đặt trong MÁY CHỦ của ứng dụng (biến môi trường), KHÔNG đưa lên trình duyệt hay mã giao diện."
        note={
          <>
            Đây là khoá để ứng dụng ký token cho người dùng. Bạn vẫn xem lại được ở tab “Khoá &amp; nhúng” của dự án, nhưng nên lưu ngay vào nơi an toàn.
          </>
        }
      />
    </>
  );
}

type SortState = { key: SortKey; dir: 1 | -1 };
function Th({ k, sort, onSort, children, right }: { k: SortKey; sort: SortState; onSort: (k: SortKey) => void; children: React.ReactNode; right?: boolean }) {
  return (
    <th scope="col" aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className={`px-4 py-2.5 font-medium ${right ? "text-right" : "text-left"}`}>
      <button type="button" onClick={() => onSort(k)} className="inline-flex items-center gap-1 hover:text-fg">
        {children}
        <span aria-hidden className="text-[10px]">{sort.key === k ? (sort.dir === 1 ? "▲" : "▼") : ""}</span>
      </button>
    </th>
  );
}

function ProjectTable({ rows, sort, onSort }: { rows: ProjectCard[]; sort: { key: SortKey; dir: 1 | -1 }; onSort: (k: SortKey) => void }) {
  const router = useRouter();
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[48rem] border-collapse text-sm">
        <thead className="border-b border-line bg-surface-2/50 text-[12px] uppercase tracking-wide text-muted">
          <tr>
            <Th k="name" sort={sort} onSort={onSort}>Dự án</Th>
            <Th k="integration" sort={sort} onSort={onSort}>Tích hợp</Th>
            <Th k="mode" sort={sort} onSort={onSort}>Chế độ</Th>
            <Th k="open" sort={sort} onSort={onSort} right>Đang mở</Th>
            <Th k="total" sort={sort} onSort={onSort} right>Tổng</Th>
            <Th k="worker" sort={sort} onSort={onSort}>Worker</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((p) => {
            const live = isRecent(p.workerSeenAt, 5 * 60_000);
            return (
              // Bấm đâu trên dòng cũng mở chi tiết (liên kết ở tên vẫn dùng được cho Ctrl/⌘+bấm, chuột giữa, bàn phím).
              <tr key={p.slug} onClick={(e) => !(e.target as HTMLElement).closest("a") && router.push(`/projects/${p.slug}`)} className="cursor-pointer transition hover:bg-surface-2/50">
                <td className="px-4 py-2.5">
                  <Link href={`/projects/${p.slug}`} className="font-medium hover:text-brand">
                    {p.name}
                  </Link>
                  <div className="font-mono text-xs text-muted">{p.slug}</div>
                </td>
                <td className="px-4 py-2.5"><Integration p={p} /></td>
                <td className="px-4 py-2.5">
                  <Badge className={p.mode === "execute" ? "bg-brand/15 text-brand" : "bg-surface-2 text-muted ring-1 ring-inset ring-line"}>{MODE_LABEL[p.mode] ?? p.mode}</Badge>
                  {p.mode === "execute" ? <div className="mt-1 text-xs text-muted">{DELIVER_LABEL[p.deliver] ?? p.deliver}</div> : null}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  <Link href={`/board?project=${encodeURIComponent(p.slug)}&status=pending,reviewing,deploying,awaiting_user`} className="font-semibold hover:text-brand hover:underline">
                    {p.openCount}
                  </Link>
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums text-muted">{p.totalCount}</td>
                <td className="px-4 py-2.5 text-[13px] text-muted" suppressHydrationWarning>
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${live ? "bg-emerald-500" : "bg-zinc-400/60"}`} />
                    {p.workerSeenAt ? timeAgo(p.workerSeenAt) : "chưa có"}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

/** Dấu hiệu tích hợp: xanh = ứng dụng đã gọi hub bằng token hợp lệ (kèm tên miền); xám = chưa kết nối. */
export function Integration({ p }: { p: ProjectCard }) {
  const shown = p.domains.slice(0, 2);
  const more = p.domains.length - shown.length;
  const domains = shown.length ? (
    <div className="mt-1 font-mono text-xs text-muted" title={p.domains.join(", ")}>
      {shown.join(", ")}
      {more > 0 ? ` +${more}` : ""}
    </div>
  ) : null;
  return p.integratedAt ? (
    <div>
      <Badge className="bg-emerald-500/15 text-emerald-600 ring-1 ring-inset ring-emerald-500/30 dark:text-emerald-400">✓ Đã tích hợp</Badge>
      {domains}
      <div className="mt-0.5 text-xs text-muted" suppressHydrationWarning>dùng lần cuối {timeAgo(p.integratedAt)}</div>
    </div>
  ) : (
    <div>
      <Badge className="bg-surface-2 text-muted ring-1 ring-inset ring-line">Chưa tích hợp</Badge>
      {domains ? <div className="mt-1 font-mono text-xs text-muted" title="Tên miền đã khai báo, chưa thấy gọi">dự kiến: {shown.join(", ")}{more > 0 ? ` +${more}` : ""}</div> : <div className="mt-1 text-xs text-muted">chưa khai báo tên miền</div>}
    </div>
  );
}

function ProjectCardView({ p }: { p: ProjectCard }) {
  const seen = p.workerSeenAt;
  const live = isRecent(seen, 5 * 60_000);
  return (
    <Card className="relative flex h-full flex-col p-4 transition hover:border-brand/60 hover:bg-surface-2/40">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {/* Liên kết phủ kín thẻ (after:inset-0): bấm đâu trên thẻ cũng mở chi tiết; số "đang mở" bên dưới nổi lên trên để vẫn bấm riêng được. */}
          <Link href={`/projects/${p.slug}`} className="block truncate text-base font-semibold hover:text-brand after:absolute after:inset-0 after:content-['']">
            {p.name}
          </Link>
          <div className="truncate font-mono text-xs text-muted">{p.slug}</div>
        </div>
        <Badge className={p.mode === "execute" ? "bg-brand/15 text-brand" : "bg-surface-2 text-muted ring-1 ring-inset ring-line"}>{MODE_LABEL[p.mode] ?? p.mode}</Badge>
      </div>
      <div className="mt-2"><Integration p={p} /></div>
      {p.mode === "execute" ? <p className="mt-2 text-[13px] text-muted">Giao kết quả: {DELIVER_LABEL[p.deliver] ?? p.deliver}</p> : null}
      <div className="mt-4 flex items-end justify-between gap-3">
        <Link href={`/board?project=${encodeURIComponent(p.slug)}&status=pending,reviewing,deploying,awaiting_user`} className="group relative z-10">
          <div className="text-3xl font-semibold leading-none tabular-nums group-hover:text-brand">{p.openCount}</div>
          <div className="mt-1 text-[13px] text-muted">góp ý đang mở</div>
        </Link>
        <div className="flex items-center gap-1.5 text-right text-[13px] text-muted" suppressHydrationWarning>
          <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${live ? "bg-emerald-500" : "bg-zinc-400/60"}`} />
          {seen ? `worker thấy lần cuối ${timeAgo(p.workerSeenAt)}` : "chưa có worker"}
        </div>
      </div>
    </Card>
  );
}

function AddProjectDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: { slug: string; name: string; secret: string }) => void }) {
  return open ? <AddProjectForm onClose={onClose} onCreated={onCreated} /> : null;
}

function AddProjectForm({ onClose, onCreated }: { onClose: () => void; onCreated: (c: { slug: string; name: string; secret: string }) => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [origins, setOrigins] = useState<string[]>([]);
  const [submitRoles, setSubmitRoles] = useState<string[]>([]);
  const [adminRoles, setAdminRoles] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await api<{ signingSecret: string; project: { slug: string; name: string } }>("/api/admin/projects", {
      body: { slug, name: name.trim(), allowedOrigins: origins, submitRoles, adminRoles },
    });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onCreated({ slug: r.data.project.slug, name: r.data.project.name, secret: r.data.signingSecret });
  }

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title="Thêm dự án"
      description="Kết nối một ứng dụng mới với hub. Các cài đặt khác chỉnh sau trong trang dự án."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Huỷ
          </Button>
          <Button icon="plus" type="submit" form="add-project-form" disabled={busy || name.trim().length < 2 || !slug}>
            {busy ? <Spinner /> : null}
            Tạo dự án
          </Button>
        </>
      }
    >
      <form id="add-project-form" onSubmit={submit} className="space-y-4">
        <Field label="Tên dự án" hint="Tên hiển thị, ví dụ “Hệ thống Đánh giá Xếp loại”.">
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugTouched) setSlug(slugify(e.target.value));
            }}
            maxLength={100}
            required
          />
        </Field>
        <Field label="Mã dự án" hint="Chữ thường, số, gạch ngang (2–41 ký tự). Không đổi được sau khi tạo; nằm trong token và đường dẫn.">
          <Input
            value={slug}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value.toLowerCase());
            }}
            pattern="[a-z0-9][a-z0-9\-]{1,40}"
            className="font-mono"
            required
          />
        </Field>
        <Field label="Tên miền được phép" hint="Địa chỉ gốc của ứng dụng, ví dụ https://app.example.com. Bỏ trống nếu chỉ gọi từ máy chủ.">
          <TagsInput value={origins} onChange={setOrigins} validate={isHttpOrigin} placeholder="https://…  (Enter để thêm)" />
        </Field>
        <Field label="Vai trò được gửi góp ý" hint="Bỏ trống = mọi người có token hợp lệ.">
          <TagsInput value={submitRoles} onChange={setSubmitRoles} placeholder="vd. STAFF  (Enter để thêm)" />
        </Field>
        <Field label="Vai trò quản trị" hint="Xem và xử lý mọi góp ý của dự án; vai trò khác chỉ thấy góp ý của chính mình.">
          <TagsInput value={adminRoles} onChange={setAdminRoles} placeholder="vd. ADMIN  (Enter để thêm)" />
        </Field>
        {error ? <Alert tone="error">{error}</Alert> : null}
      </form>
    </Modal>
  );
}
