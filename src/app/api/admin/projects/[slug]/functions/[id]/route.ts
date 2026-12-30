import { audit, requireAnalysisApi } from "@/lib/analysis-db";
import { functionPatch } from "@/lib/analysis-schema";
import { dup409, fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { normCode } from "@/lib/process";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string; id: string }> };

export const PATCH = dup409(async (req: Request, { params }: Ctx) => {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "testing", "processTable");
  if (!a.ok) return a.response;
  const b = await readBody(req, functionPatch);
  if (!b.ok) return b.response;
  const { stepIds, ...data } = b.value;
  const cur = await prisma.testFunction.findFirst({ where: { id, projectId: a.projectId, archivedAt: null } });
  if (!cur) return fail(404, "Không tìm thấy chức năng");
  if (data.code && normCode(data.code) !== normCode(cur.code)) {
    const all = await prisma.testFunction.findMany({ where: { projectId: a.projectId, id: { not: id } }, select: { code: true } });
    if (all.some((f) => normCode(f.code) === normCode(data.code))) return fail(409, `Đã có chức năng mã ${data.code}`);
  }
  const steps = stepIds ? await prisma.bizStep.findMany({ where: { id: { in: stepIds }, projectId: a.projectId }, select: { id: true } }) : null;
  await prisma.testFunction.update({
    where: { id },
    // Mỗi lần báo "đã sửa" là một mốc mới: người từng đánh Chưa đạt trước mốc này phải kiểm lại.
    data: { ...data, ...(data.devState === "fixed" ? { fixedAt: new Date() } : {}), ...(steps ? { steps: { set: steps } } : {}) },
  });
  return json({ ok: true });
});

/** Lưu trữ chức năng (không xoá): kết quả kiểm còn nguyên. */
export async function DELETE(_req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "testing", "processTable");
  if (!a.ok) return a.response;
  const r = await prisma.testFunction.updateMany({ where: { id, projectId: a.projectId, archivedAt: null }, data: { archivedAt: new Date() } });
  if (!r.count) return fail(404, "Không tìm thấy chức năng");
  await audit(a.admin, slug, "function.archive", id, {});
  return json({ ok: true });
}
