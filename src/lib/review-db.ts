/** Đọc và ghi vòng rà soát quy trình. Mọi truy vấn ràng theo `projectId` (quy tắc bất biến số 3). */
import { Prisma } from "@prisma/client";
import type { Project } from "@prisma/client";
import { prisma } from "./prisma";
import { pushToPeople } from "./push";
import { contentDiff, currentDecisions, itemState, needsGeneral, processApproved, processContent, sameContent, stepContent, type Content, type ItemState } from "./review";

type Tx = Prisma.TransactionClient;
/** Client dùng chung có phần mở rộng nên kiểu khác client trong giao dịch; các truy vấn ở đây giống nhau. */
const db0 = prisma as unknown as Tx;
type By = { id: string; name: string };
type Result<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const no = (status: number, error: string) => ({ ok: false, status, error }) as const;

/** Mỗi lúc chỉ một người ghi vào vòng rà soát của dự án: quyết định, gửi lại và chốt không chen ngang nhau. */
const locked = <T>(projectId: string, fn: (tx: Tx) => Promise<T>) =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`review:${projectId}`}))`;
    return fn(tx as unknown as Tx);
  }, { timeout: 30_000, maxWait: 10_000 });

/** Người có thể mời rà soát: tài khoản còn hoạt động, có quyền trao đổi trở lên ở dự án. */
const canReview = (projectId: string): Prisma.AdminUserWhereInput => ({ disabled: false, OR: [{ superAdmin: true }, { memberships: { some: { projectId, role: { in: ["manager", "analyst", "tester", "reviewer"] } } } }] });
export const reviewCandidates = (projectId: string) => prisma.adminUser.findMany({ where: canReview(projectId), orderBy: { name: "asc" }, select: { id: true, name: true } });

const json = (c: Content) => c as Prisma.InputJsonObject;
const asContent = (v: Prisma.JsonValue) => v as Content;

const liveSelect = { steps: { where: { archivedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] } } satisfies Prisma.BizProcessInclude;
type Live = Prisma.BizProcessGetPayload<{ include: typeof liveSelect }>;
type Wanted = { stepId: string | null; content: Content; position: number };

/** Các mục phải rà soát của một quy trình theo bảng hiện tại. Quy trình đã lưu trữ thì không còn mục nào. */
function wantedItems(p: Live): Wanted[] {
  if (p.archivedAt) return [];
  const general = processContent(p);
  return [
    ...(needsGeneral(general, p.steps.length) ? [{ stepId: null, content: general, position: 0 }] : []),
    ...p.steps.map((s, i) => ({ stepId: s.id, content: stepContent(s), position: i + 1 })),
  ];
}

type StoredItem = { id: string; stepId: string | null; content: Prisma.JsonValue; droppedAt: Date | null };
/** So bản đã chốt với bảng hiện tại: mục nào đổi, thêm, bỏ. */
function drift<I extends StoredItem>(items: I[], p: Live) {
  const wanted = wantedItems(p);
  const pairs = wanted.map((w) => ({ w, item: items.find((i) => i.stepId === w.stepId) }));
  return {
    pairs,
    changed: pairs.filter(({ w, item }) => item && (item.droppedAt || !sameContent(asContent(item.content), w.content))),
    added: wanted.filter((w) => !items.some((i) => i.stepId === w.stepId)),
    dropped: items.filter((i) => !i.droppedAt && !wanted.some((w) => w.stepId === i.stepId)),
  };
}

/** Số điểm cần xác nhận chưa trả lời: theo bước, và ở phần chung của quy trình. */
async function openQuestions(db: Tx, processIds: string[]) {
  const rows = await db.bizNote.findMany({ where: { processId: { in: processIds }, kind: "question", answeredAt: null }, select: { processId: true, stepId: true } });
  const n = new Map<string, number>();
  for (const r of rows) { const k = r.stepId ?? r.processId; n.set(k, (n.get(k) ?? 0) + 1); }
  return (processId: string, stepId: string | null) => n.get(stepId ?? processId) ?? 0;
}

const decisions = { orderBy: { createdAt: "asc" } } as const;
type Entry = { processId: string; approved: boolean | null; items: { id: string; stepId: string | null; version: number; droppedAt: Date | null; finalState: string | null; decisions: { reviewerId: string; version: number; verdict: string; createdAt: Date }[] }[] };
type Reviewer = { id: string; adminId: string; name: string; removedAt: Date | null };

/** Tình trạng từng mục còn trong vòng. Vòng đã chốt thì dùng đúng tình trạng lúc chốt. */
function statesOf(entry: Entry, reviewers: Reviewer[], asked: (p: string, s: string | null) => number) {
  const active = reviewers.filter((r) => !r.removedAt).map((r) => r.id);
  return entry.items.filter((i) => !i.droppedAt).map((i) => ({ item: i, state: (i.finalState as ItemState | null) ?? itemState(i, active, asked(entry.processId, i.stepId)) }));
}

const tally = (xs: { state: ItemState }[]) => {
  const out: Record<ItemState, number> = { agreed: 0, returned: 0, question: 0, pending: 0 };
  for (const x of xs) out[x.state]++;
  return out;
};

const lightInclude = {
  reviewers: { orderBy: { name: "asc" } },
  processes: { orderBy: { position: "asc" }, include: { items: { orderBy: { position: "asc" }, select: { id: true, stepId: true, version: true, droppedAt: true, finalState: true, decisions } } } },
} satisfies Prisma.BizReviewInclude;
type Light = Prisma.BizReviewGetPayload<{ include: typeof lightInclude }>;

function summarize(r: Light, asked: (p: string, s: string | null) => number) {
  const all = r.processes.flatMap((e) => statesOf(e, r.reviewers, asked));
  return {
    id: r.id, name: r.name, note: r.note, dueAt: r.dueAt, openedBy: r.openedBy, createdAt: r.createdAt, closedAt: r.closedAt, closedBy: r.closedBy,
    count: tally(all),
    total: all.length,
    processes: r.processes.length,
    approved: r.processes.filter((p) => p.approved).length,
    reviewers: r.reviewers.map((x) => ({ id: x.id, adminId: x.adminId, name: x.name, removedAt: x.removedAt, done: all.filter(({ item }) => currentDecisions(item.version, item.decisions).has(x.id)).length })),
  };
}

export async function loadReviews(projectId: string) {
  const rs = await prisma.bizReview.findMany({ where: { projectId }, orderBy: { createdAt: "desc" }, take: 100, include: lightInclude });
  const asked = await openQuestions(db0, [...new Set(rs.filter((r) => !r.closedAt).flatMap((r) => r.processes.map((p) => p.processId)))]);
  return rs.map((r) => summarize(r, asked)).sort((a, b) => Number(!!a.closedAt) - Number(!!b.closedAt));
}
export type ReviewSummary = Awaited<ReturnType<typeof loadReviews>>[number];

export async function loadReview(projectId: string, id: string, adminId: string | null) {
  const r = await prisma.bizReview.findFirst({
    where: { id, projectId },
    include: { reviewers: { orderBy: { name: "asc" } }, processes: { orderBy: { position: "asc" }, include: { process: { include: liveSelect }, items: { orderBy: { position: "asc" }, include: { decisions } } } } },
  });
  if (!r) return null;
  const pids = r.processes.map((p) => p.processId);
  const [asked, notes] = await Promise.all([openQuestions(db0, pids), prisma.bizNote.findMany({ where: { processId: { in: pids } }, orderBy: { createdAt: "asc" } })]);
  const me = r.reviewers.find((x) => x.adminId === adminId && !x.removedAt);
  const nameOf = new Map(r.reviewers.map((x) => [x.id, x.name]));
  return {
    ...summarize(r, asked),
    myReviewerId: me?.id ?? null,
    entries: r.processes.map((e) => {
      const d = r.closedAt ? null : drift(e.items, e.process);
      const changed = new Set(d?.changed.map((c) => c.item!.id)), gone = new Set(d?.dropped.map((i) => i.id));
      const states = new Map(statesOf(e, r.reviewers, asked).map((s) => [s.item.id, s.state]));
      return {
        id: e.id, processId: e.processId, code: e.code, name: e.name, approved: e.approved,
        /** Điểm cần xác nhận ở phần chung: còn thì quy trình chưa duyệt được dù mọi bước đã đồng ý. */
        askedGeneral: r.closedAt ? 0 : asked(e.processId, null),
        /** Bước thêm trên bảng sau khi chốt, chưa nằm trong vòng. */
        added: d?.added.length ?? 0,
        notes: notes.filter((n) => n.processId === e.processId && !n.stepId),
        items: e.items.filter((i) => !i.droppedAt).map((i) => {
          const cur = currentDecisions(i.version, i.decisions);
          return {
            id: i.id, stepId: i.stepId, version: i.version, content: asContent(i.content), state: states.get(i.id)!,
            asked: r.closedAt ? 0 : asked(e.processId, i.stepId),
            /** Khác gì so với bản trước mà người rà soát đã xem. */
            diff: i.prev ? contentDiff(asContent(i.prev), asContent(i.content)) : null,
            /** Bảng đang được sửa tiếp, chưa gửi lại. */
            editing: changed.has(i.id) ? "changed" : gone.has(i.id) ? "dropped" : null,
            mine: me ? (cur.get(me.id)?.verdict ?? null) : null,
            decisions: i.decisions.map((x) => ({ id: x.id, name: nameOf.get(x.reviewerId) ?? "", version: x.version, verdict: x.verdict, reason: x.reason, createdAt: x.createdAt, current: cur.get(x.reviewerId)?.id === x.id })),
            notes: i.stepId ? notes.filter((n) => n.stepId === i.stepId) : [],
          };
        }),
      };
    }),
  };
}
export type ReviewView = NonNullable<Awaited<ReturnType<typeof loadReview>>>;

const linkTo = (slug: string, id: string) => `/process?project=${encodeURIComponent(slug)}&tab=review&review=${id}`;
type P = Pick<Project, "id" | "slug" | "name">;
const dayEnd = (d: string | null | undefined) => (d ? new Date(`${d}T23:59:59+07:00`) : null);

export async function openReview(project: P, by: By, v: { name: string; note?: string | null; dueAt?: string | null; processIds: string[]; reviewerIds: string[] }): Promise<Result<{ id: string }>> {
  const processIds = [...new Set(v.processIds)], reviewerIds = [...new Set(v.reviewerIds)];
  const r = await locked(project.id, async (tx): Promise<Result<{ id: string }>> => {
    const ps = await tx.bizProcess.findMany({ where: { id: { in: processIds }, projectId: project.id, archivedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], include: liveSelect });
    if (ps.length !== processIds.length) return no(404, "Có quy trình không còn trên bảng. Tải lại rồi chọn lại.");
    const people = await tx.adminUser.findMany({ where: { id: { in: reviewerIds }, ...canReview(project.id) }, select: { id: true, name: true } });
    if (people.length !== reviewerIds.length) return no(400, "Có người chưa được quyền rà soát ở dự án này");
    const busy = await tx.bizReviewProcess.findMany({ where: { processId: { in: processIds }, review: { closedAt: null } }, select: { code: true, review: { select: { name: true } } } });
    if (busy.length) return no(409, `Quy trình ${busy.map((b) => b.code).join(", ")} đang nằm trong vòng «${busy[0].review.name}». Chốt vòng đó trước.`);
    const review = await tx.bizReview.create({
      data: {
        projectId: project.id, name: v.name, note: v.note ?? null, dueAt: dayEnd(v.dueAt), openedBy: by.name, openedById: by.id,
        reviewers: { create: people.map((p) => ({ adminId: p.id, name: p.name })) },
        processes: { create: ps.map((p, i) => ({ processId: p.id, code: p.code, name: p.name, position: i })) },
      },
      include: { processes: { select: { id: true, processId: true } } },
    });
    const entryOf = new Map(review.processes.map((e) => [e.processId, e.id]));
    await tx.bizReviewItem.createMany({ data: ps.flatMap((p) => wantedItems(p).map((w) => ({ entryId: entryOf.get(p.id)!, stepId: w.stepId, content: json(w.content), position: w.position }))) });
    return { ok: true, id: review.id };
  });
  if (r.ok) void pushToPeople(project, reviewerIds.filter((x) => x !== by.id), { title: "📋 Mời rà soát quy trình", body: `${by.name} mời rà soát «${v.name}» (${processIds.length} quy trình)`, path: linkTo(project.slug, r.id), tag: `review-${r.id}` }).catch(() => {});
  return r;
}

/** Chụp bản mới của các mục đã sửa trên bảng. Mục không đổi giữ nguyên quyết định; mục đổi thì mọi người xem lại. */
export async function resendReview(project: P, by: By, id: string): Promise<Result<{ changed: number; added: number; dropped: number }>> {
  let tell: string[] = [], name = "";
  const r = await locked(project.id, async (tx): Promise<Result<{ changed: number; added: number; dropped: number }>> => {
    const review = await tx.bizReview.findFirst({ where: { id, projectId: project.id }, include: { reviewers: true, processes: { include: { items: true, process: { include: liveSelect } } } } });
    if (!review) return no(404, "Không tìm thấy vòng rà soát");
    if (review.closedAt) return no(409, "Vòng này đã chốt");
    const n = { changed: 0, added: 0, dropped: 0 };
    const now = new Date();
    for (const e of review.processes) {
      const d = drift(e.items, e.process);
      for (const { w, item } of d.pairs) {
        if (!item) await tx.bizReviewItem.create({ data: { entryId: e.id, stepId: w.stepId, content: json(w.content), position: w.position } });
        else if (!sameContent(asContent(item.content), w.content)) await tx.bizReviewItem.update({ where: { id: item.id }, data: { content: json(w.content), prev: item.content as Prisma.InputJsonValue, version: item.version + 1, position: w.position, droppedAt: null } });
        else if (item.position !== w.position || item.droppedAt) await tx.bizReviewItem.update({ where: { id: item.id }, data: { position: w.position, droppedAt: null } });
      }
      if (d.dropped.length) await tx.bizReviewItem.updateMany({ where: { id: { in: d.dropped.map((i) => i.id) } }, data: { droppedAt: now } });
      if (!e.process.archivedAt && (e.code !== e.process.code || e.name !== e.process.name)) await tx.bizReviewProcess.update({ where: { id: e.id }, data: { code: e.process.code, name: e.process.name } });
      n.changed += d.changed.length; n.added += d.added.length; n.dropped += d.dropped.length;
    }
    if (!n.changed && !n.added && !n.dropped) return no(409, "Bảng chưa có gì khác bản đang rà soát");
    tell = review.reviewers.filter((x) => !x.removedAt && x.adminId !== by.id).map((x) => x.adminId);
    name = review.name;
    return { ok: true, ...n };
  });
  if (r.ok && r.changed + r.added) void pushToPeople(project, tell, { title: "📋 Có bản sửa cần xem lại", body: `«${name}»: ${r.changed + r.added} mục vừa được cập nhật`, path: linkTo(project.slug, id), tag: `review-${id}` }).catch(() => {});
  return r;
}

/** Ghi quyết định của chính người này cho một hay nhiều mục. Được ăn cả ngã về không: một mục vừa đổi bản thì không ghi mục nào. */
export async function decide(project: P, by: By, id: string, v: { items: { id: string; version: number }[]; verdict: "agree" | "return"; reason?: string | null }): Promise<Result> {
  let finished: { opener: string | null; name: string; returned: number } | null = null;
  const r = await locked(project.id, async (tx): Promise<Result> => {
    const review = await tx.bizReview.findFirst({ where: { id, projectId: project.id }, include: lightInclude });
    if (!review) return no(404, "Không tìm thấy vòng rà soát");
    if (review.closedAt) return no(409, "Vòng này đã chốt");
    const me = review.reviewers.find((x) => x.adminId === by.id && !x.removedAt);
    if (!me) return no(403, "Bạn không nằm trong danh sách rà soát của vòng này");
    const all = new Map(review.processes.flatMap((e) => e.items.filter((i) => !i.droppedAt).map((i) => [i.id, { i, processId: e.processId }] as const)));
    const asked = await openQuestions(tx, review.processes.map((e) => e.processId));
    const rows: Prisma.BizReviewDecisionCreateManyInput[] = [];
    for (const { id: itemId, version } of new Map(v.items.map((x) => [x.id, x])).values()) {
      const x = all.get(itemId);
      if (!x) return no(404, "Có mục không còn trong vòng rà soát. Tải lại rồi xem lại.");
      if (x.i.version !== version) return no(409, "Nội dung vừa được cập nhật. Tải lại rồi xem lại trước khi quyết định.");
      if (v.verdict === "agree" && asked(x.processId, x.i.stepId)) return no(409, "Còn điểm cần xác nhận chưa trả lời nên chưa đồng ý được");
      const cur = currentDecisions(version, x.i.decisions).get(me.id);
      if (cur?.verdict === v.verdict && (v.verdict === "agree" || (cur as { reason?: string | null }).reason === v.reason)) continue;
      rows.push({ itemId, reviewerId: me.id, version, verdict: v.verdict, reason: v.reason ?? null });
    }
    if (!rows.length) return { ok: true };
    const now = new Set(rows.map((x) => x.itemId));
    const had = (i: { id: string; version: number; decisions: Entry["items"][number]["decisions"] }) => currentDecisions(i.version, i.decisions).get(me.id)?.verdict;
    const items = [...all.values()].map((x) => x.i);
    await tx.bizReviewDecision.createMany({ data: rows });
    if (items.some((i) => !had(i)) && items.every((i) => now.has(i.id) || had(i))) finished = { opener: review.openedById, name: review.name, returned: items.filter((i) => (now.has(i.id) ? v.verdict : had(i)) === "return").length };
    return { ok: true };
  });
  const f = finished as { opener: string | null; name: string; returned: number } | null;
  if (r.ok && f?.opener && f.opener !== by.id) void pushToPeople(project, [f.opener], { title: "✅ Đã rà soát xong", body: `${by.name} đã xem hết «${f.name}»${f.returned ? `, trả lại ${f.returned} mục` : ", đồng ý tất cả"}`, path: linkTo(project.slug, id), tag: `review-${id}-${by.id}` }).catch(() => {});
  return r;
}

/** Chốt vòng: ghi tình trạng cuối của từng mục, quy trình nào đủ đồng ý thì được duyệt. */
export async function closeReview(projectId: string, by: By, id: string): Promise<Result<{ approved: string[]; rest: string[] }>> {
  return locked(projectId, async (tx) => {
    const review = await tx.bizReview.findFirst({ where: { id, projectId }, include: lightInclude });
    if (!review) return no(404, "Không tìm thấy vòng rà soát");
    if (review.closedAt) return no(409, "Vòng này đã chốt");
    const asked = await openQuestions(tx, review.processes.map((e) => e.processId));
    const byState: Record<string, string[]> = {};
    const out = { approved: [] as string[], rest: [] as string[] };
    for (const e of review.processes) {
      const st = statesOf(e, review.reviewers, asked);
      for (const s of st) (byState[s.state] ??= []).push(s.item.id);
      const approved = processApproved(st.map((s) => s.state), asked(e.processId, null));
      out[approved ? "approved" : "rest"].push(e.code);
      await tx.bizReviewProcess.update({ where: { id: e.id }, data: { approved } });
    }
    for (const [state, ids] of Object.entries(byState)) await tx.bizReviewItem.updateMany({ where: { id: { in: ids } }, data: { finalState: state } });
    await tx.bizReview.update({ where: { id }, data: { closedAt: new Date(), closedBy: by.name } });
    return { ok: true, ...out };
  });
}

export async function patchReview(project: P, by: By, id: string, v: { name?: string; note?: string | null; dueAt?: string | null; addReviewer?: string; removeReviewer?: string }): Promise<Result<{ who?: string }>> {
  let added = "", name = "";
  const r = await locked(project.id, async (tx): Promise<Result<{ who?: string }>> => {
    const review = await tx.bizReview.findFirst({ where: { id, projectId: project.id }, include: { reviewers: true } });
    if (!review) return no(404, "Không tìm thấy vòng rà soát");
    if (review.closedAt) return no(409, "Vòng này đã chốt");
    name = v.name ?? review.name;
    await tx.bizReview.update({ where: { id }, data: { ...(v.name ? { name: v.name } : {}), ...(v.note !== undefined ? { note: v.note } : {}), ...(v.dueAt !== undefined ? { dueAt: dayEnd(v.dueAt) } : {}) } });
    if (v.addReviewer) {
      const who = await tx.adminUser.findFirst({ where: { id: v.addReviewer, ...canReview(project.id) }, select: { id: true, name: true } });
      if (!who) return no(400, "Người này chưa có quyền rà soát ở dự án");
      const old = review.reviewers.find((x) => x.adminId === who.id);
      if (old && !old.removedAt) return no(409, `${who.name} đã ở trong vòng này`);
      if (old) await tx.bizReviewer.update({ where: { id: old.id }, data: { removedAt: null } });
      else await tx.bizReviewer.create({ data: { reviewId: id, adminId: who.id, name: who.name } });
      added = who.id;
      return { ok: true, who: who.name };
    }
    if (v.removeReviewer) {
      const active = review.reviewers.filter((x) => !x.removedAt), old = active.find((x) => x.id === v.removeReviewer);
      if (!old) return no(404, "Không tìm thấy người rà soát");
      if (active.length === 1) return no(409, "Vòng phải còn ít nhất một người rà soát");
      await tx.bizReviewer.update({ where: { id: old.id }, data: { removedAt: new Date() } });
      return { ok: true, who: old.name };
    }
    return { ok: true };
  });
  if (r.ok && added && added !== by.id) void pushToPeople(project, [added], { title: "📋 Mời rà soát quy trình", body: `${by.name} mời rà soát «${name}»`, path: linkTo(project.slug, id), tag: `review-${id}` }).catch(() => {});
  return r;
}

/** Nhãn rà soát ở từng quy trình trên bảng: đang rà soát, đã duyệt, đã sửa sau khi duyệt, hay chưa được duyệt. */
export async function reviewBadges(projectId: string) {
  const entries = await prisma.bizReviewProcess.findMany({
    where: { review: { projectId }, process: { archivedAt: null } },
    select: { id: true, processId: true, approved: true, review: { select: { id: true, name: true, createdAt: true, closedAt: true } } },
  });
  const pick = new Map<string, (typeof entries)[number]>();
  const at = (e: (typeof entries)[number]) => e.review.closedAt?.getTime() ?? Infinity;
  for (const e of entries) { const old = pick.get(e.processId); if (!old || at(e) > at(old)) pick.set(e.processId, e); }
  const approved = [...pick.values()].filter((e) => e.approved);
  const [items, live] = approved.length
    ? await Promise.all([
        prisma.bizReviewItem.findMany({ where: { entryId: { in: approved.map((e) => e.id) }, droppedAt: null }, select: { id: true, entryId: true, stepId: true, content: true, droppedAt: true } }),
        prisma.bizProcess.findMany({ where: { id: { in: approved.map((e) => e.processId) } }, include: liveSelect }),
      ])
    : [[], []];
  const out: Record<string, { reviewId: string; name: string; at: Date | null; state: "open" | "approved" | "changed" | "rejected" }> = {};
  for (const e of pick.values()) {
    let state: "open" | "approved" | "changed" | "rejected" = !e.review.closedAt ? "open" : e.approved ? "approved" : "rejected";
    if (state === "approved") {
      const d = drift(items.filter((i) => i.entryId === e.id), live.find((p) => p.id === e.processId)!);
      if (d.changed.length || d.added.length || d.dropped.length) state = "changed";
    }
    out[e.processId] = { reviewId: e.review.id, name: e.review.name, at: e.review.closedAt, state };
  }
  return out;
}

/** Cho trang Tổng quan: việc rà soát đang chờ chính người này, và các mục bị trả lại đang chờ BA. */
export async function reviewCounts(projectId: string, adminId: string) {
  const rs = await prisma.bizReview.findMany({ where: { projectId, closedAt: null }, include: lightInclude });
  if (!rs.length) return { reviewMine: 0, reviewReturned: 0 };
  const asked = await openQuestions(db0, rs.flatMap((r) => r.processes.map((p) => p.processId)));
  let reviewMine = 0, reviewReturned = 0;
  for (const r of rs) {
    const me = r.reviewers.find((x) => x.adminId === adminId && !x.removedAt);
    for (const e of r.processes) for (const { item, state } of statesOf(e, r.reviewers, asked)) {
      if (state === "returned") reviewReturned++;
      if (me && !asked(e.processId, item.stepId) && !currentDecisions(item.version, item.decisions).has(me.id)) reviewMine++;
    }
  }
  return { reviewMine, reviewReturned };
}
