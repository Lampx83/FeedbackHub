import { allows } from "@/lib/admin-access";
import { audit, requireAnalysisApi } from "@/lib/analysis-db";
import { reviewCreate } from "@/lib/analysis-schema";
import { fail, json, readBody } from "@/lib/http";
import { loadReviews, openReview, reviewCandidates } from "@/lib/review-db";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const a = await requireAnalysisApi((await params).slug, "view", "processTable");
  if (!a.ok) return a.response;
  const canWrite = allows(a.role, "write") && !a.viaToken;
  const [reviews, people] = await Promise.all([loadReviews(a.projectId), canWrite ? reviewCandidates(a.projectId) : Promise.resolve([])]);
  return json({ reviews, people, me: a.viaToken ? null : a.admin.id, canWrite });
}

/** Mở vòng rà soát: chụp bản hiện tại của các quy trình đã chọn. Việc của người, token (AI) bị từ chối. */
export async function POST(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const a = await requireAnalysisApi(slug, "write", "processTable");
  if (!a.ok) return a.response;
  if (a.viaToken) return fail(403, "Vòng rà soát phải do người mở, không dùng token");
  const b = await readBody(req, reviewCreate);
  if (!b.ok) return b.response;
  const r = await openReview(a.project, a.admin, b.value);
  if (!r.ok) return fail(r.status, r.error);
  await audit(a.admin, slug, "review.open", r.id, { name: b.value.name, processes: b.value.processIds.length, reviewers: b.value.reviewerIds.length });
  return json({ ok: true, id: r.id }, { status: 201 });
}
