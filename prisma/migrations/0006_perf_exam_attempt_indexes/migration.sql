-- Migration 0006: Performance indexes for ExamAttempt matrix aggregation, waiting-essay counts, auto-comment history lookup, and TuitionInvoice bank load aggregation

CREATE INDEX IF NOT EXISTS "ExamAttempt_examId_status_idx" ON "ExamAttempt"("examId", "status");
CREATE INDEX IF NOT EXISTS "ExamAttempt_userId_status_submittedAt_idx" ON "ExamAttempt"("userId", "status", "submittedAt");
CREATE INDEX IF NOT EXISTS "TuitionInvoice_tenantId_bankAccountId_status_idx" ON "TuitionInvoice"("tenantId", "bankAccountId", "status");
