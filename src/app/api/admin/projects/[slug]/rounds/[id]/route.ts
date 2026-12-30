import { audit, requireAnalysisApi } from "@/lib/analysis-db";
import { roundPatch } from "@/lib/analysis-schema";
import { dup409, fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string; id: string }> };

/** Sửa đợt, đóng/mở, thêm người kiểm, gắn tên nhập từ Excel với tài khoản. */
export const PATCH = dup409(async (req: Request, { params }: Ctx) => {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "testing");
  if (!a.ok) return a.response;
  const b = await readBody(req, roundPatch);
  if (!b.ok) return b.response;
  const { closed, dueAt, addTester, linkTester, ...v } = b.value;
  const r = await prisma.testRound.findFirst({ where: { id, projectId: a.projectId }, include: { testers: true } });
  if (!r) return fail(404, "Không tìm thấy đợt kiểm");
  if (v.name && v.name !== r.name && (await prisma.testRound.findUnique({ where: { projectId_name: { projectId: a.projectId, name: v.name } }, select: { id: true } }))) return fail(409, `Đã có đợt «${v.name}»`);

  // Chỉ gắn người có quyền kiểm ở chính dự án này.
  if (addTester && linkTester) return fail(400, "Mỗi lần chỉ thêm hoặc gắn một người kiểm");
  const target = addTester?.adminId ?? linkTester?.adminId;
  const who = target ? await prisma.adminUser.findFirst({ where: { id: target, disabled: false, OR: [{ superAdmin: true }, { memberships: { some: { projectId: a.projectId, role: { in: ["manager", "analyst", "tester"] } } } }] }, select: { id: true, name: true } }) : null;
  if (target && !who) return fail(400, "Người này chưa có quyền kiểm thử ở dự án");
  if (who && r.testers.some((t) => t.adminId === who.id)) return fail(409, `${who.name} đã ở trong đợt này`);
  if (linkTester && !r.testers.some((t) => t.id === linkTester.id)) return fail(404, "Không tìm thấy người kiểm");

  if (linkTester) {
    // Gắn tài khoản quyết định ai được ghi vào dòng này: phải do người làm, và không chuyển dòng đã có kết quả tự ghi sang người khác.
    if (a.viaToken) return fail(403, "Gắn người kiểm với tài khoản phải do người làm, không dùng token");
    if (await prisma.testResult.count({ where: { testerId: linkTester.id, imported: false } })) return fail(409, "Người này đã tự ghi kết quả trên hub nên không đổi tài khoản được");
  }

  await prisma.testRound.update({
    where: { id },
    data: {
      ...v,
      ...(dueAt !== undefined ? { dueAt: dueAt ? new Date(`${dueAt}T23:59:59+07:00`) : null } : {}),
      ...(closed !== undefined ? { closedAt: closed ? (r.closedAt ?? new Date()) : null } : {}),
      ...(addTester && who ? { testers: { create: { adminId: who.id, name: testerName(who, r.testers) } } } : {}),
      ...(linkTester ? { testers: { update: { where: { id: linkTester.id }, data: { adminId: linkTester.adminId } } } } : {}),
    },
  });
  if (closed !== undefined || linkTester) await audit(a.admin, slug, linkTester ? "round.link" : closed ? "round.close" : "round.open", id, { name: r.name, ...(linkTester ?? {}) });
  return json({ ok: true });
});

/** Tên trong đợt là duy nhất; trùng thì thêm số để không lẫn kết quả của hai người. */
function testerName(who: { name: string }, taken: { name: string }[]): string {
  let n = who.name;
  for (let i = 2; taken.some((t) => t.name === n); i++) n = `${who.name} (${i})`;
  return n;
}
