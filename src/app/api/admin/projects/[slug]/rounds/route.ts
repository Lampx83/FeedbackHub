import { requireAnalysisApi } from "@/lib/analysis-db";
import { roundCreate } from "@/lib/analysis-schema";
import { dup409, fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

export const POST = dup409(async (req: Request, { params }: Ctx) => {
  const a = await requireAnalysisApi((await params).slug, "write", "testing");
  if (!a.ok) return a.response;
  const b = await readBody(req, roundCreate);
  if (!b.ok) return b.response;
  const { dueAt, ...v } = b.value;
  if (await prisma.testRound.findUnique({ where: { projectId_name: { projectId: a.projectId, name: v.name } }, select: { id: true } })) return fail(409, `Đã có đợt «${v.name}»`);
  const r = await prisma.testRound.create({ data: { ...v, dueAt: dueAt ? new Date(`${dueAt}T23:59:59+07:00`) : null, projectId: a.projectId } });
  return json({ ok: true, id: r.id }, { status: 201 });
});
