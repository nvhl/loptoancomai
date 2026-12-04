import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttemptStatus, BillingMode, EnrollmentStatus, ExamMode, UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import * as r2Module from "@/modules/storage/r2";
import {
  CourseAccessError,
  CourseNotFoundError,
  CourseValidationError,
} from "@/modules/courses/errors";
import { createClassGroup, createCourse, getTeacherCourseDetail } from "@/modules/courses/service";
import {
  buildYoutubeEmbedUrl,
  extractYoutubeVideoId,
} from "@/modules/courses/youtube";
import {
  addLessonDocument,
  addLessonVideo,
  cleanupOrphanedLessonDocumentKey,
  createChapter,
  createLesson,
  createTerm,
  deleteChapter,
  deleteLesson,
  deleteLessonDocument,
  deleteLessonVideo,
  deleteTerm,
  getAuthorizedLessonDocumentUrl,
  getStudentCourseCurriculum,
  reorderCurriculumItems,
  updateChapter,
  updateLesson,
  updateLessonDocument,
  updateLessonVideo,
  updateTerm,
} from "@/modules/courses/curriculum";

async function expectCourseError(
  promise: Promise<unknown>,
  ErrorClass: new (...args: never[]) => CourseAccessError | CourseNotFoundError | CourseValidationError,
  expectedStatus: number
) {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ErrorClass);
  expect((caught as { status: number }).status).toBe(expectedStatus);
}

describe("courses YouTube validation, curriculum tree CRUD & R2 access guard", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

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

  async function createTenant(prefix = "tenant") {
    const slug = uniqueSlug(prefix);
    const tenant = await db.tenant.create({
      data: {
        slug,
        name: `Workspace ${slug}`,
        isActive: true,
      },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  async function createUser(input: {
    tenantId: string;
    role?: UserRole;
    fullName?: string;
    isActive?: boolean;
  }) {
    const randomDigits = String(Math.floor(10000000 + Math.random() * 89999999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role ?? UserRole.STUDENT,
        phone: `09${randomDigits}`,
        fullName: input.fullName ?? "Học sinh kiểm thử",
        isActive: input.isActive ?? true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function seedCourseTree(tenantId: string, options?: { isPublished?: boolean }) {
    const { course, defaultClassGroup } = await createCourse(db, {
      tenantId,
      title: "Toán 12 Nâng cao",
      isPublished: options?.isPublished ?? true,
    });
    const term = await createTerm(db, {
      tenantId,
      courseId: course.id,
      title: "Học kỳ 1",
      sortOrder: 0,
      isPublished: true,
    });
    const chapter = await createChapter(db, {
      tenantId,
      termId: term.id,
      title: "Chương 1: Hàm số",
      sortOrder: 0,
      isPublished: true,
      unlockLocked: false,
    });
    const lesson = await createLesson(db, {
      tenantId,
      chapterId: chapter.id,
      title: "Bài 1: Cực trị hàm số",
      contentNote: "Đọc kỹ trang 12–15 trước khi làm đề.",
      isPublished: true,
      sortOrder: 0,
    });

    return { course, defaultClassGroup, term, chapter, lesson };
  }

  beforeEach(() => {
    setTestR2Env();
  });

  afterEach(async () => {
    restoreTestEnv();

    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  describe("YouTube URL extraction & safe nocookie embed generation (Review Focus #4)", () => {
    it("extracts 11-char IDs from watch?v=, youtu.be/, embed/, shorts/ and mobile/music/nocookie hosts", () => {
      const validUrls = [
        {
          url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          id: "dQw4w9WgXcQ",
        },
        {
          url: "https://youtube.com/watch?v=dQw4w9WgXcQ&si=abc123&t=30s&list=PL999",
          id: "dQw4w9WgXcQ",
        },
        {
          url: "http://m.youtube.com/watch?app=desktop&v=abc_123-XYZ",
          id: "abc_123-XYZ",
        },
        {
          url: "https://music.youtube.com/watch?v=M7lc1UVf-VE&feature=shared",
          id: "M7lc1UVf-VE",
        },
        {
          url: "  https://youtu.be/dQw4w9WgXcQ?si=shareToken&t=45  ",
          id: "dQw4w9WgXcQ",
        },
        {
          url: "https://www.youtu.be/abc_123-XYZ",
          id: "abc_123-XYZ",
        },
        {
          url: "https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0",
          id: "dQw4w9WgXcQ",
        },
        {
          url: "https://youtube-nocookie.com/embed/dQw4w9WgXcQ",
          id: "dQw4w9WgXcQ",
        },
        {
          url: "https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?autoplay=0",
          id: "M7lc1UVf-VE",
        },
        {
          url: "https://www.youtube.com/shorts/abc_123-XYZ?feature=share",
          id: "abc_123-XYZ",
        },
        {
          url: "https://youtu.be/dQw4w9WgXcQ/",
          id: "dQw4w9WgXcQ",
        },
        {
          url: "https://www.youtube.com/shorts/abc_123-XYZ/",
          id: "abc_123-XYZ",
        },
      ];

      for (const sample of validUrls) {
        expect(extractYoutubeVideoId(sample.url)).toBe(sample.id);
        expect(buildYoutubeEmbedUrl(sample.url)).toBe(
          `https://www.youtube-nocookie.com/embed/${sample.id}?rel=0`
        );
      }

      expect(buildYoutubeEmbedUrl("dQw4w9WgXcQ")).toBe(
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
      );
    });

    it("rejects XSS schemes, lookalike domains, malformed IDs, and unsupported paths with CourseValidationError (400)", () => {
      const invalidInputs = [
        "",
        "   ",
        "not-a-url",
        "javascript:alert(1)",
        "JAVASCRIPT:alert(document.cookie)",
        "data:text/html,<script>alert(1)</script>",
        "vbscript:msgbox(1)",
        "file:///etc/passwd",
        "https://evil-youtube.com/watch?v=dQw4w9WgXcQ",
        "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
        "https://notyoutu.be/dQw4w9WgXcQ",
        "https://vimeo.com/123456789",
        "https://www.youtube.com/watch?v=short",
        "https://www.youtube.com/watch?v=toolong123456",
        "https://www.youtube.com/watch?v=bad!char$12",
        "https://www.youtube.com/watch",
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=another1234",
        "https://youtu.be/",
        "https://youtu.be/dQw4w9WgXcQ/extra",
        "https://youtu.be//dQw4w9WgXcQ",
        "https://www.youtube.com/embed//dQw4w9WgXcQ",
        "https://www.youtube.com/channel/UC12345678901",
        "https://evil.com@youtube.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com/watch?v=dQw4\nw9WgXcQ",
        "https://www.youtube.com/watch?v=dQw4\tw9WgXcQ",
      ];

      for (const bad of invalidInputs) {
        let caughtExtract: unknown;
        try {
          extractYoutubeVideoId(bad);
        } catch (error) {
          caughtExtract = error;
        }
        expect(caughtExtract).toBeInstanceOf(CourseValidationError);
        expect((caughtExtract as CourseValidationError).status).toBe(400);

        let caughtEmbed: unknown;
        try {
          buildYoutubeEmbedUrl(bad);
        } catch (error) {
          caughtEmbed = error;
        }
        expect(caughtEmbed).toBeInstanceOf(CourseValidationError);
        expect((caughtEmbed as CourseValidationError).status).toBe(400);
      }

      expect(() => buildYoutubeEmbedUrl("short")).toThrow(CourseValidationError);
      expect(() => buildYoutubeEmbedUrl("dQw4w9WgXcQ!")).toThrow(CourseValidationError);
    });
  });

  describe("Teacher curriculum CRUD & cross-tenant IDOR protection (Review Focus #3)", () => {
    it("creates, updates, reorders, and deletes Term -> Chapter -> Lesson -> Document/Video within tenantId", async () => {
      const tenant = await createTenant("teacher-crud");
      const { course } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Vật lý 12",
        isPublished: true,
      });

      const term = await createTerm(db, {
        tenantId: tenant.id,
        courseId: course.id,
        title: "Học kỳ 1",
        sortOrder: 1,
        isPublished: true,
      });
      expect(term.title).toBe("Học kỳ 1");

      const updatedTerm = await updateTerm(db, {
        tenantId: tenant.id,
        termId: term.id,
        title: "Học kỳ I — Dao động cơ",
        sortOrder: 0,
        isPublished: false,
      });
      expect(updatedTerm.title).toBe("Học kỳ I — Dao động cơ");
      expect(updatedTerm.sortOrder).toBe(0);
      expect(updatedTerm.isPublished).toBe(false);

      const chapter = await createChapter(db, {
        tenantId: tenant.id,
        termId: term.id,
        title: "Chương 1",
        unlockLocked: true,
        isFreePreview: true,
        isPublished: true,
        sortOrder: 2,
      });
      expect(chapter.unlockLocked).toBe(true);
      expect(chapter.isFreePreview).toBe(true);

      const updatedChapter = await updateChapter(db, {
        tenantId: tenant.id,
        chapterId: chapter.id,
        unlockLocked: false,
        title: "Chương 1: Dao động điều hòa",
      });
      expect(updatedChapter.unlockLocked).toBe(false);
      expect(updatedChapter.title).toBe("Chương 1: Dao động điều hòa");

      const lesson = await createLesson(db, {
        tenantId: tenant.id,
        chapterId: chapter.id,
        title: "Bài 1",
        contentNote: "  Ghi chú quan trọng  ",
        isFreePreview: true,
        sortOrder: 1,
      });
      expect(lesson.title).toBe("Bài 1");
      expect(lesson.contentNote).toBe("Ghi chú quan trọng");

      const updatedLesson = await updateLesson(db, {
        tenantId: tenant.id,
        lessonId: lesson.id,
        contentNote: null,
        isFreePreview: false,
      });
      expect(updatedLesson.contentNote).toBeNull();
      expect(updatedLesson.isFreePreview).toBe(false);

      const r2Key = `tenants/${tenant.id}/lessons/2026/11/550e8400-e29b-41d4-a716-446655440000.pdf`;
      const doc = await addLessonDocument(db, {
        tenantId: tenant.id,
        lessonId: lesson.id,
        title: "Phiếu bài tập số 1",
        r2Key,
        allowDownload: false,
        sortOrder: 0,
      });
      expect(doc.r2Key).toBe(r2Key);
      expect(doc.allowDownload).toBe(false);

      const video = await addLessonVideo(db, {
        tenantId: tenant.id,
        lessonId: lesson.id,
        title: "Video chữa bài",
        youtubeUrl: "https://youtu.be/dQw4w9WgXcQ?si=xyz&t=12",
        sortOrder: 0,
      });
      expect(video.embedUrl).toBe(
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
      );
      expect(video.youtubeUrl).toBe(
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
      );

      const detailBeforeDelete = await getTeacherCourseDetail(db, {
        tenantId: tenant.id,
        courseId: course.id,
      });
      expect(detailBeforeDelete.terms).toHaveLength(1);
      expect(detailBeforeDelete.terms[0].chapters[0].lessons[0].documents).toHaveLength(1);
      expect(detailBeforeDelete.terms[0].chapters[0].lessons[0].videos).toHaveLength(1);

      await deleteLessonDocument(db, { tenantId: tenant.id, documentId: doc.id });
      await deleteLessonVideo(db, { tenantId: tenant.id, videoId: video.id });
      await deleteLesson(db, { tenantId: tenant.id, lessonId: lesson.id });
      await deleteChapter(db, { tenantId: tenant.id, chapterId: chapter.id });
      await deleteTerm(db, { tenantId: tenant.id, termId: term.id });

      const detailAfterDelete = await getTeacherCourseDetail(db, {
        tenantId: tenant.id,
        courseId: course.id,
      });
      expect(detailAfterDelete.terms).toHaveLength(0);
    });

    it("rejects invalid R2 keys (400) and cross-tenant R2 keys (403) in addLessonDocument", async () => {
      const tenantA = await createTenant("r2-a");
      const tenantB = await createTenant("r2-b");
      const treeA = await seedCourseTree(tenantA.id);

      // Cross-tenant R2 keys & prefix collision -> 403 CourseAccessError
      await expectCourseError(
        addLessonDocument(db, {
          tenantId: tenantA.id,
          lessonId: treeA.lesson.id,
          title: "Tài liệu chéo tenant",
          r2Key: `tenants/${tenantB.id}/lessons/2026/11/doc.pdf`,
        }),
        CourseAccessError,
        403
      );

      await expectCourseError(
        addLessonDocument(db, {
          tenantId: tenantA.id,
          lessonId: treeA.lesson.id,
          title: "Prefix collision",
          r2Key: `tenants/${tenantA.id}2/lessons/2026/11/doc.pdf`,
        }),
        CourseAccessError,
        403
      );

      // Malformed / traversal / wrong-folder keys -> 400 CourseValidationError
      const badKeys = [
        "",
        "   ",
        `tenants/${tenantA.id}/lessons/`,
        `tenants/${tenantA.id}/exams/2026/11/doc.pdf`,
        "lessons/2026/11/doc.pdf",
        `tenants/${tenantA.id}/lessons/../exams/doc.pdf`,
        `tenants/${tenantA.id}/lessons/doc with spaces.pdf`,
        `tenants\\${tenantA.id}\\lessons\\doc.pdf`,
        `tenants/${tenantA.id}/lessons/doc.pdf\0`,
      ];

      for (const badKey of badKeys) {
        await expectCourseError(
          addLessonDocument(db, {
            tenantId: tenantA.id,
            lessonId: treeA.lesson.id,
            title: "Tài liệu lỗi",
            r2Key: badKey,
          }),
          CourseValidationError,
          400
        );
      }
    });

    it("blocks Tenant B from creating, updating, or deleting Tenant A's Term/Chapter/Lesson/Document/Video (404)", async () => {
      const tenantA = await createTenant("idor-a");
      const tenantB = await createTenant("idor-b");
      const treeA = await seedCourseTree(tenantA.id);

      const docA = await addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: treeA.lesson.id,
        title: "Đề luyện tập A",
        r2Key: `tenants/${tenantA.id}/lessons/2026/11/a.pdf`,
      });
      const videoA = await addLessonVideo(db, {
        tenantId: tenantA.id,
        lessonId: treeA.lesson.id,
        title: "Video bài giảng A",
        youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      });

      await expectCourseError(
        createTerm(db, {
          tenantId: tenantB.id,
          courseId: treeA.course.id,
          title: "Term xâm nhập",
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        updateTerm(db, {
          tenantId: tenantB.id,
          termId: treeA.term.id,
          title: "Đổi tên trái phép",
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        deleteTerm(db, { tenantId: tenantB.id, termId: treeA.term.id }),
        CourseNotFoundError,
        404
      );

      await expectCourseError(
        createChapter(db, {
          tenantId: tenantB.id,
          termId: treeA.term.id,
          title: "Chapter xâm nhập",
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        updateChapter(db, {
          tenantId: tenantB.id,
          chapterId: treeA.chapter.id,
          unlockLocked: true,
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        deleteChapter(db, { tenantId: tenantB.id, chapterId: treeA.chapter.id }),
        CourseNotFoundError,
        404
      );

      await expectCourseError(
        createLesson(db, {
          tenantId: tenantB.id,
          chapterId: treeA.chapter.id,
          title: "Lesson xâm nhập",
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        updateLesson(db, {
          tenantId: tenantB.id,
          lessonId: treeA.lesson.id,
          title: "Sửa bài trái phép",
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        deleteLesson(db, { tenantId: tenantB.id, lessonId: treeA.lesson.id }),
        CourseNotFoundError,
        404
      );

      await expectCourseError(
        addLessonDocument(db, {
          tenantId: tenantB.id,
          lessonId: treeA.lesson.id,
          title: "Chèn tài liệu",
          r2Key: `tenants/${tenantB.id}/lessons/2026/11/b.pdf`,
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        deleteLessonDocument(db, { tenantId: tenantB.id, documentId: docA.id }),
        CourseNotFoundError,
        404
      );

      await expectCourseError(
        addLessonVideo(db, {
          tenantId: tenantB.id,
          lessonId: treeA.lesson.id,
          title: "Chèn video",
          youtubeUrl: "https://youtu.be/M7lc1UVf-VE",
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        deleteLessonVideo(db, { tenantId: tenantB.id, videoId: videoA.id }),
        CourseNotFoundError,
        404
      );

      // Verify Tenant A's tree remained intact
      const detailA = await getTeacherCourseDetail(db, {
        tenantId: tenantA.id,
        courseId: treeA.course.id,
      });
      expect(detailA.terms).toHaveLength(1);
      expect(detailA.terms[0].title).toBe("Học kỳ 1");
      expect(detailA.terms[0].chapters[0].unlockLocked).toBe(false);
      expect(detailA.terms[0].chapters[0].lessons[0].documents).toHaveLength(1);
      expect(detailA.terms[0].chapters[0].lessons[0].videos).toHaveLength(1);
    });

    it("validates titles and sortOrder on Term/Chapter/Lesson CRUD", async () => {
      const tenant = await createTenant("val");
      const tree = await seedCourseTree(tenant.id);

      await expectCourseError(
        createTerm(db, {
          tenantId: tenant.id,
          courseId: tree.course.id,
          title: "   ",
        }),
        CourseValidationError,
        400
      );
      await expectCourseError(
        createChapter(db, {
          tenantId: tenant.id,
          termId: tree.term.id,
          title: "A".repeat(201),
        }),
        CourseValidationError,
        400
      );
      await expectCourseError(
        createLesson(db, {
          tenantId: tenant.id,
          chapterId: tree.chapter.id,
          title: "Bài hợp lệ",
          sortOrder: -1,
        }),
        CourseValidationError,
        400
      );
      await expectCourseError(
        updateTerm(db, {
          tenantId: tenant.id,
          termId: tree.term.id,
          sortOrder: 1.5,
        }),
        CourseValidationError,
        400
      );
      await expectCourseError(
        updateTerm(db, {
          tenantId: tenant.id,
          termId: tree.term.id,
          sortOrder: 2_147_483_648,
        }),
        CourseValidationError,
        400
      );
      await expectCourseError(
        addLessonVideo(db, {
          tenantId: tenant.id,
          lessonId: tree.lesson.id,
          title: "Video độc hại",
          youtubeUrl: "javascript:alert(1)",
        }),
        CourseValidationError,
        400
      );

      // No-op update returns unchanged record for owner and 404 for cross-tenant
      const otherTenant = await createTenant("noop-other");
      const unchangedTerm = await updateTerm(db, {
        tenantId: tenant.id,
        termId: tree.term.id,
      });
      expect(unchangedTerm.title).toBe(tree.term.title);
      await expectCourseError(
        updateTerm(db, { tenantId: otherTenant.id, termId: tree.term.id }),
        CourseNotFoundError,
        404
      );
    });
  });

  describe("Student curriculum read & access gates", () => {
    it("returns published sorted tree without raw r2Key and masks locked chapter content", async () => {
      const tenant = await createTenant("student-tree");
      const student = await createUser({ tenantId: tenant.id, role: UserRole.STUDENT });
      const { course, defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Hóa học 12",
        isPublished: true,
      });

      await db.enrollment.create({
        data: {
          userId: student.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      const term2 = await createTerm(db, {
        tenantId: tenant.id,
        courseId: course.id,
        title: "Học kỳ 2",
        sortOrder: 2,
        isPublished: true,
      });
      const term1 = await createTerm(db, {
        tenantId: tenant.id,
        courseId: course.id,
        title: "Học kỳ 1",
        sortOrder: 1,
        isPublished: true,
      });
      await createTerm(db, {
        tenantId: tenant.id,
        courseId: course.id,
        title: "Học kỳ nháp",
        sortOrder: 0,
        isPublished: false,
      });

      // Open chapter with 2 lessons + 1 draft lesson
      const openChapter = await createChapter(db, {
        tenantId: tenant.id,
        termId: term1.id,
        title: "Chương 1: Este - Lipit",
        sortOrder: 1,
        isPublished: true,
        unlockLocked: false,
      });
      await createChapter(db, {
        tenantId: tenant.id,
        termId: term1.id,
        title: "Chương ẩn",
        sortOrder: 0,
        isPublished: false,
      });

      const lesson2 = await createLesson(db, {
        tenantId: tenant.id,
        chapterId: openChapter.id,
        title: "Bài 2: Lipit",
        contentNote: "Ghi chú bài 2",
        sortOrder: 2,
        isPublished: true,
      });
      const lesson1 = await createLesson(db, {
        tenantId: tenant.id,
        chapterId: openChapter.id,
        title: "Bài 1: Este",
        contentNote: "Ghi chú bài 1",
        sortOrder: 1,
        isPublished: true,
      });
      // Tie-breaker lesson sharing sortOrder=2 with later createdAt -> must appear after lesson2
      const lesson2b = await createLesson(db, {
        tenantId: tenant.id,
        chapterId: openChapter.id,
        title: "Bài 2B: Luyện tập Lipit",
        contentNote: "Ghi chú bài 2B",
        sortOrder: 2,
        isPublished: true,
      });
      await db.lesson.update({
        where: { id: lesson2b.id },
        data: { createdAt: new Date(lesson2.createdAt.getTime() + 10_000) },
      });
      await createLesson(db, {
        tenantId: tenant.id,
        chapterId: openChapter.id,
        title: "Bài nháp",
        sortOrder: 0,
        isPublished: false,
      });

      await addLessonDocument(db, {
        tenantId: tenant.id,
        lessonId: lesson1.id,
        title: "Tài liệu B",
        r2Key: `tenants/${tenant.id}/lessons/2026/11/doc-b.pdf`,
        allowDownload: true,
        sortOrder: 2,
      });
      await addLessonDocument(db, {
        tenantId: tenant.id,
        lessonId: lesson1.id,
        title: "Tài liệu A",
        r2Key: `tenants/${tenant.id}/lessons/2026/11/doc-a.pdf`,
        allowDownload: false,
        sortOrder: 1,
      });

      await addLessonVideo(db, {
        tenantId: tenant.id,
        lessonId: lesson1.id,
        title: "Video 2",
        youtubeUrl: "https://youtu.be/M7lc1UVf-VE",
        sortOrder: 2,
      });
      await addLessonVideo(db, {
        tenantId: tenant.id,
        lessonId: lesson1.id,
        title: "Video 1",
        youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        sortOrder: 1,
      });

      // Locked chapter: should expose lesson title only, masking note/docs/videos
      const lockedChapter = await createChapter(db, {
        tenantId: tenant.id,
        termId: term2.id,
        title: "Chương khóa",
        sortOrder: 0,
        isPublished: true,
        unlockLocked: true,
      });
      const lockedLesson = await createLesson(db, {
        tenantId: tenant.id,
        chapterId: lockedChapter.id,
        title: "Bài đang khóa",
        contentNote: "Bí mật chưa mở",
        isPublished: true,
      });
      await addLessonDocument(db, {
        tenantId: tenant.id,
        lessonId: lockedLesson.id,
        title: "Đề thi bí mật",
        r2Key: `tenants/${tenant.id}/lessons/2026/11/secret.pdf`,
      });
      await addLessonVideo(db, {
        tenantId: tenant.id,
        lessonId: lockedLesson.id,
        title: "Video bí mật",
        youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
      });

      const curriculum = await getStudentCourseCurriculum(db, {
        tenantId: tenant.id,
        userId: student.id,
        classGroupId: defaultClassGroup.id,
      });

      expect(curriculum.terms.map((t) => t.title)).toEqual(["Học kỳ 1", "Học kỳ 2"]);
      expect(curriculum.terms[0].chapters.map((c) => c.title)).toEqual([
        "Chương 1: Este - Lipit",
      ]);
      expect(curriculum.terms[0].chapters[0].isLocked).toBe(false);
      expect(curriculum.terms[0].chapters[0].lessons.map((l) => l.id)).toEqual([
        lesson1.id,
        lesson2.id,
        lesson2b.id,
      ]);

      const returnedLesson1 = curriculum.terms[0].chapters[0].lessons[0];
      expect(returnedLesson1.documents.map((d) => d.title)).toEqual([
        "Tài liệu A",
        "Tài liệu B",
      ]);
      expect("r2Key" in returnedLesson1.documents[0]).toBe(false);
      expect(returnedLesson1.documents[0].allowDownload).toBe(false);
      expect(returnedLesson1.videos.map((v) => v.title)).toEqual([
        "Video 1",
        "Video 2",
      ]);
      expect(returnedLesson1.videos[0].embedUrl).toBe(
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
      );

      // Locked chapter asserts
      const returnedLockedChapter = curriculum.terms[1].chapters[0];
      expect(returnedLockedChapter.isLocked).toBe(true);
      expect(returnedLockedChapter.lessons).toHaveLength(1);
      expect(returnedLockedChapter.lessons[0].title).toBe("Bài đang khóa");
      expect(returnedLockedChapter.lessons[0].contentNote).toBeNull();
      expect(returnedLockedChapter.lessons[0].documents).toEqual([]);
      expect(returnedLockedChapter.lessons[0].videos).toEqual([]);
    });

    it("blocks student curriculum access for PENDING/SUSPENDED/unenrolled/inactive class/unpublished course/cross-tenant", async () => {
      const tenantA = await createTenant("gate-a");
      const tenantB = await createTenant("gate-b");
      const studentA = await createUser({ tenantId: tenantA.id, role: UserRole.STUDENT });
      const inactiveStudent = await createUser({
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        isActive: false,
      });

      const publishedTree = await seedCourseTree(tenantA.id, { isPublished: true });
      const unpublishedTree = await seedCourseTree(tenantA.id, { isPublished: false });

      // Cross-tenant classGroup -> 404
      await expectCourseError(
        getStudentCourseCurriculum(db, {
          tenantId: tenantB.id,
          userId: studentA.id,
          classGroupId: publishedTree.defaultClassGroup.id,
        }),
        CourseNotFoundError,
        404
      );

      // Not enrolled -> 403
      await expectCourseError(
        getStudentCourseCurriculum(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          classGroupId: publishedTree.defaultClassGroup.id,
        }),
        CourseAccessError,
        403
      );

      // PENDING -> 403
      const enrollment = await db.enrollment.create({
        data: {
          userId: studentA.id,
          classGroupId: publishedTree.defaultClassGroup.id,
          status: EnrollmentStatus.PENDING,
        },
      });
      await expectCourseError(
        getStudentCourseCurriculum(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          classGroupId: publishedTree.defaultClassGroup.id,
        }),
        CourseAccessError,
        403
      );

      // SUSPENDED -> 403
      await db.enrollment.update({
        where: { id: enrollment.id },
        data: { status: EnrollmentStatus.SUSPENDED },
      });
      await expectCourseError(
        getStudentCourseCurriculum(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          classGroupId: publishedTree.defaultClassGroup.id,
        }),
        CourseAccessError,
        403
      );

      // Inactive user even with ACTIVE enrollment -> 403
      await db.enrollment.create({
        data: {
          userId: inactiveStudent.id,
          classGroupId: publishedTree.defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });
      await expectCourseError(
        getStudentCourseCurriculum(db, {
          tenantId: tenantA.id,
          userId: inactiveStudent.id,
          classGroupId: publishedTree.defaultClassGroup.id,
        }),
        CourseAccessError,
        403
      );

      // Unpublished course with ACTIVE enrollment -> 403
      await db.enrollment.create({
        data: {
          userId: studentA.id,
          classGroupId: unpublishedTree.defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });
      await expectCourseError(
        getStudentCourseCurriculum(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          classGroupId: unpublishedTree.defaultClassGroup.id,
        }),
        CourseAccessError,
        403
      );

      // Inactive ClassGroup with ACTIVE enrollment -> 403
      await db.enrollment.update({
        where: { id: enrollment.id },
        data: { status: EnrollmentStatus.ACTIVE },
      });
      await db.classGroup.update({
        where: { id: publishedTree.defaultClassGroup.id },
        data: { isActive: false },
      });
      await expectCourseError(
        getStudentCourseCurriculum(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          classGroupId: publishedTree.defaultClassGroup.id,
        }),
        CourseAccessError,
        403
      );
    });
  });

  describe("getAuthorizedLessonDocumentUrl (real R2 presign & access control)", () => {
    it("issues real presigned URLs for TEACHER (even unpublished/locked) and authorized ACTIVE STUDENT", async () => {
      const tenant = await createTenant("doc-url");
      const student = await createUser({ tenantId: tenant.id, role: UserRole.STUDENT });
      const { course, defaultClassGroup, chapter, lesson } = await seedCourseTree(
        tenant.id,
        { isPublished: true }
      );
      const classB = await createClassGroup(db, {
        tenantId: tenant.id,
        courseId: course.id,
        name: "Ca tối",
      });

      const doc = await addLessonDocument(db, {
        tenantId: tenant.id,
        lessonId: lesson.id,
        title: "Tài liệu chuyên đề 1",
        r2Key: `tenants/${tenant.id}/lessons/2026/11/chuyen-de-1.pdf`,
        allowDownload: false,
      });

      // Student suspended in defaultClassGroup, ACTIVE in classB -> still allowed!
      await db.enrollment.create({
        data: {
          userId: student.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.SUSPENDED,
        },
      });
      await db.enrollment.create({
        data: {
          userId: student.id,
          classGroupId: classB.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      const studentResult = await getAuthorizedLessonDocumentUrl(db, {
        tenantId: tenant.id,
        userId: student.id,
        role: UserRole.STUDENT,
        documentId: doc.id,
      });
      expect(studentResult.title).toBe("Tài liệu chuyên đề 1");
      expect(studentResult.allowDownload).toBe(false);
      expect(studentResult.url).toMatch(
        /^https:\/\/webchambai-private\.test-account-id\.r2\.cloudflarestorage\.com\//
      );
      expect(studentResult.url).toContain("X-Amz-Signature=");
      expect(studentResult.url).toContain("X-Amz-Expires=7200");
      expect(studentResult.url).toContain(
        `tenants/${tenant.id}/lessons/2026/11/chuyen-de-1.pdf`
      );

      // Lock chapter -> STUDENT blocked, TEACHER (even synthetic userId) still allowed
      await updateChapter(db, {
        tenantId: tenant.id,
        chapterId: chapter.id,
        unlockLocked: true,
      });

      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenant.id,
          userId: student.id,
          role: UserRole.STUDENT,
          documentId: doc.id,
        }),
        CourseAccessError,
        403
      );

      const teacherResult = await getAuthorizedLessonDocumentUrl(db, {
        tenantId: tenant.id,
        userId: "synthetic-teacher-id",
        role: UserRole.TEACHER,
        documentId: doc.id,
      });
      expect(teacherResult.url).toContain("X-Amz-Signature=");
      expect(teacherResult.title).toBe("Tài liệu chuyên đề 1");
    });

    it("blocks unauthorized roles, unpublished hierarchy, inactive/non-ACTIVE enrollments, and cross-tenant requests", async () => {
      const tenantA = await createTenant("doc-guard-a");
      const tenantB = await createTenant("doc-guard-b");
      const studentA = await createUser({ tenantId: tenantA.id, role: UserRole.STUDENT });
      const studentB = await createUser({ tenantId: tenantB.id, role: UserRole.STUDENT });
      const treeA = await seedCourseTree(tenantA.id, { isPublished: true });
      const otherCourseA = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Khóa học khác",
        isPublished: true,
      });

      const docA = await addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: treeA.lesson.id,
        title: "Đề ôn tập",
        r2Key: `tenants/${tenantA.id}/lessons/2026/11/de-on-tap.pdf`,
      });

      // Other roles -> 403
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: "assistant-1",
          role: UserRole.ASSISTANT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: "super-1",
          role: UserRole.SUPER_ADMIN,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );

      // Cross-tenant teacher/student requesting with tenantB -> 404
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantB.id,
          userId: "teacher-b",
          role: UserRole.TEACHER,
          documentId: docA.id,
        }),
        CourseNotFoundError,
        404
      );
      // Cross-tenant student passing tenantA -> 403 (studentB belongs to tenantB)
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: studentB.id,
          role: UserRole.STUDENT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );

      // Student enrolled ACTIVE only in a DIFFERENT course of tenantA -> 403
      await db.enrollment.create({
        data: {
          userId: studentA.id,
          classGroupId: otherCourseA.defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          role: UserRole.STUDENT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );

      // PENDING enrollment in treeA -> 403
      const enrollment = await db.enrollment.create({
        data: {
          userId: studentA.id,
          classGroupId: treeA.defaultClassGroup.id,
          status: EnrollmentStatus.PENDING,
        },
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          role: UserRole.STUDENT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );

      // Promote to ACTIVE, then test every unpublished gate
      await db.enrollment.update({
        where: { id: enrollment.id },
        data: { status: EnrollmentStatus.ACTIVE },
      });

      // Inactive classGroup -> 403
      await db.classGroup.update({
        where: { id: treeA.defaultClassGroup.id },
        data: { isActive: false },
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          role: UserRole.STUDENT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );
      await db.classGroup.update({
        where: { id: treeA.defaultClassGroup.id },
        data: { isActive: true },
      });

      // Unpublished Lesson -> 403
      await updateLesson(db, {
        tenantId: tenantA.id,
        lessonId: treeA.lesson.id,
        isPublished: false,
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          role: UserRole.STUDENT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );
      await updateLesson(db, {
        tenantId: tenantA.id,
        lessonId: treeA.lesson.id,
        isPublished: true,
      });

      // Unpublished Chapter -> 403
      await updateChapter(db, {
        tenantId: tenantA.id,
        chapterId: treeA.chapter.id,
        isPublished: false,
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          role: UserRole.STUDENT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );
      await updateChapter(db, {
        tenantId: tenantA.id,
        chapterId: treeA.chapter.id,
        isPublished: true,
      });

      // Unpublished Term -> 403
      await updateTerm(db, {
        tenantId: tenantA.id,
        termId: treeA.term.id,
        isPublished: false,
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          role: UserRole.STUDENT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );
      await updateTerm(db, {
        tenantId: tenantA.id,
        termId: treeA.term.id,
        isPublished: true,
      });

      // Unpublished Course -> 403
      await db.course.update({
        where: { id: treeA.course.id },
        data: { isPublished: false },
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          role: UserRole.STUDENT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );
      await db.course.update({
        where: { id: treeA.course.id },
        data: { isPublished: true },
      });

      // Inactive student with ACTIVE enrollment -> 403
      const inactiveStudentA = await createUser({
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        isActive: false,
      });
      await db.enrollment.create({
        data: {
          userId: inactiveStudentA.id,
          classGroupId: treeA.defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: inactiveStudentA.id,
          role: UserRole.STUDENT,
          documentId: docA.id,
        }),
        CourseAccessError,
        403
      );

      // Corrupted DB r2Key (exam folder or cross-tenant key) refused even for TEACHER
      const examFolderDoc = await db.lessonDocument.create({
        data: {
          lessonId: treeA.lesson.id,
          title: "Đề thi gắn nhầm",
          r2Key: `tenants/${tenantA.id}/exams/2026/11/exam-secret.pdf`,
        },
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: "teacher-a",
          role: UserRole.TEACHER,
          documentId: examFolderDoc.id,
        }),
        CourseValidationError,
        400
      );

      const crossTenantKeyDoc = await db.lessonDocument.create({
        data: {
          lessonId: treeA.lesson.id,
          title: "Key khác tenant",
          r2Key: `tenants/${tenantB.id}/lessons/2026/11/stolen.pdf`,
        },
      });
      await expectCourseError(
        getAuthorizedLessonDocumentUrl(db, {
          tenantId: tenantA.id,
          userId: "teacher-a",
          role: UserRole.TEACHER,
          documentId: crossTenantKeyDoc.id,
        }),
        CourseAccessError,
        403
      );
    });
  });

  describe("M3 cascade R2 cleanup, orphan rollback, metadata updates & sibling reorder", () => {
    it("cleans up unreferenced descendant LessonDocument R2 keys on deleteLesson/deleteChapter/deleteTerm and skips still-referenced keys", async () => {
      const deleteSpy = vi
        .spyOn(r2Module, "deleteObjectFromR2BestEffort")
        .mockResolvedValue(undefined);

      try {
        const tenant = await createTenant("cur-r2");
        const { course } = await createCourse(db, {
          tenantId: tenant.id,
          title: "Toán 12 R2",
        });

        const term1 = await createTerm(db, {
          tenantId: tenant.id,
          courseId: course.id,
          title: "HK1",
        });
        const term2 = await createTerm(db, {
          tenantId: tenant.id,
          courseId: course.id,
          title: "HK2",
        });

        const ch1 = await createChapter(db, {
          tenantId: tenant.id,
          termId: term1.id,
          title: "Chương 1",
        });
        const ch2 = await createChapter(db, {
          tenantId: tenant.id,
          termId: term2.id,
          title: "Chương 2",
        });

        const l1 = await createLesson(db, {
          tenantId: tenant.id,
          chapterId: ch1.id,
          title: "Bài 1",
        });
        const l2 = await createLesson(db, {
          tenantId: tenant.id,
          chapterId: ch1.id,
          title: "Bài 2",
        });
        const l3 = await createLesson(db, {
          tenantId: tenant.id,
          chapterId: ch2.id,
          title: "Bài 3",
        });

        const sharedKey = `tenants/${tenant.id}/lessons/2026/12/shared.pdf`;
        const k1 = `tenants/${tenant.id}/lessons/2026/12/l1.pdf`;
        const k2 = `tenants/${tenant.id}/lessons/2026/12/l2.pdf`;
        const k3 = `tenants/${tenant.id}/lessons/2026/12/l3.pdf`;

        await addLessonDocument(db, {
          tenantId: tenant.id,
          lessonId: l1.id,
          title: "L1",
          r2Key: k1,
        });
        await addLessonDocument(db, {
          tenantId: tenant.id,
          lessonId: l1.id,
          title: "Shared in L1",
          r2Key: sharedKey,
        });
        await addLessonDocument(db, {
          tenantId: tenant.id,
          lessonId: l2.id,
          title: "L2",
          r2Key: k2,
        });
        await addLessonDocument(db, {
          tenantId: tenant.id,
          lessonId: l3.id,
          title: "L3",
          r2Key: k3,
        });
        await addLessonDocument(db, {
          tenantId: tenant.id,
          lessonId: l3.id,
          title: "Shared in L3",
          r2Key: sharedKey,
        });

        // deleteLesson deletes k1, skips sharedKey (still used by l3)
        await deleteLesson(db, { tenantId: tenant.id, lessonId: l1.id });
        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).toHaveBeenCalledWith(tenant.id, k1);

        deleteSpy.mockClear();
        // deleteChapter cascades l2 and deletes k2
        await deleteChapter(db, { tenantId: tenant.id, chapterId: ch1.id });
        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).toHaveBeenCalledWith(tenant.id, k2);

        deleteSpy.mockClear();
        // deleteTerm cascades ch2/l3 and deletes both k3 and sharedKey (now unreferenced)
        await deleteTerm(db, { tenantId: tenant.id, termId: term2.id });
        expect(deleteSpy).toHaveBeenCalledTimes(2);
        expect(deleteSpy).toHaveBeenCalledWith(tenant.id, k3);
        expect(deleteSpy).toHaveBeenCalledWith(tenant.id, sharedKey);
      } finally {
        deleteSpy.mockRestore();
      }
    });

    it("cleans up unreferenced lesson R2 keys via cleanupOrphanedLessonDocumentKey and enforces DB/tenant guards", async () => {
      const deleteSpy = vi
        .spyOn(r2Module, "deleteObjectFromR2BestEffort")
        .mockResolvedValue(undefined);

      try {
        const tenantA = await createTenant("cur-orphan-a");
        const tenantB = await createTenant("cur-orphan-b");
        const treeA = await seedCourseTree(tenantA.id);

        const committedKey = `tenants/${tenantA.id}/lessons/2026/12/committed.pdf`;
        const orphanKey = `tenants/${tenantA.id}/lessons/2026/12/orphan.pdf`;
        await addLessonDocument(db, {
          tenantId: tenantA.id,
          lessonId: treeA.lesson.id,
          title: "Đã lưu",
          r2Key: committedKey,
        });

        // Committed key must NOT be deleted
        const committedRes = await cleanupOrphanedLessonDocumentKey(db, {
          tenantId: tenantA.id,
          lessonId: treeA.lesson.id,
          r2Key: committedKey,
        });
        expect(committedRes).toEqual({ deleted: false });
        expect(deleteSpy).not.toHaveBeenCalled();

        // Cross-tenant key -> 403
        await expectCourseError(
          cleanupOrphanedLessonDocumentKey(db, {
            tenantId: tenantA.id,
            lessonId: treeA.lesson.id,
            r2Key: `tenants/${tenantB.id}/lessons/2026/12/x.pdf`,
          }),
          CourseAccessError,
          403
        );

        // Non-lessons prefix -> 400
        await expectCourseError(
          cleanupOrphanedLessonDocumentKey(db, {
            tenantId: tenantA.id,
            lessonId: treeA.lesson.id,
            r2Key: `tenants/${tenantA.id}/exams/2026/12/x.pdf`,
          }),
          CourseValidationError,
          400
        );

        // Missing / cross-tenant lesson -> 404
        const treeB = await seedCourseTree(tenantB.id);
        await expectCourseError(
          cleanupOrphanedLessonDocumentKey(db, {
            tenantId: tenantA.id,
            lessonId: treeB.lesson.id,
            r2Key: orphanKey,
          }),
          CourseNotFoundError,
          404
        );

        // True orphan -> deleted: true + best-effort R2 delete
        const orphanRes = await cleanupOrphanedLessonDocumentKey(db, {
          tenantId: tenantA.id,
          lessonId: treeA.lesson.id,
          r2Key: orphanKey,
        });
        expect(orphanRes).toEqual({ deleted: true });
        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).toHaveBeenCalledWith(tenantA.id, orphanKey);
      } finally {
        deleteSpy.mockRestore();
      }
    });

    it("updates document/video metadata and atomically reorders sibling curriculum nodes across all 5 levels", async () => {
      const tenantA = await createTenant("cur-edit-a");
      const tenantB = await createTenant("cur-edit-b");
      const { course } = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Đại số 12",
      });

      const t1 = await createTerm(db, {
        tenantId: tenantA.id,
        courseId: course.id,
        title: "HK1",
        sortOrder: 0,
      });
      const t2 = await createTerm(db, {
        tenantId: tenantA.id,
        courseId: course.id,
        title: "HK2",
        sortOrder: 0,
      });

      await reorderCurriculumItems(db, {
        tenantId: tenantA.id,
        parentType: "TERM",
        parentId: course.id,
        orderedIds: [t2.id, t1.id],
      });

      const ch1 = await createChapter(db, {
        tenantId: tenantA.id,
        termId: t1.id,
        title: "C1",
      });
      const ch2 = await createChapter(db, {
        tenantId: tenantA.id,
        termId: t1.id,
        title: "C2",
      });
      await reorderCurriculumItems(db, {
        tenantId: tenantA.id,
        parentType: "CHAPTER",
        parentId: t1.id,
        orderedIds: [ch2.id, ch1.id],
      });

      const l1 = await createLesson(db, {
        tenantId: tenantA.id,
        chapterId: ch1.id,
        title: "L1",
      });
      const l2 = await createLesson(db, {
        tenantId: tenantA.id,
        chapterId: ch1.id,
        title: "L2",
      });
      await reorderCurriculumItems(db, {
        tenantId: tenantA.id,
        parentType: "LESSON",
        parentId: ch1.id,
        orderedIds: [l2.id, l1.id],
      });

      const d1 = await addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: l1.id,
        title: "Doc 1",
        r2Key: `tenants/${tenantA.id}/lessons/2026/12/d1.pdf`,
        allowDownload: true,
      });
      const d2 = await addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: l1.id,
        title: "Doc 2",
        r2Key: `tenants/${tenantA.id}/lessons/2026/12/d2.pdf`,
      });
      const updatedDoc = await updateLessonDocument(db, {
        tenantId: tenantA.id,
        documentId: d1.id,
        title: "Doc 1 (Sửa)",
        allowDownload: false,
      });
      expect(updatedDoc.title).toBe("Doc 1 (Sửa)");
      expect(updatedDoc.allowDownload).toBe(false);
      expect(updatedDoc.r2Key).toBe(d1.r2Key);

      await reorderCurriculumItems(db, {
        tenantId: tenantA.id,
        parentType: "DOCUMENT",
        parentId: l1.id,
        orderedIds: [d2.id, d1.id],
      });

      const v1 = await addLessonVideo(db, {
        tenantId: tenantA.id,
        lessonId: l1.id,
        title: "Vid 1",
        youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
      });
      const v2 = await addLessonVideo(db, {
        tenantId: tenantA.id,
        lessonId: l1.id,
        title: "Vid 2",
        youtubeUrl: "https://youtu.be/9bZkp7q19f0",
      });
      const updatedVid = await updateLessonVideo(db, {
        tenantId: tenantA.id,
        videoId: v1.id,
        title: "Vid 1 (Sửa)",
        youtubeUrl: "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
      });
      expect(updatedVid.title).toBe("Vid 1 (Sửa)");
      expect(updatedVid.embedUrl).toBe(
        "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0"
      );

      await expectCourseError(
        updateLessonVideo(db, {
          tenantId: tenantA.id,
          videoId: v1.id,
          youtubeUrl: "javascript:alert(1)",
        }),
        CourseValidationError,
        400
      );

      await reorderCurriculumItems(db, {
        tenantId: tenantA.id,
        parentType: "VIDEO",
        parentId: l1.id,
        orderedIds: [v2.id, v1.id],
      });

      const detail = await getTeacherCourseDetail(db, {
        tenantId: tenantA.id,
        courseId: course.id,
      });
      expect(detail.terms.map((t) => t.id)).toEqual([t2.id, t1.id]);
      const t1Detail = detail.terms.find((t) => t.id === t1.id)!;
      expect(t1Detail.chapters.map((c) => c.id)).toEqual([ch2.id, ch1.id]);
      const ch1Detail = t1Detail.chapters.find((c) => c.id === ch1.id)!;
      expect(ch1Detail.lessons.map((l) => l.id)).toEqual([l2.id, l1.id]);
      const l1Detail = ch1Detail.lessons.find((l) => l.id === l1.id)!;
      expect(l1Detail.documents.map((d) => d.id)).toEqual([d2.id, d1.id]);
      expect(l1Detail.videos.map((v) => v.id)).toEqual([v2.id, v1.id]);

      // Reject incomplete/duplicate IDs & cross-tenant access
      await expectCourseError(
        reorderCurriculumItems(db, {
          tenantId: tenantA.id,
          parentType: "TERM",
          parentId: course.id,
          orderedIds: [t1.id],
        }),
        CourseValidationError,
        400
      );
      await expectCourseError(
        reorderCurriculumItems(db, {
          tenantId: tenantA.id,
          parentType: "TERM",
          parentId: course.id,
          orderedIds: [t1.id, t1.id],
        }),
        CourseValidationError,
        400
      );
      await expectCourseError(
        reorderCurriculumItems(db, {
          tenantId: tenantB.id,
          parentType: "TERM",
          parentId: course.id,
          orderedIds: [t1.id, t2.id],
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        updateLessonDocument(db, {
          tenantId: tenantB.id,
          documentId: d1.id,
          title: "Hack",
        }),
        CourseNotFoundError,
        404
      );
      await expectCourseError(
        updateLessonVideo(db, {
          tenantId: tenantB.id,
          videoId: v1.id,
          title: "Hack",
        }),
        CourseNotFoundError,
        404
      );
    });

    it("keeps exams with an active open attempt visible and unlocked when lessonPaywallLocked is true", async () => {
      const tenant = await createTenant("cur-paywall-open");
      const student = await createUser({ tenantId: tenant.id, role: UserRole.STUDENT });
      const { course, defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Khóa học phí tháng",
        isPublished: true,
      });
      await db.classGroup.update({
        where: { id: defaultClassGroup.id },
        data: { billingMode: BillingMode.ONE_TIME, tuitionAmount: 500_000 },
      });
      await db.enrollment.create({
        data: {
          userId: student.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      const term = await createTerm(db, {
        tenantId: tenant.id,
        courseId: course.id,
        title: "HK1",
        isPublished: true,
      });
      const chapter = await createChapter(db, {
        tenantId: tenant.id,
        termId: term.id,
        title: "Chương 1",
        isPublished: true,
        isFreePreview: false,
      });
      const lesson = await createLesson(db, {
        tenantId: tenant.id,
        chapterId: chapter.id,
        title: "Bài 1",
        isPublished: true,
        isFreePreview: false,
      });

      const activeExam = await db.exam.create({
        data: {
          tenantId: tenant.id,
          courseId: course.id,
          lessonId: lesson.id,
          title: "Đề đang làm dở",
          mode: ExamMode.PRACTICE,
          examPdfKey: `tenants/${tenant.id}/exams/2026/12/active.pdf`,
          questionsSchemaJson: {
            part1: [{ questionNumber: 1, maxScore: 10 }],
            part2: [],
            part3: [],
            part4: [],
          },
          answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
          totalMaxScore: 10,
          isPublished: true,
        },
      });
      await db.exam.create({
        data: {
          tenantId: tenant.id,
          courseId: course.id,
          lessonId: lesson.id,
          title: "Đề chưa làm",
          mode: ExamMode.PRACTICE,
          examPdfKey: `tenants/${tenant.id}/exams/2026/12/unstarted.pdf`,
          questionsSchemaJson: {
            part1: [{ questionNumber: 1, maxScore: 10 }],
            part2: [],
            part3: [],
            part4: [],
          },
          answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
          totalMaxScore: 10,
          isPublished: true,
        },
      });

      await db.examAttempt.create({
        data: {
          examId: activeExam.id,
          userId: student.id,
          classGroupId: defaultClassGroup.id,
          status: AttemptStatus.IN_PROGRESS,
        },
      });

      const curriculum = await getStudentCourseCurriculum(db, {
        tenantId: tenant.id,
        userId: student.id,
        classGroupId: defaultClassGroup.id,
      });

      expect(curriculum.paywall.unlocked).toBe(false);
      const lessonExams = curriculum.terms[0]!.chapters[0]!.lessons[0]!.exams;
      expect(lessonExams.map((e) => e.id)).toEqual([activeExam.id]);
      expect(lessonExams[0]?.hasActiveAttempt).toBe(true);
      expect(lessonExams[0]?.paywallLocked).toBe(false);
    });
  });
});
