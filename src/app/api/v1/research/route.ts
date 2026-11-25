import { authenticateUser } from "@/lib/auth-user";
import { preflight, withCors } from "@/lib/cors";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { parseResearch, publicResearch } from "@/lib/research";
import { isOptedOut } from "@/lib/research-db";
import { z } from "zod";

export const runtime = "nodejs";
export const OPTIONS = (req: Request) => preflight(req);

/** Tình trạng tham gia nghiên cứu của người đang đăng nhập: dự án có bật không, điều khoản nào, đã từ chối chưa. */
export async function GET(req: Request) {
  const a = await authenticateUser(req);
  if (!a.ok) return a.response;
  const { project } = a;
  const cors = <T extends Response>(r: T) => withCors(req, project.allowedOrigins, r);
  const cfg = parseResearch(project.research);
  if (!cfg || !a.user) return cors(json({ enabled: false }));
  return cors(json({ enabled: true, ...publicResearch(cfg), optedOut: await isOptedOut(project.id, a.user.uid) }));
}

/**
 * Từ chối / tham gia lại (điều 6 của điều khoản nghiên cứu). Có hiệu lực cho góp ý gửi SAU thời điểm này (không phân
 * nhánh nữa) và cho mọi lần xuất dữ liệu sau đó (loại toàn bộ góp ý của người này). Góp ý vẫn được xử lý như thường.
 */
export async function POST(req: Request) {
  const a = await authenticateUser(req);
  if (!a.ok) return a.response;
  const { project } = a;
  const cors = <T extends Response>(r: T) => withCors(req, project.allowedOrigins, r);
  if (!a.user) return cors(fail(403, "Cần đăng nhập"));
  const body = await readBody(req, z.object({ optOut: z.boolean() }));
  if (!body.ok) return cors(body.response);
  const where = { projectId_reporterId: { projectId: project.id, reporterId: a.user.uid } };
  if (body.value.optOut) {
    await prisma.researchOptOut.upsert({ where, create: { projectId: project.id, reporterId: a.user.uid }, update: {} });
  } else {
    await prisma.researchOptOut.deleteMany({ where: { projectId: project.id, reporterId: a.user.uid } });
  }
  return cors(json({ ok: true, optedOut: body.value.optOut }));
}
