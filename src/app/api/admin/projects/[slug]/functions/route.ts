import { requireAnalysisApi } from "@/lib/analysis-db";
import { functionCreate } from "@/lib/analysis-schema";
import { dup409, fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { normCode } from "@/lib/process";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

export const POST = dup409(async (req: Request, { params }: Ctx) => {
  const a = await requireAnalysisApi((await params).slug, "write", "testing", "processTable");
  if (!a.ok) return a.response;
  const b = await readBody(req, functionCreate);
  if (!b.ok) return b.response;
  const all = await prisma.testFunction.findMany({ where: { projectId: a.projectId }, select: { code: true, position: true } });
  if (all.some((f) => normCode(f.code) === normCode(b.value.code))) return fail(409, `Đã có chức năng mã ${b.value.code}`);
  const code = b.value.code;
  const f = await prisma.testFunction.create({ data: { ...b.value, groupName: b.value.groupName ?? (code.includes(".") ? code.split(".")[0] : null), projectId: a.projectId, position: Math.max(0, ...all.map((x) => x.position)) + 10, ...(b.value.devState === "fixed" ? { fixedAt: new Date() } : {}) } });
  return json({ ok: true, id: f.id }, { status: 201 });
});
