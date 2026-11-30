import Link from "next/link";
import { notFound } from "next/navigation";
import { AttemptStatus, UserRole } from "@prisma/client";
import { ArrowLeft, Lock } from "lucide-react";
import { db } from "@/lib/db";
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
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { ExamRoomWorkspace } from "@/app/(student)/student/exams/[examId]/_components/ExamRoomWorkspace";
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

      <section className="rounded-xl border border-[#E4E3DD] bg-white p-6">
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

export default async function StudentExamRoomPage(context: {
  params: Promise<{ examId: string }>;
  searchParams: Promise<{ classGroupId?: string | string[] }>;
}) {
  const [{ examId }, query] = await Promise.all([
    context.params,
    context.searchParams,
  ]);
  const rawClassGroupId = Array.isArray(query.classGroupId)
    ? query.classGroupId[0]
    : query.classGroupId;
  const classGroupId = rawClassGroupId?.trim() || undefined;

  const { tenant, session } = await requireActiveTenantShell("/student");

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
    const latestFinished =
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
      classGroupId={classGroupId ?? null}
      initialAccess={serializeExamAccess(accessDto)}
      initialAttemptsList={serializeAttemptsList(attemptsDto)}
      initialSubmittedResult={initialSubmittedResult}
    />
  );
}
