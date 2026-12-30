/**
 * Chuyển giữa trang tính và dữ liệu của hub (logic thuần, không chạm DB).
 * Nhận hai kiểu bảng quy trình:
 *  - bảng của nhóm BA: mỗi mục một dòng (STT, NỘI DUNG), mỗi vai trò một cột, trong ô có mã bước (HV1001, KV01…),
 *    các dòng "10+" (bổ sung) và "10!" (thừa) nằm dưới mục 10;
 *  - mẫu phẳng do hub xuất: mỗi dòng một bước.
 * Và một kiểu bảng kiểm thử: mỗi người kiểm một trang tính, mỗi dòng một chức năng.
 * Không đoán thêm nội dung: chỗ nào không đọc được thì để trống và ghi vào `warnings`.
 */
import { MARK_TEXT, normCode, type Mark } from "./process";
import { DEV_STATE_TEXT, FN_STATUS_TEXT, PRESENCE_TEXT, VERDICT_TEXT, type DevState, type FnStatus, type Presence, type Verdict } from "./testing";
import type { OutCell, OutSheet, SheetData } from "./xlsx";

export type NoteDraft = { kind: "comment" | "question"; body: string; author: string; at: string | null; answer?: string | null };
/** `actor`/`mark` null = tệp không ghi: bước mới lấy mặc định, bước đã có trên hub giữ nguyên. */
export type StepDraft = {
  code: string | null; actor: string | null; action: string; detail: string | null; input: string | null; output: string | null; deadline: string | null;
  nextCodes: string[]; rejectTo: string | null; mark: Mark | null; source: string | null; systemNote: string | null; functionCodes: string[]; notes: NoteDraft[];
};
export type ProcessDraft = {
  code: string; name: string; section: string | null; description: string | null; itStatus: string | null; mark: Mark | null; source: string | null; systemNote: string | null;
  steps: StepDraft[]; notes: NoteDraft[];
};
export type ResultDraft = {
  functionCode: string; presence: Presence | null; verdict: Verdict | null; missingData: string | null; missingAction: string | null; errorText: string | null; suggestion: string | null; note: string | null;
};
export type FunctionDraft = { code: string; name: string; groupName: string | null; accounts: string | null; devState: DevState; devReply: string | null; howToCheck: string | null };

export const NO_ACTOR = "Chưa rõ vai trò";

const clean = (s: string | undefined) => (s ?? "").replace(/\u00a0/g, " ").split("\n").map((l) => l.trimEnd()).join("\n").trim();
/** Ô "không có gì" mà các nhóm hay ghi. */
const value = (s: string | undefined): string | null => {
  const t = clean(s);
  return !t || /^([-–—/.]|n\/?a)$/i.test(t) ? null : t;
};
const head = (s: string | undefined) => clean(s).normalize("NFC").toLowerCase().replace(/\s+/g, " ");
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join("\n\n") || null;

export function parseMark(s: string | null | undefined): Mark | null {
  const t = head(s ?? "");
  if (/thừa|xoá|xóa/.test(t)) return "remove";
  if (/bổ sung|thêm/.test(t)) return "add";
  if (/sửa/.test(t)) return "edit";
  if (/giữ/.test(t)) return "keep";
  return null;
}

/** Ngày trong tiêu đề cột ("24/12/2026" hoặc "20261223"), trả ISO theo giờ Việt Nam. */
export function dateIn(s: string): string | null {
  const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const [y, mo, d] = m ? [m[3], m[2], m[1]] : (s.match(/\b(20\d{2})(\d{2})(\d{2})\b/)?.slice(1) ?? []);
  if (!y || Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) return null;
  return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}T00:00:00+07:00`;
}

/** Tách ô của một cột vai trò thành các bước theo mã đứng đầu dòng. Chữ trước mã đầu tiên thuộc về bước đầu. */
export function splitCell(text: string): { code: string | null; text: string }[] {
  const out: { code: string | null; text: string }[] = [];
  let lead = "";
  for (const line of clean(text).split("\n")) {
    const m = line.match(/^\s*([A-ZĐ]{1,4}\s?\d{2,4}[A-Z]?(?:_\d{1,3})?)\s*(?:$|[-–—:.]\s*(.*)$)/u);
    if (m) out.push({ code: m[1].trim(), text: m[2] ?? "" });
    else if (out.length) out[out.length - 1].text += `\n${line}`;
    else lead += `${line}\n`;
  }
  lead = lead.trim();
  if (!out.length) return lead ? [{ code: null, text: lead }] : [];
  if (lead) out[0].text = `${out[0].text.trim()}\n${lead}`;
  return out.map((s) => ({ code: s.code, text: s.text.trim() })).filter((s) => s.text || s.code);
}

/** Dòng đầu làm thao tác; dài thì phần đầy đủ nằm ở mô tả. */
function short(text: string): { action: string; detail: string | null } {
  const first = text.split("\n").find((l) => l.trim())?.trim() ?? "";
  const action = cut(first, 160);
  return { action, detail: action === text.trim() ? null : text.trim() };
}

const blankStep = (p: Partial<StepDraft> & { actor: string | null; action: string }): StepDraft => ({
  code: null, detail: null, input: null, output: null, deadline: null, nextCodes: [], rejectTo: null, mark: null, source: null, systemNote: null, functionCodes: [], notes: [], ...p,
});

const codes = (s: string | null) => (s ?? "").split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 20);

const ROLE_WORD = /(^|[\s/(])(cb|cán bộ|gv|hv|kv|sv|sđh|khoa|viện|phòng|ban|đơn vị|giảng viên|học viên|sinh viên|thư ký|bộ phận|quản trị|lãnh đạo|chuyên viên|người)(?=$|[\s/,)])/iu;
const COMMENT_COL = /ý kiến|comment|nhận xét|đề xuất|trao đổi|góp ý/;

function findHeader(rows: string[][], need: (h: string[]) => boolean): number {
  for (let i = 0; i < Math.min(rows.length, 30); i++) if (need(rows[i].map(head))) return i;
  return -1;
}

export function parseProcessSheets(sheets: SheetData[]): { processes: ProcessDraft[]; warnings: string[] } {
  const processes: ProcessDraft[] = [];
  const warnings: string[] = [];
  const by = new Map<string, ProcessDraft>();
  const ensure = (code: string, name: string, section: string | null) => {
    const k = normCode(code);
    let p = by.get(k);
    if (!p) {
      p = { code: cut(code, 40), name: cut(name, 300), section, description: null, itStatus: null, mark: null, source: null, systemNote: null, steps: [], notes: [] };
      by.set(k, p);
      processes.push(p);
    }
    return p;
  };

  for (const sheet of sheets) {
    const flat = findHeader(sheet.rows, (h) => h.includes("mã quy trình") && h.includes("vai trò") && h.includes("thao tác"));
    if (flat >= 0) { parseFlat(sheet, flat, ensure); continue; }
    const at = findHeader(sheet.rows, (h) => h.includes("stt") && h.some((x) => x === "nội dung"));
    if (at >= 0) parseRoleTable(sheet, at, ensure, warnings);
  }
  if (!processes.length) warnings.push("Không tìm thấy bảng quy trình: cần một dòng tiêu đề có cột STT và NỘI DUNG, hoặc mẫu do hub xuất ra.");
  return { processes, warnings };
}

type Ensure = (code: string, name: string, section: string | null) => ProcessDraft;

function parseFlat(sheet: SheetData, at: number, ensure: Ensure) {
  const h = sheet.rows[at].map(head);
  const col = (n: string) => h.indexOf(n);
  for (const row of sheet.rows.slice(at + 1)) {
    const g = (n: string) => (col(n) < 0 ? null : value(row[col(n)]));
    const code = g("mã quy trình");
    if (!code) continue;
    const p = ensure(code, g("tên quy trình") ?? `Mục ${code}`, g("nhóm"));
    const action = g("thao tác");
    if (!action) {
      p.description = g("mô tả") ?? p.description;
      p.mark = parseMark(g("đánh dấu")) ?? p.mark;
      p.source = g("nguồn") ?? p.source;
      p.systemNote = g("ghi nhận hệ thống") ?? p.systemNote;
      continue;
    }
    p.steps.push(blankStep({
      code: g("mã bước"), actor: g("vai trò"), action: cut(action, 300), detail: g("mô tả"), input: g("đầu vào"), output: g("đầu ra"), deadline: g("thời hạn"),
      nextCodes: codes(g("bước tiếp")), rejectTo: g("không đạt thì về"), mark: parseMark(g("đánh dấu")), source: g("nguồn"), systemNote: g("ghi nhận hệ thống"), functionCodes: codes(g("chức năng")),
    }));
  }
}

function parseRoleTable(sheet: SheetData, at: number, ensure: Ensure, warnings: string[]) {
  const titles = sheet.rows[at].map(clean);
  const h = titles.map(head);
  const find = (re: RegExp) => h.findIndex((x) => re.test(x));
  const c = {
    stt: h.indexOf("stt"), name: h.indexOf("nội dung"), it: find(/^hiện trạng/), memo: find(/^ghi chú/), plan: find(/^chức năng dự kiến/), desc: h.indexOf("mô tả"),
    shared: find(/^mô tả chung/), mark: find(/^đánh dấu/), how: find(/^mô tả bước/), source: find(/^nguồn/), ask: find(/^cần xác nhận/), sys: find(/^xác nhận trên hệ thống/),
  };
  const known = new Set(Object.values(c).filter((i) => i >= 0));
  const comments = h.map((x, i) => i).filter((i) => !known.has(i) && COMMENT_COL.test(h[i]));
  // Cột vai trò nằm giữa phần nội dung và cột "Đánh dấu"; còn lại (không nhận ra) thì báo để người nhập biết.
  const end = c.mark >= 0 ? c.mark : h.length;
  const roles = h.map((x, i) => i).filter((i) => h[i] && !known.has(i) && !comments.includes(i) && i > c.name && i < end);
  const ignored = h.map((x, i) => i).filter((i) => h[i] && !known.has(i) && !comments.includes(i) && !roles.includes(i));
  if (ignored.length) warnings.push(`Trang «${sheet.name}»: không nhập các cột chưa nhận ra: ${ignored.map((i) => titles[i].replace(/\s+/g, " ")).join(", ")}.`);
  if (!roles.length) warnings.push(`Trang «${sheet.name}»: không thấy cột vai trò nào (vd. Học viên, Giảng viên).`);

  const rows = sheet.rows.slice(at + 1);
  // Tiền tố mã (HV, KV…) thuộc vai trò nào: đếm trong chính các cột vai trò, để gán mã gặp ở cột "Mô tả".
  const prefix = (code: string) => normCode(code).match(/^[A-ZĐ]+/u)?.[0] ?? "";
  const votes = new Map<string, Map<string, number>>();
  for (const i of roles) {
    const self = normCode(titles[i]);
    votes.set(self, (votes.get(self) ?? new Map()).set(titles[i], 1000));
    for (const r of rows) for (const s of splitCell(r[i] ?? "")) if (s.code) {
      const m = votes.get(prefix(s.code)) ?? new Map<string, number>();
      votes.set(prefix(s.code), m.set(titles[i], (m.get(titles[i]) ?? 0) + 1));
    }
  }
  const actorOf = (code: string) => [...(votes.get(prefix(code)) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  /** Chữ đứng trước dấu hai chấm chỉ được coi là vai trò khi nó gọi tên người hay đơn vị; viết tắt quen thuộc đưa về tên cột. */
  const roleOf = (s: string | undefined): string | null => {
    if (!s) return null;
    const near = roles.map((i) => titles[i]).filter((t) => head(t).startsWith(head(s)));
    if (near.length === 1) return near[0];
    return !ROLE_WORD.test(s) || /^(sau|khi|nếu|trước)\s/iu.test(s) ? null : (/^[A-ZĐ]{2,4}$/u.test(s) && actorOf(s)) || s;
  };

  let section: string | null = null;
  let current: ProcessDraft | null = null;
  for (const row of rows) {
    const g = (i: number) => (i < 0 ? null : value(row[i]));
    const stt = g(c.stt), content = g(c.name);
    if (!stt && !content) {
      if (current && row.some((x) => value(x))) warnings.push(`Mục ${current.code}: có một dòng không có STT và nội dung, chưa nhập.`);
      continue;
    }
    if (stt && !content && !/^\d/.test(stt)) { section = cut(stt.replace(/\s+/g, " "), 200); current = null; continue; }
    const base = stt?.match(/^(\d+)(?:[.,]0+)?([A-Z]?)/u);
    const code = base ? `${base[1]}${base[2]}` : (stt ?? "");
    const extra = /[+!]/.test(stt ?? "") || !stt;
    const mark = parseMark(g(c.mark));
    const notes: NoteDraft[] = [];
    const ask = g(c.ask);
    if (ask) notes.push({ kind: "question", body: ask, author: "Bảng Excel", at: null });
    for (const i of comments) {
      const body = g(i);
      if (body) notes.push({ kind: "comment", body, author: authorOf(titles[i]), at: dateIn(titles[i]) });
    }

    if (extra) {
      const p = code ? ensure(code, `Mục ${code}`, section) : current;
      if (!p) { warnings.push(`Bỏ qua dòng «${cut(content ?? "", 60)}»: không biết thuộc mục nào.`); continue; }
      const title = (content ?? "").replace(/^\s*\[[^\]]*\]\s*/, "").trim();
      const m = title.match(/^([A-ZĐ]{1,4}\d+[a-z]?\*?(?:\s?\/\s?[A-ZĐ]{1,4}\d+[a-z]?\*?)*)\s*[-–—:]?\s+([\s\S]+)$/u);
      const how = g(c.how);
      const who = roleOf(how?.match(/^([^:.\n]{2,40}):/)?.[1].trim());
      const { action, detail } = short(m ? m[2].replace(/^[-–—:]\s*/, "") : title);
      p.steps.push(blankStep({
        code: m ? m[1].replace(/\s/g, "") : null, actor: who, action, detail: join(detail, how), mark: mark ?? (/!/.test(stt ?? "") ? "remove" : "add"), source: g(c.source), systemNote: g(c.sys), notes,
      }));
      continue;
    }

    const lines = (content ?? "").split("\n");
    const p = ensure(code, lines[0].trim() || `Mục ${code}`, section);
    current = p;
    const label = (t: string, v: string | null) => (v ? `${t}: ${v}` : null);
    p.section = section;
    p.itStatus = g(c.it);
    p.mark = mark;
    p.source = g(c.source);
    p.systemNote = g(c.sys);
    p.notes.push(...notes);
    const seen = new Set(p.steps.map((s) => normCode(s.code)).filter(Boolean));
    const pushSteps = (i: number, actor: string | null) => {
      const cell = g(i);
      if (!cell || /^không( tham gia| có)?$/i.test(cell)) return;
      for (const s of splitCell(cell)) {
        const who = actor ?? (s.code ? actorOf(s.code) : null);
        const k = normCode(s.code);
        // Cột mô tả chung hay lặp lại mã đã có ở cột vai trò; đoạn không có mã ở đó là lời mô tả, không phải bước.
        if (!who || (k && seen.has(k))) continue;
        if (k) seen.add(k);
        const { action, detail } = short(s.text || s.code!);
        p.steps.push(blankStep({ code: s.code, actor: who, action, detail, mark: p.mark === "remove" ? "remove" : null, source: p.source }));
      }
    };
    pushSteps(c.desc, null);
    for (const i of roles) pushSteps(i, titles[i]);
    pushSteps(c.shared, null);
    p.description = join(lines.slice(1).join("\n").trim(), label("Ghi chú", g(c.memo)), label("Chức năng dự kiến", g(c.plan)), !/^[A-ZĐ]{1,4}\s?\d{2,}/u.test(g(c.desc) ?? "") && label("Mô tả", g(c.desc)), label("Mô tả thao tác", g(c.how)));
  }
}

/** "An comment 06/01/2026" → "An"; "Ý kiến của Phòng A 05/01/2026" → "Phòng A". */
function authorOf(title: string): string {
  const t = title.replace(/\d{1,2}\/\d{1,2}\/\d{4}|\b20\d{6}\b/g, " ").replace(/ý kiến( của)?|comment|nhận xét( của)?|góp ý( của)?|trao đổi/giu, " ").replace(/\s+/g, " ").trim();
  return cut(t || "Bảng Excel", 80);
}

// ── Kiểm thử ────────────────────────────────────────────────────────────────────────────────────

export function parseVerdict(s: string | null | undefined): Verdict | null {
  const t = head(s ?? "");
  if (/^không kiểm|^chưa kiểm được/.test(t)) return "blocked";
  if (/^(chưa|không) đạt/.test(t)) return "fail";
  return /^đạt(?! một phần)/.test(t) ? "pass" : null;
}
export function parsePresence(s: string | null | undefined): Presence | null {
  const t = head(s ?? "");
  if (/^một phần|^có một phần/.test(t)) return "partial";
  if (/^chưa|^không/.test(t)) return "no";
  return /^(đã )?có/.test(t) ? "yes" : null;
}
export function parseDevState(s: string | null | undefined): DevState {
  const t = head(s ?? "");
  if (/chưa xây|ngoài (phạm vi|đợt)/.test(t)) return "out_of_scope";
  if (/^đang/.test(t)) return "fixing";
  return /^đã (sửa|bổ sung|xong|khắc phục|hoàn thành)/.test(t) ? "fixed" : "open";
}

export function parseTestSheets(sheets: SheetData[]): { functions: FunctionDraft[]; testers: { name: string; results: ResultDraft[] }[]; warnings: string[] } {
  const functions = new Map<string, FunctionDraft>();
  const testers: { name: string; results: ResultDraft[] }[] = [];
  const warnings: string[] = [];
  const skipped: string[] = [];
  const shortName = (s: string) => cut(s.replace(/^KT\s+\S+\s+(?=\S)/iu, "").trim() || s, 80);
  for (const sheet of sheets) {
    const at = findHeader(sheet.rows, (h) => h.includes("mã chức năng") && h.includes("tên chức năng"));
    // Trang tổng hợp cũng có hai cột đó nhưng không có cột trạng thái/kết quả của một người: bỏ qua.
    if (at < 0 || !sheet.rows[at].map(head).some((x) => /^trạng thái|kiểm tra lại \(|^kết quả kiểm/.test(x))) { skipped.push(sheet.name); continue; }
    const h = sheet.rows[at].map(head);
    const find = (re: RegExp) => h.findIndex((x) => re.test(x));
    const c = {
      code: h.indexOf("mã chức năng"), name: h.indexOf("tên chức năng"), acc: find(/^tài khoản/), presence: find(/^trạng thái/), data: find(/^dữ liệu/), act: find(/^hoạt động(?! lỗi)/), err: find(/^hoạt động lỗi/), sug: find(/^đề xuất/),
      dev: find(/^tình trạng/), reply: find(/^phản hồi/), how: find(/^cách kiểm tra lại/), verdict: find(/kiểm tra lại \(|^kết quả kiểm/), note: find(/^ghi chú/),
    };
    const known = new Set(Object.values(c));
    const other = h.map((x, i) => i).filter((i) => h[i] && !known.has(i));
    const results: ResultDraft[] = [];
    const seen = new Set<string>(), repeated = new Set<string>();
    for (const row of sheet.rows.slice(at + 1)) {
      const g = (i: number) => (i < 0 ? null : value(row[i]));
      const code = g(c.code), name = g(c.name);
      if (!code || !name || code.length > 40) continue;
      if (seen.has(normCode(code))) { repeated.add(code); continue; }
      seen.add(normCode(code));
      if (!functions.has(normCode(code))) {
        const dev = g(c.dev), reply = g(c.reply);
        // Nhãn chuẩn của hub ("Đã sửa"…) đã nằm ở devState; ghép vào phản hồi thì mỗi lần xuất/nhập lại dài thêm.
        const devNote = dev && (Object.values(DEV_STATE_TEXT) as string[]).includes(dev.trim()) ? null : dev;
        functions.set(normCode(code), { code, name: cut(name, 300), groupName: code.includes(".") ? code.split(".")[0] : null, accounts: g(c.acc), devState: parseDevState(dev), devReply: devNote && reply ? `${devNote}: ${reply}` : (devNote ?? reply), howToCheck: g(c.how) });
      }
      // Cột riêng của một người (vd. kiểm tra chéo) giữ nguyên trong ghi chú kèm tên cột, không bỏ mất.
      const note = join(g(c.note), ...other.map((i) => { const v = g(i); return v ? `${clean(sheet.rows[at][i]).replace(/\s+/g, " ")}: ${v}` : null; }));
      const r: ResultDraft = { functionCode: code, presence: parsePresence(g(c.presence)), verdict: parseVerdict(g(c.verdict)), missingData: g(c.data), missingAction: g(c.act), errorText: g(c.err), suggestion: g(c.sug), note };
      if (r.presence || r.verdict || r.missingData || r.missingAction || r.errorText || r.suggestion || r.note) results.push(r);
    }
    if (repeated.size) warnings.push(`Trang «${sheet.name}»: mã ${[...repeated].join(", ")} lặp lại, chỉ lấy dòng đầu.`);
    // «KT SV1 An» và «KT SV2 An» là hai người: trùng tên rút gọn thì giữ tên trang đầy đủ.
    const short = shortName(sheet.name);
    testers.push({ name: sheets.filter((s) => shortName(s.name) === short).length > 1 ? cut(sheet.name, 80) : short, results });
  }
  if (!functions.size) warnings.push("Không tìm thấy trang kiểm thử nào: cần dòng tiêu đề có cột «Mã chức năng» và «Tên chức năng».");
  else if (skipped.length) warnings.push(`Không nhập các trang không phải bảng kiểm thử: ${skipped.join(", ")}.`);
  return { functions: [...functions.values()], testers, warnings };
}

// ── Xuất ────────────────────────────────────────────────────────────────────────────────────────

const MARK_STYLE = { keep: "green", edit: "yellow", add: "yellow", remove: "red" } as const;

export type ProcessOut = {
  code: string; name: string; section: string | null; description: string | null; mark: string; source: string | null; systemNote: string | null; notes: NoteOut[];
  steps: { code: string | null; actor: string; action: string; detail: string | null; input: string | null; output: string | null; deadline: string | null; nextCodes: string[]; rejectTo: string | null; mark: string; source: string | null; systemNote: string | null; system: string; functions: string[]; notes: NoteOut[] }[];
};
type NoteOut = { kind: string; body: string; authorName: string; createdAt: Date; answer: string | null; answeredBy: string | null };

const day = (d: Date) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
const notesText = (ns: NoteOut[], kind: string) =>
  ns.filter((n) => n.kind === kind).map((n) => `${n.authorName} (${day(n.createdAt)}): ${n.body}${n.answer ? `\n→ ${n.answeredBy ?? ""}: ${n.answer}` : ""}`).join("\n\n");

const PROCESS_HEAD = ["Mã quy trình", "Tên quy trình", "Nhóm", "Mã bước", "Vai trò", "Thao tác", "Mô tả", "Đầu vào", "Đầu ra", "Thời hạn", "Bước tiếp", "Không đạt thì về", "Đánh dấu", "Nguồn", "Chức năng", "Trên hệ thống", "Ghi nhận hệ thống", "Cần xác nhận", "Trao đổi"];

export function processSheets(ps: ProcessOut[]): OutSheet[] {
  const mark = (m: string): OutCell => ({ v: MARK_TEXT[m as Mark] ?? m, s: MARK_STYLE[m as Mark] ?? "plain" });
  const rows: OutCell[][] = [PROCESS_HEAD];
  for (const p of ps) {
    rows.push([p.code, p.name, p.section, null, null, null, p.description, null, null, null, null, null, mark(p.mark), p.source, null, null, p.systemNote, notesText(p.notes, "question"), notesText(p.notes, "comment")]);
    for (const s of p.steps)
      rows.push([p.code, p.name, p.section, s.code, s.actor, s.action, s.detail, s.input, s.output, s.deadline, s.nextCodes.join(", "), s.rejectTo, mark(s.mark), s.source, s.functions.join(", "), s.system, s.systemNote, notesText(s.notes, "question"), notesText(s.notes, "comment")]);
  }
  return [
    { name: "Quy trình", widths: [9, 28, 18, 11, 18, 40, 50, 24, 24, 16, 14, 14, 13, 24, 16, 14, 40, 40, 40], rows },
    { name: "Chú giải màu", widths: [18, 60], rows: [["Đánh dấu", "Ý nghĩa"], [mark("keep"), "Đúng như hiện nay, không đổi"], [mark("edit"), "Có trong bảng gốc nhưng cần sửa"], [mark("add"), "Chưa có trong bảng gốc, cần thêm"], [mark("remove"), "Có thể bỏ, giữ lại để đối chiếu cho tới khi chốt"]] },
  ];
}

export type TestOut = {
  functions: { code: string; name: string; accounts: string | null; devState: string; devReply: string | null; howToCheck: string | null; status: FnStatus }[];
  testers: { name: string; results: Map<string, { presence: string | null; verdict: string | null; missingData: string | null; missingAction: string | null; errorText: string | null; suggestion: string | null; note: string | null }> }[];
};

const TEST_HEAD = ["Mã chức năng", "Tên chức năng", "Tài khoản sử dụng", "Trạng thái (Có chức năng hay chưa)", "Dữ liệu (Thiếu thông tin gì)", "Hoạt động (Thao tác gì chưa có)", "Hoạt động lỗi (Thao tác gì có nhưng bị lỗi)", "Đề xuất (Bổ sung/ sửa điều gì)", "Tình trạng", "Phản hồi của nhóm phát triển", "Cách kiểm tra lại", "SV kiểm tra lại (Đạt / Chưa đạt / Không kiểm được)", "Ghi chú của SV sau khi kiểm tra lại"];

export function testSheets(d: TestOut): OutSheet[] {
  const v = (x: string | null | undefined): OutCell => (x ? { v: VERDICT_TEXT[x as Verdict] ?? x, s: x === "pass" ? "green" : x === "fail" ? "red" : "yellow" } : null);
  const p = (x: string | null | undefined) => (x ? (PRESENCE_TEXT[x as Presence] ?? x) : null);
  const summary: OutCell[][] = [["Mã chức năng", "Tên chức năng", "Kết luận chung", "Phía phát triển", ...d.testers.map((t) => t.name)]];
  for (const f of d.functions) summary.push([f.code, f.name, FN_STATUS_TEXT[f.status], DEV_STATE_TEXT[f.devState as DevState] ?? f.devState, ...d.testers.map((t) => { const r = t.results.get(f.code); return r?.verdict ? v(r.verdict) : p(r?.presence); })]);
  return [
    { name: "Tổng hợp", widths: [13, 44, 16, 16, ...d.testers.map(() => 18)], rows: summary },
    ...d.testers.map((t) => ({
      name: t.name,
      widths: [13, 40, 26, 16, 34, 34, 34, 34, 16, 36, 36, 18, 36],
      rows: [TEST_HEAD, ...d.functions.map((f): OutCell[] => {
        const r = t.results.get(f.code);
        return [f.code, f.name, f.accounts, p(r?.presence), r?.missingData, r?.missingAction, r?.errorText, r?.suggestion, DEV_STATE_TEXT[f.devState as DevState] ?? f.devState, f.devReply, f.howToCheck, v(r?.verdict), r?.note];
      })],
    })),
  ];
}
