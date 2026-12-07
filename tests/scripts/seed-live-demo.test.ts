import { BillingMode, EnrollmentStatus, InvoiceStatus, UserRole } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { ensureStudentTuitionInvoices } from "@/modules/tuition/service";
import { seedQaWorld } from "../../e2e/helpers/qa-seed";
import { enrichLiveDemoWorld } from "../../scripts/seed-live-demo";

describe("scripts/seed-live-demo (CLEAN_DEMO_EXTRAS safety & demo cycle hygiene)", () => {
  it("preserves non-demo teacher courses, enrollments, and TuitionInvoices while cleaning extra orphan BillingCycles on demo classes", async () => {
    const seed = await seedQaWorld(db);
    const tenantAId = seed.tenantA.id;
    const ca1Id = seed.tenantA.classGroups.ca1.id;

    // 1. Simulate a real teacher-created course & class ("Lớp 9 Thực Tế") in Tenant A with a real student & PENDING_REVIEW invoice
    const realCourse = await db.course.create({
      data: {
        tenantId: tenantAId,
        title: "Lớp 9 Thực Tế Cô Mai",
        slug: `lop-9-real-${Date.now()}`,
        gradeLevel: "Lớp 9",
        isPublished: true,
      },
    });
    const realClass = await db.classGroup.create({
      data: {
        tenantId: tenantAId,
        courseId: realCourse.id,
        name: "T2:7h - T5:7h",
        joinCode: `L9R${Date.now().toString().slice(-4)}`,
        billingMode: BillingMode.MONTHLY,
        tuitionAmount: 500_000,
        isActive: true,
      },
    });
    const realStudent = await db.user.create({
      data: {
        tenantId: tenantAId,
        role: UserRole.STUDENT,
        phone: "0989100099",
        fullName: "Nguyễn Học Sinh Thật",
        isActive: true,
      },
    });
    await db.enrollment.create({
      data: {
        userId: realStudent.id,
        classGroupId: realClass.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });
    const realCycle = await db.billingCycle.create({
      data: {
        classGroupId: realClass.id,
        title: "Học phí Tháng 12/2026 Lớp 9",
        amount: 500_000,
        dueDate: new Date(Date.now() + 7 * 86_400_000),
        graceDays: 5,
        periodMonth: "2026-12",
      },
    });
    const realInvoice = await db.tuitionInvoice.create({
      data: {
        tenantId: tenantAId,
        userId: realStudent.id,
        classGroupId: realClass.id,
        billingCycleId: realCycle.id,
        transferCode: `HP REAL9${Date.now().toString().slice(-4)}`,
        amount: 500_000,
        status: InvoiceStatus.PENDING_REVIEW,
        receiptImageKey: `tenants/${tenantAId}/receipts/2026/12/real-l9.webp`,
      },
    });

    // 2. Simulate an extra test BillingCycle created manually on DEMO class ca1Id
    const extraDemoCycle = await db.billingCycle.create({
      data: {
        classGroupId: ca1Id,
        title: "Đợt thu nháp trùng tháng trên Ca 1 Demo",
        amount: 600_000,
        dueDate: new Date(Date.now() + 10 * 86_400_000),
        graceDays: 5,
        periodMonth: "2099-12",
      },
    });

    try {
      await enrichLiveDemoWorld(db, seed, true);

      // Real teacher class's invoice MUST remain untouched!
      const preservedRealInvoice = await db.tuitionInvoice.findUnique({
        where: { id: realInvoice.id },
      });
      expect(preservedRealInvoice).not.toBeNull();
      expect(preservedRealInvoice?.status).toBe(InvoiceStatus.PENDING_REVIEW);

      // Extra test BillingCycle on demo class ca1Id MUST be cleaned so hs1/hs5 do not get phantom invoices!
      const orphanDemoCycle = await db.billingCycle.findUnique({
        where: { id: extraDemoCycle.id },
      });
      expect(orphanDemoCycle).toBeNull();

      const ensureHs1 = await ensureStudentTuitionInvoices(db, {
        tenantId: tenantAId,
        userId: seed.tenantA.students.hs1.userId,
      });
      expect(ensureHs1.createdCount).toBe(0);
    } finally {
      await db.tuitionInvoice.deleteMany({ where: { classGroupId: realClass.id } });
      await db.billingCycle.deleteMany({
        where: { id: { in: [realCycle.id, extraDemoCycle.id] } },
      });
      await db.enrollment.deleteMany({ where: { classGroupId: realClass.id } });
      await db.classGroup.deleteMany({ where: { id: realClass.id } });
      await db.course.deleteMany({ where: { id: realCourse.id } });
      await db.user.deleteMany({ where: { id: realStudent.id } });
    }
  });
});
