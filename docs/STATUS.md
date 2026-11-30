# Project Status

- **Current Phase:** Phase 5.5 — Điểm danh Lớp Offline, Lịch học tuần & Quản lý Chuyên cần *(Hoàn tất trên nhánh `feat/phase5-5-diem-danh`, chờ PR về `main`)*
- **Status:** Phase 5.5 hoàn tất (`34/34` test files, `285/285` tests pass; `tsc` 0 errors; `next build --turbopack` exited 0); bổ sung migration `0003_attendance_and_class_schedule`
- **Last Updated:** 2026-11-30

## Lộ trình Tổng quan
- [x] **Phase 1:** Foundation, Core Schema, Auth (SĐT + Google OAuth, tối đa 2 thiết bị HS), R2 Presigned Storage, Seed và Protected Shells (`/admin`, `/student`)
- [x] **Phase 1.5:** Multi-Tenant Isolation (Custom Domain, Subdomain, `/t/[slug]`, `tenantId` trên User/Session/R2) và cổng `/super-admin`
- [x] **Phase 2:** Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Import Excel, Cây Học liệu (`Term -> Chapter -> Lesson`) và cổng học tập (`/admin/courses`, `/student`)
- [x] **Phase 3:** Tạo đề PDF, Regex đáp án, Bộ chấm điểm GDPT 2018, Ngưỡng đạt `ON_PASS_OR_MAX_ATTEMPTS` & Đề thi thử Freemium
- [x] **Phase 4:** Phòng thi 2 khung, Đồng hồ 2 pha, Nút `±` Phần III, Thanh tiến độ dính đáy mobile, Chống gian lận, Upload ảnh Tự luận WebP & Giao diện Cô chấm 3 cột *(Phase 4A + Phase 4B hoàn tất)*
- [ ] **Phase 5:** Học phí VietQR đa tài khoản và Khóa/Mở học liệu *(đang triển khai song song trên nhánh riêng)*
- [x] **Phase 5.5:** Điểm danh Lớp Offline (`ClassSession` / `AttendanceRecord`), Lịch học tuần (`scheduleText`) & Quản lý Chuyên cần *(Hoàn tất trên `feat/phase5-5-diem-danh`)*
- [ ] **Phase 6:** Thương hiệu Cô giáo (KPI, Lịch học, Bảng vàng che tên, Bảng tin, QR Zalo/Map), Đề thi thử Freemium, Tiến bộ HS, Phiếu điểm Zalo, Excel & Docker VPS

## Kết quả Kiểm thử hiện tại (Phase 5.5 hoàn tất trên `feat/phase5-5-diem-danh`)
- `npm test`: **34/34 files, 285/285 tests passed** (PGlite socket PostgreSQL)
- `npx tsc --noEmit`: **0 errors**
- `npm run build`: **`next build --turbopack` exited 0** (routes mới Phase 5.5: `/admin/attendance`, `/api/admin/class-groups/[classGroupId]/sessions`, `/api/admin/attendance/sessions/[sessionId]`, `/api/admin/class-groups/[classGroupId]/attendance-summary`, `/api/student/attendance`)

## Tóm tắt Phase 5.5 (Migration `0003_attendance_and_class_schedule`)
- **Schema & Migration (`0003`):** Thêm enum `AttendanceStatus` (`PRESENT`, `ABSENT`, `EXCUSED`, `LATE`, `MAKEUP`), cột `ClassGroup.scheduleText` (tối đa 200 ký tự), bảng `ClassSession` (`@@unique([classGroupId, sessionDate])`, ngày `DATE` theo `Asia/Ho_Chi_Minh`) và `AttendanceRecord` (`@@unique([sessionId, studentId])`, composite FK đảm bảo `tenantId` trùng khớp với `ClassSession`, `CHECK` độ dài ghi chú `<= 200`).
- **Key Module Exports (`src/modules/attendance/*`):**
  - `domain-errors.ts` & `errors.ts`: `AttendanceError`, `AttendanceNotFoundError`, `AttendanceAccessError`, `AttendanceValidationError`, `attendanceErrorResponse`
  - `dates.ts`: `VN_TIMEZONE`, `getTodayVnDateString`, `getCurrentVnMonthString`, `parseVnDateStringToDbDate`, `formatDbDateToVnString`, `formatVnDisplayDate`, `getMonthDateBounds`
  - `helpers.ts`: `EXCUSED_BREAKS_ABSENCE_STREAK`, `ATTENDED_STATUSES`, `isAttendedStatus`, `doesStatusBreakUnexcusedStreak`, `computeConsecutiveAbsences`, `summarizeMonthlyAttendance`, `formatZaloAttendanceReport`
  - `service.ts`: `openOrGetClassSession`, `listClassSessions`, `getClassSessionDetail`, `updateAttendanceRecords`, `updateClassSessionMeta`, `getClassMonthlyAttendanceSummary`, `getStudentAttendanceHistory`
- **Cách thử thủ công nhanh:**
  1. Chạy `npm run db:local` (tự nạp migration `0003`), `npx prisma db seed`, `npm run dev`.
  2. Đăng nhập Giáo viên tại `/t/co-giao` (`0901000001` / `123456`) → vào `/admin/courses` nhập **Lịch học tuần (`scheduleText`)** trên ca học.
  3. Vào `/admin/attendance` → chọn lớp, nhấn **Mở điểm danh** → chạm đổi trạng thái `Vắng KP`/`Vắng CP`/`Đi muộn`/`Học bù` + ghi chú, gắn **Bài học bù**, bấm **Copy báo vắng Zalo**, và xem tab **Tổng hợp chuyên cần tháng** (cảnh báo vắng KP liên tiếp ≥ 2 buổi).
  4. Đăng nhập Học sinh tại `/student` để xem **Lịch học tuần**, **Bài giảng cần xem bù** (nhấn mở thẳng bài trong lớp theo đúng quyền truy cập), và bảng **Lịch sử chuyên cần theo tháng**.

## Key Module Exports (Phase 4B)
- `src/modules/exams/essay-grading.ts`: `MAX_ESSAY_PHOTOS`, `MAX_TEACHER_COMMENT_LENGTH`, `TeacherSubmissionStatusFilter`, `StudentAttemptEssayPhotosResult`, `TeacherSubmissionExamSummaryDto`, `TeacherSubmissionStudentDto`, `TeacherSubmissionClassGroupDto`, `TeacherSubmissionSummaryDto`, `TeacherExamSubmissionsListDto`, `TeacherSubmissionDetailDto`, `getStudentAttemptEssayPhotoUrls`, `updateStudentAttemptEssayPhotos`, `listTeacherExamSubmissions`, `getTeacherSubmissionDetail`, `gradeTeacherEssaySubmission`, `signEssayPhotoUrlsForTenant`
- `src/modules/exams/attempts.ts` *(cập nhật Phase 4B)*: trả thêm `essayPhotoKeys`, `essayPhotoUrls`, `essayScores`, `teacherComment` qua `ExamAttemptSessionDto`, `SubmittedAttemptResultDto`, `startOrResumeExamAttempt`, `submitExamAttempt`, `getStudentExamAttemptDetail`
- `src/modules/exams/service.ts` *(cập nhật Phase 4B)*: `signEssayPhotoUrlsForTenant`, cùng `waitingEssayCount` trên `TeacherExamSummary` (`listTeacherExams`) và `TeacherExamDetail` (`getTeacherExamDetail`)
- `src/lib/image-compress.ts`: `DEFAULT_ESSAY_MAX_DIMENSION` (1800px), `DEFAULT_ESSAY_MAX_BYTES` (2MB), `CompressEssayImageOptions`, `computeScaledDimensions`, `compressEssayImageToWebP` (EXIF-safe orientation + WebP/JPEG adaptive compression)
- Phase 4B API & UI:
  - `/api/student/attempts/[attemptId]/essays` (`PUT`)
  - `/api/admin/exams/[examId]/submissions` (`GET`)
  - `/api/admin/exams/[examId]/submissions/[attemptId]/grade` (`GET`, `PATCH`)
  - `/student/exams/[examId]`: `EssayPhotoUploader` (gắn qua `part4Slot`, kích hoạt `beginCameraExemption` / `endCameraExemption`), `ExamResultSummary` (hiển thị bảng điểm chi tiết từng câu Phần IV, ảnh bài làm đã nộp & lời phê cô giáo)
  - `/admin/exams` & `/admin/exams/[examId]`: nút *"Chấm bài"* / *"Chấm bài & Tự luận"* kèm huy hiệu `{waitingEssayCount} chờ`
  - `/admin/exams/[examId]/grading`: `AdminShellFrame` mở rộng `max-w-[1600px]`, `EssayGradingWorkspace` (3 cột, lọc trạng thái/lớp/tìm kiếm, guard stale fetch, *"Lưu điểm"* & *"Lưu & Chuyển bài tiếp"*) + `EssayImageCanvas` (dải ảnh `1..10`, phóng to/thu nhỏ/vừa khung, kéo rê ảnh, xoay 90° giữ góc riêng từng trang, phím tắt `←`/`→`/`R`/`+`/`-`/`0`)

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
  - `/student/exams/[examId]`: `ExamRoomWorkspace` (bố cục 2 cột kéo thả PC / dính đáy mobile), `useTwoTierExamDraft` (`localStorage` 0ms + sync 45s), `useAntiCheatMonitor` (`beginCameraExemption` 90s / `endCameraExemption`), `ExamPdfViewerPane`, `AnswerSheetPane` (nút `±` Phần III & `part4Slot`), `ExamTimerBar` (đồng hồ 2 pha + jitter `0–8s`), `ExamResultSummary` (strict solution reveal gate)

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
- `src/modules/courses/errors.ts` & `src/modules/courses/admin-http.ts`: `CourseError`, `CourseNotFoundError`, `CourseAccessError`, `CourseValidationError`, `courseErrorResponse`, `parseRequiredJson`, `parseOptionalJson`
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

## Prompt bắt đầu Phase 5 trong session chat mới (dành cho Collaborator / Agent)
```text
Đọc AGENTS.md, docs/COLLABORATOR_GUIDE.md, docs/STATUS.md, docs/superpowers/plans/2026-11-30-phase-5-tuition-vietqr-and-paywall.md và Mục 5.0, 5.2, 5.4 trong docs/superpowers/specs/2026-11-29-web-cham-bai-design.md. Hãy thực thi lần lượt từng Task (Task 1 → Task 6) của Phase 5 trên nhánh feature mới tách từ `main`: Học phí VietQR đa tài khoản (`BankAccount` `FIXED`/`ROTATE_BY_CAP`, ghim QR 72h & `pinnedHistoryJson`), Chu kỳ thu & Hóa đơn (`BillingCycle`, `TuitionInvoice`), Upload ảnh bill WebP lên R2 (`tenants/<tenantId>/receipts/...`), bảng Duyệt học phí 1-click/hàng loạt & `PAID_OFFLINE`/`WAIVED`, và Paywall khóa/mở học liệu (`LessonDocument`, `Exam`, `manualAccessUntil`, `isFreePreview`, rule học sinh mới vs kỳ 2 `graceDays` vs vào giữa kỳ). Tuân thủ TDD, khóa chặt mọi truy vấn theo `tenantId`, giữ TypeScript strict, áp dụng Rule #9 cho toàn bộ UI mới và chạy pass `npm test`, `npx tsc --noEmit`, `npm run build` trước khi mở PR về `main`.
```
