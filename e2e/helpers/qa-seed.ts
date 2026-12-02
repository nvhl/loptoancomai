import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  Prisma,
  type PrismaClient,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { hashPassword } from "@/modules/auth/password";
import { normalizeVnPhone } from "@/modules/auth/phone";
import {
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  validateExamQuestionsAndKey,
} from "@/modules/exams/schema";
import { getVnPeriodMonth } from "@/modules/tuition/bank-routing";

export interface QaSeededAsset {
  key: string;
  contentType: "application/pdf" | "image/png";
  kind: "pdf" | "png";
  label: string;
}

export interface QaSeedCredential {
  userId: string;
  phone: string;
  password: string;
  fullName: string;
}

export interface QaTenantSeedFixture {
  id: string;
  slug: string;
  name: string;
  teacher: QaSeedCredential;
  bankAccounts: Array<{
    id: string;
    bankBin: string;
    bankShortName: string;
    accountNumber: string;
    monthlyTargetCap: number | null;
  }>;
  course: {
    id: string;
    slug: string;
    title: string;
    termId: string;
    chapterId: string;
    lessonId: string;
    documentId: string;
    documentKey: string;
  };
  classGroups: Record<
    string,
    {
      id: string;
      name: string;
      joinCode: string;
      billingMode: BillingMode;
      tuitionAmount: number;
    }
  >;
  exams: Record<
    string,
    {
      id: string;
      title: string;
      mode: ExamMode;
      isPublicTrial: boolean;
      examPdfKey: string;
      solutionPdfKey: string | null;
      totalMaxScore: number;
    }
  >;
}

export interface QaSeedResult {
  superAdmin: QaSeedCredential;
  tenantA: QaTenantSeedFixture & {
    students: {
      hs1: QaSeedCredential & { classGroupId: string };
      hs2: QaSeedCredential & { classGroupId: string };
      googleStudent: {
        userId: string;
        phone: string;
        googleId: string;
        fullName: string;
        classGroupId: string;
      };
    };
    invoices: {
      hs1ApprovedInvoiceId: string;
      hs1TransferCode: string;
    };
  };
  tenantB: QaTenantSeedFixture & {
    students: {
      hsB: QaSeedCredential & { classGroupId: string };
    };
    invoices: {
      hsBUnpaidInvoiceId: string;
      hsBTransferCode: string;
    };
  };
  seededAssets: QaSeededAsset[];
}

export interface QaRuntimeMetadata {
  dbPort: number;
  databaseUrl: string;
  r2Port: number;
  r2BaseUrl: string;
  r2Bucket: string;
  appUrl: string;
  createdAt: string;
  seed: QaSeedResult;
}

interface QaSeedTimeContext {
  periodMonth: string;
  dueDate: Date;
  twoHoursAgo: Date;
  oneHourAgo: Date;
  sevenDaysLater: Date;
  tenDaysLater: Date;
}

export const QA_RUNTIME_ARTIFACT_PATH = resolve(
  process.cwd(),
  ".qa-artifacts/qa-runtime.json"
);

/**
 * Build a minimal syntactically valid single-page PDF 1.4 document with accurate xref offsets.
 */
export function buildMinimalValidPdf(title: string): Buffer {
  const safeTitle = title.replace(/[^\x20-\x7E]/g, "?");
  const streamContent = `BT /F1 14 Tf 50 750 Td (${safeTitle}) Tj ET`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, "utf8")} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  const header = "%PDF-1.4\n";
  const chunks: string[] = [header];
  const offsets: number[] = [0];
  let cursor = Buffer.byteLength(header, "utf8");

  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += Buffer.byteLength(obj, "utf8");
  }

  const xrefStart = cursor;
  const xrefRows = ["0000000000 65535 f \n"];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefRows.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }

  const trailer = `xref\n0 ${offsets.length}\n${xrefRows.join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(trailer);
  return Buffer.from(chunks.join(""), "utf8");
}

/**
 * Return a minimal valid 1x1 RGB PNG image buffer (67 bytes).
 */
export function buildMinimalValidPng(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
  );
}

/**
 * Persist QA runtime coordinates and seed identifiers to `.qa-artifacts/qa-runtime.json`.
 */
export function writeQaRuntimeArtifact(
  metadata: QaRuntimeMetadata,
  artifactPath: string = QA_RUNTIME_ARTIFACT_PATH
): void {
  mkdirSync(dirname(artifactPath), { recursive: true });
  writeFileSync(artifactPath, JSON.stringify(metadata, null, 2), "utf8");
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function buildTimeContext(now = new Date()): QaSeedTimeContext {
  return {
    periodMonth: getVnPeriodMonth(now),
    dueDate: new Date(now.getTime() + 7 * 86_400_000),
    twoHoursAgo: new Date(now.getTime() - 2 * 3_600_000),
    oneHourAgo: new Date(now.getTime() - 1 * 3_600_000),
    sevenDaysLater: new Date(now.getTime() + 7 * 86_400_000),
    tenDaysLater: new Date(now.getTime() + 10 * 86_400_000),
  };
}

async function upsertTenantPasswordUser(
  db: PrismaClient,
  input: {
    id: string;
    tenantId: string;
    phone: string;
    password: string;
    fullName: string;
    role: UserRole;
    schoolGrade?: string | null;
  }
): Promise<QaSeedCredential> {
  const normalizedPhone = normalizeVnPhone(input.phone);
  const passwordHash = await hashPassword(input.password);
  const sharedData = {
    passwordHash,
    fullName: input.fullName,
    schoolGrade: input.schoolGrade ?? null,
    role: input.role,
    mustChangePassword: false,
    isActive: true,
  };

  const user = await db.user.upsert({
    where: {
      tenantId_phone: {
        tenantId: input.tenantId,
        phone: normalizedPhone,
      },
    },
    create: {
      id: input.id,
      tenantId: input.tenantId,
      phone: normalizedPhone,
      ...sharedData,
    },
    update: sharedData,
    select: { id: true },
  });

  return {
    userId: user.id,
    phone: normalizedPhone,
    password: input.password,
    fullName: input.fullName,
  };
}

async function seedSuperAdmin(db: PrismaClient): Promise<QaSeedCredential> {
  const phone = normalizeVnPhone("0900000000");
  const password = "QaSuperAdmin@2026";
  const fullName = "QA Super Admin";
  const passwordHash = await hashPassword(password);

  const sharedData = {
    passwordHash,
    fullName,
    role: UserRole.SUPER_ADMIN,
    tenantId: null,
    mustChangePassword: false,
    isActive: true,
  };

  const existing = await db.user.findFirst({
    where: {
      role: UserRole.SUPER_ADMIN,
      tenantId: null,
      phone,
    },
    select: { id: true },
  });

  const user = existing
    ? await db.user.update({
        where: { id: existing.id },
        data: sharedData,
        select: { id: true },
      })
    : await db.user.create({
        data: {
          id: "qa-super-admin",
          phone,
          ...sharedData,
        },
        select: { id: true },
      });

  return { userId: user.id, phone, password, fullName };
}

function buildTrialValidatedExam() {
  const questionsRaw: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
      { questionNumber: 3, maxScore: 1 },
      { questionNumber: 4, maxScore: 1 },
    ],
    part2: [
      { questionNumber: 1, maxScore: 2 },
      { questionNumber: 2, maxScore: 2 },
    ],
    part3: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part4: [],
  };

  const answerKeyRaw: ExamAnswerKey = {
    part1: { "1": "B", "2": "C", "3": "A", "4": "D" },
    part2: {
      "1": [true, true, false, false],
      "2": [false, false, true, true],
    },
    part3: {
      "1": ["2026"],
      "2": ["4.5", "4,5"],
    },
  };

  return validateExamQuestionsAndKey(questionsRaw, answerKeyRaw);
}

function buildGdpt2018ValidatedExam() {
  const questionsRaw: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 0.5 },
      { questionNumber: 2, maxScore: 0.5 },
      { questionNumber: 3, maxScore: 0.5 },
      { questionNumber: 4, maxScore: 0.5 },
    ],
    part2: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part3: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part4: [
      {
        questionNumber: 1,
        maxScore: 4,
        title: "Khảo sát sự biến thiên và vẽ đồ thị hàm số bậc 3",
      },
    ],
  };

  const answerKeyRaw: ExamAnswerKey = {
    part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
    part2: {
      "1": [true, false, true, false],
      "2": [false, true, true, false],
    },
    part3: {
      "1": ["12", "12.0"],
      "2": ["-3,5", "-3.5"],
    },
  };

  return validateExamQuestionsAndKey(questionsRaw, answerKeyRaw);
}

async function seedTenantA(
  db: PrismaClient,
  ctx: QaSeedTimeContext
): Promise<{ tenantA: QaSeedResult["tenantA"]; assets: QaSeededAsset[] }> {
  const tenantAData = { name: "Lớp Toán Cô Mai", isActive: true };
  const tenantA = await db.tenant.upsert({
    where: { slug: "loptoancomai" },
    create: { id: "qa-tenant-a", slug: "loptoancomai", ...tenantAData },
    update: tenantAData,
    select: { id: true, slug: true, name: true },
  });

  const teacherAPhone = normalizeVnPhone("0983528303");
  const logoAKey = `tenants/${tenantA.id}/branding/2026/01/qa-logo-a.png`;
  const siteSettingAData = {
    brandName: "Lớp Toán Cô Mai",
    logoKey: logoAKey,
    teacherName: "Cô Lê Thị Ngọc Mai",
    teacherBio: "Giáo viên Toán THPT — Ôn thi ĐGNL & Tốt nghiệp THPT 2027.",
    hotlinePhone: teacherAPhone,
    zaloPhone: teacherAPhone,
    addressText: "277/26 Nguyễn Hoàng, P. Tam Phước, TP. Biên Hòa",
    scheduleTitle: "Lịch học năm học 2026–2027",
    scheduleSubtitle: "Mỗi lớp học 2 buổi một tuần, lịch cố định suốt năm học.",
    primaryColor: "#1d4ed8",
    enrollmentBanner: "Khai giảng lớp Toán 12 — Ôn thi THPT Quốc Gia 2027",
  };
  await db.siteSetting.upsert({
    where: { tenantId: tenantA.id },
    create: { tenantId: tenantA.id, ...siteSettingAData },
    update: siteSettingAData,
  });

  const teacherA = await upsertTenantPasswordUser(db, {
    id: "qa-teacher-a",
    tenantId: tenantA.id,
    phone: teacherAPhone,
    password: "CoMai@2026",
    fullName: "Cô Lê Thị Ngọc Mai",
    role: UserRole.TEACHER,
  });

  const hs1 = await upsertTenantPasswordUser(db, {
    id: "qa-student-a-hs1",
    tenantId: tenantA.id,
    phone: "0911111101",
    password: "Student@2026",
    fullName: "Nguyễn Minh Khôi",
    role: UserRole.STUDENT,
    schoolGrade: "Lớp 12A1",
  });

  const hs2 = await upsertTenantPasswordUser(db, {
    id: "qa-student-a-hs2",
    tenantId: tenantA.id,
    phone: "0911111102",
    password: "Student@2026",
    fullName: "Trần Thảo Vy",
    role: UserRole.STUDENT,
    schoolGrade: "Lớp 12A2",
  });

  const googleStudentPhone = normalizeVnPhone("0911111103");
  const googleStudentId = "qa-google-student-loptoancomai";
  const googleStudentName = "Lê Hoàng Google";
  const googleStudentData = {
    phone: googleStudentPhone,
    passwordHash: null,
    fullName: googleStudentName,
    schoolGrade: "Lớp 12A3",
    role: UserRole.STUDENT,
    mustChangePassword: false,
    isActive: true,
  };
  const googleStudent = await db.user.upsert({
    where: {
      tenantId_googleId: {
        tenantId: tenantA.id,
        googleId: googleStudentId,
      },
    },
    create: {
      id: "qa-student-a-google",
      tenantId: tenantA.id,
      googleId: googleStudentId,
      ...googleStudentData,
    },
    update: googleStudentData,
    select: { id: true },
  });

  const bankA1Data = {
    tenantId: tenantA.id,
    bankBin: "970436",
    bankShortName: "VCB",
    accountNumber: "1029384756",
    accountHolder: "LE THI NGOC MAI",
    monthlyTargetCap: 10_000_000,
    priorityOrder: 1,
    isActive: true,
  };
  const bankA1 = await db.bankAccount.upsert({
    where: { id: "qa-bank-a-1" },
    create: { id: "qa-bank-a-1", ...bankA1Data },
    update: bankA1Data,
  });

  const bankA2Data = {
    tenantId: tenantA.id,
    bankBin: "970415",
    bankShortName: "VietinBank",
    accountNumber: "108877665544",
    accountHolder: "LE THI NGOC MAI",
    monthlyTargetCap: 20_000_000,
    priorityOrder: 2,
    isActive: true,
  };
  const bankA2 = await db.bankAccount.upsert({
    where: { id: "qa-bank-a-2" },
    create: { id: "qa-bank-a-2", ...bankA2Data },
    update: bankA2Data,
  });

  const courseAData = {
    title: "Toán 12 Ôn thi THPT 2026",
    description:
      "Chuyên đề Hàm số, Tích phân và Hình học Oxyz theo cấu trúc GDPT 2018.",
    gradeLevel: "Lớp 12",
    isPublished: true,
    sortOrder: 1,
  };
  const courseA = await db.course.upsert({
    where: {
      tenantId_slug: { tenantId: tenantA.id, slug: "toan-12-thpt-2026" },
    },
    create: {
      id: "qa-course-a",
      tenantId: tenantA.id,
      slug: "toan-12-thpt-2026",
      ...courseAData,
    },
    update: courseAData,
  });

  const termAData = {
    courseId: courseA.id,
    title: "Học kỳ I — Giải tích 12",
    sortOrder: 1,
    isPublished: true,
  };
  const termA = await db.term.upsert({
    where: { id: "qa-term-a" },
    create: { id: "qa-term-a", ...termAData },
    update: termAData,
  });

  const chapterAData = {
    termId: termA.id,
    title: "Chương 1: Ứng dụng đạo hàm",
    sortOrder: 1,
    unlockLocked: false,
    isFreePreview: false,
    isPublished: true,
  };
  const chapterA = await db.chapter.upsert({
    where: { id: "qa-chapter-a" },
    create: { id: "qa-chapter-a", ...chapterAData },
    update: chapterAData,
  });

  const lessonAData = {
    chapterId: chapterA.id,
    title: "Bài 1: Tính đơn điệu và cực trị hàm số",
    contentNote: "Ôn tập đạo hàm và bảng biến thiên trước khi làm bài thi.",
    isFreePreview: true,
    isPublished: true,
    sortOrder: 1,
  };
  const lessonA = await db.lesson.upsert({
    where: { id: "qa-lesson-a" },
    create: { id: "qa-lesson-a", ...lessonAData },
    update: lessonAData,
  });

  const lessonDocAKey = `tenants/${tenantA.id}/lessons/2026/01/qa-lesson-doc-a.pdf`;
  const lessonDocAData = {
    lessonId: lessonA.id,
    title: "Tài liệu lý thuyết Bài 1 (PDF)",
    r2Key: lessonDocAKey,
    allowDownload: true,
    sortOrder: 1,
  };
  const lessonDocA = await db.lessonDocument.upsert({
    where: { id: "qa-lesson-doc-a" },
    create: { id: "qa-lesson-doc-a", ...lessonDocAData },
    update: lessonDocAData,
  });

  const lessonVideoAData = {
    lessonId: lessonA.id,
    title: "Video bài giảng Bài 1",
    youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    sortOrder: 1,
  };
  await db.lessonVideo.upsert({
    where: { id: "qa-lesson-video-a" },
    create: { id: "qa-lesson-video-a", ...lessonVideoAData },
    update: lessonVideoAData,
  });

  const classGroupACa1Data = {
    courseId: courseA.id,
    name: "Ca 1 - Thứ 2, 4, 6 (17h30)",
    scheduleText: "Thứ 2, 4, 6 • 17:30 – 19:00",
    isEnrolling: true,
    autoApproveJoin: true,
    billingMode: BillingMode.MONTHLY,
    tuitionAmount: 600_000,
    bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    fixedBankAccountId: bankA1.id,
    isActive: true,
  };
  const classGroupACa1 = await db.classGroup.upsert({
    where: { tenantId_joinCode: { tenantId: tenantA.id, joinCode: "MAI12C1" } },
    create: {
      id: "qa-cg-a-ca1",
      tenantId: tenantA.id,
      joinCode: "MAI12C1",
      ...classGroupACa1Data,
    },
    update: classGroupACa1Data,
  });

  const classGroupACa2Data = {
    courseId: courseA.id,
    name: "Ca 2 - Thứ 3, 5, 7 (19h30)",
    scheduleText: "Thứ 3, 5, 7 • 19:30 – 21:00",
    isEnrolling: true,
    autoApproveJoin: false,
    billingMode: BillingMode.FREE,
    tuitionAmount: 0,
    bankRoutingMode: BankRoutingMode.FIXED,
    fixedBankAccountId: null,
    isActive: true,
  };
  const classGroupACa2 = await db.classGroup.upsert({
    where: { tenantId_joinCode: { tenantId: tenantA.id, joinCode: "MAI12C2" } },
    create: {
      id: "qa-cg-a-ca2",
      tenantId: tenantA.id,
      joinCode: "MAI12C2",
      ...classGroupACa2Data,
    },
    update: classGroupACa2Data,
  });

  const activeEnrollmentData = {
    status: EnrollmentStatus.ACTIVE,
    manualAccessUntil: null,
  };
  await db.enrollment.upsert({
    where: {
      userId_classGroupId: {
        userId: hs1.userId,
        classGroupId: classGroupACa1.id,
      },
    },
    create: {
      id: "qa-enroll-a-hs1",
      userId: hs1.userId,
      classGroupId: classGroupACa1.id,
      ...activeEnrollmentData,
    },
    update: activeEnrollmentData,
  });
  await db.enrollment.upsert({
    where: {
      userId_classGroupId: {
        userId: hs2.userId,
        classGroupId: classGroupACa2.id,
      },
    },
    create: {
      id: "qa-enroll-a-hs2",
      userId: hs2.userId,
      classGroupId: classGroupACa2.id,
      ...activeEnrollmentData,
    },
    update: activeEnrollmentData,
  });
  await db.enrollment.upsert({
    where: {
      userId_classGroupId: {
        userId: googleStudent.id,
        classGroupId: classGroupACa2.id,
      },
    },
    create: {
      id: "qa-enroll-a-google",
      userId: googleStudent.id,
      classGroupId: classGroupACa2.id,
      ...activeEnrollmentData,
    },
    update: activeEnrollmentData,
  });

  const billingCycleAData = {
    classGroupId: classGroupACa1.id,
    title: `Học phí tháng ${ctx.periodMonth}`,
    amount: 600_000,
    dueDate: ctx.dueDate,
    graceDays: 5,
    periodMonth: ctx.periodMonth,
  };
  const billingCycleA = await db.billingCycle.upsert({
    where: { id: "qa-cycle-a-ca1" },
    create: { id: "qa-cycle-a-ca1", ...billingCycleAData },
    update: billingCycleAData,
  });

  const invoiceAData = {
    tenantId: tenantA.id,
    userId: hs1.userId,
    classGroupId: classGroupACa1.id,
    billingCycleId: billingCycleA.id,
    amount: 600_000,
    status: InvoiceStatus.APPROVED,
    bankAccountId: bankA1.id,
    qrPinnedAt: ctx.twoHoursAgo,
    approvedAt: ctx.oneHourAgo,
    rejectReason: null,
    adjustmentNote: null,
  };
  const invoiceA = await db.tuitionInvoice.upsert({
    where: { transferCode: "HP QAA001" },
    create: {
      id: "qa-invoice-a-hs1",
      transferCode: "HP QAA001",
      ...invoiceAData,
    },
    update: invoiceAData,
  });

  const validatedGdptExam = buildGdpt2018ValidatedExam();
  const examAPdfKey = `tenants/${tenantA.id}/exams/2026/01/qa-exam-gdpt2018-a.pdf`;
  const examASolutionKey = `tenants/${tenantA.id}/solutions/2026/01/qa-solution-gdpt2018-a.pdf`;

  const examAGdptData = {
    tenantId: tenantA.id,
    courseId: courseA.id,
    lessonId: lessonA.id,
    title: "Đề kiểm tra Chương 1 Giải tích 12 (GDPT 2018)",
    mode: ExamMode.TIMED_EXAM,
    isPublicTrial: false,
    isFreePreview: false,
    examPdfKey: examAPdfKey,
    solutionPdfKey: examASolutionKey,
    solutionYoutubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
    passScore: 5,
    openAt: ctx.twoHoursAgo,
    closeAt: ctx.sevenDaysLater,
    durationMinutes: 60,
    hardCutoffAtClose: true,
    essayUploadGraceMinutes: 5,
    maxAttempts: 2,
    maxTabSwitches: 5,
    autoSubmitOnMaxTab: false,
    trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
    questionsSchemaJson: toJsonValue(validatedGdptExam.questionsSchema),
    answerKeyJson: toJsonValue(validatedGdptExam.answerKey),
    totalMaxScore: validatedGdptExam.totalMaxScore,
    isPublished: true,
  };
  const examAGdpt = await db.exam.upsert({
    where: { id: "qa-exam-a-gdpt2018" },
    create: { id: "qa-exam-a-gdpt2018", ...examAGdptData },
    update: examAGdptData,
  });

  const overrideCa1Data = {
    openAt: ctx.twoHoursAgo,
    closeAt: ctx.sevenDaysLater,
    isHidden: false,
  };
  await db.classExamOverride.upsert({
    where: {
      examId_classGroupId: {
        examId: examAGdpt.id,
        classGroupId: classGroupACa1.id,
      },
    },
    create: {
      id: "qa-override-a-ca1",
      examId: examAGdpt.id,
      classGroupId: classGroupACa1.id,
      ...overrideCa1Data,
    },
    update: overrideCa1Data,
  });

  const overrideCa2Data = {
    openAt: ctx.oneHourAgo,
    closeAt: ctx.tenDaysLater,
    isHidden: false,
  };
  await db.classExamOverride.upsert({
    where: {
      examId_classGroupId: {
        examId: examAGdpt.id,
        classGroupId: classGroupACa2.id,
      },
    },
    create: {
      id: "qa-override-a-ca2",
      examId: examAGdpt.id,
      classGroupId: classGroupACa2.id,
      ...overrideCa2Data,
    },
    update: overrideCa2Data,
  });

  const validatedTrialExam = buildTrialValidatedExam();
  const trialAPdfKey = `tenants/${tenantA.id}/exams/2026/01/qa-trial-exam-a.pdf`;
  const trialASolutionKey = `tenants/${tenantA.id}/solutions/2026/01/qa-trial-solution-a.pdf`;

  const examATrialData = {
    tenantId: tenantA.id,
    courseId: null,
    lessonId: null,
    title: "Đề thi thử THPT Quốc Gia — Miễn phí (Cô Mai)",
    mode: ExamMode.PRACTICE,
    isPublicTrial: true,
    isFreePreview: true,
    examPdfKey: trialAPdfKey,
    solutionPdfKey: trialASolutionKey,
    solutionYoutubeUrl: null,
    solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
    passScore: null,
    openAt: null,
    closeAt: null,
    durationMinutes: 45,
    hardCutoffAtClose: false,
    essayUploadGraceMinutes: 0,
    maxAttempts: 5,
    maxTabSwitches: 10,
    autoSubmitOnMaxTab: false,
    trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
    questionsSchemaJson: toJsonValue(validatedTrialExam.questionsSchema),
    answerKeyJson: toJsonValue(validatedTrialExam.answerKey),
    totalMaxScore: validatedTrialExam.totalMaxScore,
    isPublished: true,
  };
  const examATrial = await db.exam.upsert({
    where: { id: "qa-exam-a-trial" },
    create: { id: "qa-exam-a-trial", ...examATrialData },
    update: examATrialData,
  });

  return {
    tenantA: {
      id: tenantA.id,
      slug: tenantA.slug,
      name: tenantA.name,
      teacher: teacherA,
      students: {
        hs1: { ...hs1, classGroupId: classGroupACa1.id },
        hs2: { ...hs2, classGroupId: classGroupACa2.id },
        googleStudent: {
          userId: googleStudent.id,
          phone: googleStudentPhone,
          googleId: googleStudentId,
          fullName: googleStudentName,
          classGroupId: classGroupACa2.id,
        },
      },
      bankAccounts: [
        {
          id: bankA1.id,
          bankBin: bankA1.bankBin,
          bankShortName: bankA1.bankShortName,
          accountNumber: bankA1.accountNumber,
          monthlyTargetCap: bankA1.monthlyTargetCap,
        },
        {
          id: bankA2.id,
          bankBin: bankA2.bankBin,
          bankShortName: bankA2.bankShortName,
          accountNumber: bankA2.accountNumber,
          monthlyTargetCap: bankA2.monthlyTargetCap,
        },
      ],
      course: {
        id: courseA.id,
        slug: courseA.slug,
        title: courseA.title,
        termId: termA.id,
        chapterId: chapterA.id,
        lessonId: lessonA.id,
        documentId: lessonDocA.id,
        documentKey: lessonDocAKey,
      },
      classGroups: {
        ca1: {
          id: classGroupACa1.id,
          name: classGroupACa1.name,
          joinCode: classGroupACa1.joinCode,
          billingMode: classGroupACa1.billingMode,
          tuitionAmount: classGroupACa1.tuitionAmount,
        },
        ca2: {
          id: classGroupACa2.id,
          name: classGroupACa2.name,
          joinCode: classGroupACa2.joinCode,
          billingMode: classGroupACa2.billingMode,
          tuitionAmount: classGroupACa2.tuitionAmount,
        },
      },
      exams: {
        gdpt2018: {
          id: examAGdpt.id,
          title: examAGdpt.title,
          mode: examAGdpt.mode,
          isPublicTrial: examAGdpt.isPublicTrial,
          examPdfKey: examAGdpt.examPdfKey,
          solutionPdfKey: examAGdpt.solutionPdfKey,
          totalMaxScore: examAGdpt.totalMaxScore,
        },
        trial: {
          id: examATrial.id,
          title: examATrial.title,
          mode: examATrial.mode,
          isPublicTrial: examATrial.isPublicTrial,
          examPdfKey: examATrial.examPdfKey,
          solutionPdfKey: examATrial.solutionPdfKey,
          totalMaxScore: examATrial.totalMaxScore,
        },
      },
      invoices: {
        hs1ApprovedInvoiceId: invoiceA.id,
        hs1TransferCode: invoiceA.transferCode,
      },
    },
    assets: [
      {
        key: logoAKey,
        contentType: "image/png",
        kind: "png",
        label: "Tenant A Logo",
      },
      {
        key: lessonDocAKey,
        contentType: "application/pdf",
        kind: "pdf",
        label: "Tenant A Lesson 1 Document",
      },
      {
        key: examAPdfKey,
        contentType: "application/pdf",
        kind: "pdf",
        label: "Tenant A GDPT 2018 Exam PDF",
      },
      {
        key: examASolutionKey,
        contentType: "application/pdf",
        kind: "pdf",
        label: "Tenant A GDPT 2018 Solution PDF",
      },
      {
        key: trialAPdfKey,
        contentType: "application/pdf",
        kind: "pdf",
        label: "Tenant A Trial Exam PDF",
      },
      {
        key: trialASolutionKey,
        contentType: "application/pdf",
        kind: "pdf",
        label: "Tenant A Trial Solution PDF",
      },
    ],
  };
}

async function seedTenantB(
  db: PrismaClient,
  ctx: QaSeedTimeContext
): Promise<{ tenantB: QaSeedResult["tenantB"]; assets: QaSeededAsset[] }> {
  const tenantBData = { name: "Lớp Toán Cô Kim Nga", isActive: true };
  const tenantB = await db.tenant.upsert({
    where: { slug: "loptoancokimnga" },
    create: { id: "qa-tenant-b", slug: "loptoancokimnga", ...tenantBData },
    update: tenantBData,
    select: { id: true, slug: true, name: true },
  });

  const teacherBPhone = normalizeVnPhone("0768247153");
  const siteSettingBData = {
    brandName: "Lớp Toán Cô Kim Nga",
    logoKey: null,
    teacherName: "Cô Kim Nga",
    teacherBio: null,
    hotlinePhone: teacherBPhone,
    zaloPhone: teacherBPhone,
    addressText: "Số 28, liên khu phố 3-5, P. Trị An, Đồng Nai",
    scheduleTitle: "Lịch học năm học 2026–2027",
    scheduleSubtitle: "Lịch học cố định theo từng khối lớp.",
    primaryColor: "#047857",
    enrollmentBanner: "Tuyển sinh Toán 11 nâng cao — Cô Kim Nga",
  };
  await db.siteSetting.upsert({
    where: { tenantId: tenantB.id },
    create: { tenantId: tenantB.id, ...siteSettingBData },
    update: siteSettingBData,
  });

  const teacherB = await upsertTenantPasswordUser(db, {
    id: "qa-teacher-b",
    tenantId: tenantB.id,
    phone: teacherBPhone,
    password: "CoKimNga@2026",
    fullName: "Cô Kim Nga",
    role: UserRole.TEACHER,
  });

  const hsB = await upsertTenantPasswordUser(db, {
    id: "qa-student-b-hs1",
    tenantId: tenantB.id,
    phone: "0922222201",
    password: "StudentB@2026",
    fullName: "Phạm Gia Bảo",
    role: UserRole.STUDENT,
    schoolGrade: "Lớp 11B1",
  });

  const bankB1Data = {
    tenantId: tenantB.id,
    bankBin: "970418",
    bankShortName: "BIDV",
    accountNumber: "3141000999888",
    accountHolder: "CO KIM NGA",
    monthlyTargetCap: 15_000_000,
    priorityOrder: 1,
    isActive: true,
  };
  const bankB1 = await db.bankAccount.upsert({
    where: { id: "qa-bank-b-1" },
    create: { id: "qa-bank-b-1", ...bankB1Data },
    update: bankB1Data,
  });

  const courseBData = {
    title: "Toán 11 Nâng Cao — Cô Kim Nga",
    description: "Chuyên đề Lượng giác và Hình học không gian 11.",
    gradeLevel: "Lớp 11",
    isPublished: true,
    sortOrder: 1,
  };
  const courseB = await db.course.upsert({
    where: {
      tenantId_slug: { tenantId: tenantB.id, slug: "toan-11-kim-nga" },
    },
    create: {
      id: "qa-course-b",
      tenantId: tenantB.id,
      slug: "toan-11-kim-nga",
      ...courseBData,
    },
    update: courseBData,
  });

  const termBData = {
    courseId: courseB.id,
    title: "Học kỳ I — Toán 11",
    sortOrder: 1,
    isPublished: true,
  };
  const termB = await db.term.upsert({
    where: { id: "qa-term-b" },
    create: { id: "qa-term-b", ...termBData },
    update: termBData,
  });

  const chapterBData = {
    termId: termB.id,
    title: "Chương 1: Hàm số lượng giác",
    sortOrder: 1,
    unlockLocked: false,
    isFreePreview: false,
    isPublished: true,
  };
  const chapterB = await db.chapter.upsert({
    where: { id: "qa-chapter-b" },
    create: { id: "qa-chapter-b", ...chapterBData },
    update: chapterBData,
  });

  const lessonBData = {
    chapterId: chapterB.id,
    title: "Bài 1: Công thức lượng giác cơ bản",
    contentNote: null,
    isFreePreview: false,
    isPublished: true,
    sortOrder: 1,
  };
  const lessonB = await db.lesson.upsert({
    where: { id: "qa-lesson-b" },
    create: { id: "qa-lesson-b", ...lessonBData },
    update: lessonBData,
  });

  const lessonDocBKey = `tenants/${tenantB.id}/lessons/2026/01/qa-lesson-doc-b.pdf`;
  const lessonDocBData = {
    lessonId: lessonB.id,
    title: "Tài liệu Lượng giác 11 (PDF)",
    r2Key: lessonDocBKey,
    allowDownload: true,
    sortOrder: 1,
  };
  const lessonDocB = await db.lessonDocument.upsert({
    where: { id: "qa-lesson-doc-b" },
    create: { id: "qa-lesson-doc-b", ...lessonDocBData },
    update: lessonDocBData,
  });

  const classGroupBData = {
    courseId: courseB.id,
    name: "Lớp 11B1 - Tối T3 & T5",
    scheduleText: "Thứ 3, 5 • 18:00 – 19:30",
    isEnrolling: true,
    autoApproveJoin: true,
    billingMode: BillingMode.MONTHLY,
    tuitionAmount: 550_000,
    bankRoutingMode: BankRoutingMode.FIXED,
    fixedBankAccountId: bankB1.id,
    isActive: true,
  };
  const classGroupB = await db.classGroup.upsert({
    where: { tenantId_joinCode: { tenantId: tenantB.id, joinCode: "NGA11B1" } },
    create: {
      id: "qa-cg-b-11b1",
      tenantId: tenantB.id,
      joinCode: "NGA11B1",
      ...classGroupBData,
    },
    update: classGroupBData,
  });

  const activeEnrollmentData = {
    status: EnrollmentStatus.ACTIVE,
    manualAccessUntil: null,
  };
  await db.enrollment.upsert({
    where: {
      userId_classGroupId: {
        userId: hsB.userId,
        classGroupId: classGroupB.id,
      },
    },
    create: {
      id: "qa-enroll-b-hs1",
      userId: hsB.userId,
      classGroupId: classGroupB.id,
      ...activeEnrollmentData,
    },
    update: activeEnrollmentData,
  });

  const billingCycleBData = {
    classGroupId: classGroupB.id,
    title: `Học phí tháng ${ctx.periodMonth}`,
    amount: 550_000,
    dueDate: ctx.dueDate,
    graceDays: 5,
    periodMonth: ctx.periodMonth,
  };
  const billingCycleB = await db.billingCycle.upsert({
    where: { id: "qa-cycle-b-11b1" },
    create: { id: "qa-cycle-b-11b1", ...billingCycleBData },
    update: billingCycleBData,
  });

  const invoiceBData = {
    tenantId: tenantB.id,
    userId: hsB.userId,
    classGroupId: classGroupB.id,
    billingCycleId: billingCycleB.id,
    amount: 550_000,
    status: InvoiceStatus.UNPAID,
    bankAccountId: bankB1.id,
    qrPinnedAt: null,
    approvedAt: null,
    rejectReason: null,
    adjustmentNote: null,
  };
  const invoiceB = await db.tuitionInvoice.upsert({
    where: { transferCode: "HP QAB001" },
    create: {
      id: "qa-invoice-b-hs1",
      transferCode: "HP QAB001",
      ...invoiceBData,
    },
    update: invoiceBData,
  });

  const validatedExamB = buildTrialValidatedExam();
  const examBPdfKey = `tenants/${tenantB.id}/exams/2026/01/qa-exam-b.pdf`;
  const examBData = {
    tenantId: tenantB.id,
    courseId: courseB.id,
    lessonId: lessonB.id,
    title: "Đề kiểm tra Lượng giác 11 — Cô Kim Nga",
    mode: ExamMode.TIMED_EXAM,
    isPublicTrial: false,
    isFreePreview: false,
    examPdfKey: examBPdfKey,
    solutionPdfKey: null,
    solutionYoutubeUrl: null,
    solutionRevealRule: SolutionRevealRule.AFTER_OWN_GROUP_CLOSE,
    passScore: null,
    openAt: ctx.twoHoursAgo,
    closeAt: ctx.sevenDaysLater,
    durationMinutes: 45,
    hardCutoffAtClose: true,
    essayUploadGraceMinutes: 0,
    maxAttempts: 1,
    maxTabSwitches: 5,
    autoSubmitOnMaxTab: false,
    trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
    questionsSchemaJson: toJsonValue(validatedExamB.questionsSchema),
    answerKeyJson: toJsonValue(validatedExamB.answerKey),
    totalMaxScore: validatedExamB.totalMaxScore,
    isPublished: true,
  };
  const examB = await db.exam.upsert({
    where: { id: "qa-exam-b-11" },
    create: { id: "qa-exam-b-11", ...examBData },
    update: examBData,
  });

  return {
    tenantB: {
      id: tenantB.id,
      slug: tenantB.slug,
      name: tenantB.name,
      teacher: teacherB,
      students: {
        hsB: { ...hsB, classGroupId: classGroupB.id },
      },
      bankAccounts: [
        {
          id: bankB1.id,
          bankBin: bankB1.bankBin,
          bankShortName: bankB1.bankShortName,
          accountNumber: bankB1.accountNumber,
          monthlyTargetCap: bankB1.monthlyTargetCap,
        },
      ],
      course: {
        id: courseB.id,
        slug: courseB.slug,
        title: courseB.title,
        termId: termB.id,
        chapterId: chapterB.id,
        lessonId: lessonB.id,
        documentId: lessonDocB.id,
        documentKey: lessonDocBKey,
      },
      classGroups: {
        class11b1: {
          id: classGroupB.id,
          name: classGroupB.name,
          joinCode: classGroupB.joinCode,
          billingMode: classGroupB.billingMode,
          tuitionAmount: classGroupB.tuitionAmount,
        },
      },
      exams: {
        trig11: {
          id: examB.id,
          title: examB.title,
          mode: examB.mode,
          isPublicTrial: examB.isPublicTrial,
          examPdfKey: examB.examPdfKey,
          solutionPdfKey: examB.solutionPdfKey,
          totalMaxScore: examB.totalMaxScore,
        },
      },
      invoices: {
        hsBUnpaidInvoiceId: invoiceB.id,
        hsBTransferCode: invoiceB.transferCode,
      },
    },
    assets: [
      {
        key: lessonDocBKey,
        contentType: "application/pdf",
        kind: "pdf",
        label: "Tenant B Lesson 1 Document",
      },
      {
        key: examBPdfKey,
        contentType: "application/pdf",
        kind: "pdf",
        label: "Tenant B Exam PDF",
      },
    ],
  };
}

/**
 * Deterministic, idempotent multi-tenant QA seed matching Tenant A (`loptoancomai`),
 * Tenant B (`loptoancokimnga`), and `SUPER_ADMIN` fixtures.
 */
export async function seedQaWorld(db: PrismaClient): Promise<QaSeedResult> {
  const ctx = buildTimeContext();
  const superAdmin = await seedSuperAdmin(db);
  const { tenantA, assets: assetsA } = await seedTenantA(db, ctx);
  const { tenantB, assets: assetsB } = await seedTenantB(db, ctx);

  return {
    superAdmin,
    tenantA,
    tenantB,
    seededAssets: [...assetsA, ...assetsB],
  };
}
