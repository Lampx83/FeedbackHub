import { PrismaClient } from "@prisma/client";

/**
 * Góp ý trong thùng rác (deletedAt != null) bị ẩn khỏi MỌI truy vấn thường ngay tại đây — không phụ thuộc từng nơi nhớ lọc,
 * nên worker/MCP, bảng góp ý, hộp "cần quyết định", số liệu… đều không thấy và không xử lý được góp ý đã bỏ vào thùng rác.
 * Chỉ khi truy vấn tự nêu `deletedAt` trong where (trang thùng rác, khôi phục, xoá hẳn) mới thấy được.
 */
const HIDE_TRASHED = new Set(["findMany", "findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow", "count", "groupBy", "aggregate", "update", "updateMany"]);

function create() {
  return new PrismaClient().$extends({
    query: {
      feedback: {
        async $allOperations({ operation, args, query }) {
          if (HIDE_TRASHED.has(operation)) {
            const a = args as { where?: Record<string, unknown> };
            if (!a.where || !("deletedAt" in a.where)) a.where = { ...(a.where ?? {}), deletedAt: null };
          }
          return query(args);
        },
      },
    },
  });
}

const g = globalThis as unknown as { prisma?: ReturnType<typeof create> };
export const prisma = g.prisma ?? create();
if (process.env.NODE_ENV !== "production") g.prisma = prisma;
