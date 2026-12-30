/** Đọc và ghi dữ liệu quy trình + kiểm thử. Mọi truy vấn ràng theo `projectId` (quy tắc bất biến số 3). */
import type { Prisma } from "@prisma/client";
import { projectFilter, projectScope, requireProjectApi, type Level } from "./admin-access";
import { fail } from "./http";
import { prisma } from "./prisma";
import { normCode, stepSystemStatus, type Mark } from "./process";
import { projectFeatures } from "./project-config";
import { NO_ACTOR, type FunctionDraft, ProcessDraft, ResultDraft, StepDraft } from "./sheet-import";
import { functionStatus, isConflict, needsRecheck, waitsForDev, type FnStatus } from "./testing";

type Part = "processTable" | "testing";

/** Quyền trên dự án + phần đó phải đang bật. Chưa bật thì trả 404 như không có. */
export async function requireAnalysisApi(slug: string, level: Level, ...parts: Part[]) {
  const a = await requireProjectApi(slug, level);
  if (!a.ok) return a;
  const project = await prisma.project.findUniqueOrThrow({ where: { id: a.projectId } });
  const f = projectFeatures(project);
  if (parts.length && !parts.some((p) => f[p])) return { ok: false, response: fail(404, "Dự án chưa bật phần này. Quản trị dự án bật ở Cài đặt → Tính năng.") } as const;
  return { ...a, project, features: f } as const;
}

/** Dự án người này được xem mà đã bật bảng quy trình hoặc kiểm thử. */
export async function analysisProjects(admin: { id: string; superAdmin: boolean }) {
  const ps = await prisma.project.findMany({ where: projectFilter(await projectScope(admin)), orderBy: { name: "asc" }, select: { id: true, slug: true, name: true, features: true } });
  return ps.map(({ features, ...p }) => { const f = projectFeatures({ features }); return { ...p, processTable: f.processTable, testing: f.testing }; }).filter((p) => p.processTable || p.testing);
}

export const audit = (admin: { name: string; email: string }, projectSlug: string, action: string, targetId: string, detail: Prisma.InputJsonValue) =>
  prisma.auditLog.create({ data: { actorName: admin.name, actorEmail: admin.email, projectSlug, action, targetId, detail } });

// ── Quy trình ───────────────────────────────────────────────────────────────────────────────────

/** Các trường của bước có lưu lịch sử. `KEY` là trường làm thay đổi cách kiểm: đổi thì chức năng nối với bước phải xem lại. */
export const STEP_FIELDS = ["code", "actor", "action", "detail", "input", "output", "deadline", "nextCodes", "rejectTo", "mark", "source", "systemNote"] as const;
const KEY = new Set<string>(["actor", "action", "input", "output", "deadline", "nextCodes", "rejectTo"]);
export type StepPatch = Partial<Omit<Pick<StepDraft, (typeof STEP_FIELDS)[number]>, "actor" | "mark"> & { actor: string; mark: Mark }>;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function stepChanges(before: Record<string, unknown>, patch: StepPatch) {
  const out: Record<string, [unknown, unknown]> = {};
  for (const k of STEP_FIELDS) if (patch[k] !== undefined && !same(before[k], patch[k])) out[k] = [before[k] ?? null, patch[k] ?? null];
  return out;
}

const resultLite = { select: { testerId: true, roundId: true, verdict: true, presence: true, checkedAt: true, tester: { select: { name: true, adminId: true } } } } as const;
type Lite = { testerId: string; roundId: string; verdict: string | null; presence: string | null; checkedAt: Date; tester: { name: string; adminId: string | null } };
const lite = (rs: Lite[]) => rs.map((r) => ({ ...r, testerName: r.tester.name, testerAdminId: r.tester.adminId }));

/** Chức năng → lần gần nhất một bước nối với nó đổi nội dung quan trọng (chỉ tính sau khi bước đã có lịch sử). */
async function stepChangeTimes(projectId: string) {
  const revs = await prisma.bizRevision.findMany({
    where: { step: { projectId, archivedAt: null, functions: { some: {} } } },
    orderBy: { createdAt: "desc" },
    take: 3000,
    select: { createdAt: true, changes: true, step: { select: { id: true, code: true, action: true, functions: { select: { id: true } } } } },
  });
  const out = new Map<string, { at: Date; step: string }>();
  for (const r of revs) {
    if (!Object.keys(r.changes as object).some((k) => KEY.has(k))) continue;
    for (const f of r.step.functions) if (!out.has(f.id)) out.set(f.id, { at: r.createdAt, step: r.step.code ?? r.step.action });
  }
  return out;
}

export async function loadProcesses(projectId: string) {
  const ps = await prisma.bizProcess.findMany({
    where: { projectId, archivedAt: null },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: {
      notes: { orderBy: { createdAt: "asc" } },
      steps: {
        where: { archivedAt: null },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        include: { functions: { where: { archivedAt: null }, select: { id: true, code: true, name: true, results: resultLite } }, _count: { select: { revisions: true } } },
      },
    },
  });
  return ps.map(({ notes, steps, ...p }) => ({
    ...p,
    notes: notes.filter((n) => !n.stepId),
    steps: steps.map(({ functions, _count, ...s }) => {
      const fs = functions.map((f) => ({ id: f.id, code: f.code, name: f.name, status: functionStatus(lite(f.results)) }));
      return { ...s, functions: fs, revisions: _count.revisions, notes: notes.filter((n) => n.stepId === s.id), system: stepSystemStatus(fs.map((f) => f.status), s.systemNote) };
    }),
  }));
}
export type ProcessView = Awaited<ReturnType<typeof loadProcesses>>[number];

type Counts = { created: number; changed: number; same: number };
const zero = (): Counts => ({ created: 0, changed: 0, same: 0 });

const PROCESS_FIELDS = ["name", "section", "description", "itStatus", "mark", "source", "systemNote"] as const;
const actionKey = (s: { action: string }) => s.action.normalize("NFC").toLowerCase();
const stepKey = (s: { code: string | null; actor: string | null; action: string }) => normCode(s.code) || `${(s.actor ?? NO_ACTOR).normalize("NFC").toLowerCase()}|${actionKey(s)}`;

/**
 * Ghi các quy trình đọc từ Excel. `dry` = chỉ tính sẽ thêm/sửa gì. Không bao giờ xoá: bước có trên hub mà không có trong tệp
 * được giữ nguyên; ô trống trong tệp không xoá giá trị đã có.
 */
export async function importProcesses(projectId: string, drafts: ProcessDraft[], by: { id: string; name: string }, dry: boolean) {
  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.bizProcess.findMany({ where: { projectId }, include: { steps: true, notes: true } });
      const fns = new Map((await tx.testFunction.findMany({ where: { projectId, archivedAt: null }, select: { id: true, code: true } })).map((f) => [normCode(f.code), f.id]));
      const count = { processes: zero(), steps: zero(), notes: 0 };
      const missingFns = new Set<string>();
      const preview: { code: string; name: string; state: string; steps: { code: string | null; actor: string; action: string; state: string }[] }[] = [];
      let order = Math.max(0, ...existing.map((p) => p.position));

      for (const d of drafts) {
        const old = existing.find((p) => normCode(p.code) === normCode(d.code));
        const data: Record<string, string> = {};
        for (const k of PROCESS_FIELDS) if (d[k] && (!old || old[k] !== d[k])) data[k] = d[k]!;
        const state = !old ? "created" : Object.keys(data).length || old.archivedAt ? "changed" : "same";
        count.processes[state]++;
        let pid = old?.id ?? "";
        if (!dry) {
          if (!old) pid = (await tx.bizProcess.create({ data: { projectId, code: d.code, name: d.name, position: (order += 10), ...data } })).id;
          else if (state === "changed") await tx.bizProcess.update({ where: { id: pid }, data: { ...data, archivedAt: null } });
        }
        const row = { code: d.code, name: d.name, state: state as string, steps: [] as (typeof preview)[number]["steps"] };
        preview.push(row);

        const addNotes = async (notes: ProcessDraft["notes"], stepId: string | null, have: { kind: string; body: string; stepId: string | null }[]) => {
          for (const n of notes) {
            if (have.some((h) => h.stepId === stepId && h.kind === n.kind && h.body === n.body)) continue;
            count.notes++;
            if (!dry) await tx.bizNote.create({ data: { projectId, processId: pid, stepId, kind: n.kind, body: n.body, authorName: n.author, ...(n.at ? { createdAt: new Date(n.at) } : {}) } });
          }
        };
        await addNotes(d.notes, null, old?.notes ?? []);

        const left = [...(old?.steps ?? [])];
        let pos = Math.max(0, ...left.map((s) => s.position));
        const wanted = new Set(d.steps.map(stepKey));
        for (const s of d.steps) {
          let i = left.findIndex((x) => stepKey(x) === stepKey(s));
          // Bước không mã đã được sửa vai trò hoặc thêm mã trên hub: nhận ra qua thao tác, để không tạo bước trùng.
          if (i < 0 && !normCode(s.code)) {
            const alike = left.filter((x) => actionKey(x) === actionKey(s) && !wanted.has(stepKey(x)));
            if (alike.length === 1) i = left.indexOf(alike[0]);
          }
          const cur = i >= 0 ? left.splice(i, 1)[0] : null;
          const patch: StepPatch = {};
          for (const k of STEP_FIELDS) { const v = s[k]; if (Array.isArray(v) ? v.length : v) Object.assign(patch, { [k]: v }); }
          const actor = s.actor ?? cur?.actor ?? NO_ACTOR;
          const changes = cur ? stepChanges(cur, patch) : {};
          const st = !cur ? "created" : Object.keys(changes).length || cur.archivedAt ? "changed" : "same";
          count.steps[st]++;
          row.steps.push({ code: s.code, actor, action: s.action, state: st });
          const link = s.functionCodes.map((c) => { const id = fns.get(normCode(c)); if (!id) missingFns.add(c); return id; }).filter((x): x is string => Boolean(x));
          let sid = cur?.id ?? "";
          if (!dry) {
            const connect = link.length ? { functions: { connect: link.map((id) => ({ id })) } } : {};
            if (!cur) sid = (await tx.bizStep.create({ data: { projectId, processId: pid, position: (pos += 10), ...patch, actor, action: s.action, ...connect } })).id;
            else if (st === "changed" || link.length) {
              await tx.bizStep.update({ where: { id: sid }, data: { ...patch, archivedAt: null, ...connect } });
              if (Object.keys(changes).length) await tx.bizRevision.create({ data: { stepId: sid, byName: `${by.name} (nhập Excel)`, changes: changes as Prisma.InputJsonValue } });
            }
          }
          await addNotes(s.notes, sid || null, cur ? (old?.notes ?? []) : []);
        }
      }
      return { count, preview, warnings: missingFns.size ? [`Chưa nối các chức năng chưa có trong danh mục: ${[...missingFns].join(", ")}.`] : [] };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}

// ── Kiểm thử ────────────────────────────────────────────────────────────────────────────────────

export async function loadTesting(projectId: string) {
  const [functions, rounds, changed] = await Promise.all([
    prisma.testFunction.findMany({
      where: { projectId, archivedAt: null },
      orderBy: [{ position: "asc" }, { code: "asc" }],
      include: {
        cases: { where: { archivedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
        steps: { where: { archivedAt: null }, select: { id: true, code: true, action: true, process: { select: { code: true, name: true } } } },
        results: { include: { tester: { select: { name: true, adminId: true } } } },
      },
    }),
    prisma.testRound.findMany({ where: { projectId }, orderBy: { createdAt: "desc" }, include: { testers: { orderBy: { name: "asc" }, select: { id: true, name: true, adminId: true } } } }),
    stepChangeTimes(projectId),
  ]);
  return {
    functions: functions.map(({ results, ...f }) => {
      const ch = changed.get(f.id);
      return {
        ...f,
        status: functionStatus(lite(results)),
        waitsForDev: waitsForDev(f, lite(results)),
        results: results.map(({ tester, ...r }) => ({
          ...r,
          testerName: tester.name,
          testerAdminId: tester.adminId,
          recheck: needsRecheck(f, r),
          /** Bước nghiệp vụ đã đổi sau lần kiểm này. */
          staleStep: ch && ch.at > r.checkedAt ? ch.step : null,
        })),
      };
    }),
    rounds,
  };
}
export type TestingView = Awaited<ReturnType<typeof loadTesting>>;

type SummaryInput = {
  functions: { id: string; groupName: string | null; devState: string; cases: unknown[]; status: FnStatus; waitsForDev: boolean; results: { roundId: string; verdict: string | null; presence: string | null; recheck: boolean; staleStep: string | null }[] }[];
  rounds: { id: string; closedAt: Date | null }[];
};

/** Bản gọn của `loadTesting`: không đọc phần chữ và lịch sử, vì bảng điều khiển hỏi lại mỗi 30 giây. */
async function loadCounts(projectId: string): Promise<SummaryInput> {
  const [functions, rounds, changed] = await Promise.all([
    prisma.testFunction.findMany({ where: { projectId, archivedAt: null }, orderBy: [{ position: "asc" }, { code: "asc" }], select: { id: true, groupName: true, devState: true, fixedAt: true, cases: { where: { archivedAt: null }, select: { id: true }, take: 1 }, results: resultLite } }),
    prisma.testRound.findMany({ where: { projectId }, select: { id: true, closedAt: true } }),
    stepChangeTimes(projectId),
  ]);
  return {
    functions: functions.map((f) => {
      const ch = changed.get(f.id), rs = lite(f.results);
      return { ...f, status: functionStatus(rs), waitsForDev: waitsForDev(f, rs), results: rs.map((r) => ({ ...r, recheck: needsRecheck(f, r), staleStep: ch && ch.at > r.checkedAt ? ch.step : null })) };
    }),
    rounds,
  };
}

/** Số liệu gọn của một dự án cho bảng điều khiển. Tiến độ và kiểm lại tính theo các đợt đang mở. `loaded` = dữ liệu đã đọc sẵn. */
export async function analysisSummary(projectId: string, parts: { processTable: boolean; testing: boolean }, loaded?: SummaryInput) {
  const [t, steps, openQuestions] = await Promise.all([
    loaded ?? loadCounts(projectId),
    parts.processTable ? prisma.bizStep.findMany({ where: { projectId, archivedAt: null, mark: { not: "remove" }, process: { archivedAt: null } }, select: { id: true, systemNote: true, functions: { where: { archivedAt: null }, select: { id: true } } } }) : Promise.resolve([]),
    parts.processTable ? prisma.bizNote.count({ where: { projectId, kind: "question", answeredAt: null, process: { archivedAt: null }, OR: [{ stepId: null }, { step: { archivedAt: null } }] } }) : Promise.resolve(0),
  ]);
  const inScope = t.functions.filter((f) => f.devState !== "out_of_scope");
  const status = Object.fromEntries((["pass", "partial", "fail", "blocked", "untested"] as FnStatus[]).map((s) => [s, inScope.filter((f) => f.status === s).length])) as Record<FnStatus, number>;
  const open = new Set(t.rounds.filter((r) => !r.closedAt).map((r) => r.id));
  const statusOf = new Map(t.functions.map((f) => [f.id, f.status]));
  let recheck = 0, stale = 0, conflict = 0;
  for (const f of inScope) {
    const rs = f.results.filter((r) => open.has(r.roundId));
    recheck += rs.filter((r) => r.recheck).length;
    stale += rs.filter((r) => !r.recheck && r.staleStep).length;
    if ([...open].some((id) => isConflict(rs.filter((r) => r.roundId === id)))) conflict++;
  }
  const groups = new Map<string, Record<FnStatus, number>>();
  for (const f of inScope) {
    const g = f.groupName ?? "Khác";
    const row = groups.get(g) ?? { pass: 0, partial: 0, fail: 0, blocked: 0, untested: 0 };
    row[f.status]++;
    groups.set(g, row);
  }
  const system = { yes: 0, partial: 0, no: 0, unknown: 0 };
  for (const s of steps) system[stepSystemStatus(s.functions.map((f) => statusOf.get(f.id) ?? "untested"), s.systemNote)]++;
  return {
    steps: steps.length,
    stepsLinked: steps.filter((s) => s.functions.length).length,
    system,
    openQuestions,
    functions: inScope.length,
    outOfScope: t.functions.length - inScope.length,
    passed: status.pass,
    withCases: inScope.filter((f) => f.cases.length).length,
    tested: inScope.filter((f) => f.status !== "untested").length,
    status,
    recheck,
    stale,
    conflict,
    waitingDev: inScope.filter((f) => f.waitsForDev).length,
    groups: [...groups].map(([name, s]) => ({ name, ...s })),
  };
}
export type AnalysisSummary = Awaited<ReturnType<typeof analysisSummary>>;

const RESULT_FIELDS = ["presence", "verdict", "missingData", "missingAction", "errorText", "suggestion", "note"] as const;
export type ResultPatch = Partial<Record<(typeof RESULT_FIELDS)[number], string | null>>;

/** Lưu lần đánh giá cũ vào lịch sử trước khi thay; chỉ khi phán quyết, nhận định hoặc ghi chú đổi. */
export function withHistory(old: { history: unknown; checkedAt: Date; presence: string | null; verdict: string | null; note: string | null }, next: ResultPatch): Prisma.InputJsonValue {
  const h = Array.isArray(old.history) ? (old.history as Prisma.InputJsonValue[]) : [];
  const moved = (["presence", "verdict", "note"] as const).some((k) => next[k] !== undefined && (next[k] ?? null) !== old[k]);
  return moved && (old.verdict || old.presence || old.note) ? [...h, { at: old.checkedAt.toISOString(), presence: old.presence, verdict: old.verdict, note: old.note }].slice(-50) : h;
}

/**
 * Ghi kết quả đọc từ Excel vào một đợt. Kết quả người kiểm đã tự ghi trên hub thì GIỮ NGUYÊN, không ghi đè.
 */
export async function importTests(projectId: string, roundName: string, d: { functions: FunctionDraft[]; testers: { name: string; results: ResultDraft[] }[] }, dry: boolean) {
  return prisma.$transaction(
    async (tx) => {
      const now = new Date();
      const count = { functions: zero(), results: zero(), kept: 0 };
      const existing = await tx.testFunction.findMany({ where: { projectId } });
      const ids = new Map<string, string>();
      let order = Math.max(0, ...existing.map((f) => f.position));
      const reopened: string[] = [];
      for (const f of d.functions) {
        const old = existing.find((x) => normCode(x.code) === normCode(f.code));
        const data: Partial<FunctionDraft> & { fixedAt?: Date } = {};
        for (const k of ["name", "accounts", "devReply", "howToCheck", "groupName"] as const) if (f[k] && f[k] !== old?.[k] && !(k === "groupName" && old?.groupName)) Object.assign(data, { [k]: f[k] });
        // "Chưa xử lý" trong tệp có thể chỉ là ô trống: không kéo lùi trạng thái đã có trên hub.
        // Đã sửa rồi mà kiểm lại chưa đạt (hub trả về "chưa xử lý"): tệp cũ không được đánh dấu "đã sửa" lần nữa.
        if (f.devState === "fixed" && old && old.devState !== "fixed" && old.fixedAt) reopened.push(f.code);
        else if (f.devState !== "open" && f.devState !== old?.devState) { data.devState = f.devState; if (f.devState === "fixed") data.fixedAt = now; }
        const st = !old ? "created" : Object.keys(data).length || old.archivedAt ? "changed" : "same";
        count.functions[st]++;
        let id = old?.id ?? "";
        if (!dry) {
          if (!old) id = (await tx.testFunction.create({ data: { projectId, code: f.code, name: f.name, position: (order += 10), ...data } })).id;
          else if (st === "changed") await tx.testFunction.update({ where: { id }, data: { ...data, archivedAt: null } });
        }
        ids.set(normCode(f.code), id);
      }
      let round = await tx.testRound.findUnique({ where: { projectId_name: { projectId, name: roundName } } });
      if (round?.closedAt) return { error: `Đợt «${roundName}» đã đóng, mở lại rồi mới nhập được.` } as const;
      if (!round && !dry) round = await tx.testRound.create({ data: { projectId, name: roundName } });
      for (const t of d.testers) {
        let tester = round ? await tx.testTester.findUnique({ where: { roundId_name: { roundId: round.id, name: t.name } }, include: { results: true } }) : null;
        if (!tester && !dry) tester = { ...(await tx.testTester.create({ data: { roundId: round!.id, name: t.name } })), results: [] };
        for (const r of t.results) {
          const functionId = ids.get(normCode(r.functionCode));
          if (functionId === undefined) continue;
          const old = tester?.results.find((x) => x.functionId === functionId);
          if (old && !old.imported) { count.kept++; continue; }
          const { functionCode: _c, ...patch } = r;
          const st = !old ? "created" : RESULT_FIELDS.some((k) => patch[k] !== old[k]) ? "changed" : "same";
          count.results[st]++;
          if (dry || st === "same") continue;
          if (!old) await tx.testResult.create({ data: { roundId: round!.id, testerId: tester!.id, functionId, ...patch, imported: true, checkedAt: now } });
          else await tx.testResult.update({ where: { id: old.id }, data: { ...patch, history: withHistory(old, patch), checkedAt: now } });
        }
      }
      return { count, warnings: reopened.length ? [`Giữ nguyên tình trạng trên hub của ${reopened.join(", ")}: đã từng báo sửa nhưng được mở lại. Sửa xong thật thì đổi tình trạng ngay trên hub.`] : [], testers: d.testers.map((t) => ({ name: t.name, results: t.results.length, verdicts: t.results.filter((r) => r.verdict).length })) };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}
