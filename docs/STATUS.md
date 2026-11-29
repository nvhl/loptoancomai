# Project Status

- **Current Phase:** Phase 3: Tạo đề PDF, Regex đáp án và Bộ chấm điểm GDPT 2018 (`Completed`) → Sẵn sàng lập kế hoạch **Phase 4**
- **Status:** Phase 3 đã hoàn tất (`24/24` test files, `197/197` tests pass, `tsc` 0 errors, `next build --turbopack` exit 0); đã sẵn sàng lập Plan Phase 4
- **Last Updated:** 2026-11-29

## Lộ trình Tổng quan
- [x] **Phase 1:** Foundation, Core Schema, Auth (SĐT + Google OAuth, tối đa 2 thiết bị HS), R2 Presigned Storage, Seed và Protected Shells (`/admin`, `/student`)
- [x] **Phase 1.5:** Multi-Tenant Isolation (Custom Domain, Subdomain, `/t/[slug]`, `tenantId` trên User/Session/R2) và cổng `/super-admin`
- [x] **Phase 2:** Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Import Excel, Cây Học liệu (`Term -> Chapter -> Lesson`) và cổng học tập (`/admin/courses`, `/student`)
- [x] **Phase 3:** Tạo đề PDF, Regex đáp án, Bộ chấm điểm GDPT 2018, Ngưỡng đạt `ON_PASS_OR_MAX_ATTEMPTS` & Đề thi thử Freemium
- [ ] **Phase 4:** Phòng thi 2 khung, Đồng hồ 2 pha, Nút `±` Phần III, Thanh tiến độ dính đáy mobile, Chống gian lận & Chấm tự luận
- [ ] **Phase 5:** Học phí VietQR đa tài khoản và Khóa/Mở học liệu
- [ ] **Phase 5.5:** Điểm danh Lớp Offline (`ClassSession` / `AttendanceRecord`), Lịch học tuần & Quản lý Chuyên cần
- [ ] **Phase 6:** Thương hiệu Cô giáo (KPI, Lịch học, Bảng vàng che tên, Bảng tin, QR Zalo/Map), Đề thi thử Freemium, Tiến bộ HS, Phiếu điểm Zalo, Excel & Docker VPS

## Kết quả Kiểm thử hiện tại (Phase 3)
- `npm test`: **24/24 files, 197/197 tests passed** (PGlite socket PostgreSQL)
- `npx tsc --noEmit`: **0 errors**
- `npm run build`: **`next build --turbopack` exited 0** (`.next/standalone` generated; routes mới: `/admin/exams`, `/admin/exams/new`, `/admin/exams/[examId]`, `/api/admin/exams`, `/api/admin/exams/[examId]`, `/api/admin/exams/[examId]/overrides`, `/api/admin/exams/[examId]/assets`, `/api/student/exams/[examId]/access`)

## Key Module Exports (Phase 3)
- `src/modules/exams/domain-errors.ts` & `src/modules/exams/errors.ts`: `ExamError`, `ExamNotFoundError`, `ExamAccessError`, `ExamValidationError`, `examErrorResponse`
- `src/modules/exams/schema.ts`: `MAX_SHORT_ANSWER_LENGTH`, `MAX_QUESTION_NUMBER`, `MAX_QUESTION_SCORE`, `studentAnswersPayloadSchema`, `roundScore`, `hasPart4Questions`, `computeTotalMaxScore`, `validateExamQuestionsAndKey`
- `src/modules/exams/parser.ts`: `parsePart1AnswerText`, `parsePart2AnswerText`, `parsePart3AnswerText`
- `src/modules/exams/grading.ts`: `normalizeShortAnswerText`, `isShortAnswerMatch`, `gradePart2Question`, `gradeExamObjectiveAnswers`
- `src/modules/exams/schedule.ts`: `resolveClassExamWindow`, `evaluateSolutionRevealAccess`
- `src/modules/exams/service.ts`: `createExamBodySchema`, `updateExamBodySchema`, `upsertClassExamOverridesBodySchema`, `validateExamR2Key`, `createExam`, `listTeacherExams`, `getTeacherExamDetail`, `updateExam`, `deleteExam`, `upsertClassExamOverrides`, `getTeacherExamAssetUrls`, `listTeacherCoursesForExamPicker`, `getStudentExamSafeAccess`
- Phase 3 API & Admin UI: `/api/admin/exams/**`, `/api/student/exams/[examId]/access`, `/admin/exams`, `/admin/exams/new`, `/admin/exams/[examId]` (liên kết trực tiếp từ cây học liệu `/admin/courses/[courseId]`)

## Key Module Exports (Phase 2)
- `src/modules/tenant/api-auth.ts`: `requireTenantApiSession`, `requireTeacherApiSession`, `courseErrorResponse`, `parseJsonBody`, `TenantApiSessionContext`
- `src/modules/courses/errors.ts` & `admin-http.ts`: `CourseError`, `CourseNotFoundError`, `CourseAccessError`, `CourseValidationError`, `courseErrorResponse`, `parseRequiredJson`, `parseOptionalJson`
- `src/modules/courses/service.ts`: `slugifyVietnamese`, `normalizeJoinCode`, `createCourse`, `listTeacherCourses`, `getTeacherCourseDetail`, `updateCourse`, `createClassGroup`, `updateClassGroup`
- `src/modules/courses/roster.ts`, `youtube.ts`, `curriculum.ts`: `joinClassByCode`, `importStudentsFromExcelBuffer`, `extractYoutubeVideoId`, `buildYoutubeEmbedUrl`, CRUD cây học liệu & `getAuthorizedLessonDocumentUrl`

## Module Nền tảng (Phase 1 & 1.5)
- `src/lib/env.ts`, `src/lib/db.ts`, `prisma/seed.ts`, `prisma/migrations/0001..0002`
- `src/modules/tenant/resolve.ts`, `src/modules/tenant/context.ts`, `src/modules/storage/r2.ts`
- `src/modules/auth/*` (`phone`, `password`, `session`, `service`, `cookies`, `oauth-state`, `guards`, `http`)
- `src/modules/super-admin/*` (`service`, `http`, `page-auth`)

## Lệnh Chạy Local Dev
```bash
npm run db:local   # PGlite 127.0.0.1:5433 (tự chạy tuần tự các migration 0001+)
npx prisma db seed # Tạo Super Admin (nếu cấu hình env) và Tenant mặc định
npm run dev        # Next.js dev server (--turbopack)
npm test           # Chạy toàn bộ Vitest suite
npm run build      # Build production standalone (--turbopack)
```

## Prompt bắt đầu Phase 4 trong session chat mới
```text
Đọc AGENTS.md, docs/STATUS.md, docs/superpowers/plans/2026-11-29-master-roadmap-and-session-guide.md và Mục 5.0, 5.5 (Phần IV Tự luận), 5.6 (Phòng làm bài 2 khung, lưu nháp 2 tầng, đồng hồ 2 pha bù giờ tự luận, nút ± Phần III, thanh tiến độ dính đáy mobile, miễn trừ Camera khi đếm chuyển tab, tự chốt bài mồ côi) trong docs/superpowers/specs/2026-11-29-web-cham-bai-design.md. Hãy dùng skill writing-plans để lập kế hoạch chi tiết cho Phase 4 (chia 4A: Phòng thi & 2 pha nộp bài và 4B: Upload ảnh WebP & Chấm tự luận 3 cột) khớp với codebase hiện tại và tuân thủ Rule #9 cho toàn bộ UI mới.
```
