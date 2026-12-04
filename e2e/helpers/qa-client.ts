import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { BrowserContext, Download, Page } from "@playwright/test";
import {
  AttemptStatus,
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  Prisma,
  PrismaClient,
  SolutionRevealRule,
  TrialLeadStatus,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import ExcelJS from "exceljs";
import {
  SUPER_SESSION_COOKIE_NAME,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { hashPassword } from "@/modules/auth/password";
import { normalizeVnPhone } from "@/modules/auth/phone";
import { createSession } from "@/modules/auth/session";
import {
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  validateExamQuestionsAndKey,
} from "@/modules/exams/schema";
import { TENANT_COOKIE_NAME } from "@/modules/tenant/resolve";
import { readQaRuntimeMetadata } from "./global-setup";
import type { QaRuntimeMetadata } from "./qa-seed";
import type { R2MockObjectSummary } from "./r2-mock-server";

export interface RosterImportRowInput {
  fullName: string;
  phone: string;
  schoolGrade?: string;
  initialPassword?: string;
  parentPhone?: string;
}

export interface R2ObjectsSnapshot {
  count: number;
  keys: string[];
  objects: R2MockObjectSummary[];
}

export function getQaRuntime(): QaRuntimeMetadata {
  return readQaRuntimeMetadata();
}

export function createQaDbClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
      },
    },
  });
}

export async function withQaDb<T>(
  databaseUrl: string,
  fn: (db: PrismaClient) => Promise<T>
): Promise<T> {
  const db = createQaDbClient(databaseUrl);
  try {
    return await fn(db);
  } finally {
    await db.$disconnect();
  }
}

export async function clearQaRateLimits(databaseUrl: string): Promise<void> {
  await withQaDb(databaseUrl, async (db) => {
    await db.publicRateLimitBucket.deleteMany({});
  });
}

export async function listR2MockObjects(
  r2BaseUrl: string
): Promise<R2ObjectsSnapshot> {
  const response = await fetch(`${r2BaseUrl}/__qa/objects`);
  if (!response.ok) {
    throw new Error(`Failed to fetch R2 mock objects: ${response.status}`);
  }
  return (await response.json()) as R2ObjectsSnapshot;
}

export async function listR2Objects(
  r2BaseUrl: string
): Promise<R2ObjectsSnapshot> {
  return listR2MockObjects(r2BaseUrl);
}

export async function putObjectInR2Mock(input: {
  r2BaseUrl: string;
  r2Bucket: string;
  key: string;
  body: Buffer;
  contentType: string;
}): Promise<void> {
  const encodedKey = input.key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const response = await fetch(
    `${input.r2BaseUrl}/${encodeURIComponent(input.r2Bucket)}/${encodedKey}`,
    {
      method: "PUT",
      headers: { "Content-Type": input.contentType },
      body: new Uint8Array(input.body),
    }
  );
  if (!response.ok) {
    throw new Error(
      `Failed to seed R2 mock object ${input.key}: ${response.status}`
    );
  }
}

export async function deleteObjectInR2Mock(input: {
  r2BaseUrl: string;
  r2Bucket: string;
  key: string;
}): Promise<void> {
  const encodedKey = input.key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  await fetch(
    `${input.r2BaseUrl}/${encodeURIComponent(input.r2Bucket)}/${encodedKey}`,
    { method: "DELETE" }
  ).catch(() => undefined);
}

export async function resetR2Mock(r2BaseUrl: string): Promise<void> {
  const response = await fetch(`${r2BaseUrl}/__qa/reset`, { method: "POST" });
  if (!response.ok) {
    throw new Error(`Failed to reset R2 mock objects: ${response.status}`);
  }
}

/**
 * Select a tenant workspace via `/t/[slug]` so `wdh_tenant` cookie is stored on the browser context.
 */
export async function visitTenantEntry(
  page: Page,
  tenantSlug: string,
  nextPath = "/login"
): Promise<void> {
  const encodedNext = encodeURIComponent(nextPath);
  await page.goto(`/t/${tenantSlug}?next=${encodedNext}`);
  await page.waitForLoadState("networkidle");
}

export async function loginSuperAdminViaUi(
  page: Page,
  phone: string,
  password: string
): Promise<void> {
  await page.goto("/login?mode=super-admin");
  await page.locator("#login-phone").fill(phone);
  await page.locator("#login-password").fill(password);
  await Promise.all([
    page.waitForURL(/\/super-admin/),
    page.getByRole("button", { name: "Đăng nhập", exact: true }).click(),
  ]);
  await page.waitForLoadState("networkidle");
}

export async function loginTenantUserViaUi(
  page: Page,
  input: {
    tenantSlug: string;
    phone: string;
    password: string;
    expectedUrl?: RegExp;
  }
): Promise<void> {
  await visitTenantEntry(page, input.tenantSlug, "/login");
  await page.locator("#login-phone").fill(input.phone);
  await page.locator("#login-password").fill(input.password);
  await Promise.all([
    input.expectedUrl
      ? page.waitForURL(input.expectedUrl)
      : page.waitForURL(/\/(admin|student|change-password)/),
    page.getByRole("button", { name: "Đăng nhập", exact: true }).click(),
  ]);
  await page.waitForLoadState("networkidle");
}

/**
 * Create a genuine database Session for the passwordless Google OAuth student
 * and inject `wdh_session_<slug>` after setting `wdh_tenant=<slug>`.
 */
export async function authenticateGoogleStudentContext(
  context: BrowserContext,
  runtime: QaRuntimeMetadata
): Promise<string> {
  const page = await context.newPage();
  await page.goto(`${runtime.appUrl}/t/${runtime.seed.tenantA.slug}?next=/login`);
  await page.waitForLoadState("domcontentloaded");
  await page.close();

  const { rawToken } = await withQaDb(runtime.databaseUrl, async (db) => {
    return createSession(db, {
      userId: runtime.seed.tenantA.students.googleStudent.userId,
      tenantId: runtime.seed.tenantA.id,
      role: UserRole.STUDENT,
      userAgent: "Playwright-QA-Google-OAuth",
      ipAddress: "127.0.0.1",
    });
  });

  await context.addCookies([
    {
      name: getTenantSessionCookieName(runtime.seed.tenantA.slug),
      value: rawToken,
      url: runtime.appUrl,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  return rawToken;
}

/**
 * Build a multi-row roster `.xlsx` file matching `parseRosterWorkbookBuffer`.
 */
export async function buildRosterExcelBuffer(
  rows: RosterImportRowInput[]
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Danh sách học sinh");
  sheet.addRow([
    "Họ tên",
    "Số điện thoại",
    "Trường / Lớp",
    "Mật khẩu ban đầu",
    "SĐT Phụ huynh (nếu khác)",
  ]);

  for (const row of rows) {
    sheet.addRow([
      row.fullName,
      row.phone,
      row.schoolGrade ?? "",
      row.initialPassword ?? "",
      row.parentPhone ?? "",
    ]);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function parseExcelBuffer(
  buffer: Buffer
): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(
    buffer as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]
  );
  return workbook;
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lengthBuf = Buffer.alloc(4);
  lengthBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lengthBuf, typeBuf, data, crcBuf]);
}

/**
 * Build a valid RGB PNG buffer (default 64x64) with crisp contrast lines
 * so browser `<canvas>.toBlob("image/webp")` produces a non-empty WebP upload.
 */
export function buildSyntheticPngBuffer(width = 64, height = 64): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3 + 1;
  const rawPixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * stride;
    rawPixels[rowOffset] = 0; // no filter
    for (let x = 0; x < width; x += 1) {
      const pixelOffset = rowOffset + 1 + x * 3;
      const isStroke = x === y || x + y === width - 1 || y % 12 === 0;
      if (isStroke) {
        rawPixels[pixelOffset] = 24;
        rawPixels[pixelOffset + 1] = 56;
        rawPixels[pixelOffset + 2] = 128;
      } else {
        rawPixels[pixelOffset] = 248;
        rawPixels[pixelOffset + 1] = 250;
        rawPixels[pixelOffset + 2] = 252;
      }
    }
  }

  const compressed = deflateSync(rawPixels);
  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Format a Date as `YYYY-MM-DDTHH:mm` in host local timezone for `<input type="datetime-local">`.
 */
export function formatDatetimeLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Return `YYYY-MM-DD` in Vietnam timezone (`Asia/Ho_Chi_Minh`) shifted by `offsetDays`.
 */
export function getVnDateIso(offsetDays = 0): string {
  const target = new Date(Date.now() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(target);

  const map = new Map(parts.map((part) => [part.type, part.value]));
  return `${map.get("year")}-${map.get("month")}-${map.get("day")}`;
}

export async function readDownloadBuffer(download: Download): Promise<Buffer> {
  const stream = await download.createReadStream();
  if (!stream) {
    throw new Error("Playwright download stream unavailable.");
  }
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function buildIndexedVnPhone(phonePrefix: string, index: number): string {
  const digitsNeeded = Math.max(1, 10 - phonePrefix.length);
  const suffix = String(index + 1).padStart(digitsNeeded, "0");
  return normalizeVnPhone(`${phonePrefix}${suffix}`);
}

/**
 * Set `wdh_tenant=<slug>` cookie directly on the Playwright BrowserContext.
 */
export async function setTenantCookie(
  context: BrowserContext,
  runtime: QaRuntimeMetadata,
  tenantSlug: string
): Promise<void> {
  await context.addCookies([
    {
      name: TENANT_COOKIE_NAME,
      value: tenantSlug.trim().toLowerCase(),
      url: runtime.appUrl,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

export interface CreateSessionCookieOpts {
  userId: string;
  tenantId: string | null;
  tenantSlug?: string | null;
  role: UserRole;
  userAgent?: string;
  ipAddress?: string;
  setTenant?: boolean;
}

/**
 * Create a genuine DB Session for any user (tenant-scoped or SUPER_ADMIN)
 * and inject the corresponding session cookie (and optionally `wdh_tenant`).
 */
export async function createSessionCookieForUser(
  context: BrowserContext,
  runtime: QaRuntimeMetadata,
  opts: CreateSessionCookieOpts
): Promise<{ rawToken: string; expiresAt: Date; cookieName: string }> {
  const { rawToken, expiresAt, resolvedSlug } = await withQaDb(
    runtime.databaseUrl,
    async (db) => {
      let slug = opts.tenantSlug?.trim().toLowerCase() ?? null;
      if (opts.tenantId && !slug) {
        const tenant = await db.tenant.findUnique({
          where: { id: opts.tenantId },
          select: { slug: true },
        });
        if (!tenant) {
          throw new Error(
            `Cannot create session cookie: tenant ${opts.tenantId} not found.`
          );
        }
        slug = tenant.slug;
      }

      const session = await createSession(db, {
        userId: opts.userId,
        tenantId: opts.tenantId,
        role: opts.role,
        userAgent: opts.userAgent ?? "Playwright-QA-Session",
        ipAddress: opts.ipAddress ?? "127.0.0.1",
      });

      return {
        rawToken: session.rawToken,
        expiresAt: session.expiresAt,
        resolvedSlug: slug,
      };
    }
  );

  const isSuperAdmin =
    opts.role === UserRole.SUPER_ADMIN || opts.tenantId === null;
  if (!isSuperAdmin && !resolvedSlug) {
    throw new Error(
      "createSessionCookieForUser requires tenantSlug or tenantId for non-super-admin users."
    );
  }

  const cookieName = isSuperAdmin
    ? SUPER_SESSION_COOKIE_NAME
    : getTenantSessionCookieName(resolvedSlug!);

  const cookiesToAdd: Array<{
    name: string;
    value: string;
    url: string;
    httpOnly: boolean;
    sameSite: "Lax";
  }> = [
    {
      name: cookieName,
      value: rawToken,
      url: runtime.appUrl,
      httpOnly: true,
      sameSite: "Lax",
    },
  ];

  if (!isSuperAdmin && opts.setTenant !== false && resolvedSlug) {
    cookiesToAdd.push({
      name: TENANT_COOKIE_NAME,
      value: resolvedSlug,
      url: runtime.appUrl,
      httpOnly: true,
      sameSite: "Lax",
    });
  }

  await context.addCookies(cookiesToAdd);
  return { rawToken, expiresAt, cookieName };
}

export interface OrphanGoogleStudentOpts {
  tenantId?: string;
  tenantSlug?: string;
  fullName?: string;
  googleId?: string;
}

/**
 * Create a temporary orphan Google OAuth `STUDENT` (`phone: null`, `passwordHash: null`)
 * with an active DB `Session`, `wdh_tenant`, and `wdh_session_<slug>` cookies.
 */
export async function authenticateOrphanGoogleStudentContext(
  context: BrowserContext,
  runtime: QaRuntimeMetadata,
  opts?: OrphanGoogleStudentOpts
): Promise<{ userId: string; googleId: string; rawToken: string }> {
  const tenantId = opts?.tenantId ?? runtime.seed.tenantA.id;
  const tenantSlug = opts?.tenantSlug ?? runtime.seed.tenantA.slug;
  const googleId =
    opts?.googleId ?? `qa-orphan-google-${randomUUID().slice(0, 12)}`;
  const fullName = opts?.fullName ?? "Học Sinh Google Mới";

  const createdUser = await withQaDb(runtime.databaseUrl, async (db) => {
    return db.user.create({
      data: {
        tenantId,
        phone: null,
        passwordHash: null,
        googleId,
        fullName,
        schoolGrade: null,
        role: UserRole.STUDENT,
        mustChangePassword: false,
        isActive: true,
      },
      select: { id: true },
    });
  });

  await setTenantCookie(context, runtime, tenantSlug);
  const { rawToken } = await createSessionCookieForUser(context, runtime, {
    userId: createdUser.id,
    tenantId,
    tenantSlug,
    role: UserRole.STUDENT,
    userAgent: "Playwright-QA-Orphan-Google",
    setTenant: false,
  });

  return {
    userId: createdUser.id,
    googleId,
    rawToken,
  };
}

export interface CreateStudentWithPasswordOpts {
  tenantId: string;
  phone: string;
  password: string;
  fullName: string;
  schoolGrade?: string | null;
  classGroupId?: string;
  enrollmentStatus?: EnrollmentStatus;
  mustChangePassword?: boolean;
}

/**
 * Create or update a student user with a normalized VN phone, bcrypt password hash,
 * optional `mustChangePassword`, and optional `ClassGroup` enrollment (`ACTIVE` by default).
 */
export async function createStudentWithPassword(
  db: PrismaClient,
  opts: CreateStudentWithPasswordOpts
): Promise<{
  userId: string;
  phone: string;
  fullName: string;
  enrollmentId: string | null;
}> {
  const normalizedPhone = normalizeVnPhone(opts.phone);
  const passwordHash = await hashPassword(opts.password);

  const user = await db.user.upsert({
    where: {
      tenantId_phone: {
        tenantId: opts.tenantId,
        phone: normalizedPhone,
      },
    },
    create: {
      tenantId: opts.tenantId,
      phone: normalizedPhone,
      passwordHash,
      fullName: opts.fullName,
      schoolGrade: opts.schoolGrade ?? null,
      role: UserRole.STUDENT,
      mustChangePassword: opts.mustChangePassword ?? false,
      isActive: true,
    },
    update: {
      passwordHash,
      fullName: opts.fullName,
      schoolGrade: opts.schoolGrade ?? null,
      role: UserRole.STUDENT,
      mustChangePassword: opts.mustChangePassword ?? false,
      isActive: true,
    },
    select: { id: true, phone: true, fullName: true },
  });

  let enrollmentId: string | null = null;
  if (opts.classGroupId) {
    const status = opts.enrollmentStatus ?? EnrollmentStatus.ACTIVE;
    const enrollment = await db.enrollment.upsert({
      where: {
        userId_classGroupId: {
          userId: user.id,
          classGroupId: opts.classGroupId,
        },
      },
      create: {
        userId: user.id,
        classGroupId: opts.classGroupId,
        status,
        manualAccessUntil: null,
      },
      update: {
        status,
      },
      select: { id: true },
    });
    enrollmentId = enrollment.id;
  }

  return {
    userId: user.id,
    phone: normalizedPhone,
    fullName: user.fullName,
    enrollmentId,
  };
}

export interface ClosedScheduleClassOpts {
  tenantId: string;
  courseId: string;
  joinCode: string;
  name: string;
  scheduleText: string;
  billingMode?: BillingMode;
  tuitionAmount?: number;
}

export async function createClosedScheduleClassFixture(
  db: PrismaClient,
  opts: ClosedScheduleClassOpts
): Promise<{ id: string; joinCode: string; name: string }> {
  const data = {
    courseId: opts.courseId,
    name: opts.name,
    scheduleText: opts.scheduleText,
    isEnrolling: false,
    autoApproveJoin: false,
    billingMode: opts.billingMode ?? BillingMode.FREE,
    tuitionAmount: opts.tuitionAmount ?? 0,
    bankRoutingMode: BankRoutingMode.FIXED,
    fixedBankAccountId: null,
    isActive: true,
  };

  return db.classGroup.upsert({
    where: {
      tenantId_joinCode: {
        tenantId: opts.tenantId,
        joinCode: opts.joinCode,
      },
    },
    create: {
      tenantId: opts.tenantId,
      joinCode: opts.joinCode,
      ...data,
    },
    update: data,
    select: { id: true, joinCode: true, name: true },
  });
}

export interface TrialExamFixtureOpts {
  tenantId: string;
  title: string;
  durationMinutes?: number;
  includePart4?: boolean;
  examPdfKey: string;
  solutionPdfKey?: string | null;
  solutionYoutubeUrl?: string | null;
  part3AnswerVariants?: string[];
}

export async function createTrialExamFixture(
  db: PrismaClient,
  opts: TrialExamFixtureOpts
): Promise<{
  id: string;
  title: string;
  examPdfKey: string;
  solutionPdfKey: string | null;
}> {
  const includePart4 = opts.includePart4 ?? false;
  const questionsRaw: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 2 },
      { questionNumber: 2, maxScore: 2 },
    ],
    part2: [{ questionNumber: 1, maxScore: 2 }],
    part3: [{ questionNumber: 1, maxScore: includePart4 ? 2 : 4 }],
    part4: includePart4
      ? [
          {
            questionNumber: 1,
            maxScore: 2,
            title: "Bài tập tự luận tham khảo (Phần IV)",
          },
        ]
      : [],
  };
  const answerKeyRaw: ExamAnswerKey = {
    part1: { "1": "B", "2": "C" },
    part2: { "1": [true, false, true, false] },
    part3: { "1": opts.part3AnswerVariants ?? ["-12.5", "-12,5"] },
  };
  const validated = validateExamQuestionsAndKey(questionsRaw, answerKeyRaw);

  return db.exam.create({
    data: {
      tenantId: opts.tenantId,
      courseId: null,
      lessonId: null,
      title: opts.title,
      mode: ExamMode.PRACTICE,
      isPublicTrial: true,
      isFreePreview: true,
      examPdfKey: opts.examPdfKey,
      solutionPdfKey: opts.solutionPdfKey ?? null,
      solutionYoutubeUrl: opts.solutionYoutubeUrl ?? null,
      solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
      durationMinutes: opts.durationMinutes ?? 45,
      hardCutoffAtClose: false,
      essayUploadGraceMinutes: 0,
      maxAttempts: 5,
      maxTabSwitches: 10,
      autoSubmitOnMaxTab: false,
      trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
      questionsSchemaJson: toJsonValue(validated.questionsSchema),
      answerKeyJson: toJsonValue(validated.answerKey),
      totalMaxScore: validated.totalMaxScore,
      isPublished: true,
    },
    select: {
      id: true,
      title: true,
      examPdfKey: true,
      solutionPdfKey: true,
    },
  });
}

export interface ShortTimedExamFixtureOpts {
  tenantId: string;
  courseId: string;
  lessonId?: string | null;
  classGroupId?: string;
  title: string;
  durationMinutes?: number;
  essayUploadGraceMinutes?: number;
  maxAttempts?: number;
  maxTabSwitches?: number;
  autoSubmitOnMaxTab?: boolean;
  examPdfKey: string;
  solutionPdfKey?: string | null;
  includePart4?: boolean;
}

export async function createShortTimedExamFixture(
  db: PrismaClient,
  opts: ShortTimedExamFixtureOpts
): Promise<{ id: string; title: string }> {
  const includePart4 = opts.includePart4 ?? true;
  const now = Date.now();
  const questionsRaw: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part2: [{ questionNumber: 1, maxScore: 2 }],
    part3: [{ questionNumber: 1, maxScore: includePart4 ? 2 : 6 }],
    part4: includePart4
      ? [
          {
            questionNumber: 1,
            maxScore: 4,
            title: "Câu tự luận ngắn",
          },
        ]
      : [],
  };
  const answerKeyRaw: ExamAnswerKey = {
    part1: { "1": "A", "2": "B" },
    part2: { "1": [true, false, true, false] },
    part3: { "1": ["12", "12.0"] },
  };
  const validated = validateExamQuestionsAndKey(questionsRaw, answerKeyRaw);

  const openAt = new Date(now - 3_600_000);
  const closeAt = new Date(now + 7 * 86_400_000);

  const created = await db.exam.create({
    data: {
      tenantId: opts.tenantId,
      courseId: opts.courseId,
      lessonId: opts.lessonId ?? null,
      title: opts.title,
      mode: ExamMode.TIMED_EXAM,
      isPublicTrial: false,
      isFreePreview: false,
      examPdfKey: opts.examPdfKey,
      solutionPdfKey: opts.solutionPdfKey ?? null,
      solutionYoutubeUrl: null,
      solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
      passScore: 5,
      openAt,
      closeAt,
      durationMinutes: opts.durationMinutes ?? 1,
      hardCutoffAtClose: true,
      essayUploadGraceMinutes: opts.essayUploadGraceMinutes ?? 1,
      maxAttempts: opts.maxAttempts ?? 1,
      maxTabSwitches: opts.maxTabSwitches ?? 3,
      autoSubmitOnMaxTab: opts.autoSubmitOnMaxTab ?? false,
      trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
      questionsSchemaJson: toJsonValue(validated.questionsSchema),
      answerKeyJson: toJsonValue(validated.answerKey),
      totalMaxScore: validated.totalMaxScore,
      isPublished: true,
    },
    select: { id: true, title: true },
  });

  if (opts.classGroupId) {
    await db.classExamOverride.create({
      data: {
        examId: created.id,
        classGroupId: opts.classGroupId,
        openAt,
        closeAt,
        isHidden: false,
      },
    });
  }

  return created;
}

export interface BulkEnrollmentsOpts {
  tenantId: string;
  classGroupId: string;
  count?: number;
  phonePrefix: string;
  namePrefix: string;
  status?: EnrollmentStatus;
}

export async function seedBulkEnrollments(
  db: PrismaClient,
  opts: BulkEnrollmentsOpts
): Promise<
  Array<{
    userId: string;
    enrollmentId: string;
    phone: string;
    fullName: string;
  }>
> {
  const count = opts.count ?? 26;
  const status = opts.status ?? EnrollmentStatus.ACTIVE;
  const passwordHash = await hashPassword("BulkQa@2026");

  await db.user.deleteMany({
    where: {
      tenantId: opts.tenantId,
      phone: { startsWith: opts.phonePrefix },
    },
  });

  const results: Array<{
    userId: string;
    enrollmentId: string;
    phone: string;
    fullName: string;
  }> = [];

  for (let i = 0; i < count; i += 1) {
    const phone = buildIndexedVnPhone(opts.phonePrefix, i);
    const fullName = `${opts.namePrefix} ${String(i + 1).padStart(2, "0")}`;
    const user = await db.user.create({
      data: {
        tenantId: opts.tenantId,
        phone,
        passwordHash,
        fullName,
        schoolGrade: "12A",
        role: UserRole.STUDENT,
        mustChangePassword: false,
        isActive: true,
      },
      select: { id: true },
    });

    const enrollment = await db.enrollment.create({
      data: {
        userId: user.id,
        classGroupId: opts.classGroupId,
        status,
        manualAccessUntil: null,
      },
      select: { id: true },
    });

    results.push({
      userId: user.id,
      enrollmentId: enrollment.id,
      phone,
      fullName,
    });
  }

  return results;
}

export interface BulkGradingAttemptsOpts {
  tenantId: string;
  examId: string;
  classGroupId: string;
  count?: number;
  phonePrefix: string;
  namePrefix: string;
  status?: AttemptStatus;
}

export async function seedBulkGradingAttempts(
  db: PrismaClient,
  opts: BulkGradingAttemptsOpts
): Promise<Array<{ attemptId: string; userId: string; fullName: string }>> {
  const count = opts.count ?? 26;
  const status = opts.status ?? AttemptStatus.WAITING_ESSAY;

  await db.examAttempt.deleteMany({
    where: {
      examId: opts.examId,
      user: {
        tenantId: opts.tenantId,
        phone: { startsWith: opts.phonePrefix },
      },
    },
  });

  const enrolled = await seedBulkEnrollments(db, {
    tenantId: opts.tenantId,
    classGroupId: opts.classGroupId,
    count,
    phonePrefix: opts.phonePrefix,
    namePrefix: opts.namePrefix,
    status: EnrollmentStatus.ACTIVE,
  });

  const now = Date.now();
  const attempts: Array<{ attemptId: string; userId: string; fullName: string }> =
    [];

  for (let i = 0; i < enrolled.length; i += 1) {
    const student = enrolled[i]!;
    const submittedAt = new Date(now - (count - i) * 60_000);
    const attempt = await db.examAttempt.create({
      data: {
        examId: opts.examId,
        userId: student.userId,
        classGroupId: opts.classGroupId,
        status,
        startedAt: new Date(submittedAt.getTime() - 300_000),
        submittedAt:
          status === AttemptStatus.IN_PROGRESS ? null : submittedAt,
        answersJson: toJsonValue({
          part1: { "1": "A" },
          part2: {},
          part3: {},
        }),
        essayPhotoKeysJson: toJsonValue([]),
        autoScore: status === AttemptStatus.IN_PROGRESS ? null : 5,
        essayScore: status === AttemptStatus.GRADED ? 3 : null,
        totalScore:
          status === AttemptStatus.GRADED
            ? 8
            : status === AttemptStatus.IN_PROGRESS
              ? null
              : 5,
      },
      select: { id: true },
    });

    attempts.push({
      attemptId: attempt.id,
      userId: student.userId,
      fullName: student.fullName,
    });
  }

  return attempts;
}

export interface BulkTuitionInvoicesOpts {
  tenantId: string;
  classGroupId: string;
  billingCycleId?: string | null;
  bankAccountId?: string | null;
  count?: number;
  phonePrefix: string;
  namePrefix: string;
  transferPrefix: string;
  amount?: number;
  status?: InvoiceStatus;
}

export async function seedBulkTuitionInvoices(
  db: PrismaClient,
  opts: BulkTuitionInvoicesOpts
): Promise<Array<{ invoiceId: string; userId: string; transferCode: string }>> {
  const count = opts.count ?? 26;
  const amount = opts.amount ?? 600_000;
  const status = opts.status ?? InvoiceStatus.UNPAID;

  await db.tuitionInvoice.deleteMany({
    where: {
      tenantId: opts.tenantId,
      transferCode: { startsWith: opts.transferPrefix },
    },
  });

  const enrolled = await seedBulkEnrollments(db, {
    tenantId: opts.tenantId,
    classGroupId: opts.classGroupId,
    count,
    phonePrefix: opts.phonePrefix,
    namePrefix: opts.namePrefix,
    status: EnrollmentStatus.ACTIVE,
  });

  const invoices: Array<{
    invoiceId: string;
    userId: string;
    transferCode: string;
  }> = [];

  for (let i = 0; i < enrolled.length; i += 1) {
    const student = enrolled[i]!;
    const transferCode = `${opts.transferPrefix}${String(i + 1).padStart(3, "0")}`;
    const invoice = await db.tuitionInvoice.create({
      data: {
        tenantId: opts.tenantId,
        userId: student.userId,
        classGroupId: opts.classGroupId,
        billingCycleId: opts.billingCycleId ?? null,
        bankAccountId: opts.bankAccountId ?? null,
        transferCode,
        amount,
        status,
        approvedAt: status === InvoiceStatus.APPROVED ? new Date() : null,
      },
      select: { id: true },
    });

    invoices.push({
      invoiceId: invoice.id,
      userId: student.userId,
      transferCode,
    });
  }

  return invoices;
}

export interface BulkTrialLeadsOpts {
  tenantId: string;
  count?: number;
  phonePrefix: string;
  namePrefix: string;
  status?: TrialLeadStatus;
}

export async function seedBulkTrialLeads(
  db: PrismaClient,
  opts: BulkTrialLeadsOpts
): Promise<Array<{ leadId: string; phone: string; fullName: string }>> {
  const count = opts.count ?? 26;
  const status = opts.status ?? TrialLeadStatus.NEW;

  await db.trialLead.deleteMany({
    where: {
      tenantId: opts.tenantId,
      phone: { startsWith: opts.phonePrefix },
    },
  });

  const leads: Array<{ leadId: string; phone: string; fullName: string }> = [];
  for (let i = 0; i < count; i += 1) {
    const phone = buildIndexedVnPhone(opts.phonePrefix, i);
    const fullName = `${opts.namePrefix} ${String(i + 1).padStart(2, "0")}`;
    const lead = await db.trialLead.create({
      data: {
        tenantId: opts.tenantId,
        fullName,
        phone,
        schoolGrade: "Lớp 12",
        consentAccepted: true,
        status,
      },
      select: { id: true },
    });
    leads.push({ leadId: lead.id, phone, fullName });
  }

  return leads;
}
