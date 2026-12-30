/** Logic thuần của vòng rà soát quy trình: chụp nội dung, so hai bản, tính tình trạng từng mục. Không đụng CSDL. */

/** Phần người rà soát phải đồng ý. Ghi nhận trên hệ thống và nguồn là ghi chú nội bộ của BA, không nằm trong bản duyệt. */
export const STEP_CONTENT = ["code", "actor", "action", "detail", "input", "output", "deadline", "nextCodes", "rejectTo", "mark"] as const;
export const PROCESS_CONTENT = ["code", "name", "description", "inputs", "outputs", "deadline", "rules", "mark"] as const;

export type Content = Record<string, string | string[] | null>;
type Row = Record<string, unknown>;

const take = (row: Row, keys: readonly string[]): Content => Object.fromEntries(keys.map((k) => [k, (row[k] ?? null) as Content[string]]));
export const stepContent = (s: object) => take(s as Row, STEP_CONTENT);
export const processContent = (p: object) => take(p as Row, PROCESS_CONTENT);
/** Quy trình chỉ có mã và tên thì không có gì để rà soát ở phần chung, trừ khi nó chưa có bước nào. */
export const needsGeneral = (p: Content, steps: number) => !steps || p.mark !== "keep" || ["description", "inputs", "outputs", "deadline", "rules"].some((k) => p[k]);

const norm = (v: unknown) => (Array.isArray(v) ? (v.length ? JSON.stringify(v) : "") : (v ?? "") === "" ? "" : JSON.stringify(v));
/** Các trường khác nhau giữa hai bản: { trường: [trước, sau] }. Rỗng, null và danh sách rỗng coi như nhau. */
export function contentDiff(before: Content, after: Content): Record<string, [Content[string], Content[string]]> {
  const out: Record<string, [Content[string], Content[string]]> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (norm(before[k]) !== norm(after[k])) out[k] = [before[k] ?? null, after[k] ?? null];
  return out;
}
export const sameContent = (a: Content, b: Content) => !Object.keys(contentDiff(a, b)).length;

export type Decision = { reviewerId: string; version: number; verdict: string; createdAt: Date | string };
export type ItemState = "agreed" | "returned" | "question" | "pending";
export const ITEM_STATES: readonly ItemState[] = ["agreed", "returned", "question", "pending"];
export const ITEM_STATE_TEXT: Record<ItemState, string> = { agreed: "Đã đồng ý", returned: "Bị trả lại", question: "Chờ làm rõ", pending: "Chờ rà soát" };

/** Quyết định đang có giá trị của từng người: lần mới nhất, và phải đúng bản đang xét. */
export function currentDecisions<D extends Decision>(version: number, decisions: readonly D[]): Map<string, D> {
  const out = new Map<string, D>();
  for (const d of decisions) {
    if (d.version !== version) continue;
    const old = out.get(d.reviewerId);
    if (!old || new Date(d.createdAt) >= new Date(old.createdAt)) out.set(d.reviewerId, d);
  }
  return out;
}

/**
 * Không lấy theo số đông: một người trả lại là bị trả lại; còn điểm cần xác nhận chưa trả lời thì chưa thể đồng ý;
 * đồng ý khi MỌI người rà soát của vòng đã đồng ý đúng bản này.
 */
export function itemState(item: { version: number; decisions: readonly Decision[] }, reviewers: readonly string[], openQuestions: number): ItemState {
  const cur = currentDecisions(item.version, item.decisions);
  const mine = reviewers.map((r) => cur.get(r)?.verdict);
  if (mine.includes("return")) return "returned";
  if (openQuestions) return "question";
  return mine.length && mine.every((v) => v === "agree") ? "agreed" : "pending";
}

/** Quy trình được duyệt khi còn ít nhất một mục, mọi mục đã đồng ý, và phần chung không còn điểm cần xác nhận. */
export const processApproved = (states: readonly ItemState[], openQuestions: number) => states.length > 0 && !openQuestions && states.every((s) => s === "agreed");
