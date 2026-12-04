-- Migration 0007: Track objective MCQ answers timestamp separately from ExamAttempt.updatedAt
ALTER TABLE "ExamAttempt" ADD COLUMN IF NOT EXISTS "answersUpdatedAt" TIMESTAMP(3);
