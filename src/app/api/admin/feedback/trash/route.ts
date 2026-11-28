import { z } from "zod";
import { allows, projectFilter, projectScope, roleOn } from "@/lib/admin-access";
import { requireAdminApi } from "@/lib/admin-session";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { removeStoredFile } from "@/lib/storage";
import { BUSY_MESSAGE, isBeingWorked } from "@/lib/trash";

export const runtime = "nodejs";

/**
 * Thùng rác của các dự án mà bạn là quản trị (mới bỏ vào trước). `?project=slug` để lọc một dự án.
 * Người chỉ xem / BA không thấy thùng rác.
 */
export async function GET(req: Request) {
  const a = await requireAdminApi();
  if (!a.ok) return a.response;
  const slug = new URL(req.url).searchParams.get("project");
  const scope = await projectScope(a.admin);
  const manageIds = a.admin.superAdmin ? null : [...scope.roles].filter(([, r]) => allows(r, "manage")).map(([id]) => id);
  const items = await prisma.feedback.findMany({
    where: {
      deletedAt: { not: null },
      project: { ...(slug ? { slug } : {}), ...(manageIds ? { id: { in: manageIds } } : projectFilter(scope)) },
    },
    orderBy: { deletedAt: "desc" },
    take: 300,
    select: {
      id: true, title: true, kind: true, status: true, reporterName: true, createdAt: true, deletedAt: true, deletedBy: true,
      project: { select: { slug: true, name: true } },
      _count: { select: { messages: true, attachments: true } },
    },
  });
  return json({ items });
}

const schema = z.object({
  ids: z.array(z.string().min(1).max(40)).min(1).max(100),
  /** trash: bỏ vào thùng rác · restore: khôi phục · purge: xoá hẳn (chỉ góp ý đã ở trong thùng rác). */
  action: z.enum(["trash", "restore", "purge"]),
});

/**
 * Chọn nhiều rồi bỏ vào thùng rác / khôi phục / xoá hẳn. Quyền kiểm TỪNG dự án (cần quản trị dự án đó);
 * góp ý ngoài quyền hoặc không ở đúng trạng thái được liệt kê ở `skipped`, không làm hỏng cả lượt. Mỗi việc ghi nhật ký hệ thống.
 */
export async function POST(req: Request) {
  const a = await requireAdminApi();
  if (!a.ok) return a.response;
  const body = await readBody(req, schema);
  if (!body.ok) return body.response;
  const { action } = body.value;
  const ids = [...new Set(body.value.ids)];
  // Khôi phục / xoá hẳn nhìn vào thùng rác (nêu rõ deletedAt); bỏ vào thùng rác nhìn vào góp ý thường.
  const rows = await prisma.feedback.findMany({
    where: { id: { in: ids }, deletedAt: action === "trash" ? null : { not: null } },
    include: { project: { select: { slug: true } }, attachments: { select: { storagePath: true } } },
  });
  const found = new Set(rows.map((r) => r.id));
  const skipped: { id: string; reason: string }[] = ids.filter((id) => !found.has(id)).map((id) => ({ id, reason: action === "trash" ? "không tìm thấy" : "không có trong thùng rác" }));
  const roles = new Map<string, boolean>();
  let changed = 0;
  for (const r of rows) {
    if (!roles.has(r.projectId)) {
      const role = await roleOn(a.admin, r.projectId);
      roles.set(r.projectId, role !== null && allows(role, "manage"));
    }
    if (!roles.get(r.projectId)) {
      skipped.push({ id: r.id, reason: "không đủ quyền" });
      continue;
    }
    const audit = (act: string) => ({ actorName: a.admin.name, actorEmail: a.admin.email, projectSlug: r.project.slug, action: act, targetId: r.id, detail: { title: r.title, kind: r.kind, status: r.status } });
    if (action === "trash") {
      if (isBeingWorked(r)) {
        skipped.push({ id: r.id, reason: BUSY_MESSAGE });
        continue;
      }
      await prisma.$transaction([prisma.feedback.update({ where: { id: r.id }, data: { deletedAt: new Date(), deletedBy: a.admin.name } }), prisma.auditLog.create({ data: audit("feedback.trash") })]);
    } else if (action === "restore") {
      await prisma.$transaction([prisma.feedback.update({ where: { id: r.id, deletedAt: { not: null } }, data: { deletedAt: null, deletedBy: null } }), prisma.auditLog.create({ data: audit("feedback.restore") })]);
    } else {
      await prisma.$transaction([prisma.auditLog.create({ data: { ...audit("feedback.purge"), detail: { title: r.title, kind: r.kind, status: r.status, reporter: r.reporterName, files: r.attachments.length } } }), prisma.feedback.deleteMany({ where: { id: r.id, deletedAt: { not: null } } })]);
      for (const f of r.attachments) await removeStoredFile(f.storagePath);
    }
    changed++;
  }
  if (!changed && !skipped.length) return fail(400, "Không có góp ý nào");
  return json({ ok: true, changed, skipped });
}
