# Phase 5: Học phí VietQR Đa tài khoản & Khóa/Mở Học liệu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng trọn vẹn phân hệ Học phí bán tự động đa tài khoản ngân hàng (`BankAccount`, `FIXED` / `ROTATE_BY_CAP` theo trần `monthlyTargetCap` + ghim QR `72 giờ` + lưu lịch sử STK ghim `pinnedHistoryJson`), Chu kỳ thu & Hóa đơn (`BillingCycle`, `TuitionInvoice` cho `FREE` / `ONE_TIME` / `MONTHLY` kèm `graceDays`), sinh mã VietQR chuẩn Napas EMVCo offline (`qrcode`), upload ảnh bill WebP lên R2 (`tenants/<tenantId>/receipts/...`), bảng Duyệt học phí 1-click/hàng loạt & thu tiền mặt/miễn phí (`PAID_OFFLINE`/`WAIVED`), và hệ thống Paywall khóa/mở học liệu (`LessonDocument`, `LessonVideo`, `Exam`, đặc cách `manualAccessUntil`, nhãn `isFreePreview`, và quy tắc học sinh vào giữa kỳ).

**Architecture:** Toàn bộ nghiệp vụ học phí đặt trong `src/modules/tuition/*` (`errors.ts`, `vietqr.ts`, `bank-routing.ts`, `service.ts`, `paywall.ts`), tách rời hoàn toàn khỏi HTTP routes và UI để kiểm thử trực tiếp trên Vitest + PGlite PostgreSQL. Tầng điều phối `ROTATE_BY_CAP` sử dụng transaction kèm `pg_advisory_xact_lock` theo `tenantId` để 500 học sinh mở QR đồng thời không dồn hết vào tài khoản #1. Paywall tích hợp trực tiếp vào `getStudentCourseCurriculum` & `getAuthorizedLessonDocumentUrl` (`@/modules/courses/curriculum`), `resolveStudentExamContext` (`@/modules/exams/student-context`), và `listTeacherCourses`/`getTeacherCourseDetail`/`updateClassGroup` (`@/modules/courses/service`) mà **không làm hỏng** các lớp `billingMode = FREE` hiện hữu. Mọi giao diện mới trong `src/app/**` tuân thủ **Rule #9** trong `AGENTS.md` và hướng dẫn phối hợp tại `docs/COLLABORATOR_GUIDE.md`.

**Tech Stack:** Next.js 15 (`--turbopack`, App Router, TypeScript strict), React 19, Prisma 6 (`@prisma/client`), Zod 3, `qrcode` + `@types/qrcode`, Tailwind CSS v4, `lucide-react`, Cloudflare R2 (`@aws-sdk/s3-request-presigner`), Vitest 3.

**Spec:** `docs/superpowers/specs/2026-11-29-web-cham-bai-design.md` (Mục `5.0`, `5.2`, `5.4`)

## Global Constraints

- Mọi truy vấn và cập nhật `BankAccount`, `BillingCycle`, `TuitionInvoice`, `ClassGroup`, `Enrollment` **bắt buộc khóa theo `tenantId`**.
- Không sửa `prisma/schema.prisma` (toàn bộ `BankAccount`, `BillingCycle`, `TuitionInvoice`, `ClassGroup.billingMode/tuitionAmount/bankRoutingMode/fixedBankAccountId`, `Enrollment.manualAccessUntil`, `Chapter.isFreePreview`, `Lesson.isFreePreview`, `Exam.isFreePreview` đã có sẵn từ Phase 1.5).
- Không tích hợp cổng thanh toán webhook thu phí (SePay/Casso) hoặc SMS OTP; chỉ sinh mã VietQR chuẩn Napas EMVCo (kèm `transferCode` duy nhất không dấu dạng `HP XXXXXX`) và duyệt bill thủ công/1-click.
- Ảnh hóa đơn (bill) sử dụng purpose `TUITION_RECEIPT` đã cấu hình sẵn trong `src/modules/storage/r2.ts` (tiền tố R2 bắt buộc là **`tenants/${tenantId}/receipts/`**, tối đa 2MB, MIME `image/webp | image/jpeg | image/png`). Nén phía client tái sử dụng `compressEssayImageToWebP` (`@/lib/image-compress`) với `maxDimension: 1400`, `maxBytes: 250 * 1024`.
- Paywall tuân thủ tuyệt đối 4 quy tắc Spec Mục `5.4`:
  1. `FREE` hoặc có `Enrollment.manualAccessUntil >= now` → mở khóa toàn bộ (trừ chương bị cô đặt `Chapter.unlockLocked = true`).
  2. Mục có `isFreePreview = true` (`Chapter`, `Lesson`, hoặc `Exam`) → luôn mở khóa cho học sinh `ACTIVE` dù chưa đóng học phí.
  3. `ONE_TIME`: khóa toàn bộ (trừ mục `isFreePreview`) cho tới khi có hóa đơn `ONE_TIME` đạt trạng thái `APPROVED` / `PAID_OFFLINE` / `WAIVED`.
  4. `MONTHLY`:
     - **Kỳ đầu tiên của học sinh (chưa từng hoàn tất bất kỳ hóa đơn nào):** Khóa ngay (không áp dụng `graceDays`) khi lớp đã có hóa đơn/đợt thu cho học sinh đó mà chưa được duyệt.
     - **Từ đợt thu thứ 2 trở đi (đã có ít nhất 1 hóa đơn hoàn tất):** Áp dụng `graceDays` (mặc định `5 ngày` sau `dueDate`); quá `dueDate + graceDays` mới khóa mềm học liệu mới (vẫn cho xem lại lịch sử điểm/bài thi đã nộp trước đó và màn hình đóng học phí).
     - **Học sinh vào giữa kỳ:** Khi hoàn tất hóa đơn từ đợt tham gia trở đi, được mở xem lại toàn bộ Chương/Bài trước đó của Khóa học (trừ chương có `unlockLocked = true`).
- Trước khi viết UI dưới `src/app/**` (**Task 5 & Task 6**), bắt buộc đọc và áp dụng `impeccable`, `ui-ux-pro-max`, và `design-taste-frontend`/`frontend-design` theo Rule #9 của `AGENTS.md`.

## Review Focus

1. **`ROTATE_BY_CAP` khi 500 HS mở QR đồng thời & ghim `72 giờ` + `pinnedHistoryJson` (`Task 2`):** Khi mở khóa cho 2 hóa đơn đồng thời vào Tài khoản #1 gần chạm `monthlyTargetCap` (tính tổng `APPROVED` trong tháng + `PENDING_REVIEW` trong tháng + `UNPAID`/`REJECTED` đang ghim `< 72 giờ`), `pg_advisory_xact_lock` phải khiến hóa đơn thứ 2 tự nhảy sang Tài khoản #2; khi mở lại cùng hóa đơn trong `< 72 giờ` phải giữ nguyên STK cũ; sau `> 72 giờ` nếu STK cũ đã chạm trần thì xoay sang STK mới và **bảo toàn** STK cũ trong `pinnedHistoryJson`.
2. **Chuẩn VietQR Napas EMVCo & CRC-16 (`Task 1`):** Chuỗi VietQR sinh ra phải đúng TLV `00`, `01` (`12` dynamic), `38` (`A000000727` + `bankBin` + `accountNumber` + `QRIBFTTA`), `53` (`704`), `54` (số tiền nguyên VND), `58` (`VN`), `62` (`08` nội dung `transferCode` không dấu), và checksum `63` (4 ký tự hex viết hoa) vượt qua kiểm tra CRC-16/CCITT-FALSE.
3. **Paywall học sinh mới (`NO graceDays`) vs kỳ thứ 2 (`graceDays = 5`) vs vào giữa kỳ (`Task 3`):** Học sinh mới tinh chưa duyệt bất kỳ hóa đơn nào ở lớp `MONTHLY` dù mới phát hành ngày hôm nay (`< dueDate`) vẫn bị khóa nội dung không phải `isFreePreview`; ngược lại học sinh đã đóng Tháng 1, sang Tháng 2 trong `dueDate + graceDays` vẫn học bình thường, quá hạn mới khóa mềm nhưng vẫn xem được điểm bài thi cũ.
4. **Rò rỉ Paywall qua đường dẫn trực tiếp (`LessonDocument` & `Exam`) (`Task 3` & `Task 4`):** Học sinh bị khóa học phí gọi thẳng `GET /api/student/documents/[documentId]/url` hoặc `GET /api/student/exams/[examId]/access` / `POST /api/student/exams/[examId]/attempts` của bài không `isFreePreview` phải bị chặn `403 TUITION_PAYMENT_REQUIRED`; trong khi vẫn mở được tài liệu/đề có `isFreePreview = true` hoặc khi được cấp `manualAccessUntil`.
5. **Cô lập Tenant & Chống sửa hóa đơn chéo lớp/người dùng (`Task 2` & `Task 4`):** Học sinh A không thể gửi bill hoặc xem QR cho hóa đơn của học sinh B; giáo viên Tenant B không thể xem/duyệt hóa đơn, sửa `BankAccount`, hoặc đặt `fixedBankAccountId` thuộc Tenant A vào `ClassGroup` của Tenant B (`403`/`404`).

---

## File Structure (Phase 5)

- **Modify (Dependency & Schema Reuse):**
  - `package.json` (`npm install qrcode @types/qrcode`)
  - `src/modules/courses/service.ts` — Bổ sung cập nhật `billingMode`, `tuitionAmount`, `bankRoutingMode`, `fixedBankAccountId` trong `updateClassGroup` (kiểm tra `fixedBankAccountId` thuộc đúng `tenantId`) và trả các trường học phí trong `getTeacherCourseDetail` / `listTeacherCourses`
  - `src/modules/courses/curriculum.ts` — Tích hợp Paywall (`evaluateStudentClassPaywall`) vào `getStudentCourseCurriculum` (gắn cờ `paywallLocked` & che nội dung bài chưa đóng phí trừ `isFreePreview`) và `getAuthorizedLessonDocumentUrl`
  - `src/modules/exams/student-context.ts` — Tích hợp Paywall vào `resolveStudentExamContext` (chặn đề không `isFreePreview` & không `isPublicTrial` khi học sinh đang bị khóa học phí, nhưng không chặn xem kết quả bài thi đã nộp)
- **Create (Modules & Tests):**
  - `src/modules/tuition/errors.ts` — `TuitionError`, `TuitionNotFoundError`, `TuitionAccessError`, `TuitionValidationError`, `TuitionPaymentRequiredError(403, "TUITION_PAYMENT_REQUIRED")`, `tuitionErrorResponse`
  - `src/modules/tuition/vietqr.ts` — `VIETNAM_BANKS` (danh sách Napas BIN phổ biến), `computeCrc16Ccitt`, `buildVietQrPayload`, `renderVietQrSvgDataUrl`, `generateTransferCode`
  - `src/modules/tuition/bank-routing.ts` — CRUD `BankAccount` (`createBankAccount`, `listBankAccounts`, `updateBankAccount`), tính hạn mức tháng dương lịch (`getMonthlyBankLoads`), thuật toán `ROTATE_BY_CAP` & `FIXED` kèm `pg_advisory_xact_lock` + ghim 72h (`pinBankAccountForInvoice`)
  - `src/modules/tuition/service.ts` — Phát hành đợt thu `MONTHLY` (`createBillingCycleAndInvoices`), tự tạo hóa đơn `ONE_TIME` / kỳ hiện tại khi HS vào lớp (`ensureStudentTuitionInvoices`), sinh/lấy VietQR cho HS (`getStudentInvoiceQr`), HS nộp bill R2 `tenants/<tenantId>/receipts/` (`submitTuitionReceipt`), Cô xem & duyệt 1-click / duyệt hàng loạt / đánh dấu `PAID_OFFLINE` / `WAIVED` / từ chối kèm lý do (`listTeacherTuitionInvoices`, `approveTuitionInvoices`, `rejectTuitionInvoice`, `settleTuitionInvoiceManually`, `grantManualAccessUntil`), và danh sách hóa đơn của HS (`listStudentTuitionInvoices`)
  - `src/modules/tuition/paywall.ts` — Bộ đánh giá `evaluateStudentClassPaywall` (thuần khiết + DB wrapper) dùng chung cho Curriculum, Document, và Exam
  - `tests/modules/tuition/{vietqr,bank-routing,paywall,service}.test.ts`
- **Create (API Routes & Route Tests):**
  - `src/app/api/admin/bank-accounts/route.ts` (`GET`, `POST`) & `[bankAccountId]/route.ts` (`PATCH`, `DELETE`)
  - `src/app/api/admin/class-groups/[classGroupId]/billing-cycles/route.ts` (`GET`, `POST`)
  - `src/app/api/admin/tuition/invoices/route.ts` (`GET` lọc theo lớp/trạng thái/đợt thu/tìm kiếm, `POST` duyệt hàng loạt)
  - `src/app/api/admin/tuition/invoices/[invoiceId]/route.ts` (`PATCH` duyệt 1-click / từ chối / `PAID_OFFLINE` / `WAIVED`, kèm signed URL xem ảnh bill)
  - `src/app/api/admin/enrollments/[enrollmentId]/manual-access/route.ts` (`PATCH` cấp/hủy đặc cách `manualAccessUntil`)
  - `src/app/api/student/tuition/invoices/route.ts` (`GET` danh sách hóa đơn của HS, tự ensure hóa đơn lớp `ONE_TIME`/kỳ hiện tại)
  - `src/app/api/student/tuition/invoices/[invoiceId]/qr/route.ts` (`POST` lấy/ghim mã VietQR cho hóa đơn)
  - `src/app/api/student/tuition/invoices/[invoiceId]/receipt/route.ts` (`POST` gửi key ảnh bill R2 `receipts/`)
  - `tests/app/api/phase5-tuition-routes.test.ts`
- **Modify & Create (Admin & Student UI):**
  - `src/app/(admin)/admin/_components/AdminSidebarNav.tsx` — Mở liên kết `"Học phí"` (`/admin/tuition`)
  - `src/app/(admin)/admin/courses/[courseId]/_components/ClassRosterPanel.tsx` — Thêm cấu hình chế độ học phí lớp (`FREE` / `ONE_TIME` / `MONTHLY`, số tiền, `FIXED` / `ROTATE_BY_CAP`) & nút cấp tạm mở khóa `manualAccessUntil` trên dòng học sinh
  - `src/app/(admin)/admin/tuition/page.tsx` & `_components/{types,BankAccountsPanel,BillingCyclesPanel,TuitionReviewTable,TuitionAdminWorkspace}.tsx`
  - `src/app/(student)/student/layout.tsx` & `student/page.tsx` — Mở tab `"Học phí"` (`/student/tuition`), hiển thị trạng thái học phí trên thẻ lớp
  - `src/app/(student)/student/classes/[classGroupId]/_components/StudentCourseViewer.tsx` — Hiển thị banner khóa mềm học phí kèm nút dẫn tới `/student/tuition` (vẫn mở bài `isFreePreview`)
  - `src/app/(student)/student/tuition/page.tsx` & `_components/{types,StudentTuitionWorkspace,VietQrPaymentModal}.tsx`
- **Update on Completion:**
  - `docs/STATUS.md`

---

### Task 1: Lỗi nghiệp vụ, Bộ sinh mã VietQR Napas EMVCo (`vietqr.ts`) & Quản lý Tài khoản Ngân hàng

**Files:**
- Modify: `package.json` (`npm install qrcode @types/qrcode`)
- Create: `src/modules/tuition/errors.ts`
- Create: `src/modules/tuition/vietqr.ts`
- Test: `tests/modules/tuition/vietqr.test.ts`

**Interfaces:**
- Consumes: `ZodError`, `StorageValidationError`, `Prisma`, `qrcode`.
- Produces:
  - `src/modules/tuition/errors.ts`:
    - `TuitionError(message, code, status)`, `TuitionNotFoundError(404)`, `TuitionAccessError(403)`, `TuitionValidationError(400)`, `TuitionPaymentRequiredError(403, "TUITION_PAYMENT_REQUIRED")`
    - `export function tuitionErrorResponse(error: unknown): NextResponse`
  - `src/modules/tuition/vietqr.ts`:
    - `export const VIETNAM_BANKS: ReadonlyArray<{ bin: string; shortName: string; name: string }>` (VCB `970436`, VietinBank `970415`, BIDV `970418`, Agribank `970405`, Techcombank `970407`, MB `970422`, ACB `970416`, VPBank `970432`, TPBank `970423`, Sacombank `970403`, VIB `970441`, HDBank `970437`, OCB `970448`, MSB `970426`, SHB `970443`)
    - `export function normalizeTransferPurpose(raw: string): string` (chuyển không dấu ASCII, cắt khoảng trắng, tối đa 25 ký tự)
    - `export function computeCrc16Ccitt(payloadWithoutCrc: string): string` (poly `0x1021`, init `0xFFFF`, trả 4 ký tự hex uppercase)
    - `export function buildVietQrPayload(input: { bankBin: string; accountNumber: string; amount: number; purpose: string }): string` (**Review Focus #2**)
    - `export async function renderVietQrDataUrl(payload: string): Promise<string>` (PNG/SVG data URL qua `qrcode.toDataURL`)
    - `export function generateTransferCodeCandidate(): string` (sinh mã `HP XXXXXX` gồm 6 chữ số/chữ dễ đọc tránh `0/O/1/I`)

- [ ] **Step 1: Cài `qrcode` & `@types/qrcode`, viết `tests/modules/tuition/vietqr.test.ts` (Review Focus #2)**

Kiểm thử:
1. `computeCrc16Ccitt("000201010212...6304")` khớp vector chuẩn EMVCo.
2. `buildVietQrPayload` với `bankBin: "970422"`, `accountNumber: "0123456789"`, `amount: 600000`, `purpose: "HP 948210"` chứa đủ TLV `000201`, `010212`, tag `38` chứa `A000000727` + `970422` + `0123456789` + `QRIBFTTA`, `5303704`, `5406600000`, `5802VN`, `62...HP 948210`, và kết thúc bằng `6304<4-HEX>` khớp `computeCrc16Ccitt`.
3. Từ chối `bankBin` không phải 6 chữ số, `accountNumber` rỗng/có ký tự đặc biệt, hoặc `amount <= 0`.
4. `renderVietQrDataUrl` trả về `data:image/png;base64,...`.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/tuition/vietqr.test.ts`
Expected: FAIL do chưa có module.

- [ ] **Step 3: Triển khai `src/modules/tuition/errors.ts` và `src/modules/tuition/vietqr.ts`**

Xây dựng chuẩn TLV EMVCo + danh sách Napas BIN phổ biến tại Việt Nam.

- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**

Run: `npm test -- tests/modules/tuition/vietqr.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json src/modules/tuition/errors.ts src/modules/tuition/vietqr.ts tests/modules/tuition/vietqr.test.ts
git commit -m "feat(tuition): add EMVCo VietQR payload generator, bank BIN list, and error helpers"
```

---

### Task 2: Điều phối Đa tài khoản Ngân hàng (`bank-routing.ts`: `FIXED` / `ROTATE_BY_CAP` + Ghim 72h)

**Files:**
- Create: `src/modules/tuition/bank-routing.ts`
- Test: `tests/modules/tuition/bank-routing.test.ts`

**Interfaces:**
- Consumes: `db`, `BankRoutingMode`, `InvoiceStatus`, `Prisma`, `TuitionError`, `TuitionNotFoundError`, `TuitionValidationError`.
- Produces (`src/modules/tuition/bank-routing.ts`):
  - `export const QR_PIN_TTL_MS = 72 * 60 * 60 * 1000;` (`72 giờ`)
  - `export async function createBankAccount(db, input: { tenantId: string; bankBin: string; bankShortName: string; accountNumber: string; accountHolder: string; monthlyTargetCap?: number | null; priorityOrder?: number; isActive?: boolean })`
  - `export async function listBankAccounts(db, tenantId: string, now?: Date)` (kèm thống kê tải trong tháng dương lịch hiện tại: `approvedAmount`, `pendingAmount`, `activePinnedUnpaidAmount`, `totalTrackedLoad`)
  - `export async function updateBankAccount(db, input: { tenantId: string; bankAccountId: string; ... })` & `export async function deleteBankAccount(db, { tenantId, bankAccountId })` (chặn xóa nếu đang gắn hóa đơn/lớp — hướng dẫn tắt `isActive`)
  - `export function getVnCalendarMonthRange(now?: Date): { start: Date; end: Date }` (mốc đầu–cuối tháng dương lịch theo `+07:00`)
  - `export function selectBankAccountForRotateByCap(candidates: Array<{ id: string; monthlyTargetCap: number | null; priorityOrder: number; currentLoad: number }>, invoiceAmount: number): string` (chọn tài khoản đầu tiên theo `priorityOrder` mà `monthlyTargetCap === null || currentLoad + invoiceAmount <= monthlyTargetCap`, hoặc fallback có `currentLoad < monthlyTargetCap`, nếu tất cả đã chạm trần thì chọn tài khoản có tỷ lệ `currentLoad / monthlyTargetCap` nhỏ nhất để xoay vòng đều)
  - `export async function pinBankAccountForInvoice(db, input: { tenantId: string; invoiceId: string; now?: Date })`:
    - Chạy trong `db.$transaction` với `SELECT pg_advisory_xact_lock(hashtext('tuition-pin:' || tenantId))` (**Review Focus #1**).
    - Nếu hóa đơn dùng `FIXED` và lớp có `fixedBankAccountId` hợp lệ đang `isActive`: dùng STK cố định đó.
    - Nếu hóa đơn dùng `ROTATE_BY_CAP`:
      - Nếu đã có `bankAccountId`, `qrPinnedAt` trong vòng `< 72h`, và STK đó vẫn `isActive` → giữ nguyên STK cũ (idempotent).
      - Ngược lại (`null` hoặc hết hạn `>= 72h` hoặc STK cũ bị tắt) → tính tải hiện tại trong tháng của tất cả STK đang `isActive`, chọn STK qua `selectBankAccountForRotateByCap`, cập nhật `bankAccountId`, `qrPinnedAt = now`, và append vào `pinnedHistoryJson`.

- [ ] **Step 1: Viết `tests/modules/tuition/bank-routing.test.ts` (Review Focus #1 & #5)**

Kiểm thử:
1. CRUD `BankAccount` khóa theo `tenantId`; từ chối `monthlyTargetCap <= 0` hoặc `bankBin` sai.
2. **Review Focus #1:** STK #1 trần `1.000.000đ`, STK #2 trần `1.000.000đ`:
   - Mở đồng thời 2 hóa đơn `600.000đ` qua `Promise.all` → hóa đơn 1 ghim STK #1, hóa đơn 2 tự sang STK #2!
   - Gọi lại trong `< 72h` giữ nguyên STK đã ghim; qua `72h + 1p` khi STK #1 đã đầy trần sẽ xoay sang STK #2 và **giữ cả STK #1 lẫn STK #2** trong `pinnedHistoryJson`!
   - Khi cả 2 STK đều vượt trần `1.000.000đ` → xoay vòng đều theo tỷ lệ tải thấp nhất.
3. **Review Focus #5:** Tenant B không đọc/sửa/xóa được `BankAccount` của Tenant A (`404`).

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/tuition/bank-routing.test.ts`
Expected: FAIL do chưa có `src/modules/tuition/bank-routing.ts`.

- [ ] **Step 3: Triển khai `src/modules/tuition/bank-routing.ts`**

Đảm bảo `pinnedHistoryJson` lưu mảng `{ bankAccountId, bankShortName, accountNumber, accountHolder, pinnedAt }` sạch sẽ.

- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**

Run: `npm test -- tests/modules/tuition/bank-routing.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/tuition/bank-routing.ts tests/modules/tuition/bank-routing.test.ts
git commit -m "feat(tuition): add multi-bank routing with monthly cap rotation, 72h QR pinning, and advisory locks"
```

---

### Task 3: Bộ Đánh giá Quyền Mở khóa Học liệu (`paywall.ts`) & Tích hợp Chặn Tài liệu / Đề thi

**Files:**
- Create: `src/modules/tuition/paywall.ts`
- Modify: `src/modules/courses/curriculum.ts` (tích hợp Paywall vào `getStudentCourseCurriculum` & `getAuthorizedLessonDocumentUrl`)
- Modify: `src/modules/exams/student-context.ts` (tích hợp Paywall vào `resolveStudentExamContext`)
- Test: `tests/modules/tuition/paywall.test.ts`

**Interfaces:**
- Consumes: `BillingMode`, `EnrollmentStatus`, `InvoiceStatus`, `db`, `TuitionPaymentRequiredError`.
- Produces (`src/modules/tuition/paywall.ts`):
  - `export const SETTLED_INVOICE_STATUSES: ReadonlySet<InvoiceStatus> = new Set(["APPROVED", "PAID_OFFLINE", "WAIVED"]);`
  - `export interface PaywallEvaluationResult { unlocked: boolean; reason: "FREE_CLASS" | "MANUAL_ACCESS" | "SETTLED_ALL" | "WITHIN_GRACE" | "FIRST_PAYMENT_REQUIRED" | "ONE_TIME_UNPAID" | "MONTHLY_PAST_DUE"; overdueInvoiceId: string | null; graceEndsAt: Date | null; }`
  - `export function evaluateClassPaywallFromRecords(input: { billingMode: BillingMode; manualAccessUntil: Date | null; hasAnyBillingCycles: boolean; invoices: Array<{ id: string; status: InvoiceStatus; dueDate: Date | null; graceDays: number }>; now?: Date }): PaywallEvaluationResult`:
    - Thực hiện đúng 4 quy tắc ở Global Constraints (**Review Focus #3**):
      - `FREE` → `{ unlocked: true, reason: "FREE_CLASS" }`.
      - `manualAccessUntil !== null && now <= manualAccessUntil` → `{ unlocked: true, reason: "MANUAL_ACCESS" }`.
      - `ONE_TIME`: nếu có hóa đơn thuộc `SETTLED_INVOICE_STATUSES` → `"SETTLED_ALL"`; ngược lại `"ONE_TIME_UNPAID"`.
      - `MONTHLY`:
        - Đếm `settledCount` các hóa đơn thuộc `SETTLED_INVOICE_STATUSES`.
        - Nếu `settledCount === 0`: nếu có hóa đơn chưa hoàn tất (hoặc lớp đã có `BillingCycle`) → `{ unlocked: false, reason: "FIRST_PAYMENT_REQUIRED" }` (**KHÔNG** áp `graceDays`!).
        - Nếu `settledCount >= 1`: kiểm tra từng hóa đơn chưa hoàn tất có `dueDate !== null`; `graceEndsAt = dueDate + graceDays * 86_400_000`; nếu `now > graceEndsAt` → `{ unlocked: false, reason: "MONTHLY_PAST_DUE", overdueInvoiceId, graceEndsAt }`; ngược lại `"WITHIN_GRACE"`.
  - `export async function getStudentClassPaywallState(db, input: { tenantId: string; userId: string; classGroupId: string; now?: Date }): Promise<PaywallEvaluationResult>` (chỉ đọc dữ liệu, tái sử dụng chung giữa Curriculum, Document, Exam).
- Modify `curriculum.ts` & `student-context.ts` (**Review Focus #4**):
  - Trong `getStudentCourseCurriculum`: trả thêm `paywall: PaywallEvaluationResult` trên kết quả; nếu `!paywall.unlocked`, các chương/bài/tài liệu/video/đề **không** có `isFreePreview = true` bị đánh dấu `paywallLocked: true` và che `contentNote`, `documents`, `videos`, `exams` (giữ nguyên mở cho mục `isFreePreview = true`!).
  - Trong `getAuthorizedLessonDocumentUrl`: nếu không phải `TEACHER` và `!(chapter.isFreePreview || lesson.isFreePreview)`, kiểm tra ít nhất 1 lớp `ACTIVE` của khóa học đó có `paywall.unlocked === true`; nếu tất cả các lớp học sinh theo học của khóa đều bị khóa học phí → ném `TuitionPaymentRequiredError` (403).
  - Trong `resolveStudentExamContext`: nếu `!exam.isPublicTrial && !exam.isFreePreview` và không có `chapter/lesson.isFreePreview`, kiểm tra `paywall.unlocked === true` cho `targetClassGroupId`; nếu khóa → ném `TuitionPaymentRequiredError` (403). Lưu ý: **không** chặn `listStudentExamAttempts` hoặc `getStudentExamAttemptDetail` để học sinh vẫn xem lại được lịch sử điểm bài thi cũ khi bị khóa mềm!

- [ ] **Step 1: Viết `tests/modules/tuition/paywall.test.ts` (Review Focus #3 & #4)**

Kiểm thử:
1. **Review Focus #3:** Lớp `MONTHLY` có kỳ Tháng 1 (`dueDate = +10 ngày`, `graceDays = 5`):
   - Học sinh mới chưa đóng hóa đơn nào → `FIRST_PAYMENT_REQUIRED` (`unlocked: false` dù còn trước `dueDate`).
   - Học sinh đã `APPROVED` Tháng 1, sang Tháng 2 (`dueDate = hôm qua`, `graceDays = 5`) → `WITHIN_GRACE` (`unlocked: true`); quá 6 ngày → `MONTHLY_PAST_DUE` (`unlocked: false`).
   - Học sinh vào muộn giữa kỳ (Tháng 3), chỉ có hóa đơn Tháng 3 và đã `APPROVED` → mở khóa toàn bộ các Chương 1, 2 trước đó!
   - Học sinh được cấp `manualAccessUntil = tomorrow` → mở khóa dù chưa đóng.
2. **Review Focus #4:** Khi `unlocked: false`:
   - `getStudentCourseCurriculum` che bài thường nhưng **vẫn mở** bài/chương có `isFreePreview = true`.
   - `getAuthorizedLessonDocumentUrl` chặn `403` tài liệu thường nhưng vẫn cấp URL cho tài liệu thuộc bài `isFreePreview = true`.
   - `resolveStudentExamContext` chặn `403` đề thường nhưng cho qua đề `isFreePreview = true` hoặc `isPublicTrial = true`; đồng thời `listStudentExamAttempts` vẫn cho xem lịch sử bài đã nộp.

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/tuition/paywall.test.ts`
Expected: FAIL do chưa có `paywall.ts` và tích hợp.

- [ ] **Step 3: Triển khai `src/modules/tuition/paywall.ts` và tích hợp vào `curriculum.ts` & `student-context.ts`**

Kiểm tra toàn bộ bộ test Phase 2–4 cũ vẫn giữ nguyên 100% pass (vì lớp mặc định `FREE`).

- [ ] **Step 4: Chạy test xác nhận GREEN**

Run: `npm test -- tests/modules/tuition/paywall.test.ts tests/modules/courses/curriculum.test.ts tests/modules/exams/attempts.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/tuition/paywall.ts src/modules/courses/curriculum.ts src/modules/exams/student-context.ts tests/modules/tuition/paywall.test.ts
git commit -m "feat(tuition): implement paywall evaluation rules and enforce guards across curriculum, documents, and exams"
```

---

### Task 4: Dịch vụ Nghiệp vụ Học phí (`service.ts`), Cập nhật Cấu hình Lớp & Toàn bộ HTTP APIs

**Files:**
- Modify: `src/modules/courses/service.ts` (cho phép `updateClassGroup` cấu hình `billingMode`, `tuitionAmount`, `bankRoutingMode`, `fixedBankAccountId` trong `tenantId`; trả các trường này trong `getTeacherCourseDetail`)
- Create: `src/modules/tuition/service.ts`
- Create: `src/app/api/admin/bank-accounts/route.ts` & `[bankAccountId]/route.ts`
- Create: `src/app/api/admin/class-groups/[classGroupId]/billing-cycles/route.ts`
- Create: `src/app/api/admin/tuition/invoices/route.ts` & `[invoiceId]/route.ts`
- Create: `src/app/api/admin/enrollments/[enrollmentId]/manual-access/route.ts`
- Create: `src/app/api/student/tuition/invoices/route.ts`
- Create: `src/app/api/student/tuition/invoices/[invoiceId]/qr/route.ts`
- Create: `src/app/api/student/tuition/invoices/[invoiceId]/receipt/route.ts`
- Test: `tests/modules/tuition/service.test.ts` & `tests/app/api/phase5-tuition-routes.test.ts`

**Interfaces:**
- Consumes: `db`, `requireTeacherApiSession`, `requireTenantApiSession`, `parseRequiredJson`, `createPresignedDownloadUrlForTenant`, `pinBankAccountForInvoice`, `buildVietQrPayload`, `renderVietQrDataUrl`, `generateTransferCodeCandidate`, `tuitionErrorResponse`.
- Produces (`src/modules/tuition/service.ts`):
  - `export async function createBillingCycleAndInvoices(db, input: { tenantId: string; classGroupId: string; title: string; amount: number; dueDate: Date; graceDays?: number; periodMonth: string })` (tạo `BillingCycle` cho lớp `MONTHLY` và phát hành đồng loạt `TuitionInvoice` `UNPAID` với `bankAccountId = null`, `transferCode` duy nhất cho mọi học sinh đang `ACTIVE` của lớp trong `$transaction`).
  - `export async function ensureStudentTuitionInvoices(db, { tenantId, userId, now? })` (tạo hóa đơn `ONE_TIME` nếu lớp `ONE_TIME` chưa có hóa đơn cho HS; hoặc với lớp `MONTHLY`, nếu có `BillingCycle` đang hiệu lực gần nhất mà HS chưa có hóa đơn từ sau khi vào lớp thì tự cấp 1 hóa đơn để HS đóng ngay kỳ đầu — không tạo hóa đơn các tháng cũ trước `enrollment.joinedAt`!).
  - `export async function getStudentInvoiceQr(db, { tenantId, userId, invoiceId, now? })` (kiểm tra đúng HS sở hữu hóa đơn; gọi `pinBankAccountForInvoice`; trả `{ invoice, bankAccount, vietQrPayload, qrDataUrl }`).
  - `export async function submitTuitionReceipt(db, { tenantId, userId, invoiceId, receiptImageKey })` (chỉ cho phép hóa đơn `UNPAID` hoặc `REJECTED` của đúng HS; kiểm tra `receiptImageKey` bắt đầu bằng `tenants/${tenantId}/receipts/`; chuyển sang `PENDING_REVIEW`, xóa `rejectReason`).
  - `export async function listTeacherTuitionInvoices(db, { tenantId, classGroupId?, billingCycleId?, status?, search? })` (kèm signed URL ảnh bill từ `createPresignedDownloadUrlForTenant`, thông tin STK đang ghim + `pinnedHistoryJson`).
  - `export async function approveTuitionInvoices(db, { tenantId, invoiceIds, now? })` (duyệt 1-click hoặc hàng loạt trong `$transaction`; chỉ duyệt hóa đơn thuộc `tenantId` ở trạng thái `UNPAID | PENDING_REVIEW | REJECTED`; đặt `status = APPROVED`, `approvedAt = now`; nếu `bankAccountId` đang `null` khi duyệt từ `FIXED`, tự gắn `fixedBankAccountId`).
  - `export async function rejectTuitionInvoice(db, { tenantId, invoiceId, rejectReason })` (`PENDING_REVIEW` → `REJECTED`).
  - `export async function settleTuitionInvoiceManually(db, { tenantId, invoiceId, status: "PAID_OFFLINE" | "WAIVED", now? })`.
  - `export async function grantManualAccessUntil(db, { tenantId, enrollmentId, manualAccessUntil: Date | null })` (cô gia hạn/gỡ đặc cách xem tạm cho từng học sinh).

- [ ] **Step 1: Viết `tests/modules/tuition/service.test.ts` & `tests/app/api/phase5-tuition-routes.test.ts` (gồm Review Focus #5)**

Kiểm thử:
1. Phát hành `BillingCycle` phát sinh đủ hóa đơn cho HS `ACTIVE` (bỏ qua `PENDING`/`SUSPENDED`); HS vào giữa kỳ chỉ nhận hóa đơn kỳ hiện tại.
2. HS lấy VietQR → upload bill hợp lệ `tenants/${tenantId}/receipts/...` → Cô xem ảnh bill & duyệt 1-click / hàng loạt → Paywall tự động mở khóa bài học & đề thi cho HS!
3. Cô từ chối bill (`REJECTED` + lý do) → HS nộp lại ảnh bill mới → duyệt lại thành công; cô đánh dấu `PAID_OFFLINE` / `WAIVED` và cấp `manualAccessUntil`.
4. **Review Focus #5:** Chặn key ảnh sai prefix (`essays/` hoặc tenant khác); chặn HS A xem/nộp bill cho hóa đơn HS B (`403`/`404`); chặn cô Tenant B thao tác trên hóa đơn/lớp/STK Tenant A (`403`/`404`).

- [ ] **Step 2: Chạy test xác nhận RED**

Run: `npm test -- tests/modules/tuition/service.test.ts tests/app/api/phase5-tuition-routes.test.ts`
Expected: FAIL do chưa có service & API routes.

- [ ] **Step 3: Cập nhật `src/modules/courses/service.ts` và triển khai `src/modules/tuition/service.ts` + toàn bộ API routes**

Giữ route handlers mỏng, kiểm tra `requireTeacherApiSession` cho `/api/admin/**` và `requireTenantApiSession` + `UserRole.STUDENT` cho `/api/student/tuition/**`.

- [ ] **Step 4: Chạy test xác nhận GREEN & `npx tsc --noEmit`**

Run: `npm test -- tests/modules/tuition/service.test.ts tests/app/api/phase5-tuition-routes.test.ts tests/modules/courses/service.test.ts && npx tsc --noEmit`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add src/modules/courses/service.ts src/modules/tuition/service.ts src/app/api/admin/ src/app/api/student/tuition/ tests/modules/tuition/service.test.ts tests/app/api/phase5-tuition-routes.test.ts
git commit -m "feat(tuition): add billing cycle, invoice, receipt upload, approval services, and API routes"
```

---

### Task 5: Giao diện Cô giáo Quản lý Học phí & Cấu hình Lớp (`/admin/tuition`, `ClassRosterPanel`)

> **Bắt buộc theo Rule #9 (`AGENTS.md`):** Đọc và áp dụng `impeccable`, `ui-ux-pro-max`, và `design-taste-frontend` trước khi tạo/sửa UI dưới `src/app/**`.

**Files:**
- Modify: `src/app/(admin)/admin/_components/AdminSidebarNav.tsx` (kích hoạt `"Học phí"` → `href: "/admin/tuition"`)
- Modify: `src/app/(admin)/admin/courses/_components/types.ts` & `src/app/(admin)/admin/courses/[courseId]/_components/ClassRosterPanel.tsx` (cấu hình chế độ thu phí lớp `FREE` / `ONE_TIME` / `MONTHLY`, số tiền, `FIXED` / `ROTATE_BY_CAP`, chọn STK cố định, và nút cấp/gia hạn `manualAccessUntil` trên dòng HS)
- Create: `src/app/(admin)/admin/tuition/page.tsx`
- Create: `src/app/(admin)/admin/tuition/_components/{types,TuitionAdminWorkspace,BankAccountsPanel,BillingCyclesPanel,TuitionReviewTable}.tsx`

**Interfaces:**
- Consumes: `/api/admin/bank-accounts*`, `/api/admin/class-groups/[classGroupId]/billing-cycles`, `/api/admin/tuition/invoices*`, `/api/admin/enrollments/[enrollmentId]/manual-access`.
- Produces:
  - `/admin/tuition`:
    - **Tab 1 — Duyệt học phí nhanh (`TuitionReviewTable`):** Bộ lọc theo Lớp, Đợt thu, Trạng thái (`Chờ duyệt` mặc định ưu tiên đầu tiên, `Chưa đóng`, `Đã duyệt`, `Thu ngoài / Miễn`, `Từ chối`), tìm kiếm tên/SĐT/mã CK (`HP ...`), xem phóng to ảnh bill ngay trong modal/drawer, nút **Duyệt 1-click**, checkbox chọn **Duyệt hàng loạt**, đánh dấu **Thu tiền mặt (`PAID_OFFLINE`)**, **Miễn (`WAIVED`)**, **Từ chối kèm lý do**, và hiển thị thông tin STK đang ghim + lịch sử STK từng ghim để đối chiếu chuyển khoản muộn.
    - **Tab 2 — Phát hành đợt thu tháng (`BillingCyclesPanel`):** Chọn lớp `MONTHLY`, nhập tên đợt (VD *"Học phí Tháng 12/2026"*), số tiền, hạn nộp `dueDate`, ngày ân hạn `graceDays` (mặc định 5), bấm phát hành hóa đơn hàng loạt cho cả lớp.
    - **Tab 3 — Tài khoản Ngân hàng (`BankAccountsPanel`):** Thêm/bật-tắt nhiều `BankAccount` (chọn ngân hàng từ `VIETNAM_BANKS`, nhập STK, chủ TK, `monthlyTargetCap`, `priorityOrder`), thanh tiến độ tải đã thu + đang ghim trong tháng trên từng STK.

- [ ] **Step 1: Đọc & áp dụng Rule #9 UI skills**

Giữ nguyên palette học thuật `#F8F7F4` / `#F2F0EA` / `#E4E3DD` / `#1D4ED8`, `tabular-nums` cho mọi số tiền VND (`formatVnd`), touch target `min-h-[44px]`.

- [ ] **Step 2: Cập nhật `AdminSidebarNav.tsx` & `ClassRosterPanel.tsx`**

Cho phép cô bật chế độ thu phí + cấp `manualAccessUntil` ngay trên màn hình quản lý lớp.

- [ ] **Step 3: Xây dựng `/admin/tuition` với 3 panel sạch gọn & guard double-submit / stale fetch**

- [ ] **Step 4: Chạy `npx tsc --noEmit && npm run build`**

Expected: 0 errors, build exited 0.

- [ ] **Step 5: Commit**

```bash
git add src/app/\(admin\)/
git commit -m "feat(tuition): add teacher tuition dashboard, multi-bank rotation panel, and class billing config UI"
```

---

### Task 6: Giao diện Học sinh Đóng Học phí VietQR (`/student/tuition`), Paywall Banner & Chốt Phase 5

> **Bắt buộc theo Rule #9 (`AGENTS.md`):** Đọc và áp dụng `impeccable`, `ui-ux-pro-max`, và `design-taste-frontend` trước khi tạo/sửa UI dưới `src/app/**`.

**Files:**
- Modify: `src/app/(student)/student/layout.tsx` (kích hoạt nav `"Học phí"` → `/student/tuition`, highlight tab đang active theo route)
- Modify: `src/app/(student)/student/page.tsx` (hiển thị trạng thái học phí / nút `"Đóng học phí"` nếu lớp đang khóa mềm)
- Modify: `src/app/(student)/student/classes/[classGroupId]/_components/StudentCourseViewer.tsx` (hiển thị Paywall banner rõ lý do + nút `"Mở trang Học phí & VietQR"` khi `!paywall.unlocked`, đồng thời giữ mở mục `isFreePreview`)
- Create: `src/app/(student)/student/tuition/page.tsx`
- Create: `src/app/(student)/student/tuition/_components/{types,StudentTuitionWorkspace,VietQrPaymentModal}.tsx`
- Modify: `docs/STATUS.md`

**Interfaces:**
- Consumes: `/api/student/tuition/invoices`, `/api/student/tuition/invoices/[invoiceId]/qr`, `/api/student/tuition/invoices/[invoiceId]/receipt`, `/api/storage/presign` (`TUITION_RECEIPT`), `compressEssayImageToWebP` (`@/lib/image-compress` với `maxDimension: 1400`, `maxBytes: 250 * 1024`).
- Produces:
  - `/student/tuition`: Danh sách hóa đơn theo từng lớp/đợt (mã chuyển khoản `HP ...`, số tiền VND, hạn nộp, trạng thái, lý do từ chối nếu `REJECTED`).
  - `VietQrPaymentModal`: Hiển thị mã **VietQR** sắc nét, nút Copy nhanh STK / Số tiền / Nội dung CK (`HP ...`), vùng chọn ảnh bill (nén WebP ~150–250KB, tải lên R2 `receipts/`, bấm **"Gửi xác nhận đã đóng"**).

- [ ] **Step 1: Đọc & áp dụng Rule #9 UI skills**

Tối ưu mạnh trên màn hình dọc điện thoại (nút Copy 1 chạm, ảnh QR rõ, không bị tràn ngang).

- [ ] **Step 2: Cập nhật `student/layout.tsx`, `student/page.tsx` & `StudentCourseViewer.tsx` với Paywall UI**

Hiển thị rõ ràng cho học sinh biết bài nào là học thử miễn phí (`Học thử`) và bài nào đang khóa chờ hoàn tất học phí.

- [ ] **Step 3: Xây dựng `/student/tuition` & `VietQrPaymentModal`**

Dùng `compressEssayImageToWebP(file, { maxDimension: 1400, maxBytes: 250 * 1024 })` trước khi PUT lên R2 Presigned URL `TUITION_RECEIPT`.

- [ ] **Step 4: Chạy toàn bộ kiểm thử, typecheck & production build**

Run: `npm test && npx tsc --noEmit && npm run build`
Expected: Toàn bộ test files PASS 100%, `tsc` 0 errors, `next build --turbopack` exit 0.

- [ ] **Step 5: Cập nhật `docs/STATUS.md` bàn giao sang Phase 5.5 & Commit**

Đánh dấu `[x] Phase 5`, ghi nhận kết quả test/build, key exports của `src/modules/tuition/*`, và prompt mở đầu cho **Phase 5.5 (Điểm danh Lớp Offline & Chuyên cần)** (`writing-plans`).

```bash
git add src/ docs/STATUS.md
git commit -m "feat(tuition): add student VietQR payment portal, receipt upload, paywall UI, and complete Phase 5"
```
