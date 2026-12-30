import type { Prisma } from "@prisma/client";
import { audit, requireAnalysisApi, stepChanges } from "@/lib/analysis-db";
import { stepPatch } from "@/lib/analysis-schema";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string; id: string }> };

/** Lịch sử sửa của một bước: ai, lúc nào, trường nào, trước → sau. */
export async function GET(_req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "view", "processTable");
  if (!a.ok) return a.response;
  const s = await prisma.bizStep.findFirst({ where: { id, projectId: a.projectId }, select: { revisions: { orderBy: { createdAt: "desc" }, take: 50 } } });
  return s ? json({ revisions: s.revisions }) : fail(404, "Không tìm thấy bước");
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "processTable");
  if (!a.ok) return a.response;
  const b = await readBody(req, stepPatch);
  if (!b.ok) return b.response;
  const { functionIds, move, ...data } = b.value;
  const cur = await prisma.bizStep.findFirst({ where: { id, projectId: a.projectId, archivedAt: null } });
  if (!cur) return fail(404, "Không tìm thấy bước");
  const fns = functionIds ? await prisma.testFunction.findMany({ where: { id: { in: functionIds }, projectId: a.projectId }, select: { id: true } }) : null;
  const changes = stepChanges(cur, data);
  const ops: Prisma.PrismaPromise<unknown>[] = [prisma.bizStep.update({ where: { id }, data: { ...data, ...(fns ? { functions: { set: fns } } : {}) } })];
  if (Object.keys(changes).length) ops.push(prisma.bizRevision.create({ data: { stepId: id, byName: a.admin.name, changes: changes as Prisma.InputJsonValue } }));
  if (move) {
    // Đánh số lại cả quy trình để không phụ thuộc khoảng cách giữa các số thứ tự cũ.
    const order = (await prisma.bizStep.findMany({ where: { processId: cur.processId, archivedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true } })).map((s) => s.id);
    const i = order.indexOf(id), j = move === "up" ? i - 1 : i + 1;
    if (order[j]) {
      [order[i], order[j]] = [order[j], order[i]];
      order.forEach((sid, k) => ops.push(prisma.bizStep.update({ where: { id: sid }, data: { position: (k + 1) * 10 } })));
    }
  }
  await prisma.$transaction(ops);
  return json({ ok: true });
}

/** Lưu trữ bước (không xoá). */
export async function DELETE(_req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "processTable");
  if (!a.ok) return a.response;
  const r = await prisma.bizStep.updateMany({ where: { id, projectId: a.projectId, archivedAt: null }, data: { archivedAt: new Date() } });
  if (!r.count) return fail(404, "Không tìm thấy bước");
  await audit(a.admin, slug, "step.archive", id, {});
  return json({ ok: true });
}
