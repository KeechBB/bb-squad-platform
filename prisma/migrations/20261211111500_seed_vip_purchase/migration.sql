-- SEED VIP purchases (threshold unlocks → real QueuePriority)
CREATE TABLE IF NOT EXISTS "SeedVipPurchase" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "steamId" TEXT NOT NULL,
  "tier" INTEGER NOT NULL,
  "thresholdBd" INTEGER NOT NULL,
  "serverScope" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SeedVipPurchase_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SeedVipPurchase_userId_tier_key" ON "SeedVipPurchase"("userId", "tier");
CREATE INDEX IF NOT EXISTS "SeedVipPurchase_steamId_createdAt_idx" ON "SeedVipPurchase"("steamId", "createdAt");
CREATE INDEX IF NOT EXISTS "SeedVipPurchase_userId_createdAt_idx" ON "SeedVipPurchase"("userId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "SeedVipPurchase"
    ADD CONSTRAINT "SeedVipPurchase_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
