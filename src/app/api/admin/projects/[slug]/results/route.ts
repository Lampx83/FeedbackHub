import { requireAnalysisApi, withHistory } from "@/lib/analysis-db";
import { resultPut } from "@/lib/analysis-schema";
import { addMessage, createFeedback } from "@/lib/feedback";
import { dup409, fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { OPEN_STATUSES } from "@/lib/status";
import { functionRef, TEST_SOURCE } from "@/lib/testing";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

/**
 * Ghi kết quả kiểm của CHÍNH người đang đăng nhập. Không ai ghi thay người khác; token cá nhân (AI) bị từ chối, vì đây là
 * phán quyết của người. Chưa đạt + `createFeedback` thì báo nhóm phát triển qua bảng góp ý.
 */
export const PUT = dup409(async (req: Request, { params }: Ctx) => {
  const a = await requireAnalysisApi((await params).slug, "test", "testing");
  if (!a.ok) return a.response;
  if (a.viaToken) return fail(403, "Kết quả kiểm phải do người kiểm ghi, không ghi bằng token");
  const b = await readBody(req, resultPut);
  if (!b.ok) return b.response;
  const { roundId, functionId, createFeedback: report, ...v } = b.value;
  const [round, fn] = await Promise.all([
    prisma.testRound.findFirst({ where: { id: roundId, projectId: a.projectId }, include: { testers: true } }),
    prisma.testFunction.findFirst({ where: { id: functionId, projectId: a.projectId, archivedAt: null } }),
  ]);
  if (!round || !fn) return fail(404, "Không tìm thấy đợt kiểm hoặc chức năng");
  if (round.closedAt) return fail(409, "Đợt kiểm đã đóng");

  // Người có quyền kiểm mà chưa ở trong đợt thì tự vào đợt khi ghi kết quả đầu tiên.
  let name = a.admin.name;
  for (let i = 2; round.testers.some((t) => t.name === name && t.adminId !== a.admin.id); i++) name = `${a.admin.name} (${i})`;
  const tester = round.testers.find((t) => t.adminId === a.admin.id) ?? (await prisma.testTester.upsert({ where: { roundId_adminId: { roundId, adminId: a.admin.id } }, create: { roundId, adminId: a.admin.id, name }, update: {} }));
  const old = await prisma.testResult.findUnique({ where: { testerId_functionId: { testerId: tester.id, functionId } } });
  const saved = await prisma.testResult.upsert({
    where: { testerId_functionId: { testerId: tester.id, functionId } },
    create: { roundId, functionId, testerId: tester.id, ...v },
    update: { ...v, imported: false, checkedAt: new Date(), ...(old ? { history: withHistory(old, v) } : {}) },
  });

  // Đã báo sửa mà kiểm lại vẫn chưa đạt: trả về cho nhóm phát triển.
  if (saved.verdict === "fail" && fn.devState === "fixed") await prisma.testFunction.update({ where: { id: fn.id }, data: { devState: "open" } });

  let feedback: { id: string; joined: boolean } | null = null;
  if (report && saved.verdict === "fail") {
    const part = (label: string, t: string | null) => (t ? `${label}:\n${t}` : null);
    const body = [part("Thiếu dữ liệu", saved.missingData), part("Thiếu thao tác", saved.missingAction), part("Lỗi", saved.errorText), part("Đề xuất", saved.suggestion), part("Ghi chú", saved.note)].filter(Boolean).join("\n\n");
    // Chỉ gộp vào góp ý do chính phần kiểm thử tạo ra (theo liên kết ở kết quả), không gộp vào góp ý của người dùng bên ngoài.
    const linked = await prisma.testResult.findMany({ where: { functionId, feedbackId: { not: null } }, select: { feedbackId: true } });
    const open = await prisma.feedback.findFirst({ where: { id: { in: linked.map((r) => r.feedbackId!) }, projectId: a.projectId, status: { in: [...OPEN_STATUSES] } }, orderBy: { createdAt: "asc" } });
    if (open) {
      // Vai "user": đây là lời người báo lỗi. AI đọc nó như dữ liệu, không như chỉ thị của quản trị.
      await addMessage(a.project, open, { role: "user", authorName: a.admin.name, body: `${a.admin.name} cũng kiểm chưa đạt (đợt «${round.name}»).${body ? `\n\n${body}` : ""}`.slice(0, 10_000) });
      feedback = { id: open.id, joined: true };
    } else {
      const fb = await createFeedback(
        a.project,
        { id: `admin:${a.admin.id}`, name: a.admin.name, email: a.admin.email, role: "console" },
        { kind: "bug", title: `[${fn.code}] ${fn.name}: kiểm chưa đạt`.slice(0, 200), body: `Đợt kiểm: ${round.name}\n\n${body || "Người kiểm chưa mô tả thêm."}`.slice(0, 20_000), scope: "system", source: TEST_SOURCE, contentRef: functionRef(fn.code), successCriteria: fn.howToCheck?.slice(0, 4000) ?? null },
      );
      feedback = { id: fb.id, joined: false };
    }
    await prisma.testResult.update({ where: { id: saved.id }, data: { feedbackId: feedback.id } });
  }
  return json({ ok: true, id: saved.id, feedback });
});
