-- AlterTable
ALTER TABLE "Feedback" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBy" TEXT;

-- CreateIndex
CREATE INDEX "Feedback_projectId_deletedAt_idx" ON "Feedback"("projectId", "deletedAt");
