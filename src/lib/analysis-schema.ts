import { z } from "zod";
import { MARKS } from "./process";
import { DEV_STATES, PRESENCES, VERDICTS } from "./testing";

/** Ô chữ tuỳ chọn: chuỗi rỗng lưu thành null. */
const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable();
const name = (max: number) => z.string().trim().min(1, "Không được để trống").max(max);
const code = z.string().trim().min(1, "Cần có mã").max(40);

const process = { code, name: name(300), section: text(200), description: text(20000), inputs: text(4000), outputs: text(4000), deadline: text(1000), rules: text(20000), itStatus: text(4000), mark: z.enum(MARKS), source: text(1000), systemNote: text(20000) };
export const processCreate = z.object(process).partial().required({ code: true, name: true });
export const processPatch = z.object({ ...process, position: z.number().int().min(0).max(1_000_000) }).partial();

const step = {
  code: text(40), actor: name(120), action: name(300), detail: text(20000), input: text(4000), output: text(4000), deadline: text(1000),
  nextCodes: z.array(code).max(20), rejectTo: text(40), mark: z.enum(MARKS), source: text(1000), systemNote: text(20000),
};
const links = { functionIds: z.array(z.string().max(40)).max(100) };
export const stepCreate = z.object({ ...step, ...links, processId: z.string().max(40) }).partial().required({ processId: true, actor: true, action: true });
export const stepPatch = z.object({ ...step, ...links, move: z.enum(["up", "down"]) }).partial();

export const noteCreate = z.object({ processId: z.string().max(40), stepId: z.string().max(40).optional(), kind: z.enum(["comment", "question"]).default("comment"), body: name(10000), askWho: text(120).optional() });
export const noteAnswer = z.object({ answer: name(10000) });

const ids = (max: number) => z.array(z.string().max(40)).min(1, "Chọn ít nhất một mục").max(max);
export const reviewCreate = z.object({ name: name(120), note: text(2000).optional(), dueAt: z.iso.date().nullable().optional(), processIds: ids(500), reviewerIds: ids(50) });
export const reviewPatch = z.object({
  name: name(120), note: text(2000), dueAt: z.iso.date().nullable(),
  addReviewer: z.string().max(40), removeReviewer: z.string().max(40),
  /** Gửi lại: chụp bản mới của các mục đã sửa trên bảng. */
  resend: z.literal(true),
  close: z.literal(true),
}).partial().refine((v) => [v.addReviewer, v.removeReviewer, v.resend, v.close].filter(Boolean).length <= 1, "Mỗi lần chỉ làm một việc");
export const decisionPost = z.object({ items: z.array(z.object({ id: z.string().max(40), version: z.number().int().min(1) })).min(1).max(1000), verdict: z.enum(["agree", "return"]), reason: text(4000).optional() })
  .refine((v) => v.verdict === "agree" || Boolean(v.reason), { path: ["reason"], message: "Trả lại thì ghi rõ lý do" });

const fn = { code, name: name(300), groupName: text(60), accounts: text(1000), description: text(20000), devState: z.enum(DEV_STATES), devReply: text(10000), howToCheck: text(10000) };
export const functionCreate = z.object(fn).partial().required({ code: true, name: true });
export const functionPatch = z.object({ ...fn, stepIds: z.array(z.string().max(40)).max(200) }).partial();

const testCase = { title: name(300), account: text(300), steps: name(10000), expected: name(10000) };
export const caseCreate = z.object({ ...testCase, functionId: z.string().max(40) }).partial().required({ functionId: true, title: true, steps: true, expected: true });
export const casePatch = z.object(testCase).partial();

export const roundCreate = z.object({ name: name(120), note: text(2000).optional(), dueAt: z.iso.date().nullable().optional() });
export const roundPatch = z.object({
  name: name(120), note: text(2000), dueAt: z.iso.date().nullable(), closed: z.boolean(),
  /** Thêm người kiểm theo tài khoản. */
  addTester: z.object({ adminId: z.string().max(40) }),
  /** Gắn tên nhập từ Excel với tài khoản thật; null = gỡ. */
  linkTester: z.object({ id: z.string().max(40), adminId: z.string().max(40).nullable() }),
}).partial();

export const resultPut = z.object({
  roundId: z.string().max(40), functionId: z.string().max(40),
  presence: z.enum(PRESENCES).nullable(), verdict: z.enum(VERDICTS).nullable(),
  missingData: text(10000), missingAction: text(10000), errorText: text(10000), suggestion: text(10000), note: text(10000),
  caseChecks: z.record(z.string().max(40), z.enum(VERDICTS)).refine((r) => Object.keys(r).length <= 300, "Quá nhiều kịch bản"),
  /** Chưa đạt thì báo cho nhóm phát triển: tạo góp ý, hoặc thêm vào góp ý đang mở của chức năng này. */
  createFeedback: z.boolean(),
}).partial().required({ roundId: true, functionId: true })
  .refine((v) => v.verdict !== "blocked" || Boolean(v.note), { path: ["note"], message: "Không kiểm được thì ghi rõ vì sao (không có tài khoản, thiếu dữ liệu, bị lỗi khác chặn…)" });
