import { Icon } from "@/components/ui/icons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { hasApproval, requiresApproval } from "@/lib/approval";
import { OPEN_STATUSES, STATUSES, STATUS_LABEL, type Status } from "@/lib/status";
import { projectFeatures } from "@/lib/project-config";
import { projectNotify } from "@/lib/notify";
import { ROLE_LABEL, type Role, roleOn } from "@/lib/admin-access";
import { DELIVER_LABEL, MODE_LABEL } from "@/components/labels";
import { formatDateTime, isRecent, timeAgo } from "@/components/format";
import { Badge, Card, KindBadge, PageHeader, StatusBadge } from "@/components/ui/primitives";
import { requireAdminPage } from "../../auth";

export const metadata = { title: "Chi tiết dự án" };

/** Mốc `n` ngày trước (tách riêng để thân trang không gọi Date.now() trực tiếp). */
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

type Props = { params: Promise<{ slug: string }> };

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="grid gap-1 border-t border-line px-4 py-2.5 first:border-t-0 sm:grid-cols-[11rem_1fr] sm:gap-4">
    <dt className="text-[13px] text-muted">{label}</dt>
    <dd className="min-w-0 break-words text-sm">{children}</dd>
  </div>
);

export default async function ProjectDetailPage({ params }: Props) {
  const admin = await requireAdminPage();
  const { slug } = await params;
  const p = await prisma.project.findUnique({ where: { slug } });
  const role = p ? await roleOn(admin, p.id) : null;
  if (!p || !role) notFound();
  const canManage = role === "super" || role === "manager";
  const since = daysAgo(30);
  const [byStatus, open, last30, recent, members, keys, awaitingApproval] = await Promise.all([
    prisma.feedback.groupBy({ by: ["status"], where: { projectId: p.id }, _count: { _all: true } }),
    // Cùng cách đếm với danh sách dự án: câu hỏi thuần không tính là việc đang mở.
    prisma.feedback.count({ where: { projectId: p.id, status: { in: [...OPEN_STATUSES] }, kind: { not: "question" } } }),
    prisma.feedback.count({ where: { projectId: p.id, createdAt: { gte: since } } }),
    prisma.feedback.findMany({
      where: { projectId: p.id },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, title: true, kind: true, status: true, reporterName: true, createdAt: true, approvedAt: true },
    }),
    canManage ? prisma.projectMember.findMany({ where: { projectId: p.id }, include: { admin: { select: { name: true, email: true, disabled: true } } }, orderBy: { createdAt: "asc" } }) : Promise.resolve([]),
    canManage ? prisma.apiKey.findMany({ where: { projectId: p.id, revokedAt: null }, select: { scope: true, label: true, lastUsedAt: true } }) : Promise.resolve([]),
    requiresApproval(p) ? prisma.feedback.count({ where: { projectId: p.id, approvedAt: null, status: { in: ["pending", "reviewing"] }, kind: { not: "question" } } }) : Promise.resolve(0),
  ]);
  const count = new Map(byStatus.map((s) => [s.status, s._count._all]));
  const total = byStatus.reduce((n, s) => n + s._count._all, 0);
  const features = projectFeatures(p);
  const notify = projectNotify(p);
  const live = isRecent(p.workerSeenAt?.toISOString() ?? null, 5 * 60_000);
  const board = (q = "") => `/board?project=${encodeURIComponent(slug)}${q}`;

  return (
    <>
      <nav aria-label="Đường dẫn" className="mb-2 text-sm text-muted">
        <Link href="/projects" className="hover:text-fg hover:underline">Dự án</Link>
        <span aria-hidden> / </span>
        <span className="font-mono">{slug}</span>
      </nav>
      <PageHeader title={p.name} description={`Mã ${slug} · tạo ${formatDateTime(p.createdAt)}`}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge className={p.mode === "execute" ? "bg-brand/15 text-brand" : "bg-surface-2 text-muted ring-1 ring-inset ring-line"}>{MODE_LABEL[p.mode] ?? p.mode}</Badge>
          <Badge className="bg-surface-2 text-muted ring-1 ring-inset ring-line">Vai trò của bạn: {role === "super" ? "Quản trị toàn hub" : ROLE_LABEL[role as Role]}</Badge>
          <Link href={board()} className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-brand-fg hover:opacity-90"><Icon name="board" />Mở bảng góp ý</Link>
          {canManage ? <Link href={`/projects/${slug}/settings`} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium hover:bg-surface-2"><Icon name="settings" />Cài đặt</Link> : null}
        </div>
      </PageHeader>

      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Đang mở", value: open, href: board("&status=pending,reviewing,deploying,awaiting_user") },
          { label: "Tổng góp ý", value: total, href: board() },
          { label: "Mới trong 30 ngày", value: last30, href: board("&sort=new") },
          ...(requiresApproval(p) ? [{ label: "Chờ duyệt cho AI", value: awaitingApproval, href: `/inbox?project=${encodeURIComponent(slug)}` }] : []),
        ].map((t) => (
          <Link key={t.label} href={t.href} className="group rounded-xl border border-line bg-surface p-4 transition hover:border-brand/60">
            <div className="text-3xl font-semibold leading-none tabular-nums group-hover:text-brand">{t.value}</div>
            <div className="mt-1.5 text-[13px] text-muted">{t.label}</div>
          </Link>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section>
          <h2 className="mb-2 text-base font-semibold">Theo trạng thái</h2>
          <Card className="divide-y divide-line">
            {STATUSES.map((s) => (
              <Link key={s} href={board(`&status=${s}`)} className="flex items-center justify-between px-4 py-2.5 text-sm hover:bg-surface-2/60">
                <span>{STATUS_LABEL[s as Status]}</span>
                <span className="tabular-nums text-muted">{count.get(s) ?? 0}</span>
              </Link>
            ))}
          </Card>

          <h2 className="mb-2 mt-5 text-base font-semibold">Góp ý mới nhất</h2>
          <Card className="divide-y divide-line">
            {recent.length === 0 ? <p className="px-4 py-3 text-sm text-muted">Chưa có góp ý nào.</p> : null}
            {recent.map((f) => (
              <Link key={f.id} href={board(`&id=${f.id}`)} className="block px-4 py-2.5 hover:bg-surface-2/60">
                <div className="truncate text-sm font-medium">{f.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                  <StatusBadge status={f.status} />
                  <KindBadge kind={f.kind} />
                  <span>{f.reporterName}</span>
                  <span suppressHydrationWarning>{timeAgo(f.createdAt)}</span>
                </div>
              </Link>
            ))}
          </Card>
        </section>

        <section>
          <h2 className="mb-2 text-base font-semibold">Thông tin</h2>
          <Card>
            <dl>
              <Row label="Chế độ">
                {MODE_LABEL[p.mode] ?? p.mode}
                {p.mode === "execute" ? ` · giao kết quả: ${DELIVER_LABEL[p.deliver] ?? p.deliver}` : ""}
              </Row>
              {hasApproval(p) ? <Row label="Cổng duyệt cho AI">{features.requireApproval ? `Bật${features.autoApproveRoles.length ? ` · tự duyệt vai trò: ${features.autoApproveRoles.join(", ")}` : ""}` : "Tắt"}</Row> : null}
              <Row label="Worker">
                <span className="inline-flex items-center gap-1.5" suppressHydrationWarning>
                  <span aria-hidden className={`h-2 w-2 rounded-full ${live ? "bg-emerald-500" : "bg-zinc-400/60"}`} />
                  {p.workerSeenAt ? `thấy lần cuối ${timeAgo(p.workerSeenAt)}` : "chưa có worker"}
                </span>
              </Row>
              <Row label="Tích hợp">
                {p.widgetSeenAt ? (
                  <span suppressHydrationWarning>
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">✓ Đã tích hợp</span>
                    {p.widgetOrigin ? <> · <span className="font-mono text-[13px]">{p.widgetOrigin.replace(/^https?:\/\//, "")}</span></> : null} · dùng lần cuối {timeAgo(p.widgetSeenAt)}
                  </span>
                ) : (
                  <span className="text-muted">Chưa tích hợp — chưa thấy ứng dụng nào gọi hub bằng token hợp lệ</span>
                )}
              </Row>
              <Row label="Ứng dụng nhúng">{p.allowedOrigins.length ? <span className="font-mono text-[13px]">{p.allowedOrigins.join(", ")}</span> : <span className="text-muted">Chưa khai báo</span>}</Row>
              <Row label="Ai được gửi góp ý">{p.anonymousSubmit ? "Cả khách chưa đăng nhập · " : ""}{p.submitRoles.length ? `vai trò ${p.submitRoles.join(", ")}` : "theo token của ứng dụng"}</Row>
              <Row label="Vai trò quản trị (ứng dụng)">{p.adminRoles.length ? p.adminRoles.join(", ") : <span className="text-muted">—</span>}</Row>
              <Row label="Thông báo">
                {notify.on === "off" ? "Tắt" : notify.on === "bugs" ? "Chỉ báo lỗi" : "Mọi góp ý"}
                {notify.emails.length ? ` · email: ${notify.emails.join(", ")}` : ""}
                {notify.webhookUrl ? " · có webhook chat" : ""}
              </Row>
            </dl>
          </Card>

          {canManage ? (
            <>
              <h2 className="mb-2 mt-5 text-base font-semibold">Thành viên ({members.length})</h2>
              <Card className="divide-y divide-line">
                {members.length === 0 ? <p className="px-4 py-3 text-sm text-muted">Chưa gán ai (quản trị toàn hub vẫn thấy dự án này).</p> : null}
                {members.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{m.admin.name}{m.admin.disabled ? <span className="ml-2 text-[12px] text-muted">(đã khoá)</span> : null}</div>
                      <div className="truncate text-[13px] text-muted">{m.admin.email}</div>
                    </div>
                    <Badge className="bg-surface-2 text-muted ring-1 ring-inset ring-line">{ROLE_LABEL[m.role as Role] ?? m.role}</Badge>
                  </div>
                ))}
              </Card>
              <h2 className="mb-2 mt-5 text-base font-semibold">Khoá còn hiệu lực ({keys.length})</h2>
              <Card className="divide-y divide-line">
                {keys.length === 0 ? <p className="px-4 py-3 text-sm text-muted">Chưa có khoá worker hay reader nào.</p> : null}
                {keys.map((k, i) => (
                  <div key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="truncate">{k.label}</span>
                    <span className="shrink-0 text-[13px] text-muted" suppressHydrationWarning>{k.scope} · {k.lastUsedAt ? `dùng ${timeAgo(k.lastUsedAt)}` : "chưa dùng"}</span>
                  </div>
                ))}
              </Card>
            </>
          ) : null}
        </section>
      </div>
    </>
  );
}
