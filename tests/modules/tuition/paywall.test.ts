import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AttemptStatus,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import {
  addLessonDocument,
  createChapter,
  createLesson,
  createTerm,
  getAuthorizedLessonDocumentUrl,
  getStudentCourseCurriculum,
} from "@/modules/courses/curriculum";
import { createCourse } from "@/modules/courses/service";
import { listStudentExamAttempts } from "@/modules/exams/attempts";
import { resolveStudentExamContext } from "@/modules/exams/student-context";
import { TuitionPaymentRequiredError } from "@/modules/tuition/errors";
import {
  SETTLED_INVOICE_STATUSES,
  evaluateClassPaywallFromRecords,
  getStudentClassPaywallState,
} from "@/modules/tuition/paywall";

describe("tuition/paywall (pure rules + curriculum, document & exam enforcement)", () => {
  const createdTenantIds: string[] = [];
  const R2_TEST_ENV_KEYS = [
    "APP_URL",
    "SESSION_SECRET",
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME",
  ] as const;
  const savedEnv: Partial<Record<(typeof R2_TEST_ENV_KEYS)[number], string | undefined>> = {};

  function setTestR2Env() {
    for (const key of R2_TEST_ENV_KEYS) {
      if (!(key in savedEnv)) {
        savedEnv[key] = process.env[key];
      }
    }
    process.env.APP_URL = "http://localhost:3000";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-longer-than-32-characters";
    process.env.R2_ACCOUNT_ID = "test-account-id";
    process.env.R2_ACCESS_KEY_ID = "test-access-key-id";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret-access-key";
    process.env.R2_BUCKET_NAME = "webchambai-private";
  }

  function restoreTestEnv() {
    for (const key of R2_TEST_ENV_KEYS) {
      if (key in savedEnv) {
        if (savedEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = savedEnv[key];
        }
        delete savedEnv[key];
      }
    }
  }

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  beforeEach(() => {
    setTestR2Env();
  });

  afterEach(async () => {
    restoreTestEnv();
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
    }
  });

  it("evaluates pure paywall rules for FREE, MANUAL_ACCESS, ONE_TIME, and MONTHLY (Review Focus #3)", () => {
    expect(SETTLED_INVOICE_STATUSES.has(InvoiceStatus.APPROVED)).toBe(true);
    expect(SETTLED_INVOICE_STATUSES.has(InvoiceStatus.PAID_OFFLINE)).toBe(true);
    expect(SETTLED_INVOICE_STATUSES.has(InvoiceStatus.WAIVED)).toBe(true);
    expect(SETTLED_INVOICE_STATUSES.has(InvoiceStatus.PENDING_REVIEW)).toBe(false);

    const now = new Date("2026-12-10T10:00:00.000Z");

    // 1. FREE class is always unlocked
    expect(
      evaluateClassPaywallFromRecords({
        billingMode: BillingMode.FREE,
        manualAccessUntil: null,
        hasAnyBillingCycles: false,
        invoices: [],
        now,
      })
    ).toMatchObject({ unlocked: true, reason: "FREE_CLASS" });

    // 2. Manual access overrides unpaid state while now <= manualAccessUntil
    expect(
      evaluateClassPaywallFromRecords({
        billingMode: BillingMode.ONE_TIME,
        manualAccessUntil: new Date("2026-12-11T00:00:00.000Z"),
        hasAnyBillingCycles: false,
        invoices: [{ id: "inv-1", status: InvoiceStatus.UNPAID, dueDate: null, graceDays: 5 }],
        now,
      })
    ).toMatchObject({ unlocked: true, reason: "MANUAL_ACCESS" });

    // 3. ONE_TIME locked until settled
    expect(
      evaluateClassPaywallFromRecords({
        billingMode: BillingMode.ONE_TIME,
        manualAccessUntil: null,
        hasAnyBillingCycles: false,
        invoices: [{ id: "inv-1", status: InvoiceStatus.PENDING_REVIEW, dueDate: null, graceDays: 5 }],
        now,
      })
    ).toMatchObject({ unlocked: false, reason: "ONE_TIME_UNPAID", overdueInvoiceId: "inv-1" });

    expect(
      evaluateClassPaywallFromRecords({
        billingMode: BillingMode.ONE_TIME,
        manualAccessUntil: null,
        hasAnyBillingCycles: false,
        invoices: [{ id: "inv-1", status: InvoiceStatus.PAID_OFFLINE, dueDate: null, graceDays: 5 }],
        now,
      })
    ).toMatchObject({ unlocked: true, reason: "SETTLED_ALL" });

    // Switching from MONTHLY to ONE_TIME must NOT treat old cycle invoices as settling the ONE_TIME fee
    expect(
      evaluateClassPaywallFromRecords({
        billingMode: BillingMode.ONE_TIME,
        manualAccessUntil: null,
        hasAnyBillingCycles: true,
        invoices: [
          {
            id: "inv-old-monthly",
            status: InvoiceStatus.APPROVED,
            billingCycleId: "cycle-old",
            dueDate: new Date("2026-10-10T10:00:00.000Z"),
            graceDays: 5,
          },
          {
            id: "inv-onetime-unpaid",
            status: InvoiceStatus.UNPAID,
            billingCycleId: null,
            dueDate: null,
            graceDays: 5,
          },
        ],
        now,
      })
    ).toMatchObject({
      unlocked: false,
      reason: "ONE_TIME_UNPAID",
      overdueInvoiceId: "inv-onetime-unpaid",
    });

    // 4a. MONTHLY first payment required: NO graceDays even when dueDate is 10 days in the future!
    const dueDateFuture = new Date("2026-12-20T10:00:00.000Z");
    expect(
      evaluateClassPaywallFromRecords({
        billingMode: BillingMode.MONTHLY,
        manualAccessUntil: null,
        hasAnyBillingCycles: true,
        invoices: [
          { id: "inv-m1", status: InvoiceStatus.UNPAID, dueDate: dueDateFuture, graceDays: 5 },
        ],
        now,
      })
    ).toMatchObject({
      unlocked: false,
      reason: "FIRST_PAYMENT_REQUIRED",
      overdueInvoiceId: "inv-m1",
    });

    // 4b. MONTHLY second cycle: within dueDate + graceDays (yesterday + 5 days) -> WITHIN_GRACE (unlocked)
    const dueDateYesterday = new Date("2026-12-09T10:00:00.000Z");
    const withinGrace = evaluateClassPaywallFromRecords({
      billingMode: BillingMode.MONTHLY,
      manualAccessUntil: null,
      hasAnyBillingCycles: true,
      invoices: [
        { id: "inv-m1", status: InvoiceStatus.APPROVED, dueDate: new Date("2026-11-09T10:00:00.000Z"), graceDays: 5 },
        { id: "inv-m2", status: InvoiceStatus.UNPAID, dueDate: dueDateYesterday, graceDays: 5 },
      ],
      now,
    });
    expect(withinGrace.unlocked).toBe(true);
    expect(withinGrace.reason).toBe("WITHIN_GRACE");

    // 4c. MONTHLY second cycle: past dueDate + graceDays (6 days overdue) -> MONTHLY_PAST_DUE (locked)
    const dueDate6DaysAgo = new Date("2026-12-04T09:59:00.000Z");
    const pastDue = evaluateClassPaywallFromRecords({
      billingMode: BillingMode.MONTHLY,
      manualAccessUntil: null,
      hasAnyBillingCycles: true,
      invoices: [
        { id: "inv-m1", status: InvoiceStatus.APPROVED, dueDate: new Date("2026-11-04T09:59:00.000Z"), graceDays: 5 },
        { id: "inv-m2", status: InvoiceStatus.UNPAID, dueDate: dueDate6DaysAgo, graceDays: 5 },
      ],
      now,
    });
    expect(pastDue.unlocked).toBe(false);
    expect(pastDue.reason).toBe("MONTHLY_PAST_DUE");
    expect(pastDue.overdueInvoiceId).toBe("inv-m2");

    // 4d. MONTHLY deferred debt: teacher allows deferring past-due invoice -> DEFERRED_DEBT (unlocked) until debtDueDate
    const deferredValid = evaluateClassPaywallFromRecords({
      billingMode: BillingMode.MONTHLY,
      manualAccessUntil: null,
      hasAnyBillingCycles: true,
      invoices: [
        { id: "inv-m1", status: InvoiceStatus.APPROVED, dueDate: new Date("2026-11-04T09:59:00.000Z"), graceDays: 5 },
        {
          id: "inv-m2",
          status: InvoiceStatus.UNPAID,
          dueDate: dueDate6DaysAgo,
          graceDays: 5,
          isDeferred: true,
          debtDueDate: new Date("2026-12-25T16:59:59.000Z"),
        },
      ],
      now,
    });
    expect(deferredValid.unlocked).toBe(true);
    expect(deferredValid.reason).toBe("DEFERRED_DEBT");

    // 4e. MONTHLY deferred debt expired past debtDueDate -> MONTHLY_PAST_DUE (locked again)
    const deferredExpired = evaluateClassPaywallFromRecords({
      billingMode: BillingMode.MONTHLY,
      manualAccessUntil: null,
      hasAnyBillingCycles: true,
      invoices: [
        { id: "inv-m1", status: InvoiceStatus.APPROVED, dueDate: new Date("2026-11-04T09:59:00.000Z"), graceDays: 5 },
        {
          id: "inv-m2",
          status: InvoiceStatus.UNPAID,
          dueDate: dueDate6DaysAgo,
          graceDays: 5,
          isDeferred: true,
          debtDueDate: new Date("2026-12-09T16:59:59.000Z"),
        },
      ],
      now,
    });
    expect(deferredExpired.unlocked).toBe(false);
    expect(deferredExpired.reason).toBe("MONTHLY_PAST_DUE");

    // 4f. ONE_TIME deferred debt: unlocks with DEFERRED_DEBT while active, locks again after debtDueDate
    const oneTimeDeferred = evaluateClassPaywallFromRecords({
      billingMode: BillingMode.ONE_TIME,
      manualAccessUntil: null,
      hasAnyBillingCycles: false,
      invoices: [
        {
          id: "inv-onetime-def",
          status: InvoiceStatus.UNPAID,
          billingCycleId: null,
          dueDate: null,
          graceDays: 0,
          isDeferred: true,
          debtDueDate: new Date("2026-12-25T16:59:59.000Z"),
        },
      ],
      now,
    });
    expect(oneTimeDeferred).toMatchObject({
      unlocked: true,
      reason: "DEFERRED_DEBT",
      overdueInvoiceId: null,
    });

    const oneTimeDeferredExpired = evaluateClassPaywallFromRecords({
      billingMode: BillingMode.ONE_TIME,
      manualAccessUntil: null,
      hasAnyBillingCycles: false,
      invoices: [
        {
          id: "inv-onetime-def",
          status: InvoiceStatus.UNPAID,
          billingCycleId: null,
          dueDate: null,
          graceDays: 0,
          isDeferred: true,
          debtDueDate: new Date("2026-12-01T16:59:59.000Z"),
        },
      ],
      now,
    });
    expect(oneTimeDeferredExpired).toMatchObject({
      unlocked: false,
      reason: "ONE_TIME_UNPAID",
      overdueInvoiceId: "inv-onetime-def",
    });

    // 4g. MONTHLY first-cycle with 1 active deferred month + 1 newly issued in-grace month stays unlocked via DEFERRED_DEBT,
    // while an older un-deferred past-due month still blocks access with MONTHLY_PAST_DUE
    const deferredPlusFutureCycle = evaluateClassPaywallFromRecords({
      billingMode: BillingMode.MONTHLY,
      manualAccessUntil: null,
      hasAnyBillingCycles: true,
      invoices: [
        {
          id: "inv-m1-deferred",
          status: InvoiceStatus.UNPAID,
          dueDate: dueDate6DaysAgo,
          graceDays: 5,
          isDeferred: true,
          debtDueDate: null,
        },
        {
          id: "inv-m2-future",
          status: InvoiceStatus.UNPAID,
          dueDate: dueDateFuture,
          graceDays: 5,
          isDeferred: false,
          debtDueDate: null,
        },
      ],
      now,
    });
    expect(deferredPlusFutureCycle).toMatchObject({
      unlocked: true,
      reason: "DEFERRED_DEBT",
      overdueInvoiceId: null,
    });

    const deferredPlusOverdueCycle = evaluateClassPaywallFromRecords({
      billingMode: BillingMode.MONTHLY,
      manualAccessUntil: null,
      hasAnyBillingCycles: true,
      invoices: [
        {
          id: "inv-m1-deferred",
          status: InvoiceStatus.UNPAID,
          dueDate: dueDate6DaysAgo,
          graceDays: 5,
          isDeferred: true,
          debtDueDate: null,
        },
        {
          id: "inv-m0-overdue",
          status: InvoiceStatus.UNPAID,
          dueDate: dueDate6DaysAgo,
          graceDays: 5,
          isDeferred: false,
          debtDueDate: null,
        },
      ],
      now,
    });
    expect(deferredPlusOverdueCycle).toMatchObject({
      unlocked: false,
      reason: "MONTHLY_PAST_DUE",
      overdueInvoiceId: "inv-m0-overdue",
    });
  });

  it("enforces paywall across curriculum, lesson documents, and exams while preserving isFreePreview, mid-term unlock, manualAccessUntil, and old attempt history (Review Focus #3 & #4)", async () => {
    const slug = uniqueSlug("paywall-e2e");
    const tenant = await db.tenant.create({
      data: { slug, name: `Tenant ${slug}`, isActive: true },
    });
    createdTenantIds.push(tenant.id);

    const { course, defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12 Chuyên sâu",
      isPublished: true,
    });

    await db.classGroup.update({
      where: { id: defaultClassGroup.id },
      data: {
        billingMode: BillingMode.MONTHLY,
        tuitionAmount: 600_000,
      },
    });

    const term = await createTerm(db, {
      tenantId: tenant.id,
      courseId: course.id,
      title: "Học kỳ 1",
    });

    const previewChapter = await createChapter(db, {
      tenantId: tenant.id,
      termId: term.id,
      title: "Chương 1: Học thử",
      isFreePreview: true,
    });
    const previewLesson = await createLesson(db, {
      tenantId: tenant.id,
      chapterId: previewChapter.id,
      title: "Bài 1: Mở đầu (Free Preview)",
      contentNote: "Nội dung học thử công khai",
    });
    const previewDoc = await addLessonDocument(db, {
      tenantId: tenant.id,
      lessonId: previewLesson.id,
      title: "PDF Học thử",
      r2Key: `tenants/${tenant.id}/lessons/2026/12/preview.pdf`,
    });

    const paidChapter = await createChapter(db, {
      tenantId: tenant.id,
      termId: term.id,
      title: "Chương 2: Nâng cao (Trả phí)",
      isFreePreview: false,
    });
    const paidLesson = await createLesson(db, {
      tenantId: tenant.id,
      chapterId: paidChapter.id,
      title: "Bài 2: Tích phân",
      contentNote: "Nội dung bí mật trả phí",
    });
    const paidDoc = await addLessonDocument(db, {
      tenantId: tenant.id,
      lessonId: paidLesson.id,
      title: "PDF Trả phí",
      r2Key: `tenants/${tenant.id}/lessons/2026/12/paid.pdf`,
    });

    const paidExam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        lessonId: paidLesson.id,
        title: "Đề kiểm tra Tích phân",
        mode: ExamMode.PRACTICE,
        isPublished: true,
        isFreePreview: false,
        isPublicTrial: false,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/paid-exam.pdf`,
        questionsSchemaJson: { part1: [{ number: 1, maxScore: 10 }], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
        totalMaxScore: 10,
      },
    });

    const unattemptedPaidExam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        lessonId: paidLesson.id,
        title: "Đề kiểm tra chưa từng làm (ẩn khi khóa)",
        mode: ExamMode.PRACTICE,
        isPublished: true,
        isFreePreview: false,
        isPublicTrial: false,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/unattempted-paid-exam.pdf`,
        questionsSchemaJson: { part1: [{ number: 1, maxScore: 10 }], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
        totalMaxScore: 10,
      },
    });

    const previewExam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        lessonId: paidLesson.id,
        title: "Đề thi thử miễn phí trong bài trả phí",
        mode: ExamMode.PRACTICE,
        isPublished: true,
        isFreePreview: true,
        isPublicTrial: false,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/preview-exam.pdf`,
        questionsSchemaJson: { part1: [{ number: 1, maxScore: 10 }], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
        totalMaxScore: 10,
      },
    });

    const student = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
        fullName: "Học sinh mới",
      },
    });

    const enrollment = await db.enrollment.create({
      data: {
        userId: student.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    const cycleMonth1 = await db.billingCycle.create({
      data: {
        classGroupId: defaultClassGroup.id,
        title: "Học phí Tháng 12/2026",
        amount: 600_000,
        dueDate: new Date("2026-12-20T10:00:00.000Z"),
        graceDays: 5,
        periodMonth: "2026-12",
      },
    });

    const invMonth1 = await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student.id,
        classGroupId: defaultClassGroup.id,
        billingCycleId: cycleMonth1.id,
        transferCode: `HP P1${Date.now().toString().slice(-4)}`,
        amount: 600_000,
        status: InvoiceStatus.UNPAID,
      },
    });

    // Suppose student already had an older graded attempt (to verify history stays readable)
    await db.examAttempt.create({
      data: {
        examId: paidExam.id,
        userId: student.id,
        classGroupId: defaultClassGroup.id,
        status: AttemptStatus.GRADED,
        autoScore: 9,
        totalScore: 9,
        submittedAt: new Date("2026-11-28T10:00:00.000Z"),
      },
    });

    const now = new Date("2026-12-10T10:00:00.000Z");

    // 1. Paywall state is FIRST_PAYMENT_REQUIRED
    const state = await getStudentClassPaywallState(db, {
      tenantId: tenant.id,
      userId: student.id,
      classGroupId: defaultClassGroup.id,
      now,
    });
    expect(state.unlocked).toBe(false);
    expect(state.reason).toBe("FIRST_PAYMENT_REQUIRED");

    // 2. Curriculum hides paid content while keeping free preview chapter & free preview exam visible
    const curriculum = await getStudentCourseCurriculum(db, {
      tenantId: tenant.id,
      userId: student.id,
      classGroupId: defaultClassGroup.id,
      now,
    });
    expect(curriculum.paywall.unlocked).toBe(false);
    const ch1 = curriculum.terms[0]!.chapters[0]!;
    const ch2 = curriculum.terms[0]!.chapters[1]!;
    expect(ch1.lessons[0]!.paywallLocked).toBe(false);
    expect(ch1.lessons[0]!.contentNote).toBe("Nội dung học thử công khai");
    expect(ch1.lessons[0]!.documents).toHaveLength(1);

    expect(ch2.lessons[0]!.paywallLocked).toBe(true);
    expect(ch2.lessons[0]!.contentNote).toBeNull();
    expect(ch2.lessons[0]!.documents).toHaveLength(0);
    // Keep already-attempted exam (for reviewing old scores, paywallLocked: true) + isFreePreview exam; hide unattempted paid exams
    expect(ch2.lessons[0]!.exams.map((e) => e.id)).toEqual([
      paidExam.id,
      previewExam.id,
    ]);
    expect(ch2.lessons[0]!.exams.map((e) => e.paywallLocked)).toEqual([
      true,
      false,
    ]);
    expect(
      ch2.lessons[0]!.exams.some((e) => e.id === unattemptedPaidExam.id)
    ).toBe(false);

    // 3. Direct document URL: paid doc blocked 403 TUITION_PAYMENT_REQUIRED; preview doc allowed
    await expect(
      getAuthorizedLessonDocumentUrl(db, {
        tenantId: tenant.id,
        userId: student.id,
        role: UserRole.STUDENT,
        documentId: paidDoc.id,
      })
    ).rejects.toThrow(TuitionPaymentRequiredError);

    const previewDocResult = await getAuthorizedLessonDocumentUrl(db, {
      tenantId: tenant.id,
      userId: student.id,
      role: UserRole.STUDENT,
      documentId: previewDoc.id,
    });
    expect(previewDocResult.title).toBe("PDF Học thử");

    // 4. Direct exam access: paid exam blocked 403; preview exam allowed; old attempts list still readable!
    await expect(
      resolveStudentExamContext(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: paidExam.id,
        classGroupId: defaultClassGroup.id,
        now,
      })
    ).rejects.toThrow(TuitionPaymentRequiredError);

    const previewExamCtx = await resolveStudentExamContext(db, {
      tenantId: tenant.id,
      userId: student.id,
      examId: previewExam.id,
      classGroupId: defaultClassGroup.id,
      now,
    });
    expect(previewExamCtx.exam.id).toBe(previewExam.id);

    const pastAttempts = await listStudentExamAttempts(db, {
      tenantId: tenant.id,
      userId: student.id,
      examId: paidExam.id,
      classGroupId: defaultClassGroup.id,
      now,
    });
    expect(pastAttempts.attempts).toHaveLength(1);
    expect(pastAttempts.attempts[0]?.totalScore).toBe(9);

    // 5. Granting manualAccessUntil unlocks paid doc & paid exam immediately
    await db.enrollment.update({
      where: { id: enrollment.id },
      data: { manualAccessUntil: new Date("2026-12-12T10:00:00.000Z") },
    });

    const unlockedDoc = await getAuthorizedLessonDocumentUrl(db, {
      tenantId: tenant.id,
      userId: student.id,
      role: UserRole.STUDENT,
      documentId: paidDoc.id,
    });
    expect(unlockedDoc.title).toBe("PDF Trả phí");

    // 6. Revoke manualAccessUntil and settle mid-term invoice (APPROVED) -> unlocks all chapters including earlier chapters!
    await db.enrollment.update({
      where: { id: enrollment.id },
      data: { manualAccessUntil: null },
    });
    await db.tuitionInvoice.update({
      where: { id: invMonth1.id },
      data: { status: InvoiceStatus.APPROVED, approvedAt: now },
    });

    const unlockedCurriculum = await getStudentCourseCurriculum(db, {
      tenantId: tenant.id,
      userId: student.id,
      classGroupId: defaultClassGroup.id,
      now,
    });
    expect(unlockedCurriculum.paywall.unlocked).toBe(true);
    expect(unlockedCurriculum.terms[0]!.chapters[1]!.lessons[0]!.paywallLocked).toBe(false);
    expect(unlockedCurriculum.terms[0]!.chapters[1]!.lessons[0]!.documents).toHaveLength(1);
    expect(
      unlockedCurriculum.terms[0]!.chapters[1]!.lessons[0]!.exams.map((e) => e.id)
    ).toEqual([paidExam.id, unattemptedPaidExam.id, previewExam.id]);
    expect(
      unlockedCurriculum.terms[0]!.chapters[1]!.lessons[0]!.exams.every(
        (e) => e.paywallLocked === false
      )
    ).toBe(true);
  });

  it("allows exam access without classGroupId when student has another unlocked ACTIVE class in the same course", async () => {
    const slug = uniqueSlug("paywall-multi-class");
    const tenant = await db.tenant.create({
      data: { slug, name: `Tenant ${slug}`, isActive: true },
    });
    createdTenantIds.push(tenant.id);

    const { course, defaultClassGroup: lockedGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Lý 12 Tổng hợp",
      isPublished: true,
    });

    await db.classGroup.update({
      where: { id: lockedGroup.id },
      data: { billingMode: BillingMode.MONTHLY, tuitionAmount: 500_000 },
    });

    const freeGroup = await db.classGroup.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        name: "Ca B Học bổng FREE",
        joinCode: `FB${Date.now().toString().slice(-6)}`,
        billingMode: BillingMode.FREE,
      },
    });

    const exam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        title: "Đề kiểm tra chung",
        mode: ExamMode.PRACTICE,
        isPublished: true,
        isFreePreview: false,
        isPublicTrial: false,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/shared.pdf`,
        questionsSchemaJson: { part1: [{ number: 1, maxScore: 10 }], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
        totalMaxScore: 10,
      },
    });

    const student = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
        fullName: "Học sinh học 2 ca",
      },
    });

    // Enrolled first in unpaid MONTHLY class, second in FREE class
    await db.enrollment.create({
      data: {
        userId: student.id,
        classGroupId: lockedGroup.id,
        status: EnrollmentStatus.ACTIVE,
        joinedAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    });
    await db.enrollment.create({
      data: {
        userId: student.id,
        classGroupId: freeGroup.id,
        status: EnrollmentStatus.ACTIVE,
        joinedAt: new Date("2026-12-02T00:00:00.000Z"),
      },
    });

    const cycle = await db.billingCycle.create({
      data: {
        classGroupId: lockedGroup.id,
        title: "Tháng 12",
        amount: 500_000,
        dueDate: new Date("2026-12-15T10:00:00.000Z"),
        graceDays: 5,
        periodMonth: "2026-12",
      },
    });
    await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student.id,
        classGroupId: lockedGroup.id,
        billingCycleId: cycle.id,
        transferCode: `HP MC${Date.now().toString().slice(-4)}`,
        amount: 500_000,
        status: InvoiceStatus.UNPAID,
      },
    });

    const ctx = await resolveStudentExamContext(db, {
      tenantId: tenant.id,
      userId: student.id,
      examId: exam.id,
      now: new Date("2026-12-10T10:00:00.000Z"),
    });
    expect(ctx.targetClassGroupId).toBe(freeGroup.id);
  });
});
