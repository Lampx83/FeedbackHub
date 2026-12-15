-- Đăng ký thông báo đẩy của người góp ý (chỉ thêm bảng, không đụng dữ liệu cũ).
CREATE TABLE "ReporterPushSubscription" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReporterPushSubscription_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ReporterPushSubscription_endpoint_key" ON "ReporterPushSubscription"("endpoint");
CREATE INDEX "ReporterPushSubscription_projectId_reporterId_idx" ON "ReporterPushSubscription"("projectId", "reporterId");
ALTER TABLE "ReporterPushSubscription" ADD CONSTRAINT "ReporterPushSubscription_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
