/** Logic thuần của phần kiểm thử: nhãn, trạng thái chức năng, ô lệch ý, danh sách cần kiểm lại. */

export const VERDICTS = ["pass", "fail", "blocked"] as const;
export type Verdict = (typeof VERDICTS)[number];
export const VERDICT_TEXT: Record<Verdict, string> = { pass: "Đạt", fail: "Chưa đạt", blocked: "Không kiểm được" };

export const PRESENCES = ["yes", "partial", "no"] as const;
export type Presence = (typeof PRESENCES)[number];
export const PRESENCE_TEXT: Record<Presence, string> = { yes: "Có", partial: "Một phần", no: "Chưa có" };

export const DEV_STATES = ["open", "fixing", "fixed", "out_of_scope"] as const;
export type DevState = (typeof DEV_STATES)[number];
export const DEV_STATE_TEXT: Record<DevState, string> = { open: "Chưa xử lý", fixing: "Đang sửa", fixed: "Đã sửa", out_of_scope: "Ngoài phạm vi" };

export type ResultLite = { testerId: string; testerName?: string; testerAdminId?: string | null; roundId: string; verdict: string | null; presence: string | null; checkedAt: string | Date };
export type FnLite = { devState: string; fixedAt: string | Date | null };

export const FN_STATUSES = ["pass", "partial", "fail", "blocked", "untested"] as const;
export type FnStatus = (typeof FN_STATUSES)[number];
export const FN_STATUS_TEXT: Record<FnStatus, string> = { pass: "Đạt", partial: "Đạt một phần", fail: "Chưa đạt", blocked: "Không kiểm được", untested: "Chưa kiểm" };

const time = (d: string | Date) => new Date(d).getTime();

type Person = Pick<ResultLite, "testerId" | "testerName" | "testerAdminId">;
/**
 * Khoá nhận ra một người qua nhiều đợt (mỗi đợt là một dòng người kiểm riêng): theo tài khoản khi đã gắn, không thì theo tên.
 * Tên chưa gắn mà trùng với một dòng đã gắn tài khoản thì coi là cùng người.
 */
export function personKeys(all: Person[]): (r: Person) => string {
  const linked = new Map(all.filter((r) => r.testerAdminId).map((r) => [r.testerName ?? r.testerId, r.testerAdminId!]));
  return (r) => { const name = r.testerName ?? r.testerId; const id = r.testerAdminId ?? linked.get(name); return id ? `@${id}` : name; };
}

/** Mỗi người kiểm chỉ tính kết quả mới nhất. */
export function latestPerTester<R extends ResultLite>(results: R[]): R[] {
  const keyOf = personKeys(results);
  const by = new Map<string, R>();
  for (const r of results) {
    const k = keyOf(r);
    const cur = by.get(k);
    if (!cur || time(r.checkedAt) > time(cur.checkedAt)) by.set(k, r);
  }
  return [...by.values()];
}

/**
 * Trạng thái chung của một chức năng. Ưu tiên phán quyết Đạt/Chưa đạt; chưa ai phán quyết thì dựa vào nhận định
 * "đã có chức năng chưa". "Có" đơn thuần không đủ để coi là đạt.
 */
export function functionStatus(results: ResultLite[]): FnStatus {
  const rs = latestPerTester(results);
  const v = rs.map((r) => r.verdict).filter(Boolean);
  if (v.some((x) => x === "pass" || x === "fail")) {
    if (!v.includes("fail")) return "pass";
    return v.includes("pass") ? "partial" : "fail";
  }
  if (v.length) return "blocked";
  const p = rs.map((r) => r.presence).filter(Boolean);
  if (!p.length || p.every((x) => x === "yes")) return "untested";
  return p.every((x) => x === "no") ? "fail" : "partial";
}

/** Hai người trở lên cho kết quả khác nhau trên cùng chức năng, cùng đợt. "Không kiểm được" không phải một ý kiến nên không tính. */
export function isConflict(results: Pick<ResultLite, "verdict" | "presence">[]): boolean {
  const v = new Set(results.map((r) => r.verdict).filter(Boolean));
  if (v.size) { v.delete("blocked"); return v.size > 1; }
  return new Set(results.map((r) => r.presence).filter(Boolean)).size > 1;
}

/** Đã sửa sau lần kiểm gần nhất của người này, hoặc họ chưa phán quyết lần nào: phải kiểm lại. */
export function needsRecheck(fn: FnLite, r: Pick<ResultLite, "verdict" | "checkedAt"> | null | undefined): boolean {
  if (fn.devState !== "fixed" || !fn.fixedAt || !r) return false;
  return !r.verdict || (r.verdict !== "pass" && time(r.checkedAt) < time(fn.fixedAt));
}

/** Còn người báo chưa đạt mà phía phát triển chưa sửa (hoặc đã sửa nhưng kiểm lại vẫn chưa đạt). */
export function waitsForDev(fn: FnLite, results: ResultLite[]): boolean {
  if (fn.devState === "out_of_scope") return false;
  const bad = latestPerTester(results).filter((r) => r.verdict === "fail" || (!r.verdict && (r.presence === "no" || r.presence === "partial")));
  return bad.some((r) => fn.devState !== "fixed" || !needsRecheck(fn, r));
}

/** Kết quả gợi ý từ các kịch bản đã đánh dấu: có một kịch bản hỏng là chưa đạt. */
export function verdictFromCases(checks: Record<string, string>, caseIds: string[]): Verdict | null {
  const v = caseIds.map((id) => checks[id]).filter(Boolean);
  if (v.includes("fail")) return "fail";
  if (!caseIds.length || v.length < caseIds.length) return null;
  return v.includes("blocked") ? "blocked" : "pass";
}

/** `source` của góp ý sinh từ kết quả kiểm thử. */
export const TEST_SOURCE = "test";
export const functionRef = (code: string) => `function:${code}`.slice(0, 200);
