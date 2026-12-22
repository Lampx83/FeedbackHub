import { attentionText } from "@/lib/attention";
import { loadAttention } from "@/lib/attention-db";
import { authenticateMachine } from "@/lib/auth-machine";
import { requiresApproval } from "@/lib/approval";
import { json } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

/** Việc nên làm trước (người gửi vừa trả lời, mức gấp, chờ quá lâu). Operator không kèm ?project= thì xem mọi dự án. */
export async function GET(req: Request) {
  const auth = await authenticateMachine(req);
  if (!auth.ok) return auth.response;
  const gated = auth.scope !== "operator" && auth.project && requiresApproval(auth.project);
  const items = await loadAttention({ ...(auth.project ? { projectId: auth.project.id } : {}), ...(gated ? { approvedAt: { not: null } } : {}) });
  const projects = new Map((await prisma.project.findMany({ select: { id: true, slug: true } })).map((p) => [p.id, p.slug]));
  return json({
    total: items.length,
    items: items.slice(0, 50).map(({ projectId, ...i }) => ({ ...i, project: projects.get(projectId), why: attentionText(i) })),
  });
}
