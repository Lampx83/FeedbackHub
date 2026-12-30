-- CreateTable
CREATE TABLE "BizProcess" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "section" TEXT,
    "description" TEXT,
    "inputs" TEXT,
    "outputs" TEXT,
    "deadline" TEXT,
    "rules" TEXT,
    "itStatus" TEXT,
    "mark" TEXT NOT NULL DEFAULT 'keep',
    "source" TEXT,
    "systemNote" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BizProcess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BizStep" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "processId" TEXT NOT NULL,
    "code" TEXT,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" TEXT,
    "input" TEXT,
    "output" TEXT,
    "deadline" TEXT,
    "nextCodes" TEXT[],
    "rejectTo" TEXT,
    "mark" TEXT NOT NULL DEFAULT 'keep',
    "source" TEXT,
    "systemNote" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BizStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BizNote" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "processId" TEXT NOT NULL,
    "stepId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'comment',
    "body" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "authorId" TEXT,
    "askWho" TEXT,
    "answer" TEXT,
    "answeredBy" TEXT,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BizNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BizRevision" (
    "id" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "byName" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BizRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestFunction" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "groupName" TEXT,
    "accounts" TEXT,
    "description" TEXT,
    "devState" TEXT NOT NULL DEFAULT 'open',
    "devReply" TEXT,
    "howToCheck" TEXT,
    "fixedAt" TIMESTAMP(3),
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TestFunction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestCase" (
    "id" TEXT NOT NULL,
    "functionId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "account" TEXT,
    "steps" TEXT NOT NULL,
    "expected" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TestCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestRound" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "dueAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestTester" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "adminId" TEXT,

    CONSTRAINT "TestTester_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestResult" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "functionId" TEXT NOT NULL,
    "testerId" TEXT NOT NULL,
    "presence" TEXT,
    "verdict" TEXT,
    "missingData" TEXT,
    "missingAction" TEXT,
    "errorText" TEXT,
    "suggestion" TEXT,
    "note" TEXT,
    "caseChecks" JSONB,
    "history" JSONB NOT NULL DEFAULT '[]',
    "imported" BOOLEAN NOT NULL DEFAULT false,
    "feedbackId" TEXT,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TestResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_StepFunctions" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_StepFunctions_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "BizProcess_projectId_code_key" ON "BizProcess"("projectId", "code");

-- CreateIndex
CREATE INDEX "BizStep_projectId_idx" ON "BizStep"("projectId");

-- CreateIndex
CREATE INDEX "BizStep_processId_position_idx" ON "BizStep"("processId", "position");

-- CreateIndex
CREATE INDEX "BizNote_projectId_kind_idx" ON "BizNote"("projectId", "kind");

-- CreateIndex
CREATE INDEX "BizNote_processId_idx" ON "BizNote"("processId");

-- CreateIndex
CREATE INDEX "BizRevision_stepId_createdAt_idx" ON "BizRevision"("stepId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TestFunction_projectId_code_key" ON "TestFunction"("projectId", "code");

-- CreateIndex
CREATE INDEX "TestCase_functionId_position_idx" ON "TestCase"("functionId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "TestRound_projectId_name_key" ON "TestRound"("projectId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "TestTester_roundId_name_key" ON "TestTester"("roundId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "TestTester_roundId_adminId_key" ON "TestTester"("roundId", "adminId");

-- CreateIndex
CREATE INDEX "TestResult_roundId_idx" ON "TestResult"("roundId");

-- CreateIndex
CREATE INDEX "TestResult_functionId_idx" ON "TestResult"("functionId");

-- CreateIndex
CREATE INDEX "TestResult_feedbackId_idx" ON "TestResult"("feedbackId");

-- CreateIndex
CREATE UNIQUE INDEX "TestResult_testerId_functionId_key" ON "TestResult"("testerId", "functionId");

-- CreateIndex
CREATE INDEX "_StepFunctions_B_index" ON "_StepFunctions"("B");

-- AddForeignKey
ALTER TABLE "BizProcess" ADD CONSTRAINT "BizProcess_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizStep" ADD CONSTRAINT "BizStep_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizStep" ADD CONSTRAINT "BizStep_processId_fkey" FOREIGN KEY ("processId") REFERENCES "BizProcess"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizNote" ADD CONSTRAINT "BizNote_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizNote" ADD CONSTRAINT "BizNote_processId_fkey" FOREIGN KEY ("processId") REFERENCES "BizProcess"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizNote" ADD CONSTRAINT "BizNote_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "BizStep"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BizRevision" ADD CONSTRAINT "BizRevision_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "BizStep"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestFunction" ADD CONSTRAINT "TestFunction_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestCase" ADD CONSTRAINT "TestCase_functionId_fkey" FOREIGN KEY ("functionId") REFERENCES "TestFunction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestRound" ADD CONSTRAINT "TestRound_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestTester" ADD CONSTRAINT "TestTester_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "TestRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestResult" ADD CONSTRAINT "TestResult_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "TestRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestResult" ADD CONSTRAINT "TestResult_functionId_fkey" FOREIGN KEY ("functionId") REFERENCES "TestFunction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestResult" ADD CONSTRAINT "TestResult_testerId_fkey" FOREIGN KEY ("testerId") REFERENCES "TestTester"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_StepFunctions" ADD CONSTRAINT "_StepFunctions_A_fkey" FOREIGN KEY ("A") REFERENCES "BizStep"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_StepFunctions" ADD CONSTRAINT "_StepFunctions_B_fkey" FOREIGN KEY ("B") REFERENCES "TestFunction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

