-- SEED pay counters on User (also applied via prisma db push on deploy)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "seedEarnedBd" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "seedMinutes" INTEGER NOT NULL DEFAULT 0;
