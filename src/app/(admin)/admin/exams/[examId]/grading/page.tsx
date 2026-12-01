import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { ExamNotFoundError } from "@/modules/exams/errors";
import {
  type TeacherSubmissionDetailDto,
  getTeacherSubmissionDetail,
  listTeacherExamSubmissions,
} from "@/modules/exams/essay-grading";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { EssayGradingWorkspace } from "@/app/(admin)/admin/exams/[examId]/grading/_components/EssayGradingWorkspace";
import type {
  TeacherExamSubmissionsListClientDto,
  TeacherSubmissionDetailClientDto,
} from "@/app/(admin)/admin/exams/[examId]/grading/_components/types";

export const dynamic = "force-dynamic";

function serializeDetail(
  detail: TeacherSubmissionDetailDto
): TeacherSubmissionDetailClientDto {
  return {
    attemptId: detail.attemptId,
    examId: detail.examId,
    examTitle: detail.examTitle,
    status: detail.status,
    student: detail.student,
    classGroup: detail.classGroup,
    startedAt: detail.startedAt.toISOString(),
    submittedAt: detail.submittedAt ? detail.submittedAt.toISOString() : null,
    mcqLockedAt: detail.mcqLockedAt ? detail.mcqLockedAt.toISOString() : null,
    autoScore: detail.autoScore,
    maxAutoScore: detail.maxAutoScore,
    essayScore: detail.essayScore,
    maxEssayScore: detail.maxEssayScore,
    totalScore: detail.totalScore,
    totalMaxScore: detail.totalMaxScore,
    tabSwitchCount: detail.tabSwitchCount,
    hasPart4: detail.hasPart4,
    part4Questions: detail.part4Questions,
    essayScores: detail.essayScores,
    teacherComment: detail.teacherComment,
    autoComment: detail.autoComment,
    essayPhotoKeys: detail.essayPhotoKeys,
    essayPhotoUrls: detail.essayPhotoUrls,
  };
}

export default async function AdminExamGradingPage({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  const { examId } = await params;
  const { tenant } = await requireActiveTenantShell(
    `/admin/exams/${examId}/grading`
  );

  let submissionsList;
  try {
    submissionsList = await listTeacherExamSubmissions(db, {
      tenantId: tenant.id,
      examId,
      statusFilter: "ALL",
    });
  } catch (error) {
    if (error instanceof ExamNotFoundError) {
      notFound();
    }
    throw error;
  }

  let initialDetail: TeacherSubmissionDetailClientDto | null = null;
  let initialDetailError: string | null = null;

  if (submissionsList.submissions.length > 0) {
    const firstAttemptId = submissionsList.submissions[0].attemptId;
    try {
      const detail = await getTeacherSubmissionDetail(db, {
        tenantId: tenant.id,
        examId,
        attemptId: firstAttemptId,
      });
      initialDetail = serializeDetail(detail);
    } catch (error) {
      if (error instanceof ExamNotFoundError) {
        initialDetail = null;
      } else if (
        error instanceof Error &&
        error.message.startsWith("Invalid environment variables")
      ) {
        initialDetailError =
          "Chưa cấu hình biến môi trường R2 để ký đường dẫn ảnh bài làm tự luận.";
      } else {
        throw error;
      }
    }
  }

  const serializedList: TeacherExamSubmissionsListClientDto = {
    exam: submissionsList.exam,
    classGroups: submissionsList.classGroups,
    counts: submissionsList.counts,
    submissions: submissionsList.submissions.map((item) => ({
      attemptId: item.attemptId,
      examId: item.examId,
      status: item.status,
      student: item.student,
      classGroup: item.classGroup,
      startedAt: item.startedAt.toISOString(),
      submittedAt: item.submittedAt ? item.submittedAt.toISOString() : null,
      autoScore: item.autoScore,
      essayScore: item.essayScore,
      totalScore: item.totalScore,
      essayPhotoCount: item.essayPhotoCount,
      tabSwitchCount: item.tabSwitchCount,
      hasTeacherComment: item.hasTeacherComment,
      autoComment: item.autoComment,
    })),
  };

  return (
    <EssayGradingWorkspace
      initialList={serializedList}
      initialDetail={initialDetail}
      initialDetailError={initialDetailError}
    />
  );
}
