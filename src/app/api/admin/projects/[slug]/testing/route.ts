import { allows } from "@/lib/admin-access";
import { analysisSummary, loadTesting, requireAnalysisApi } from "@/lib/analysis-db";
import { json } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

/** Danh mục chức năng, kịch bản, các đợt và kết quả của từng người kiểm. */
export async function GET(_req: Request, { params }: Ctx) {
  const a = await requireAnalysisApi((await params).slug, "view", "testing");
  if (!a.ok) return a.response;
  const canWrite = allows(a.role, "write");
  const data = await loadTesting(a.projectId);
  const [summary, members] = await Promise.all([
    analysisSummary(a.projectId, a.features, data),
    canWrite ? prisma.adminUser.findMany({ where: { disabled: false, OR: [{ superAdmin: true }, { memberships: { some: { projectId: a.projectId, role: { in: ["manager", "analyst", "tester"] } } } }] }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  return json({ ...data, summary, members, me: a.viaToken ? null : a.admin.id, canWrite, canTest: allows(a.role, "test") && !a.viaToken });
}
