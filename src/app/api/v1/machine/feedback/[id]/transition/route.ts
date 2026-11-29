import { transition } from "@/lib/feedback";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { recordReceived, researchEvent } from "@/lib/research-db";
import { actorOf, authorOf, machineFeedback } from "@/lib/machine-guard";
import { GUARDRAIL_KINDS, STATUSES } from "@/lib/status";
import { z } from "zod";

export const runtime = "nodejs";

const schema = z.object({
  to: z.enum(STATUSES),
  /** Ghi chú ngắn hiện cho người gửi (adminNote, ≤ 500 ký tự). */
  note: z.string().max(500).optional(),
  message: z
    .object({
      role: z.enum(["ai", "admin", "system"]).default("ai"),
      kind: z.enum(["chat", "progress", "system"]).default("chat"),
      authorName: z.string().max(120).optional(),
      body: z.string().min(1).max(20000),
    })
    .optional(),
  /**
   * Trường máy được đặt kèm. CỐ Ý không có userVerdict và planApproval: đó là phán quyết của CON
   * NGƯỜI, máy tự điền là nguỵ tạo bằng chứng.
   */
  fields: z
    .object({
      expectedString: z.string().max(200).nullable().optional(),
      verifyResult: z.enum(["pass", "fail", "skipped"]).optional(),
      scopeViolation: z.string().max(2000).nullable().optional(),
      guardrail: z.object({ kind: z.enum(GUARDRAIL_KINDS), detail: z.string().max(500) }).nullable().optional(),
      rolledBack: z.boolean().optional(),
      codeDoneAt: z.coerce.date().optional(),
      addCostUsd: z.number().min(0).max(1000).optional(),
      addAgentRuns: z.number().int().min(0).max(100).optional(),
      clearStop: z.boolean().optional(),
      /** Mô hình THẬT đã chạy (đọc từ đầu ra agent), không phải mô hình được yêu cầu. */
      aiModelRun: z.string().max(120).nullable().optional(),
      agentVersion: z.string().max(120).nullable().optional(),
      promptHash: z.string().max(80).nullable().optional(),
    })
    .optional(),
  /**
   * Dữ liệu nghiên cứu (docs/RESEARCH.md). Máy chỉ ghi được điều kiện THỰC NHẬN của thí nghiệm mà góp ý đã được hub
   * phân nhánh — không bao giờ đổi được nhánh đã phân (`assigned`).
   */
  research: z
    .object({
      received: z
        .array(z.object({ key: z.string().max(40), arm: z.string().max(40), how: z.string().max(40) }))
        .max(6)
        .optional(),
      /** Một lượt chạy agent: số liệu khách quan lấy từ đầu ra của agent (không có nội dung prompt/kết quả). */
      run: z
        .object({
          models: z.array(z.string().max(120)).max(8),
          agentVersion: z.string().max(120).nullable().optional(),
          promptHash: z.string().max(80).nullable().optional(),
          durationMs: z.number().int().min(0).max(86_400_000).optional(),
          numTurns: z.number().int().min(0).max(100_000).optional(),
          inputTokens: z.number().int().min(0).optional(),
          outputTokens: z.number().int().min(0).optional(),
          cacheReadTokens: z.number().int().min(0).optional(),
          costUsd: z.number().min(0).max(1000).optional(),
          /** Kết thúc lượt: ok | error | timeout | stopped | spawn_error */
          exit: z.enum(["ok", "error", "timeout", "stopped", "spawn_error"]),
          committed: z.boolean().optional(),
          policy: z.record(z.string(), z.string().max(40)).optional(),
        })
        .optional(),
    })
    .optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await machineFeedback(req, id);
  if (!g.ok) return g.response;
  const body = await readBody(req, schema);
  if (!body.ok) return body.response;
  const v = body.value;
  const message = v.message
    ? { ...v.message, authorName: v.message.authorName ?? (v.message.role === "ai" ? authorOf(g.auth) : undefined) }
    : undefined;
  const actor = actorOf(g.auth);
  const updated = await transition(g.project, g.fb, v.to, {
    actor,
    fields: { ...v.fields, ...(v.note !== undefined ? { adminNote: v.note } : {}) },
    message,
  });
  if (v.research?.run) await researchEvent(updated.id, "run", actor, v.research.run);
  const errors: string[] = [];
  let current = updated;
  for (const r of v.research?.received ?? []) {
    const res = await recordReceived(g.project, current, r, actor);
    if (!res.ok) errors.push(res.error);
    else if (res.recorded) current = await prisma.feedback.findUniqueOrThrow({ where: { id: updated.id } });
  }
  // Trạng thái đã đổi xong; ghi nhận nghiên cứu sai thì báo 400 riêng để worker ghi nhật ký, không quay lui trạng thái.
  if (errors.length) return fail(400, `research.received: ${errors.join("; ")}`, { feedback: updated, transitioned: true });
  return json({ ok: true, feedback: updated });
}
