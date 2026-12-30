-- CreateTable
CREATE TABLE "BizReview" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "dueAt" TIMESTAMP(3),
    "openedBy" TEXT NOT NULL,
    "openedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedBy" TEXT,

    CONSTRAINT "BizReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BizReviewProcess" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "processId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "approved" BOOLEAN,

    CONSTRAINT "BizReviewProcess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BizReviewItem" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "stepId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "content" JSONB NOT NULL,
    "past" JSONB NOT NULL DEFAULT '[]',
    "position" INTEGER NOT NULL DEFAULT 0,
    "finalState" TEXT,
    "droppedAt" TIMESTAMP(3),

    CONSTRAINT "BizReviewItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BizReviewer" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "BizReviewer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BizReviewDecision" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "verdict" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BizReviewDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BizReview_projectId_createdAt_idx" ON "BizReview"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "BizReviewProcess_processId_idx" ON "BizReviewProcess"("processId");

-- CreateIndex
CREATE UNIQUE INDEX "BizReviewProcess_reviewId_processId_key" ON "BizReviewProcess"("reviewId", "processId");

-- CreateIndex
CREATE INDEX "BizReviewItem_entryId_position_idx" ON "BizReviewItem"("entryId", "position");

-- CreateIndex
CREATE INDEX "BizReviewer_adminId_idx" ON "BizReviewer"("adminId");

-- CreateIndex
CREATE UNIQUE INDEX "BizReviewer_reviewId_adminId_key" ON "BizReviewer"("reviewId", "adminId");

-- CreateIndex
CREATE INDEX "BizReviewDecision_itemId_createdAt_idx" ON "BizReviewDecision"("itemId", "createdAt");

-- CreateIndex
CREATE INDEX "BizReviewDecision_reviewerId_idx" ON "BizReviewDecision"("reviewerId");

-- AddForeignKey
ALTER TABLE "BizReview" ADD CONSTRAINT "BizReview_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizReviewProcess" ADD CONSTRAINT "BizReviewProcess_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "BizReview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizReviewProcess" ADD CONSTRAINT "BizReviewProcess_processId_fkey" FOREIGN KEY ("processId") REFERENCES "BizProcess"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizReviewItem" ADD CONSTRAINT "BizReviewItem_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "BizReviewProcess"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizReviewer" ADD CONSTRAINT "BizReviewer_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "BizReview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizReviewDecision" ADD CONSTRAINT "BizReviewDecision_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "BizReviewItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizReviewDecision" ADD CONSTRAINT "BizReviewDecision_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "BizReviewer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

