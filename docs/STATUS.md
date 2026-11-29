# Project Status

- **Current Phase:** Phase 3: Tạo đề PDF, Regex đáp án và Bộ chấm điểm GDPT 2018 (`Plan ready`)
- **Status:** Phase 2 đã merge hoàn tất vào `main` (`19/19` test files, `148/148` tests pass); đã sẵn sàng Plan Phase 3
- **Last Updated:** 2026-11-29

## Lộ trình Tổng quan
- [x] **Phase 1:** Foundation, Core Schema, Auth (SĐT + Google OAuth, tối đa 2 thiết bị HS), R2 Presigned Storage, Seed và Protected Shells (`/admin`, `/student`)
- [x] **Phase 1.5:** Multi-Tenant Isolation (Custom Domain, Subdomain, `/t/[slug]`, `tenantId` trên User/Session/R2) và cổng `/super-admin`
- [x] **Phase 2:** Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Import Excel, Cây Học liệu (`Term -> Chapter -> Lesson`) và cổng học tập (`/admin/courses`, `/student`)
- [ ] **Phase 3:** Tạo đề PDF, Regex đáp án, Bộ chấm điểm GDPT 2018, Ngưỡng đạt `ON_PASS_OR_MAX_ATTEMPTS` & Đề thi thử Freemium
- [ ] **Phase 4:** Phòng thi 2 khung, Đồng hồ 2 pha, Nút `±` Phần III, Thanh tiến độ dính đáy mobile, Chống gian lận & Chấm tự luận
- [ ] **Phase 5:** Học phí VietQR đa tài khoản và Khóa/Mở học liệu
- [ ] **Phase 5.5:** Điểm danh Lớp Offline (`ClassSession` / `AttendanceRecord`), Lịch học tuần & Quản lý Chuyên cần
- [ ] **Phase 6:** Thương hiệu Cô giáo (KPI, Lịch học, Bảng vàng che tên, Bảng tin, QR Zalo/Map), Đề thi thử Freemium, Tiến bộ HS, Phiếu điểm Zalo, Excel & Docker VPS

## Kết quả Kiểm thử hiện tại (Phase 2)
- `npm test`: **19/19 files, 148/148 tests passed** (PGlite socket PostgreSQL)
- `npx tsc --noEmit`: **0 errors**
- `npm run build`: **`next build --turbopack` exited 0** (`.next/standalone` generated; routes mới: `/admin/courses`, `/admin/courses/[courseId]`, `/student/classes/[classGroupId]`, `/api/admin/courses/**`, `/api/admin/class-groups/**`, `/api/admin/curriculum/**`, `/api/student/join-class`, `/api/student/documents/[documentId]/url`)

## Key Module Exports (Phase 2)
- `src/modules/tenant/api-auth.ts`: `requireTenantApiSession`, `requireTeacherApiSession`, `courseErrorResponse`, `parseJsonBody`, `TenantApiSessionContext`
- `src/modules/courses/errors.ts`: `CourseError`, `CourseNotFoundError`, `CourseAccessError`, `CourseValidationError`, `courseErrorResponse`
- `src/modules/courses/admin-http.ts`: `parseRequiredJson`, `parseOptionalJson`
- `src/modules/courses/service.ts`: `slugifyVietnamese`, `normalizeJoinCode`, `createCourse`, `listTeacherCourses`, `getTeacherCourseDetail`, `updateCourse`, `createClassGroup`, `updateClassGroup`
- `src/modules/courses/roster.ts`: `joinClassByCode`, `listStudentEnrollments`, `listClassEnrollments`, `approveEnrollments`, `updateEnrollmentStatus`, `resetStudentPasswordToDefault`, `buildStudentImportTemplateBuffer`, `importStudentsFromExcelBuffer`
- `src/modules/courses/youtube.ts`: `extractYoutubeVideoId`, `buildYoutubeEmbedUrl`
- `src/modules/courses/curriculum.ts`: `createTerm`, `updateTerm`, `deleteTerm`, `createChapter`, `updateChapter`, `deleteChapter`, `createLesson`, `updateLesson`, `deleteLesson`, `addLessonDocument`, `deleteLessonDocument`, `addLessonVideo`, `deleteLessonVideo`, `getStudentCourseCurriculum`, `getAuthorizedLessonDocumentUrl`

## Module Nền tảng (Phase 1 & 1.5)
- `src/lib/env.ts`, `src/lib/db.ts`, `prisma/seed.ts`
- `src/modules/tenant/resolve.ts`, `src/modules/tenant/context.ts`, `src/modules/storage/r2.ts`
- `src/modules/auth/*` (`phone`, `password`, `session`, `service`, `cookies`, `oauth-state`, `guards`, `http`)
- `src/modules/super-admin/*` (`service`, `http`, `page-auth`)

## Lệnh Chạy Local Dev
```bash
npm run db:local   # PGlite 127.0.0.1:5433 (tự chạy 0001_init_core_schema lần đầu)
npx prisma db seed # Tạo Super Admin (nếu cấu hình env) và Tenant mặc định
npm run dev        # Next.js dev server (--turbopack)
npm test           # Chạy toàn bộ Vitest suite
npm run build      # Build production standalone (--turbopack)
```

## Prompt bắt đầu Phase 3 trong session chat mới
```text
Đọc AGENTS.md, docs/STATUS.md, docs/superpowers/plans/2026-11-29-phase-3-exams-regex-and-grading.md và Mục 5.0, 5.2, 5.3, 5.5, 5.6 trong docs/superpowers/specs/2026-11-29-web-cham-bai-design.md. Hãy dùng skill subagent-driven-development để thực thi lần lượt từng Task của Phase 3 (Tạo đề PDF, Regex đáp án, Bộ chấm điểm GDPT 2018, ClassExamOverride, Khóa đáp án chéo ca, ngưỡng đạt ON_PASS_OR_MAX_ATTEMPTS và cấu hình Đề thi thử Freemium), đảm bảo mọi dữ liệu/R2 khóa chặt theo tenantId và tuân thủ Rule #9 (impeccable, ui-ux-pro-max, unslop/design-taste-frontend) cho toàn bộ giao diện /admin/exams/*.
```
