# Báo cáo Kiểm thử Toàn diện 6 Tầng (`WebDayHoc`) — Phase 7 QA Suite

- **Ngày kiểm thử:** `2026-12-02`
- **Nhánh kiểm thử:** `feat/phase-7-qa-suite`
- **Phạm vi:** Kiểm thử tích hợp, đầu-cuối (Desktop/Mobile/Zalo WebView), bảo mật đa tenant OWASP ASVS, WCAG 2.2 AA & Chaos UX, tải nặng 500 học sinh đồng thời trên PostgreSQL 16, Core Web Vitals/Bundle Budget, Cloudflare R2 smoke & Disaster Recovery (DR).
- **Môi trường chạy thực tế:** Windows host (`embedded-postgres@16.16` 64-bit Visual C++ build 1944 cho load/DR; `@electric-sql/pglite` cho Vitest & Playwright; R2 mock server HTTP cục bộ cho E2E/load; Node.js v22 + Chromium `158.0.8127.18` qua Playwright `1.65.0`).

---

## 1. Bảng Tổng hợp Kết quả Theo Tầng

| Tầng | Phạm vi & Lệnh thực thi | Kết quả quan sát thực tế | Trạng thái |
| --- | --- | --- | --- |
| **TypeScript & Code Hygiene** | `npx tsc --noEmit` + `git grep` kiểm tra `any`, `@ts-ignore`, `@ts-expect-error` trên `src/`, `tests/`, `e2e/`, `scripts/` | `0` lỗi biên dịch TypeScript (`exit 0`); `0` code `any` / `@ts-ignore` / `@ts-expect-error` | **PASS** |
| **Tầng 1–2: Vitest Unit, Integration & Security** | `npm test` (`tests/**/*.test.ts`, gồm `tests/security/*` với PGlite thực & R2 mock) | **`49/49` test files pass, `356/356` tests pass** (`83.45s`), trong đó `tests/security/*` (`2/2` files, `8/8` tests) pass 100% | **PASS** |
| **Production Build** | `npm run build` (`next build --turbopack`, standalone) | `exit 0`, biên dịch trong `9.6s`, `27/27` static pages, `First Load JS shared by all: 131 kB` | **PASS** |
| **Tầng 3: Playwright Functional E2E** | `npm run qa:e2e` (`e2e/functional/*` trên `desktop-chrome`, `mobile-iphone`, `zalo-webview`) | **`33/33` tests pass** (`11` tests × `3` projects), `0` failed, `0` skipped | **PASS** |
| **Tầng 3B: Playwright Security E2E** | `npm run qa:e2e` (`e2e/security/rsc-leak-and-headers.spec.ts` trên 3 projects) | **`9/9` tests pass** (`3` tests × `3` projects): `0` rò rỉ đáp án qua RSC `__next_f`/network, dọn R2 vật lý, đủ Security Headers & Cookie flags | **PASS** |
| **Tầng 4A: Responsive, Touch, Zalo & PNG** | `npm run qa:e2e` (`e2e/ui-ux/responsive-touch-and-zalo.spec.ts` trên 3 projects) | **`6/6` tests pass** (`2` tests × `3` projects): `0` tràn ngang (`360px`–`1440px`), nút chạm `>= 44px`, không che nút nộp/tự luận, Zalo PDF CTA an toàn, PNG không cắt biên | **PASS** |
| **Tầng 4B: WCAG 2.2 AA & Chaos UX** | `npm run qa:e2e` (`e2e/ui-ux/accessibility-and-chaos-ux.spec.ts` trên `desktop-chrome`) | **`4/4` tests pass**: `0` lỗi Axe WCAG 2.2 AA trên 11 màn hình (13 trạng thái), khôi phục nháp offline `10/10`, miễn phạt camera `90s`, chống double-click Slow-3G (`400ms`) | **PASS** |
| **Tầng 5A: Web Vitals & Bundle Budget** | `npm run qa:e2e` (`e2e/ui-ux/web-vitals-and-bundle.spec.ts` trên `desktop-chrome`) | **`4/4` tests pass**: mọi shared bundle `< 180 kB` gzipped; `LCP < 2500ms`, `CLS = 0 < 0.05`, `TTFB < 400ms` | **PASS** |
| **Tổng Playwright Toàn Suite** | `npm run qa:e2e` | **`56/56` tests pass (`6.9m`)**, `0` failed, `0` skipped | **PASS** |
| **Tầng 5B: Load Benchmark 500 VU (PG16)** | `npm run qa:load` (`embedded-postgres@16.16`, `docker/cluster.mjs` 4 workers) | **`5/5` SLAs PASS**, `0` lỗi `5xx`, `0` deadlocks | **PASS** |
| **Tầng 6A: Live Cloudflare R2 Smoke** | `npm run qa:smoke:r2` (`scripts/qa-smoke-r2-real.ts`) | `SKIPPED (live R2 credentials not configured)` (`exit 0`) — chưa có credentials R2 thật trên máy dev Windows | **SKIPPED (Cần chạy lại khi có `.env` R2 thật)** |
| **Tầng 6B: Docker / Native PG16 DR Drill** | `npm run qa:docker` (`scripts/qa-docker-dr-drill.ts`) | `NATIVE PG16 DR PASSED (Docker daemon unavailable on host)` (`exit 0`): `24/24` bảng khớp `COUNT(*)` (`Tenant=3, User=4, SiteSetting=3`), parity UTC timestamp, kiểm tra `/api/health` & `/api/internal/caddy-ask` | **PASS (Native PG16 Fallback)** |

---

## 2. Số liệu Hiệu năng Thực tế

### 2.1. Benchmark 500 Học sinh Đồng thời trên PostgreSQL 16.16 (`npm run qa:load`)

- **File kết quả:** `.qa-artifacts/load-benchmark.json` (timestamp `2026-12-02T14:23:50.492Z`)
- **Cơ sở dữ liệu:** `PostgreSQL 16.16, compiled by Visual C++ build 1944, 64-bit` (`embedded-postgres@16.16`)
- **Cụm ứng dụng:** `docker/cluster.mjs` (`4` Node workers, `connection_limit=12`/worker, `pool_timeout=30`)
- **Dữ liệu giả lập:** Tenant `qa-load-500` với `500` học sinh, `29` đề lịch sử (`14.500` lượt làm bài, `15.000` ô ma trận), `1` đề 4 phần đang mở, `100` hóa đơn học phí chưa thanh toán, `2` tài khoản ngân hàng `ROTATE_BY_CAP` (hạn mức ngân hàng 1 = `15.000.000 đ`).

| Bước | Kịch bản kiểm tải | Ngưỡng SLA | Số liệu thực đo (`ms` / tỷ lệ) | Kết quả |
| --- | --- | --- | --- | --- |
| **Step 1** | 500 học sinh bắt đầu thi đồng thời (ramp `3s`) | `0%` `5xx`, `p95 < 600ms`, `500/500` `IN_PROGRESS` | `p50=10.79ms`, `p95=20.99ms`, `p99=80.54ms`, `max=110.63ms`, `avg=13.27ms`, `5xx=0`, `non2xx=0`, `db=500/500` | **PASS** |
| **Step 2** | 500 `PATCH /draft` + 25 `GET /admin` song song | `0%` `5xx`, combined `p95 < 400ms` | Combined `p50=7.41ms`, `p95=15.5ms`, `p99=23.04ms`, `max=43.64ms` (Draft `p50=7.35ms`, `p95=10.07ms`, `max=16.41ms`; Admin `p50=19.47ms`, `p95=41.74ms`, `max=43.64ms`), `5xx=0` | **PASS** |
| **Step 3** | 500 lượt nộp bài 4 phần (client jitter `0–8s`) | `0%` `5xx`/deadlocks, `p95 < 800ms`, `500/500` `WAITING_ESSAY` + `autoScore` + `autoComment` | `p50=18.71ms`, `p95=25ms`, `p99=34.27ms`, `max=79.26ms`, `waitingEssay=500/500`, `autoScore=500/500`, `totalScore=null (500/500)`, `submittedAt=500/500`, `autoComment=500/500`, `deadlocks=0`, `5xx=0` | **PASS** |
| **Step 4** | 100 yêu cầu tạo VietQR `ROTATE_BY_CAP` đồng thời (`Promise.all`) | `0%` `5xx`, chia chính xác `30/70` không vượt trần | `p50=1603.7ms`, `p95=2306.24ms`, `p99=2365.51ms`, `max=2380.13ms`, `5xx=0`, `split=30/70`, `unassigned=0`, `bank1AssignedAmountVnd=15,000,000` | **PASS** |
| **Step 5** | Ma trận `500 × 30` (`15.000` ô) & Xuất Excel `.xlsx` | Matrix `p95 < 1500ms`, Excel `< 3000ms`, RSS delta `< 250 MB` | Matrix `p50=288.43ms`, `p95=321.01ms`, `max=321.01ms` (`15,000` ô); Excel `685.1ms` (`73,546 B`); Process-tree RSS `978.58 MB -> 910.11 MB` (peak `1029.33 MB`, delta `+50.75 MB`) | **PASS** |

### 2.2. Core Web Vitals & Kích thước First Load JS Bundle (Chromium `PerformanceObserver` & `.next` Manifests)

- **Shared Bundle Budgets (Ngưỡng `< 180 kB` gzipped):**
  - `next build` báo cáo `First Load JS shared by all: 131 kB`.
  - Kiểm tra `.next/build-manifest.json` & `.next/app-build-manifest.json`:
    - `rootMainOnly`: `105.82 kB gz`
    - `rootMain + polyfill`: `144.52 kB gz`
    - `commonAllPages + polyfill`: `151.91 kB gz`
  - Tổng chunk theo từng route (gzipped): `/` = `117.67 kB`, `/lich-hoc` = `117.67 kB`, `/student` = `130.63 kB`, `/student/exams/[examId]` = `160.19 kB`, `/admin/reports` = `139.02 kB`.

| Route kiểm tra | LCP (`< 2500ms`) | CLS (`< 0.05`) | TTFB (`< 400ms`) | Trạng thái |
| --- | --- | --- | --- | --- |
| Public Tenant Landing (`/t/loptoancomai` → `/`) | `216ms` (`h1`) | `0` | `39.7ms` (`total=50.3ms`) | **PASS** |
| Public Weekly Schedule (`/lich-hoc`) | `92ms` (`h2`) | `0` | `28.1ms` (`total=29.2ms`) | **PASS** |
| Student Dashboard (`/student`) | `160ms` (`p`) | `0` | `91.3ms` (`total=92.1ms`) | **PASS** |
| Student Exam Room (`/student/exams/qa-exam-a-gdpt2018`) | `100ms` (`h1`) | `0` | `43.5ms` (`total=44.9ms`) | **PASS** |
| Teacher Reports (`/admin/reports`) | `176ms` (`p`) | `0` | `102.3ms` (`total=104.3ms`) | **PASS** |

---

## 3. Nhật ký Lỗi & Tối ưu đã Khắc phục Triệt để (`Fix-on-Discovery`)

Mọi vấn đề phát hiện trong quá trình kiểm thử đều được sửa tận gốc trong mã nguồn ứng dụng (`src/**`, `next.config.ts`, `docker/**`, `docker-compose.yml`, `prisma/**`), không nới lỏng bất kỳ assertion nào:

1. **Rò rỉ kết nối Prisma Singleton giữa các chunk SSR và API Route (`src/lib/db.ts`):**
   - *Phát hiện (Task 1):* Trong bản build standalone Next.js 15 Turbopack, `globalForPrisma.prisma = db` chỉ lưu khi `NODE_ENV !== "production"`, khiến chunk SSR và chunk API tạo hai pool `PrismaClient` riêng biệt.
   - *Khắc phục:* Luôn lưu `globalForPrisma.prisma = db` trên `globalThis` trong mọi môi trường để tái sử dụng một connection pool duy nhất mỗi worker.
2. **Lỗi HTML5 `stepMismatch` âm thầm chặn tạo đợt thu học phí chẵn chục nghìn (`src/app/(admin)/admin/tuition/_components/BillingCyclesPanel.tsx`):**
   - *Phát hiện (Task 2):* `#cycle-amount` đặt `min={1000}` kèm `step={10000}`, khiến các mức tròn `600.000 đ` không thỏa `(value - 1000) % 10000 === 0` và bị trình duyệt chặn submit im lặng.
   - *Khắc phục:* Đồng bộ `step={1000}` với `min={1000}`.
3. **Race Condition khi chuyển ngày điểm danh hoặc thao tác meta/trạng thái song song (`src/app/(admin)/admin/attendance/_components/SessionRollCallBoard.tsx`):**
   - *Phát hiện (Task 2, Fix Round 1 & Final Review):* Khi cô giáo đổi ngày điểm danh nhanh lúc `PATCH` đang chạy, phản hồi hoặc khối `finally` của buổi cũ có thể ghi đè state/ref (`pendingStudentIdsRef`, `savingMetaRef`) của buổi mới và `handleSaveSessionMeta` đi ngoài hàng đợi tuần tự.
   - *Khắc phục:* Theo dõi `activeSessionIdRef` và `mutationSeqRef`, tuần tự hóa `handleSaveSessionMeta` qua `mutationQueueRef`, đặt lại `savingMeta` khi đổi `session.id`, và kiểm tra khớp `activeSessionIdRef.current === targetSessionId` trước mọi cập nhật state cũng như khi giải phóng `pendingStudentIdsRef` / `savingMetaRef` trong `finally`.
4. **Tràn ngang CSS Grid trên màn hình mobile `360px`–`375px` & thiếu vùng chạm `>= 44px` (`src/app/**`):**
   - *Phát hiện (Task 2 & Task 4):* Một số lưới đáp ứng (`AdminShellFrame.tsx`, `ClassRosterPanel.tsx`, `TenantManager.tsx`, `super-admin/layout.tsx`, `PublicTrialExamWorkspace.tsx`, `ReportsAdminWorkspace.tsx`, `ExamProgressMatrixPanel.tsx`, `AttendanceAdminWorkspace.tsx`, `SessionRollCallBoard.tsx`, `TuitionReviewTable.tsx`) thiếu `grid-cols-1`, `minmax(0, ...)`, hoặc `min-w-0 w-full max-w-full` cho `<select>`/URL dài, gây tràn `scrollWidth > innerWidth` ở `360px`/`375px`; một số nút/liên kết công khai và điều hướng thiếu `min-h-[44px]` trên mobile.
   - *Khắc phục:* Chuẩn hóa `grid-cols-1` + `min-w-0` + `w-full max-w-full` và bổ sung `min-h-[44px]` trên mobile cho các màn hình public, auth, student và admin đã kiểm tra.
5. **Sai cấu hình DB mặc định trong `docker-compose.yml` & thiếu Security Headers (`next.config.ts`, `docker/Caddyfile`, `docker-compose.yml`):**
   - *Phát hiện (Task 3):* `docker-compose.yml` dòng 39 mặc định `webchambai` trong `DATABASE_URL` trong khi service `db` mặc định `webdayhoc`; `next.config.ts` chưa khai báo HTTP security headers và `docker/Caddyfile` thiếu `X-Frame-Options` & `Permissions-Policy`.
   - *Khắc phục:* Sửa mặc định `webdayhoc` trong `docker-compose.yml`; cấu hình `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy: camera=(), microphone=(), geolocation=()` ở cả `next.config.ts` và `docker/Caddyfile`.
6. **Lỗ hổng path traversal mã hóa URL `%2e%2e`/`%00` trong R2 key & dọn rác R2 bất đồng bộ (`src/modules/storage/r2.ts`, `exams/service.ts`, `courses/curriculum.ts`, `tuition/service.ts`, `branding/service.ts`):**
   - *Phát hiện (Task 3):* Các hàm validate key chưa chặn ký tự `%`; đồng thời lệnh xóa R2 dùng `void deleteObjectFromR2BestEffort(...)` không `await`, tạo race khiến file cũ vẫn còn ngay sau khi handler trả HTTP 200.
   - *Khắc phục:* Cấm ký tự `%` ở cả 5 validator R2 key và `await deleteObjectFromR2BestEffort(...)` khi thay/xóa PDF đề, tài liệu bài học, asset thương hiệu và bảng vàng.
7. **Lọc HTML injection lồng nhau / chèn ký tự điều khiển trong nhận xét giáo viên & xác thực cookie API ngoài App Router (`src/modules/exams/essay-grading.ts`, `src/app/api/storage/presign/route.ts`, `src/modules/super-admin/http.ts`):**
   - *Phát hiện (Task 3 & Final Review):* Chuỗi dạng `<<script>script>`, tag chưa đóng, hoặc chèn ký tự điều khiển ASCII (`<\u0000script>alert(1)</\u0000script>`) khi stripping control characters diễn ra *sau* vòng lặp regex có thể qua mặt regex `/<\/?[a-zA-Z][^>]*>?/g` và tái cấu trúc thành `<script>` sau khi làm sạch; đồng thời `presign` và `/api/super-admin/tenants*` ban đầu chỉ đọc `next/headers` `cookies()` mà chưa đọc trực tiếp `request.headers.get("cookie")`.
   - *Khắc phục:* Strip ký tự điều khiển ASCII (`[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]`) **trước** vòng lặp fixed-point bóc HTML comments và thẻ lồng/chưa đóng trong `normalizeTeacherCommentInput` (vẫn giữ nguyên biểu thức toán học như `"x < 5 và a < b"`, có regression test tại `tests/security/r2-and-injection-guards.test.ts`); bổ sung đọc cookie từ `Request` + kiểm tra tường minh `session.user.tenantId === tenant.id` tại `/api/storage/presign`.
8. **Hướng dẫn Zalo WebView PDF an toàn khi `allowDownload: false` & độ phân giải xuất ảnh PNG (`ExamPdfViewerPane.tsx`, `StudentCourseViewer.tsx`, `BrandedScoreCardModal.tsx`):**
   - *Phát hiện (Task 4):* Trong Zalo WebView cần banner *"Mở bằng Safari / Chrome"* trỏ về URL trang an toàn (tuyệt đối không lộ URL presigned R2 khi `allowDownload: false`); đồng thời `BrandedScoreCardModal` xuất PNG `< 900px` trên màn hình hẹp.
   - *Khắc phục:* Bổ sung banner Zalo trỏ `window.location.href` + nút sao chép link đạt chuẩn `44px`, và tính `pixelRatio = Math.max(3, Math.ceil(1000 / baseWidth))` trong `BrandedScoreCardModal.tsx`.
9. **Độ tương phản WCAG 2.2 AA, nhãn form và bàn phím cho bảng cuộn ngang (`LoginForm.tsx`, `RegisterForm.tsx`, `TuitionReviewTable.tsx`, `ReportsAdminWorkspace.tsx`, `ExamProgressMatrixPanel.tsx`):**
   - *Phát hiện (Task 4):* Màu chữ `text-slate-400` / độ mờ `/80` đạt dưới `4.5:1`; một số `<select>`/`<input>` ở `/admin/reports` thiếu `aria-label`/`htmlFor`; khung cuộn ngang ma trận 15+ cột vi phạm `scrollable-region-focusable`.
   - *Khắc phục:* Chuyển sang bảng màu tương phản cao (`#52525B`, `#92400E`, `#065F46`, `#991B1B`, nền thẻ đặc `bg-white`), gắn đầy đủ `aria-label`/`htmlFor`, và thêm `tabIndex={0}` + `role="region"` cho vùng cuộn ma trận.
10. **Chống bấm đúp trên mạng chậm Slow-3G (`VietQrPaymentModal.tsx`, `SessionRollCallBoard.tsx`):**
    - *Phát hiện (Task 4):* Double-click nhanh trước khi React commit state có thể gửi 2 request liên tiếp.
    - *Khắc phục:* Bổ sung `ref` đồng bộ (`submittingRef`, `pendingStudentIdsRef`, `savingMetaRef`).
11. **Tối ưu chịu tải 500 VU & khóa `READ COMMITTED` trên PostgreSQL 16 (`prisma/migrations/0006_perf_exam_attempt_indexes`, `docker/cluster.mjs`, `next.config.ts`, `src/modules/**`):**
    - *Phát hiện (Task 5):* Khi 500 học sinh thi cùng lúc, single-thread Node + nén gzip của Next.js + số lượt round-trip DB và `READ COMMITTED` snapshot trước khi khóa tạo nghẽn CPU/pool.
    - *Khắc phục:*
      - Thêm index B-tree `0006_perf_exam_attempt_indexes` cho `ExamAttempt(examId, status)`, `ExamAttempt(userId, status, submittedAt)`, `TuitionInvoice(tenantId, bankAccountId, status)`.
      - Triển khai `docker/cluster.mjs` (`node:cluster`, tối đa 4 workers) trong `docker/entrypoint.sh` & `Dockerfile`, đặt `compress: false` trong `next.config.ts` để nhường `zstd`/`gzip` cho Caddy.
      - Gộp truy vấn session/tenant (`$queryRaw` + debounce `lastActiveAt` 60s), `getTeacherAdminDashboardData` (`/admin` từ 12 xuống 2 queries), đẩy tổng hợp ma trận về PostgreSQL `GROUP BY` (kèm `INNER JOIN "Exam"` giữ ranh giới `tenantId`), tách `pg_advisory_xact_lock` thành statement 1 trước CTE `INSERT` trong `$transaction([...])` để tránh race snapshot `READ COMMITTED`, và tăng timeout khóa xoay vòng VietQR (`maxWait: 20_000, timeout: 30_000`).

---

## 4. Checklist Go-Live VPS trước khi Trỏ DNS (`loptoancomai` & `loptoancokimnga`)

Tham chiếu quy trình vận hành chi tiết tại [docs/DEPLOYMENT_VPS.md](./DEPLOYMENT_VPS.md):

- [ ] **1. Chuẩn bị `.env` Production trên VPS:** Điền đầy đủ `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `APP_URL`, `BASE_DOMAIN`, `CADDY_EMAIL`, `SESSION_SECRET` (`openssl rand -hex 32`), bộ khóa **Cloudflare R2 thật** (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`), và `SUPER_ADMIN_*`.
- [ ] **2. Kiểm tra CORS & Lifecycle trên Cloudflare R2 thật:** Cấu hình CORS cho phép domain chính, `*.BASE_DOMAIN`, `loptoancomai.*`, `loptoancokimnga.*` với method `GET, PUT, HEAD` và header `Content-Type, Content-Length, x-amz-*`.
- [ ] **3. Chạy Live R2 Smoke Test trên VPS / CI có credentials:** Thực thi `npm run qa:smoke:r2` để xác nhận upload/download/delete WebP hoạt động thông suốt với bucket R2 thật (tránh trạng thái `SKIPPED` của môi trường dev).
- [ ] **4. Chạy Docker Compose DR Drill trên VPS có Docker Engine:** Thực thi `npm run qa:docker` (hoặc `docker compose build && docker compose up -d` + `restore.sh`) để xác nhận Caddy On-Demand TLS, `docker/cluster.mjs` và PostgreSQL backup/restore chạy thật trong container Linux.
- [ ] **5. Khởi chạy Stack & Bootstrap 2 Giáo viên Production:**
  - `docker compose build && docker compose up -d`
  - Chạy `docker compose exec web node scripts/seed.mjs` (tạo Super Admin)
  - Chạy `docker compose exec -e CO_MAI_DOMAIN="..." -e CO_KIM_NGA_DOMAIN="..." -e CO_MAI_INITIAL_PASSWORD="..." -e CO_KIM_NGA_INITIAL_PASSWORD="..." web node scripts/seed-production-tenants.mjs`
- [ ] **6. Cấu hình DNS & Xác minh HTTPS On-Demand:** Trỏ bản ghi `A` cho `BASE_DOMAIN`, `*.BASE_DOMAIN`, tên miền riêng của `loptoancomai` & `loptoancokimnga` về IP VPS; kiểm tra `https://<domain>/api/health` trả `200 { ok: true }` và truy cập `/t/loptoancomai`, `/t/loptoancokimnga` cấp SSL thành công.
- [ ] **7. Xác minh Cron Backup Đêm & Đổi mật khẩu lần đầu:** Kiểm tra `docker compose exec backup /usr/local/bin/backup.sh` và `restore.sh --list` có file `.sql.gz` trên R2; bàn giao tài khoản để Cô Mai và Cô Kim Nga đăng nhập đổi mật khẩu khởi tạo.
