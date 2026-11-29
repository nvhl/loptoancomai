# Phase 3: Tạo Đề PDF, Regex Đáp án & Bộ Chấm điểm GDPT 2018 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng trọn vẹn phân hệ Tạo đề thi nhanh bằng PDF/Ảnh trên Cloudflare R2, Công cụ dán nhanh đáp án bằng Regex cho 3 phần trắc nghiệm GDPT 2018 + khai báo câu tự luận Phần IV, Bộ chấm điểm tự động chuẩn GDPT 2018 (Phần I/II lũy tiến/III chuẩn hóa số), Lịch thi ghi đè theo từng ca (`ClassExamOverride`), Khóa đáp án/lời giải chống lộ chéo ca (`AFTER_ALL_GROUPS_CLOSE` + bù giờ tự luận), Chế độ luyện tập đạt điểm chuẩn mới mở lời giải (`passScore` + `ON_PASS_OR_MAX_ATTEMPTS`), cấu hình Đề thi thử Freemium (`isPublicTrial`) và Giao diện Cô giáo `/admin/exams/*` tách biệt 100% theo `tenantId`.

**Architecture:** Toàn bộ nghiệp vụ đề thi và chấm điểm đặt trong `src/modules/exams/*` (`errors.ts`, `schema.ts`, `parser.ts`, `grading.ts`, `schedule.ts`, `service.ts`), tách rời hoàn toàn hoàn toàn khỏi HTTP routes và UI để kiểm thử trực tiếp trên Vitest + PGlite PostgreSQL. Bổ sung migration SQL tăng dần `0002_exam_pass_score_and_reveal_rule` cho `Exam.passScore` + `SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS` và nâng cấp `scripts/dev-db.ts` + `tests/setup/global-db.ts` để chạy tuần tự mọi migration SQL. Tệp PDF/ảnh đề gốc (`EXAM_PDF` -> `tenants/<tenantId>/exams/...`) và lời giải (`SOLUTION_PDF` -> `tenants/<tenantId>/solutions/...`) đi thẳng lên Cloudflare R2 qua `/api/storage/presign`, đồng thời tái sử dụng `extractYoutubeVideoId` / `buildYoutubeEmbedUrl` từ `@/modules/courses/youtube` và `requireTeacherApiSession` / `requireTenantApiSession` từ `@/modules/tenant/api-auth`. Mọi màn hình giao diện trong `src/app/(admin)/admin/exams/**` tuân thủ **Rule #9** trong `AGENTS.md` (`impeccable`, `ui-ux-pro-max`, `unslop` / `design-taste-frontend`) và nối mạch mượt với hệ thiết kế học thuật ấm (`#F8F7F4`, `#F2F0EA`, `#E4E3DD`, `#1D4ED8`) của Phase 2.

**Tech Stack:** Next.js 15 (`--turbopack`, App Router, TypeScript strict), React 19, Prisma 6 (`@prisma/client`), Zod 3, Tailwind CSS v4, `lucide-react`, Cloudflare R2 (`@aws-sdk/s3-request-presigner`), Vitest 3.

**Spec:** `docs/superpowers/specs/2026-11-29-web-cham-bai-design.md` (Mục `5.0`, `5.2`, `5.3`, `5.5`, `5.6`)

## Global Constraints

- Mọi truy vấn và cập nhật dữ liệu (`Exam`, `ClassExamOverride`, `Course`, `Lesson`, `ClassGroup`) **bắt buộc khóa theo `tenantId`**.
- Chỉ bổ sung tối thiểu `SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS` và `Exam.passScore` qua migration mới `prisma/migrations/0002_exam_pass_score_and_reveal_rule/migration.sql` (không sửa đè `0001_init_core_schema`); cập nhật `scripts/dev-db.ts` và `tests/setup/global-db.ts` để tự áp dụng tuần tự toàn bộ `prisma/migrations/*/migration.sql`.
- Không parse `.docx` và không trộn/đảo câu hỏi hoặc đáp án; giữ nguyên PDF/ảnh đề gốc.
- `examPdfKey` bắt buộc mang tiền tố `tenants/${tenantId}/exams/`; `solutionPdfKey` (nếu có) bắt buộc mang tiền tố `tenants/${tenantId}/solutions/`. Kiểm tra qua `createPresignedDownloadUrlForTenant(tenantId, key)` trước khi cấp URL xem.
- Tuyệt đối không lộ `answerKeyJson`, `solutionPdfKey`/`solutionPdfUrl`, hoặc `solutionYoutubeUrl`/`embedUrl` về phía học sinh trước khi `evaluateSolutionRevealAccess` trả về `canReveal === true` (đã cộng `essayUploadGraceMinutes` khi đề có Phần IV).
- Tái sử dụng nguyên bản các module Phase 1.5–2: `db` (`@/lib/db`), `requireTenantApiSession` & `requireTeacherApiSession` (`@/modules/tenant/api-auth`), `parseRequiredJson` (`@/modules/courses/admin-http`), `extractYoutubeVideoId` & `buildYoutubeEmbedUrl` (`@/modules/courses/youtube`), `createPresignedDownloadUrlForTenant` & `StorageValidationError` (`@/modules/storage/r2`), `requireActiveTenantShell` (`@/modules/tenant/context`).
- Trước khi tạo hoặc chỉnh sửa bất kỳ UI nào dưới `src/app/**` (**Task 5**), bắt buộc đọc và áp dụng `impeccable`, `ui-ux-pro-max`, và `design-taste-frontend`/`frontend-design` theo Rule #9 của `AGENTS.md`.
- Giữ nguyên `cau-hoi-khao-sat-co-giao.html` và `docs/superpowers/*` (trừ việc cập nhật `docs/STATUS.md` khi chốt Phase).

## Review Focus

1. **Phần III chuẩn hóa số thập phân `,`/`.` & dấu `;` (`Task 1 & Task 2`):** Học sinh nhập `-2.50`, `-2,5`, `  0,5  ` phải khớp đáp án chuẩn `-2,5` hoặc `0.5; 1/2`; đồng thời parser Phần III tách theo từng dòng để dấu `;` trong một dòng giữ nguyên nghĩa nhiều đáp án đúng cho 1 câu, và từ chối đáp án vượt quá 30 ký tự hoặc rỗng.
2. **Phần II lũy tiến GDPT 2018 khi bỏ trống ý (`Task 2`):** Một câu `TRUE_FALSE_GROUP` có 3 ý đúng và 1 ý bỏ trống (`null`/`undefined`) phải nhận đúng `0.5 × M` (ý bỏ trống luôn tính sai, tuyệt đối không bị ép thành `false` rồi ăn điểm nếu đáp án ý đó là `false`), và phép cộng điểm không bị lệch số học dấu phẩy động (`0.1 + 0.2 !== 0.30000000000000004`).
3. **Khóa đáp án chéo `AFTER_ALL_GROUPS_CLOSE` & thiếu `closeAt` (`Task 3`):** Nếu Khóa có Ca A đóng lúc `10:00` và Ca B đóng lúc `11:00` (hoặc Ca B có `closeAt = null` và chưa bị `isHidden = true`), học sinh Ca A lúc `10:05` (hoặc `11:02` khi đề có Phần IV và `essayUploadGraceMinutes = 5`) tuyệt đối không được mở đáp án/PDF lời giải/video chữa (fail-closed cho tới `11:05`, hoặc khóa hẳn nếu còn ca đang mở thiếu `closeAt`).
4. **Chống IDOR chéo Tenant trên `Exam`, `Lesson`, `ClassGroup` & khóa R2 (`Task 4`):** Giáo viên Tenant B gửi `examPdfKey`/`solutionPdfKey` của Tenant A (`tenants/${tenantA.id}/exams/...`), gán `courseId`/`lessonId` thuộc Tenant A vào đề mới, hoặc gửi `classGroupId` của Tenant A vào `/api/admin/exams/[examId]/overrides` phải bị từ chối `403`/`404`.
5. **API học sinh `/api/student/exams/[examId]/access` không lộ đáp án trước hạn (`Task 4`):** Khi `canReveal === false`, response JSON trả về chỉ chứa thông tin đề, cấu trúc khung câu hỏi (`questionsSchemaJson`, **không** kèm `answerKeyJson`) và `examPdfUrl` (chỉ khi đề mở + HS có quyền), tuyệt đối `solutionPdfUrl = null`, `solutionYoutubeEmbedUrl = null`, `answerKey = null`.

---

## File Structure (Phase 3)

- **Modify (Schema & Migration Runner):**
  - `prisma/schema.prisma` — Thêm `ON_PASS_OR_MAX_ATTEMPTS` vào `SolutionRevealRule` và `passScore Float?` vào `Exam`
  - `prisma/migrations/0002_exam_pass_score_and_reveal_rule/migration.sql` — Migration SQL cho enum & cột mới
  - `scripts/dev-db.ts` & `tests/setup/global-db.ts` — Tự động chạy tuần tự các file `prisma/migrations/*/migration.sql` (đã sắp theo tên)
- **Create (Modules & Tests):**
  - `src/modules/exams/errors.ts` — Lớp lỗi nghiệp vụ (`ExamError`, `ExamNotFoundError`, `ExamAccessError`, `ExamValidationError`, `examErrorResponse`)
  - `src/modules/exams/schema.ts` — Zod schemas & chuẩn hóa dữ liệu cho `questionsSchemaJson`, `answerKeyJson`, `StudentAnswersPayload`, `computeTotalMaxScore`, `hasPart4Questions`
  - `src/modules/exams/parser.ts` — Regex Parser dán nhanh đáp án Phần I, II, III (`parsePart1AnswerText`, `parsePart2AnswerText`, `parsePart3AnswerText`)
  - `src/modules/exams/grading.ts` — Bộ chấm điểm chuẩn GDPT 2018 (`normalizeShortAnswerText`, `isShortAnswerMatch`, `gradePart2Question`, `gradeExamObjectiveAnswers`)
  - `src/modules/exams/schedule.ts` — Tính khung giờ theo ca (`resolveClassExamWindow`) & kiểm soát mở lời giải/đáp án (`evaluateSolutionRevealAccess`)
  - `src/modules/exams/service.ts` — CRUD `Exam`, `ClassExamOverride`, kiểm tra quyền `tenantId`/R2/YouTube, cấp URL PDF cho cô & chế độ xem an toàn cho học sinh
  - `tests/modules/exams/{parser,grading,schedule,service}.test.ts`
- **Create (API Routes & Route Tests):**
  - `src/app/api/admin/exams/route.ts` (`GET`, `POST`)
  - `src/app/api/admin/exams/[examId]/route.ts` (`GET`, `PATCH`, `DELETE`)
  - `src/app/api/admin/exams/[examId]/overrides/route.ts` (`PUT`)
  - `src/app/api/admin/exams/[examId]/assets/route.ts` (`GET` signed URLs xem trước đề & lời giải cho cô)
  - `src/app/api/student/exams/[examId]/access/route.ts` (`GET` dữ liệu đề an toàn cho học sinh theo lịch & quyền mở lời giải)
  - `tests/app/api/phase3-exam-routes.test.ts`
- **Modify & Create (Admin UI & Lesson Integration):**
  - `src/modules/courses/service.ts` — Bổ sung tóm tắt `exams[]` gắn trên mỗi `Lesson` trong `getTeacherCourseDetail`
  - `src/app/(admin)/admin/_components/AdminSidebarNav.tsx` — Mở liên kết `"Đề & Chấm bài"` (`/admin/exams`) & thêm `whitespace-nowrap shrink-0` cho nhãn `"Sắp mở"` còn lại
  - `src/app/(admin)/admin/courses/_components/types.ts` & `src/app/(admin)/admin/courses/[courseId]/_components/CurriculumTreePanel.tsx` — Hiển thị đề thi gắn theo bài học + nút `"+ Tạo đề cho bài này"`
  - `src/app/(admin)/admin/exams/page.tsx` & `_components/ExamsListDashboard.tsx`
  - `src/app/(admin)/admin/exams/new/page.tsx` & `[examId]/page.tsx`
  - `src/app/(admin)/admin/exams/_components/{types,ExamBuilderWorkspace,RegexAnswerPasteModal,AnswerGridEditor,ClassOverridesPanel}.tsx`
- **Update on Completion:**
  - `docs/STATUS.md`

---

### Task 1: Migration `passScore` / `ON_PASS_OR_MAX_ATTEMPTS`, Lỗi nghiệp vụ, Lược đồ JSON Đề thi (`schema.ts`) & Regex Parser Đáp án (`parser.ts`)

**Files:**
- Modify: `prisma/schema.prisma`, `scripts/dev-db.ts`, `tests/setup/global-db.ts`
- Create: `prisma/migrations/0002_exam_pass_score_and_reveal_rule/migration.sql`
- Create: `src/modules/exams/errors.ts`
- Create: `src/modules/exams/schema.ts`
- Create: `src/modules/exams/parser.ts`
- Test: `tests/modules/exams/parser.test.ts`

**Interfaces:**
- Consumes: `ZodError`, `StorageValidationError`, `CourseError` (`@/modules/courses/errors`), `Prisma`.
- Produces:
  - `src/modules/exams/errors.ts`:
    - `ExamError(message, code, status)`, `ExamNotFoundError(404)`, `ExamAccessError(403)`, `ExamValidationError(400)`
    - `export function examErrorResponse(error: unknown): NextResponse`
  - `src/modules/exams/schema.ts`:
    - `export type Part1Choice = "A" | "B" | "C" | "D";`
    - `export type TrueFalseQuad = [boolean, boolean, boolean, boolean];`
    - `export interface ExamQuestionsSchema { part1: Array<{ questionNumber: number; maxScore: number }>; part2: Array<{ questionNumber: number; maxScore: number }>; part3: Array<{ questionNumber: number; maxScore: number }>; part4: Array<{ questionNumber: number; maxScore: number; title?: string }>; }`
    - `export interface ExamAnswerKey { part1: Record<string, Part1Choice>; part2: Record<string, TrueFalseQuad>; part3: Record<string, string[]>; }`
    - `export interface StudentAnswersPayload { part1?: Record<string, Part1Choice | null>; part2?: Record<string, [boolean | null, boolean | null, boolean | null, boolean | null]>; part3?: Record<string, string | null>; }`
    - `export function validateExamQuestionsAndKey(questionsSchema: unknown, answerKey: unknown): { questionsSchema: ExamQuestionsSchema; answerKey: ExamAnswerKey; totalMaxScore: number; hasPart4: boolean }` (kiểm tra tổng số câu `>= 1`, `maxScore > 0`, mọi câu Phần I–III đều có đáp án hợp lệ trong `answerKey`, mỗi phương án Phần III `1..30` ký tự, làm tròn `totalMaxScore` tới 4 chữ số thập phân tránh lỗi IEEE-754).
  - `src/modules/exams/parser.ts`:
    - `export function parsePart1AnswerText(rawText: string): Record<string, Part1Choice>` (nhận các dạng `"1A 2C 3D"`, `"1. a, 2) B\nCâu 3: c"`, từ chối trùng số câu hoặc ký tự ngoài `A-D`).
    - `export function parsePart2AnswerText(rawText: string): Record<string, TrueFalseQuad>` (nhận các dạng `"1: ĐSĐĐ; 2: SĐSĐ"`, `"Câu 1: Đ-S-Đ-Đ"`, `"1. a) Đ b) S c) Đ d) Đ"`, `"1 TFTT"`, chấp nhận `Đ/S/đ/s/D/T/F`, bắt buộc đủ đúng 4 ý cho mỗi câu).
    - `export function parsePart3AnswerText(rawText: string): Record<string, string[]>` (tách theo từng dòng `1: -2,5` hoặc `2: 0.5; 1/2`, tách nhiều đáp án đúng bằng `;`, trim khoảng trắng, **Review Focus #1:** từ chối chuỗi rỗng hoặc phương án vượt quá `30` ký tự).

- [ ] **Step 1: Viết `tests/modules/exams/parser.test.ts` kiểm tra parse 3 phần và Review Focus #1**

Viết test cases cho:
1. `parsePart1AnswerText`: `"1A 2c\n3. B 4) d\nCâu 5: A"` → `{ "1": "A", "2": "C", "3": "B", "4": "D", "5": "A" }`; từ chối trùng câu (`"1A 1B"`) hoặc đáp án `"1E"`.
2. `parsePart2AnswerText`: `"1: ĐSĐĐ; 2: SĐSĐ"`, `"Câu 3: a) Đ b) S c) Đ d) S"`, `"4 TFTT"` → tuple 4 boolean tương ứng; từ chối câu chỉ có 3 ý (`"1: ĐSĐ"`).
3. `parsePart3AnswerText` (**Review Focus #1**): `"1: -2,5\n2: 0.5; 1/2\nCâu 3: 1200"` → `{ "1": ["-2,5"], "2": ["0.5", "1/2"], "3": ["1200"] }`; từ chối phương án dài hơn `30` ký tự hoặc dòng thiếu đáp án (`"1:"`).
4. `validateExamQuestionsAndKey`: tính chính xác `totalMaxScore` (`0.1 + 0.2 + ...` không sai số dấu phẩy động) và báo lỗi nếu câu Phần I/II/III thiếu đáp án tương ứng hoặc đề rỗng 0 câu.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/exams/parser.test.ts`
Expected: FAIL do chưa có `src/modules/exams/*`.

- [ ] **Step 3: Cập nhật `prisma/schema.prisma` + migration `0002` + migration runner và triển khai `src/modules/exams/{errors,schema,parser}.ts`**

Thêm `ON_PASS_OR_MAX_ATTEMPTS` vào `SolutionRevealRule`, thêm `passScore Float?` vào `Exam`, tạo `prisma/migrations/0002_exam_pass_score_and_reveal_rule/migration.sql`, cập nhật `scripts/dev-db.ts` & `tests/setup/global-db.ts` đọc tất cả thư mục con trong `prisma/migrations/` theo thứ tự (lưu ý `scripts/dev-db.ts` theo dõi migration đã chạy hoặc chạy `ALTER TYPE ... ADD VALUE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` an toàn khi restart PGlite local), chạy `npx prisma generate`. Xây dựng lớp lỗi chuẩn nhất quán với `courses/errors.ts`, Zod schemas kiểm tra chặt chẽ `questionsSchema` & `answerKey`, và 3 hàm regex parser xử lý sạch khoảng trắng/dấu câu tiếng Việt.

- [ ] **Step 4: Chạy test xác nhận GREEN và `npx tsc --noEmit`**

Run: `npm test -- tests/modules/exams/parser.test.ts tests/db/schema.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add prisma/ scripts/dev-db.ts tests/setup/global-db.ts src/modules/exams/errors.ts src/modules/exams/schema.ts src/modules/exams/parser.ts tests/modules/exams/parser.test.ts
git commit -m "feat(exams): add passScore migration, exam schemas, error helpers, and 3-part regex parser"
```

---

### Task 2: Bộ Chấm điểm GDPT 2018 (`grading.ts`)

**Files:**
- Create: `src/modules/exams/grading.ts`
- Test: `tests/modules/exams/grading.test.ts`

**Interfaces:**
- Consumes: `TrueFalseScoringMode` (`@prisma/client`), `ExamQuestionsSchema`, `ExamAnswerKey`, `StudentAnswersPayload` (`@/modules/exams/schema`).
- Produces (`src/modules/exams/grading.ts`):
  - `export function normalizeShortAnswerText(raw: string): string` (trim, gộp khoảng trắng thừa, lowercase; chuẩn hóa dấu thập phân `,` → `.` trên chuỗi số hợp lệ `^[+-]?(?:\d+[.,]?\d*|[.,]\d+)$` để `-2,5`, `-2.5`, `-2.50` quy về cùng giá trị số học, trong khi giữ nguyên phân số `"1/2"` và văn bản thường).
  - `export function isShortAnswerMatch(studentRaw: string | null | undefined, acceptedAnswers: string[]): boolean` (từ chối `null`/rỗng/`> 30` ký tự sau trim; đối chiếu chuẩn hóa số học hoặc chuỗi thường không phân biệt hoa/thường).
  - `export function gradePart2Question(studentTuple: readonly (boolean | null | undefined)[] | undefined, expectedTuple: TrueFalseQuad, maxScore: number, mode: TrueFalseScoringMode): { score: number; correctCount: number; itemCorrect: [boolean, boolean, boolean, boolean] }`
    - `PROGRESSIVE_2018`: `0 -> 0`, `1 -> 0.1 * M`, `2 -> 0.25 * M`, `3 -> 0.5 * M`, `4 -> 1.0 * M`.
    - `EQUAL_SPLIT`: `correctCount * 0.25 * M`.
    - Ý bỏ trống (`null`/`undefined`) luôn tính `false` (sai), **Review Focus #2**.
  - `export interface ObjectiveGradingResult { autoScore: number; maxAutoScore: number; maxEssayScore: number; part1Score: number; part2Score: number; part3Score: number; itemResults: Array<{ part: 1 | 2 | 3; questionNumber: number; score: number; maxScore: number; isCorrect: boolean; correctSubCount?: number }>; }`
  - `export function gradeExamObjectiveAnswers(input: { questionsSchema: ExamQuestionsSchema; answerKey: ExamAnswerKey; studentAnswers: StudentAnswersPayload; trueFalseScoringMode: TrueFalseScoringMode }): ObjectiveGradingResult`

- [ ] **Step 1: Viết `tests/modules/exams/grading.test.ts` kiểm tra đầy đủ thuật toán GDPT 2018 & Review Focus #1, #2**

Kiểm thử:
1. Phần I: đúng nhận đủ `maxScore` (`0.25`), sai hoặc bỏ trống nhận `0`.
2. Phần II `PROGRESSIVE_2018` (`M = 1.0`): 0 ý = `0`, 1 ý = `0.1`, 2 ý = `0.25`, 3 ý = `0.5`, 4 ý = `1.0`; `M = 2.0`: 3 ý = `1.0`; **Review Focus #2:** đáp án là `[false, true, false, true]` và học sinh gửi `[null, true, false, true]` (bỏ trống ý `a`) chỉ được `0.5` (3 ý đúng, không tính ý `a` là `false`).
3. Phần II `EQUAL_SPLIT`: 1 ý = `0.25`, 2 ý = `0.5`, 3 ý = `0.75`, 4 ý = `1.0`.
4. Phần III (**Review Focus #1**): đáp án `["-2,5"]` khớp `"-2.5"`, `"-2,5"`, `" -2.50 "`, không khớp `"-2.51"`; đáp án `["0.5", "1/2"]` khớp `"0,5"`, `"0.50"`, `"1/2"`; chuỗi `> 30` ký tự bị từ chối.
5. Tổng hợp `gradeExamObjectiveAnswers`: đề chuẩn 12 câu P1 (`0.25đ`) + 4 câu P2 (`1.0đ`) + 6 câu P3 (`0.5đ`) = `10.0` tròn, không lệch IEEE-754.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/exams/grading.test.ts`
Expected: FAIL do chưa có `src/modules/exams/grading.ts`.

- [ ] **Step 3: Triển khai `src/modules/exams/grading.ts`**

Cài đặt làm tròn an toàn (`roundScore(val) = Math.round(val * 10000) / 10000`) cho mọi phép nhân/cộng điểm từng câu và tổng từng phần.

- [ ] **Step 4: Chạy test xác nhận GREEN và `npx tsc --noEmit`**

Run: `npm test -- tests/modules/exams/grading.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/exams/grading.ts tests/modules/exams/grading.test.ts
git commit -m "feat(exams): implement GDPT 2018 objective grading engine (Parts I-III)"
```

---

### Task 3: Lịch thi theo Ca (`ClassExamOverride`) & Khóa Đáp án Chống lộ Chéo (`schedule.ts`)

**Files:**
- Create: `src/modules/exams/schedule.ts`
- Test: `tests/modules/exams/schedule.test.ts`

**Interfaces:**
- Consumes: `ExamMode`, `SolutionRevealRule` (`@prisma/client`), `hasPart4Questions` (`@/modules/exams/schema`).
- Produces (`src/modules/exams/schedule.ts`):
  - `export interface ExamWindowInput { openAt: Date | null; closeAt: Date | null; essayUploadGraceMinutes: number; hasPart4: boolean; mode: ExamMode; }`
  - `export interface ClassGroupOverrideSnapshot { classGroupId: string; isActive: boolean; overrideOpenAt: Date | null; overrideCloseAt: Date | null; isHidden: boolean; }`
  - `export function resolveClassExamWindow(exam: { openAt: Date | null; closeAt: Date | null }, override?: { openAt: Date | null; closeAt: Date | null; isHidden: boolean } | null, now?: Date): { openAt: Date | null; closeAt: Date | null; isHidden: boolean; availability: "HIDDEN" | "BEFORE_OPEN" | "OPEN" | "CLOSED" }`
  - `export function evaluateSolutionRevealAccess(input: { exam: ExamWindowInput & { isPublished: boolean; solutionRevealRule: SolutionRevealRule; passScore: number | null; maxAttempts: number }; targetClassGroupId?: string | null; classGroupSnapshots: ClassGroupOverrideSnapshot[]; attemptProgress?: { latestOrBestScore: number | null; attemptsUsed: number } | null; now?: Date }): { canReveal: boolean; revealAt: Date | null; reason: "UNPUBLISHED" | "MANUAL_LOCKED" | "IMMEDIATELY" | "BEFORE_CLOSE_WINDOW" | "MISSING_CLOSE_TIME" | "ALL_GROUPS_CLOSED" | "OWN_GROUP_CLOSED" | "PASS_SCORE_MET" | "MAX_ATTEMPTS_EXHAUSTED" | "PASS_OR_ATTEMPTS_REQUIRED" }`
    - Quy tắc bắt buộc:
      - Chưa phát hành (`!isPublished`) → `{ canReveal: false, revealAt: null, reason: "UNPUBLISHED" }`.
      - `MANUAL` → `{ canReveal: false, revealAt: null, reason: "MANUAL_LOCKED" }` (chỉ mở khi cô chuyển sang `IMMEDIATELY`).
      - `IMMEDIATELY` → `{ canReveal: true, revealAt: null, reason: "IMMEDIATELY" }`.
      - `ON_PASS_OR_MAX_ATTEMPTS` (cho bài luyện tập `PRACTICE`): kiểm tra `attemptProgress`: nếu `(exam.passScore !== null && attemptProgress?.latestOrBestScore !== null && attemptProgress.latestOrBestScore >= exam.passScore)` → `{ canReveal: true, revealAt: null, reason: "PASS_SCORE_MET" }`; nếu `(attemptProgress && attemptProgress.attemptsUsed >= exam.maxAttempts)` → `{ canReveal: true, revealAt: null, reason: "MAX_ATTEMPTS_EXHAUSTED" }`; ngược lại trả `{ canReveal: false, revealAt: null, reason: "PASS_OR_ATTEMPTS_REQUIRED" }`.
      - Cộng thêm `graceMs = (exam.hasPart4 ? Math.max(0, exam.essayUploadGraceMinutes) : 0) * 60_000` vào mốc `closeAt`.
      - `AFTER_OWN_GROUP_CLOSE`: lấy `effectiveCloseAt` của `targetClassGroupId` (hoặc `exam.closeAt` nếu đề tự do); nếu `null` → `MISSING_CLOSE_TIME` (`canReveal: false`); ngược lại so sánh `now >= effectiveCloseAt + graceMs`.
      - `AFTER_ALL_GROUPS_CLOSE` (**Review Focus #3**): xét mọi `ClassGroup` đang `isActive` và không `isHidden` trong `classGroupSnapshots`; nếu danh sách khác rỗng và **bất kỳ** lớp nào có `effectiveCloseAt === null` → `MISSING_CLOSE_TIME` (`canReveal: false`, fail-closed!); ngược lại `latestCloseAt = max(effectiveCloseAt)`, `revealAt = latestCloseAt + graceMs`, chỉ `canReveal: true` khi `now >= revealAt`.

- [ ] **Step 1: Viết `tests/modules/exams/schedule.test.ts` kiểm tra lịch ghi đè và Review Focus #3**

Kiểm thử:
1. `resolveClassExamWindow`: `isHidden: true` → `"HIDDEN"`; `override.openAt` / `override.closeAt` ghi đè lịch gốc của `Exam`; trạng thái `BEFORE_OPEN`, `OPEN`, `CLOSED`.
2. `evaluateSolutionRevealAccess` với `AFTER_ALL_GROUPS_CLOSE` (**Review Focus #3**):
   - Khóa có Ca A (`closeAt = 10:00`) và Ca B (`closeAt = 11:00`), đề có Phần IV + `essayUploadGraceMinutes = 5`: lúc `10:30` và `11:04` phải trả `canReveal: false`, `revealAt = 11:05`; lúc `11:05` trả `canReveal: true`.
   - Khóa có Ca A (`closeAt = 10:00`) và Ca B (`closeAt = null`, `isHidden = false`): phải fail-closed (`canReveal: false`, `reason: "MISSING_CLOSE_TIME"`).
   - Nếu Ca B bị đặt `isHidden = true`, Ca A (`10:00` + `5p`) được mở ở `10:05`.
3. `ON_PASS_OR_MAX_ATTEMPTS`: với `passScore = 8`, `maxAttempts = 3` → lượt 1 đạt `6.0` trả `canReveal: false` (`PASS_OR_ATTEMPTS_REQUIRED`); lượt 2 đạt `8.0` trả `canReveal: true` (`PASS_SCORE_MET`); hoặc lượt 3 đạt `5.5` trả `canReveal: true` (`MAX_ATTEMPTS_EXHAUSTED`).
4. `AFTER_OWN_GROUP_CLOSE`, `MANUAL`, `IMMEDIATELY`, và `!isPublished`.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/exams/schedule.test.ts`
Expected: FAIL do chưa có `src/modules/exams/schedule.ts`.

- [ ] **Step 3: Triển khai `src/modules/exams/schedule.ts`**

Xử lý rõ ràng tất cả trường hợp ngày giờ UTC (`Date.getTime()`), fail-closed khi thiếu mốc đóng đề.

- [ ] **Step 4: Chạy test xác nhận GREEN và `npx tsc --noEmit`**

Run: `npm test -- tests/modules/exams/schedule.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/exams/schedule.ts tests/modules/exams/schedule.test.ts
git commit -m "feat(exams): add class exam schedule overrides and cross-group solution reveal guard"
```

---

### Task 4: Dịch vụ Nghiệp vụ `Exam` (`service.ts`) & Toàn bộ HTTP API Routes (Admin + Student Safe Access)

**Files:**
- Create: `src/modules/exams/service.ts`
- Create: `src/app/api/admin/exams/route.ts`
- Create: `src/app/api/admin/exams/[examId]/route.ts`
- Create: `src/app/api/admin/exams/[examId]/overrides/route.ts`
- Create: `src/app/api/admin/exams/[examId]/assets/route.ts`
- Create: `src/app/api/student/exams/[examId]/access/route.ts`
- Test: `tests/modules/exams/service.test.ts`
- Test: `tests/app/api/phase3-exam-routes.test.ts`

**Interfaces:**
- Consumes: `db`, `requireTeacherApiSession`, `requireTenantApiSession`, `parseRequiredJson`, `extractYoutubeVideoId`, `buildYoutubeEmbedUrl`, `createPresignedDownloadUrlForTenant`, `validateExamQuestionsAndKey`, `resolveClassExamWindow`, `evaluateSolutionRevealAccess`.
- Produces (`src/modules/exams/service.ts`):
  - `export async function createExam(db, input)` (kiểm tra `tenantId`; kiểm tra `examPdfKey` bắt đầu bằng `tenants/${tenantId}/exams/` và `solutionPdfKey` bằng `tenants/${tenantId}/solutions/`; chuẩn hóa `solutionYoutubeUrl` qua `extractYoutubeVideoId` nếu có; xác thực `courseId`/`lessonId` thuộc đúng `tenantId` và khớp nhau; kiểm tra `openAt < closeAt`; tính `totalMaxScore` qua `validateExamQuestionsAndKey`; nếu `solutionRevealRule === "ON_PASS_OR_MAX_ATTEMPTS"` bắt buộc `mode === "PRACTICE"` và `0 < passScore <= totalMaxScore`).
  - `export async function listTeacherExams(db, tenantId, filters?)` & `export async function getTeacherExamDetail(db, { tenantId, examId })` (kèm `course`, `lesson`, danh sách `classOverrides` + tất cả `classGroups` của khóa để cô cấu hình lệch ca).
  - `export async function updateExam(db, input)` & `export async function deleteExam(db, { tenantId, examId })`.
  - `export async function upsertClassExamOverrides(db, { tenantId, examId, overrides })` (kiểm tra mọi `classGroupId` thuộc đúng `exam.courseId` & `tenantId`, `openAt < closeAt`, thực thi trong `$transaction`).
  - `export async function getTeacherExamAssetUrls(db, { tenantId, examId })` → `{ examPdfUrl, solutionPdfUrl, solutionYoutubeEmbedUrl }`.
  - `export async function getStudentExamSafeAccess(db, { tenantId, userId, examId, classGroupId?, now? })`:
    - Chặn nếu `!exam.isPublished`.
    - Nếu không phải `isPublicTrial`: kiểm tra học sinh có `Enrollment` trạng thái `ACTIVE` tại lớp thuộc `exam.courseId` (hoặc đúng `classGroupId` truyền vào) và `classGroup.isActive` + `course.isPublished`.
    - Áp `resolveClassExamWindow` (chặn `HIDDEN` với `403`, chỉ trả `examPdfUrl` khi `availability === "OPEN"` hoặc đã mở; chưa tới `openAt` không lộ đề PDF!).
    - Áp `evaluateSolutionRevealAccess`: khi `canReveal === false`, trả `solutionPdfUrl: null`, `solutionYoutubeEmbedUrl: null`, `answerKey: null` (**Review Focus #5**). Khi `canReveal === true`, cấp `solutionPdfUrl` qua `createPresignedDownloadUrlForTenant`, `solutionYoutubeEmbedUrl` và `answerKey`.
  - `export async function listTeacherCoursesForExamPicker(db, tenantId)` (trả về danh sách `Course -> Term -> Chapter -> Lesson` gọn nhẹ phục vụ dropdown gắn đề vào bài học).

- [ ] **Step 1: Viết `tests/modules/exams/service.test.ts` & `tests/app/api/phase3-exam-routes.test.ts` (gồm Review Focus #4, #5)**

Kiểm thử:
1. Tạo/sửa/xóa `Exam` gắn `Course`/`Lesson` hoặc đề thi thử độc lập (`isPublicTrial = true`, `courseId = null`, `lessonId = null`).
2. **Review Focus #4 (Cross-tenant IDOR & R2 prefix):** Tenant B tạo đề dùng `examPdfKey` của Tenant A, hoặc gán `lessonId` của Tenant A, hoặc ghi đè lịch cho `classGroupId` của Tenant A đều bị từ chối `403`/`404`.
3. `upsertClassExamOverrides`: lưu & ghi đè lịch theo ca học, kiểm tra `openAt >= closeAt` bị từ chối `400`.
4. **Review Focus #5 (Student API security):** Học sinh chưa thuộc lớp không truy cập được đề trả phí (`403`); học sinh thuộc lớp truy cập trước giờ mở không nhận được `examPdfUrl` (`BEFORE_OPEN`); truy cập khi đề đang mở chỉ nhận `examPdfUrl` và `questionsSchema`, tuyệt đối `answerKey: null`, `solutionPdfUrl: null`, `solutionYoutubeEmbedUrl: null` khi `AFTER_ALL_GROUPS_CLOSE` chưa tới hạn cuối cùng; khi qua mốc đóng cuối cùng (+ bù giờ tự luận) mới nhận đủ đáp án + URL lời giải.
5. Kiểm tra tất cả HTTP endpoints `/api/admin/exams*` & `/api/student/exams/[examId]/access` (401/403/400/200/201).

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/exams/service.test.ts tests/app/api/phase3-exam-routes.test.ts`
Expected: FAIL do chưa có service & API routes.

- [ ] **Step 3: Triển khai `src/modules/exams/service.ts` và các Route Handlers**

Gắn `requireTeacherApiSession` cho toàn bộ `/api/admin/exams/**`, `requireTenantApiSession` cho `/api/student/exams/[examId]/access`, dùng `examErrorResponse(error)` nhất quán.

- [ ] **Step 4: Chạy toàn bộ tests & `npx tsc --noEmit`**

Run: `npm test -- tests/modules/exams/service.test.ts tests/app/api/phase3-exam-routes.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/exams/service.ts src/app/api/admin/exams/ src/app/api/student/exams/ tests/modules/exams/service.test.ts tests/app/api/phase3-exam-routes.test.ts
git commit -m "feat(exams): add tenant-scoped exam service, class overrides, and safe student access APIs"
```

---

### Task 5: Giao diện Cô giáo (`/admin/exams/*`), Nối Cây Học liệu & Chốt Phase 3

> **Bắt buộc theo Rule #9 (`AGENTS.md`):** Trước khi viết bất kỳ dòng UI nào ở Task này, đọc và áp dụng các skill `impeccable`, `ui-ux-pro-max`, và `design-taste-frontend`/`frontend-design` để giữ đồng nhất hệ thiết kế học thuật ấm (`#F8F7F4`, `#F2F0EA`, `#E4E3DD`, `#1D4ED8`), tương tác mượt, tiếng Việt chuẩn xác, không bị "AI-templated".

**Files:**
- Modify: `src/modules/courses/service.ts` (thêm `exams` tóm tắt vào `lessons` trong `getTeacherCourseDetail`)
- Modify: `src/app/(admin)/admin/_components/AdminSidebarNav.tsx` (kích hoạt `href: "/admin/exams"` cho mục `"Đề & Chấm bài"`, thêm `whitespace-nowrap shrink-0` cho nhãn `"Sắp mở"` còn lại)
- Modify: `src/app/(admin)/admin/courses/_components/types.ts` & `src/app/(admin)/admin/courses/[courseId]/_components/CurriculumTreePanel.tsx` (hiển thị đề thi gắn trong bài học + nút `"+ Tạo đề cho bài này"`)
- Create: `src/app/(admin)/admin/exams/_components/{types,ExamsListDashboard,ExamBuilderWorkspace,RegexAnswerPasteModal,AnswerGridEditor,ClassOverridesPanel}.tsx`
- Create: `src/app/(admin)/admin/exams/page.tsx`, `new/page.tsx`, `[examId]/page.tsx`
- Modify: `docs/STATUS.md`

**Interfaces:**
- Consumes: `/api/storage/presign` (`EXAM_PDF`, `SOLUTION_PDF`), `/api/admin/exams*`, `listTeacherExams`, `getTeacherExamDetail`, `listTeacherCoursesForExamPicker`, `requireActiveTenantShell`.
- Produces:
  - `/admin/exams`: Danh sách đề thi, lọc theo Khóa học / Chế độ (`PRACTICE` / `TIMED_EXAM`) / Thi thử công khai / tìm kiếm, thẻ thống kê nhanh & nút tạo đề.
  - `/admin/exams/new` & `/admin/exams/[examId]`:
    - **Khung trái:** Upload PDF/ảnh đề gốc thẳng lên Cloudflare R2 + xem trước trực tiếp (PDF iframe / ảnh), kèm khu vực upload PDF lời giải & nhập link YouTube chữa đề.
    - **Khung phải:** Cấu hình thông tin đề (gắn Khóa học → Bài học hoặc Đề thi thử Freemium độc lập `isPublicTrial`), chế độ thời gian, bù giờ tự luận, chống gian lận, quy tắc mở lời giải & ô nhập `passScore` (khi chọn `ON_PASS_OR_MAX_ATTEMPTS`); **Công cụ dán nhanh Regex đáp án 3 phần** + **Lưới đáp án tương tác** (Phần I A/B/C/D, Phần II 4 ý Đ/S, Phần III đáp án ngắn, Phần IV câu tự luận + điểm); và **Bảng ghi đè lịch mở/đóng theo Ca học (`ClassOverridesPanel`)** hiển thị rõ mốc mở đáp án chung khi chọn `AFTER_ALL_GROUPS_CLOSE`.

- [ ] **Step 1: Đọc & áp dụng các skill UI (`impeccable`, `ui-ux-pro-max`, `design-taste-frontend`)**

Nắm lại palette, tỷ lệ chữ, `tabular-nums`, mobile touch targets (`min-h-[44px]`), trạng thái loading/error rõ ràng trước khi sửa UI.

- [ ] **Step 2: Mở rộng `getTeacherCourseDetail`, cập nhật `AdminSidebarNav.tsx` & nối nút tạo đề trong `CurriculumTreePanel.tsx`**

Hiển thị danh sách đề gắn dưới mỗi `Lesson` và liên kết sang `/admin/exams/new?courseId=...&lessonId=...` / `/admin/exams/[examId]`.

- [ ] **Step 3: Xây dựng danh sách `/admin/exams` & workspace 2 cột `/admin/exams/new`, `/admin/exams/[examId]`**

Chia component nhỏ gọn theo trách nhiệm (`ExamsListDashboard`, `ExamBuilderWorkspace`, `RegexAnswerPasteModal`, `AnswerGridEditor`, `ClassOverridesPanel`). Bảo đảm tạo xong một đề mới (úp PDF + dán chuỗi đáp án 3 phần + lưu) thao tác trơn tru trong `< 2 phút`.

- [ ] **Step 4: Chạy toàn bộ kiểm thử, typecheck, build & kiểm tra trực quan (nếu bật dev server)**

Run: `npm test && npx tsc --noEmit && npm run build`
Expected: Toàn bộ test files cũ + Phase 3 PASS 100%, `tsc` 0 errors, `next build --turbopack` exit 0.

- [ ] **Step 5: Cập nhật `docs/STATUS.md` bàn giao sang Phase 4 & Commit**

Cập nhật `docs/STATUS.md` (đánh dấu `[x]` Phase 3, ghi nhận key module exports của `src/modules/exams/*`, số lượng test pass và prompt mở đầu cho Phase 4).

```bash
git add src/ docs/STATUS.md
git commit -m "feat(exams): add teacher exam builder UI, regex paste tool, and complete Phase 3"
```
