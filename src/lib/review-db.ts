/** Đọc và ghi vòng rà soát quy trình. Mọi truy vấn ràng theo `projectId` (quy tắc bất biến số 3). */
import { Prisma } from "@prisma/client";
import type { Project } from "@prisma/client";
import { prisma } from "./prisma";
import { pushToPeople } from "./push";
import { baseline, contentDiff, currentDecisions, itemState, processApproved, processContent, sameContent, stepContent, type Content, type ItemState, type Past } from "./review";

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

function groupBy<T>(xs: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of xs) { const k = key(x), g = out.get(k); if (g) g.push(x); else out.set(k, [x]); }
  return out;
}

const json = (c: Content) => c as Prisma.InputJsonObject;
const asContent = (v: Prisma.JsonValue) => v as Content;

const liveSelect = { steps: { where: { archivedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] } } satisfies Prisma.BizProcessInclude;
type Live = Prisma.BizProcessGetPayload<{ include: typeof liveSelect }>;
type Wanted = { stepId: string | null; content: Content; position: number };

/** Các mục phải rà soát của một quy trình theo bảng hiện tại. Quy trình đã lưu trữ thì không còn mục nào. */
function wantedItems(p: Live): Wanted[] {
  if (p.archivedAt) return [];
  return [
    { stepId: null, content: processContent(p, p.steps), position: 0 },
    ...p.steps.map((s, i) => ({ stepId: s.id, content: stepContent(s), position: i + 1 })),
  ];
}

type StoredItem = { id: string; stepId: string | null; content: Prisma.JsonValue; droppedAt: Date | null };
/** So bản đã chốt với bảng hiện tại: mục nào đổi, thêm, bỏ. */
function drift<I extends StoredItem>(items: I[], p: Live) {
  const wanted = wantedItems(p);
  const byStep = new Map(items.map((i) => [i.stepId, i])), keep = new Set(wanted.map((w) => w.stepId));
  const pairs = wanted.map((w) => ({ w, item: byStep.get(w.stepId) }));
  return {
    pairs,
    changed: pairs.filter(({ w, item }) => item && (item.droppedAt || !sameContent(asContent(item.content), w.content))),
    added: wanted.filter((w) => !byStep.has(w.stepId)),
    dropped: items.filter((i) => !i.droppedAt && !keep.has(i.stepId)),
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

/** Tình trạng từng mục, kể cả bước BA đề nghị bỏ. Vòng đã chốt thì dùng đúng tình trạng lúc chốt. */
function statesOf(entry: Entry, reviewers: Reviewer[], asked: (p: string, s: string | null) => number) {
  const active = reviewers.filter((r) => !r.removedAt).map((r) => r.id);
  return entry.items.map((i) => ({ item: i, state: (i.finalState as ItemState | null) ?? itemState(i, active, asked(entry.processId, i.stepId)) }));
}

const tally = (xs: { state: ItemState }[]) => {
  const out: Record<ItemState, number> = { agreed: 0, returned: 0, question: 0, pending: 0 };
  for (const x of xs) out[x.state]++;
  return out;
};

/** Không đọc nội dung và lý do: các chỗ chỉ cần đếm. */
const lightInclude = {
  reviewers: { orderBy: { name: "asc" } },
  processes: { orderBy: { position: "asc" }, include: { process: { select: { archivedAt: true } }, items: { orderBy: { position: "asc" }, select: { id: true, stepId: true, version: true, droppedAt: true, finalState: true, decisions: { ...decisions, select: { reviewerId: true, version: true, verdict: true, createdAt: true } } } } } },
} satisfies Prisma.BizReviewInclude;
type Light = Prisma.BizReviewGetPayload<{ include: typeof lightInclude }>;

type Head = Pick<Light, "id" | "name" | "note" | "dueAt" | "openedBy" | "createdAt" | "closedAt" | "closedBy" | "reviewers"> & { processes: { approved: boolean | null }[] };
type Counted = { count: Record<ItemState, number>; of: Map<string, { done: number; returned: number }> };

function head(r: Head, c: Counted, active: ReadonlySet<string>) {
  return {
    id: r.id, name: r.name, note: r.note, dueAt: r.dueAt, openedBy: r.openedBy, createdAt: r.createdAt, closedAt: r.closedAt, closedBy: r.closedBy,
    count: c.count,
    total: Object.values(c.count).reduce((x, y) => x + y, 0),
    processes: r.processes.length,
    approved: r.processes.filter((p) => p.approved).length,
    reviewers: r.reviewers.map((x) => ({
      id: x.id, adminId: x.adminId, name: x.name, removedAt: x.removedAt, done: c.of.get(x.id)?.done ?? 0, returned: c.of.get(x.id)?.returned ?? 0,
      /** Bị khoá, xoá hoặc hạ quyền: vòng sẽ kẹt cho tới khi BA rút người này. */
      noAccess: !r.closedAt && !x.removedAt && !active.has(x.adminId),
    })),
  };
}

function countOpen(processes: Entry[], reviewers: Reviewer[], asked: (p: string, s: string | null) => number): Counted {
  const all = processes.flatMap((e) => statesOf(e, reviewers, asked));
  const of = new Map(reviewers.map((x) => [x.id, { done: 0, returned: 0 }]));
  for (const { item } of all) for (const [who, d] of currentDecisions(item.version, item.decisions)) {
    const n = of.get(who);
    if (n) { n.done++; if (d.verdict === "return") n.returned++; }
  }
  return { count: tally(all), of };
}

const whoCan = async (projectId: string, adminIds: string[]) =>
  new Set(adminIds.length ? (await prisma.adminUser.findMany({ where: { id: { in: [...new Set(adminIds)] }, ...canReview(projectId) }, select: { id: true } })).map((x) => x.id) : []);

export async function loadReviews(projectId: string) {
  const [open, closed, states] = await Promise.all([
    prisma.bizReview.findMany({ where: { projectId, closedAt: null }, orderBy: { createdAt: "desc" }, include: lightInclude }),
    prisma.bizReview.findMany({ where: { projectId, closedAt: { not: null } }, orderBy: { closedAt: "desc" }, take: 100, include: { reviewers: { orderBy: { name: "asc" } }, processes: { select: { id: true, approved: true } } } }),
    prisma.bizReviewItem.groupBy({ by: ["entryId", "finalState"], where: { finalState: { not: null }, entry: { review: { projectId } } }, _count: { _all: true } }),
  ]);
  const [asked, active] = await Promise.all([openQuestions(db0, open.flatMap((r) => r.processes.map((p) => p.processId))), whoCan(projectId, open.flatMap((r) => r.reviewers.map((x) => x.adminId)))]);
  const reviewOf = new Map(closed.flatMap((r) => r.processes.map((p) => [p.id, r.id] as const)));
  const done = new Map(closed.map((r) => [r.id, tally([])]));
  for (const s of states) { const c = done.get(reviewOf.get(s.entryId) ?? ""); if (c) c[s.finalState as ItemState] += s._count._all; }
  return [...open.map((r) => head(r, countOpen(r.processes, r.reviewers, asked), active)), ...closed.map((r) => head(r, { count: done.get(r.id)!, of: new Map() }, active))];
}
export type ReviewSummary = Awaited<ReturnType<typeof loadReviews>>[number];

/** `adminId` = người đang xem nếu họ được quyền quyết định; null = chỉ xem. */
export async function loadReview(projectId: string, id: string, adminId: string | null) {
  const r = await prisma.bizReview.findFirst({
    where: { id, projectId },
    include: { reviewers: { orderBy: { name: "asc" } }, processes: { orderBy: { position: "asc" }, include: { process: { include: liveSelect }, items: { orderBy: { position: "asc" }, include: { decisions } } } } },
  });
  if (!r) return null;
  const pids = r.processes.map((p) => p.processId);
  const [asked, active, notes] = await Promise.all([openQuestions(db0, pids), whoCan(projectId, r.reviewers.map((x) => x.adminId)), prisma.bizNote.findMany({ where: { processId: { in: pids } }, orderBy: { createdAt: "asc" } })]);
  const me = r.reviewers.find((x) => x.adminId === adminId && !x.removedAt);
  const byId = new Map(r.reviewers.map((x) => [x.id, x]));
  const notesOf = groupBy(notes, (n) => n.stepId ?? n.processId);
  return {
    ...head(r, countOpen(r.processes, r.reviewers, asked), active),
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
        notes: notesOf.get(e.processId) ?? [],
        items: e.items.map((i) => {
          const cur = currentDecisions(i.version, i.decisions);
          const seen = me ? i.decisions.filter((d) => d.reviewerId === me.id && d.version < i.version).reduce<number | null>((n, d) => Math.max(n ?? 0, d.version), null) : null;
          const base = baseline(i.past as unknown as Past, seen);
          return {
            id: i.id, stepId: i.stepId, version: i.version, content: asContent(i.content), state: states.get(i.id)!,
            asked: r.closedAt ? 0 : asked(e.processId, i.stepId),
            /** BA đề nghị bỏ bước này. */
            removed: !!i.droppedAt,
            /** Khác gì so với bản người đang xem đã quyết định (`diffMine`), hoặc bản ngay trước. */
            diff: base ? contentDiff(base.content, asContent(i.content)) : null,
            diffMine: base?.mine ?? false,
            /** Bảng đang được sửa tiếp, chưa gửi lại. */
            editing: changed.has(i.id) ? "changed" : gone.has(i.id) ? "dropped" : null,
            mine: me ? (cur.get(me.id)?.verdict ?? null) : null,
            decisions: i.decisions.map((x) => ({ id: x.id, name: byId.get(x.reviewerId)?.name ?? "", left: !!byId.get(x.reviewerId)?.removedAt, version: x.version, verdict: x.verdict, reason: x.reason, createdAt: x.createdAt, current: !byId.get(x.reviewerId)?.removedAt && cur.get(x.reviewerId)?.id === x.id })),
            notes: i.stepId ? (notesOf.get(i.stepId) ?? []) : [],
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
    // Tính hết rồi mới ghi: trả về lỗi trong giao dịch không tự hoàn tác những gì đã ghi trước đó.
    const plan = review.processes.map((e) => ({ e, d: drift(e.items, e.process) }));
    const n = { changed: 0, added: 0, dropped: 0 };
    for (const { d } of plan) { n.changed += d.changed.length; n.added += d.added.length; n.dropped += d.dropped.length; }
    if (!n.changed && !n.added && !n.dropped) return no(409, "Bảng chưa có gì khác bản đang rà soát");
    const now = new Date();
    const keep = (i: { version: number; content: Prisma.JsonValue; past: Prisma.JsonValue }) => [...(i.past as unknown as Past), { version: i.version, content: asContent(i.content) }].slice(-20) as unknown as Prisma.InputJsonValue;
    for (const { e, d } of plan) {
      const moved = new Set(d.changed.map((c) => c.item));
      for (const { w, item } of d.pairs) {
        if (!item) await tx.bizReviewItem.create({ data: { entryId: e.id, stepId: w.stepId, content: json(w.content), position: w.position } });
        else if (moved.has(item)) await tx.bizReviewItem.update({ where: { id: item.id }, data: { content: json(w.content), past: keep(item), version: item.version + 1, position: w.position, droppedAt: null } });
        else if (item.position !== w.position) await tx.bizReviewItem.update({ where: { id: item.id }, data: { position: w.position } });
      }
      // Bỏ một bước cũng phải được đồng ý: lên bản mới để mọi quyết định cũ hết giá trị.
      for (const i of d.dropped) await tx.bizReviewItem.update({ where: { id: i.id }, data: { past: keep(i), version: i.version + 1, droppedAt: now } });
      if (!e.process.archivedAt && (e.code !== e.process.code || e.name !== e.process.name)) await tx.bizReviewProcess.update({ where: { id: e.id }, data: { code: e.process.code, name: e.process.name } });
    }
    tell = review.reviewers.filter((x) => !x.removedAt && x.adminId !== by.id).map((x) => x.adminId);
    name = review.name;
    return { ok: true, ...n };
  });
  if (r.ok) void pushToPeople(project, tell, { title: "📋 Có bản sửa cần xem lại", body: `«${name}»: ${r.changed + r.added + r.dropped} mục vừa được cập nhật`, path: linkTo(project.slug, id), tag: `review-${id}` }).catch(() => {});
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
    const all = new Map(review.processes.flatMap((e) => e.items.map((i) => [i.id, { i, processId: e.processId }] as const)));
    const asked = await openQuestions(tx, review.processes.map((e) => e.processId));
    const rows: Prisma.BizReviewDecisionCreateManyInput[] = [];
    for (const { id: itemId, version } of new Map(v.items.map((x) => [x.id, x])).values()) {
      const x = all.get(itemId);
      if (!x) return no(404, "Có mục không còn trong vòng rà soát. Tải lại rồi xem lại.");
      if (x.i.version !== version) return no(409, "Nội dung vừa được cập nhật. Tải lại rồi xem lại trước khi quyết định.");
      if (v.verdict === "agree" && asked(x.processId, x.i.stepId)) return no(409, "Còn điểm cần xác nhận chưa trả lời nên chưa đồng ý được");
      if (v.verdict === "agree" && currentDecisions(version, x.i.decisions).get(me.id)?.verdict === "agree") continue;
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
      // Quy trình đã bị lưu trữ, hoặc mọi bước đều bị bỏ, thì không còn gì để ghi là đã duyệt.
      const approved = !e.process.archivedAt && st.some((s) => !s.item.droppedAt) && processApproved(st.map((s) => s.state), asked(e.processId, null));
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
    const save = () => tx.bizReview.update({ where: { id }, data: { ...(v.name ? { name: v.name } : {}), ...(v.note !== undefined ? { note: v.note } : {}), ...(v.dueAt !== undefined ? { dueAt: dayEnd(v.dueAt) } : {}) } });
    if (v.addReviewer) {
      const who = await tx.adminUser.findFirst({ where: { id: v.addReviewer, ...canReview(project.id) }, select: { id: true, name: true } });
      if (!who) return no(400, "Người này chưa có quyền rà soát ở dự án");
      const old = review.reviewers.find((x) => x.adminId === who.id);
      if (old && !old.removedAt) return no(409, `${who.name} đã ở trong vòng này`);
      await save();
      if (old) await tx.bizReviewer.update({ where: { id: old.id }, data: { removedAt: null } });
      else await tx.bizReviewer.create({ data: { reviewId: id, adminId: who.id, name: who.name } });
      added = who.id;
      return { ok: true, who: who.name };
    }
    if (v.removeReviewer) {
      const active = review.reviewers.filter((x) => !x.removedAt), old = active.find((x) => x.id === v.removeReviewer);
      if (!old) return no(404, "Không tìm thấy người rà soát");
      if (active.length === 1) return no(409, "Vòng phải còn ít nhất một người rà soát");
      await save();
      await tx.bizReviewer.update({ where: { id: old.id }, data: { removedAt: new Date() } });
      return { ok: true, who: old.name };
    }
    await save();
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
        prisma.bizReviewItem.findMany({ where: { entryId: { in: approved.map((e) => e.id) } }, select: { id: true, entryId: true, stepId: true, content: true, droppedAt: true } }),
        prisma.bizProcess.findMany({ where: { id: { in: approved.map((e) => e.processId) } }, include: liveSelect }),
      ])
    : [[], []];
  const itemsOf = groupBy(items, (i) => i.entryId), liveOf = new Map(live.map((p) => [p.id, p]));
  const out: Record<string, { reviewId: string; name: string; at: Date | null; state: "open" | "approved" | "changed" | "rejected" }> = {};
  for (const e of pick.values()) {
    let state: "open" | "approved" | "changed" | "rejected" = !e.review.closedAt ? "open" : e.approved ? "approved" : "rejected";
    if (state === "approved") {
      const d = drift(itemsOf.get(e.id) ?? [], liveOf.get(e.processId)!);
      if (d.changed.length || d.added.length || d.dropped.length) state = "changed";
    }
    out[e.processId] = { reviewId: e.review.id, name: e.review.name, at: e.review.closedAt, state };
  }
  return out;
}

/** Cho trang Tổng quan: việc rà soát đang chờ chính người này, và các mục bị trả lại đang chờ BA. */
export async function reviewCounts(projectId: string, adminId: string | null) {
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
