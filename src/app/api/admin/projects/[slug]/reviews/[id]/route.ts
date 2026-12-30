import { allows } from "@/lib/admin-access";
import { audit, requireAnalysisApi } from "@/lib/analysis-db";
import { reviewPatch } from "@/lib/analysis-schema";
import { fail, json, readBody } from "@/lib/http";
import { closeReview, loadReview, patchReview, resendReview, reviewCandidates } from "@/lib/review-db";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string; id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "view", "processTable");
  if (!a.ok) return a.response;
  const canWrite = allows(a.role, "write") && !a.viaToken, canComment = allows(a.role, "comment");
  const [r, people] = await Promise.all([loadReview(a.projectId, id, canComment && !a.viaToken ? a.admin.id : null), canWrite ? reviewCandidates(a.projectId) : Promise.resolve([])]);
  return r ? json({ review: r, people, canWrite, canComment }) : fail(404, "Không tìm thấy vòng rà soát");
}

/** Sửa tên/hạn, thêm hoặc rút người rà soát, gửi lại bản đã sửa, chốt vòng. Token (AI) bị từ chối. */
export async function PATCH(req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  const a = await requireAnalysisApi(slug, "write", "processTable");
  if (!a.ok) return a.response;
  if (a.viaToken) return fail(403, "Vòng rà soát phải do người điều hành, không dùng token");
  const b = await readBody(req, reviewPatch);
  if (!b.ok) return b.response;
  const { resend, close, ...v } = b.value;
  if (resend) {
    const r = await resendReview(a.project, a.admin, id);
    if (!r.ok) return fail(r.status, r.error);
    await audit(a.admin, slug, "review.resend", id, { changed: r.changed, added: r.added, dropped: r.dropped });
    return json(r);
  }
  if (close) {
    const r = await closeReview(a.projectId, a.admin, id);
    if (!r.ok) return fail(r.status, r.error);
    await audit(a.admin, slug, "review.close", id, { approved: r.approved, rest: r.rest });
    return json(r);
  }
  const r = await patchReview(a.project, a.admin, id, v);
  if (!r.ok) return fail(r.status, r.error);
  if (v.addReviewer || v.removeReviewer) await audit(a.admin, slug, v.addReviewer ? "review.add_reviewer" : "review.remove_reviewer", id, { who: r.who ?? "" });
  return json({ ok: true });
}
