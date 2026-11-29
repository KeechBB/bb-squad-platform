-- AlterTable
ALTER TABLE "BankCredit" ADD COLUMN IF NOT EXISTS "customRequest" BOOLEAN NOT NULL DEFAULT false;
