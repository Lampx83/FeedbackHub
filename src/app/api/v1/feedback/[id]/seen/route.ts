import { authenticateUser } from "@/lib/auth-user";
import { preflight, withCors } from "@/lib/cors";
import { canSeeFeedback } from "@/lib/feedback";
import { fail, json } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate";
import { parseResearch } from "@/lib/research";
import { researchEvent } from "@/lib/research-db";

export const runtime = "nodejs";
export const OPTIONS = (req: Request) => preflight(req);

/**
 * Người gửi MỞ XEM luồng trao đổi của góp ý (widget gọi khi hiện chi tiết). Ghi sự kiện `exposure` — bằng chứng người
 * gửi đã thực sự thấy câu trả lời/giải thích của AI, không chỉ là máy đã gửi. Chỉ ghi khi dự án bật nghiên cứu, chỉ cho
 * chính người gửi, và không ghi lặp khi trạng thái và tin nhắn mới nhất chưa đổi. Không bao giờ trả lỗi làm phiền widget.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await authenticateUser(req);
  if (!a.ok) return a.response;
  const { project } = a;
  const cors = <T extends Response>(r: T) => withCors(req, project.allowedOrigins, r);
  if (!a.user) return cors(fail(403, "Cần đăng nhập"));
  if (!parseResearch(project.research)) return cors(json({ ok: true, recorded: false }));
  const { id } = await params;
  const fb = await prisma.feedback.findUnique({ where: { id } });
  if (!fb || fb.projectId !== project.id || !canSeeFeedback(fb, project, a.user)) return cors(fail(404, "Không tìm thấy góp ý"));
  if (fb.reporterId !== a.user.uid) return cors(json({ ok: true, recorded: false })); // quản trị viên xem không tính
  if (!rateLimit(`seen:${fb.id}`, 30, 10 * 60_000)) return cors(json({ ok: true, recorded: false }));
  const lastMsg = await prisma.message.findFirst({ where: { feedbackId: id }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const prev = await prisma.event.findFirst({ where: { feedbackId: id, kind: "exposure" }, orderBy: { createdAt: "desc" }, select: { detail: true } });
  const p = (prev?.detail ?? null) as { status?: string; lastMessageId?: string | null } | null;
  if (p && p.status === fb.status && p.lastMessageId === (lastMsg?.id ?? null)) return cors(json({ ok: true, recorded: false }));
  await researchEvent(id, "exposure", "human", { status: fb.status, lastMessageId: lastMsg?.id ?? null });
  return cors(json({ ok: true, recorded: true }));
}
