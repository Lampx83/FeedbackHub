import { audit, loadProcesses, requireAnalysisApi } from "@/lib/analysis-db";
import { allows } from "@/lib/admin-access";
import { processCreate } from "@/lib/analysis-schema";
import { dup409, fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { normCode } from "@/lib/process";
import { reviewBadges } from "@/lib/review-db";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

/** Toàn bộ bảng quy trình của dự án: quy trình → bước (kèm chức năng nối, trao đổi, trạng thái trên hệ thống). */
export async function GET(_req: Request, { params }: Ctx) {
  const a = await requireAnalysisApi((await params).slug, "view", "processTable");
  if (!a.ok) return a.response;
  const [processes, functions, reviews] = await Promise.all([
    loadProcesses(a.projectId),
    prisma.testFunction.findMany({ where: { projectId: a.projectId, archivedAt: null }, orderBy: [{ position: "asc" }, { code: "asc" }], select: { id: true, code: true, name: true } }),
    reviewBadges(a.projectId),
  ]);
  return json({ processes, functions, reviews, canWrite: allows(a.role, "write"), canComment: allows(a.role, "comment") });
}

export const POST = dup409(async (req: Request, { params }: Ctx) => {
  const { slug } = await params;
  const a = await requireAnalysisApi(slug, "write", "processTable");
  if (!a.ok) return a.response;
  const b = await readBody(req, processCreate);
  if (!b.ok) return b.response;
  const all = await prisma.bizProcess.findMany({ where: { projectId: a.projectId }, select: { id: true, code: true, position: true, archivedAt: true } });
  const dup = all.find((p) => normCode(p.code) === normCode(b.value.code));
  if (dup) return fail(409, dup.archivedAt ? `Mã ${dup.code} đã dùng cho một quy trình đã lưu trữ` : `Đã có quy trình mã ${dup.code}`);
  const p = await prisma.bizProcess.create({ data: { ...b.value, projectId: a.projectId, position: Math.max(0, ...all.map((x) => x.position)) + 10 } });
  await audit(a.admin, slug, "process.create", p.id, { code: p.code, name: p.name });
  return json({ ok: true, id: p.id }, { status: 201 });
});
