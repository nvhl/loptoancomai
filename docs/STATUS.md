# Project Status

- **Current Phase:** Phase 6 — Thương hiệu Cô giáo, Đề thi thử Freemium, Báo cáo & Tiến bộ Học sinh, Triển khai Production Docker VPS *(Hoàn tất 6A + 6B + 6C + 6D trên nhánh `feat/phase6-thuonghieu`, chờ PR)*
- **Status:** Phase 6 hoàn tất (`38/38` test files, `301/301` tests pass; `tsc` 0 errors; `next build --turbopack` exited 0); bổ sung migration `0004_phase6_branding_trials_and_rate_limits`
- **Last Updated:** 2026-12-01

## Lộ trình Tổng quan
- [x] **Phase 1:** Foundation, Core Schema, Auth (SĐT + Google OAuth, tối đa 2 thiết bị HS), R2 Presigned Storage, Seed và Protected Shells (`/admin`, `/student`)
- [x] **Phase 1.5:** Multi-Tenant Isolation (Custom Domain, Subdomain, `/t/[slug]`, `tenantId` trên User/Session/R2) và cổng `/super-admin`
- [x] **Phase 2:** Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Import Excel, Cây Học liệu (`Term -> Chapter -> Lesson`) và cổng học tập (`/admin/courses`, `/student`)
- [x] **Phase 3:** Tạo đề PDF, Regex đáp án, Bộ chấm điểm GDPT 2018, Ngưỡng đạt `ON_PASS_OR_MAX_ATTEMPTS` & Đề thi thử Freemium
- [x] **Phase 4:** Phòng thi 2 khung, Đồng hồ 2 pha, Nút `±` Phần III, Thanh tiến độ dính đáy mobile, Chống gian lận, Upload ảnh Tự luận WebP & Giao diện Cô chấm 3 cột *(Phase 4A + Phase 4B hoàn tất)*
- [ ] **Phase 5:** Học phí VietQR đa tài khoản và Khóa/Mở học liệu *(đang triển khai song song trên nhánh riêng)*
- [x] **Phase 5.5:** Điểm danh Lớp Offline (`ClassSession` / `AttendanceRecord`), Lịch học tuần (`scheduleText`) & Quản lý Chuyên cần *(Hoàn tất trên `feat/phase5-5-diem-danh`)*
- [x] **Phase 6:** Thương hiệu Cô giáo (KPI, Lịch học, Bảng vàng che tên, Thư viện ảnh, QR Zalo/Map), Đề thi thử Freemium & Leads, Tiến bộ HS, Phiếu điểm Zalo PNG, Excel kèm chuyên cần & Docker VPS *(Hoàn tất 6A–6D trên `feat/phase6-thuonghieu`)*

## Kết quả Kiểm thử hiện tại (Phase 6 hoàn tất trên `feat/phase6-thuonghieu`)
- `npm test`: **38/38 files, 301/301 tests passed** (PGlite socket PostgreSQL)
- `npx tsc --noEmit`: **0 errors**
- `npm run build`: **`next build --turbopack` exited 0** (routes mới Phase 6: `/admin/branding`, `/admin/reports`, `/trial-exams/[examId]`, `/api/public/branding`, `/api/admin/branding/**`, `/api/public/trial-exams/**`, `/api/public/trial-submissions/[submissionId]/unlock`, `/api/admin/trial-leads/**`, `/api/student/progress`, `/api/admin/reports/exams/[examId]`, `/api/admin/reports/export-excel`, `/api/health`, `/api/internal/caddy-ask`)

## Tóm tắt Phase 6 (Migration `0004_phase6_branding_trials_and_rate_limits`)
- **Schema & Migration (`0004`):** Mở rộng `SiteSetting` (bio, KPI JSON, thư viện ảnh R2, tài liệu miễn phí `https://`, Hotline/Zalo/Facebook/Map embed, cấu hình Bảng vàng Top N & cờ quyền riêng tư `honorShowFullName`/`honorShowAvatar` mặc định `false`), thêm `ClassGroup.isEnrolling`, `HonorEntry.classLabel`/`showFullName`, thêm bảng `TrialLead`, `TrialExamSubmission`, `PublicRateLimitBucket` (rate limit PostgreSQL không cần Redis).
- **6A Thương hiệu & Trang chủ (`src/modules/branding/*`, `src/modules/security/rate-limit.ts`):** Trang chủ công khai theo tenant (`src/app/page.tsx`, `PublicTenantLanding`) kèm SEO/Open Graph, Bảng vàng che tên mặc định (`maskStudentName`), kiểm tra XSS & Google Maps embed, và trang quản trị `/admin/branding`.
- **6B Đề thi thử Freemium & Leads (`src/modules/trials/*`):** Phòng thi thử không cần đăng nhập `/trial-exams/[examId]` chấm điểm GDPT 2018 tức thì, khóa cứng đáp án/PDF/YouTube phía server đến khi điền thông tin + đồng ý liên hệ, lưu tách biệt khỏi `ExamAttempt`, quản lý học sinh tiềm năng & xuất CSV chống formula injection tại `/admin/reports`.
- **6C Báo cáo, Tiến bộ, Excel & Phiếu điểm PNG (`src/modules/reports/*`, `BrandedScoreCardModal`):** Biểu đồ SVG tiến bộ & nhận xét trên `/student`, phân tích phổ điểm/tỷ lệ đúng từng câu/lọc học sinh chưa nộp + Copy nhắc Zalo trên `/admin/reports`, xuất Excel `.xlsx` theo Đề/Chương/Học kỳ kèm cột & sheet Chuyên cần Phase 5.5 (chống formula injection), và tải Phiếu báo điểm PNG gửi Zalo bằng `html-to-image`.
- **6D Production Docker VPS:** `Dockerfile` multi-stage non-root (`entrypoint.sh` chạy `prisma migrate deploy`), `docker-compose.yml` (`caddy` On-Demand TLS xác thực qua `/api/internal/caddy-ask`, `web`, `db` không mở cổng 5432, `backup` cron `03:00` `Asia/Ho_Chi_Minh` lên Cloudflare R2 giữ 14 bản + `restore.sh`), `docker-compose.dev.yml`, `.env.example`, và hướng dẫn vận hành [docs/DEPLOYMENT_VPS.md](DEPLOYMENT_VPS.md).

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
