-- CreateTable
CREATE TABLE "PcSurvey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cpu" TEXT NOT NULL,
    "gpu" TEXT NOT NULL,
    "fpsApprox" TEXT NOT NULL,
    "ramAmount" TEXT NOT NULL,
    "ramType" TEXT NOT NULL,
    "joinedClanYm" TEXT NOT NULL,
    "squadHours" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PcSurvey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PcSurvey_userId_key" ON "PcSurvey"("userId");

-- CreateIndex
CREATE INDEX "PcSurvey_updatedAt_idx" ON "PcSurvey"("updatedAt");

-- AddForeignKey
ALTER TABLE "PcSurvey" ADD CONSTRAINT "PcSurvey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
