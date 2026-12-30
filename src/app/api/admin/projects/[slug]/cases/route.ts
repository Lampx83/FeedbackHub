import { requireAnalysisApi } from "@/lib/analysis-db";
import { caseCreate } from "@/lib/analysis-schema";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

/** Thêm kịch bản kiểm cho một chức năng: tài khoản, thao tác, kết quả đúng. */
export async function POST(req: Request, { params }: Ctx) {
  const a = await requireAnalysisApi((await params).slug, "write", "testing");
  if (!a.ok) return a.response;
  const b = await readBody(req, caseCreate);
  if (!b.ok) return b.response;
  const f = await prisma.testFunction.findFirst({ where: { id: b.value.functionId, projectId: a.projectId, archivedAt: null }, select: { _count: { select: { cases: true } } } });
  if (!f) return fail(404, "Không tìm thấy chức năng");
  if (f._count.cases >= 200) return fail(400, "Tối đa 200 kịch bản cho một chức năng");
  const c = await prisma.testCase.create({ data: { ...b.value, position: (f._count.cases + 1) * 10 } });
  return json({ ok: true, id: c.id }, { status: 201 });
}
