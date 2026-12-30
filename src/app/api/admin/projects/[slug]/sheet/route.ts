import { audit, importProcesses, importTests, loadProcesses, loadTesting, requireAnalysisApi } from "@/lib/analysis-db";
import { dup409, fail, json } from "@/lib/http";
import { SYSTEM_TEXT } from "@/lib/process";
import { parseProcessSheets, parseTestSheets, processSheets, testSheets } from "@/lib/sheet-import";
import { latestPerTester, personKeys } from "@/lib/testing";
import { readXlsx, writeXlsx, XLSX_MAX_BYTES, XlsxError } from "@/lib/xlsx";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };
const partOf = (kind: string | null) => (kind === "process" ? "processTable" : kind === "test" ? "testing" : null);

/** Tải Excel: ?kind=process, hoặc ?kind=test[&round=<id>] (bỏ trống = kết quả mới nhất của từng người). */
export async function GET(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const u = new URL(req.url).searchParams;
  const part = partOf(u.get("kind"));
  if (!part) return fail(400, "Thiếu ?kind=process|test");
  const a = await requireAnalysisApi(slug, "view", part);
  if (!a.ok) return a.response;
  let file: Buffer;
  if (part === "processTable") {
    file = writeXlsx(processSheets((await loadProcesses(a.projectId)).map((p) => ({ ...p, steps: p.steps.map((s) => ({ ...s, system: SYSTEM_TEXT[s.system], functions: s.functions.map((f) => f.code) })) }))));
  } else {
    const t = await loadTesting(a.projectId);
    const round = u.get("round");
    if (round && !t.rounds.some((r) => r.id === round)) return fail(404, "Không tìm thấy đợt kiểm");
    const rows = t.functions.flatMap((f) => latestPerTester(f.results.filter((r) => !round || r.roundId === round)).map((r) => ({ code: f.code, r })));
    // Một người có thể mang tên khác nhau ở các đợt: gom theo người, không theo tên.
    const keyOf = personKeys(t.functions.flatMap((f) => f.results));
    const people = new Map<string, { name: string; results: Map<string, (typeof rows)[number]["r"]> }>();
    for (const x of rows) {
      const k = keyOf(x.r);
      const p = people.get(k) ?? { name: x.r.testerName, results: new Map() };
      p.results.set(x.code, x.r);
      people.set(k, p);
    }
    for (const x of round ? t.rounds.find((r) => r.id === round)!.testers : []) {
      const k = keyOf({ testerId: x.id, testerName: x.name, testerAdminId: x.adminId });
      if (!people.has(k)) people.set(k, { name: x.name, results: new Map() });
    }
    file = writeXlsx(testSheets({ functions: t.functions, testers: [...people.values()].sort((x, y) => x.name.localeCompare(y.name, "vi")) }));
  }
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${part === "testing" ? "kiem-thu" : "quy-trinh"}-${slug}-${new Date().toISOString().slice(0, 10)}.xlsx"`, "Cache-Control": "no-store" },
  });
}

/** Nhập Excel (multipart: file, kind, apply=1 để ghi thật, round = tên đợt với kind=test). Không có apply thì chỉ xem trước. */
export const POST = dup409(async (req: Request, { params }: Ctx) => {
  const { slug } = await params;
  // Chặn tệp lớn trước khi đọc vào bộ nhớ; phải biết quyền trước khi đọc nội dung.
  const a = await requireAnalysisApi(slug, "write", "processTable", "testing");
  if (!a.ok) return a.response;
  if (Number(req.headers.get("content-length") ?? 0) > XLSX_MAX_BYTES + 100_000) return fail(413, "Tệp quá lớn (tối đa 8 MB)");
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const kind = String(form?.get("kind") ?? "");
  const part = partOf(kind);
  if (!part || !(file instanceof File)) return fail(400, "Cần tệp Excel (file) và kind=process|test");
  if (!a.features[part]) return fail(404, "Dự án chưa bật phần này");
  if (file.size > XLSX_MAX_BYTES) return fail(413, "Tệp quá lớn (tối đa 8 MB)");
  const dry = form?.get("apply") !== "1";
  // Kết quả kiểm là phán quyết của người: AI xem trước được nhưng không ghi được, kể cả qua Excel.
  if (part === "testing" && !dry && a.viaToken) return fail(403, "Kết quả kiểm phải do người nhập, không nhập bằng token");
  const by = a.viaToken ? { id: a.admin.id, name: "AI Agent" } : { id: a.admin.id, name: a.admin.name };
  try {
    const sheets = readXlsx(Buffer.from(await file.arrayBuffer()));
    if (part === "processTable") {
      const d = parseProcessSheets(sheets);
      const steps = d.processes.reduce((n, p) => n + p.steps.length, 0);
      if (!d.processes.length) return fail(422, d.warnings[0]);
      if (d.processes.length > 500 || steps > 5000) return fail(413, "Bảng quá lớn (tối đa 500 quy trình, 5000 bước)");
      const r = await importProcesses(a.projectId, d.processes, by, dry);
      if (!dry) await audit(a.admin, slug, "process.import", a.projectId, { file: file.name.slice(0, 200), count: r.count, viaToken: a.viaToken });
      return json({ dry, ...r, warnings: [...d.warnings, ...r.warnings] });
    }
    const d = parseTestSheets(sheets);
    if (!d.functions.length) return fail(422, d.warnings[0]);
    if (d.functions.length > 2000 || d.testers.length > 50) return fail(413, "Bảng quá lớn (tối đa 2000 chức năng, 50 người kiểm)");
    const round = String(form?.get("round") ?? "").trim().slice(0, 120);
    if (!round) return fail(400, "Cần tên đợt kiểm");
    const r = await importTests(a.projectId, round, d, dry);
    if ("error" in r) return fail(409, r.error as string);
    if (!dry) await audit(a.admin, slug, "test.import", a.projectId, { file: file.name.slice(0, 200), round, count: r.count, viaToken: a.viaToken });
    return json({ dry, ...r, warnings: [...d.warnings, ...r.warnings] });
  } catch (e) {
    if (e instanceof XlsxError) return fail(422, e.message);
    throw e;
  }
});
