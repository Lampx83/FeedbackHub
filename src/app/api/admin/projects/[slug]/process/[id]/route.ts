import { audit, requireAnalysisApi } from "@/lib/analysis-db";
import { processPatch } from "@/lib/analysis-schema";
import { dup409, fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { normCode } from "@/lib/process";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string; id: string }> };

export const PATCH = dup409(async (req: Request, { params }: Ctx) => {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "processTable");
  if (!a.ok) return a.response;
  const b = await readBody(req, processPatch);
  if (!b.ok) return b.response;
  const all = await prisma.bizProcess.findMany({ where: { projectId: a.projectId }, select: { id: true, code: true, archivedAt: true } });
  if (!all.some((p) => p.id === id && !p.archivedAt)) return fail(404, "Không tìm thấy quy trình");
  if (b.value.code && all.some((p) => p.id !== id && normCode(p.code) === normCode(b.value.code))) return fail(409, `Mã ${b.value.code} đã dùng cho quy trình khác`);
  await prisma.bizProcess.update({ where: { id }, data: b.value });
  return json({ ok: true });
});

/** Lưu trữ (không xoá): ẩn khỏi bảng, dữ liệu còn nguyên; nhập lại Excel có mã này thì hiện trở lại. */
export async function DELETE(_req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "processTable");
  if (!a.ok) return a.response;
  const r = await prisma.bizProcess.updateMany({ where: { id, projectId: a.projectId, archivedAt: null }, data: { archivedAt: new Date() } });
  if (!r.count) return fail(404, "Không tìm thấy quy trình");
  await audit(a.admin, slug, "process.archive", id, {});
  return json({ ok: true });
}
