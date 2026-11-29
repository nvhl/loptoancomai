# Phase 4B: Upload Ảnh Tự luận WebP & Giao diện Cô Chấm 3 Cột Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hoàn thiện phân hệ Phần IV Tự luận: học sinh chụp/chọn tối đa `10` ảnh bài làm từ điện thoại/máy tính (tự xoay chuẩn EXIF, nén WebP tối đa `1800px`, tải thẳng lên R2 qua `ESSAY_PHOTO`, miễn trừ đếm chuyển tab `90s` khi mở Camera/chọn ảnh và trong pha `MCQ_LOCKED_UPLOADING_ESSAY`), kèm Giao diện Cô giáo chấm bài tự luận 3 cột (`/admin/exams/[examId]/grading`: Danh sách bài nộp – Khung phóng to/kéo/xoay 90° – Nhập điểm từng câu Phần IV & Lời phê + *"Lưu & Chuyển bài tiếp"*) và hiển thị điểm/lời phê tự luận sau khi cô chấm.

**Architecture:** Mở rộng `src/modules/exams/attempts.ts` (hoặc tách module chuyên biệt `src/modules/exams/essay-grading.ts`) xử lý danh sách ảnh bài làm (`essayPhotoKeysJson`), kiểm tra chặt prefix `tenants/${tenantId}/essays/` và hạn chót `essayDeadlineAt + 30s`, cùng nghiệp vụ cô chấm điểm Phần IV (`essayScoresJson`, `essayScore`, `totalScore`, `teacherComment`, chuyển `WAITING_ESSAY` → `GRADED`). Phía trình duyệt dùng helper thuần `src/lib/image-compress.ts` (`createImageBitmap` + `<canvas>`) nén ảnh chuẩn WebP trước khi PUT lên R2 Presigned URL. Toàn bộ giao diện mới dưới `src/app/**` tuân thủ **Rule #9** (`impeccable`, `ui-ux-pro-max`, `design-taste-frontend`).

**Tech Stack:** Next.js 15 (`--turbopack`, App Router, TypeScript strict), React 19, Prisma 6 (`@prisma/client`), Zod 3, Tailwind CSS v4, `lucide-react`, Cloudflare R2 (`@aws-sdk/s3-request-presigner`), Vitest 3.

**Spec:** `docs/superpowers/specs/2026-11-29-web-cham-bai-design.md` (Mục `5.0`, `5.5` Phần IV, `5.6` Chống gian lận miễn trừ Camera)

**Prerequisite:** Hoàn thành Phase 4A (`2026-11-30-phase-4a-exam-room-and-two-phase-submission.md`).

## Global Constraints

- Mọi truy vấn và cập nhật `ExamAttempt`, `Exam`, ảnh R2 **bắt buộc khóa theo `tenantId`**.
- Không sửa `prisma/schema.prisma`.
- Không làm công cụ vẽ bút đỏ/canvas đè lên ảnh tự luận ở Đợt 1 (Spec Mục `2.2` Non-Goals): cô xem ảnh phóng to/kéo/xoay `90°`, nhập điểm từng câu Phần IV và gõ lời phê bằng chữ.
- Tối đa **`10` ảnh** cho mỗi `ExamAttempt` (`MAX_ESSAY_PHOTOS = 10`); mỗi ảnh dùng purpose `ESSAY_PHOTO` (tối đa 2MB, MIME `image/webp | image/jpeg | image/png`), key bắt buộc bắt đầu bằng `tenants/${tenantId}/essays/`.
- Học sinh chỉ được thêm/xóa `essayPhotoKeysJson` khi phiên đang ở `IN_PROGRESS` hoặc `MCQ_LOCKED_UPLOADING_ESSAY` và chưa quá `(essayDeadlineAt ?? mcqDeadlineAt) + 30s` (nếu là `TIMED_EXAM`).
- Khi học sinh bấm nút chụp/chọn ảnh Phần IV ở trạng thái `IN_PROGRESS`, bật cửa sổ miễn trừ Camera tối đa `90 giây` trên `useAntiCheatMonitor` trước khi mở hộp thoại chọn ảnh (`<input type="file" capture="environment">`).
- Trước khi tạo hoặc sửa UI trong `src/app/**` (**Task 3 & Task 4**), bắt buộc đọc và áp dụng `impeccable`, `ui-ux-pro-max`, và `design-taste-frontend`/`frontend-design` theo Rule #9 của `AGENTS.md`.

## Review Focus

1. **Quá số lượng 10 ảnh hoặc chèn key R2 sai prefix / của Tenant khác (`Task 1`):** Gửi mảng `11` key hoặc key thuộc `tenants/${tenantA}/essays/...` hay `tenants/${tenantB}/exams/...` lên `PUT /api/student/attempts/[attemptId]/essays` phải bị từ chối `400`/`403`.
2. **Tải/xóa ảnh tự luận sau khi đã nộp bài hoặc hết cửa sổ bù giờ (`Task 1`):** Khi `attempt.status` đã là `WAITING_ESSAY`/`GRADED`/`SUBMITTED` hoặc `now > essayDeadlineAt + 30s`, mọi request cập nhật ảnh Phần IV đều bị từ chối `403`.
3. **Điểm tự luận vượt `maxScore` của câu Phần IV hoặc thiếu/thừa câu (`Task 2`):** Cô nhập điểm âm (`-0.5`), `NaN`, vượt quá `question.maxScore` (VD `2.5` cho câu tối đa `2.0đ`), hoặc chấm điểm cho đề không có Phần IV đều phải bị chặn `400`, đồng thời `totalScore = roundScore((autoScore ?? 0) + essayScore)` chính xác không lệch float.
4. **Cập nhật ảnh bài làm không làm hỏng/xóa `answersJson` trắc nghiệm đã khóa (`Task 1`):** Trong pha `MCQ_LOCKED_UPLOADING_ESSAY`, thao tác upload/xóa ảnh Phần IV chỉ chạm vào `essayPhotoKeysJson`, giữ nguyên `answersJson`, `mcqLockedAt` và `autoScore`.
5. **Cô giáo Tenant B truy cập ảnh hoặc chấm bài của Tenant A (`Task 2`):** Gọi `GET /api/admin/exams/[examId]/submissions` hoặc `PATCH /api/admin/exams/[examId]/submissions/[attemptId]/grade` chéo tenant phải trả `404`/`403`.

---

## File Structure (Phase 4B)

- **Modify & Create (Modules & Helpers & Tests):**
  - `src/modules/exams/service.ts` — Mở rộng `validateExamR2Key` nhận `folder: "exams" | "solutions" | "essays"`
  - `src/modules/exams/attempts.ts` — Mở rộng `ATTEMPT_SESSION_SELECT`, `ATTEMPT_DETAIL_SELECT`, `ExamAttemptSessionDto`, `SubmittedAttemptResultDto` để trả thêm `essayPhotoKeys`, `essayPhotoUrls`, `essayScores` khi resume/xem lại bài
  - `src/modules/exams/essay-grading.ts` — Nghiệp vụ ảnh bài tự luận (`updateStudentAttemptEssayPhotos`, `getStudentAttemptEssayPhotoUrls`) & chấm tự luận 3 cột (`listTeacherExamSubmissions`, `getTeacherSubmissionDetail`, `gradeTeacherEssaySubmission`), tự động gọi `finalizeExpiredOrphanAttempts` trước khi liệt kê bài nộp
  - `src/lib/image-compress.ts` — Helper nén ảnh phía client (`compressEssayImageToWebP`: EXIF orientation + max dimension `1800px` + WebP quality tuning)
  - `tests/modules/exams/essay-grading.test.ts`
- **Create (API Routes & Route Tests):**
  - `src/app/api/student/attempts/[attemptId]/essays/route.ts` (`PUT` cập nhật danh sách `essayPhotoKeysJson` & cấp lại URL xem ảnh)
  - `src/app/api/admin/exams/[examId]/submissions/route.ts` (`GET` danh sách bài nộp của đề kèm bộ lọc lớp/trạng thái)
  - `src/app/api/admin/exams/[examId]/submissions/[attemptId]/grade/route.ts` (`GET` chi tiết bài nộp + signed URLs ảnh tự luận, `PATCH` lưu điểm từng câu Phần IV & lời phê)
  - `tests/app/api/phase4b-essay-routes.test.ts`
- **Modify & Create (Student & Admin UI):**
  - `src/app/(student)/student/exams/[examId]/{page.tsx,_components/types.ts}` — Nối dữ liệu `essayPhotoKeys`, `essayPhotoUrls`, `essayScores` qua server serialization & DTO
  - `src/app/(student)/student/exams/[examId]/_components/{EssayPhotoUploader,AnswerSheetPane,ExamRoomWorkspace,ExamResultSummary}.tsx` — Truyền `EssayPhotoUploader` vào `part4Slot` của `AnswerSheetPane` + kết nối `beginCameraExemption(90_000)`/`endCameraExemption()` từ `useAntiCheatMonitor` (hiện trong cả `IN_PROGRESS` lẫn `MCQ_LOCKED_UPLOADING_ESSAY`) & hiển thị ảnh/điểm tự luận/lời phê trên màn hình Kết quả
  - `src/app/(admin)/admin/exams/_components/{ExamsListDashboard,ExamBuilderWorkspace}.tsx` — Thêm nút `"Chấm bài & Tự luận"` đi tới `/admin/exams/[examId]/grading`
  - `src/app/(admin)/admin/exams/[examId]/grading/page.tsx` & `_components/{types,EssayGradingWorkspace,EssayImageCanvas}.tsx` — Giao diện Cô giáo chấm bài 3 cột (Danh sách – Phóng to/Kéo/Xoay 90° – Nhập điểm & Lời phê + *"Lưu & Chuyển bài tiếp"*)
- **Update on Completion:**
  - `docs/STATUS.md`

---

### Task 1: Quản lý Ảnh Tự luận Phần IV (`essay-grading.ts` Phần 1) & API Học sinh

**Files:**
- Modify: `src/modules/exams/service.ts` (mở rộng `folder: "exams" | "solutions" | "essays"` trên `validateExamR2Key`)
- Create: `src/modules/exams/essay-grading.ts`
- Create: `src/app/api/student/attempts/[attemptId]/essays/route.ts`
- Test: `tests/modules/exams/essay-grading.test.ts`

**Interfaces:**
- Consumes: `db`, `AttemptStatus`, `UserRole`, `AUTO_SUBMIT_SERVER_GRACE_MS` (`@/modules/exams/attempts`), `requireTenantId`, `requireEntityId`, `normalizeQuestionsSchemaFromDb` (`@/modules/exams/student-context`), `validateExamR2Key` (`@/modules/exams/service`), `createPresignedDownloadUrlForTenant` (`@/modules/storage/r2`), `requireTenantApiSession`, `examErrorResponse`.
- Produces (`src/modules/exams/essay-grading.ts`):
  - `export const MAX_ESSAY_PHOTOS = 10;`
  - `export async function updateStudentAttemptEssayPhotos(db, input: { tenantId: string; userId: string; attemptId: string; photoKeys: string[]; now?: Date }): Promise<{ attemptId: string; essayPhotoKeys: string[]; photoUrls: Array<{ key: string; url: string }> }>`
    - Kiểm tra `attempt` thuộc đúng `tenantId` & `userId`.
    - Chỉ cho phép khi `status` là `IN_PROGRESS` hoặc `MCQ_LOCKED_UPLOADING_ESSAY`, đề có Phần IV (`hasPart4`), và `now <= (essayDeadlineAt ?? mcqDeadlineAt) + 30_000` (nếu là `TIMED_EXAM`).
    - Kiểm tra tối đa `10` ảnh, khử trùng lặp giữ nguyên thứ tự, mọi key phải bắt đầu bằng `tenants/${tenantId}/essays/` (**Review Focus #1, #2, #4**).
    - Dùng `updateMany` kèm guard trạng thái; cấp signed GET URLs để học sinh xem lại ảnh vừa tải lên.

- [ ] **Step 1: Viết `tests/modules/exams/essay-grading.test.ts` cho Phần 1 (Review Focus #1, #2, #4)**

Kiểm thử:
1. Gắn 1–10 ảnh hợp lệ (`tenants/${tenantId}/essays/...`) trong pha `IN_PROGRESS` và trong pha `MCQ_LOCKED_UPLOADING_ESSAY` thành công mà không làm thay đổi `answersJson`.
2. **Review Focus #1:** Gắn `11` ảnh hoặc key của Tenant khác / key prefix `exams/` bị từ chối `400`/`403`.
3. **Review Focus #2:** Gắn ảnh sau khi đã `WAITING_ESSAY` hoặc quá `essayDeadlineAt + 30s` bị từ chối `403`.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/exams/essay-grading.test.ts`
Expected: FAIL do chưa có `src/modules/exams/essay-grading.ts`.

- [ ] **Step 3: Triển khai Phần 1 của `src/modules/exams/essay-grading.ts` và route `PUT /api/student/attempts/[attemptId]/essays`**

Kiểm tra chặt `UserRole.STUDENT` và prefix R2 `essays`.

- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**

Run: `npm test -- tests/modules/exams/essay-grading.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/exams/service.ts src/modules/exams/essay-grading.ts src/app/api/student/attempts/[attemptId]/essays/route.ts tests/modules/exams/essay-grading.test.ts
git commit -m "feat(exams): add student Part IV essay photo R2 management and deadline guards"
```

---

### Task 2: Nghiệp vụ Chấm Tự luận cho Cô giáo (`essay-grading.ts` Phần 2) & Admin Grading APIs

**Files:**
- Modify: `src/modules/exams/essay-grading.ts`
- Modify: `src/modules/exams/attempts.ts` (mở rộng `ATTEMPT_SESSION_SELECT`, `ATTEMPT_DETAIL_SELECT`, `ExamAttemptSessionDto`, `SubmittedAttemptResultDto` trả `essayPhotoKeys`, `essayPhotoUrls`, `essayScores` trong `startOrResumeExamAttempt`, `getStudentExamAttemptDetail` và `submitExamAttempt`)
- Modify: `src/app/(student)/student/exams/[examId]/{page.tsx,_components/types.ts}` (cập nhật serialization & client DTO types cho `essayPhotoKeys`, `essayPhotoUrls`, `essayScores`)
- Create: `src/app/api/admin/exams/[examId]/submissions/route.ts`
- Create: `src/app/api/admin/exams/[examId]/submissions/[attemptId]/grade/route.ts`
- Modify: `tests/modules/exams/essay-grading.test.ts`
- Create: `tests/app/api/phase4b-essay-routes.test.ts`

**Interfaces:**
- Consumes: `finalizeExpiredOrphanAttempts` (`@/modules/exams/attempts`), `roundScore`, `ExamQuestionsSchema` (`@/modules/exams/schema`), `requireTeacherApiSession`, `parseRequiredJson`.
- Produces (`src/modules/exams/essay-grading.ts`):
  - `export async function listTeacherExamSubmissions(db, input: { tenantId: string; examId: string; statusFilter?: "WAITING_ESSAY" | "GRADED" | "ALL"; classGroupId?: string; now?: Date })` (gọi `finalizeExpiredOrphanAttempts` trước để không sót bài hết giờ mất mạng; sắp xếp `WAITING_ESSAY` lên đầu).
  - `export async function getTeacherSubmissionDetail(db, input: { tenantId: string; examId: string; attemptId: string })` (trả thông tin HS, lớp, trạng thái, `autoScore`, `essayScore`, `totalScore`, `teacherComment`, danh sách câu `part4`, `essayScores`, và signed URLs cho toàn bộ `essayPhotoKeys`).
  - `export async function gradeTeacherEssaySubmission(db, input: { tenantId: string; examId: string; attemptId: string; essayScores: Record<string, number>; teacherComment?: string | null })` (**Review Focus #3, #5**):
    - Kiểm tra `exam` & `attempt` thuộc `tenantId`, đề phải có câu Phần IV, không chấm đè phiên đang `IN_PROGRESS` / `MCQ_LOCKED_UPLOADING_ESSAY` (hoặc auto-finalize trước nếu đã quá hạn).
    - Kiểm tra mọi key khớp `questionsSchema.part4`, `0 <= score <= question.maxScore`, tính `essayScore = sum`, `totalScore = roundScore((autoScore ?? 0) + essayScore)`, cập nhật `status = AttemptStatus.GRADED`, `teacherComment`.

- [ ] **Step 1: Viết tests trong `tests/modules/exams/essay-grading.test.ts` & `tests/app/api/phase4b-essay-routes.test.ts` (Review Focus #3, #5)**

Kiểm thử:
1. `listTeacherExamSubmissions`: tự chốt bài mồ côi quá hạn rồi liệt kê `WAITING_ESSAY` trước `GRADED`; lọc được theo `classGroupId` và `statusFilter`.
2. `gradeTeacherEssaySubmission` (**Review Focus #3**): nhập điểm từng câu Phần IV hợp lệ → tính `essayScore` & `totalScore = autoScore + essayScore`, chuyển trạng thái sang `GRADED`, lưu `teacherComment`; từ chối điểm `< 0`, điểm `> maxScore`, hoặc thiếu câu Phần IV.
3. **Review Focus #5:** Cô Tenant B gọi `/api/admin/exams/[examId]/submissions*` của Tenant A bị từ chối `404`; học sinh gọi endpoint chấm của cô bị chặn `403`.
4. Học sinh sau khi được cô chấm (`GRADED`) gọi xem lại chi tiết lượt thi thấy `essayScore`, `totalScore`, `teacherComment` và `essayPhotoUrls` của chính mình (vẫn tôn trọng `reveal` cho đáp án/PDF lời giải trắc nghiệm).

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/exams/essay-grading.test.ts tests/app/api/phase4b-essay-routes.test.ts`
Expected: FAIL do chưa có các hàm chấm & Admin grading APIs.

- [ ] **Step 3: Triển khai Phần 2 của `essay-grading.ts`, cập nhật `attempts.ts` và tạo 2 Admin routes**

Bảo đảm chỉ `UserRole.TEACHER` trong đúng `tenantId` được xem & chấm bài nộp.

- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**

Run: `npm test -- tests/modules/exams/essay-grading.test.ts tests/app/api/phase4b-essay-routes.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/exams/essay-grading.ts src/modules/exams/attempts.ts src/app/\(student\)/student/exams/\[examId\]/ src/app/api/admin/exams/[examId]/submissions/ tests/modules/exams/essay-grading.test.ts tests/app/api/phase4b-essay-routes.test.ts
git commit -m "feat(exams): add teacher Part IV essay grading service and admin submission APIs"
```

---

### Task 3: Nén WebP Phía Client (`image-compress.ts`), Upload Ảnh trong Phòng thi & Miễn trừ Camera 90s

> **Bắt buộc theo Rule #9 (`AGENTS.md`):** Đọc và áp dụng `impeccable`, `ui-ux-pro-max`, `design-taste-frontend` cho UI mới trong `src/app/**`.

**Files:**
- Create: `src/lib/image-compress.ts`
- Create: `src/app/(student)/student/exams/[examId]/_components/EssayPhotoUploader.tsx`
- Modify: `src/app/(student)/student/exams/[examId]/_components/{AnswerSheetPane,ExamRoomWorkspace,ExamResultSummary}.tsx`

**Interfaces:**
- Consumes: `/api/storage/presign` (`purpose: "ESSAY_PHOTO"`), `/api/student/attempts/[attemptId]/essays`, `useAntiCheatMonitor` (`beginCameraExemption(90_000)` / `endCameraExemption()`).
- Produces:
  - `src/lib/image-compress.ts`: `export async function compressEssayImageToWebP(file: File, options?: { maxDimension?: number; maxBytes?: number }): Promise<Blob>` (dùng `createImageBitmap(file, { imageOrientation: "from-image" })` để tự xoay chuẩn EXIF trên iOS/Android, co tỷ lệ cạnh dài tối đa `1800px`, xuất `image/webp` chất lượng `0.82` giảm dần tới `0.65` nếu vượt trần).
  - `EssayPhotoUploader.tsx`: Hiện trong khu vực Phần IV của Phiếu trả lời ở cả `IN_PROGRESS` (làm xong sớm úp trước) và nổi bật làm khu vực chính duy nhất trong pha `MCQ_LOCKED_UPLOADING_ESSAY` (kèm đồng hồ đếm ngược bù giờ tự luận + nút `"Hoàn tất nộp bài"`). Cho phép xem thumbnail, xóa ảnh trước khi nộp, hiển thị tiến trình nén/tải lên R2, và gắn cờ miễn trừ Camera `90s` ngay trước khi mở `<input type="file" capture="environment">`.
  - `ExamResultSummary.tsx`: Hiển thị thêm điểm Phần IV từng câu, ảnh bài tự luận đã nộp và `Lời phê của cô` khi trạng thái là `GRADED` (hoặc trạng thái `"Đang chờ cô chấm tự luận"` khi `WAITING_ESSAY`).

- [ ] **Step 1: Đọc & áp dụng Rule #9 UI skills**

Đảm bảo khu vực chụp/tải ảnh rõ ràng trên điện thoại (nút lớn `min-h-[48px]`, lưới thumbnail gọn 2–3 cột, thông báo rõ số lượng `X/10 ảnh`).

- [ ] **Step 2: Triển khai `src/lib/image-compress.ts` và `EssayPhotoUploader.tsx`**

Xử lý fallback an toàn nếu trình duyệt không hỗ trợ `imageOrientation` option trên `createImageBitmap` (fallback `<img />` + canvas).

- [ ] **Step 3: Tích hợp vào `AnswerSheetPane` (`part4Slot`), `ExamRoomWorkspace` & `ExamResultSummary`**

Truyền `<EssayPhotoUploader />` vào prop `part4Slot` của `AnswerSheetPane` (đã chừa sẵn từ Phase 4A) và nối `beginCameraExemption(90_000)` / `endCameraExemption()` từ `useAntiCheatMonitor` để thao tác chụp ảnh trên Safari iOS / Chrome Android / Zalo Browser không bị tính lỗi chuyển tab (và hủy miễn trừ ngay sau khi chọn xong file hoặc hủy chọn).

- [ ] **Step 4: Chạy `npm test && npx tsc --noEmit && npm run build`**

Expected: PASS 100%, không lỗi type hay build.

- [ ] **Step 5: Commit**

```bash
git add src/lib/image-compress.ts src/app/\(student\)/student/exams/
git commit -m "feat(exams): add client EXIF/WebP compression, Part IV photo uploader, and camera exemption"
```

---

### Task 4: Giao diện Cô giáo Chấm Tự luận 3 Cột (`/admin/exams/[examId]/grading`), Nối Danh sách Đề & Chốt Phase 4

> **Bắt buộc theo Rule #9 (`AGENTS.md`):** Đọc và áp dụng `impeccable`, `ui-ux-pro-max`, `design-taste-frontend` cho toàn bộ UI mới.

**Files:**
- Modify: `src/app/(admin)/admin/exams/_components/{ExamsListDashboard,ExamBuilderWorkspace}.tsx` (thêm nút `"Chấm bài"` trỏ tới `/admin/exams/[examId]/grading` và huy hiệu số bài đang chờ chấm)
- Create: `src/app/(admin)/admin/exams/[examId]/grading/page.tsx`
- Create: `src/app/(admin)/admin/exams/[examId]/grading/_components/{types,EssayGradingWorkspace,EssayImageCanvas}.tsx`
- Modify: `docs/STATUS.md`

**Interfaces:**
- Consumes: `requireActiveTenantShell`, `listTeacherExamSubmissions`, `getTeacherSubmissionDetail`, `/api/admin/exams/[examId]/submissions`, `/api/admin/exams/[examId]/submissions/[attemptId]/grade`.
- Produces:
  - **Cột 1 — Danh sách bài nộp (`EssayGradingWorkspace`):** Bộ lọc trạng thái (`Chờ chấm tự luận`, `Đã chấm`, `Tất cả`) + lọc lớp/ca; mỗi dòng hiển thị Tên HS, Lớp, trạng thái, điểm trắc nghiệm hiện có và cảnh báo số lần chuyển tab (nếu `> 0`).
  - **Cột 2 — Khung xem ảnh Tự luận (`EssayImageCanvas`):** Dải ảnh `1..10`, các nút **Phóng to / Thu nhỏ / Vừa khung / Kéo rê ảnh / Xoay trái-phải 90°** (giữ góc xoay riêng cho từng ảnh đang chấm), hỗ trợ phím tắt `←`/`→` chuyển ảnh & `R` xoay 90°.
  - **Cột 3 — Nhập điểm Phần IV & Lời phê:** Hiển thị tóm tắt Điểm Phần I–III (read-only), ô nhập điểm từng câu Phần IV (`tabular-nums`, validate `0..maxScore`), tổng điểm dự kiến trực tiếp, ô `Lời phê của cô`, nút **"Lưu điểm"** và nút chính **"Lưu & Chuyển bài tiếp"** (tự nhảy sang bài `WAITING_ESSAY` kế tiếp!).

- [ ] **Step 1: Đọc & áp dụng Rule #9 UI skills**

Thiết kế workspace 3 cột rộng rãi trên màn hình desktop (`lg:grid-cols-[290px_minmax(0,1fr)_320px]`) và tab chuyển đổi gọn trên tablet/mobile, giữ nguyên palette học thuật `#F8F7F4` / `#1D4ED8`.

- [ ] **Step 2: Triển khai `EssayImageCanvas.tsx`, `EssayGradingWorkspace.tsx`, `grading/page.tsx` và nối nút từ `/admin/exams*`**

Bảo đảm xử lý sạch trường hợp chọn bài liên tiếp nhanh (guard stale fetch tương tự Phase 2) và trường hợp cô chấm xong hết toàn bộ bài chờ chấm (`empty state` rõ ràng).

- [ ] **Step 3: Chạy toàn bộ kiểm thử, typecheck & production build**

Run: `npm test && npx tsc --noEmit && npm run build`
Expected: Toàn bộ test files PASS 100%, `tsc` 0 errors, `next build --turbopack` exit 0.

- [ ] **Step 4: Cập nhật `docs/STATUS.md` bàn giao sang Phase 5 & Commit**

Cập nhật `docs/STATUS.md` đánh dấu `[x] Phase 4`, ghi nhận kết quả test/build, key exports của `attempts.ts`, `essay-grading.ts`, `image-compress.ts`, và prompt mở đầu cho Phase 5 (`writing-plans`).

```bash
git add src/ docs/STATUS.md
git commit -m "feat(exams): add 3-column teacher essay grading workspace and complete Phase 4"
```
