-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "widgetOrigin" TEXT,
ADD COLUMN     "widgetSeenAt" TIMESTAMP(3);

-- Dự án đã có góp ý do người dùng thật gửi qua ứng dụng nhúng thì coi là đã tích hợp (mốc = góp ý gần nhất).
UPDATE "Project" p SET "widgetSeenAt" = f.m
FROM (
  SELECT "projectId", max("createdAt") AS m FROM "Feedback"
  WHERE "source" NOT IN ('system', 'import', 'board') GROUP BY "projectId"
) f
WHERE f."projectId" = p."id";
