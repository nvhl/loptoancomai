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

describe("Prisma schema & PostgreSQL database", () => {
  const createdUserIds: string[] = [];

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
      createdUserIds.length = 0;
    }
  });

  it("exposes all required domain enums with expected values", () => {
    expect(Object.values(UserRole)).toEqual(["TEACHER", "ASSISTANT", "STUDENT"]);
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

  it("enforces unique phone constraint and default fields on User", async () => {
    const phone = "0901234567";
    const user = await db.user.create({
      data: {
        phone,
        fullName: "Nguyen Van Test",
      },
    });
    createdUserIds.push(user.id);

    expect(user.id).toBeTruthy();
    expect(user.role).toBe(UserRole.STUDENT);
    expect(user.mustChangePassword).toBe(false);
    expect(user.isActive).toBe(true);

    await expect(
      db.user.create({
        data: {
          phone,
          fullName: "Duplicate Phone",
        },
      })
    ).rejects.toThrow();
  });

  it("supports curriculum, class group, enrollment, exam, attempt, and billing relations", async () => {
    const teacher = await db.user.create({
      data: {
        phone: "0912345678",
        fullName: "Co Giao Test",
        role: UserRole.TEACHER,
      },
    });
    createdUserIds.push(teacher.id);

    const course = await db.course.create({
      data: {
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

    try {
      const lessonId = course.terms[0].chapters[0].lessons[0].id;
      const bank = await db.bankAccount.create({
        data: {
          bankBin: "970436",
          bankShortName: "VCB",
          accountNumber: "1234567890",
          accountHolder: "CO GIAO TEST",
        },
      });

      const classGroup = await db.classGroup.create({
        data: {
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

      const exam = await db.exam.create({
        data: {
          courseId: course.id,
          lessonId,
          title: "De Kiem Tra 15p",
          examPdfKey: "exams/test.pdf",
          questionsSchemaJson: { part1: [] },
          answerKeyJson: { part1: {} },
        },
      });

      const attempt = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: teacher.id,
          classGroupId: classGroup.id,
        },
      });

      expect(enrollment.status).toBe(EnrollmentStatus.ACTIVE);
      expect(attempt.status).toBe(AttemptStatus.IN_PROGRESS);

      await db.examAttempt.delete({ where: { id: attempt.id } });
      await db.exam.delete({ where: { id: exam.id } });
      await db.classGroup.delete({ where: { id: classGroup.id } });
      await db.bankAccount.delete({ where: { id: bank.id } });
    } finally {
      await db.course.delete({ where: { id: course.id } });
    }
  });
});
