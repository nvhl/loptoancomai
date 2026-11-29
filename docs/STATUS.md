# Project Status

- **Current Phase:** Phase 4B — Upload ảnh Tự luận WebP & Giao diện Cô Chấm 3 Cột (`Plan ready`)
- **Status:** Phase 4A đã merge hoàn tất vào `main` (`27/27` test files, `235/235` tests pass; `tsc` 0 errors; `next build --turbopack` exited 0); sẵn sàng triển khai Phase 4B
- **Last Updated:** 2026-11-30

## Lộ trình Tổng quan
- [x] **Phase 1:** Foundation, Core Schema, Auth (SĐT + Google OAuth, tối đa 2 thiết bị HS), R2 Presigned Storage, Seed và Protected Shells (`/admin`, `/student`)
- [x] **Phase 1.5:** Multi-Tenant Isolation (Custom Domain, Subdomain, `/t/[slug]`, `tenantId` trên User/Session/R2) và cổng `/super-admin`
- [x] **Phase 2:** Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Import Excel, Cây Học liệu (`Term -> Chapter -> Lesson`) và cổng học tập (`/admin/courses`, `/student`)
- [x] **Phase 3:** Tạo đề PDF, Regex đáp án, Bộ chấm điểm GDPT 2018, Ngưỡng đạt `ON_PASS_OR_MAX_ATTEMPTS` & Đề thi thử Freemium
- [ ] **Phase 4:** Phòng thi 2 khung, Đồng hồ 2 pha, Nút `±` Phần III, Thanh tiến độ dính đáy mobile, Chống gian lận & Chấm tự luận *(Phase 4A hoàn tất; còn Phase 4B cho upload ảnh Phần IV & chấm tự luận 3 cột)*
- [ ] **Phase 5:** Học phí VietQR đa tài khoản và Khóa/Mở học liệu
- [ ] **Phase 5.5:** Điểm danh Lớp Offline (`ClassSession` / `AttendanceRecord`), Lịch học tuần & Quản lý Chuyên cần
- [ ] **Phase 6:** Thương hiệu Cô giáo (KPI, Lịch học, Bảng vàng che tên, Bảng tin, QR Zalo/Map), Đề thi thử Freemium, Tiến bộ HS, Phiếu điểm Zalo, Excel & Docker VPS

## Kết quả Kiểm thử hiện tại (Phase 4A)
- `npm test`: **27/27 files, 235/235 tests passed** (PGlite socket PostgreSQL)
- `npx tsc --noEmit`: **0 errors**
- `npm run build`: **`next build --turbopack` exited 0** (`.next/standalone` generated; routes mới: `/student/exams/[examId]`, `/api/student/exams/[examId]/attempts`, `/api/student/attempts/[attemptId]/draft`, `/api/student/attempts/[attemptId]/lock-mcq`, `/api/student/attempts/[attemptId]/submit`, `/api/student/attempts/[attemptId]/tab-event`)

## Key Module Exports (Phase 4A)
- `src/modules/exams/student-context.ts`: `OPEN_ATTEMPT_STATUSES`, `FINISHED_ATTEMPT_STATUSES`, `resolveStudentExamContext`, `verifyActiveStudentInTenant`, `normalizeQuestionsSchemaFromDb`, `normalizeAnswerKeyFromDb`
- `src/modules/exams/attempts.ts`: `AUTO_SUBMIT_SERVER_GRACE_MS`, `ORPHAN_FINALIZE_GRACE_MS`, `CAMERA_EXEMPTION_MAX_MS`, `MAX_TAB_SWITCH_LOGS`, `computeAttemptDeadlines`, `finalizeExpiredOrphanAttempts`, `startOrResumeExamAttempt`, `syncExamAttemptDraft`, `lockExamAttemptMcq`, `submitExamAttempt`, `recordAttemptTabEvent`, `listStudentExamAttempts`, `getStudentExamAttemptDetail`
- `src/modules/exams/domain-errors.ts` & `src/modules/exams/errors.ts`: `ExamConflictError` (HTTP 409) cùng `ExamError`, `ExamNotFoundError`, `ExamAccessError`, `ExamValidationError`, `examErrorResponse`
- `src/modules/courses/curriculum.ts`: `StudentCurriculumExam` gắn trên `StudentCurriculumLesson` (tự động lọc `HIDDEN`, tính trạng thái mở/đóng và tiến độ lượt thi)
- Phase 4A API & Student UI:
  - `/api/student/exams/[examId]/attempts` (`GET`, `POST`)
  - `/api/student/attempts/[attemptId]/draft` (`PATCH`)
  - `/api/student/attempts/[attemptId]/lock-mcq` (`POST`)
  - `/api/student/attempts/[attemptId]/submit` (`POST`)
  - `/api/student/attempts/[attemptId]/tab-event` (`POST`)
  - `/student/classes/[classGroupId]`: mục *"Đề luyện tập & Kiểm tra"* trong bài học dẫn thẳng sang phòng thi
  - `/student/exams/[examId]`: `ExamRoomWorkspace` (bố cục 2 cột kéo thả PC / dính đáy mobile), `useTwoTierExamDraft` (`localStorage` 0ms + sync 45s), `useAntiCheatMonitor` (`beginCameraExemption` 90s / `endCameraExemption`), `ExamPdfViewerPane`, `AnswerSheetPane` (nút `±` Phần III & `part4Slot` chờ Phase 4B), `ExamTimerBar` (đồng hồ 2 pha + jitter `0–8s`), `ExamResultSummary` (strict solution reveal gate)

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

## Prompt bắt đầu Phase 4B trong session chat mới
```text
Đọc AGENTS.md, docs/STATUS.md, docs/superpowers/plans/2026-11-30-phase-4b-essay-upload-and-teacher-grading.md và Mục 5.0, 5.5, 5.6 trong docs/superpowers/specs/2026-11-29-web-cham-bai-design.md. Hãy dùng skill subagent-driven-development để thực thi lần lượt từng Task của Phase 4B (API upload tối đa 10 ảnh Tự luận R2 prefix tenants/<tenantId>/essays/, helper nén WebP EXIF-safe tối đa 1800px, kết nối part4Slot + beginCameraExemption/endCameraExemption trên phòng thi học sinh, API & giao diện cô chấm tự luận 3 cột /admin/exams/[examId]/grading, và hiển thị điểm/lời phê tự luận), đảm bảo mọi dữ liệu khóa chặt theo tenantId và tuân thủ Rule #9 (impeccable, ui-ux-pro-max, design-taste-frontend) cho toàn bộ giao diện mới.
```
