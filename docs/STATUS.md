# Project Status (`WebDayHoc`)

- **Current Phase:** Toàn bộ Phase 1–6.5, gói **Prod Cleanup, Security/R2 Hardening & Rebrand (`WebDayHoc` / `wdh`)** và **Phase 7 (QA Suite 6 Tầng, Tối ưu Hiệu năng 500 VU & GitHub Actions CI)** đã hoàn tất và sẵn sàng trên `main` để triển khai VPS cho 2 giáo viên thực tế (`loptoancomai` & `loptoancokimnga`)
- **Status:** Đạt toàn bộ Final Quality Gate (`49/49` Vitest files, `356/356` tests pass; `56/56` Playwright E2E/Security/UI/A11y/Web Vitals pass; `5/5` 500-VU PostgreSQL 16 load SLAs pass; `tsc` 0 errors; `next build --turbopack` exited 0) — chi tiết tại [docs/QA_REPORT.md](./QA_REPORT.md)
- **Last Updated:** 2026-12-02

## Lộ trình Tổng quan
- [x] **Phase 1:** Foundation, Core Schema, Auth (SĐT + Google OAuth, tối đa 2 thiết bị HS), R2 Presigned Storage, Seed và Protected Shells (`/admin`, `/student`)
- [x] **Phase 1.5:** Multi-Tenant Isolation (Custom Domain, Subdomain, `/t/[slug]`, `tenantId` trên User/Session/R2) và cổng `/super-admin`
- [x] **Phase 2:** Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Import Excel, Cây Học liệu (`Term -> Chapter -> Lesson`) và cổng học tập (`/admin/courses`, `/student`)
- [x] **Phase 3:** Tạo đề PDF, Regex đáp án, Bộ chấm điểm GDPT 2018, Ngưỡng đạt `ON_PASS_OR_MAX_ATTEMPTS` & Đề thi thử Freemium
- [x] **Phase 4:** Phòng thi 2 khung, Đồng hồ 2 pha, Nút `±` Phần III, Thanh tiến độ dính đáy mobile, Chống gian lận, Upload ảnh Tự luận WebP & Giao diện Cô chấm 3 cột *(Phase 4A + Phase 4B hoàn tất)*
- [x] **Phase 5:** Học phí VietQR đa tài khoản và Khóa/Mở học liệu *(Hoàn tất & hardening trên `main`)*
- [x] **Phase 5.5:** Điểm danh Lớp Offline (`ClassSession` / `AttendanceRecord`), Lịch học tuần (`scheduleText`) & Quản lý Chuyên cần *(Hoàn tất & hardening trên `main`)*
- [x] **Phase 6:** Thương hiệu Cô giáo (KPI, Lịch học, Bảng vàng che tên, Thư viện ảnh, QR Zalo/Map), Đề thi thử Freemium & Leads, Tiến bộ HS, Phiếu điểm Zalo PNG, Excel kèm chuyên cần & Docker VPS *(Hoàn tất 6A–6D trên `main`)*
- [x] **Phase 6.5:** Gói chỉnh sửa theo phản hồi thực tế của cô giáo (Nhận xét bài làm tự động + thủ công mọi đề, SĐT phụ huynh & nhắn Zalo cá nhân hóa, Bảng TKB Math House + `/lich-hoc` + TKB & link nhóm Zalo từng lớp, Điều chỉnh hóa đơn học phí lẻ, Bootstrap 2 giáo viên production & tối ưu xem PDF mobile/Zalo) *(Hoàn tất trên `main`)*
- [x] **Prod Cleanup & Rebrand (`WebDayHoc` / `wdh`):** Đổi thương hiệu sang `Web Dạy Học` (`WebDayHoc` / `wdh_*`), xóa 4 API route dư & toggle chết, khóa Rate Limit cho Auth/Join-Class, dọn session hết hạn & file R2 mồ côi, hoàn thiện `Dockerfile` (bundle seed `.mjs`) + `icon.tsx`, nâng cấp `/admin` & luồng `"Đổi MK"` *(Hoàn tất trên `main`)*
- [x] **Phase 7:** Bộ kiểm thử toàn diện 6 tầng (Playwright E2E chức năng trên `desktop-chrome`/`mobile-iphone`/`zalo-webview`, OWASP ASVS Multi-Tenant IDOR & RSC Leak/Security Headers, Responsive `360px`–`1440px` + WCAG 2.2 AA + Chaos UX, Load Benchmark 500 HS trên PostgreSQL 16 + Web Vitals/Bundle Budget + Native PG16 DR Drill, tối ưu `0006` + `docker/cluster.mjs` & GitHub Actions CI `.github/workflows/ci.yml`) *(Hoàn tất trên `feat/phase-7-qa-suite`, báo cáo tại [docs/QA_REPORT.md](./QA_REPORT.md))*

## Kết quả Kiểm thử hiện tại (Final Quality Gate — Phase 7 QA Suite)
- `npx tsc --noEmit`: **0 errors** (kèm 0 code `any`, `@ts-ignore`, `@ts-expect-error` trên `src/`, `tests/`, `e2e/`, `scripts/`)
- `npm test`: **49/49 test files, 356/356 tests passed** (`83.45s`, gồm `tests/security/*` 2/2 files, 8/8 tests trên PGlite + R2 mock)
- `npm run build`: **`next build --turbopack` exited 0** (compiled in `9.6s`; `.next/standalone` generated; `27/27` static pages; `First Load JS shared by all: 131 kB`)
- `npm run qa:e2e`: **56/56 Playwright specs passed (`6.9m`)** trên `desktop-chrome` (24), `mobile-iphone` (16), `zalo-webview` (16) — 0 failed, 0 skipped (Functional `33/33`, Security RSC/R2/Headers `9/9`, Responsive/Zalo/PNG `6/6`, WCAG 2.2 AA & Chaos UX `4/4`, Web Vitals & Bundle Budgets `4/4`)
- `npm run qa:load`: **5/5 SLAs PASSED** trên `embedded-postgres@16.16` + 4-worker `docker/cluster.mjs` (500 concurrent starts `p95=20.99ms`, 500 draft syncs + 25 admin reads combined `p95=15.5ms`, 500 4-part submits `p95=25ms` / `0` deadlocks, 100 VietQR `ROTATE_BY_CAP` split `30/70` chính xác, ma trận `15,000` cells `p95=321.01ms` + Excel `685.1ms`, RSS delta `+50.75 MB`)
- `npm run qa:docker`: **`NATIVE PG16 DR PASSED (Docker daemon unavailable on host)`** (`24/24` bảng khớp `COUNT(*)` sau dump/restore + UTC timestamp parity)
- `npm run qa:smoke:r2`: **`SKIPPED (live R2 credentials not configured)`** (chờ chạy lại trên VPS/CI có bucket Cloudflare R2 thật)
- **Báo cáo chi tiết & nhật ký Fix-on-Discovery:** [docs/QA_REPORT.md](./QA_REPORT.md)

## Tóm tắt Phase 7 (QA Suite 6 Tầng, Tối ưu Hiệu năng & CI)
- **Hạ tầng QA & Tối ưu Production (`0006_perf_exam_attempt_indexes`, `docker/cluster.mjs`, `src/lib/env.ts`, `next.config.ts`):**
  - Thêm `R2_ENDPOINT_URL` (chỉ bật `forcePathStyle` khi dùng mock cục bộ), sửa singleton Prisma trong `src/lib/db.ts`, bổ sung Security Headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`) ở `next.config.ts` & `docker/Caddyfile`, và sửa mặc định `DATABASE_URL` (`webdayhoc`) trong `docker-compose.yml`.
  - Thêm migration `0006_perf_exam_attempt_indexes` (B-tree index cho `ExamAttempt` & `TuitionInvoice`), cụm worker `docker/cluster.mjs` (`node:cluster`, `min(4, cpus)` workers, `compress: false` nhường Caddy nén), gộp SQL `$queryRaw` + React `cache()` cho session/tenant/`/admin`, tách `pg_advisory_xact_lock` trước CTE `INSERT` tránh `READ COMMITTED` race, và đẩy tổng hợp ma trận `15,000` ô về PostgreSQL `GROUP BY`.
- **Hardening Bảo mật, Mobile/Zalo & WCAG 2.2 AA (`src/modules/**`, `src/app/**`):**
  - Chặn `%` traversal ở 5 R2 key validators, `await` xóa R2 mồ côi thay cho fire-and-forget, strip ký tự điều khiển trước vòng lặp fixed-point HTML tags lồng nhau trong `teacherComment` (chống bypass `<\u0000script>`), đọc cookie từ `Request` & kiểm tra `tenantId` ở `/api/storage/presign` & `/api/super-admin/**`.
  - Sửa `step={1000}` trên `BillingCyclesPanel`, chống race đổi ngày (kèm guard giải phóng `pendingStudentIdsRef`/`savingMetaRef` theo `activeSessionIdRef`) & double-click Slow-3G ở `SessionRollCallBoard` & `VietQrPaymentModal`, khắc phục tràn ngang `360px`/`375px` CSS Grid/`<select>`, đạt 0 lỗi Axe WCAG 2.2 AA trên 11 màn hình, hiển thị banner Zalo WebView mở Safari/Chrome an toàn không lộ R2 URL khi `allowDownload: false`, và nâng độ phân giải xuất PNG `BrandedScoreCardModal` `>= 1000px`.
- **GitHub Actions CI (`.github/workflows/ci.yml`):** Tự động chạy `verify-unit-security-build` (`timeout-minutes: 15`, chạy `tsc`, `npm test`, `npm run build`) và `verify-e2e-ui-a11y` (`timeout-minutes: 25`, chạy Playwright Chromium `npm run qa:e2e`, upload `playwright-report/` khi fail) với `permissions: contents: read` trên mọi `push`/`pull_request` vào `main`.

## Tóm tắt Prod Cleanup, Hardening & Rebrand (`WebDayHoc` / `wdh`)
- **Rebrand `WebChamBai` → `WebDayHoc` (`Web Dạy Học`):** Đổi toàn bộ metadata, tên hiển thị mặc định, `package.json` (`web-day-hoc`), creator Excel báo cáo (`WebDayHoc`), biến hạ tầng (`docker-compose*.yml`, `.env.example`, `restore.sh`), cookie & khóa nháp (`wdh_tenant`, `wdh_super_session`, `wdh_google_state`, `wdh_session_<slug>`, `wdh_draft_<slug>_<attemptId>`). Vẫn giữ nguyên tenant slug `loptoancomai` và URL repo GitHub.
- **Dọn mã dư thừa:** Xóa 4 API route không còn dùng (`/api/public/branding`, `/api/public/trial-exams`, `/api/public/trial-exams/[examId]`, `/api/student/progress`) và nút bật/tắt `honorShowAvatar` chưa nối hiển thị trong `BrandingAdminWorkspace`.
- **Bảo mật & Dọn dẹp Dữ liệu/R2:** Bổ sung `consumePublicRateLimit` cho `/api/auth/login` (20/300s), `/api/auth/register` (10/600s), `/api/auth/change-password` (10/300s), `/api/student/join-class` (15/300s); tỉ lệ 5% dọn `Session` hết hạn trong `createSession` (`src/modules/auth/session.ts`); thêm `deleteObjectFromR2BestEffort` (`src/modules/storage/r2.ts`, kiểm tra chặt tiền tố `tenants/<tenantId>/`) và móc vào xóa tài liệu bài học (`curriculum.ts`), cập nhật/xóa PDF đề/đáp án (`exams/service.ts`) và thay/xóa logo, cover, ảnh bảng vàng (`branding/service.ts`).
- **Docker Production & Hoàn thiện UI:** Thêm `public/.gitkeep`, `src/app/icon.tsx` (`32×32` `ĐH`), cập nhật `.dockerignore`, và dùng `esbuild` bundle `prisma/seed.ts` + `scripts/seed-production-tenants.ts` thành `scripts/seed.mjs` và `scripts/seed-production-tenants.mjs` trong `Dockerfile`; bổ sung liên kết `"Đổi MK"` ở header Admin/Student/Super-Admin, hỗ trợ đặt mật khẩu lần đầu không cần `currentPassword` cho tài khoản Google OAuth, và nâng cấp `/admin` với 4 thẻ tác vụ hằng ngày (`waitingEssayCount`, `pendingInvoiceCount`, `totalPendingStudents`, `newLeadCount`) cùng phím tắt thao tác nhanh.

## Tóm tắt Phase 6.5 (Migration `0005_teacher_feedback_enhancements`)
- **Schema & Migration (`0005`):** Thêm `User.parentPhone`, `ClassGroup.zaloGroupUrl`, `SiteSetting.addressText`/`scheduleTitle`/`scheduleSubtitle`, `ExamAttempt.autoComment`, `TuitionInvoice.adjustmentNote` kèm ràng buộc độ dài `CHECK` trong PostgreSQL.
- **Nhận xét bài làm tự động + thủ công mọi đề (`src/modules/exams/auto-comment.ts`, `attempts.ts`, `essay-grading.ts`, `reports/service.ts`):** Phân tích điểm từng phần GDPT 2018 (I–IV) và xu hướng tiến bộ so với tối đa 5 bài trước để tự sinh `autoComment` miễn phí ngay khi nộp/chấm; mở khóa chấm lời phê thủ công `teacherComment` cho **mọi đề** (kể cả đề trắc nghiệm không có Phần IV), nút *"Chèn vào lời phê để sửa"* 1 chạm, và đồng bộ hiển thị tại trang kết quả HS, biểu đồ tiến bộ, báo cáo Excel và Phiếu điểm Zalo PNG.
- **SĐT Phụ huynh & Nhắn Zalo cá nhân hóa (`src/modules/courses/roster.ts`, `src/modules/attendance/helpers.ts`):** Chuẩn hóa copy đăng ký/bổ sung hồ sơ nhấn mạnh **SĐT phụ huynh**, hỗ trợ cột Excel tùy chọn thứ 5 `"SĐT Phụ huynh (nếu khác)"` và sửa trực tiếp từng dòng trong danh sách lớp; lưu link `"Nhóm Zalo lớp"` (`zaloGroupUrl`), nút mở nhóm Zalo nhanh và danh sách gửi tin nhắn Zalo riêng từng phụ huynh có học sinh vắng/đi muộn tại `SessionRollCallBoard`.
- **Thời khóa biểu Math House & TKB từng lớp (`src/modules/branding/schedule.ts`, `WeeklyScheduleTable`, `src/app/lich-hoc/page.tsx`, `StudentCourseViewer`):** Bảng lịch học 3 cột `LỚP | BUỔI 1 | BUỔI 2` gom theo khối, trang chuyên biệt `/lich-hoc`, cấu hình `addressText`/`scheduleTitle`/`scheduleSubtitle` ở `/admin/branding`, hiển thị **Thời khóa biểu lớp học** (Buổi 1 / Buổi 2 + link Nhóm Zalo lớp + link `/lich-hoc`) ngay trong `/student/classes/[classGroupId]` (không dùng bảng thông báo ghim trong lớp theo đúng ý kiến cô).
- **Điều chỉnh hóa đơn học phí lẻ (`adjustTuitionInvoice`, `PATCH /api/admin/tuition/invoices/[invoiceId]` `ADJUST`):** Cho phép cô sửa số tiền VND và ghi chú (`adjustmentNote`) cho từng học sinh chưa quyết toán (nghỉ có phép, giảm học phí...), tự reset ghim VietQR cũ nếu số tiền thay đổi, và hiển thị ghi chú minh bạch cho học sinh.
- **Production Bootstrap 2 Giáo viên & Mobile/Zalo PDF:** Thêm script idempotent `scripts/seed-production-tenants.ts` (`npm run db:seed:teachers`) tạo sẵn 2 tenant độc lập cho **Cô Mai** (`loptoancomai` / `0983528303`) và **Cô Kim Nga** (`loptoancokimnga` / `0768247153`) cùng địa chỉ dạy thực tế, tài liệu [docs/DEPLOYMENT_VPS.md](DEPLOYMENT_VPS.md), và hướng dẫn mở bằng Safari/Chrome trên mobile/Zalo browser tại `ExamPdfViewerPane` & `StudentCourseViewer`.
- **Bảng Ma trận Tổng hợp Điểm & Số lượt làm bài (`src/modules/reports/matrix.ts`, `matrix-helpers.ts`, `ExamProgressMatrixPanel.tsx`, `/api/admin/reports/matrix/**`):** Chỉ hiển thị tại `/admin/reports` cho cô giáo theo dõi toàn khóa/học kỳ/chương và từng ca học (kèm nhóm HS ngoài danh sách lớp nếu có), tính **điểm cao nhất** theo ô nhiệt (`xanh 9–10`, `vàng 5–8,5`, `cam <5`, `xanh lam* chờ chấm TL`), hiển thị đồng thời **Số đề đã làm** và **Tổng lượt làm** (hỗ trợ 3 chế độ ô + bật/tắt che tên), phủ nền hồng `"CHƯA LÀM ĐỀ NÀO"` + copy nhắc Zalo, xuất **ảnh PNG mang nhận diện thương hiệu cô giáo** (`logoUrl`/monogram, `brandName`, `teacherName`, `primaryColor`, hotline/địa chỉ) không bị cắt cuộn ngang và xuất **Excel màu `.xlsx`** 2 sheet.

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
  - `service.ts`: `openOrGetClassSession`, `listClassSessions`, `getClassSessionDetail`, `updateClassSession`, `updateAttendanceRecords`, `updateClassSessionMeta`, `getClassMonthlyAttendanceSummary`, `getStudentAttendanceHistory`
- **Hardening sau rà soát PR #2 (tích hợp trên `main`):** Thống nhất `updateClassSession` bọc 1 `$transaction` + `pg_advisory_xact_lock` giữ nguyên cảnh báo vắng liên tiếp `>= 2` khi mới mở buổi điểm danh (`PRESENT` mặc định) và giới hạn streak theo mốc cuối tháng (`upToDate`), tích hợp kiểm tra Paywall học phí (`getStudentClassPaywallState` & `isFreePreview`) cho link bài học bù & lọc truy vấn `pendingMakeupLessons` ở DB, trả `sessionNote` trong `formatZaloAttendanceReport` và `/student`, chống stale fetch bằng `AbortController` + hàng đợi tuần tự hóa thao tác 1 chạm trên `SessionRollCallBoard`, thêm ô nhập `scheduleText` khi tạo ca học mới và ô nhập `note` buổi học, giữ nguyên `Paywall` badges ở `/student` và tab `Học phí` ở `AdminSidebarNav`.

## Hardening & Routes Phase 5 (trên `main`)
- **Routes Phase 5:** `/admin/tuition`, `/student/tuition`, `/api/admin/bank-accounts/**`, `/api/admin/class-groups/[classGroupId]/billing-cycles`, `/api/admin/tuition/invoices/**`, `/api/admin/enrollments/[enrollmentId]/manual-access`, `/api/student/tuition/invoices/**`
- **Routes Phase 5.5:** `/admin/attendance`, `/api/admin/class-groups/[classGroupId]/sessions`, `/api/admin/attendance/sessions/[sessionId]`, `/api/admin/class-groups/[classGroupId]/attendance-summary`, `/api/student/attendance`
- **Hardening trước đó trên `main` (PR #1 Phase 5):** Xử lý sạch `TuitionPaymentRequiredError` ở `/student/exams/[examId]` để hiện lịch sử bài đã nộp + link `/student/tuition` (không 500, không lộ PDF/đáp án), giữ đề đã có lượt nộp trong `getStudentCourseCurriculum` kèm cờ `paywallLocked`, sửa `REJECTED` → `paymentStatus: "UNPAID"`, chặn truy thu đợt hết hạn trước `joinedAt`, lọc hóa đơn `ONE_TIME` theo `billingCycleId = null`, kiểm tra toàn bộ lớp `ACTIVE` của khóa khi mở đề không truyền `classGroupId`, bọc `$transaction` + advisory lock ở `submitTuitionReceipt` & `reopenTuitionInvoice`, chuẩn hóa Zod query, ưu tiên mặc định `PENDING_REVIEW` ở `/admin/tuition`, guard `AbortController` + vùng chạm `>= 44px` trên mobile.

## Key Module Exports (Phase 5)
- `src/modules/tuition/domain-errors.ts` & `src/modules/tuition/errors.ts`: `TuitionError`, `TuitionNotFoundError`, `TuitionAccessError`, `TuitionValidationError`, `TuitionPaymentRequiredError` (HTTP `403`, `TUITION_PAYMENT_REQUIRED`), `tuitionErrorResponse` (đã tích hợp vào `courseErrorResponse` & `examErrorResponse`)
- `src/modules/tuition/banks.ts` & `src/modules/tuition/vietqr.ts`: `VIETNAM_BANKS` (15 ngân hàng Napas BIN phổ biến), `normalizeTransferPurpose`, `computeCrc16Ccitt`, `buildVietQrPayload`, `renderVietQrDataUrl`, `generateTransferCodeCandidate`
- `src/modules/tuition/bank-routing.ts`: `QR_PIN_TTL_MS` (72h), `normalizePinnedHistoryFromDb`, `getVnCalendarMonthRange`, `getMonthlyBankLoads`, `selectBankAccountForRotateByCap`, `createBankAccount`, `listBankAccounts`, `updateBankAccount`, `deleteBankAccount`, `pinBankAccountForInvoice` (khóa `pg_advisory_xact_lock` theo `tenantId`, bảo toàn `pinnedHistoryJson`)
- `src/modules/tuition/paywall.ts`: `SETTLED_INVOICE_STATUSES`, `PaywallReason`, `PaywallEvaluationResult`, `evaluateClassPaywallFromRecords`, `getStudentClassPaywallState`, `evaluateStudentClassPaywall` (tích hợp trực tiếp vào `getStudentCourseCurriculum`, `getAuthorizedLessonDocumentUrl`, và `resolveStudentExamContext` mà không chặn lịch sử bài thi đã nộp)
- `src/modules/tuition/service.ts`: `deriveTuitionStatusBreakdown` (tách biệt `paymentStatus`, `reviewStatus`, `cardColor` Trắng/Vàng/Xanh), `validateReceiptR2Key` (`tenants/<tenantId>/receipts/`), `listBillingCycles`, `createBillingCycleAndInvoices`, `ensureStudentTuitionInvoices`, `listStudentTuitionInvoices`, `getStudentInvoiceQr`, `submitTuitionReceipt` (chặn dùng trùng ảnh minh chứng giữa nhiều hóa đơn), `listTeacherTuitionInvoices`, `approveTuitionInvoices`, `rejectTuitionInvoice`, `settleTuitionInvoiceManually`, `reopenTuitionInvoice`, `grantManualAccessUntil`
- `src/modules/courses/service.ts` *(cập nhật Phase 5)*: `updateClassGroup`, `listTeacherCourses`, `getTeacherCourseDetail` hỗ trợ `billingMode`, `tuitionAmount`, `bankRoutingMode`, `fixedBankAccountId` (khóa chặt theo `tenantId`)
- Phase 5 API & UI:
  - Admin APIs: `/api/admin/bank-accounts/**`, `/api/admin/class-groups/[classGroupId]/billing-cycles`, `/api/admin/tuition/invoices/**`, `/api/admin/enrollments/[enrollmentId]/manual-access`
  - Student APIs: `/api/student/tuition/invoices`, `/api/student/tuition/invoices/[invoiceId]/qr`, `/api/student/tuition/invoices/[invoiceId]/receipt`
  - Admin UI: `AdminSidebarNav` mở mục `"Học phí"` (`/admin/tuition`), `ClassRosterPanel` cấu hình học phí lớp & cấp đặc cách `manualAccessUntil`, `/admin/tuition` (`TuitionAdminWorkspace`, `TuitionReviewTable` dạng Thẻ màu Trắng/Vàng/Xanh + Bảng duyệt hàng loạt + Modal xem/phóng to/xoay ảnh bill & lịch sử STK ghim + điều chỉnh trạng thái, `BillingCyclesPanel`, `BankAccountsPanel`)
  - Student UI: `StudentHeaderNav` kích hoạt tab `"Học phí"` (`/student/tuition`), `/student` hiển thị trạng thái học phí trên thẻ lớp, `StudentCourseViewer` hiển thị Paywall banner & nhãn `Học thử`, `/student/tuition` (`StudentTuitionWorkspace`, `VietQrPaymentModal` nén WebP tối đa 1400px / 250KB tải thẳng lên R2 `receipts/`)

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

## Lệnh Chạy Local Dev & Kiểm thử QA
```bash
npm run db:local   # PGlite 127.0.0.1:5433 (tự chạy tuần tự các migration 0001+)
npx prisma db seed # Tạo Super Admin (nếu cấu hình env) và Tenant mặc định
npm run dev        # Next.js dev server (--turbopack)
npm test           # Chạy toàn bộ Vitest suite (49 files / 356 tests)
npm run build      # Build production standalone (--turbopack)
npm run qa:e2e     # Chạy toàn bộ Playwright E2E, Security, UI/UX, WCAG 2.2 AA & Web Vitals
npm run qa:load    # Benchmark 500 học sinh đồng thời trên PostgreSQL 16
npm run qa:docker  # Kiểm tra Docker / Native PG16 Disaster Recovery
```

## Giai đoạn tiếp theo (Go-Live VPS cho `loptoancomai` & `loptoancokimnga`)
```text
Merge nhánh feat/phase-7-qa-suite vào main, thực hiện Checklist Go-Live trong docs/QA_REPORT.md & docs/DEPLOYMENT_VPS.md (cấu hình .env R2 thật, chạy npm run qa:smoke:r2 & npm run qa:docker trên VPS Docker, bootstrap 2 tenant loptoancomai & loptoancokimnga, trỏ DNS & kiểm tra On-Demand TLS Caddy + cron backup R2).
```
