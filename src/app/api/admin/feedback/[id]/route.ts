import { z } from "zod";
import { allows, requireProjectIdApi } from "@/lib/admin-access";
import { hasApproval } from "@/lib/approval";
import { addMessage, transition } from "@/lib/feedback";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { BUSY_MESSAGE, isBeingWorked } from "@/lib/trash";
import { AI_AUTHOR, HUMAN_SETTABLE, KINDS, PRIORITIES } from "@/lib/status";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const fb = await prisma.feedback.findUnique({
    where: { id: (await params).id },
    include: {
      project: { select: { slug: true, name: true, mode: true } },
      messages: { orderBy: { createdAt: "asc" } },
      events: { orderBy: { createdAt: "asc" } },
      attachments: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true } },
    },
  });
  if (!fb) return fail(404, "Không tìm thấy góp ý");
  const a = await requireProjectIdApi(fb.projectId, "view", "Không tìm thấy góp ý");
  if (!a.ok) return a.response;
  return json({ feedback: fb, canManage: allows(a.role, "manage"), canWrite: allows(a.role, "write"), isReporter: fb.reporterId === `admin:${a.admin.id}` });
}

const schema = z
  .object({
    status: z.enum(HUMAN_SETTABLE).optional(),
    message: z.string().max(20000).optional(),
    approved: z.boolean().optional(),
    /** Duyệt kế hoạch AI đã trình — chỉ chính người lập yêu cầu (tạo từ bảng điều khiển), qua phiên đăng nhập. */
    planApproval: z.literal("approved").optional(),
    // Sửa nội dung góp ý (quản trị dự án): sai chính tả, làm rõ yêu cầu, đổi loại/mức ưu tiên.
    title: z.string().trim().min(4).max(200).optional(),
    body: z.string().max(20000).nullable().optional(),
    kind: z.enum(KINDS).optional(),
    priority: z.enum(PRIORITIES).nullable().optional(),
  })
  .refine((v) => v.status || v.message?.trim() || v.approved !== undefined || v.planApproval || v.title !== undefined || v.body !== undefined || v.kind || v.priority !== undefined, {
    message: "Cần trạng thái mới, lời nhắn, duyệt/bỏ duyệt hoặc nội dung cần sửa",
  });

/** Quản trị hub trả lời / đổi trạng thái. Trả lời lúc "chờ người gửi" thì về hàng đợi như ở API người dùng. */
export async function PATCH(req: Request, { params }: Ctx) {
  const body = await readBody(req, schema);
  if (!body.ok) return body.response;
  const fb = await prisma.feedback.findUnique({ where: { id: (await params).id }, include: { project: true } });
  if (!fb) return fail(404, "Không tìm thấy góp ý");
  // Trả lời thuần là mức "write" (BA làm được); đổi trạng thái hay duyệt là phán quyết quản trị → "manage".
  const edits = (["title", "body", "kind", "priority"] as const).filter((k) => body.value[k] !== undefined);
  const needManage = body.value.status !== undefined || body.value.approved !== undefined || edits.length > 0;
  const a = await requireProjectIdApi(fb.projectId, needManage ? "manage" : "write", "Không tìm thấy góp ý");
  if (!a.ok) return a.response;
  const { project, ...feedback } = fb;
  if (body.value.approved !== undefined && !hasApproval(project)) return fail(409, "Dự án ở chế độ “Chỉ thu nhận” không dùng Duyệt");
  const plan = body.value.planApproval === "approved";
  if (plan) {
    // Token cá nhân thường do AI cầm: AI không được tự duyệt kế hoạch của mình.
    if (a.viaToken || fb.reporterId !== `admin:${a.admin.id}`) return fail(403, "Chỉ người lập yêu cầu mới duyệt được kế hoạch, bằng phiên đăng nhập");
    if (fb.planApproval !== "requested" || fb.status !== "awaiting_user") return fail(409, "Yêu cầu này không có kế hoạch đang chờ duyệt");
  }
  // Duyệt / bỏ duyệt: quyết định của con người (máy không có đường nào đặt được). Ghi vào nhật ký để truy vết.
  if (body.value.approved !== undefined && body.value.approved !== Boolean(fb.approvedAt)) {
    await prisma.feedback.update({
      where: { id: fb.id },
      data: {
        approvedAt: body.value.approved ? new Date() : null,
        approvedBy: body.value.approved ? a.admin.name : null,
        events: { create: { kind: "approval", actor: "human", detail: { approved: body.value.approved, by: a.admin.name } } },
      },
    });
  }
  // Sửa nội dung: chỉ người (quản trị dự án). Ghi nhật ký những trường đã đổi (không chép nội dung cũ dài).
  const changed = edits.filter((k) => (body.value[k] ?? null) !== (fb[k] ?? null));
  if (changed.length) {
    await prisma.feedback.update({
      where: { id: fb.id },
      data: {
        ...(changed.includes("title") ? { title: body.value.title } : {}),
        ...(changed.includes("body") ? { body: body.value.body?.trim() ? body.value.body : null } : {}),
        ...(changed.includes("kind") ? { kind: body.value.kind } : {}),
        ...(changed.includes("priority") ? { priority: body.value.priority ?? null } : {}),
        events: { create: { kind: "edited", actor: "human", detail: { by: a.admin.name, fields: changed } } },
      },
    });
    await prisma.auditLog.create({
      data: { actorName: a.admin.name, actorEmail: a.admin.email, projectSlug: project.slug, action: "feedback.edit", targetId: fb.id, detail: { title: fb.title, fields: changed } },
    });
  }
  const message = body.value.message?.trim();
  const requeue = Boolean(message) && fb.status === "awaiting_user" && !body.value.status;
  const to = plan || requeue ? "pending" : body.value.status;
  if (to) {
    await transition(project, feedback, to, {
      actor: "human",
      fields: { ...(message ? { adminNote: message } : {}), ...(plan ? { planApproval: "approved" as const } : {}) },
      ...(message ? { message: { role: "admin", authorName: a.viaToken ? AI_AUTHOR : a.admin.name, body: message } } : {}),
    });
  } else if (message) {
    await addMessage(project, feedback, { role: "admin", authorName: a.viaToken ? AI_AUTHOR : a.admin.name, body: message });
  }
  return json({ ok: true });
}

/** Chuyển một góp ý vào thùng rác (quản trị dự án). Khôi phục được ở trang Thùng rác; xoá hẳn cũng ở đó. */
export async function DELETE(_req: Request, { params }: Ctx) {
  const fb = await prisma.feedback.findUnique({ where: { id: (await params).id }, include: { project: { select: { slug: true } } } });
  if (!fb) return fail(404, "Không tìm thấy góp ý");
  const a = await requireProjectIdApi(fb.projectId, "manage", "Không tìm thấy góp ý");
  if (!a.ok) return a.response;
  if (isBeingWorked(fb)) return fail(409, BUSY_MESSAGE);
  await prisma.$transaction([
    prisma.feedback.update({ where: { id: fb.id }, data: { deletedAt: new Date(), deletedBy: a.admin.name } }),
    prisma.auditLog.create({
      data: { actorName: a.admin.name, actorEmail: a.admin.email, projectSlug: fb.project.slug, action: "feedback.trash", targetId: fb.id, detail: { title: fb.title, kind: fb.kind, status: fb.status } },
    }),
  ]);
  return json({ ok: true });
}
