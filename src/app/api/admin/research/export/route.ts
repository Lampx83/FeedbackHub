import { requireSuperApi } from "@/lib/admin-access";
import { authSecret } from "@/lib/env";
import { fail, json } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { parseResearch, pseudonym, summarize, toCsv } from "@/lib/research";

export const runtime = "nodejs";

/**
 * Xuất dữ liệu nghiên cứu của một dự án: MỘT DÒNG / GÓP Ý, không tiêu đề, không nội dung, không tên/email — người gửi
 * chỉ còn bí danh HMAC. Loại: người đã từ chối (kể cả góp ý cũ của họ), vai trò bị loại (excludeRoles), góp ý nhập/hệ thống.
 * CHỈ quản trị toàn hub. Query: project (bắt buộc), from, to (ISO), format=csv|json (mặc định csv), all=1 (gồm cả góp ý
 * trước khi bật nghiên cứu — mặc định chỉ góp ý có consentVersion).
 */
export async function GET(req: Request) {
  const a = await requireSuperApi();
  if (!a.ok) return a.response;
  const u = new URL(req.url).searchParams;
  const slug = u.get("project");
  if (!slug) return fail(400, "Thiếu ?project=<slug>");
  const project = await prisma.project.findUnique({ where: { slug } });
  if (!project) return fail(404, "Không có dự án này");
  const cfg = parseResearch(project.research);
  const from = u.get("from") ? new Date(u.get("from")!) : null;
  const to = u.get("to") ? new Date(u.get("to")!) : null;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) return fail(400, "from/to không phải ngày hợp lệ");

  const optedOut = new Set(
    (await prisma.researchOptOut.findMany({ where: { projectId: project.id }, select: { reporterId: true } })).map((o) => o.reporterId),
  );
  const rows = await prisma.feedback.findMany({
    where: {
      projectId: project.id,
      source: { notIn: ["import", "system"] },
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
    },
    orderBy: { createdAt: "asc" },
    include: {
      events: { select: { kind: true, fromStatus: true, toStatus: true, actor: true, detail: true, createdAt: true } },
      messages: { select: { role: true, kind: true, createdAt: true } },
    },
  });
  const all = u.get("all") === "1";
  const secret = authSecret();
  const out = rows
    .filter((f) => !optedOut.has(f.reporterId))
    .filter((f) => !(f.reporterRole && cfg?.excludeRoles.includes(f.reporterRole)))
    .filter((f) => all || (f.research && typeof f.research === "object" && "consentVersion" in (f.research as object)))
    .map(({ events, messages, ...f }) => summarize(f, events, messages, pseudonym(secret, project.id, f.reporterId)));

  if (u.get("format") === "json") return json({ project: slug, n: out.length, excludedOptOut: optedOut.size, rows: out });
  return new Response(toCsv(out), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="research-${slug}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
