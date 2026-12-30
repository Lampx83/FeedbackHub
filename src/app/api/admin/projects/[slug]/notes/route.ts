import { requireAnalysisApi } from "@/lib/analysis-db";
import { noteCreate } from "@/lib/analysis-schema";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

/** Trao đổi hoặc nêu điểm cần xác nhận ở một quy trình / một bước. Vai trò rà soát (reviewer) làm được. */
export async function POST(req: Request, { params }: Ctx) {
  const a = await requireAnalysisApi((await params).slug, "comment", "processTable");
  if (!a.ok) return a.response;
  const b = await readBody(req, noteCreate);
  if (!b.ok) return b.response;
  const { processId, stepId, ...v } = b.value;
  const p = await prisma.bizProcess.findFirst({ where: { id: processId, projectId: a.projectId, archivedAt: null, ...(stepId ? { steps: { some: { id: stepId, archivedAt: null } } } : {}) }, select: { id: true } });
  if (!p) return fail(404, "Không tìm thấy quy trình hoặc bước");
  // Token cá nhân là máy: ghi tên AI, không mượn tên chủ tài khoản (cùng quy ước với trả lời góp ý).
  const n = await prisma.bizNote.create({ data: { ...v, projectId: a.projectId, processId, stepId: stepId ?? null, authorName: a.viaToken ? "AI Agent" : a.admin.name, authorId: a.viaToken ? null : a.admin.id } });
  return json({ ok: true, id: n.id }, { status: 201 });
}
