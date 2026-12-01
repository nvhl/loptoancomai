-- Migration 0005: Teacher feedback enhancements (additive only)

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "parentPhone" TEXT;

ALTER TABLE "ClassGroup" ADD COLUMN IF NOT EXISTS "zaloGroupUrl" TEXT;

ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "addressText" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "scheduleTitle" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "scheduleSubtitle" TEXT;

ALTER TABLE "ExamAttempt" ADD COLUMN IF NOT EXISTS "autoComment" TEXT;

ALTER TABLE "TuitionInvoice" ADD COLUMN IF NOT EXISTS "adjustmentNote" TEXT;

-- Safe bounded length CHECK constraints
ALTER TABLE "User"
  DROP CONSTRAINT IF EXISTS "User_parentPhone_length_check",
  ADD CONSTRAINT "User_parentPhone_length_check"
    CHECK ("parentPhone" IS NULL OR char_length("parentPhone") <= 20);

ALTER TABLE "ClassGroup"
  DROP CONSTRAINT IF EXISTS "ClassGroup_zaloGroupUrl_length_check",
  ADD CONSTRAINT "ClassGroup_zaloGroupUrl_length_check"
    CHECK ("zaloGroupUrl" IS NULL OR char_length("zaloGroupUrl") <= 300);

ALTER TABLE "SiteSetting"
  DROP CONSTRAINT IF EXISTS "SiteSetting_addressText_length_check",
  ADD CONSTRAINT "SiteSetting_addressText_length_check"
    CHECK ("addressText" IS NULL OR char_length("addressText") <= 300),
  DROP CONSTRAINT IF EXISTS "SiteSetting_scheduleTitle_length_check",
  ADD CONSTRAINT "SiteSetting_scheduleTitle_length_check"
    CHECK ("scheduleTitle" IS NULL OR char_length("scheduleTitle") <= 120),
  DROP CONSTRAINT IF EXISTS "SiteSetting_scheduleSubtitle_length_check",
  ADD CONSTRAINT "SiteSetting_scheduleSubtitle_length_check"
    CHECK ("scheduleSubtitle" IS NULL OR char_length("scheduleSubtitle") <= 300);

ALTER TABLE "TuitionInvoice"
  DROP CONSTRAINT IF EXISTS "TuitionInvoice_adjustmentNote_length_check",
  ADD CONSTRAINT "TuitionInvoice_adjustmentNote_length_check"
    CHECK ("adjustmentNote" IS NULL OR char_length("adjustmentNote") <= 300);
