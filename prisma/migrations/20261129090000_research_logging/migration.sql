-- Ghi dữ liệu nghiên cứu (chỉ thêm cột/bảng, không đụng dữ liệu cũ). Xem docs/RESEARCH.md.
ALTER TABLE "Project" ADD COLUMN "research" JSONB;

ALTER TABLE "Feedback" ADD COLUMN "research" JSONB;
ALTER TABLE "Feedback" ADD COLUMN "aiModelRun" TEXT;
ALTER TABLE "Feedback" ADD COLUMN "agentVersion" TEXT;
ALTER TABLE "Feedback" ADD COLUMN "promptHash" TEXT;

CREATE TABLE "ResearchOptOut" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchOptOut_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ResearchOptOut_projectId_reporterId_key" ON "ResearchOptOut"("projectId", "reporterId");
ALTER TABLE "ResearchOptOut" ADD CONSTRAINT "ResearchOptOut_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
