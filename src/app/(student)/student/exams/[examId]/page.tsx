import Link from "next/link";
import { notFound } from "next/navigation";
import { AttemptStatus, UserRole } from "@prisma/client";
import { ArrowLeft, Lock, Wallet } from "lucide-react";
import { db } from "@/lib/db";
import { TuitionPaymentRequiredError } from "@/modules/tuition/domain-errors";
import {
  type ExamAttemptSessionDto,
  type StudentExamAttemptsListDto,
  type SubmittedAttemptResultDto,
  finalizeExpiredOrphanAttempts,
  getStudentExamAttemptDetail,
  listStudentExamAttempts,
} from "@/modules/exams/attempts";
import {
  ExamAccessError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import {
  type StudentExamSafeAccessDto,
  getStudentExamSafeAccess,
} from "@/modules/exams/service";
import { normalizeQuestionsSchemaFromDb } from "@/modules/exams/student-context";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { ExamRoomWorkspace } from "@/app/(student)/student/exams/[examId]/_components/ExamRoomWorkspace";
import {
  PaywallExamReviewSection,
  type PaywallScoreCardBrandContext,
} from "@/app/(student)/student/exams/[examId]/_components/PaywallExamReviewSection";
import type {
  AttemptsListClientDto,
  ExamAttemptSessionClientDto,
  StudentExamSafeAccessClientDto,
  SubmittedAttemptResultClientDto,
} from "@/app/(student)/student/exams/[examId]/_components/types";

export const dynamic = "force-dynamic";

const FINISHED_STATUSES = new Set<AttemptStatus>([
  AttemptStatus.SUBMITTED,
  AttemptStatus.WAITING_ESSAY,
  AttemptStatus.GRADED,
]);

function serializeExamAccess(
  dto: StudentExamSafeAccessDto
): StudentExamSafeAccessClientDto {
  return {
    ...dto,
    openAt: dto.openAt ? dto.openAt.toISOString() : null,
    closeAt: dto.closeAt ? dto.closeAt.toISOString() : null,
    reveal: {
      canReveal: dto.reveal.canReveal,
      revealAt: dto.reveal.revealAt ? dto.reveal.revealAt.toISOString() : null,
      reason: dto.reveal.reason,
    },
  };
}

function serializeAttemptSession(
  dto: ExamAttemptSessionDto
): ExamAttemptSessionClientDto {
  return {
    ...dto,
    essayPhotoKeys: dto.essayPhotoKeys,
    essayPhotoUrls: dto.essayPhotoUrls,
    startedAt: dto.startedAt.toISOString(),
    mcqDeadlineAt: dto.mcqDeadlineAt ? dto.mcqDeadlineAt.toISOString() : null,
    essayDeadlineAt: dto.essayDeadlineAt
      ? dto.essayDeadlineAt.toISOString()
      : null,
    mcqLockedAt: dto.mcqLockedAt ? dto.mcqLockedAt.toISOString() : null,
    submittedAt: dto.submittedAt ? dto.submittedAt.toISOString() : null,
    updatedAt: dto.updatedAt.toISOString(),
    answersUpdatedAt: dto.answersUpdatedAt.toISOString(),
  };
}

function serializeAttemptsList(
  dto: StudentExamAttemptsListDto
): AttemptsListClientDto {
  return {
    ...dto,
    activeAttempt: dto.activeAttempt
      ? serializeAttemptSession(dto.activeAttempt)
      : null,
    attempts: dto.attempts.map((entry) => ({
      ...entry,
      startedAt: entry.startedAt.toISOString(),
      mcqDeadlineAt: entry.mcqDeadlineAt
        ? entry.mcqDeadlineAt.toISOString()
        : null,
      essayDeadlineAt: entry.essayDeadlineAt
        ? entry.essayDeadlineAt.toISOString()
        : null,
      mcqLockedAt: entry.mcqLockedAt ? entry.mcqLockedAt.toISOString() : null,
      submittedAt: entry.submittedAt ? entry.submittedAt.toISOString() : null,
      createdAt: entry.createdAt.toISOString(),
    })),
  };
}

function serializeSubmittedResult(
  dto: SubmittedAttemptResultDto
): SubmittedAttemptResultClientDto {
  return {
    ...dto,
    attempt: {
      ...dto.attempt,
      essayPhotoKeys: dto.attempt.essayPhotoKeys,
      essayPhotoUrls: dto.attempt.essayPhotoUrls,
      essayScores: dto.attempt.essayScores,
      startedAt: dto.attempt.startedAt.toISOString(),
      mcqDeadlineAt: dto.attempt.mcqDeadlineAt
        ? dto.attempt.mcqDeadlineAt.toISOString()
        : null,
      essayDeadlineAt: dto.attempt.essayDeadlineAt
        ? dto.attempt.essayDeadlineAt.toISOString()
        : null,
      mcqLockedAt: dto.attempt.mcqLockedAt
        ? dto.attempt.mcqLockedAt.toISOString()
        : null,
      submittedAt: dto.attempt.submittedAt
        ? dto.attempt.submittedAt.toISOString()
        : null,
    },
    reveal: {
      canReveal: dto.reveal.canReveal,
      revealAt: dto.reveal.revealAt ? dto.reveal.revealAt.toISOString() : null,
      reason: dto.reveal.reason,
    },
  };
}

function AccessNoticePanel({
  title,
  message,
  backHref,
  backLabel,
}: {
  title: string;
  message: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="space-y-4">
      <Link
        href={backHref}
        className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[#52525B] transition-colors duration-150 hover:text-[#18181B] sm:min-h-[36px]"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>{backLabel}</span>
      </Link>

      <section className="rounded-xl border border-[#D5DDE8] bg-white p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
            <Lock className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-[-0.01em] text-[#18181B]">
              {title}
            </h1>
            <p className="mt-1 max-w-[70ch] text-sm text-[#52525B]">{message}</p>
            <div className="mt-4">
              <Link
                href={backHref}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] sm:min-h-[36px]"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>{backLabel}</span>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

const PAYWALL_STATUS_LABELS: Record<AttemptStatus, string> = {
  IN_PROGRESS: "Đang làm",
  MCQ_LOCKED_UPLOADING_ESSAY: "Đang tải Tự luận",
  SUBMITTED: "Đã nộp",
  WAITING_ESSAY: "Chờ chấm Tự luận",
  GRADED: "Đã chấm điểm",
};

function formatScoreDisplay(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return "—";
  return Number.isInteger(score)
    ? String(score)
    : score.toFixed(2).replace(/\.?0+$/, "");
}

function formatViAttemptTime(date: Date | null): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(date);
}

function PaywallExamNoticePanel({
  message,
  backHref,
  backLabel,
  attemptsDto,
  latestTeacherComment,
  paywallAccess,
  serializedAttemptsList,
  initialSubmittedResult,
  classGroupId,
  tenantSlug,
  isCookieTenant,
  scoreCardContext,
}: {
  message: string;
  backHref: string;
  backLabel: string;
  attemptsDto: StudentExamAttemptsListDto | null;
  latestTeacherComment: string | null;
  paywallAccess: StudentExamSafeAccessClientDto | null;
  serializedAttemptsList: AttemptsListClientDto | null;
  initialSubmittedResult: SubmittedAttemptResultClientDto | null;
  classGroupId: string | null;
  tenantSlug: string;
  isCookieTenant: boolean;
  scoreCardContext: PaywallScoreCardBrandContext | null;
}) {
  const finishedAttempts = (attemptsDto?.attempts ?? []).filter((a) =>
    FINISHED_STATUSES.has(a.status)
  );
  const bestScore = finishedAttempts.reduce<number | null>((best, item) => {
    const score = item.totalScore ?? item.autoScore;
    if (score === null || !Number.isFinite(score)) return best;
    return best === null ? score : Math.max(best, score);
  }, null);

  return (
    <div className="space-y-4">
      <Link
        href={backHref}
        className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[#52525B] transition-colors duration-150 hover:text-[#18181B] sm:min-h-[36px]"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>{backLabel}</span>
      </Link>

      <section className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#FDE68A] bg-white text-[#B45309]">
              <Wallet className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-semibold tracking-[-0.01em] text-[#92400E]">
                {attemptsDto ? attemptsDto.title : "Cần hoàn tất học phí để mở đề thi"}
              </h1>
              <p className="mt-1 max-w-[70ch] text-sm text-[#B45309]">{message}</p>
              {finishedAttempts.length > 0 && (
                <p className="mt-1 text-xs text-[#92400E]">
                  Lượt làm bài mới sẽ tự động mở ngay khi giáo viên xác nhận học phí. Bên dưới là lịch sử bài đã nộp trước đó của bạn.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/student/tuition"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1E40AF] sm:min-h-[36px]"
            >
              <Wallet className="h-4 w-4" />
              <span>Mở trang Học phí &amp; VietQR</span>
            </Link>
            <Link
              href={backHref}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg border border-[#D5DDE8] bg-white px-4 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9] sm:min-h-[36px]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{backLabel}</span>
            </Link>
          </div>
        </div>
      </section>

      {finishedAttempts.length > 0 &&
      attemptsDto &&
      paywallAccess &&
      serializedAttemptsList &&
      initialSubmittedResult &&
      scoreCardContext ? (
        <PaywallExamReviewSection
          paywallAccess={paywallAccess}
          attemptsList={serializedAttemptsList}
          initialSubmittedResult={initialSubmittedResult}
          classGroupId={classGroupId}
          tenantSlug={tenantSlug}
          isCookieTenant={isCookieTenant}
          scoreCardContext={scoreCardContext}
        />
      ) : finishedAttempts.length > 0 && attemptsDto ? (
        <section className="overflow-hidden rounded-xl border border-[#D5DDE8] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D5DDE8] px-5 py-3.5">
            <h2 className="text-base font-semibold text-[#18181B]">
              Lịch sử bài đã nộp ({finishedAttempts.length})
            </h2>
            {bestScore !== null && (
              <span className="tabular-nums text-sm font-semibold text-[#1D4ED8]">
                Điểm cao nhất: {formatScoreDisplay(bestScore)}/
                {formatScoreDisplay(attemptsDto.totalMaxScore)}
              </span>
            )}
          </div>

          <div className="divide-y divide-[#E2E8F0]">
            {finishedAttempts.map((item, idx) => (
              <div
                key={item.id}
                className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#18181B]">
                      Lần {finishedAttempts.length - idx}
                    </span>
                    <span className="inline-flex items-center rounded border border-[#D5DDE8] bg-[#F8FAFC] px-2 py-0.5 text-xs font-medium text-[#52525B]">
                      {PAYWALL_STATUS_LABELS[item.status]}
                    </span>
                  </div>
                  <p className="tabular-nums text-xs text-[#52525B]">
                    Nộp bài: {formatViAttemptTime(item.submittedAt)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-4 tabular-nums text-sm">
                  <span className="text-xs text-[#52525B]">
                    Trắc nghiệm:{" "}
                    <strong className="text-[#18181B]">
                      {formatScoreDisplay(item.autoScore)}
                    </strong>
                  </span>
                  {attemptsDto.hasPart4 && (
                    <span className="text-xs text-[#52525B]">
                      Tự luận:{" "}
                      <strong className="text-[#18181B]">
                        {formatScoreDisplay(item.essayScore)}
                      </strong>
                    </span>
                  )}
                  <span className="rounded-md bg-[#EFF6FF] px-2.5 py-1 text-sm font-semibold text-[#1D4ED8]">
                    Tổng: {formatScoreDisplay(item.totalScore)}/
                    {formatScoreDisplay(attemptsDto.totalMaxScore)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {latestTeacherComment && (
            <div className="border-t border-[#D5DDE8] bg-[#F8FAFC] px-5 py-3.5 text-sm text-[#18181B]">
              <p className="text-xs font-semibold text-[#52525B]">
                Nhận xét của giáo viên (bài gần nhất):
              </p>
              <p className="mt-1 whitespace-pre-line">{latestTeacherComment}</p>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}

export default async function StudentExamRoomPage(context: {
  params: Promise<{ examId: string }>;
  searchParams: Promise<{
    classGroupId?: string | string[];
    attemptId?: string | string[];
  }>;
}) {
  const [{ examId }, query] = await Promise.all([
    context.params,
    context.searchParams,
  ]);
  const rawClassGroupId = Array.isArray(query.classGroupId)
    ? query.classGroupId[0]
    : query.classGroupId;
  const classGroupId = rawClassGroupId?.trim() || undefined;
  const rawAttemptId = Array.isArray(query.attemptId)
    ? query.attemptId[0]
    : query.attemptId;
  const requestedAttemptId = rawAttemptId?.trim() || undefined;

  const { tenant, isCookieTenant, session, brandName, teacherName } =
    await requireActiveTenantShell("/student");

  if (session.user.role !== UserRole.STUDENT) {
    const isTeacher = session.user.role === UserRole.TEACHER;
    return (
      <AccessNoticePanel
        title="Không thể truy cập phòng thi học sinh"
        message="Chỉ tài khoản học sinh mới có thể mở phòng làm bài thi. Vui lòng quay lại trang quản lý phù hợp với vai trò của bạn."
        backHref={isTeacher ? "/admin/exams" : "/student"}
        backLabel={isTeacher ? "Quay lại quản lý đề thi" : "Quay lại cổng học tập"}
      />
    );
  }

  const backHref = classGroupId
    ? `/student/classes/${classGroupId}`
    : "/student";
  const backLabel = classGroupId
    ? "Quay lại bài học"
    : "Quay lại lớp học của tôi";

  let accessDto: StudentExamSafeAccessDto;
  let attemptsDto: StudentExamAttemptsListDto;

  try {
    await finalizeExpiredOrphanAttempts(db, {
      tenantId: tenant.id,
      userId: session.user.id,
      examId,
    });

    [accessDto, attemptsDto] = await Promise.all([
      getStudentExamSafeAccess(db, {
        tenantId: tenant.id,
        userId: session.user.id,
        examId,
        classGroupId,
      }),
      listStudentExamAttempts(db, {
        tenantId: tenant.id,
        userId: session.user.id,
        examId,
        classGroupId,
      }),
    ]);
  } catch (error) {
    if (error instanceof TuitionPaymentRequiredError) {
      let safeAttemptsDto: StudentExamAttemptsListDto | null = null;
      let latestTeacherComment: string | null = null;
      let paywallAccess: StudentExamSafeAccessClientDto | null = null;
      let serializedAttemptsList: AttemptsListClientDto | null = null;
      let initialPaywallSubmittedResult: SubmittedAttemptResultClientDto | null =
        null;
      let scoreCardContext: PaywallScoreCardBrandContext | null = null;

      try {
        safeAttemptsDto = await listStudentExamAttempts(db, {
          tenantId: tenant.id,
          userId: session.user.id,
          examId,
          classGroupId,
        });
        const finishedAttempts = safeAttemptsDto.attempts.filter((item) =>
          FINISHED_STATUSES.has(item.status)
        );
        const requestedFinished = requestedAttemptId
          ? finishedAttempts.find((item) => item.id === requestedAttemptId)
          : undefined;
        const targetFinished = requestedFinished ?? finishedAttempts[0] ?? null;

        if (targetFinished) {
          const targetClassId =
            classGroupId ?? targetFinished.classGroupId ?? null;
          const [detail, examRow, siteSetting, classGroupRow] =
            await Promise.all([
              getStudentExamAttemptDetail(db, {
                tenantId: tenant.id,
                userId: session.user.id,
                attemptId: targetFinished.id,
              }),
              db.exam.findFirst({
                where: { id: examId, tenantId: tenant.id },
                select: {
                  isPublicTrial: true,
                  isFreePreview: true,
                  courseId: true,
                  lessonId: true,
                  hardCutoffAtClose: true,
                  passScore: true,
                  trueFalseScoringMode: true,
                  openAt: true,
                  closeAt: true,
                  questionsSchemaJson: true,
                },
              }),
              db.siteSetting.findUnique({
                where: { tenantId: tenant.id },
                select: { primaryColor: true },
              }),
              targetClassId
                ? db.classGroup.findFirst({
                    where: { id: targetClassId, tenantId: tenant.id },
                    select: { name: true },
                  })
                : Promise.resolve(null),
            ]);

          if (detail.kind === "SUBMITTED") {
            latestTeacherComment = detail.result.attempt.teacherComment;
            initialPaywallSubmittedResult = serializeSubmittedResult(
              detail.result
            );
            serializedAttemptsList = serializeAttemptsList(safeAttemptsDto);

            const bestScore = finishedAttempts.reduce<number | null>(
              (best, item) => {
                const score = item.totalScore ?? item.autoScore;
                if (score === null || !Number.isFinite(score)) return best;
                return best === null ? score : Math.max(best, score);
              },
              null
            );

            paywallAccess = {
              id: safeAttemptsDto.examId,
              title: safeAttemptsDto.title,
              mode: safeAttemptsDto.mode,
              isPublicTrial: examRow?.isPublicTrial ?? false,
              isFreePreview: examRow?.isFreePreview ?? false,
              courseId: examRow?.courseId ?? null,
              lessonId: examRow?.lessonId ?? null,
              durationMinutes: safeAttemptsDto.durationMinutes,
              hardCutoffAtClose: examRow?.hardCutoffAtClose ?? true,
              essayUploadGraceMinutes: safeAttemptsDto.essayUploadGraceMinutes,
              maxAttempts: safeAttemptsDto.maxAttempts,
              passScore: examRow?.passScore ?? null,
              trueFalseScoringMode:
                examRow?.trueFalseScoringMode ?? "PROGRESSIVE_2018",
              totalMaxScore: safeAttemptsDto.totalMaxScore,
              questionsSchema: normalizeQuestionsSchemaFromDb(
                examRow?.questionsSchemaJson ?? null
              ),
              availability: "CLOSED",
              openAt: examRow?.openAt ? examRow.openAt.toISOString() : null,
              closeAt: examRow?.closeAt ? examRow.closeAt.toISOString() : null,
              examPdfUrl: null,
              reveal: initialPaywallSubmittedResult.reveal,
              attemptProgress: {
                attemptsUsed: safeAttemptsDto.attemptsUsed,
                latestOrBestScore: bestScore,
              },
              answerKey: initialPaywallSubmittedResult.answerKey,
              solutionPdfUrl: initialPaywallSubmittedResult.solutionPdfUrl,
              solutionYoutubeEmbedUrl:
                initialPaywallSubmittedResult.solutionYoutubeEmbedUrl,
            };

            scoreCardContext = {
              brandName,
              teacherName: teacherName ?? brandName,
              primaryColor: siteSetting?.primaryColor || "#1d4ed8",
              studentName: session.user.fullName,
              classGroupName: classGroupRow?.name ?? null,
            };
          }
        }
      } catch (historyError) {
        if (historyError instanceof ExamNotFoundError) {
          notFound();
        }
        if (
          historyError instanceof ExamAccessError ||
          historyError instanceof ExamValidationError
        ) {
          return (
            <AccessNoticePanel
              title="Không thể mở phòng thi"
              message={historyError.message}
              backHref={backHref}
              backLabel={backLabel}
            />
          );
        }
        throw historyError;
      }

      return (
        <PaywallExamNoticePanel
          message={error.message}
          backHref={backHref}
          backLabel={backLabel}
          attemptsDto={safeAttemptsDto}
          latestTeacherComment={latestTeacherComment}
          paywallAccess={paywallAccess}
          serializedAttemptsList={serializedAttemptsList}
          initialSubmittedResult={initialPaywallSubmittedResult}
          classGroupId={classGroupId ?? null}
          tenantSlug={tenant.slug}
          isCookieTenant={isCookieTenant}
          scoreCardContext={scoreCardContext}
        />
      );
    }
    if (error instanceof ExamNotFoundError) {
      notFound();
    }
    if (error instanceof ExamAccessError || error instanceof ExamValidationError) {
      return (
        <AccessNoticePanel
          title="Không thể mở phòng thi"
          message={error.message}
          backHref={backHref}
          backLabel={backLabel}
        />
      );
    }
    throw error;
  }

  let initialSubmittedResult: SubmittedAttemptResultClientDto | null = null;
  if (!attemptsDto.activeAttempt && attemptsDto.attempts.length > 0) {
    const requestedFinished = requestedAttemptId
      ? attemptsDto.attempts.find(
          (item) =>
            item.id === requestedAttemptId && FINISHED_STATUSES.has(item.status)
        )
      : undefined;
    const latestFinished =
      requestedFinished ??
      attemptsDto.attempts.find((item) => FINISHED_STATUSES.has(item.status)) ??
      attemptsDto.attempts[0];
    if (latestFinished) {
      const detail = await getStudentExamAttemptDetail(db, {
        tenantId: tenant.id,
        userId: session.user.id,
        attemptId: latestFinished.id,
      });
      if (detail.kind === "SUBMITTED") {
        initialSubmittedResult = serializeSubmittedResult(detail.result);
      }
    }
  }

  return (
    <ExamRoomWorkspace
      tenantSlug={tenant.slug}
      isCookieTenant={isCookieTenant}
      classGroupId={classGroupId ?? null}
      initialAccess={serializeExamAccess(accessDto)}
      initialAttemptsList={serializeAttemptsList(attemptsDto)}
      initialSubmittedResult={initialSubmittedResult}
    />
  );
}
