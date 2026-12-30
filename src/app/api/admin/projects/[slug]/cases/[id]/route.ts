import { requireAnalysisApi } from "@/lib/analysis-db";
import { casePatch } from "@/lib/analysis-schema";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string; id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "testing");
  if (!a.ok) return a.response;
  const b = await readBody(req, casePatch);
  if (!b.ok) return b.response;
  const r = await prisma.testCase.updateMany({ where: { id, archivedAt: null, function: { projectId: a.projectId } }, data: b.value });
  return r.count ? json({ ok: true }) : fail(404, "Không tìm thấy kịch bản");
}

/** Lưu trữ kịch bản (không xoá). */
export async function DELETE(_req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "testing");
  if (!a.ok) return a.response;
  const r = await prisma.testCase.updateMany({ where: { id, archivedAt: null, function: { projectId: a.projectId } }, data: { archivedAt: new Date() } });
  return r.count ? json({ ok: true }) : fail(404, "Không tìm thấy kịch bản");
}
