-- CreateEnum
CREATE TYPE "KeechLessonStatus" AS ENUM ('PENDING', 'PRESENT', 'ABSENT');

-- CreateTable
CREATE TABLE "KeechLesson" (
    "id" TEXT NOT NULL,
    "nick" TEXT NOT NULL,
    "steamId" TEXT,
    "theoryYmd" TEXT NOT NULL,
    "theoryHour" INTEGER NOT NULL,
    "status" "KeechLessonStatus" NOT NULL DEFAULT 'PENDING',
    "comment" TEXT NOT NULL DEFAULT '',
    "faction" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KeechLesson_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KeechLesson_theoryYmd_theoryHour_idx" ON "KeechLesson"("theoryYmd", "theoryHour");

-- CreateIndex
CREATE INDEX "KeechLesson_steamId_idx" ON "KeechLesson"("steamId");

-- CreateIndex
CREATE INDEX "KeechLesson_nick_idx" ON "KeechLesson"("nick");

-- CreateIndex
CREATE UNIQUE INDEX "KeechLesson_nick_theoryYmd_theoryHour_key" ON "KeechLesson"("nick", "theoryYmd", "theoryHour");
