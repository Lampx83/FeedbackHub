"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { AnalysisSummary, TestingView } from "@/lib/analysis-db";
import { DEV_STATES, DEV_STATE_TEXT, FN_STATUSES, FN_STATUS_TEXT, isConflict, PRESENCES, PRESENCE_TEXT, VERDICTS, VERDICT_TEXT, verdictFromCases, type DevState, type FnStatus, type Presence, type Verdict } from "@/lib/testing";
import { api } from "../api";
import { formatDateTime } from "../format";
import { AddButton, ConfirmDialog, Modal } from "../ui/Modal";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, SearchInput, Select, Spinner, Tabs, Textarea, Toolbar } from "../ui/primitives";
import { useLoader } from "../useLoader";
import { FnBadge, fnSegments, Legend, ProjectSelect, Prose, SheetButtons, SidePanel, Sign, StackBar, type Json, type ProjectOption } from "./shared";

type Data = Json<TestingView> & { summary: AnalysisSummary; members: { id: string; name: string }[]; me: string | null; canWrite: boolean; canTest: boolean };
type Fn = Data["functions"][number];
type Result = Fn["results"][number];
type Round = Data["rounds"][number];
type TabId = "matrix" | "recheck" | "functions" | "rounds";
const TAB_IDS: TabId[] = ["matrix", "recheck", "functions", "rounds"];

const FILTERS: [string, string][] = [["", "Mọi chức năng"], ["conflict", "Người kiểm lệch ý"], ["mine", "Tôi chưa kiểm"], ...FN_STATUSES.map((s): [string, string] => [s, FN_STATUS_TEXT[s]]), ["nocase", "Chưa có kịch bản"], ["nostep", "Chưa nối bước nghiệp vụ"], ["dev", "Chờ nhóm phát triển"]];
const DEV_CLS: Record<DevState, string> = {
  open: "bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-300",
  fixing: "bg-sky-100 text-sky-900 dark:bg-sky-400/15 dark:text-sky-300",
  fixed: "bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-300",
  out_of_scope: "bg-zinc-200 text-zinc-800 dark:bg-zinc-500/20 dark:text-zinc-300",
};
/** Chức năng đang đạt mà phía phát triển chưa có gì để làm thì không gắn nhãn "Chưa xử lý". */
const DevBadge = ({ state, status }: { state: string; status: FnStatus }) => state === "open" && (status === "pass" || status === "untested") ? <span className="text-muted">–</span> : <Badge className={DEV_CLS[state as DevState] ?? DEV_CLS.open}>{DEV_STATE_TEXT[state as DevState] ?? state}</Badge>;

/** Kết quả của một người: theo phán quyết; chưa phán quyết thì theo nhận định "đã có chức năng chưa". */
const cellStatus = (r: Pick<Result, "verdict" | "presence">): FnStatus => (r.verdict as FnStatus) ?? (r.presence === "partial" ? "partial" : r.presence === "no" ? "fail" : "untested");
const cellText = (r: Pick<Result, "verdict" | "presence">) => (r.verdict ? VERDICT_TEXT[r.verdict as Verdict] : r.presence ? `Chức năng: ${PRESENCE_TEXT[r.presence as Presence].toLowerCase()}, chưa kết luận` : "Chưa kết luận");
const dayText = (iso: string) => new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(iso));

export function TestingBoard({ slug, projects, initial }: { slug: string; projects: ProjectOption[]; initial: { tab: string; filter: string; group: string; fn: string } }) {
  const base = `/api/admin/projects/${encodeURIComponent(slug)}`;
  const { data, error, reload } = useLoader<Data>(`${base}/testing`, 60000);
  const [tab, setTab] = useState<TabId>(TAB_IDS.includes(initial.tab as TabId) ? (initial.tab as TabId) : "matrix");
  const [filter, setFilter] = useState(FILTERS.some((f) => f[0] === initial.filter) ? initial.filter : "");
  const [group, setGroup] = useState(initial.group);
  const [q, setQ] = useState("");
  const [roundPick, setRoundPick] = useState("");
  const [fnId, setFnId] = useState(initial.fn);
  const [adding, setAdding] = useState<"function" | "round" | null>(null);

  const round = data?.rounds.find((r) => r.id === roundPick) ?? data?.rounds.find((r) => !r.closedAt) ?? data?.rounds[0] ?? null;
  const groups = useMemo(() => [...new Set((data?.functions ?? []).map((f) => f.groupName ?? "Khác"))], [data]);
  const myTester = round?.testers.find((t) => t.adminId && t.adminId === data?.me);
  const list = useMemo(() => {
    const k = q.normalize("NFC").trim().toLowerCase();
    return (data?.functions ?? []).filter((f) => {
      if (group && (f.groupName ?? "Khác") !== group) return false;
      if (k && !`${f.code} ${f.name}`.normalize("NFC").toLowerCase().includes(k)) return false;
      const inRound = f.results.filter((r) => r.roundId === round?.id);
      switch (filter) {
        case "": return true;
        case "conflict": return isConflict(inRound);
        case "mine": return f.devState !== "out_of_scope" && !inRound.some((r) => r.testerId === myTester?.id && r.verdict);
        case "nocase": return !f.cases.length;
        case "nostep": return !f.steps.length;
        case "dev": return f.waitsForDev;
        default: return f.status === filter && f.devState !== "out_of_scope";
      }
    });
  }, [data, q, filter, group, round, myTester]);
  const cur = data?.functions.find((f) => f.id === fnId) ?? null;
  const s = data?.summary;
  const jump = (t: TabId, f: string) => { setTab(t); setFilter(f); setGroup(""); setQ(""); };

  return (
    <div>
      <PageHeader title="Kiểm thử" description="Mỗi người kiểm ghi kết quả của mình; kết quả của người khác giữ nguyên. Chưa đạt thì báo thẳng cho nhóm phát triển.">
        <div className="flex flex-wrap items-center gap-2">
          <ProjectSelect path="/testing" projects={projects} value={slug} />
          <SheetButtons slug={slug} kind="test" rounds={data?.rounds.filter((r) => !r.closedAt).map((r) => r.name)} roundId={round?.id} canWrite={!!data?.canWrite} onDone={() => void reload()} />
        </div>
      </PageHeader>
      {error ? <Alert tone="error" className="mb-3">{error}</Alert> : null}
      {!data && !error ? <p className="py-8 text-center text-sm text-muted">Đang tải…</p> : null}
      {data && s ? (
        <>
          {s.functions ? (
            <Card className="mb-4 p-4">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                <span>Đã kiểm <strong>{s.tested}/{s.functions}</strong> chức năng{s.outOfScope ? <span className="text-muted"> (không tính {s.outOfScope} chức năng ngoài phạm vi)</span> : null}</span>
                <span className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                  {([["conflict", "matrix", "conflict", "chức năng lệch ý"], ["waitingDev", "functions", "dev", "chờ nhóm phát triển"], ["recheck", "recheck", "", "lượt cần kiểm lại"]] as const).filter(([k]) => s[k]).map(([k, t, f, l]) => <button key={k} type="button" className="hover:underline" onClick={() => jump(t, f)}><strong>{s[k]}</strong> {l}</button>)}
                  {s.functions - s.withCases ? <button type="button" className="text-muted hover:underline" onClick={() => jump("functions", "nocase")}>{s.functions - s.withCases} chưa có kịch bản</button> : null}
                </span>
              </div>
              <StackBar segments={fnSegments(s.status)} label="Trạng thái chức năng" />
              <div className="mt-2"><Legend segments={fnSegments(s.status)} /></div>
            </Card>
          ) : null}
          <Tabs value={tab} onChange={setTab} tabs={[{ id: "matrix", label: "Ma trận kết quả" }, { id: "recheck", label: `Cần kiểm lại${s.recheck + s.stale ? ` (${s.recheck + s.stale})` : ""}` }, { id: "functions", label: "Chức năng" }, { id: "rounds", label: "Đợt kiểm" }]} />
          {tab === "matrix" || tab === "functions" ? (
            <Toolbar
              left={<>
                <SearchInput value={q} onChange={setQ} placeholder="Tìm mã hoặc tên chức năng" />
                {tab === "matrix" && data.rounds.length > 1 ? <Select aria-label="Đợt kiểm" value={round?.id ?? ""} onChange={(e) => setRoundPick(e.target.value)} className="w-auto max-w-full">{data.rounds.map((r) => <option key={r.id} value={r.id}>{r.name}{r.closedAt ? " (đã đóng)" : ""}</option>)}</Select> : null}
                {groups.length > 1 ? <Select aria-label="Nhóm chức năng" value={group} onChange={(e) => setGroup(e.target.value)} className="w-auto max-w-full"><option value="">Mọi nhóm</option>{groups.map((g) => <option key={g} value={g}>{g}</option>)}</Select> : null}
                <Select aria-label="Lọc chức năng" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-auto max-w-full">{FILTERS.filter(([k]) => k !== "mine" || data.canTest).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
              </>}
              right={data.canWrite ? <AddButton onClick={() => setAdding("function")}>Thêm chức năng</AddButton> : null}
            />
          ) : null}
          {tab === "matrix" ? !data.rounds.length ? (
            <EmptyState title="Chưa có đợt kiểm nào">{data.canWrite ? "Tạo đợt ở thẻ Đợt kiểm, hoặc nhập tệp Excel của nhóm kiểm thử." : "Chờ người điều phối mở đợt kiểm."}</EmptyState>
          ) : <Matrix list={list} round={round!} me={myTester?.id} onOpen={setFnId} /> : null}
          {tab === "functions" ? <FunctionTable list={list} onOpen={setFnId} /> : null}
          {tab === "recheck" ? <RecheckList data={data} onOpen={setFnId} /> : null}
          {tab === "rounds" ? <Rounds data={data} base={base} reload={reload} onAdd={() => setAdding("round")} onOpen={(id) => { setRoundPick(id); jump("matrix", ""); }} /> : null}
        </>
      ) : null}
      {adding === "function" ? <FunctionForm base={base} fn={null} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); void reload(); }} /> : null}
      {adding === "round" ? <RoundForm base={base} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); void reload(); }} /> : null}
      {cur && data ? <FunctionPanel key={cur.id} base={base} slug={slug} fn={cur} data={data} round={round} onClose={() => setFnId("")} reload={reload} /> : null}
    </div>
  );
}

const th = "px-3 py-2 text-left text-[13px] font-medium text-muted";
const NameCell = ({ f, onOpen }: { f: Fn; onOpen: (id: string) => void }) => (
  <button type="button" onClick={() => onOpen(f.id)} className="text-left hover:text-brand"><span className="font-mono text-[13px] text-muted">{f.code}</span> <span className="font-medium">{f.name}</span></button>
);

function Matrix({ list, round, me, onOpen }: { list: Fn[]; round: Round; me?: string; onOpen: (id: string) => void }) {
  if (!list.length) return <EmptyState title="Không có chức năng nào khớp bộ lọc" />;
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="bg-surface-2/60"><tr><th className={`${th} pl-4`}>Chức năng</th>{round.testers.map((t) => <th key={t.id} className={`${th} text-center`}>{t.name}{t.id === me ? " (tôi)" : ""}</th>)}<th className={th}>Chung</th><th className={th}>Phát triển</th></tr></thead>
          <tbody>
            {list.map((f) => {
              const rs = f.results.filter((r) => r.roundId === round.id);
              const conflict = isConflict(rs);
              return (
                <tr key={f.id} className={`border-t border-line ${conflict ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-1.5 pl-4"><NameCell f={f} onOpen={onOpen} />{conflict ? <span className="ml-2 text-[13px] font-medium text-amber-700 dark:text-amber-300">lệch ý</span> : null}</td>
                  {round.testers.map((t) => {
                    const r = rs.find((x) => x.testerId === t.id);
                    return <td key={t.id} className="px-3 py-1.5 text-center">{r ? <span className="relative inline-block" title={`${t.name}: ${cellText(r)}${r.recheck ? ". Đã sửa, cần kiểm lại" : r.staleStep ? `. Bước ${r.staleStep} đã đổi, nên xem lại` : ""}`}><Sign status={cellStatus(r)} label={cellText(r)} />{r.recheck || r.staleStep ? <span className="absolute -right-1.5 -top-1.5 rounded-full bg-brand px-1 text-[10px] font-bold leading-4 text-brand-fg" aria-label="cần kiểm lại">↻</span> : null}</span> : <span className="text-muted" aria-label="chưa kiểm">·</span>}</td>;
                  })}
                  <td className="px-3 py-1.5"><FnBadge status={f.status} /></td>
                  <td className="px-3 py-1.5"><DevBadge state={f.devState} status={f.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-4 py-2 text-[13px] text-muted">✓ đạt · ✕ chưa đạt · ◐ có một phần · – không kiểm được · ↻ cần kiểm lại. Cột Chung lấy kết quả mới nhất của từng người qua mọi đợt.</p>
    </Card>
  );
}

function FunctionTable({ list, onOpen }: { list: Fn[]; onOpen: (id: string) => void }) {
  if (!list.length) return <EmptyState title="Không có chức năng nào khớp bộ lọc" />;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[44rem] text-sm">
        <thead className="bg-surface-2/60"><tr><th className={`${th} pl-4`}>Chức năng</th><th className={th}>Tài khoản</th><th className={th}>Bước nghiệp vụ</th><th className={`${th} text-right`}>Kịch bản</th><th className={th}>Kết quả</th><th className={th}>Phát triển</th></tr></thead>
        <tbody>{list.map((f) => (
          <tr key={f.id} className="border-t border-line align-top">
            <td className="px-3 py-2 pl-4"><NameCell f={f} onOpen={onOpen} /></td>
            <td className="px-3 py-2 text-[13px]">{f.accounts ?? "–"}</td>
            <td className="px-3 py-2 text-[13px]">{f.steps.length ? f.steps.map((s) => s.code ?? s.action).join(", ") : <span className="whitespace-nowrap text-muted">chưa nối</span>}</td>
            <td className="px-3 py-2 text-right tabular-nums">{f.cases.length || <span className="whitespace-nowrap text-muted">chưa có</span>}</td>
            <td className="px-3 py-2"><FnBadge status={f.status} /></td>
            <td className="px-3 py-2"><DevBadge state={f.devState} status={f.status} /></td>
          </tr>
        ))}</tbody>
      </table>
    </Card>
  );
}

/** Theo từng người: ai phải kiểm lại gì, vì sao. Chỉ tính đợt đang mở. */
function RecheckList({ data, onOpen }: { data: Data; onOpen: (id: string) => void }) {
  const open = new Set(data.rounds.filter((r) => !r.closedAt).map((r) => r.id));
  const by = new Map<string, { f: Fn; r: Result }[]>();
  for (const f of data.functions) if (f.devState !== "out_of_scope") for (const r of f.results) if (open.has(r.roundId) && (r.recheck || r.staleStep)) by.set(r.testerName, [...(by.get(r.testerName) ?? []), { f, r }]);
  if (!by.size) return <EmptyState title="Không có gì cần kiểm lại">Chức năng báo đã sửa, hoặc bước nghiệp vụ vừa đổi, sẽ hiện ở đây theo tên người đã kiểm.</EmptyState>;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {[...by].sort((a, b) => b[1].length - a[1].length).map(([name, items]) => (
        <Card key={name} className="p-4">
          <h2 className="text-base font-semibold">{name} <span className="font-normal text-muted">({items.length})</span></h2>
          <ul className="mt-2 divide-y divide-line">
            {items.map(({ f, r }) => (
              <li key={r.id} className="py-2 text-sm">
                <NameCell f={f} onOpen={onOpen} />
                <div className="text-[13px] text-muted">{r.recheck ? `Đã sửa${f.fixedAt && !r.imported ? ` ngày ${dayText(f.fixedAt)}` : ""}; lần trước: ${cellText(r).toLowerCase()}` : `Bước ${r.staleStep} đã đổi sau lần kiểm ngày ${dayText(r.checkedAt)}`}</div>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

function Rounds({ data, base, reload, onAdd, onOpen }: { data: Data; base: string; reload: () => Promise<void>; onAdd: () => void; onOpen: (id: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const total = data.functions.filter((f) => f.devState !== "out_of_scope");
  async function patch(id: string, body: object) {
    const r = await api(`${base}/rounds/${id}`, { method: "PATCH", body });
    setError(r.ok ? null : r.error);
    if (r.ok) await reload();
  }
  return (
    <div>
      <Toolbar right={data.canWrite ? <AddButton onClick={onAdd}>Thêm đợt kiểm</AddButton> : null} />
      {error ? <Alert tone="error" className="mb-3">{error}</Alert> : null}
      {!data.rounds.length ? <EmptyState title="Chưa có đợt kiểm nào" /> : null}
      <div className="space-y-4">
        {data.rounds.map((r) => (
          <Card key={r.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><button type="button" onClick={() => onOpen(r.id)} className="text-base font-semibold hover:text-brand">{r.name}</button><div className="text-[13px] text-muted">{r.closedAt ? `Đã đóng ${dayText(r.closedAt)}` : "Đang mở"}{r.dueAt ? ` · hạn ${dayText(r.dueAt)}` : ""}</div>{r.note ? <p className="mt-1 whitespace-pre-wrap text-sm">{r.note}</p> : null}</div>
              {data.canWrite ? <Button size="sm" variant="secondary" icon={r.closedAt ? "unlock" : "lock"} onClick={() => void patch(r.id, { closed: !r.closedAt })}>{r.closedAt ? "Mở lại" : "Đóng đợt"}</Button> : null}
            </div>
            <ul className="mt-3 divide-y divide-line">
              {r.testers.map((t) => {
                const rs = total.map((f) => f.results.find((x) => x.testerId === t.id));
                const n = (v: Verdict) => rs.filter((x) => x?.verdict === v).length;
                const st = { pass: n("pass"), partial: 0, fail: n("fail"), blocked: n("blocked"), untested: total.length - n("pass") - n("fail") - n("blocked") };
                return (
                  <li key={t.id} className="grid gap-x-4 gap-y-1 py-2.5 text-sm sm:grid-cols-[12rem_1fr]">
                    <div>
                      <div className="font-medium">{t.name}{t.adminId && t.adminId === data.me ? " (tôi)" : ""}</div>
                      {data.canWrite ? (
                        <Select aria-label={`Tài khoản của ${t.name}`} value={t.adminId ?? ""} onChange={(e) => void patch(r.id, { linkTester: { id: t.id, adminId: e.target.value || null } })} className="mt-1 w-full text-[13px]">
                          <option value="">Chưa gắn tài khoản</option>
                          {data.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                        </Select>
                      ) : null}
                    </div>
                    <div className="self-center"><StackBar segments={fnSegments(st)} label={`Kết luận của ${t.name}`} /><div className="mt-1"><Legend segments={fnSegments(st)} hideZero /></div></div>
                  </li>
                );
              })}
              {!r.testers.length ? <li className="py-2 text-sm text-muted">Chưa có người kiểm. Người có quyền kiểm tự vào đợt khi ghi kết quả đầu tiên.</li> : null}
            </ul>
            {data.canWrite && !r.closedAt && data.members.some((m) => !r.testers.some((t) => t.adminId === m.id)) ? (
              <Select aria-label="Thêm người kiểm" value="" onChange={(e) => e.target.value && void patch(r.id, { addTester: { adminId: e.target.value } })} className="mt-2 w-auto text-[13px]">
                <option value="">Thêm người kiểm…</option>
                {data.members.filter((m) => !r.testers.some((t) => t.adminId === m.id)).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            ) : null}
          </Card>
        ))}
      </div>
    </div>
  );
}

function FunctionPanel({ base, slug, fn, data, round: latest, onClose, reload }: { base: string; slug: string; fn: Fn; data: Data; round: Round | null; onClose: () => void; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [caseEdit, setCaseEdit] = useState<Fn["cases"][number] | "new" | null>(null);
  const [caseGone, setCaseGone] = useState<string | null>(null);
  // Giữ đợt lúc mở bảng: có đợt mới hay đợt bị đóng giữa chừng thì phần đang gõ không mất.
  const [pinned] = useState(latest);
  const round = data.rounds.find((r) => r.id === pinned?.id) ?? latest;
  const canRecord = data.canTest && round && (!round.closedAt || (round.id === pinned?.id && !pinned.closedAt));
  const mine = round ? fn.results.find((r) => r.roundId === round.id && r.testerId === round.testers.find((t) => t.adminId && t.adminId === data.me)?.id) : undefined;
  const roundName = new Map(data.rounds.map((r) => [r.id, r.name]));
  return (
    <SidePanel title={`${fn.code}. ${fn.name}`} onClose={onClose} sub={<><FnBadge status={fn.status} /><DevBadge state={fn.devState} status={fn.status} />{fn.accounts ? <span>Tài khoản: {fn.accounts}</span> : null}</>}
      actions={data.canWrite ? <><Button size="sm" variant="ghost" icon="edit" iconOnly onClick={() => setEditing(true)}>Sửa chức năng</Button><Button size="sm" variant="ghost" icon="trash" iconOnly onClick={() => setArchiving(true)}>Lưu trữ chức năng</Button></> : null}>
      <Prose label="Mô tả" text={fn.description} />
      {fn.steps.length ? <div><h3 className="text-[13px] font-medium text-muted">Bước nghiệp vụ</h3><ul className="mt-0.5 text-sm">{fn.steps.map((s) => <li key={s.id}><Link href={`/process?project=${encodeURIComponent(slug)}&step=${s.id}`} className="hover:text-brand">{s.process.code}. {s.process.name}: <strong>{s.code ?? ""}</strong> {s.action}</Link></li>)}</ul></div> : null}
      <Prose label="Phản hồi của nhóm phát triển" text={fn.devReply} />
      <Prose label="Cách kiểm tra lại" text={fn.howToCheck} />
      <div>
        <div className="flex items-center justify-between"><h3 className="text-[13px] font-medium text-muted">Kịch bản kiểm ({fn.cases.length})</h3>{data.canWrite ? <Button size="sm" variant="secondary" icon="plus" onClick={() => setCaseEdit("new")}>Thêm kịch bản</Button> : null}</div>
        <ol className="mt-1.5 space-y-2">
          {fn.cases.map((c, i) => (
            <li key={c.id} className="rounded-lg border border-line px-3 py-2 text-sm">
              <div className="flex items-start justify-between gap-2"><span className="font-medium">{i + 1}. {c.title}</span>{data.canWrite ? <span className="flex gap-1"><Button size="sm" variant="ghost" icon="edit" iconOnly onClick={() => setCaseEdit(c)}>Sửa</Button><Button size="sm" variant="ghost" icon="trash" iconOnly onClick={() => setCaseGone(c.id)}>Lưu trữ</Button></span> : null}</div>
              {c.account ? <p className="text-[13px] text-muted">Tài khoản: {c.account}</p> : null}
              <p className="mt-1 whitespace-pre-wrap break-words">{c.steps}</p>
              <p className="mt-1 whitespace-pre-wrap break-words"><strong>Kết quả đúng:</strong> {c.expected}</p>
            </li>
          ))}
          {!fn.cases.length ? <li className="text-sm text-muted">Chưa có kịch bản.</li> : null}
        </ol>
      </div>
      {canRecord ? <ResultForm key={`${round.id}:${mine?.checkedAt ?? ""}`} base={base} fn={fn} round={round} mine={mine} reload={reload} /> : null}
      <div>
        <h3 className="text-[13px] font-medium text-muted">Kết quả của từng người</h3>
        <ul className="mt-1.5 space-y-2">
          {[...fn.results].sort((a, b) => b.checkedAt.localeCompare(a.checkedAt)).map((r) => <ResultItem key={r.id} r={r} slug={slug} round={roundName.get(r.roundId) ?? ""} />)}
          {!fn.results.length ? <li className="text-sm text-muted">Chưa ai kiểm.</li> : null}
        </ul>
      </div>
      {editing ? <FunctionForm base={base} fn={fn} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload(); }} /> : null}
      {caseEdit ? <CaseForm base={base} functionId={fn.id} c={caseEdit === "new" ? null : caseEdit} onClose={() => setCaseEdit(null)} onSaved={() => { setCaseEdit(null); void reload(); }} /> : null}
      <ConfirmDialog open={!!caseGone} danger title="Lưu trữ kịch bản này?" message="Kịch bản ẩn khỏi danh sách. Dữ liệu không bị xoá." confirmLabel="Lưu trữ" onCancel={() => setCaseGone(null)}
        onConfirm={async () => { const r = await api(`${base}/cases/${caseGone}`, { method: "DELETE" }); if (!r.ok) return r.error; setCaseGone(null); await reload(); }} />
      <ConfirmDialog open={archiving} danger title="Lưu trữ chức năng này?" message="Chức năng ẩn khỏi danh mục và ma trận. Kết quả kiểm không bị xoá; nhập lại Excel có mã này thì hiện trở lại." confirmLabel="Lưu trữ" onCancel={() => setArchiving(false)}
        onConfirm={async () => { const r = await api(`${base}/functions/${fn.id}`, { method: "DELETE" }); if (!r.ok) return r.error; onClose(); await reload(); }} />
    </SidePanel>
  );
}

const DETAIL: [keyof Pick<Result, "missingData" | "missingAction" | "errorText" | "suggestion" | "note">, string][] = [["missingData", "Thiếu dữ liệu"], ["missingAction", "Thiếu thao tác"], ["errorText", "Lỗi"], ["suggestion", "Đề xuất"], ["note", "Ghi chú"]];

function ResultItem({ r, slug, round }: { r: Result; slug: string; round: string }) {
  const history = (Array.isArray(r.history) ? r.history : []) as unknown as { at: string; verdict: string | null; presence: string | null; note: string | null }[];
  return (
    <li className="rounded-lg border border-line px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2"><Sign status={cellStatus(r)} label="" /><strong>{r.testerName}</strong><span>{cellText(r)}</span><span className="text-[13px] text-muted">{round} · {formatDateTime(r.checkedAt)}{r.imported ? " · nhập từ Excel" : ""}</span></div>
      {r.recheck ? <p className="mt-1 text-[13px] font-medium text-brand">Đã sửa, cần kiểm lại</p> : r.staleStep ? <p className="mt-1 text-[13px] font-medium text-brand">Bước {r.staleStep} đã đổi sau lần kiểm này, nên xem lại</p> : null}
      {DETAIL.map(([k, l]) => r[k] ? <p key={k} className="mt-1 whitespace-pre-wrap break-words"><span className="text-muted">{l}:</span> {r[k]}</p> : null)}
      {r.feedbackId ? <Link href={`/board?project=${encodeURIComponent(slug)}&id=${r.feedbackId}`} className="mt-1 inline-block text-[13px] font-medium text-brand hover:underline">Xem góp ý đã báo</Link> : null}
      {history.length ? <details className="mt-1 text-[13px]"><summary className="cursor-pointer text-muted">Các lần trước ({history.length})</summary><ul className="mt-1 space-y-1">{[...history].reverse().map((h, i) => <li key={i}>{formatDateTime(h.at)}: {cellText(h)}{h.note ? `. ${h.note}` : ""}</li>)}</ul></details> : null}
    </li>
  );
}

function Choice<T extends string>({ legend, options, value, onChange }: { legend: string; options: readonly { id: T; label: string }[]; value: T | null; onChange: (v: T) => void }) {
  return (
    <fieldset className="text-sm">
      <legend className="mb-1 font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">{options.map((o) => <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)} className={`rounded-lg border px-3 py-1.5 transition ${value === o.id ? "border-brand bg-brand/12 font-medium text-brand" : "border-line hover:bg-surface-2"}`}>{o.label}</button>)}</div>
    </fieldset>
  );
}

function ResultForm({ base, fn, round, mine, reload }: { base: string; fn: Fn; round: Round; mine?: Result; reload: () => Promise<void> }) {
  const [presence, setPresence] = useState<Presence | null>((mine?.presence as Presence) ?? null);
  const [verdict, setVerdict] = useState<Verdict | null>((mine?.verdict as Verdict) ?? null);
  const [checks, setChecks] = useState<Record<string, Verdict>>((mine?.caseChecks as Record<string, Verdict> | null) ?? {});
  const [t, setT] = useState(() => Object.fromEntries(DETAIL.map(([k]) => [k, mine?.[k] ?? ""])));
  const [report, setReport] = useState(!mine?.feedbackId || mine.recheck);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function check(id: string, v: Verdict) {
    const n = { ...checks, [id]: v };
    setChecks(n);
    const s = verdictFromCases(n, fn.cases.map((c) => c.id));
    if (s) setVerdict(s);
  }
  async function save() {
    setBusy(true);
    const r = await api(`${base}/results`, { method: "PUT", body: { roundId: round.id, functionId: fn.id, presence, verdict, caseChecks: checks, ...t, createFeedback: verdict === "fail" && report } });
    setBusy(false);
    setError(r.ok ? null : r.error);
    if (r.ok) await reload();
  }
  const opts = VERDICTS.map((id) => ({ id, label: VERDICT_TEXT[id] }));
  return (
    <div className="space-y-3 rounded-xl border border-brand/40 p-4">
      <h3 className="font-semibold">Kết quả của tôi <span className="font-normal text-muted">({round.name})</span></h3>
      <Choice legend="Hệ thống đã có chức năng này chưa?" options={PRESENCES.map((id) => ({ id, label: PRESENCE_TEXT[id] }))} value={presence} onChange={setPresence} />
      {fn.cases.map((c, i) => <Choice key={c.id} legend={`Kịch bản ${i + 1}: ${c.title}`} options={opts} value={checks[c.id] ?? null} onChange={(v) => check(c.id, v)} />)}
      <Choice legend="Kết luận" options={opts} value={verdict} onChange={setVerdict} />
      {DETAIL.filter(([k]) => k === "note" || verdict !== "pass" || t[k]).map(([k, l]) => <Field key={k} label={k === "note" && verdict === "blocked" ? "Vì sao không kiểm được (bắt buộc)" : l}><Textarea rows={2} maxLength={10000} value={t[k]} onChange={(e) => setT((s) => ({ ...s, [k]: e.target.value }))} /></Field>)}
      {verdict === "fail" ? <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={report} onChange={(e) => setReport(e.target.checked)} /><span>Báo cho nhóm phát triển qua bảng góp ý. Nếu chức năng này đã có báo lỗi đang mở thì ghi thêm vào đó.</span></label> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button icon="save" disabled={busy || (!verdict && !presence) || (verdict === "blocked" && !t.note.trim())} onClick={() => void save()}>{busy ? "Đang lưu…" : "Lưu kết quả"}</Button>
    </div>
  );
}

const useText = (init: Record<string, string>) => {
  const [v, setV] = useState(init);
  return { v, bind: (k: string) => ({ value: v[k], onChange: (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value })) }) };
};

function FormModal({ title, ok, save, onClose, children }: { title: string; ok: boolean; save: () => Promise<string | null>; onClose: () => void; children: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() { setBusy(true); const e = await save(); setBusy(false); setError(e); }
  return (
    <Modal open size="lg" onClose={onClose} title={title} footer={<><Button variant="secondary" onClick={onClose}>Huỷ</Button><Button disabled={busy || !ok} onClick={() => void run()}>{busy ? <Spinner /> : null}Lưu</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
      {error ? <Alert tone="error" className="mt-3">{error}</Alert> : null}
    </Modal>
  );
}

function FunctionForm({ base, fn, onClose, onSaved }: { base: string; fn: Fn | null; onClose: () => void; onSaved: () => void }) {
  const { v, bind } = useText({ code: fn?.code ?? "", name: fn?.name ?? "", groupName: fn?.groupName ?? "", accounts: fn?.accounts ?? "", description: fn?.description ?? "", devState: fn?.devState ?? "open", devReply: fn?.devReply ?? "", howToCheck: fn?.howToCheck ?? "" });
  return (
    <FormModal title={fn ? "Sửa chức năng" : "Thêm chức năng"} ok={!!v.code.trim() && !!v.name.trim()} onClose={onClose}
      save={async () => {
        // Chỉ gửi trạng thái khi đổi: mỗi lần gửi "đã sửa" là một mốc mới và bắt mọi người kiểm lại.
        const { devState, ...rest } = v;
        const r = await api(fn ? `${base}/functions/${fn.id}` : `${base}/functions`, { method: fn ? "PATCH" : "POST", body: devState === fn?.devState ? rest : v });
        if (!r.ok) return r.error;
        onSaved();
        return null;
      }}>
      <Field label="Mã"><Input maxLength={40} {...bind("code")} /></Field>
      <Field label="Nhóm" hint="Để trống thì lấy phần đầu của mã."><Input maxLength={60} {...bind("groupName")} /></Field>
      <div className="sm:col-span-2"><Field label="Tên chức năng"><Input maxLength={300} {...bind("name")} /></Field></div>
      <Field label="Tài khoản sử dụng"><Input maxLength={1000} {...bind("accounts")} /></Field>
      <Field label="Tình trạng phát triển" hint="Chọn “Đã sửa” thì người từng báo chưa đạt được nhắc kiểm lại."><Select {...bind("devState")}>{DEV_STATES.map((d) => <option key={d} value={d}>{DEV_STATE_TEXT[d]}</option>)}</Select></Field>
      <div className="sm:col-span-2"><Field label="Mô tả"><Textarea rows={3} {...bind("description")} /></Field></div>
      <div className="sm:col-span-2"><Field label="Phản hồi của nhóm phát triển"><Textarea rows={3} {...bind("devReply")} /></Field></div>
      <div className="sm:col-span-2"><Field label="Cách kiểm tra lại"><Textarea rows={3} {...bind("howToCheck")} /></Field></div>
    </FormModal>
  );
}

function CaseForm({ base, functionId, c, onClose, onSaved }: { base: string; functionId: string; c: Fn["cases"][number] | null; onClose: () => void; onSaved: () => void }) {
  const { v, bind } = useText({ title: c?.title ?? "", account: c?.account ?? "", steps: c?.steps ?? "", expected: c?.expected ?? "" });
  return (
    <FormModal title={c ? "Sửa kịch bản" : "Thêm kịch bản"} ok={!!v.title.trim() && !!v.steps.trim() && !!v.expected.trim()} onClose={onClose}
      save={async () => { const r = await api(c ? `${base}/cases/${c.id}` : `${base}/cases`, { method: c ? "PATCH" : "POST", body: c ? v : { ...v, functionId } }); if (!r.ok) return r.error; onSaved(); return null; }}>
      <div className="sm:col-span-2"><Field label="Tên kịch bản"><Input maxLength={300} {...bind("title")} /></Field></div>
      <div className="sm:col-span-2"><Field label="Tài khoản dùng để kiểm" hint="Chỉ ghi loại tài khoản, không ghi mật khẩu."><Input maxLength={300} {...bind("account")} /></Field></div>
      <div className="sm:col-span-2"><Field label="Thao tác"><Textarea rows={4} {...bind("steps")} /></Field></div>
      <div className="sm:col-span-2"><Field label="Kết quả đúng"><Textarea rows={3} {...bind("expected")} /></Field></div>
    </FormModal>
  );
}

function RoundForm({ base, onClose, onSaved }: { base: string; onClose: () => void; onSaved: () => void }) {
  const { v, bind } = useText({ name: "", note: "", dueAt: "" });
  return (
    <FormModal title="Thêm đợt kiểm" ok={!!v.name.trim()} onClose={onClose} save={async () => { const r = await api(`${base}/rounds`, { body: { ...v, dueAt: v.dueAt || null } }); if (!r.ok) return r.error; onSaved(); return null; }}>
      <Field label="Tên đợt"><Input maxLength={120} {...bind("name")} /></Field>
      <Field label="Hạn"><Input type="date" {...bind("dueAt")} /></Field>
      <div className="sm:col-span-2"><Field label="Ghi chú"><Textarea rows={3} maxLength={2000} {...bind("note")} /></Field></div>
    </FormModal>
  );
}
