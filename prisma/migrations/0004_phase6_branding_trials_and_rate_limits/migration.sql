-- CreateEnum
CREATE TYPE "TrialLeadStatus" AS ENUM ('NEW', 'CONTACTED', 'ENROLLED', 'ARCHIVED');

-- AlterTable SiteSetting: add branding, KPI, gallery, resources, QR Zalo, Google Map, and honor privacy flags
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "hotlinePhone" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "zaloQrKey" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "googleMapEmbedUrl" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "kpiItemsJson" JSONB;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "activityGalleryJson" JSONB;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "freeResourcesJson" JSONB;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "honorRollConfigJson" JSONB;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "honorShowFullName" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN IF NOT EXISTS "honorShowAvatar" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable ClassGroup: add public enrollment flag
ALTER TABLE "ClassGroup" ADD COLUMN IF NOT EXISTS "isEnrolling" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable HonorEntry: add classLabel & per-row showFullName override
ALTER TABLE "HonorEntry" ADD COLUMN IF NOT EXISTS "classLabel" TEXT;
ALTER TABLE "HonorEntry" ADD COLUMN IF NOT EXISTS "showFullName" BOOLEAN;

-- CreateTable TrialLead
CREATE TABLE "TrialLead" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "schoolGrade" TEXT,
    "consentAccepted" BOOLEAN NOT NULL DEFAULT true,
    "status" "TrialLeadStatus" NOT NULL DEFAULT 'NEW',
    "teacherNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrialLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable TrialExamSubmission
CREATE TABLE "TrialExamSubmission" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "leadId" TEXT,
    "accessTokenHash" TEXT NOT NULL,
    "answersJson" JSONB NOT NULL,
    "autoScore" DOUBLE PRECISION NOT NULL,
    "totalMaxScore" DOUBLE PRECISION NOT NULL,
    "itemResultsJson" JSONB NOT NULL,
    "clientIpHash" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrialExamSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable PublicRateLimitBucket
CREATE TABLE "PublicRateLimitBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublicRateLimitBucket_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "TrialLead_tenantId_phone_key" ON "TrialLead"("tenantId", "phone");
CREATE INDEX "TrialLead_tenantId_status_createdAt_idx" ON "TrialLead"("tenantId", "status", "createdAt");

CREATE UNIQUE INDEX "TrialExamSubmission_accessTokenHash_key" ON "TrialExamSubmission"("accessTokenHash");
CREATE INDEX "TrialExamSubmission_tenantId_examId_submittedAt_idx" ON "TrialExamSubmission"("tenantId", "examId", "submittedAt");
CREATE INDEX "TrialExamSubmission_tenantId_leadId_idx" ON "TrialExamSubmission"("tenantId", "leadId");

CREATE INDEX "PublicRateLimitBucket_expiresAt_idx" ON "PublicRateLimitBucket"("expiresAt");

-- AddForeignKey
ALTER TABLE "TrialLead" ADD CONSTRAINT "TrialLead_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TrialExamSubmission" ADD CONSTRAINT "TrialExamSubmission_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrialExamSubmission" ADD CONSTRAINT "TrialExamSubmission_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrialExamSubmission" ADD CONSTRAINT "TrialExamSubmission_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "TrialLead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
