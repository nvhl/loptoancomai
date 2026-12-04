import { createHash, randomBytes } from "node:crypto";
import {
  Prisma,
  TrialLeadStatus,
  type PrismaClient,
} from "@prisma/client";
import { normalizeVnPhone } from "@/modules/auth/phone";
import { sanitizePlainText } from "@/modules/branding/sanitize";
import { buildYoutubeEmbedUrl } from "@/modules/courses/youtube";
import {
  gradeExamObjectiveAnswers,
  type ObjectiveGradingItemResult,
} from "@/modules/exams/grading";
import {
  studentAnswersPayloadSchema,
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  type StudentAnswersPayload,
} from "@/modules/exams/schema";
import {
  normalizeAnswerKeyFromDb,
  normalizeQuestionsSchemaFromDb,
} from "@/modules/exams/student-context";
import { sanitizeExcelCell } from "@/modules/reports/helpers";
import { hashIdentifier } from "@/modules/security/rate-limit";
import { createPresignedDownloadUrlForTenant } from "@/modules/storage/r2";
import {
  TrialAccessError,
  TrialNotFoundError,
  TrialValidationError,
} from "./errors";

const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function requireTenantId(raw: string): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || !TENANT_ID_PATTERN.test(trimmed)) {
    throw new TrialValidationError("Không xác định được không gian lớp học.");
  }
  return trimmed;
}

function hashAccessToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function generateAccessToken(): string {
  return randomBytes(24).toString("base64url");
}

async function safeSignTenantUrl(
  tenantId: string,
  key: string | null | undefined
): Promise<string | null> {
  if (!key || !key.startsWith(`tenants/${tenantId}/`)) {
    return null;
  }
  try {
    return await createPresignedDownloadUrlForTenant(tenantId, key, 7200);
  } catch {
    return null;
  }
}

function safeYoutubeEmbed(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return buildYoutubeEmbedUrl(rawUrl);
  } catch {
    return null;
  }
}

function countQuestions(schema: ExamQuestionsSchema): number {
  return (
    schema.part1.length +
    schema.part2.length +
    schema.part3.length +
    schema.part4.length
  );
}

function normalizeTrialAnswers(raw: unknown): StudentAnswersPayload {
  const parsed = studentAnswersPayloadSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : {};
}

export interface PublicTrialExamDetailDto {
  id: string;
  tenantId: string;
  title: string;
  durationMinutes: number;
  totalMaxScore: number;
  examPdfUrl: string | null;
  questionsSchema: ExamQuestionsSchema;
  questionCount: number;
  hasSolutionMaterials: boolean;
}

export interface TrialSubmissionLockedDto {
  submissionId: string;
  examId: string;
  examTitle: string;
  locked: true;
  autoScore: number;
  maxAutoScore: number;
  totalMaxScore: number;
  part1Score: number;
  part2Score: number;
  part3Score: number;
  answers: StudentAnswersPayload;
  itemResults: ObjectiveGradingItemResult[];
  submittedAt: string;
  hasSolutionMaterials: boolean;
}

export interface TrialSubmissionUnlockedDto {
  submissionId: string;
  examId: string;
  examTitle: string;
  locked: false;
  autoScore: number;
  maxAutoScore: number;
  totalMaxScore: number;
  part1Score: number;
  part2Score: number;
  part3Score: number;
  answers: StudentAnswersPayload;
  itemResults: ObjectiveGradingItemResult[];
  submittedAt: string;
  hasSolutionMaterials: boolean;
  answerKey: ExamAnswerKey;
  solutionPdfUrl: string | null;
  solutionYoutubeEmbedUrl: string | null;
  lead: {
    id: string;
    fullName: string;
    phone: string;
    schoolGrade: string | null;
  };
}

/**
 * List published Freemium public trial exams for a single active tenant.
 */
export async function listPublicTrialExams(
  database: PrismaClient,
  rawTenantId: string
) {
  const tenantId = requireTenantId(rawTenantId);
  const exams = await database.exam.findMany({
    where: {
      tenantId,
      isPublicTrial: true,
      isPublished: true,
    },
    orderBy: [{ createdAt: "desc" }],
    take: 30,
    select: {
      id: true,
      title: true,
      durationMinutes: true,
      totalMaxScore: true,
      questionsSchemaJson: true,
      solutionPdfKey: true,
      solutionYoutubeUrl: true,
    },
  });

  return exams.map((exam) => {
    const schema = normalizeQuestionsSchemaFromDb(exam.questionsSchemaJson);
    return {
      id: exam.id,
      title: exam.title,
      durationMinutes: exam.durationMinutes,
      totalMaxScore: exam.totalMaxScore,
      questionCount: countQuestions(schema),
      hasSolutionMaterials: Boolean(
        exam.solutionPdfKey || exam.solutionYoutubeUrl
      ),
    };
  });
}

/**
 * Load a single public trial exam for guest taking.
 * NEVER returns answerKey, solutionPdfUrl, or solutionYoutubeUrl.
 */
export async function getPublicTrialExam(
  database: PrismaClient,
  input: { tenantId: string; examId: string }
): Promise<PublicTrialExamDetailDto> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = input.examId?.trim();
  if (!examId) {
    throw new TrialNotFoundError("Không tìm thấy đề thi thử.");
  }

  const exam = await database.exam.findFirst({
    where: {
      id: examId,
      tenantId,
      isPublicTrial: true,
      isPublished: true,
    },
    select: {
      id: true,
      tenantId: true,
      title: true,
      durationMinutes: true,
      totalMaxScore: true,
      examPdfKey: true,
      solutionPdfKey: true,
      solutionYoutubeUrl: true,
      questionsSchemaJson: true,
    },
  });

  if (!exam) {
    throw new TrialNotFoundError(
      "Đề thi thử này không tồn tại hoặc chưa được công khai."
    );
  }

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    exam.questionsSchemaJson
  );
  const examPdfUrl = await safeSignTenantUrl(tenantId, exam.examPdfKey);

  return {
    id: exam.id,
    tenantId: exam.tenantId,
    title: exam.title,
    durationMinutes: exam.durationMinutes,
    totalMaxScore: exam.totalMaxScore,
    examPdfUrl,
    questionsSchema,
    questionCount: countQuestions(questionsSchema),
    hasSolutionMaterials: Boolean(
      exam.solutionPdfKey || exam.solutionYoutubeUrl
    ),
  };
}

/**
 * Grade a guest's trial submission immediately and persist it in `TrialExamSubmission`
 * (strictly separate from official `ExamAttempt`).
 * Returns score + per-question right/wrong ONLY; answerKey & solutions stay locked server-side.
 */
export async function submitPublicTrialExam(
  database: PrismaClient,
  input: {
    tenantId: string;
    examId: string;
    answers: StudentAnswersPayload;
    clientIp?: string | null;
  }
): Promise<{
  accessToken: string;
  result: TrialSubmissionLockedDto;
}> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = input.examId?.trim();
  if (!examId) {
    throw new TrialNotFoundError("Không tìm thấy đề thi thử.");
  }

  const exam = await database.exam.findFirst({
    where: {
      id: examId,
      tenantId,
      isPublicTrial: true,
      isPublished: true,
    },
    select: {
      id: true,
      title: true,
      totalMaxScore: true,
      trueFalseScoringMode: true,
      questionsSchemaJson: true,
      answerKeyJson: true,
      solutionPdfKey: true,
      solutionYoutubeUrl: true,
    },
  });

  if (!exam) {
    throw new TrialNotFoundError(
      "Đề thi thử này không tồn tại hoặc chưa được công khai."
    );
  }

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    exam.questionsSchemaJson
  );
  const answerKey = normalizeAnswerKeyFromDb(exam.answerKeyJson);
  const normalizedAnswers = normalizeTrialAnswers(input.answers);

  const graded = gradeExamObjectiveAnswers({
    questionsSchema,
    answerKey,
    studentAnswers: normalizedAnswers,
    trueFalseScoringMode: exam.trueFalseScoringMode,
  });

  const accessToken = generateAccessToken();
  const accessTokenHash = hashAccessToken(accessToken);
  const clientIpHash = input.clientIp
    ? hashIdentifier(`trial-ip:${tenantId}:${input.clientIp}`)
    : null;

  const submission = await database.trialExamSubmission.create({
    data: {
      tenantId,
      examId: exam.id,
      accessTokenHash,
      answersJson: normalizedAnswers as unknown as Prisma.InputJsonValue,
      autoScore: graded.autoScore,
      totalMaxScore: exam.totalMaxScore,
      itemResultsJson: graded.itemResults as unknown as Prisma.InputJsonValue,
      clientIpHash,
    },
  });

  return {
    accessToken,
    result: {
      submissionId: submission.id,
      examId: exam.id,
      examTitle: exam.title,
      locked: true,
      autoScore: graded.autoScore,
      maxAutoScore: graded.maxAutoScore,
      totalMaxScore: exam.totalMaxScore,
      part1Score: graded.part1Score,
      part2Score: graded.part2Score,
      part3Score: graded.part3Score,
      answers: normalizedAnswers,
      itemResults: graded.itemResults,
      submittedAt: submission.submittedAt.toISOString(),
      hasSolutionMaterials: Boolean(
        exam.solutionPdfKey || exam.solutionYoutubeUrl
      ),
    },
  };
}

/**
 * Unlock detailed answer key + PDF solution + YouTube walkthrough ONLY after
 * the guest completes quick lead registration with explicit consent.
 */
export async function unlockTrialSubmissionWithLead(
  database: PrismaClient,
  input: {
    tenantId: string;
    submissionId: string;
    accessToken: string;
    fullName: string;
    phone: string;
    schoolGrade?: string | null;
    consentAccepted: boolean;
  }
): Promise<TrialSubmissionUnlockedDto> {
  const tenantId = requireTenantId(input.tenantId);
  const submissionId = input.submissionId?.trim();
  const token = input.accessToken?.trim();

  if (!submissionId || !token) {
    throw new TrialAccessError("Thiếu mã xác thực bài thi thử.");
  }

  if (input.consentAccepted !== true) {
    throw new TrialValidationError(
      "Vui lòng đồng ý cho giáo viên liên hệ tư vấn học tập trước khi mở khóa đáp án."
    );
  }

  const cleanName = sanitizePlainText(input.fullName, 100);
  if (!cleanName || cleanName.length < 2) {
    throw new TrialValidationError("Vui lòng nhập họ và tên hợp lệ (ít nhất 2 ký tự).");
  }

  const normalizedPhone = normalizeVnPhone(input.phone);
  const cleanGrade = sanitizePlainText(input.schoolGrade, 40);
  const tokenHash = hashAccessToken(token);

  const submission = await database.trialExamSubmission.findFirst({
    where: {
      id: submissionId,
      tenantId,
      exam: {
        isPublicTrial: true,
        isPublished: true,
      },
    },
    include: {
      exam: {
        select: {
          id: true,
          title: true,
          totalMaxScore: true,
          trueFalseScoringMode: true,
          questionsSchemaJson: true,
          answerKeyJson: true,
          solutionPdfKey: true,
          solutionYoutubeUrl: true,
        },
      },
    },
  });

  if (!submission) {
    throw new TrialNotFoundError("Không tìm thấy bài thi thử.");
  }
  if (submission.accessTokenHash !== tokenHash) {
    throw new TrialAccessError("Mã xác thực bài thi thử không hợp lệ.");
  }

  const lead = await database.$transaction(async (tx) => {
    const upsertedLead = await tx.trialLead.upsert({
      where: {
        tenantId_phone: {
          tenantId,
          phone: normalizedPhone,
        },
      },
      update: {
        fullName: cleanName,
        ...(cleanGrade ? { schoolGrade: cleanGrade } : {}),
        consentAccepted: true,
      },
      create: {
        tenantId,
        fullName: cleanName,
        phone: normalizedPhone,
        schoolGrade: cleanGrade,
        consentAccepted: true,
        status: TrialLeadStatus.NEW,
      },
    });

    await tx.trialExamSubmission.update({
      where: { id: submission.id },
      data: { leadId: upsertedLead.id },
    });

    return upsertedLead;
  });

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    submission.exam.questionsSchemaJson
  );
  const answerKey = normalizeAnswerKeyFromDb(submission.exam.answerKeyJson);
  const studentAnswers = normalizeTrialAnswers(submission.answersJson);
  const graded = gradeExamObjectiveAnswers({
    questionsSchema,
    answerKey,
    studentAnswers,
    trueFalseScoringMode: submission.exam.trueFalseScoringMode,
  });

  const solutionPdfUrl = await safeSignTenantUrl(
    tenantId,
    submission.exam.solutionPdfKey
  );
  const solutionYoutubeEmbedUrl = safeYoutubeEmbed(
    submission.exam.solutionYoutubeUrl
  );

  return {
    submissionId: submission.id,
    examId: submission.exam.id,
    examTitle: submission.exam.title,
    locked: false,
    autoScore: submission.autoScore,
    maxAutoScore: graded.maxAutoScore,
    totalMaxScore: submission.totalMaxScore,
    part1Score: graded.part1Score,
    part2Score: graded.part2Score,
    part3Score: graded.part3Score,
    answers: studentAnswers,
    itemResults: graded.itemResults,
    submittedAt: submission.submittedAt.toISOString(),
    hasSolutionMaterials: Boolean(
      submission.exam.solutionPdfKey || submission.exam.solutionYoutubeUrl
    ),
    answerKey,
    solutionPdfUrl,
    solutionYoutubeEmbedUrl,
    lead: {
      id: lead.id,
      fullName: lead.fullName,
      phone: lead.phone,
      schoolGrade: lead.schoolGrade,
    },
  };
}

/**
 * Retrieve a trial submission result using its access token.
 * Enforces the server-side solution lock when `leadId === null`.
 */
export async function getTrialSubmissionResult(
  database: PrismaClient,
  input: { tenantId: string; submissionId: string; accessToken: string }
): Promise<TrialSubmissionLockedDto | TrialSubmissionUnlockedDto> {
  const tenantId = requireTenantId(input.tenantId);
  const submissionId = input.submissionId?.trim();
  const token = input.accessToken?.trim();
  if (!submissionId || !token) {
    throw new TrialAccessError("Thiếu mã xác thực bài thi thử.");
  }

  const submission = await database.trialExamSubmission.findFirst({
    where: {
      id: submissionId,
      tenantId,
      exam: {
        isPublicTrial: true,
        isPublished: true,
      },
    },
    include: {
      lead: true,
      exam: {
        select: {
          id: true,
          title: true,
          totalMaxScore: true,
          trueFalseScoringMode: true,
          questionsSchemaJson: true,
          answerKeyJson: true,
          solutionPdfKey: true,
          solutionYoutubeUrl: true,
        },
      },
    },
  });

  if (!submission) {
    throw new TrialNotFoundError("Không tìm thấy bài thi thử.");
  }
  if (submission.accessTokenHash !== hashAccessToken(token)) {
    throw new TrialAccessError("Mã xác thực bài thi thử không hợp lệ.");
  }

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    submission.exam.questionsSchemaJson
  );
  const answerKey = normalizeAnswerKeyFromDb(submission.exam.answerKeyJson);
  const studentAnswers = normalizeTrialAnswers(submission.answersJson);
  const graded = gradeExamObjectiveAnswers({
    questionsSchema,
    answerKey,
    studentAnswers,
    trueFalseScoringMode: submission.exam.trueFalseScoringMode,
  });

  if (!submission.lead) {
    return {
      submissionId: submission.id,
      examId: submission.exam.id,
      examTitle: submission.exam.title,
      locked: true,
      autoScore: submission.autoScore,
      maxAutoScore: graded.maxAutoScore,
      totalMaxScore: submission.totalMaxScore,
      part1Score: graded.part1Score,
      part2Score: graded.part2Score,
      part3Score: graded.part3Score,
      answers: studentAnswers,
      itemResults: graded.itemResults,
      submittedAt: submission.submittedAt.toISOString(),
      hasSolutionMaterials: Boolean(
        submission.exam.solutionPdfKey || submission.exam.solutionYoutubeUrl
      ),
    };
  }

  const solutionPdfUrl = await safeSignTenantUrl(
    tenantId,
    submission.exam.solutionPdfKey
  );

  return {
    submissionId: submission.id,
    examId: submission.exam.id,
    examTitle: submission.exam.title,
    locked: false,
    autoScore: submission.autoScore,
    maxAutoScore: graded.maxAutoScore,
    totalMaxScore: submission.totalMaxScore,
    part1Score: graded.part1Score,
    part2Score: graded.part2Score,
    part3Score: graded.part3Score,
    answers: studentAnswers,
    itemResults: graded.itemResults,
    submittedAt: submission.submittedAt.toISOString(),
    hasSolutionMaterials: Boolean(
      submission.exam.solutionPdfKey || submission.exam.solutionYoutubeUrl
    ),
    answerKey,
    solutionPdfUrl,
    solutionYoutubeEmbedUrl: safeYoutubeEmbed(
      submission.exam.solutionYoutubeUrl
    ),
    lead: {
      id: submission.lead.id,
      fullName: submission.lead.fullName,
      phone: submission.lead.phone,
      schoolGrade: submission.lead.schoolGrade,
    },
  };
}

export interface TeacherTrialLeadDto {
  id: string;
  fullName: string;
  phone: string;
  schoolGrade: string | null;
  status: TrialLeadStatus;
  teacherNote: string | null;
  createdAt: string;
  updatedAt: string;
  submissionCount: number;
  bestScore: number | null;
  latestExamTitle: string | null;
  latestSubmittedAt: string | null;
}

/**
 * List potential trial students (leads) for a single teacher tenant.
 */
export async function listTeacherTrialLeads(
  database: PrismaClient,
  input: {
    tenantId: string;
    status?: TrialLeadStatus;
    search?: string;
  }
): Promise<TeacherTrialLeadDto[]> {
  const tenantId = requireTenantId(input.tenantId);
  const search = input.search?.trim();

  const leads = await database.trialLead.findMany({
    where: {
      tenantId,
      ...(input.status ? { status: input.status } : {}),
      ...(search
        ? {
            OR: [
              { fullName: { contains: search, mode: "insensitive" } },
              { phone: { contains: search, mode: "insensitive" } },
              { schoolGrade: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }],
    include: {
      submissions: {
        orderBy: [{ submittedAt: "desc" }],
        select: {
          autoScore: true,
          totalMaxScore: true,
          submittedAt: true,
          exam: { select: { title: true } },
        },
      },
    },
  });

  return leads.map((lead) => {
    const latest = lead.submissions[0] ?? null;
    const bestScore =
      lead.submissions.length > 0
        ? Math.max(...lead.submissions.map((s) => s.autoScore))
        : null;
    return {
      id: lead.id,
      fullName: lead.fullName,
      phone: lead.phone,
      schoolGrade: lead.schoolGrade,
      status: lead.status,
      teacherNote: lead.teacherNote,
      createdAt: lead.createdAt.toISOString(),
      updatedAt: lead.updatedAt.toISOString(),
      submissionCount: lead.submissions.length,
      bestScore,
      latestExamTitle: latest?.exam.title ?? null,
      latestSubmittedAt: latest?.submittedAt.toISOString() ?? null,
    };
  });
}

/**
 * Update a trial lead's status or teacher follow-up note strictly scoped to `tenantId`.
 */
export async function updateTeacherTrialLead(
  database: PrismaClient,
  input: {
    tenantId: string;
    leadId: string;
    status?: TrialLeadStatus;
    teacherNote?: string | null;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const leadId = input.leadId?.trim();
  if (!leadId) {
    throw new TrialNotFoundError("Không tìm thấy học sinh tiềm năng.");
  }

  const updates: Prisma.TrialLeadUpdateManyMutationInput = {};
  if (input.status !== undefined) {
    updates.status = input.status;
  }
  if (input.teacherNote !== undefined) {
    updates.teacherNote = sanitizePlainText(input.teacherNote, 500);
  }

  const [updated] = await database.trialLead.updateManyAndReturn({
    where: { id: leadId, tenantId },
    data: updates,
  });

  if (!updated) {
    throw new TrialNotFoundError(
      "Không tìm thấy học sinh tiềm năng trong không gian của bạn."
    );
  }

  return updated;
}

function escapeCsvField(raw: string): string {
  const safe = sanitizeExcelCell(raw);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Export tenant's trial leads as UTF-8 BOM CSV safe against spreadsheet formula injection.
 */
export async function exportTeacherTrialLeadsCsv(
  database: PrismaClient,
  input: { tenantId: string; status?: TrialLeadStatus }
): Promise<string> {
  const leads = await listTeacherTrialLeads(database, input);
  const header = [
    "Họ và tên",
    "Số điện thoại",
    "Khối / Lớp",
    "Trạng thái",
    "Số lượt thi thử",
    "Điểm cao nhất",
    "Đề thi gần nhất",
    "Ghi chú giáo viên",
    "Ngày đăng ký",
  ];

  const rows = leads.map((lead) =>
    [
      lead.fullName,
      lead.phone,
      lead.schoolGrade ?? "",
      lead.status,
      String(lead.submissionCount),
      lead.bestScore !== null ? String(lead.bestScore) : "",
      lead.latestExamTitle ?? "",
      lead.teacherNote ?? "",
      lead.createdAt,
    ]
      .map(escapeCsvField)
      .join(",")
  );

  return `\uFEFF${[header.map(escapeCsvField).join(","), ...rows].join("\r\n")}`;
}
