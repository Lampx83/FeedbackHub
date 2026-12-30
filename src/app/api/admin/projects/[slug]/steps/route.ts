import { requireAnalysisApi } from "@/lib/analysis-db";
import { stepCreate } from "@/lib/analysis-schema";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const a = await requireAnalysisApi((await params).slug, "write", "processTable");
  if (!a.ok) return a.response;
  const b = await readBody(req, stepCreate);
  if (!b.ok) return b.response;
  const { functionIds, processId, ...data } = b.value;
  const p = await prisma.bizProcess.findFirst({ where: { id: processId, projectId: a.projectId, archivedAt: null }, select: { steps: { select: { position: true } } } });
  if (!p) return fail(404, "Không tìm thấy quy trình");
  const fns = functionIds?.length ? await prisma.testFunction.findMany({ where: { id: { in: functionIds }, projectId: a.projectId }, select: { id: true } }) : [];
  const s = await prisma.bizStep.create({ data: { ...data, projectId: a.projectId, processId, position: Math.max(0, ...p.steps.map((x) => x.position)) + 10, functions: { connect: fns } } });
  return json({ ok: true, id: s.id }, { status: 201 });
}
