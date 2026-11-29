# Phase 2: Courses, Class Roster, Excel Import & Curriculum Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng trọn vẹn phân hệ Quản lý Khóa học (`Course`), Lớp/Ca học (`ClassGroup`), Tham gia lớp bằng Mã lớp, Duyệt học sinh, Reset mật khẩu 1-click, Import danh sách 500 học sinh từ Excel (`.xlsx`), Cây Học liệu 3 cấp (`Term → Chapter → Lesson`) kèm PDF/Ảnh R2 & Video YouTube, và Giao diện Cô giáo / Học sinh tách biệt 100% theo `tenantId`.

**Architecture:** Toàn bộ nghiệp vụ nằm trong `src/modules/courses/*` và `src/modules/tenant/api-auth.ts`, nhận `PrismaClient` + `tenantId` để kiểm thử trực tiếp trên PGlite PostgreSQL qua Vitest. Tệp tài liệu bài học (`LESSON_ASSET`) đi thẳng từ trình duyệt lên Cloudflare R2 dưới prefix `tenants/<tenantId>/lessons/...` và xem lại qua Presigned GET URL ngắn hạn (`createPresignedDownloadUrlForTenant`). Video bài giảng nhúng qua YouTube `youtube-nocookie.com/embed/<id>`.

**Tech Stack:** Next.js 15 (`--turbopack`, App Router, TypeScript strict), React 19, Prisma 6 (`@prisma/client`), `exceljs@^4.4.0`, Zod 3, Tailwind CSS v4, `lucide-react`, Cloudflare R2 (`@aws-sdk/s3-request-presigner`), Vitest 3.

**Spec:** `docs/superpowers/specs/2026-11-29-web-cham-bai-design.md` (Mục `5.0`, `5.1`, `5.2`, `5.4`)

## Global Constraints

- Mọi truy vấn và cập nhật dữ liệu (`Course`, `ClassGroup`, `Enrollment`, `Term`, `Chapter`, `Lesson`, `LessonDocument`, `LessonVideo`, `User`) **bắt buộc khóa theo `tenantId`** của không gian giáo viên đang hoạt động.
- Reuse nguyên bản các module Phase 1.5: `db` (`@/lib/db`), `resolveTenantFromRequest` & `getActiveTenantFromRequest` (`@/modules/tenant/resolve`), `requireActiveTenantShell` (`@/modules/tenant/context`), `getCurrentTenantSession` (`@/modules/auth/cookies`), `normalizeVnPhone` & `InvalidPhoneError` (`@/modules/auth/phone`), `hashPassword` (`@/modules/auth/password`), `parseJsonBody` (`@/modules/auth/http`), `createPresignedDownloadUrlForTenant` & `StorageValidationError` (`@/modules/storage/r2`).
- Học sinh tạo từ Import Excel hoặc Reset mật khẩu dùng mật khẩu mặc định `"123456"` và bắt buộc gắn `mustChangePassword = true`; khi Reset mật khẩu phải thu hồi toàn bộ `Session` hiện có của học sinh đó.
- Tạo `Course` mới phải tự động tạo kèm 1 `ClassGroup` mặc định trong cùng `$transaction` để giáo viên dạy 1 lớp không phải thao tác 2 lần.
- Chỉ gắn `LessonDocument.r2Key` thuộc đúng `tenants/<tenantId>/lessons/...`; tài liệu có `allowDownload = false` mở xem inline bằng URL ký hạn chế tải ở UI.
- Không sửa `prisma/schema.prisma` (toàn bộ 8 model của Phase 2 đã được khóa sẵn từ Phase 1.5). Giữ nguyên `cau-hoi-khao-sat-co-giao.html` và `docs/superpowers/*` (trừ việc đánh dấu hoàn tất vào `docs/STATUS.md`).

## Review Focus

1. **Excel mất số `0` đầu ở SĐT Việt Nam & dữ liệu biên (`Task 2`):** Excel thường tự biến `"0912345678"` thành số `912345678`; hàm đọc `.xlsx` phải tự phục hồi số `0` đầu cho chuỗi 9 chữ số bắt đầu bằng `[35789]`, trích chuỗi từ ô kiểu công thức/richText của `exceljs`, khử trùng SĐT trong cùng file tải lên, báo lỗi từng dòng (`errors[]`) nếu sai định dạng hoặc trùng SĐT `TEACHER`/`ASSISTANT` mà không làm hỏng các dòng hợp lệ, và chỉ ghép tài khoản `STUDENT` đã tồn tại **trong cùng `tenantId`** (`mustChangePassword = true` chỉ áp cho tài khoản tạo mới).
2. **Học sinh bị đình chỉ (`SUSPENDED`) tự nhập lại Mã lớp có `autoApproveJoin = true` (`Task 2`):** `joinClassByCode` phải từ chối với lỗi `403` (`CourseAccessError`), tuyệt đối không tự mở khóa lại thành `ACTIVE`.
3. **Lỗ hổng IDOR chéo tenant & chèn khóa R2 khác tenant (`Task 1` & `Task 3`):** Giáo viên của Tenant B gọi hàm/API sửa/xóa `Course`, `ClassGroup`, `Term`, `Chapter`, `Lesson`, `LessonDocument` của Tenant A — hoặc gắn `r2Key` không bắt đầu bằng `tenants/${tenantB.id}/lessons/` — phải bị chặn `403`/`404`.
4. **Trích xuất ID YouTube & chống XSS URL (`Task 3`):** `extractYoutubeVideoId` phải nhận đủ `youtube.com/watch?v=...`, `youtu.be/...`, `m.youtube.com/...`, `youtube.com/embed/...`, `youtube.com/shorts/...` (bỏ qua tham số phụ như `?si=...&t=30`) và từ chối mọi URL không phải YouTube hoặc `javascript:`/`data:` (`400`). Trình phát luôn dùng `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`.
5. **Thu hồi toàn bộ phiên khi Reset mật khẩu học sinh 1-click (`Task 2`):** `resetStudentPasswordToDefault` phải kiểm tra mục tiêu đúng `tenantId` và `role === "STUDENT"`, băm `"123456"`, đặt `mustChangePassword = true`, và xóa mọi `Session` đang hoạt động của học sinh đó trong `$transaction`.

---

## File Structure (Phase 2)

- **Modify:** `package.json` (cài `exceljs@^4.4.0`), `src/app/(admin)/admin/layout.tsx`, `docs/STATUS.md`
- **Create:**
  - `src/modules/tenant/api-auth.ts` — Helper chuẩn xác thực API theo Tenant (`requireTenantApiSession`, `requireTeacherApiSession`, `courseErrorResponse`)
  - `src/modules/courses/errors.ts` — Lớp lỗi nghiệp vụ (`CourseError`, `CourseNotFoundError`, `CourseAccessError`, `CourseValidationError`)
  - `src/modules/courses/service.ts` — Nghiệp vụ `Course` & `ClassGroup` (`slugifyVietnamese`, `generateJoinCode`, CRUD khóa/lớp)
  - `src/modules/courses/roster.ts` — Tham gia bằng Mã lớp, duyệt HS, Reset MK, sinh mẫu Excel & Import Excel hàng loạt
  - `src/modules/courses/youtube.ts` — Chuẩn hóa link & ID YouTube an toàn
  - `src/modules/courses/curriculum.ts` — Cây `Term → Chapter → Lesson`, tài liệu R2, video YouTube & kiểm tra quyền truy cập của học sinh
  - `src/app/api/admin/courses/route.ts` & `[courseId]/route.ts`
  - `src/app/api/admin/courses/[courseId]/class-groups/route.ts` & `[courseId]/terms/route.ts`
  - `src/app/api/admin/class-groups/[classGroupId]/route.ts`, `enrollments/route.ts`, `import-excel/route.ts`, `import-template/route.ts`, `reset-password/route.ts`
  - `src/app/api/admin/curriculum/terms/[termId]/route.ts`, `terms/[termId]/chapters/route.ts`, `chapters/[chapterId]/route.ts`, `chapters/[chapterId]/lessons/route.ts`, `lessons/[lessonId]/route.ts`, `lessons/[lessonId]/documents/route.ts`, `documents/[documentId]/route.ts`, `lessons/[lessonId]/videos/route.ts`, `videos/[videoId]/route.ts`
  - `src/app/(admin)/admin/courses/page.tsx`, `courses/[courseId]/page.tsx`, `_components/{CoursesDashboard,CourseDetailManager,ClassRosterPanel,CurriculumTreePanel}.tsx`
  - `src/app/api/student/join-class/route.ts`, `src/app/api/student/documents/[documentId]/url/route.ts`
  - `src/app/(student)/student/page.tsx`, `classes/[classGroupId]/page.tsx`, `_components/{JoinClassForm,StudentCourseViewer}.tsx`
  - `tests/modules/courses/{service,roster,curriculum}.test.ts` & `tests/app/api/phase2-routes.test.ts`

---

### Task 1: Cài `exceljs`, Auth Helper cho API Tenant & Dịch vụ `Course` / `ClassGroup`

**Files:**
- Modify: `package.json` (`npm install exceljs@^4.4.0`)
- Create: `src/modules/tenant/api-auth.ts`
- Create: `src/modules/courses/errors.ts`
- Create: `src/modules/courses/service.ts`
- Test: `tests/modules/courses/service.test.ts`

**Interfaces:**
- Consumes: `db`, `resolveTenantFromRequest`, `ResolvedTenant`, `getCurrentTenantSession`, `AuthenticatedSession`, `parseJsonBody`.
- Produces:
  - `src/modules/tenant/api-auth.ts`:
    - `export async function requireTenantApiSession(request: Request): Promise<{ tenant: ResolvedTenant; session: AuthenticatedSession } | NextResponse>` (trả `400`/`403` nếu thiếu tenant hoặc `!tenant.isActive`; `401` nếu chưa đăng nhập; `403` nếu `mustChangePassword || phone === null`).
    - `export async function requireTeacherApiSession(request: Request): Promise<{ tenant: ResolvedTenant; session: AuthenticatedSession } | NextResponse>` (chặn mọi role khác `TEACHER` với `403`).
  - `src/modules/courses/errors.ts`:
    - `CourseError(message, code, status)` + `CourseNotFoundError(404)` + `CourseAccessError(403)` + `CourseValidationError(400)`.
    - `export function courseErrorResponse(error: unknown): NextResponse` (map `ZodError`, `InvalidPhoneError`, `StorageValidationError`, `CourseError`, Prisma `P2002` -> `409`).
  - `src/modules/courses/service.ts`:
    - `export function slugifyVietnamese(input: string): string` (chuyển `"Toán 12 Ôn ĐH"` -> `"toan-12-on-dh"`).
    - `export function normalizeJoinCode(raw: string): string` (trim, uppercase, loại khoảng trắng, chỉ cho phép `[A-Z0-9-]{4,16}`).
    - `export async function createCourse(db, { tenantId, title, description?, gradeLevel?, isPublished?, defaultClassName?, defaultJoinCode?, autoApproveJoin? })` → tạo `Course` + **1 `ClassGroup` mặc định** (tự sinh `joinCode` duy nhất trong `tenantId` nếu bỏ trống) trong `db.$transaction`.
    - `export async function listTeacherCourses(db, tenantId: string)` (kèm số `classGroups`, số `enrollments` `ACTIVE`/`PENDING`, số `lessons`).
    - `export async function getTeacherCourseDetail(db, { tenantId, courseId })` (kiểm tra `course.tenantId === tenantId`, trả về kèm `classGroups` và cây `terms -> chapters -> lessons -> documents/videos`).
    - `export async function updateCourse(db, { tenantId, courseId, title?, description?, gradeLevel?, isPublished?, sortOrder? })` (ném `CourseNotFoundError` nếu sai `tenantId` — **Review Focus #3**).
    - `export async function createClassGroup(db, { tenantId, courseId, name, joinCode?, autoApproveJoin? })` & `export async function updateClassGroup(db, { tenantId, classGroupId, name?, joinCode?, autoApproveJoin?, isActive? })`.

- [ ] **Step 1: Cài đặt `exceljs@^4.4.0` và viết `tests/modules/courses/service.test.ts`**

Kiểm thử trên PGlite DB thật:
1. `slugifyVietnamese` xử lý đúng dấu tiếng Việt (`"Ôn thi ĐH Toán 12 — Kỳ 1"` -> `"on-thi-dh-toan-12-ky-1"`).
2. `createCourse` tự động tạo 1 `ClassGroup` mặc định với `joinCode` hợp lệ trong cùng `tenantId`.
3. Hai Tenant A và B tạo được `Course` cùng `slug` và `ClassGroup` cùng `joinCode` (`"TOAN12A"`) không xung đột; cùng 1 Tenant trùng `joinCode` báo `CourseValidationError` (`409`/`400`).
4. **Review Focus #3:** Tenant B gọi `getTeacherCourseDetail`, `updateCourse`, `createClassGroup`, `updateClassGroup` lên dữ liệu của Tenant A → ném `CourseNotFoundError`.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/courses/service.test.ts`
Expected: FAIL.

- [ ] **Step 3: Triển khai `api-auth.ts`, `errors.ts`, `service.ts`**

- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**

Run: `npm test -- tests/modules/courses/service.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json src/modules/tenant/api-auth.ts src/modules/courses/errors.ts src/modules/courses/service.ts tests/modules/courses/service.test.ts
git commit -m "feat(courses): add exceljs, tenant API auth helpers, and Course/ClassGroup service"
```

---

### Task 2: Tham gia Lớp bằng Mã lớp, Duyệt Học sinh, Reset Mật khẩu 1-Click & Import Excel (`.xlsx`)

**Files:**
- Create: `src/modules/courses/roster.ts`
- Test: `tests/modules/courses/roster.test.ts`

**Interfaces:**
- Consumes: `db`, `ExcelJS` (`exceljs`), `normalizeVnPhone`, `hashPassword`, `CourseError` subclasses.
- Produces (`src/modules/courses/roster.ts`):
  - `export async function joinClassByCode(db, { tenantId, userId, joinCode })`:
    - Tìm `ClassGroup` theo `tenantId_joinCode` (`isActive === true`).
    - Nếu đã có `Enrollment`: nếu `SUSPENDED` ném `CourseAccessError` (**Review Focus #2**); nếu `ACTIVE`/`PENDING` trả lại bản ghi hiện tại (idempotent).
    - Nếu chưa có: tạo `Enrollment` với `status: classGroup.autoApproveJoin ? "ACTIVE" : "PENDING"`.
  - `export async function listStudentEnrollments(db, { tenantId, userId })` (chỉ trả lớp thuộc `tenantId`, kèm `course`, `classGroup`, số bài học).
  - `export async function listClassEnrollments(db, { tenantId, classGroupId, status?, search? })` (kiểm tra `classGroup.tenantId === tenantId`).
  - `export async function approveEnrollments(db, { tenantId, classGroupId, enrollmentIds?: string[] })` (duyệt tất cả `PENDING` nếu không truyền `enrollmentIds`, hoặc duyệt theo danh sách).
  - `export async function updateEnrollmentStatus(db, { tenantId, enrollmentId, status: EnrollmentStatus })`.
  - `export async function resetStudentPasswordToDefault(db, { tenantId, studentUserId })`:
    - **Review Focus #5:** Kiểm tra `user.tenantId === tenantId && user.role === UserRole.STUDENT`; trong `$transaction` cập nhật `passwordHash = hash("123456")`, `mustChangePassword = true` và `tx.session.deleteMany({ where: { userId: studentUserId } })`.
  - `export async function buildStudentImportTemplateBuffer(): Promise<Buffer>` (tạo file `.xlsx` mẫu gồm header chuẩn `Họ tên | Số điện thoại | Trường / Lớp | Mật khẩu ban đầu` + 2 dòng ví dụ SĐT giữ số `0` đầu dạng text).
  - `export async function importStudentsFromExcelBuffer(db, { tenantId, classGroupId, buffer: Buffer })`:
    - **Review Focus #1:**
      - Hỗ trợ các tên cột phổ biến (`Họ tên` / `Họ và tên`, `Số điện thoại` / `SĐT`, `Trường / Lớp` / `Lớp`, `Mật khẩu ban đầu` / `Mật khẩu`).
      - Phục hồi số `0` đầu nếu Excel lưu thành số 9 chữ số (`912345678` -> `"0912345678"`), hỗ trợ cell kiểu richText/formula/hyperlink của `exceljs`.
      - Khử trùng lặp SĐT trong cùng file tải lên.
      - Nếu SĐT thuộc `TEACHER`/`ASSISTANT` trong tenant -> ghi lỗi dòng vào `errors[]`, bỏ qua không ghi đè.
      - Nếu SĐT đã là `STUDENT` trong `tenantId` -> giữ nguyên mật khẩu hiện tại, không ép đổi mật khẩu, tự động upsert `Enrollment` sang `ACTIVE`.
      - Nếu SĐT chưa có trong `tenantId` -> tạo `User` mới với mật khẩu từ cột (mặc định `"123456"`), `mustChangePassword = true`, và `Enrollment` `ACTIVE`.
      - Trả về `{ totalRows, createdCount, enrolledExistingCount, skippedDuplicateInFileCount, errors: Array<{ row: number; phone?: string; reason: string }> }`.

- [ ] **Step 1: Viết `tests/modules/courses/roster.test.ts` (bao phủ Review Focus #1, #2, #5)**
- [ ] **Step 2: Chạy test xác nhận RED** (`npm test -- tests/modules/courses/roster.test.ts`)
- [ ] **Step 3: Triển khai `src/modules/courses/roster.ts`**
- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**
- [ ] **Step 5: Commit** (`feat(courses): add class join codes, roster approvals, password reset, and Excel import`)

---

### Task 3: Cây Học liệu (`Term → Chapter → Lesson`), YouTube/R2 Assets & Kiểm soát Truy cập Học sinh

**Files:**
- Create: `src/modules/courses/youtube.ts`
- Create: `src/modules/courses/curriculum.ts`
- Test: `tests/modules/courses/curriculum.test.ts`

**Interfaces:**
- Consumes: `db`, `createPresignedDownloadUrlForTenant`, `CourseError` subclasses.
- Produces:
  - `src/modules/courses/youtube.ts`:
    - `export function extractYoutubeVideoId(rawUrl: string): string` (nhận `watch?v=`, `youtu.be/`, `embed/`, `shorts/`, kiểm tra 11 ký tự ID hợp lệ `[A-Za-z0-9_-]{11}`, ném `CourseValidationError` nếu sai domain hoặc `javascript:`/`data:` — **Review Focus #4**).
    - `export function buildYoutubeEmbedUrl(videoIdOrUrl: string): string` → `https://www.youtube-nocookie.com/embed/${id}?rel=0`.
  - `src/modules/courses/curriculum.ts`:
    - Teacher CRUD (mọi hàm đều xác minh quyền sở hữu thông qua `tenantId` trước khi ghi — **Review Focus #3**):
      - `createTerm`, `updateTerm`, `deleteTerm`
      - `createChapter`, `updateChapter`, `deleteChapter` (gồm `unlockLocked`, `isFreePreview`, `isPublished`)
      - `createLesson`, `updateLesson`, `deleteLesson` (gồm `contentNote`, `isFreePreview`, `isPublished`)
      - `addLessonDocument(db, { tenantId, lessonId, title, r2Key, allowDownload? })` (bắt buộc `r2Key.startsWith(\`tenants/${tenantId}/lessons/\`)`, ném `CourseAccessError`/`CourseValidationError` nếu sai), `deleteLessonDocument`
      - `addLessonVideo(db, { tenantId, lessonId, title, youtubeUrl })` (chuẩn hóa qua `extractYoutubeVideoId`), `deleteLessonVideo`
    - Student Read & Guard:
      - `getStudentCourseCurriculum(db, { tenantId, userId, classGroupId })`: kiểm tra `Enrollment.status === "ACTIVE"` (và `classGroup.isActive === true`, `course.isPublished === true`), chỉ trả các `Term`/`Chapter`/`Lesson` có `isPublished === true`, sắp xếp theo `sortOrder ASC, createdAt ASC`, ẩn `r2Key` raw và đánh dấu `isLocked` nếu `chapter.unlockLocked === true`.
      - `getAuthorizedLessonDocumentUrl(db, { tenantId, userId, role, documentId })`:
        - Nếu `role === "TEACHER"`: chỉ kiểm tra `document.lesson.chapter.term.course.tenantId === tenantId`.
        - Nếu `role === "STUDENT"`: kiểm tra học sinh có ít nhất 1 `Enrollment` `ACTIVE` vào `Course` chứa bài học đó (lớp `isActive`, khóa học/kỳ/chương/bài đều `isPublished` và `!chapter.unlockLocked`), rồi trả về `{ url: await createPresignedDownloadUrlForTenant(tenantId, doc.r2Key), allowDownload: doc.allowDownload, title: doc.title }`.

- [ ] **Step 1: Viết `tests/modules/courses/curriculum.test.ts` (bao phủ Review Focus #3, #4)**
- [ ] **Step 2: Chạy test xác nhận RED** (`npm test -- tests/modules/courses/curriculum.test.ts`)
- [ ] **Step 3: Triển khai `youtube.ts` và `curriculum.ts`**
- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**
- [ ] **Step 5: Commit** (`feat(curriculum): add Term-Chapter-Lesson tree, YouTube validation, and R2 lesson document guard`)

---

### Task 4: Hệ thống API Quản trị & Giao diện Cô giáo (`/admin/courses/*`)

**Files:**
- Modify: `src/app/(admin)/admin/layout.tsx` (kích hoạt link `"Khóa & Lớp học"` -> `/admin/courses`, nhận diện active state qua client nav hoặc layout)
- Create API routes:
  - `src/app/api/admin/courses/route.ts` (`GET`, `POST`)
  - `src/app/api/admin/courses/[courseId]/route.ts` (`GET`, `PATCH`)
  - `src/app/api/admin/courses/[courseId]/class-groups/route.ts` (`POST`)
  - `src/app/api/admin/courses/[courseId]/terms/route.ts` (`POST`)
  - `src/app/api/admin/class-groups/[classGroupId]/route.ts` (`PATCH`)
  - `src/app/api/admin/class-groups/[classGroupId]/enrollments/route.ts` (`GET`, `POST` approve, `PATCH` status)
  - `src/app/api/admin/class-groups/[classGroupId]/import-excel/route.ts` (`POST` multipart `.xlsx` max `5MB`)
  - `src/app/api/admin/class-groups/[classGroupId]/import-template/route.ts` (`GET` trả file `.xlsx` mẫu)
  - `src/app/api/admin/class-groups/[classGroupId]/reset-password/route.ts` (`POST`)
  - `src/app/api/admin/curriculum/terms/[termId]/route.ts` (`PATCH`, `DELETE`), `terms/[termId]/chapters/route.ts` (`POST`)
  - `src/app/api/admin/curriculum/chapters/[chapterId]/route.ts` (`PATCH`, `DELETE`), `chapters/[chapterId]/lessons/route.ts` (`POST`)
  - `src/app/api/admin/curriculum/lessons/[lessonId]/route.ts` (`PATCH`, `DELETE`), `lessons/[lessonId]/documents/route.ts` (`POST`), `lessons/[lessonId]/videos/route.ts` (`POST`)
  - `src/app/api/admin/curriculum/documents/[documentId]/route.ts` (`DELETE`), `videos/[videoId]/route.ts` (`DELETE`)
- Create UI pages & client components:
  - `src/app/(admin)/admin/courses/page.tsx` & `_components/CoursesDashboard.tsx` (tạo Khóa học mới, danh sách Khóa + các Lớp/Ca + Mã lớp copy nhanh)
  - `src/app/(admin)/admin/courses/[courseId]/page.tsx` & `_components/{CourseDetailManager,ClassRosterPanel,CurriculumTreePanel}.tsx` (2 tab gọn: **Lớp học & Danh sách HS** — duyệt từng em/tất cả, tìm kiếm, Reset MK 1-click, tải file mẫu + upload Excel báo cáo kết quả từng dòng; và **Cây Học liệu** — thêm Học kỳ/Chương/Bài học, upload PDF/Ảnh trực tiếp R2 qua `/api/storage/presign` với `purpose: "LESSON_ASSET"`, gắn link YouTube).

- [ ] **Step 1: Viết kiểm thử tích hợp API cho Teacher Admin & IDOR chéo tenant (`tests/app/api/phase2-admin-routes.test.ts`)**
- [ ] **Step 2: Chạy test xác nhận RED**
- [ ] **Step 3: Triển khai toàn bộ API routes + giao diện `/admin/courses` & cập nhật `admin/layout.tsx`**
- [ ] **Step 4: Chạy test xác nhận GREEN, `npx tsc --noEmit`, `npm run build`**
- [ ] **Step 5: Commit** (`feat(admin): add teacher course, roster, Excel import, and curriculum management UI/API`)

---

### Task 5: Cổng Học tập của Học sinh (`/student`, `/student/classes/[classGroupId]`) & Chốt Phase 2

**Files:**
- Create: `src/app/api/student/join-class/route.ts` (`POST`)
- Create: `src/app/api/student/documents/[documentId]/url/route.ts` (`GET`)
- Modify: `src/app/(student)/student/page.tsx` (Form nhập Mã lớp + Danh sách lớp đã tham gia hiển thị trạng thái `Đang học` / `Chờ duyệt` / `Tạm khóa`)
- Create: `src/app/(student)/student/classes/[classGroupId]/page.tsx` & `_components/StudentCourseViewer.tsx` (bố cục mobile-first + sidebar desktop `Học kỳ → Chương → Bài học`, hiển thị ghi chú bài học, trình phát YouTube `youtube-nocookie`, danh sách tài liệu mở xem PDF/ảnh trực tiếp qua `/api/student/documents/[documentId]/url`)
- Create: `src/app/(student)/student/_components/JoinClassForm.tsx`
- Test: `tests/app/api/phase2-student-routes.test.ts`
- Modify: `docs/STATUS.md`

- [ ] **Step 1: Viết kiểm thử route học sinh (`tests/app/api/phase2-student-routes.test.ts` — tham gia mã lớp, lấy URL tài liệu hợp lệ, chặn học sinh chưa được duyệt/khác tenant)**
- [ ] **Step 2: Chạy test xác nhận RED**
- [ ] **Step 3: Triển khai API & giao diện `/student` + `/student/classes/[classGroupId]`, cập nhật `docs/STATUS.md` (<80 dòng, đánh dấu Phase 2 `[x]` và prompt Phase 3)**
- [ ] **Step 4: Chạy toàn bộ test (`npm test`), `npx tsc --noEmit`, `npm run build` xác nhận xanh 100%**
- [ ] **Step 5: Commit hoàn tất Phase 2** (`feat(student): add join-by-code, curriculum viewer, and complete Phase 2`)
