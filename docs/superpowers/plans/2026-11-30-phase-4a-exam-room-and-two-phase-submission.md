# Phase 4A: Phòng thi 2 khung, Lưu nháp 2 tầng & Máy trạng thái 2 pha Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng máy trạng thái phiên làm bài 2 pha (`IN_PROGRESS` → `MCQ_LOCKED_UPLOADING_ESSAY` → `WAITING_ESSAY`/`GRADED`), lưu nháp 2 tầng (`localStorage` tức thời + PostgreSQL sync mỗi 45 giây), giãn tải nộp bài `0–8s` với cửa sổ ân hạn `30s` trên server, tự chốt bài mồ côi quá hạn `+60s`, chống gian lận chuyển tab (kèm miễn trừ Camera/bù giờ), nối danh sách đề thi vào cổng học tập học sinh (`/student/classes/[classGroupId]`), và giao diện Phòng thi 2 khung PC/Mobile (`/student/exams/[examId]`) kèm nút `±` Phần III và thanh tiến độ dính đáy mobile.

**Architecture:** Toàn bộ nghiệp vụ phiên thi đặt trong `src/modules/exams/attempts.ts` (thuần `PrismaClient` + `tenantId` để test trực tiếp trên Vitest + PGlite PostgreSQL). Tái sử dụng nguyên vẹn `gradeExamObjectiveAnswers` (`@/modules/exams/grading`), `resolveClassExamWindow` & `evaluateSolutionRevealAccess` (`@/modules/exams/schedule`), `getStudentExamSafeAccess` (`@/modules/exams/service`), `requireTenantApiSession` (`@/modules/tenant/api-auth`), và `studentAnswersPayloadSchema` (`@/modules/exams/schema`). Tầng UI phòng thi (`/student/exams/[examId]`) tách thành workspace 2 khung thích ứng thiết bị và tuân thủ **Rule #9** (`impeccable`, `ui-ux-pro-max`, `design-taste-frontend`). Phần upload ảnh bài tự luận Phần IV và giao diện Cô chấm 3 cột nằm ở **Phase 4B** (`2026-11-30-phase-4b-essay-upload-and-teacher-grading.md`).

**Tech Stack:** Next.js 15 (`--turbopack`, App Router, TypeScript strict), React 19, Prisma 6 (`@prisma/client`), Zod 3, Tailwind CSS v4, `lucide-react`, Cloudflare R2 (`@aws-sdk/s3-request-presigner`), Vitest 3.

**Spec:** `docs/superpowers/specs/2026-11-29-web-cham-bai-design.md` (Mục `5.0`, `5.2`, `5.3`, `5.5`, `5.6`)

## Global Constraints

- Mọi truy vấn và cập nhật `ExamAttempt`, `Exam`, `ClassGroup`, `Enrollment` **bắt buộc khóa chặt theo `tenantId`** và kiểm tra `userId === session.user.id` với `role === STUDENT`.
- Không sửa `prisma/schema.prisma` (bảng `ExamAttempt` và enum `AttemptStatus` đã có sẵn đầy đủ cột từ Phase 1.5).
- Khi đề `TIMED_EXAM` chạm `00:00` và có Phần IV (`essayUploadGraceMinutes > 0`): khóa cứng Phần I–III ngay lập tức (`MCQ_LOCKED_UPLOADING_ESSAY`); server từ chối mọi chỉnh sửa `answersJson` sau `mcqDeadlineAt + 30s`.
- Cửa sổ ân hạn nhận gói tự thu trên server là `30 giây` (`AUTO_SUBMIT_SERVER_GRACE_MS = 30_000`) cho jitter `0–8s` của trình duyệt; quá hạn hoàn tất `+60 giây` (`ORPHAN_FINALIZE_GRACE_MS = 60_000`), hệ thống tự động chốt bài mồ côi từ bản nháp gần nhất.
- Miễn trừ đếm chuyển tab / mất focus (`visibilitychange`, `blur`) trong suốt pha `MCQ_LOCKED_UPLOADING_ESSAY` và khi học sinh kích hoạt hộp thoại Camera/chọn ảnh (tối đa `90 giây`/lần).
- Khi `reveal.canReveal === false` (kể cả chế độ `ON_PASS_OR_MAX_ATTEMPTS`, `AFTER_ALL_GROUPS_CLOSE`, hay `isPublicTrial`), **tuyệt đối không** trả `answerKey`, `solutionPdfUrl`, `solutionYoutubeEmbedUrl` về client; chỉ trả điểm số & trạng thái `isCorrect` từng câu nếu được phép xem kết quả sau nộp bài.
- Trước khi tạo hoặc sửa giao diện trong `src/app/**` (**Task 4**), bắt buộc đọc và áp dụng `impeccable`, `ui-ux-pro-max`, và `design-taste-frontend`/`frontend-design` theo Rule #9 của `AGENTS.md`.

## Review Focus

1. **Chỉnh sửa đáp án trắc nghiệm sau khi khóa pha 1 (`MCQ_LOCKED_UPLOADING_ESSAY` hoặc quá `mcqDeadlineAt + 30s`) (`Task 1`):** Học sinh hoặc script gửi request `PATCH .../draft` hoặc `POST .../submit` kèm `answersJson` mới khi đã khóa Phần I–III (hoặc quá `mcqDeadlineAt + 30s`) phải bị từ chối ghi đè `answersJson` (`403 MCQ_ALREADY_LOCKED` khi sync draft, hoặc dùng nguyên bản nháp đã lưu trên server khi quá hạn).
2. **Nộp trùng / Double-submit & Tự chốt bài mồ côi trước khi tính `maxAttempts` (`Task 1 & Task 2`):** Học sinh bấm nộp bài 2 lần liên tiếp (hoặc `beacon` + click) phải idempotent (trả về đúng kết quả đã chấm, không tạo thêm lượt hay trừ điểm); học sinh bị rớt mạng hẳn ở `IN_PROGRESS` quá `essayDeadlineAt + 60s` phải được tự chốt mồ côi (`autoScore` tính từ bản nháp cuối) trước khi mở màn hình xem lịch sử hoặc bắt đầu lượt thi mới.
3. **`hardCutoffAtClose` khi vào thi sát giờ đóng đề (`Task 1`):** Đề `durationMinutes = 60` mở `09:00–10:00` (`hardCutoffAtClose = true`), học sinh vào làm lúc `09:45` thì `mcqDeadlineAt` phải bị cắt trần tại `10:00` (chỉ còn 15 phút, không phải `10:45`), còn nếu có Phần IV với `essayUploadGraceMinutes = 5` thì `essayDeadlineAt = 10:05`.
4. **Miễn trừ chuyển tab không bị lợi dụng & `autoSubmitOnMaxTab` (`Task 2`):** Sự kiện rời tab xảy ra trong pha `MCQ_LOCKED_UPLOADING_ESSAY` hoặc trong cửa sổ miễn trừ Camera `<= 90s` chỉ ghi log `exempted: true` mà **không** tăng `tabSwitchCount`; sự kiện ngoài miễn trừ vượt `maxTabSwitches` khi `autoSubmitOnMaxTab = true` phải tự khóa/chốt bài ngay trên server.
5. **Cô lập Tenant & Ẩn đáp án khi chưa đạt `passScore` / chưa qua `AFTER_ALL_GROUPS_CLOSE` (`Task 3`):** Học sinh Tenant B gọi `/api/student/exams/[examId]/attempts*` của Tenant A bị chặn `403`/`404`; học sinh nộp bài `PRACTICE` đặt `ON_PASS_OR_MAX_ATTEMPTS` (`passScore = 8`, `maxAttempts = 3`) mới đạt `6.0` ở lượt 1 chỉ nhận được điểm + `itemResults` (`isCorrect`), tuyệt đối không nhận `answerKey` hay `solutionPdfUrl`.

---

## File Structure (Phase 4A)

- **Modify:**
  - `src/modules/exams/errors.ts` — Bổ sung helper lỗi nếu cần cho `ExamAttempt` (`409 ATTEMPT_CONFLICT`, `403 MCQ_ALREADY_LOCKED`)
  - `src/modules/courses/curriculum.ts` — Gắn danh sách `exams[]` đã phát hành (không ẩn theo `ClassExamOverride.isHidden`) vào mỗi `Lesson` trong `getStudentCourseCurriculum`
  - `src/app/(student)/student/classes/[classGroupId]/_components/StudentCourseViewer.tsx` — Hiển thị thẻ Đề thi / Luyện tập dưới mỗi Bài học + link tới `/student/exams/[examId]?classGroupId=...`
- **Create (Modules & Tests):**
  - `src/modules/exams/attempts.ts` — Máy trạng thái phiên thi (`startOrResumeExamAttempt`, `syncExamAttemptDraft`, `lockExamAttemptMcq`, `submitExamAttempt`, `recordAttemptTabEvent`, `finalizeExpiredOrphanAttempts`, `getStudentExamAttemptDetail`, `listStudentExamAttempts`)
  - `tests/modules/exams/attempts.test.ts`
- **Create (API Routes & Route Tests):**
  - `src/app/api/student/exams/[examId]/attempts/route.ts` (`GET` danh sách lượt làm của HS, `POST` bắt đầu/khôi phục phiên thi)
  - `src/app/api/student/attempts/[attemptId]/draft/route.ts` (`PATCH` đồng bộ nháp JSON mỗi 45s)
  - `src/app/api/student/attempts/[attemptId]/lock-mcq/route.ts` (`POST` khóa cứng Phần I–III lúc `00:00`)
  - `src/app/api/student/attempts/[attemptId]/submit/route.ts` (`POST` nộp bài hoàn tất + trả kết quả an toàn)
  - `src/app/api/student/attempts/[attemptId]/tab-event/route.ts` (`POST` ghi nhận rời tab & kiểm tra miễn trừ/autoSubmit)
  - `tests/app/api/phase4a-attempt-routes.test.ts`
- **Create (Student Exam Room UI):**
  - `src/app/(student)/student/exams/[examId]/page.tsx` — Server page nạp ngữ cảnh đề & phiên thi, bảo vệ bởi `requireActiveTenantShell`
  - `src/app/(student)/student/exams/[examId]/_components/{types,ExamRoomWorkspace,ExamPdfViewerPane,AnswerSheetPane,ExamTimerBar,ExamResultSummary}.tsx`
  - `src/app/(student)/student/exams/[examId]/_hooks/{useTwoTierExamDraft,useAntiCheatMonitor}.ts`
- **Update on Completion:**
  - `docs/STATUS.md`

---

### Task 1: Máy trạng thái Phiên thi, Tính Deadline & Lưu nháp 2 pha (`attempts.ts` — Phần 1)

**Files:**
- Modify: `src/modules/exams/errors.ts`
- Create: `src/modules/exams/attempts.ts`
- Test: `tests/modules/exams/attempts.test.ts`

**Interfaces:**
- Consumes: `db`, `AttemptStatus`, `ExamMode`, `EnrollmentStatus`, `UserRole` (`@prisma/client`), `studentAnswersPayloadSchema`, `hasPart4Questions` (`@/modules/exams/schema`), `gradeExamObjectiveAnswers` (`@/modules/exams/grading`), `resolveClassExamWindow`, `evaluateSolutionRevealAccess` (`@/modules/exams/schedule`), `validateExamR2Key`, `getStudentExamSafeAccess` (`@/modules/exams/service`).
- Produces (`src/modules/exams/attempts.ts`):
  - `export const AUTO_SUBMIT_SERVER_GRACE_MS = 30_000;`
  - `export const ORPHAN_FINALIZE_GRACE_MS = 60_000;`
  - `export function computeAttemptDeadlines(input: { startedAt: Date; mode: ExamMode; durationMinutes: number; hardCutoffAtClose: boolean; effectiveCloseAt: Date | null; hasPart4: boolean; essayUploadGraceMinutes: number }): { mcqDeadlineAt: Date | null; essayDeadlineAt: Date | null }`
  - `export async function finalizeExpiredOrphanAttempts(db, input: { tenantId: string; examId?: string; userId?: string; now?: Date }): Promise<number>` (quét & chốt atomic mọi phiên `IN_PROGRESS`/`MCQ_LOCKED_UPLOADING_ESSAY` quá `(essayDeadlineAt ?? mcqDeadlineAt) + 60s`).
  - `export async function startOrResumeExamAttempt(db, input: { tenantId: string; userId: string; examId: string; classGroupId?: string | null; now?: Date }): Promise<ExamAttemptSessionDto>` (tự động chốt bài mồ côi trước; nếu đang còn phiên mở hợp lệ thì resume; kiểm tra `window.availability === "OPEN"`, `attemptsUsed < exam.maxAttempts`; tạo `ExamAttempt` với `mcqDeadlineAt`, `essayDeadlineAt`, `classGroupId`).
  - `export async function syncExamAttemptDraft(db, input: { tenantId: string; userId: string; attemptId: string; answers: unknown; now?: Date }): Promise<{ id: string; status: AttemptStatus; updatedAt: Date }>` (**Review Focus #1:** chặn ghi đè `answersJson` khi `status !== IN_PROGRESS` hoặc `now > mcqDeadlineAt + 30s`).

- [ ] **Step 1: Viết `tests/modules/exams/attempts.test.ts` cho `computeAttemptDeadlines`, `startOrResumeExamAttempt`, `syncExamAttemptDraft` & `finalizeExpiredOrphanAttempts` (Review Focus #1, #2, #3)**

Kiểm thử:
1. `computeAttemptDeadlines` (**Review Focus #3**): `TIMED_EXAM` 60p vào làm lúc `09:45`, `closeAt = 10:00`, `hardCutoffAtClose = true`, có Phần IV + `5p` bù giờ → `mcqDeadlineAt = 10:00`, `essayDeadlineAt = 10:05`; `PRACTICE` → cả hai `null`.
2. `startOrResumeExamAttempt`: resume lại phiên `IN_PROGRESS` đang mở mà không tốn thêm lượt; chặn nếu hết `maxAttempts`, chưa tới giờ mở (`BEFORE_OPEN`), hoặc đã đóng (`CLOSED`).
3. `syncExamAttemptDraft` (**Review Focus #1**): từ chối với `403 MCQ_ALREADY_LOCKED` khi phiên đã ở `MCQ_LOCKED_UPLOADING_ESSAY` hoặc quá `mcqDeadlineAt + 30s`.
4. `finalizeExpiredOrphanAttempts` (**Review Focus #2**): phiên `IN_PROGRESS` đã lưu nháp trước đó và quá `essayDeadlineAt + 60s` được tự chốt thành `GRADED` (không Phần IV) hoặc `WAITING_ESSAY` (có Phần IV) với `autoScore` chuẩn xác; đồng thời giải phóng kiểm tra lượt thi kế tiếp.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/exams/attempts.test.ts`
Expected: FAIL do chưa có `src/modules/exams/attempts.ts`.

- [ ] **Step 3: Triển khai Phần 1 của `src/modules/exams/attempts.ts`**

Đảm bảo mọi truy vấn đều lọc `exam: { tenantId }` và `userId`, sử dụng `updateMany` có điều kiện trạng thái để tránh race condition khi nhiều request chạm cùng lúc.

- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**

Run: `npm test -- tests/modules/exams/attempts.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/exams/errors.ts src/modules/exams/attempts.ts tests/modules/exams/attempts.test.ts
git commit -m "feat(exams): add exam attempt lifecycle, deadlines, draft sync, and orphan finalizer"
```

---

### Task 2: Khóa pha Trắc nghiệm (`lockMcqPhase`), Nộp bài Idempotent (`submitExamAttempt`) & Anti-Cheat Miễn trừ Camera (`attempts.ts` — Phần 2)

**Files:**
- Modify: `src/modules/exams/attempts.ts`
- Modify: `tests/modules/exams/attempts.test.ts`

**Interfaces:**
- Produces (`src/modules/exams/attempts.ts`):
  - `export async function lockExamAttemptMcq(db, input: { tenantId: string; userId: string; attemptId: string; answers?: unknown; now?: Date }): Promise<ExamAttemptSessionDto>`:
    - Chỉ chuyển `IN_PROGRESS` → `MCQ_LOCKED_UPLOADING_ESSAY` nếu đề có Phần IV và `essayUploadGraceMinutes > 0`; nếu đề không có Phần IV hoặc `essayUploadGraceMinutes === 0` thì chốt nộp luôn (`submitExamAttempt`).
    - Chỉ chấp nhận `answers` mới khi `mcqDeadlineAt === null || now <= mcqDeadlineAt + 30_000`; nếu quá 30s thì giữ bản nháp `answersJson` đã sync gần nhất trên server!
    - Idempotent khi đã ở `MCQ_LOCKED_UPLOADING_ESSAY` hoặc đã nộp.
  - `export async function submitExamAttempt(db, input: { tenantId: string; userId: string; attemptId: string; answers?: unknown; now?: Date }): Promise<SubmittedAttemptResultDto>`:
    - Idempotent khi `status` đã là `SUBMITTED` / `WAITING_ESSAY` / `GRADED`.
    - Chỉ nhận `answers` mới nếu `status === IN_PROGRESS` và chưa quá `mcqDeadlineAt + 30s`; tuyệt đối không ghi đè `answersJson` nếu đang ở `MCQ_LOCKED_UPLOADING_ESSAY`.
    - Chấm điểm Phần I–III qua `gradeExamObjectiveAnswers`, cập nhật `autoScore`, `submittedAt`, `status = hasPart4 ? WAITING_ESSAY : GRADED`, `totalScore = hasPart4 ? null : autoScore`.
    - Trả kết quả an toàn theo `evaluateSolutionRevealAccess` (chỉ kèm `answerKey` / `solutionPdfUrl` / `solutionYoutubeEmbedUrl` khi `canReveal === true`; **Review Focus #5** chỉ trả `itemResults` gồm `{ part, questionNumber, score, maxScore, isCorrect, correctSubCount }` khi nộp bài xong mà chưa mở lời giải!).
  - `export async function recordAttemptTabEvent(db, input: { tenantId: string; userId: string; attemptId: string; eventType: "VISIBILITY_HIDDEN" | "WINDOW_BLUR" | "CAMERA_EXEMPTION_START" | "CAMERA_EXEMPTION_END"; isCameraExemption?: boolean; cameraExemptionStartedAt?: Date | null; now?: Date }): Promise<{ tabSwitchCount: number; maxTabSwitches: number; autoSubmitted: boolean; exempted: boolean; attemptStatus: AttemptStatus }>`:
    - **Review Focus #4:** Miễn trừ không tăng `tabSwitchCount` nếu `status === MCQ_LOCKED_UPLOADING_ESSAY` hoặc đang trong cửa sổ miễn trừ Camera hợp lệ (`<= 90s` tính từ `cameraExemptionStartedAt`).
    - Giới hạn tối đa `100` bản ghi trong `tabSwitchLogsJson` tránh phình JSON.
    - Nếu không miễn trừ và `newCount > exam.maxTabSwitches` khi `exam.autoSubmitOnMaxTab === true`: tự động khóa/chốt bài ngay trên server (`autoSubmitted: true`).
  - `export async function listStudentExamAttempts(db, input: { tenantId: string; userId: string; examId: string })` & `export async function getStudentExamAttemptDetail(db, input: { tenantId: string; userId: string; attemptId: string; now?: Date })`.

- [ ] **Step 1: Mở rộng `tests/modules/exams/attempts.test.ts` kiểm tra khóa pha 2, double-submit, anti-cheat & Review Focus #2, #4, #5**

Kiểm thử:
1. `lockExamAttemptMcq`: đề có Phần IV (`5p` grace) chuyển sang `MCQ_LOCKED_UPLOADING_ESSAY`, đặt `mcqLockedAt`, và từ chối chỉnh sửa Phần I–III sau đó; gọi lần 2 idempotent.
2. `submitExamAttempt` (**Review Focus #2 & #5**): nộp bài lần 1 chấm đúng điểm GDPT 2018; gọi nộp lần 2 trả đúng kết quả cũ không đổi; với `ON_PASS_OR_MAX_ATTEMPTS` (`passScore = 8`, `maxAttempts = 3`) khi đạt `6.0` trả `itemResults` + `reveal.canReveal = false`, `answerKey = null`, `solutionPdfUrl = null`; khi lượt 2 đạt `8.5` trả `reveal.canReveal = true` kèm `answerKey`!
3. `recordAttemptTabEvent` (**Review Focus #4**): `VISIBILITY_HIDDEN` trong pha `MCQ_LOCKED_UPLOADING_ESSAY` hoặc trong 90s mở Camera không tăng `tabSwitchCount`; vượt `maxTabSwitches` khi `autoSubmitOnMaxTab = true` tự chốt bài và trả `autoSubmitted: true`.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/exams/attempts.test.ts`
Expected: FAIL với các hàm mới chưa được export.

- [ ] **Step 3: Triển khai `lockExamAttemptMcq`, `submitExamAttempt`, `recordAttemptTabEvent`, `listStudentExamAttempts`, `getStudentExamAttemptDetail`**

Đảm bảo logic chấm & kiểm soát `canReveal` thống nhất 100% với `getStudentExamSafeAccess`.

- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**

Run: `npm test -- tests/modules/exams/attempts.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/exams/attempts.ts tests/modules/exams/attempts.test.ts
git commit -m "feat(exams): add 2-phase MCQ lock, idempotent submit, and camera-exempt anti-cheat"
```

---

### Task 3: Hệ thống API Phiên thi Học sinh & Nối Đề thi vào Cây Học liệu (`curriculum.ts` + `/api/student/attempts/*`)

**Files:**
- Modify: `src/modules/courses/curriculum.ts` (bổ sung `exams[]` vào `Lesson` trong `getStudentCourseCurriculum`, lọc đề đã phát hành và không bị `ClassExamOverride.isHidden`)
- Create: `src/app/api/student/exams/[examId]/attempts/route.ts`
- Create: `src/app/api/student/attempts/[attemptId]/draft/route.ts`
- Create: `src/app/api/student/attempts/[attemptId]/lock-mcq/route.ts`
- Create: `src/app/api/student/attempts/[attemptId]/submit/route.ts`
- Create: `src/app/api/student/attempts/[attemptId]/tab-event/route.ts`
- Test: `tests/app/api/phase4a-attempt-routes.test.ts`

**Interfaces:**
- Consumes: `requireTenantApiSession`, `parseRequiredJson`, `examErrorResponse`, `attempts.ts`.
- Produces:
  - `GET /api/student/exams/[examId]/attempts` — Danh sách các lượt làm bài của chính học sinh (gồm kết quả an toàn + số lượt còn lại).
  - `POST /api/student/exams/[examId]/attempts` — Bắt đầu lượt mới hoặc khôi phục lượt đang mở (`200`/`201`).
  - `PATCH /api/student/attempts/[attemptId]/draft` — Lưu nháp `answersJson` (`200`, `403` nếu đã khóa MCQ).
  - `POST /api/student/attempts/[attemptId]/lock-mcq` — Chốt pha trắc nghiệm khi chạm `00:00` (`200`).
  - `POST /api/student/attempts/[attemptId]/submit` — Nộp bài hoàn tất (`200`).
  - `POST /api/student/attempts/[attemptId]/tab-event` — Ghi nhận sự kiện chuyển tab/camera (`200`).
  - Mọi route đều chặn role khác `UserRole.STUDENT` với `403` và dùng `Cache-Control: no-store`.

- [ ] **Step 1: Viết `tests/app/api/phase4a-attempt-routes.test.ts` (gồm Review Focus #5 & Student Curriculum Exams)**

Kiểm thử:
1. `getStudentCourseCurriculum` trả danh sách `exams[]` thuộc bài học (ẩn đề chưa phát hành hoặc bị `ClassExamOverride.isHidden = true`).
2. Luồng HTTP đầy đủ: `POST /attempts` → `PATCH /draft` → `POST /lock-mcq` (nếu có Phần IV) → `PATCH /draft` bị từ chối `403` → `POST /submit` → `GET /attempts`.
3. **Review Focus #5:** Học sinh Tenant B hoặc học sinh chưa active trong lớp bị chặn `403`/`404`; `POST /submit` không lộ `answerKey` khi `canReveal === false`.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/app/api/phase4a-attempt-routes.test.ts`
Expected: FAIL do chưa có routes & field `exams` trên `getStudentCourseCurriculum`.

- [ ] **Step 3: Cập nhật `src/modules/courses/curriculum.ts` & tạo 5 API routes**

Giữ route handler mỏng, kiểm tra chặt `UserRole.STUDENT`, tái sử dụng `examErrorResponse`.

- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**

Run: `npm test -- tests/app/api/phase4a-attempt-routes.test.ts tests/modules/courses/curriculum.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/courses/curriculum.ts src/app/api/student/exams/[examId]/attempts/ src/app/api/student/attempts/ tests/app/api/phase4a-attempt-routes.test.ts
git commit -m "feat(exams): add student attempt API routes and expose lesson exams in curriculum"
```

---

### Task 4: Giao diện Phòng thi 2 khung PC/Mobile (`/student/exams/[examId]`), Lưu nháp 2 tầng & Nối Cổng Học sinh

> **Bắt buộc theo Rule #9 (`AGENTS.md`):** Trước khi viết bất kỳ dòng UI nào ở Task này, đọc và áp dụng các skill `impeccable`, `ui-ux-pro-max`, và `design-taste-frontend`/`frontend-design` để giữ đồng nhất hệ thiết kế học thuật sáng sủa (`#F8F7F4`, `#FFFFFF`, `#E4E3DD`, `#1D4ED8`), chữ rõ trên điện thoại dưới ánh đèn bàn, touch targets `>= 44px`, tiếng Việt tự nhiên.

**Files:**
- Modify: `src/app/(student)/student/classes/[classGroupId]/_components/StudentCourseViewer.tsx` (hiển thị mục Đề luyện tập / Kiểm tra trong bài học + link vào `/student/exams/[examId]?classGroupId=...`)
- Create: `src/app/(student)/student/exams/[examId]/page.tsx`
- Create: `src/app/(student)/student/exams/[examId]/_hooks/{useTwoTierExamDraft,useAntiCheatMonitor}.ts`
- Create: `src/app/(student)/student/exams/[examId]/_components/{types,ExamRoomWorkspace,ExamPdfViewerPane,AnswerSheetPane,ExamTimerBar,ExamResultSummary}.tsx`
- Modify: `docs/STATUS.md`

**Interfaces:**
- Consumes: `requireActiveTenantShell`, `getStudentExamSafeAccess`, `listStudentExamAttempts`, `/api/student/exams/[examId]/attempts`, `/api/student/attempts/[attemptId]/{draft,lock-mcq,submit,tab-event}`.
- Produces:
  - **Bố cục Phòng thi thích ứng thiết bị (`ExamRoomWorkspace`):**
    - **PC / Tablet ngang:** Chia 2 cột kéo/tùy chỉnh độ rộng (Trái: Đề PDF sắc nét chặn chuột phải/copy vùng đề — Phải: Đồng hồ 2 pha + Phiếu trả lời Phần I–IV).
    - **Điện thoại dọc:** Nửa trên là khung Đề PDF vuốt mượt, nửa dưới là ngăn Phiếu trả lời gọn nhẹ kèm **thanh tiến độ & nút nộp bài dính đáy màn hình** (`Đã làm X/Y câu · Nộp bài`).
    - **Phần III Trả lời ngắn:** Đặt nút **`±` (Đổi dấu âm/dương)** ngay cạnh ô nhập + gợi ý nhập số thập phân bằng dấu `,` hoặc `.`.
  - **Lưu nháp 2 tầng (`useTwoTierExamDraft`):**
    - Tầng 1: Ghi tức thời (`0ms`) vào `localStorage` (`wcb_draft_${tenantSlug}_${attemptId}`) kèm timestamp `updatedAt`; khi mở lại hoặc mất mạng F5 tự khôi phục bản mới hơn giữa `localStorage` và bản từ server.
    - Tầng 2: Tự đồng bộ JSON nhẹ lên `PATCH .../draft` mỗi **45 giây** khi có thay đổi (chỉ khi `status === IN_PROGRESS`).
  - **Đồng hồ 2 pha & Jitter `0–8s`:**
    - Chạm `00:00` ở `IN_PROGRESS`: lập tức khóa toàn bộ ô Phần I–III trên UI, gửi `lock-mcq` (nếu có Phần IV + grace > 0) hoặc `submit` (nếu không Phần IV) với độ trễ ngẫu nhiên `0–8.000ms` kèm banner rõ ràng *"Đã khóa phần Trắc nghiệm — Bạn còn MM:SS để chụp & tải ảnh bài Tự luận"*.
  - **Chống gian lận (`useAntiCheatMonitor`):**
    - Lắng nghe `visibilitychange` / `blur`, tạm ngưng đếm trong pha `MCQ_LOCKED_UPLOADING_ESSAY` và khi đang bật cờ Camera exemption (`90s` — sẵn sàng kết nối nút chụp ảnh ở Phase 4B).
  - **Màn hình Kết quả (`ExamResultSummary`):**
    - Hiển thị tổng điểm (hoặc *"Đang chờ chấm Tự luận"*), điểm từng phần I–III, danh sách đúng/sai từng câu, nút làm lại (nếu còn lượt), và **chỉ** hiện đáp án đúng + link xem PDF lời giải / YouTube chữa đề khi `reveal.canReveal === true` (hiển thị lý do rõ ràng nếu khóa theo `ON_PASS_OR_MAX_ATTEMPTS`, `AFTER_ALL_GROUPS_CLOSE`, hay `isPublicTrial` Freemium).

- [ ] **Step 1: Đọc & áp dụng các skill UI (`impeccable`, `ui-ux-pro-max`, `design-taste-frontend`)**

Nắm chuẩn thiết kế phòng thi mobile + desktop (chống mỏi mắt, độ tương phản cao, thanh dính đáy không che nội dung).

- [ ] **Step 2: Nối danh sách đề thi trong `StudentCourseViewer.tsx` sang `/student/exams/[examId]`**

Hiển thị rõ tên đề, chế độ (`Luyện tập` / `Tính giờ`), thời lượng, và nút `"Làm bài"` / `"Xem kết quả"`.

- [ ] **Step 3: Xây dựng Hooks (`useTwoTierExamDraft`, `useAntiCheatMonitor`) & Components Phòng thi (`/student/exams/[examId]`)**

Giữ từng component gọn (`< 300` dòng mỗi file nếu có thể), tách rõ phần PDF, phần Phiếu trả lời (có nút `±` Phần III), thanh đồng hồ 2 pha, và phần Tổng kết điểm.

- [ ] **Step 4: Chạy toàn bộ kiểm thử, typecheck & production build**

Run: `npm test && npx tsc --noEmit && npm run build`
Expected: PASS 100%, `tsc` 0 errors, `next build --turbopack` exit 0.

- [ ] **Step 5: Cập nhật `docs/STATUS.md` bàn giao sang Phase 4B & Commit**

Cập nhật `docs/STATUS.md` ghi rõ Phase 4A hoàn tất, key exports của `attempts.ts` & các route mới, và đặt prompt mở đầu chỉ thẳng tới Plan Phase 4B.

```bash
git add src/ docs/STATUS.md
git commit -m "feat(exams): add 2-pane exam room UI, 2-tier draft sync, 2-phase timer, and complete Phase 4A"
```
