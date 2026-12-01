import { afterEach, describe, expect, it } from "vitest";
import { AttemptStatus, UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import {
  BrandingAccessError,
  BrandingNotFoundError,
  BrandingValidationError,
} from "@/modules/branding/domain-errors";
import {
  maskStudentName,
  sanitizePlainText,
  validateGoogleMapEmbedUrl,
  validatePrimaryHexColor,
  validateSafeHttpsUrl,
} from "@/modules/branding/sanitize";
import {
  createHonorEntry,
  deleteHonorEntry,
  getPublicTenantHomepageData,
  getPublicTenantSchedulePageData,
  getTeacherBrandingConfig,
  updateHonorEntry,
  updateTeacherBrandingConfig,
  validateBrandingR2Key,
} from "@/modules/branding/service";
import { consumePublicRateLimit } from "@/modules/security/rate-limit";

describe("branding/sanitize + security/rate-limit", () => {
  it("masks Vietnamese student names properly for minor privacy", () => {
    expect(maskStudentName("Nguyễn Văn Anh")).toBe("Nguyễn V. A.");
    expect(maskStudentName("Trần Bình")).toBe("Trần B.");
    expect(maskStudentName("Đỗ Minh Khôi Nguyên")).toBe("Đỗ M. K. N.");
    expect(maskStudentName("An")).toBe("A.");
    expect(maskStudentName("   ")).toBe("Học sinh");
  });

  it("strips HTML tags and unsafe protocols to prevent XSS", () => {
    expect(
      sanitizePlainText("<script>alert(1)</script>Xin chào <b>em</b>", 100)
    ).toBe("alert(1)Xin chào em");

    expect(() =>
      validateSafeHttpsUrl("javascript:alert(1)", "Liên kết")
    ).toThrow(BrandingValidationError);
    expect(() =>
      validateSafeHttpsUrl("http://example.com", "Liên kết")
    ).toThrow(BrandingValidationError);
    expect(
      validateSafeHttpsUrl("https://facebook.com/loptoancomai", "Facebook")
    ).toBe("https://facebook.com/loptoancomai");
  });

  it("validates Google Maps embed URLs and safely extracts src from iframe snippets", () => {
    const valid =
      "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3724.1234";
    expect(validateGoogleMapEmbedUrl(valid)).toBe(valid);
    expect(
      validateGoogleMapEmbedUrl(
        `<iframe src="${valid}" width="600" height="450"></iframe>`
      )
    ).toBe(valid);

    expect(() =>
      validateGoogleMapEmbedUrl("https://evil.example.com/maps/embed?pb=123")
    ).toThrow(BrandingValidationError);
    expect(() =>
      validateGoogleMapEmbedUrl("javascript:alert(1)")
    ).toThrow(BrandingValidationError);
  });

  it("validates primary hex color strictly", () => {
    expect(validatePrimaryHexColor("#1D4ED8")).toBe("#1D4ED8");
    expect(() => validatePrimaryHexColor("red")).toThrow(BrandingValidationError);
    expect(() => validatePrimaryHexColor("#123")).toThrow(BrandingValidationError);
  });

  it("enforces PostgreSQL-backed public rate limits without Redis", async () => {
    const scope = `test-rl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const tenantId = "tenant-rl-test";
    const now = new Date("2026-12-01T10:00:00Z");

    const r1 = await consumePublicRateLimit(db, {
      scope,
      tenantId,
      identifier: "1.2.3.4",
      limit: 2,
      windowSeconds: 60,
      now,
    });
    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(1);

    const r2 = await consumePublicRateLimit(db, {
      scope,
      tenantId,
      identifier: "1.2.3.4",
      limit: 2,
      windowSeconds: 60,
      now,
    });
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);

    const r3 = await consumePublicRateLimit(db, {
      scope,
      tenantId,
      identifier: "1.2.3.4",
      limit: 2,
      windowSeconds: 60,
      now,
    });
    expect(r3.allowed).toBe(false);
    expect(r3.remaining).toBe(0);

    // Next window resets counter
    const rNextWindow = await consumePublicRateLimit(db, {
      scope,
      tenantId,
      identifier: "1.2.3.4",
      limit: 2,
      windowSeconds: 60,
      now: new Date("2026-12-01T10:01:05Z"),
    });
    expect(rNextWindow.allowed).toBe(true);
    expect(rNextWindow.remaining).toBe(1);
  });
});

describe("branding/service (PGlite integration: homepage, privacy masking, tenant isolation)", () => {
  const createdTenantIds: string[] = [];

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function seedTenant(prefix: string) {
    const slug = uniqueSlug(prefix);
    const tenant = await db.tenant.create({
      data: { slug, name: `Lớp Toán ${prefix}`, isActive: true },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  afterEach(async () => {
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  it("masks honor roll student names by default and supports teacher opt-in & per-row override", async () => {
    const tenant = await seedTenant("privacy");

    const h1 = await createHonorEntry(db, {
      tenantId: tenant.id,
      studentName: "Nguyễn Văn An",
      classLabel: "9A1",
      achievement: "Thủ khoa Toán",
      scoreLabel: "9.75/10",
    });

    const h2 = await createHonorEntry(db, {
      tenantId: tenant.id,
      studentName: "Trần Thị Bình",
      classLabel: "9A2",
      achievement: "Giải Nhất Quận",
      scoreLabel: "9.5/10",
      showFullName: true,
    });

    const hidden = await createHonorEntry(db, {
      tenantId: tenant.id,
      studentName: "Lê Minh Châu",
      achievement: "Ẩn tạm",
      scoreLabel: "9.0/10",
      isPublished: false,
    });

    const pubDefault = await getPublicTenantHomepageData(db, tenant.id);
    expect(pubDefault.honorRoll).toHaveLength(2);
    const r1 = pubDefault.honorRoll.find((h) => h.id === h1.id);
    const r2 = pubDefault.honorRoll.find((h) => h.id === h2.id);
    expect(r1?.displayName).toBe("Nguyễn V. A.");
    expect(r2?.displayName).toBe("Trần Thị Bình");
    expect(pubDefault.honorRoll.find((h) => h.id === hidden.id)).toBeUndefined();

    // Teacher enables global full name
    await updateTeacherBrandingConfig(db, {
      tenantId: tenant.id,
      honorShowFullName: true,
    });

    const pubRevealed = await getPublicTenantHomepageData(db, tenant.id);
    expect(pubRevealed.honorRoll.find((h) => h.id === h1.id)?.displayName).toBe(
      "Nguyễn Văn An"
    );

    // Per-row hide & delete
    await updateHonorEntry(db, {
      tenantId: tenant.id,
      honorId: h1.id,
      isPublished: false,
    });
    const afterHide = await getPublicTenantHomepageData(db, tenant.id);
    expect(afterHide.honorRoll.find((h) => h.id === h1.id)).toBeUndefined();

    await deleteHonorEntry(db, { tenantId: tenant.id, honorId: h2.id });
    const cfg = await getTeacherBrandingConfig(db, tenant.id);
    expect(cfg.honors.find((h) => h.id === h2.id)).toBeUndefined();
  });

  it("auto-populates Top N honor roll from chosen published exams with masked names & enrolling classes", async () => {
    const tenant = await seedTenant("auto-honor");

    const course = await db.course.create({
      data: {
        tenantId: tenant.id,
        slug: uniqueSlug("toan-9"),
        title: "Toán 9 Ôn thi vào 10",
        gradeLevel: "Lớp 9",
        isPublished: true,
      },
    });
    const classOpen = await db.classGroup.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        name: "9A1 Nâng cao",
        joinCode: uniqueSlug("j1").slice(0, 12),
        scheduleText: "Thứ 2 & Thứ 5 · 17:30–19:30",
        isEnrolling: true,
      },
    });
    await db.classGroup.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        name: "9A2 Đã đủ sĩ số",
        joinCode: uniqueSlug("j2").slice(0, 12),
        isEnrolling: false,
      },
    });

    const exam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        title: "Đề thi thử số 1",
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/trial-1.pdf`,
        durationMinutes: 90,
        totalMaxScore: 10,
        isPublished: true,
        isPublicTrial: true,
        questionsSchemaJson: { part1: [{ number: 1 }], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
      },
    });

    const st1 = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        phone: "0911111111",
        fullName: "Phạm Quốc Dũng",
      },
    });
    const st2 = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        phone: "0922222222",
        fullName: "Vũ Hoàng Nam",
      },
    });

    await db.examAttempt.create({
      data: {
        examId: exam.id,
        userId: st1.id,
        classGroupId: classOpen.id,
        status: AttemptStatus.GRADED,
        totalScore: 9.5,
        submittedAt: new Date("2026-11-01T10:00:00Z"),
      },
    });
    await db.examAttempt.create({
      data: {
        examId: exam.id,
        userId: st2.id,
        classGroupId: classOpen.id,
        status: AttemptStatus.GRADED,
        totalScore: 8.75,
        submittedAt: new Date("2026-11-01T10:05:00Z"),
      },
    });

    await updateTeacherBrandingConfig(db, {
      tenantId: tenant.id,
      brandName: "Lớp Toán Cô Mai 9",
      teacherName: "Cô Mai",
      primaryColor: "#047857",
      kpiItems: [{ value: "10+", label: "Năm giảng dạy" }],
      honorRollConfig: { examIds: [exam.id], topN: 1 },
      enrollingClassGroupIds: [classOpen.id],
    });

    const pub = await getPublicTenantHomepageData(db, tenant.id);
    expect(pub.branding.brandName).toBe("Lớp Toán Cô Mai 9");
    expect(pub.branding.kpiItems).toHaveLength(1);
    expect(pub.enrollingClasses).toHaveLength(1);
    expect(pub.enrollingClasses[0].scheduleText).toBe("Thứ 2 & Thứ 5 · 17:30–19:30");
    expect(pub.trialExams).toHaveLength(1);
    expect(pub.trialExams[0].questionCount).toBe(1);

    // Top 1 only, masked name
    expect(pub.honorRoll).toHaveLength(1);
    expect(pub.honorRoll[0].source).toBe("EXAM_TOP");
    expect(pub.honorRoll[0].displayName).toBe("Phạm Q. D.");
    expect(pub.honorRoll[0].scoreLabel).toBe("9.5/10");
  });

  it("blocks cross-tenant R2 keys and cross-tenant honor mutations", async () => {
    const tenantA = await seedTenant("isoA");
    const tenantB = await seedTenant("isoB");

    const honorA = await createHonorEntry(db, {
      tenantId: tenantA.id,
      studentName: "Học sinh A",
      achievement: "Top 1",
      scoreLabel: "10/10",
    });

    // Tenant B cannot reference Tenant A's branding R2 key
    expect(() =>
      validateBrandingR2Key(
        tenantB.id,
        `tenants/${tenantA.id}/branding/2026/12/avatar.webp`
      )
    ).toThrow(BrandingAccessError);

    await expect(
      updateTeacherBrandingConfig(db, {
        tenantId: tenantB.id,
        logoKey: `tenants/${tenantA.id}/branding/2026/12/logo.webp`,
      })
    ).rejects.toThrow(BrandingAccessError);

    // Tenant B cannot edit or delete Tenant A's honor entry
    await expect(
      updateHonorEntry(db, {
        tenantId: tenantB.id,
        honorId: honorA.id,
        isPublished: false,
      })
    ).rejects.toThrow(BrandingNotFoundError);

    await expect(
      deleteHonorEntry(db, {
        tenantId: tenantB.id,
        honorId: honorA.id,
      })
    ).rejects.toThrow(BrandingNotFoundError);

    // Tenant B public homepage never contains Tenant A's honor
    const pubB = await getPublicTenantHomepageData(db, tenantB.id);
    expect(pubB.honorRoll).toHaveLength(0);
  });

  it("persists addressText, scheduleTitle, scheduleSubtitle and scopes getPublicTenantSchedulePageData by tenant", async () => {
    const tenantA = await seedTenant("schedA");
    const tenantB = await seedTenant("schedB");

    const courseA = await db.course.create({
      data: {
        tenantId: tenantA.id,
        slug: uniqueSlug("toan-7"),
        title: "Toán 7 Cơ bản",
        gradeLevel: "Lớp 7",
        isPublished: true,
      },
    });
    await db.classGroup.create({
      data: {
        tenantId: tenantA.id,
        courseId: courseA.id,
        name: "7A",
        joinCode: uniqueSlug("c7a").slice(0, 12),
        scheduleText: "Thứ 2 · 18:00 | Thứ 5 · 18:00",
        isEnrolling: false,
      },
    });
    await db.classGroup.create({
      data: {
        tenantId: tenantA.id,
        courseId: courseA.id,
        name: "7B (chưa xếp lịch)",
        joinCode: uniqueSlug("c7b").slice(0, 12),
        scheduleText: null,
        isEnrolling: false,
      },
    });

    const courseB = await db.course.create({
      data: {
        tenantId: tenantB.id,
        slug: uniqueSlug("toan-b"),
        title: "Toán 9 B",
        gradeLevel: "Lớp 9",
        isPublished: true,
      },
    });
    await db.classGroup.create({
      data: {
        tenantId: tenantB.id,
        courseId: courseB.id,
        name: "9B",
        joinCode: uniqueSlug("c9b").slice(0, 12),
        scheduleText: "Thứ 3 · 19:00 | Thứ 6 · 19:00",
        isEnrolling: true,
      },
    });

    const saved = await updateTeacherBrandingConfig(db, {
      tenantId: tenantA.id,
      addressText: "277/26 Nguyễn Hoàng, KP. Thiên Bình, Đồng Nai",
      scheduleTitle: "Lịch học năm học 2026–2027",
      scheduleSubtitle: "Mỗi lớp 2 buổi một tuần cố định.",
    });

    expect(saved.setting.addressText).toBe(
      "277/26 Nguyễn Hoàng, KP. Thiên Bình, Đồng Nai"
    );
    expect(saved.setting.scheduleTitle).toBe("Lịch học năm học 2026–2027");
    expect(saved.setting.scheduleSubtitle).toBe(
      "Mỗi lớp 2 buổi một tuần cố định."
    );

    const homepage = await getPublicTenantHomepageData(db, tenantA.id);
    expect(homepage.branding.addressText).toBe(
      "277/26 Nguyễn Hoàng, KP. Thiên Bình, Đồng Nai"
    );
    expect(homepage.branding.scheduleTitle).toBe("Lịch học năm học 2026–2027");
    expect(homepage.scheduledClasses.map((c) => c.name)).toEqual(["7A"]);

    const schedulePage = await getPublicTenantSchedulePageData(db, tenantA.id);
    expect(schedulePage.tenant.id).toBe(tenantA.id);
    expect(schedulePage.branding.addressText).toBe(
      "277/26 Nguyễn Hoàng, KP. Thiên Bình, Đồng Nai"
    );
    expect(schedulePage.classes).toHaveLength(1);
    expect(schedulePage.classes[0]?.name).toBe("7A");
  });
});
