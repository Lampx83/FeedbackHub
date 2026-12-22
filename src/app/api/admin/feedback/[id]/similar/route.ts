import { requireProjectIdApi } from "@/lib/admin-access";
import { fail, json } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { findSimilar } from "@/lib/similar-db";

export const runtime = "nodejs";

/** Góp ý tương tự trong cùng dự án: để trả lời một lần, hoặc dùng lại câu trả lời cũ. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const fb = await prisma.feedback.findUnique({ where: { id: (await params).id } });
  if (!fb) return fail(404, "Không tìm thấy góp ý");
  const a = await requireProjectIdApi(fb.projectId, "view", "Không tìm thấy góp ý");
  if (!a.ok) return a.response;
  return json({ items: await findSimilar(fb) });
}
