-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'EXCUSED', 'LATE', 'MAKEUP');

-- AlterTable ClassGroup: add weekly scheduleText
ALTER TABLE "ClassGroup" ADD COLUMN IF NOT EXISTS "scheduleText" TEXT;

-- CreateTable ClassSession
CREATE TABLE "ClassSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "classGroupId" TEXT NOT NULL,
    "sessionDate" DATE NOT NULL,
    "lessonId" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClassSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable AttendanceRecord
CREATE TABLE "AttendanceRecord" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "status" "AttendanceStatus" NOT NULL DEFAULT 'PRESENT',
    "note" TEXT,
    "markedById" TEXT,
    "markedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClassSession_classGroupId_sessionDate_key" ON "ClassSession"("classGroupId", "sessionDate");
CREATE UNIQUE INDEX "ClassSession_id_tenantId_key" ON "ClassSession"("id", "tenantId");
CREATE INDEX "ClassSession_tenantId_classGroupId_sessionDate_idx" ON "ClassSession"("tenantId", "classGroupId", "sessionDate");
CREATE INDEX "ClassSession_tenantId_sessionDate_idx" ON "ClassSession"("tenantId", "sessionDate");

CREATE UNIQUE INDEX "AttendanceRecord_sessionId_studentId_key" ON "AttendanceRecord"("sessionId", "studentId");
CREATE INDEX "AttendanceRecord_tenantId_studentId_markedAt_idx" ON "AttendanceRecord"("tenantId", "studentId", "markedAt");
CREATE INDEX "AttendanceRecord_tenantId_sessionId_status_idx" ON "AttendanceRecord"("tenantId", "sessionId", "status");

-- AddForeignKey
ALTER TABLE "ClassSession" ADD CONSTRAINT "ClassSession_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassSession" ADD CONSTRAINT "ClassSession_classGroupId_fkey" FOREIGN KEY ("classGroupId") REFERENCES "ClassGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassSession" ADD CONSTRAINT "ClassSession_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ClassSession" ADD CONSTRAINT "ClassSession_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClassSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_session_tenant_fkey" FOREIGN KEY ("sessionId", "tenantId") REFERENCES "ClassSession"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_markedById_fkey" FOREIGN KEY ("markedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Integrity CHECK constraints
ALTER TABLE "ClassGroup" ADD CONSTRAINT "ClassGroup_scheduleText_len_check" CHECK ("scheduleText" IS NULL OR char_length("scheduleText") <= 200);
ALTER TABLE "ClassSession" ADD CONSTRAINT "ClassSession_note_len_check" CHECK ("note" IS NULL OR char_length("note") <= 500);
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_note_len_check" CHECK ("note" IS NULL OR char_length("note") <= 200);
