import { requireAnalysisApi } from "@/lib/analysis-db";
import { decisionPost } from "@/lib/analysis-schema";
import { fail, json, readBody } from "@/lib/http";
import { decide } from "@/lib/review-db";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string; id: string }> };

/** Đồng ý hoặc trả lại. Phán quyết của chính người rà soát: chỉ ghi cho mình, token (AI) bị từ chối. */
export async function POST(req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "comment", "processTable");
  if (!a.ok) return a.response;
  if (a.viaToken) return fail(403, "Đồng ý hay trả lại phải do người rà soát, không dùng token");
  const b = await readBody(req, decisionPost);
  if (!b.ok) return b.response;
  const r = await decide(a.project, a.admin, id, b.value);
  return r.ok ? json({ ok: true }) : fail(r.status, r.error);
}
