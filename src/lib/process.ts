/** Logic thuần của bảng quy trình: nhãn, trạng thái bước, và xếp sơ đồ làn bơi từ các bước. */
import type { FnStatus } from "./testing";

export const MARKS = ["keep", "edit", "add", "remove"] as const;
export type Mark = (typeof MARKS)[number];
export const MARK_TEXT: Record<Mark, string> = { keep: "Giữ nguyên", edit: "Sửa", add: "Bổ sung", remove: "Thừa" };

export type SystemStatus = "yes" | "partial" | "no" | "unknown";
export const SYSTEM_TEXT: Record<SystemStatus, string> = { yes: "Đã có", partial: "Một phần", no: "Chưa có", unknown: "Chưa rõ" };

/** So mã bước không phân biệt khoảng trắng và hoa thường: "SĐH 1005" = "sđh1005". */
export const normCode = (c: string | null | undefined) => (c ?? "").normalize("NFC").replace(/\s+/g, "").toUpperCase();

/** Đọc mức đáp ứng từ câu ghi nhận bằng lời ("… ĐẠT MỘT PHẦN …"): lấy kết luận xuất hiện sớm nhất. */
export function statusFromNote(note: string | null | undefined): SystemStatus {
  if (!note) return "unknown";
  const s = note.normalize("NFC");
  const found: [number, SystemStatus][] = [];
  const add = (re: RegExp, st: SystemStatus) => { const m = re.exec(s); if (m) found.push([m.index, st]); };
  add(/ĐẠT MỘT PHẦN|[Đđ]áp ứng phần lớn|^\s*một phần/iu, "partial");
  add(/CHƯA CÓ|KHÔNG ĐẠT|CHƯA ĐẠT/u, "no");
  add(/^\s*(chưa có|chưa đạt|không đạt)/iu, "no");
  add(/(?<!KHÔNG |CHƯA )ĐẠT(?! MỘT PHẦN)/u, "yes");
  add(/^\s*(đạt|đã có|có)(?=[\s.,;:]|$)(?! một phần)/iu, "yes");
  found.sort((a, b) => a[0] - b[0]);
  return found[0]?.[1] ?? "unknown";
}

/** Trạng thái hệ thống của bước: từ kết quả kiểm của các chức năng nối với nó; chưa có kết quả thì theo câu ghi nhận. */
export function stepSystemStatus(functions: FnStatus[], note: string | null | undefined): SystemStatus {
  const known = functions.filter((f) => f !== "untested" && f !== "blocked");
  if (!known.length) return statusFromNote(note);
  if (known.length === functions.length && known.every((f) => f === "pass")) return "yes";
  return known.every((f) => f === "fail") ? "no" : "partial";
}

export type FlowStep = { id: string; code: string | null; actor: string; nextCodes: string[]; rejectTo: string | null; mark: string };
export type FlowNode = { id: string; lane: number; col: number };
export type FlowEdge = { from: string; to: string; kind: "declared" | "implied" | "reject" };
export type Flow = { lanes: string[]; nodes: FlowNode[]; edges: FlowEdge[]; cols: number; missing: string[]; /** Chưa bước nào khai bước tiếp: sơ đồ chưa cho biết thứ tự giữa các vai trò. */ undeclared: boolean };

/**
 * Xếp bước vào làn (vai trò) và cột (thứ tự). Bước đánh dấu "Thừa" không vẽ. Mũi tên:
 *  - declared: người dùng khai bước tiếp;
 *  - implied: chưa khai, chỉ nối theo thứ tự trong bảng. Khi cả quy trình chưa khai bước nào thì chỉ nối TRONG từng vai trò:
 *    bảng của nhóm phân tích xếp theo cột vai trò chứ không theo thời gian, nối chéo sẽ vẽ ra luồng sai;
 *  - reject: quay về khi không đạt.
 * Mã không tìm thấy trong quy trình được trả ở `missing` để màn hình nhắc sửa.
 */
export function layoutFlow(all: FlowStep[]): Flow {
  const steps = all.filter((s) => s.mark !== "remove");
  const byCode = new Map<string, string>();
  for (const s of steps) for (const part of [s.code ?? "", ...(s.code ?? "").split("/")]) {
    const k = normCode(part);
    if (k && !byCode.has(k)) byCode.set(k, s.id);
  }
  const lanes = [...new Set(steps.map((s) => s.actor))];
  const index = new Map(steps.map((s, i) => [s.id, i]));
  const edges: FlowEdge[] = [];
  const missing = new Set<string>();
  const undeclared = lanes.length > 1 && !steps.some((s) => s.nextCodes.some((c) => normCode(c)));
  steps.forEach((s, i) => {
    const targets = s.nextCodes.filter((c) => normCode(c));
    for (const c of targets) {
      const to = byCode.get(normCode(c));
      if (!to) missing.add(c);
      else if (to !== s.id && !edges.some((e) => e.from === s.id && e.to === to)) edges.push({ from: s.id, to, kind: "declared" });
    }
    const next = undeclared ? steps.slice(i + 1).find((x) => x.actor === s.actor) : steps[i + 1];
    if (!targets.length && next) edges.push({ from: s.id, to: next.id, kind: "implied" });
    if (s.rejectTo && normCode(s.rejectTo)) {
      const to = byCode.get(normCode(s.rejectTo));
      if (to) edges.push({ from: s.id, to, kind: "reject" });
      else missing.add(s.rejectTo);
    }
  });
  // Cột = đường đi dài nhất tính từ đầu, chỉ theo mũi tên đi tới (theo thứ tự bảng) nên vòng lặp không gây treo.
  const col = steps.map(() => 0);
  const forward = edges.filter((e) => e.kind !== "reject" && index.get(e.to)! > index.get(e.from)!);
  const taken = new Set<string>();
  steps.forEach((s, i) => {
    for (const e of forward) if (e.to === s.id) col[i] = Math.max(col[i], col[index.get(e.from)!] + 1);
    const lane = lanes.indexOf(s.actor);
    while (taken.has(`${lane}:${col[i]}`)) col[i]++;
    taken.add(`${lane}:${col[i]}`);
  });
  return {
    lanes,
    nodes: steps.map((s, i) => ({ id: s.id, lane: lanes.indexOf(s.actor), col: col[i] })),
    edges,
    cols: steps.length ? Math.max(...col) + 1 : 0,
    missing: [...missing],
    undeclared,
  };
}
