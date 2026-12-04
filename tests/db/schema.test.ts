import { describe, it, expect, afterEach } from "vitest";
import {
  AttemptStatus,
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";

describe("Prisma schema & PostgreSQL multi-tenant database", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  async function createTestTenant(
    slug: string,
    name: string,
    customDomain?: string
  ) {
    const tenant = await db.tenant.create({
      data: {
        slug,
        name,
        customDomain: customDomain ?? null,
      },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
    }
  });

  it("exposes all required domain enums with expected values including SUPER_ADMIN", () => {
    expect(UserRole.SUPER_ADMIN).toBe("SUPER_ADMIN");
    expect(Object.values(UserRole)).toEqual([
      "SUPER_ADMIN",
      "TEACHER",
      "ASSISTANT",
      "STUDENT",
    ]);
    expect(Object.values(EnrollmentStatus)).toEqual([
      "PENDING",
      "ACTIVE",
      "SUSPENDED",
    ]);
    expect(Object.values(BillingMode)).toEqual(["FREE", "ONE_TIME", "MONTHLY"]);
    expect(Object.values(BankRoutingMode)).toEqual(["FIXED", "ROTATE_BY_CAP"]);
    expect(Object.values(InvoiceStatus)).toEqual([
      "UNPAID",
      "PENDING_REVIEW",
      "APPROVED",
      "PAID_OFFLINE",
      "WAIVED",
      "REJECTED",
    ]);
    expect(Object.values(ExamMode)).toEqual(["PRACTICE", "TIMED_EXAM"]);
    expect(Object.values(SolutionRevealRule)).toEqual([
      "IMMEDIATELY",
      "AFTER_OWN_GROUP_CLOSE",
      "AFTER_ALL_GROUPS_CLOSE",
      "MANUAL",
      "ON_PASS_OR_MAX_ATTEMPTS",
    ]);
    expect(Object.values(TrueFalseScoringMode)).toEqual([
      "PROGRESSIVE_2018",
      "EQUAL_SPLIT",
    ]);
    expect(Object.values(AttemptStatus)).toEqual([
      "IN_PROGRESS",
      "MCQ_LOCKED_UPLOADING_ESSAY",
      "SUBMITTED",
      "WAITING_ESSAY",
      "GRADED",
    ]);
  });

  it("enforces unique phone & googleId within the same Tenant and default fields on Tenant/User", async () => {
    const tenant = await createTestTenant(
      "co-test-unique",
      "Lớp Cô Test",
      "cotest.example.vn"
    );
    expect(tenant.isActive).toBe(true);

    // Duplicate slug or customDomain on Tenant is rejected
    await expect(
      db.tenant.create({
        data: { slug: "co-test-unique", name: "Trung Slug" },
      })
    ).rejects.toThrow();
    await expect(
      db.tenant.create({
        data: {
          slug: "co-test-other",
          name: "Trung Domain",
          customDomain: "cotest.example.vn",
        },
      })
    ).rejects.toThrow();

    const phone = "0901234567";
    const googleId = "google-user-1";
    const user = await db.user.create({
      data: {
        tenantId: tenant.id,
        phone,
        googleId,
        fullName: "Nguyen Van Test",
      },
    });
    createdUserIds.push(user.id);

    expect(user.id).toBeTruthy();
    expect(user.tenantId).toBe(tenant.id);
    expect(user.role).toBe(UserRole.STUDENT);
    expect(user.mustChangePassword).toBe(false);
    expect(user.isActive).toBe(true);

    // Same tenant + same phone is rejected
    await expect(
      db.user.create({
        data: {
          tenantId: tenant.id,
          phone,
          fullName: "Duplicate Phone Same Tenant",
        },
      })
    ).rejects.toThrow();

    // Same tenant + same googleId is rejected
    await expect(
      db.user.create({
        data: {
          tenantId: tenant.id,
          googleId,
          fullName: "Duplicate Google Same Tenant",
        },
      })
    ).rejects.toThrow();

    // Multiple Google users in same tenant with phone: null are allowed
    const googleOnly1 = await db.user.create({
      data: {
        tenantId: tenant.id,
        googleId: "google-null-phone-1",
        phone: null,
        fullName: "Google User 1",
      },
    });
    const googleOnly2 = await db.user.create({
      data: {
        tenantId: tenant.id,
        googleId: "google-null-phone-2",
        phone: null,
        fullName: "Google User 2",
      },
    });
    createdUserIds.push(googleOnly1.id, googleOnly2.id);
    expect(googleOnly1.id).not.toBe(googleOnly2.id);
  });

  it("allows same phone, googleId, course slug, and class joinCode across different tenants", async () => {
    const tenantA = await createTestTenant("co-huong", "Lớp Toán Cô Hương");
    const tenantB = await createTestTenant("co-lan", "Lớp Lý Cô Lan");

    const sharedPhone = "0912345678";
    const sharedGoogleId = "google-shared-student-001";

    const userA = await db.user.create({
      data: {
        tenantId: tenantA.id,
        phone: sharedPhone,
        googleId: sharedGoogleId,
        fullName: "Học sinh tại Cô Hương",
        role: UserRole.STUDENT,
      },
    });
    const userB = await db.user.create({
      data: {
        tenantId: tenantB.id,
        phone: sharedPhone,
        googleId: sharedGoogleId,
        fullName: "Học sinh tại Cô Lan",
        role: UserRole.STUDENT,
      },
    });
    createdUserIds.push(userA.id, userB.id);

    expect(userA.id).not.toBe(userB.id);
    expect(userA.tenantId).toBe(tenantA.id);
    expect(userB.tenantId).toBe(tenantB.id);

    const courseA = await db.course.create({
      data: {
        tenantId: tenantA.id,
        title: "Khóa 12 Cô Hương",
        slug: "toan-12",
      },
    });
    const courseB = await db.course.create({
      data: {
        tenantId: tenantB.id,
        title: "Khóa 12 Cô Lan",
        slug: "toan-12",
      },
    });

    expect(courseA.id).not.toBe(courseB.id);
    expect(courseA.slug).toBe(courseB.slug);

    const classA = await db.classGroup.create({
      data: {
        tenantId: tenantA.id,
        courseId: courseA.id,
        name: "12A - Cô Hương",
        joinCode: "TOAN12A",
      },
    });
    const classB = await db.classGroup.create({
      data: {
        tenantId: tenantB.id,
        courseId: courseB.id,
        name: "12A - Cô Lan",
        joinCode: "TOAN12A",
      },
    });

    expect(classA.id).not.toBe(classB.id);
    expect(classA.joinCode).toBe(classB.joinCode);
  });

  it("enforces PostgreSQL CHECK constraint on role/tenantId and partial unique indexes for SUPER_ADMIN (Review Focus #5)", async () => {
    const tenantA = await createTestTenant("co-a-check", "Cô A Check");

    // Non-SUPER_ADMIN with tenantId = null must be rejected by CHECK constraint
    await expect(
      db.user.create({
        data: {
          tenantId: null,
          phone: "0988000001",
          fullName: "Orphan Student",
          role: UserRole.STUDENT,
        },
      })
    ).rejects.toThrow(/user_role_tenant_check/);

    await expect(
      db.user.create({
        data: {
          tenantId: null,
          phone: "0988000002",
          fullName: "Orphan Teacher",
          role: UserRole.TEACHER,
        },
      })
    ).rejects.toThrow(/user_role_tenant_check/);

    await expect(
      db.user.create({
        data: {
          tenantId: null,
          phone: "0988000003",
          fullName: "Orphan Assistant",
          role: UserRole.ASSISTANT,
        },
      })
    ).rejects.toThrow(/user_role_tenant_check/);

    // SUPER_ADMIN with non-null tenantId must be rejected by CHECK constraint
    await expect(
      db.user.create({
        data: {
          tenantId: tenantA.id,
          phone: "0988000004",
          fullName: "Tenant Scoped Super Admin",
          role: UserRole.SUPER_ADMIN,
        },
      })
    ).rejects.toThrow(/user_role_tenant_check/);

    // Valid SUPER_ADMIN with tenantId = null succeeds
    const superAdmin1 = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900000001",
        googleId: "super-google-1",
        fullName: "Super Admin 1",
        role: UserRole.SUPER_ADMIN,
      },
    });
    createdUserIds.push(superAdmin1.id);
    expect(superAdmin1.tenantId).toBeNull();
    expect(superAdmin1.role).toBe(UserRole.SUPER_ADMIN);

    // Duplicate SUPER_ADMIN phone is rejected by partial unique index User_super_admin_phone_key
    await expect(
      db.user.create({
        data: {
          tenantId: null,
          phone: "0900000001",
          fullName: "Super Admin Duplicate Phone",
          role: UserRole.SUPER_ADMIN,
        },
      })
    ).rejects.toMatchObject({ code: "P2002" });

    // Duplicate SUPER_ADMIN googleId is rejected by partial unique index User_super_admin_googleId_key
    await expect(
      db.user.create({
        data: {
          tenantId: null,
          phone: "0900000002",
          googleId: "super-google-1",
          fullName: "Super Admin Duplicate Google",
          role: UserRole.SUPER_ADMIN,
        },
      })
    ).rejects.toMatchObject({ code: "P2002" });

    // Multiple SUPER_ADMIN accounts with null googleId are allowed
    const superAdmin2 = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900000003",
        googleId: null,
        fullName: "Super Admin 2",
        role: UserRole.SUPER_ADMIN,
      },
    });
    const superAdmin3 = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900000004",
        googleId: null,
        fullName: "Super Admin 3",
        role: UserRole.SUPER_ADMIN,
      },
    });
    createdUserIds.push(superAdmin2.id, superAdmin3.id);

    // Tenant user and SUPER_ADMIN may share the same phone without colliding
    const tenantStudent = await db.user.create({
      data: {
        tenantId: tenantA.id,
        phone: "0900000001",
        fullName: "Student Sharing Phone With Super Admin",
        role: UserRole.STUDENT,
      },
    });
    createdUserIds.push(tenantStudent.id);
    expect(tenantStudent.phone).toBe(superAdmin1.phone);
  });

  it("supports tenant-scoped site settings, sessions, curriculum, class groups, exams, billing, and honors", async () => {
    const tenant = await createTestTenant("co-relations", "Lớp Cô Relations");

    const siteSetting = await db.siteSetting.create({
      data: {
        tenantId: tenant.id,
        brandName: "Lớp Toán Cô Relations",
        teacherName: "Cô Relations",
      },
    });
    expect(siteSetting.id).toBeTruthy();
    expect(siteSetting.id).not.toBe("default");
    expect(siteSetting.tenantId).toBe(tenant.id);

    // One SiteSetting per tenant (tenantId is unique)
    await expect(
      db.siteSetting.create({
        data: {
          tenantId: tenant.id,
          brandName: "Duplicate Setting",
          teacherName: "Cô Relations",
        },
      })
    ).rejects.toThrow();

    const teacher = await db.user.create({
      data: {
        tenantId: tenant.id,
        phone: "0912345679",
        fullName: "Co Giao Test",
        role: UserRole.TEACHER,
      },
    });
    createdUserIds.push(teacher.id);

    const session = await db.session.create({
      data: {
        tenantId: tenant.id,
        userId: teacher.id,
        tokenHash: "hash-tenant-session-1",
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    expect(session.tenantId).toBe(tenant.id);

    const course = await db.course.create({
      data: {
        tenantId: tenant.id,
        title: "Toan 12",
        slug: "toan-12-schema-test",
        terms: {
          create: {
            title: "Hoc ky 1",
            chapters: {
              create: {
                title: "Chuong 1",
                lessons: {
                  create: {
                    title: "Bai 1",
                  },
                },
              },
            },
          },
        },
      },
      include: {
        terms: {
          include: {
            chapters: {
              include: {
                lessons: true,
              },
            },
          },
        },
      },
    });

    const lessonId = course.terms[0].chapters[0].lessons[0].id;
    const bank = await db.bankAccount.create({
      data: {
        tenantId: tenant.id,
        bankBin: "970436",
        bankShortName: "VCB",
        accountNumber: "1234567890",
        accountHolder: "CO GIAO TEST",
      },
    });

    const classGroup = await db.classGroup.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        name: "12A1",
        joinCode: "TEST12A1",
        fixedBankAccountId: bank.id,
      },
    });

    const enrollment = await db.enrollment.create({
      data: {
        userId: teacher.id,
        classGroupId: classGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    const invoice = await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: teacher.id,
        classGroupId: classGroup.id,
        bankAccountId: bank.id,
        transferCode: "HP 100001",
        amount: 500000,
      },
    });

    const exam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        lessonId,
        title: "De Kiem Tra 15p",
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/test.pdf`,
        questionsSchemaJson: { part1: [] },
        answerKeyJson: { part1: {} },
      },
    });

    const gatedExam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        lessonId,
        title: "De Dat Chuan Moi Xem Dap An",
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/gated.pdf`,
        solutionRevealRule: SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS,
        passScore: 8.0,
        questionsSchemaJson: { part1: [{ questionNumber: 1, maxScore: 10 }] },
        answerKeyJson: { part1: { "1": "A" } },
      },
    });
    expect(gatedExam.passScore).toBe(8.0);
    expect(gatedExam.solutionRevealRule).toBe(
      SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS
    );

    const honor = await db.honorEntry.create({
      data: {
        tenantId: tenant.id,
        examId: exam.id,
        studentName: "Nguyen Van A",
        achievement: "Thủ khoa",
        scoreLabel: "10.0",
      },
    });

    const attempt = await db.examAttempt.create({
      data: {
        examId: exam.id,
        userId: teacher.id,
        classGroupId: classGroup.id,
      },
    });

    const now = new Date("2026-12-01T10:00:00Z");
    const attemptWithAnswersTs = await db.examAttempt.create({
      data: {
        examId: exam.id,
        userId: teacher.id,
        classGroupId: classGroup.id,
        answersUpdatedAt: now,
      },
    });

    expect(enrollment.status).toBe(EnrollmentStatus.ACTIVE);
    expect(invoice.tenantId).toBe(tenant.id);
    expect(honor.tenantId).toBe(tenant.id);
    expect(attempt.status).toBe(AttemptStatus.IN_PROGRESS);
    expect(attempt.answersUpdatedAt).toBeNull();
    expect(attemptWithAnswersTs.answersUpdatedAt).toEqual(now);
  });
});
