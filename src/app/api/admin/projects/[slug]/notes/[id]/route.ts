import { requireAnalysisApi } from "@/lib/analysis-db";
import { noteAnswer } from "@/lib/analysis-schema";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string; id: string }> };

/** Chốt câu trả lời cho một điểm cần xác nhận. Đây là quyết định nghiệp vụ của người: token (AI) bị từ chối. */
export async function PATCH(req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "comment", "processTable");
  if (!a.ok) return a.response;
  if (a.viaToken) return fail(403, "Điểm cần xác nhận phải do người trả lời");
  const b = await readBody(req, noteAnswer);
  if (!b.ok) return b.response;
  const r = await prisma.bizNote.updateMany({ where: { id, projectId: a.projectId, kind: "question" }, data: { answer: b.value.answer, answeredBy: a.admin.name, answeredAt: new Date() } });
  return r.count ? json({ ok: true }) : fail(404, "Không tìm thấy điểm cần xác nhận");
}
