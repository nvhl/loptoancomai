-- Migration 0008: Per-student custom tuition, monthly debt deferral/partial payment, and bundled multi-month payment batches

-- 1. Enrollment custom per-student tuition amount & note
ALTER TABLE "Enrollment" ADD COLUMN IF NOT EXISTS "customTuitionAmount" INTEGER;
ALTER TABLE "Enrollment" ADD COLUMN IF NOT EXISTS "customTuitionNote" TEXT;

ALTER TABLE "Enrollment"
  DROP CONSTRAINT IF EXISTS "Enrollment_customTuitionAmount_check",
  ADD CONSTRAINT "Enrollment_customTuitionAmount_check"
    CHECK ("customTuitionAmount" IS NULL OR "customTuitionAmount" = 0 OR ("customTuitionAmount" >= 1000 AND "customTuitionAmount" <= 100000000)),
  DROP CONSTRAINT IF EXISTS "Enrollment_customTuitionNote_length_check",
  ADD CONSTRAINT "Enrollment_customTuitionNote_length_check"
    CHECK ("customTuitionNote" IS NULL OR char_length("customTuitionNote") <= 300);

-- 2. Bundled multi-month payment batch table
CREATE TABLE IF NOT EXISTS "TuitionPaymentBatch" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "transferCode" TEXT NOT NULL,
  "totalAmount" INTEGER NOT NULL,
  "status" "InvoiceStatus" NOT NULL DEFAULT 'UNPAID',
  "bankAccountId" TEXT,
  "qrPinnedAt" TIMESTAMP(3),
  "pinnedHistoryJson" JSONB,
  "receiptImageKey" TEXT,
  "rejectReason" TEXT,
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TuitionPaymentBatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TuitionPaymentBatch_totalAmount_check" CHECK ("totalAmount" >= 0),
  CONSTRAINT "TuitionPaymentBatch_rejectReason_length_check"
    CHECK ("rejectReason" IS NULL OR char_length("rejectReason") <= 500),
  CONSTRAINT "TuitionPaymentBatch_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TuitionPaymentBatch_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TuitionPaymentBatch_bankAccountId_fkey"
    FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "TuitionPaymentBatch_transferCode_key"
  ON "TuitionPaymentBatch"("transferCode");
CREATE INDEX IF NOT EXISTS "TuitionPaymentBatch_tenantId_userId_status_idx"
  ON "TuitionPaymentBatch"("tenantId", "userId", "status");
CREATE INDEX IF NOT EXISTS "TuitionPaymentBatch_tenantId_bankAccountId_status_idx"
  ON "TuitionPaymentBatch"("tenantId", "bankAccountId", "status");

-- 3. TuitionInvoice debt deferral, partial payment, and paymentBatch linkage
ALTER TABLE "TuitionInvoice" ADD COLUMN IF NOT EXISTS "paymentBatchId" TEXT;
ALTER TABLE "TuitionInvoice" ADD COLUMN IF NOT EXISTS "paidAmount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "TuitionInvoice" ADD COLUMN IF NOT EXISTS "isDeferred" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TuitionInvoice" ADD COLUMN IF NOT EXISTS "debtDueDate" TIMESTAMP(3);
ALTER TABLE "TuitionInvoice" ADD COLUMN IF NOT EXISTS "debtNote" TEXT;

-- Backfill paidAmount = amount for already-settled APPROVED / PAID_OFFLINE rows
UPDATE "TuitionInvoice"
SET "paidAmount" = "amount"
WHERE "status" IN ('APPROVED'::"InvoiceStatus", 'PAID_OFFLINE'::"InvoiceStatus")
  AND "paidAmount" = 0;

ALTER TABLE "TuitionInvoice"
  DROP CONSTRAINT IF EXISTS "TuitionInvoice_paidAmount_check",
  ADD CONSTRAINT "TuitionInvoice_paidAmount_check"
    CHECK ("paidAmount" >= 0 AND "paidAmount" <= "amount"),
  DROP CONSTRAINT IF EXISTS "TuitionInvoice_debtNote_length_check",
  ADD CONSTRAINT "TuitionInvoice_debtNote_length_check"
    CHECK ("debtNote" IS NULL OR char_length("debtNote") <= 300),
  DROP CONSTRAINT IF EXISTS "TuitionInvoice_paymentBatchId_fkey",
  ADD CONSTRAINT "TuitionInvoice_paymentBatchId_fkey"
    FOREIGN KEY ("paymentBatchId") REFERENCES "TuitionPaymentBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "TuitionInvoice_tenantId_paymentBatchId_idx"
  ON "TuitionInvoice"("tenantId", "paymentBatchId");
CREATE INDEX IF NOT EXISTS "TuitionInvoice_tenantId_isDeferred_status_idx"
  ON "TuitionInvoice"("tenantId", "isDeferred", "status");
