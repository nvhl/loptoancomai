import { afterEach, describe, expect, it, vi } from "vitest";
import { AttemptStatus, UserRole } from "@prisma/client";
import { PATCH as adminBrandingPatch } from "@/app/api/admin/branding/route";
import { PATCH as adminHonorPatch } from "@/app/api/admin/branding/honors/[honorId]/route";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { createSession } from "@/modules/auth/session";
import * as r2Module from "@/modules/storage/r2";
import {
  BrandingAccessError,
  BrandingNotFoundError,
  BrandingValidationError,
} from "@/modules/branding/domain-errors";
import {
  getAccessibleForegroundColor,
  getHexContrastRatio,
  maskStudentName,
  sanitizePlainText,
  validateGoogleMapEmbedUrl,
  validatePrimaryHexColor,
  validateSafeHttpsUrl,
} from "@/modules/branding/sanitize";
import {
  cleanupOrphanedBrandingAssetKey,
  createHonorEntry,
  deleteHonorEntry,
  getPublicTenantHomepageData,
  getPublicTenantSchedulePageData,
  getTeacherBrandingConfig,
  normalizeActivityGallery,
  normalizeFreeResources,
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

  it("validates primary hex color strictly including WCAG >= 4.5:1 contrast", () => {
    for (const swatch of [
      "#1D4ED8",
      "#0F766E",
      "#047857",
      "#B45309",
      "#9F1239",
      "#4338CA",
    ]) {
      expect(validatePrimaryHexColor(swatch)).toBe(swatch);
      expect(getHexContrastRatio(swatch, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
      expect(getAccessibleForegroundColor(swatch)).toBe("#FFFFFF");
    }
    expect(() => validatePrimaryHexColor("red")).toThrow(BrandingValidationError);
    expect(() => validatePrimaryHexColor("#123")).toThrow(BrandingValidationError);
    expect(() => validatePrimaryHexColor("#FFFFFF")).toThrow(
      BrandingValidationError
    );
    expect(() => validatePrimaryHexColor("#FFFF00")).toThrow(
      BrandingValidationError
    );
    expect(() => validatePrimaryHexColor("#FBBF24")).toThrow(
      BrandingValidationError
    );
    expect(getAccessibleForegroundColor("#FFFFFF")).toBe("#18181B");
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
    // [C-3] Non-enrolling class with scheduleText must mask joinCode to null
    expect(homepage.scheduledClasses[0]?.isEnrolling).toBe(false);
    expect(homepage.scheduledClasses[0]?.joinCode).toBeNull();

    const schedulePage = await getPublicTenantSchedulePageData(db, tenantA.id);
    expect(schedulePage.tenant.id).toBe(tenantA.id);
    expect(schedulePage.branding.addressText).toBe(
      "277/26 Nguyễn Hoàng, KP. Thiên Bình, Đồng Nai"
    );
    expect(schedulePage.classes).toHaveLength(1);
    expect(schedulePage.classes[0]?.name).toBe("7A");
    expect(schedulePage.classes[0]?.joinCode).toBeNull();

    // Enrolling class on Tenant B keeps non-null joinCode
    const homepageB = await getPublicTenantHomepageData(db, tenantB.id);
    expect(homepageB.scheduledClasses[0]?.isEnrolling).toBe(true);
    expect(homepageB.scheduledClasses[0]?.joinCode).toBeTruthy();

    const schedulePageB = await getPublicTenantSchedulePageData(db, tenantB.id);
    expect(schedulePageB.classes[0]?.isEnrolling).toBe(true);
    expect(schedulePageB.classes[0]?.joinCode).toBeTruthy();
  });

  it("cleanupOrphanedBrandingAssetKey and updateTeacherBrandingConfig protect DB-referenced R2 keys and delete unreferenced orphans", async () => {
    const tenantA = await seedTenant("r2-clean-a");
    const tenantB = await seedTenant("r2-clean-b");
    const deleteSpy = vi
      .spyOn(r2Module, "deleteObjectFromR2BestEffort")
      .mockResolvedValue(undefined);

    try {
      const sharedKey = `tenants/${tenantA.id}/branding/2026/12/shared.png`;
      const orphanKey = `tenants/${tenantA.id}/branding/2026/12/orphan.png`;
      const galleryKey = `tenants/${tenantA.id}/branding/2026/12/gal.png`;

      await updateTeacherBrandingConfig(db, {
        tenantId: tenantA.id,
        logoKey: sharedKey,
        teacherAvatarKey: sharedKey,
        activityGallery: [
          {
            id: "g1",
            imageKey: galleryKey,
            caption: "Lớp học",
            publishedAt: new Date().toISOString(),
          },
        ],
      });

      // Referenced in DB -> cleanupOrphanedBrandingAssetKey returns deleted: false
      expect(
        await cleanupOrphanedBrandingAssetKey(db, {
          tenantId: tenantA.id,
          assetKey: sharedKey,
        })
      ).toEqual({ deleted: false });
      expect(
        await cleanupOrphanedBrandingAssetKey(db, {
          tenantId: tenantA.id,
          assetKey: galleryKey,
        })
      ).toEqual({ deleted: false });
      expect(deleteSpy).not.toHaveBeenCalled();

      // Clear only logoKey while teacherAvatarKey still uses sharedKey -> MUST NOT delete sharedKey
      await updateTeacherBrandingConfig(db, {
        tenantId: tenantA.id,
        logoKey: null,
      });
      expect(deleteSpy).not.toHaveBeenCalled();

      // Now clear teacherAvatarKey too -> sharedKey is no longer referenced anywhere -> deleted from R2
      await updateTeacherBrandingConfig(db, {
        tenantId: tenantA.id,
        teacherAvatarKey: null,
      });
      expect(deleteSpy).toHaveBeenCalledWith(tenantA.id, sharedKey);

      // Unreferenced orphan key deletes cleanly
      expect(
        await cleanupOrphanedBrandingAssetKey(db, {
          tenantId: tenantA.id,
          assetKey: orphanKey,
        })
      ).toEqual({ deleted: true });
      expect(deleteSpy).toHaveBeenCalledWith(tenantA.id, orphanKey);

      // Cross-tenant key rejected
      await expect(
        cleanupOrphanedBrandingAssetKey(db, {
          tenantId: tenantB.id,
          assetKey: orphanKey,
        })
      ).rejects.toThrow(BrandingAccessError);

      // normalizeFreeResources rejects incomplete "https://"
      expect(() =>
        normalizeFreeResources([{ id: "r1", gradeLevel: "Lớp 9", title: "Đề 1", url: "https://" }])
      ).toThrow(BrandingValidationError);
    } finally {
      deleteSpy.mockRestore();
    }
  });

  it("rejects calendar rollover and invalid publishedAt dates in normalizeActivityGallery, updateTeacherBrandingConfig, and PATCH /api/admin/branding", async () => {
    const tenant = await seedTenant("gal-dates");
    const galleryKey = `tenants/${tenant.id}/branding/2026/12/gal-date.png`;

    const savedEnv = {
      APP_URL: process.env.APP_URL,
      BASE_DOMAIN: process.env.BASE_DOMAIN,
      SESSION_SECRET: process.env.SESSION_SECRET,
    };
    process.env.APP_URL = "https://webchambai.vn";
    process.env.BASE_DOMAIN = "webchambai.vn";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-at-least-32-chars-long";

    try {
      const teacher = await db.user.create({
        data: {
          tenantId: tenant.id,
          role: UserRole.TEACHER,
          phone: `09${String(Math.floor(10000000 + Math.random() * 89999999))}`,
          fullName: "Giáo viên test",
          isActive: true,
        },
      });
      const session = await createSession(db, {
        userId: teacher.id,
        tenantId: tenant.id,
        role: UserRole.TEACHER,
      });
      const cookieHeader = `${getTenantSessionCookieName(tenant.slug)}=${session.rawToken}`;

      for (const badDate of [
        "2026-02-30",
        "2026-02-30T16:59:59.999Z",
        "2026-04-31",
        "not-a-date",
        "",
      ]) {
        expect(() =>
          normalizeActivityGallery(tenant.id, [
            {
              id: "g1",
              imageKey: galleryKey,
              caption: "Hoạt động",
              publishedAt: badDate,
            },
          ])
        ).toThrow(BrandingValidationError);

        await expect(
          updateTeacherBrandingConfig(db, {
            tenantId: tenant.id,
            activityGallery: [
              {
                id: "g1",
                imageKey: galleryKey,
                caption: "Hoạt động",
                publishedAt: badDate,
              },
            ],
          })
        ).rejects.toThrow(BrandingValidationError);

        const req = new Request(
          `https://${tenant.slug}.webchambai.vn/api/admin/branding`,
          {
            method: "PATCH",
            headers: {
              host: `${tenant.slug}.webchambai.vn`,
              cookie: cookieHeader,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              activityGallery: [
                {
                  id: "g1",
                  imageKey: galleryKey,
                  caption: "Hoạt động",
                  publishedAt: badDate,
                },
              ],
            }),
          }
        );
        const res = await adminBrandingPatch(req);
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: "VALIDATION_ERROR" });
      }
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("excludes unpublished exams from honor roll (even with closeAt: null) and cleans up replaced HonorEntry avatarKey via service & PATCH route", async () => {
    const tenant = await seedTenant("honor-avatar-unpub");
    const deleteSpy = vi
      .spyOn(r2Module, "deleteObjectFromR2BestEffort")
      .mockResolvedValue(undefined);

    const savedEnv = {
      APP_URL: process.env.APP_URL,
      BASE_DOMAIN: process.env.BASE_DOMAIN,
      SESSION_SECRET: process.env.SESSION_SECRET,
    };
    process.env.APP_URL = "https://webchambai.vn";
    process.env.BASE_DOMAIN = "webchambai.vn";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-at-least-32-chars-long";

    try {
      const student = await db.user.create({
        data: {
          tenantId: tenant.id,
          role: UserRole.STUDENT,
          phone: "0912345888",
          fullName: "Nguyễn Minh Tuấn",
        },
      });
      const publishedExam = await db.exam.create({
        data: {
          tenantId: tenant.id,
          title: "Đề Công Khai",
          examPdfKey: `tenants/${tenant.id}/exams/2026/12/pub.pdf`,
          durationMinutes: 45,
          totalMaxScore: 10,
          isPublished: true,
          closeAt: null,
          questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
          answerKeyJson: { part1: {}, part2: {}, part3: {} },
        },
      });
      const unpublishedExam = await db.exam.create({
        data: {
          tenantId: tenant.id,
          title: "Đề Nháp",
          examPdfKey: `tenants/${tenant.id}/exams/2026/12/unpub.pdf`,
          durationMinutes: 45,
          totalMaxScore: 10,
          isPublished: false,
          closeAt: null,
          questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
          answerKeyJson: { part1: {}, part2: {}, part3: {} },
        },
      });

      await db.examAttempt.createMany({
        data: [
          {
            examId: publishedExam.id,
            userId: student.id,
            status: AttemptStatus.GRADED,
            totalScore: 9.5,
            submittedAt: new Date("2026-12-01T10:00:00Z"),
          },
          {
            examId: unpublishedExam.id,
            userId: student.id,
            status: AttemptStatus.GRADED,
            totalScore: 10,
            submittedAt: new Date("2026-12-01T10:05:00Z"),
          },
        ],
      });

      // Simulate stale honorRollConfigJson containing an unpublished examId alongside a published one
      await db.siteSetting.create({
        data: {
          tenantId: tenant.id,
          brandName: "Lớp Test",
          teacherName: "GV Test",
          honorRollConfigJson: {
            examIds: [publishedExam.id, unpublishedExam.id],
            topN: 3,
          },
        },
      });

      const pub = await getPublicTenantHomepageData(db, tenant.id);
      expect(pub.honorRoll).toHaveLength(1);
      expect(pub.honorRoll[0]?.achievement).toContain("Đề Công Khai");

      // updateHonorEntry avatarKey replacement + unreferenced R2 cleanup
      const avatar1 = `tenants/${tenant.id}/branding/2026/12/h-av1.png`;
      const avatar2 = `tenants/${tenant.id}/branding/2026/12/h-av2.png`;
      const honor = await createHonorEntry(db, {
        tenantId: tenant.id,
        studentName: "Trần B",
        achievement: "Giải Nhất",
        scoreLabel: "10/10",
        avatarKey: avatar1,
      });

      const updatedViaService = await updateHonorEntry(db, {
        tenantId: tenant.id,
        honorId: honor.id,
        avatarKey: avatar2,
      });
      expect(updatedViaService.avatarKey).toBe(avatar2);
      expect(deleteSpy).toHaveBeenCalledWith(tenant.id, avatar1);

      // PATCH /api/admin/branding/honors/[honorId] clears avatarKey & cleans up avatar2
      const teacher = await db.user.create({
        data: {
          tenantId: tenant.id,
          role: UserRole.TEACHER,
          phone: "0912345889",
          fullName: "Giáo viên Honor",
          isActive: true,
        },
      });
      const session = await createSession(db, {
        userId: teacher.id,
        tenantId: tenant.id,
        role: UserRole.TEACHER,
      });
      const cookieHeader = `${getTenantSessionCookieName(tenant.slug)}=${session.rawToken}`;

      const patchRes = await adminHonorPatch(
        new Request(
          `https://${tenant.slug}.webchambai.vn/api/admin/branding/honors/${honor.id}`,
          {
            method: "PATCH",
            headers: {
              host: `${tenant.slug}.webchambai.vn`,
              cookie: cookieHeader,
              "content-type": "application/json",
            },
            body: JSON.stringify({ avatarKey: null }),
          }
        ),
        { params: Promise.resolve({ honorId: honor.id }) }
      );
      expect(patchRes.status).toBe(200);
      const patchJson = (await patchRes.json()) as {
        honor: { avatarKey: string | null };
      };
      expect(patchJson.honor.avatarKey).toBeNull();
      expect(deleteSpy).toHaveBeenCalledWith(tenant.id, avatar2);
    } finally {
      deleteSpy.mockRestore();
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
