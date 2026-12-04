import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { ExamNotFoundError } from "@/modules/exams/errors";
import {
  getTeacherExamAssetUrls,
  getTeacherExamDetail,
  listTeacherCoursesForExamPicker,
} from "@/modules/exams/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { ExamBuilderWorkspace } from "@/app/(admin)/admin/exams/_components/ExamBuilderWorkspace";
import type {
  ExamAssetUrlsDto,
  ExamDetailDto,
} from "@/app/(admin)/admin/exams/_components/types";

export const dynamic = "force-dynamic";

export default async function EditAdminExamPage({
  params,
  searchParams,
}: {
  params: Promise<{ examId: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const [{ examId }, query] = await Promise.all([params, searchParams]);
  const { tenant } = await requireActiveTenantShell(`/admin/exams/${examId}`);

  let detail;
  try {
    detail = await getTeacherExamDetail(db, {
      tenantId: tenant.id,
      examId,
    });
  } catch (error) {
    if (error instanceof ExamNotFoundError) {
      notFound();
    }
    throw error;
  }

  let initialAssetUrls: ExamAssetUrlsDto = {
    examPdfUrl: "",
    solutionPdfUrl: null,
    solutionYoutubeEmbedUrl: null,
  };
  try {
    initialAssetUrls = await getTeacherExamAssetUrls(db, {
      tenantId: tenant.id,
      examId,
    });
  } catch (error) {
    if (error instanceof ExamNotFoundError) {
      notFound();
    }
    if (
      !(
        error instanceof Error &&
        error.message.startsWith("Invalid environment variables")
      )
    ) {
      throw error;
    }
  }

  const coursePicker = await listTeacherCoursesForExamPicker(db, tenant.id);

  const initialExam: ExamDetailDto = {
    id: detail.id,
    courseId: detail.courseId,
    lessonId: detail.lessonId,
    title: detail.title,
    mode: detail.mode,
    isPublicTrial: detail.isPublicTrial,
    isFreePreview: detail.isFreePreview,
    examPdfKey: detail.examPdfKey,
    solutionPdfKey: detail.solutionPdfKey,
    solutionYoutubeUrl: detail.solutionYoutubeUrl,
    solutionRevealRule: detail.solutionRevealRule,
    passScore: detail.passScore,
    openAt: detail.openAt ? detail.openAt.toISOString() : null,
    closeAt: detail.closeAt ? detail.closeAt.toISOString() : null,
    durationMinutes: detail.durationMinutes,
    hardCutoffAtClose: detail.hardCutoffAtClose,
    essayUploadGraceMinutes: detail.essayUploadGraceMinutes,
    maxAttempts: detail.maxAttempts,
    maxTabSwitches: detail.maxTabSwitches,
    autoSubmitOnMaxTab: detail.autoSubmitOnMaxTab,
    trueFalseScoringMode: detail.trueFalseScoringMode,
    questionsSchema: detail.questionsSchema,
    answerKey: detail.answerKey,
    totalMaxScore: detail.totalMaxScore,
    hasPart4: detail.hasPart4,
    isPublished: detail.isPublished,
    createdAt: detail.createdAt.toISOString(),
    updatedAt: detail.updatedAt.toISOString(),
    course: detail.course,
    lesson: detail.lesson,
    classOverrides: detail.classOverrides.map((item) => ({
      id: item.id,
      examId: item.examId,
      classGroupId: item.classGroupId,
      openAt: item.openAt ? item.openAt.toISOString() : null,
      closeAt: item.closeAt ? item.closeAt.toISOString() : null,
      isHidden: item.isHidden,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    })),
    courseClassGroups: detail.courseClassGroups.map((group) => ({
      id: group.id,
      courseId: group.courseId,
      name: group.name,
      joinCode: group.joinCode,
      isActive: group.isActive,
      createdAt: group.createdAt.toISOString(),
    })),
    attemptCount: detail.attemptCount,
    finishedAttemptCount: detail.finishedAttemptCount,
    waitingEssayCount: detail.waitingEssayCount,
  };

  return (
    <ExamBuilderWorkspace
      mode="edit"
      initialExam={initialExam}
      initialAssetUrls={initialAssetUrls}
      coursePicker={coursePicker}
      justCreated={query.created === "1"}
    />
  );
}
