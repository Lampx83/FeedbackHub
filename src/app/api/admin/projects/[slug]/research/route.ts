import type { Prisma } from "@prisma/client";
import { requireSuperApi } from "@/lib/admin-access";
import { fail, json, readBody } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { parseResearch } from "@/lib/research";
import { z } from "zod";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

/**
 * Cấu hình nghiên cứu của một dự án — CHỈ quản trị toàn hub (là quyết định nghiên cứu và chứa muối phân nhánh).
 * Không đổi được nhánh của góp ý đã tạo: phân nhánh chốt lúc gửi. Đổi thiết kế thì thêm thí nghiệm mã mới.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const a = await requireSuperApi();
  if (!a.ok) return a.response;
  const { slug } = await params;
  const p = await prisma.project.findUnique({ where: { slug }, select: { research: true } });
  if (!p) return fail(404, "Không có dự án này");
  return json({ research: p.research ?? null, effective: parseResearch(p.research) });
}

export async function PUT(req: Request, { params }: Ctx) {
  const a = await requireSuperApi();
  if (!a.ok) return a.response;
  const { slug } = await params;
  const body = await readBody(req, z.object({ research: z.record(z.string(), z.unknown()).nullable() }));
  if (!body.ok) return body.response;
  const raw = body.value.research;
  if (raw && raw.enabled === true) {
    const eff = parseResearch(raw);
    const n = Array.isArray(raw.experiments) ? raw.experiments.length : 0;
    // Thí nghiệm sai cấu hình bị lặng lẽ bỏ khi đọc → báo ngay lúc lưu để không chạy nhầm "không có thí nghiệm".
    if (!eff || eff.experiments.length !== n) return fail(400, "Cấu hình nghiên cứu không hợp lệ (xem docs/RESEARCH.md: consentVersion, key, arms, unit, salt ≥ 16 ký tự)");
  }
  const p = await prisma.project.findUnique({ where: { slug }, select: { id: true } });
  if (!p) return fail(404, "Không có dự án này");
  await prisma.project.update({
    where: { id: p.id },
    data: { research: raw === null ? ({} as Prisma.InputJsonValue) : (raw as Prisma.InputJsonValue) },
  });
  return json({ ok: true, effective: parseResearch(raw) });
}
