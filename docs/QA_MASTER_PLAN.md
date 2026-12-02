# Phase 7: Quy trình Kiểm thử Toàn diện & Đảm bảo Chất lượng Production (`WebDayHoc` QA Master Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task on branch `feat/phase-7-qa-suite` (branched from `main`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng hệ thống kiểm thử tự động 6 tầng theo chuẩn hiện đại (Functional E2E, Security/Multi-Tenant/OWASP, UI/Responsive/Zalo WebView, UX/Accessibility WCAG 2.2 AA/Chaos, Performance & Load 500 HS đồng thời trên PostgreSQL 16, Docker DR & GitHub Actions CI), đồng thời **sửa triệt để ngay trong nhánh QA mọi lỗi ứng dụng phát hiện được** trước khi bàn giao production cho Cô Mai (`loptoancomai`) & Cô Kim Nga (`loptoancokimnga`).

**Architecture:** Kết hợp 3 lớp công cụ gọn nhẹ, không phụ thuộc dịch vụ trả phí ngoài:
1. **Vitest 3 + PGlite (`tests/**/*.test.ts`):** Kiểm thử Unit/Integration, ma trận chống IDOR đa tenant, bảo mật R2/XSS/CSV/Excel Formula Injection.
2. **Playwright + `@axe-core/playwright` + Local In-Memory S3/R2 Mock Server (`e2e/**/*.spec.ts`):** Kiểm thử đầu-cuối trên trình duyệt thật (Chromium Desktop, Mobile iPhone `375×667`, Zalo WebView UA), rà rò rỉ đáp án trong RSC Flight Payload (`__next_f`), WCAG 2.2 AA, Responsive & Chaos UX (rớt mạng, mở Camera, bấm đúp 3G).
3. **Node `undici` High-Concurrency Benchmark + Docker PostgreSQL 16 (`scripts/qa-*.ts`):** Mô phỏng 500 học sinh thi đồng loạt, 100 phụ huynh mở VietQR `ROTATE_BY_CAP` cùng giây, Ma trận 15.000 ô, Live R2 Smoke Test & diễn tập Backup/Restore Docker VPS.

**Tech Stack:** Vitest 3, `@playwright/test`, `@axe-core/playwright`, Node `http` In-Memory S3/R2 Mock (`R2_ENDPOINT_URL`), `undici` (có sẵn trong Node 22 / tải qua devDeps nếu cần typed helper), PostgreSQL 16 (`docker-compose.dev.yml`) & PGlite, GitHub Actions (`.github/workflows/ci.yml`).

**Spec & Project References:** `AGENTS.md`, `docs/COLLABORATOR_GUIDE.md`, `docs/STATUS.md`, `docs/DEPLOYMENT_VPS.md`, `docs/superpowers/specs/2026-11-29-web-cham-bai-design.md`.

---

## Global Constraints & Luật "Fix-on-Discovery"

1. **Git Branching & Hygiene:** Tạo nhánh `feat/phase-7-qa-suite` từ `main`. Tuyệt đối không ghi đè `cau-hoi-khao-sat-co-giao.html` hoặc bất kỳ tệp nào trong `docs/superpowers/**` (Rule #8 trong `AGENTS.md`). Không commit `.env`, `.pglite-data/`, `playwright-report/`, `test-results/`, `.qa-artifacts/`.
2. **Fix-on-Discovery (Không nới lỏng bài test):** Bất kỳ khi nào bài test phát hiện lỗi thật trong `src/**`, `next.config.ts`, hoặc `docker/**` (sai nghiệp vụ, hở quyền `tenantId`, lộ đáp án trong RSC payload, thiếu security header, tràn ngang mobile `360px/375px`, nút chạm `< 44px`, lỗi contrast/ARIA WCAG AA, race condition, N+1 query chậm vượt SLA), agent **phải sửa tận gốc mã nguồn ứng dụng**, giữ nguyên assertion nghiêm ngặt làm regression guard, và ghi nhận chi tiết vào `docs/QA_REPORT.md`.
3. **Zero Vitest/Playwright Collision:** Khóa `include: ["tests/**/*.test.ts"]` trong `vitest.config.ts`; toàn bộ Playwright specs đặt trong `e2e/**/*.spec.ts`.
4. **TypeScript Strict:** Tuân thủ `"strict": true` — **cấm dùng `any`**, `@ts-ignore`, `@ts-expect-error` trong cả `src/**` lẫn `e2e/**`, `tests/**`, `scripts/**`.
5. **Production Parity:** Giữ nguyên hành vi Cloudflare R2 mặc định trên production (`https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`); chỉ trỏ endpoint tùy chỉnh và bật `forcePathStyle` khi biến tùy chọn `R2_ENDPOINT_URL` được khai báo trong môi trường test/E2E.

---

## Review Focus (5 Nhóm Rủi ro Thực tế Cao nhất cần Ghim vào Test)

1. **Rò rỉ đáp án / link lời giải trong Next.js RSC Flight Payload (`__next_f`):** API JSON có thể đã lọc sạch, nhưng nếu Server Component truyền nhầm prop xuống Client Component sẽ làm lộ đáp án trong HTML/RSC stream trước khi đóng ca học hoặc trước khi Lead điền form thi thử. → *Ghim vào Task 3 (`rsc-leak-and-headers.spec.ts`).*
2. **Mất bài / Lệch pha khi rớt mạng giữa giờ hoặc chạm `00:00` → `MCQ_LOCKED_UPLOADING_ESSAY`:** Học sinh đang làm trên điện thoại bị rớt Wi-Fi/4G, lưu vào `wdh_draft_<slug>_<attemptId>`, có mạng lại rồi bấm nộp hoặc hết giờ tự chuyển sang pha chụp ảnh tự luận. → *Ghim vào Task 2 & Task 4 (`accessibility-and-chaos-ux.spec.ts`).*
3. **Phạt oan chuyển tab khi mở Camera chụp bài tự luận vs gian lận thật:** Mở file picker/camera trên mobile gây sự kiện `blur`/`visibilitychange`; hệ thống phải miễn trừ đúng cửa sổ `<= 90s` và suốt pha `MCQ_LOCKED_UPLOADING_ESSAY`, nhưng vẫn đếm chính xác hành vi chuyển tab ngoài cửa sổ miễn trừ. → *Ghim vào Task 4 (`accessibility-and-chaos-ux.spec.ts`).*
4. **500 Học sinh bấm "Bắt đầu làm bài" / "Nộp bài" & 100 Phụ huynh mở VietQR cùng giây:** Trên PostgreSQL 16 thật (nhiều connection song song, khác PGlite 1 kết nối), xung đột tạo kép `ExamAttempt`, deadlock khi cập nhật điểm/`autoComment`, hoặc tràn hạn mức tháng STK #1 trong `ROTATE_BY_CAP`. → *Ghim vào Task 5 (`scripts/qa-load-benchmark.ts`).*
5. **Zalo In-App Browser & Màn hình hẹp `360px–375px`:** Khung PDF bị trắng trang trên Zalo WebView nếu thiếu banner hướng dẫn mở trình duyệt ngoài; thanh tiến độ dính đáy che khuất nút `±` Phần III hoặc nút nộp; ảnh xuất Phiếu điểm / Bảng ma trận bị cắt mất cột bên phải khi bảng có thanh cuộn ngang. → *Ghim vào Task 4 (`responsive-touch-and-zalo.spec.ts`).*

---

## File Structure Map

```text
├── .github/workflows/ci.yml                       # Create (Task 6): CI 2 jobs (Unit/Security/Build + Playwright E2E)
├── .gitignore                                     # Modify (Task 1): ignore playwright-report/, test-results/, .qa-artifacts/
├── package.json                                   # Modify (Task 1): add @playwright/test, @axe-core/playwright & qa:* scripts
├── playwright.config.ts                           # Create (Task 1): 3 projects (desktop-chrome, mobile-iphone, zalo-webview)
├── vitest.config.ts                               # Modify (Task 1): lock include: ["tests/**/*.test.ts"]
├── next.config.ts                                 # Audit/Modify (Task 3): HTTP security headers if missing on standalone
├── docker/Caddyfile                               # Audit/Modify (Task 3): X-Frame-Options / Permissions-Policy parity
├── src/lib/env.ts                                 # Modify (Task 1): optional R2_ENDPOINT_URL (http/https URL)
├── src/modules/storage/r2.ts                      # Modify (Task 1): endpoint override + forcePathStyle when R2_ENDPOINT_URL set
├── e2e/
│   ├── helpers/
│   │   ├── r2-mock-server.ts                      # Create (Task 1): Zero-dep In-Memory S3/R2 Mock + /__qa/objects & /__qa/reset
│   │   ├── qa-seed.ts                             # Create (Task 1): Seed 2 tenants (loptoancomai, loptoancokimnga), courses, exams, tuition
│   │   └── global-setup.ts                        # Create (Task 1): Boot PGlite + migrations 0001..0005 + R2 Mock + seed
│   ├── functional/
│   │   ├── smoke-harness.spec.ts                  # Create (Task 1): Verify /api/health, wdh_tenant cookie, browser PUT/GET R2 Mock
│   │   ├── auth-and-onboarding.spec.ts            # Create (Task 2): SuperAdmin, ParentPhone register, Import Excel, 2-device cap, Google MK
│   │   ├── curriculum-exam-and-grading.spec.ts    # Create (Task 2): Lesson PDF/YT, 4-part exam, 2-phase lock, 3-col grading, reveal gate
│   │   └── tuition-attendance-matrix-and-trials.spec.ts # Create (Task 2): ROTATE_BY_CAP, ADJUST invoice, RollCall, Matrix PNG/XLSX, Trials
│   ├── security/
│   │   └── rsc-leak-and-headers.spec.ts           # Create (Task 3): Canary RSC/__next_f leak scan, R2 orphan delete check, Headers/Cookies
│   └── ui-ux/
│       ├── responsive-touch-and-zalo.spec.ts      # Create (Task 4): 360/375/768/1440 scroll check, >=44px tap targets, Zalo banner, PNG bounds
│       ├── accessibility-and-chaos-ux.spec.ts     # Create (Task 4): axe-core WCAG 2.2 AA, offline mid-exam, camera exemption, 3G dblclick
│       └── web-vitals-and-bundle.spec.ts          # Create (Task 5): LCP < 2500ms, CLS < 0.05, TTFB < 400ms, bundle size guard
├── tests/
│   ├── lib/env.test.ts                            # Modify (Task 1): cover R2_ENDPOINT_URL validation
│   ├── modules/storage/r2.test.ts                 # Modify (Task 1): cover createR2Client() with & without R2_ENDPOINT_URL
│   └── security/
│       ├── multi-tenant-idor-matrix.test.ts       # Create (Task 3): Cross-tenant IDOR, role matrix, cookie bleed, /api/internal/caddy-ask
│       └── r2-and-injection-guards.test.ts        # Create (Task 3): R2 traversal/reuse, XSS URLs, CSV/Excel Formula Injection
├── scripts/
│   ├── qa-load-benchmark.ts                       # Create (Task 5): 500 concurrent exams + 100 ROTATE_BY_CAP + 15,000-cell matrix on PG16
│   ├── qa-smoke-r2-real.ts                        # Create (Task 5): 4-step live Cloudflare R2 smoke test (skips cleanly if no creds)
│   └── qa-docker-dr-drill.ts                      # Create (Task 5): Docker build, seed.mjs, health, pg_dump -> restore row-count check
└── docs/
    ├── QA_REPORT.md                               # Create (Task 6): Full metrics, bug fixes log & Go-Live checklist
    └── STATUS.md                                  # Modify (Task 6): Mark Phase 7 QA complete & ready for VPS Go-Live
```

---

## Tasks

### Task 1: Hạ tầng Kiểm thử E2E, `R2_ENDPOINT_URL`, In-Memory S3/R2 Mock & Seed Fixture Đa Tenant

**Files:**
- Modify: `src/lib/env.ts`
- Modify: `src/modules/storage/r2.ts`
- Modify: `vitest.config.ts`
- Modify: `.gitignore`
- Modify: `package.json`
- Test: `tests/lib/env.test.ts`, `tests/modules/storage/r2.test.ts`
- Create: `e2e/helpers/r2-mock-server.ts`, `e2e/helpers/qa-seed.ts`, `e2e/helpers/global-setup.ts`, `playwright.config.ts`, `e2e/functional/smoke-harness.spec.ts`

**Interfaces:**
- Produces:
  - `AppEnv.R2_ENDPOINT_URL?: string`
  - `startR2MockServer(port?: number): Promise<{ baseUrl: string; port: number; close: () => Promise<void> }>`
  - `seedQaWorld(db: PrismaClient): Promise<QaSeedResult>`
  - `npm run qa:e2e`, `npm run qa:e2e:functional`, `npm run qa:e2e:security`, `npm run qa:e2e:ui`, `npm run qa:security`, `npm run qa:load`, `npm run qa:smoke:r2`, `npm run qa:all`

- [ ] **Step 1: Khởi tạo nhánh làm việc & cài devDependencies**
  - Run: `git checkout main && git pull origin main && git checkout -b feat/phase-7-qa-suite`
  - Run: `npm install -D @playwright/test @axe-core/playwright && npx playwright install chromium`
  - Expected: `playwright` & `@axe-core/playwright` installed, Chromium binary available.

- [ ] **Step 2: Viết unit test đỏ cho `R2_ENDPOINT_URL` trong `tests/lib/env.test.ts` và `tests/modules/storage/r2.test.ts`**
  - Assert `parseEnv({ ...validEnv, R2_ENDPOINT_URL: "http://127.0.0.1:4566" }).R2_ENDPOINT_URL === "http://127.0.0.1:4566"`.
  - Assert `parseEnv({ ...validEnv, R2_ENDPOINT_URL: "not-a-url" })` throws `Invalid environment variables`.
  - Assert `createR2Client()` resolves endpoint `http://127.0.0.1:4566` + `forcePathStyle: true` when `R2_ENDPOINT_URL` is set, and `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com` + `forcePathStyle: false` when omitted.
  - Run `npm test -- tests/lib/env.test.ts tests/modules/storage/r2.test.ts` -> Expected FAIL before implementation.

- [ ] **Step 3: Cập nhật `src/lib/env.ts` & `src/modules/storage/r2.ts` giữ nguyên parity production**
  - In `src/lib/env.ts`: add `R2_ENDPOINT_URL: optionalHttpUrl` (`z.string().trim().url().refine((u) => u.startsWith("http://") || u.startsWith("https://"))`).
  - In `src/modules/storage/r2.ts` (`createR2Client()`):
    - `endpoint: env.R2_ENDPOINT_URL ?? \`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com\``
    - `forcePathStyle: Boolean(env.R2_ENDPOINT_URL)`
  - Re-run `npm test -- tests/lib/env.test.ts tests/modules/storage/r2.test.ts` -> Expected PASS.

- [ ] **Step 4: Khóa `vitest.config.ts`, cập nhật `.gitignore` & thêm `qa:*` scripts vào `package.json`**
  - In `vitest.config.ts`: add `include: ["tests/**/*.test.ts"]` so Vitest never picks up `e2e/*.spec.ts`.
  - In `.gitignore`: append `/playwright-report/`, `/test-results/`, `/.qa-artifacts/`.
  - In `package.json` `scripts`:
    - `"qa:e2e": "playwright test"`
    - `"qa:e2e:functional": "playwright test e2e/functional"`
    - `"qa:e2e:security": "playwright test e2e/security"`
    - `"qa:e2e:ui": "playwright test e2e/ui-ux"`
    - `"qa:security": "vitest run tests/security"`
    - `"qa:load": "tsx scripts/qa-load-benchmark.ts"`
    - `"qa:smoke:r2": "tsx scripts/qa-smoke-r2-real.ts"`
    - `"qa:docker": "tsx scripts/qa-docker-dr-drill.ts"`
    - `"qa:all": "npx tsc --noEmit && npm test && npm run build && npm run qa:e2e"`

- [ ] **Step 5: Tạo `e2e/helpers/r2-mock-server.ts`, `qa-seed.ts`, `global-setup.ts` & `playwright.config.ts`**
  - `e2e/helpers/r2-mock-server.ts`: Node `http.createServer` storing objects in `Map<string, { body: Buffer; contentType: string; updatedAt: string }>`. Support `OPTIONS` (CORS `*` + `PUT, GET, HEAD, DELETE` + allowed headers `content-type, content-length, x-amz-*`), `PUT /<bucket>/<key>`, `GET /<bucket>/<key>`, `HEAD /<bucket>/<key>`, `DELETE /<bucket>/<key>`, plus `GET /__qa/objects` (lists keys & byte sizes) and `POST /__qa/reset`.
  - `e2e/helpers/qa-seed.ts`: Deterministic idempotent fixture creating:
    - `SUPER_ADMIN` (`0900000000` / `QaSuperAdmin@2026`),
    - Tenant A (`loptoancomai`, Teacher `0983528303` / `CoMai@2026`, Students `hs1`: `0911111101`, `hs2`: `0911111102`, Google OAuth student without `passwordHash`, `Course` + 2 `ClassGroup`s: Ca 1 `MONTHLY` + Ca 2 `FREE` with independent windows, 2 `BankAccount`s, 1 4-part GDPT 2018 `Exam`, 1 Freemium Trial `Exam`),
    - Tenant B (`loptoancokimnga`, Teacher `0768247153` / `CoKimNga@2026`, Student `0922222201`, isolated Course/ClassGroup/Exam/BankAccount/Invoice).
    - Write runtime metadata (port DB, URL R2 Mock, IDs/credentials fixture) to `.qa-artifacts/qa-runtime.json`.
  - `e2e/helpers/global-setup.ts` & `playwright.config.ts`:
    - Global setup boots PGlite socket DB (applying `prisma/migrations/0001..0005`), starts R2 Mock Server, runs `seedQaWorld`, exports `DATABASE_URL` + `R2_ENDPOINT_URL` for Playwright's `webServer` (`npm run start -- -p 3100` or `PORT=3100`).
    - Configure 3 projects: `desktop-chrome` (`1440×900`), `mobile-iphone` (`375×667`, `hasTouch: true`, `isMobile: true`), `zalo-webview` (`390×844`, `hasTouch: true`, `userAgent` containing `Zalo/24.11.01`).

- [ ] **Step 6: Tạo & chạy `e2e/functional/smoke-harness.spec.ts` để xác nhận harness**
  - Verify `GET /api/health` returns `200`, visiting `/t/loptoancomai` sets `wdh_tenant=loptoancomai`, teacher logs in, requests presigned upload via `POST /api/storage/presign`, browser `fetch(uploadUrl, { method: "PUT", ... })` succeeds with HTTP `200`, and `GET /__qa/objects` contains the uploaded tenant-scoped key.
  - Run: `npm run build && npm run qa:e2e:functional -- e2e/functional/smoke-harness.spec.ts`
  - Expected: PASS across projects, `npx tsc --noEmit` -> 0 errors.

- [ ] **Step 7: Commit Task 1**
  - `git add src/lib/env.ts src/modules/storage/r2.ts vitest.config.ts .gitignore package.json package-lock.json playwright.config.ts tests/ e2e/helpers/ e2e/functional/smoke-harness.spec.ts`
  - `git commit -m "test(qa): scaffold Playwright harness, R2_ENDPOINT_URL mock server, and multi-tenant QA seed"`

---

### Task 2: Kiểm thử Chức năng Đầu-Cuối (Functional E2E Lifecycles)

**Files:**
- Create: `e2e/functional/auth-and-onboarding.spec.ts`
- Create: `e2e/functional/curriculum-exam-and-grading.spec.ts`
- Create: `e2e/functional/tuition-attendance-matrix-and-trials.spec.ts`

- [ ] **Step 1: Viết `e2e/functional/auth-and-onboarding.spec.ts` & chạy kiểm chứng**
  - Super Admin flow: đăng nhập `/super-admin`, xác nhận cookie `wdh_super_session`, tạo tenant tạm `loptoantest`, bật/tắt `isActive`, reset mật khẩu giáo viên.
  - Student onboarding: đăng ký ở `/t/loptoancomai` → `/register` với SĐT phụ huynh (`84 912 345 678` → chuẩn hóa `0912345678`), nhập mã lớp → trạng thái `PENDING` → Cô Mai duyệt trên `/admin/courses/[courseId]`.
  - Import Excel roster: tạo buffer `.xlsx` in-memory bằng `ExcelJS` có cột SĐT mất số `0` đầu (`987654321`) + cột thứ 5 SĐT phụ huynh → Teacher upload tại `/admin/courses/[courseId]` → Học sinh mới đăng nhập bằng `123456` → bị ép redirect `/change-password` (`mustChangePassword = true`) → đổi mật khẩu → vào được `/student`.
  - Google OAuth account without `passwordHash`: đăng nhập qua fixture session → truy cập `/change-password` → tạo mật khẩu mới **không cần** nhập `currentPassword` (UI không hiển thị ô mật khẩu cũ).
  - **2-Device Session Cap E2E:** Đăng nhập cùng 1 `STUDENT` trên 3 `BrowserContext` tách biệt (`ctx1`, `ctx2`, `ctx3`) → reload `ctx1` → xác nhận `ctx1` bị thu hồi phiên (`redirect /login` hoặc `401`), trong khi `ctx2` và `ctx3` vẫn thao tác bình thường.

- [ ] **Step 2: Viết `e2e/functional/curriculum-exam-and-grading.spec.ts` & chạy kiểm chứng**
  - Teacher trên `/admin/courses/[courseId]` thêm Term/Chapter/Lesson, upload Lesson PDF (trực tiếp vào R2 Mock) & gắn link YouTube Unlisted.
  - Teacher tạo đề 4 phần GDPT 2018 bằng Regex Parser + upload PDF đề & PDF lời giải, cấu hình `AFTER_ALL_GROUPS_CLOSE` và `essayUploadGraceMinutes = 5`.
  - Student lớp Ca 1 vào `/student/exams/[examId]`:
    - Làm Phần I (ABCD), Phần II (Đúng/Sai lũy tiến), Phần III (dùng nút `±` trên giao diện & dấu phẩy `1,25`).
    - Kiểm tra chuyển pha đồng hồ `MCQ_LOCKED_UPLOADING_ESSAY` khi khóa trắc nghiệm (`POST /lock-mcq`), upload ảnh Phần IV (được nén client thành WebP đẩy vào R2 Mock), nộp bài.
    - Xác nhận ngay sau nộp: thấy điểm Phần I–III + `autoComment` tự động, nhưng **đáp án chi tiết + Solution PDF + YouTube giải đề phải ĐANG KHÓA** vì Ca 2 chưa đóng.
  - Teacher mở `/admin` → kiểm tra thẻ tác vụ `waitingEssayCount` tăng chính xác → mở `/admin/exams/[examId]/grading` → dùng phím tắt (`R` xoay ảnh, `+`/`-` zoom), bấm *"Chèn vào lời phê để sửa"* từ `autoComment`, nhập điểm Phần IV & `teacherComment`, lưu.
  - Teacher đóng cửa sổ Ca 2 → Student reload trang kết quả → xác nhận hiển thị đủ điểm Phần IV, ảnh bài làm, lời phê cô giáo, kèm Solution PDF & link YouTube đã mở khóa.

- [ ] **Step 3: Viết `e2e/functional/tuition-attendance-matrix-and-trials.spec.ts` & chạy kiểm chứng**
  - Paywall & Học phí VietQR: Cô tạo `BillingCycle` cho lớp `MONTHLY` (`ROTATE_BY_CAP`). Học sinh chưa đóng kỳ đầu mở bài `isFreePreview = false` bị chặn bởi Paywall, nhưng vẫn xem được bài `isFreePreview = true` và **vẫn xem lại được lịch sử bài đã nộp** tại `/student/exams/[examId]`.
  - Cô điều chỉnh hóa đơn lẻ (`ADJUST` giảm 100.000đ + ghi `adjustmentNote`) → Học sinh mở VietQR modal tại `/student/tuition`, kiểm tra số tiền mới + ghi chú, upload ảnh bill nén WebP → Cô duyệt 1-click tại `/admin/tuition` → bài học & đề tự mở khóa ngay lập tức.
  - Điểm danh & Zalo: Cô mở ca điểm danh hôm nay tại `/admin/attendance`, đánh dấu `ABSENT` & `LATE` gắn bài xem bù `Lesson`, xác nhận cảnh báo vắng liên tiếp `>= 2` buổi, link nhóm Zalo lớp & nút nhắn Zalo từng phụ huynh (`zalo.me/<parentPhone>`). Học sinh thấy lịch sử chuyên cần & link bài xem bù ở `/student`.
  - Bảng Ma trận & Xuất file: Cô mở `/admin/reports` → tab Ma trận tổng hợp → xác nhận màu nhiệt (`xanh 9–10`, `vàng 5–8,5`, `cam <5`, dải hồng `"CHƯA LÀM ĐỀ NÀO"`), hiển thị đồng thời Số đề & Tổng lượt làm, bật/tắt che tên, tải file `.xlsx` và parse lại bằng `ExcelJS` xác nhận đúng 2 sheet & giá trị ô.
  - Thi thử Freemium & Leads: Khách vãng lai làm `/trial-exams/[examId]` → nhận điểm ngay khi chưa mở lời giải → điền form Lead → mở khóa đáp án → Cô thấy `newLeadCount` tăng ở `/admin` và xuất CSV Leads.

- [ ] **Step 4: Chạy toàn bộ Functional E2E & Fix-on-Discovery mọi lỗi phát sinh**
  - Run: `npm run qa:e2e:functional`
  - If any functional bug is found, fix in `src/**`, add regression test, verify pass.

- [ ] **Step 5: Commit Task 2**
  - `git add e2e/functional/ src/`
  - `git commit -m "test(e2e): cover end-to-end functional lifecycles for auth, exams, tuition, attendance, matrix, and trials"`

---

### Task 3: Kiểm thử Bảo mật, Cách ly Multi-Tenant (IDOR), Chống Lộ Đáp án & R2/Headers (OWASP ASVS)

**Files:**
- Create: `tests/security/multi-tenant-idor-matrix.test.ts`
- Create: `tests/security/r2-and-injection-guards.test.ts`
- Create: `e2e/security/rsc-leak-and-headers.spec.ts`
- Audit/Modify (if missing headers): `next.config.ts`, `docker/Caddyfile`

- [ ] **Step 1: Tạo `tests/security/multi-tenant-idor-matrix.test.ts` (Vitest)**
  - Kiểm thử chéo quyền (Cross-tenant IDOR & Horizontal/Vertical Escalation):
    - Giáo viên Tenant B gọi API của Tenant A (`/api/admin/courses/[idA]`, `/api/admin/exams/[idA]/grading`, `/api/admin/tuition/invoices/[invA]`, `/api/admin/attendance/sessions/[sessA]`, `/api/admin/reports/matrix`, `/api/storage/presign`) → mọi request đều trả `403`/`404` và DB Tenant A không thay đổi.
    - Học sinh Tenant A #2 đọc/sửa/nộp `ExamAttempt` hoặc `TuitionInvoice` (QR, receipt) của Học sinh Tenant A #1 → trả `403`/`404`.
    - Học sinh gọi bất kỳ route `/api/admin/**` hoặc `/api/super-admin/**`; Giáo viên gọi `/api/super-admin/**` → trả `403`.
    - Session cookie `wdh_session_loptoancomai` gửi kèm `Host: loptoancokimnga.localhost` hoặc `wdh_tenant=loptoancokimnga` → bị từ chối sạch, không bao giờ rò phiên chéo tenant.
    - `/api/internal/caddy-ask`: chỉ trả `200` với domain thuộc tenant `isActive = true`; trả `400`/`403` cho tenant bị khóa `isActive = false`, domain lạ, IP literal (`127.0.0.1`, `169.254.169.254`), ký tự lạ hoặc chuỗi quá dài.

- [ ] **Step 2: Tạo `tests/security/r2-and-injection-guards.test.ts` (Vitest)**
  - R2 Path & Purpose Guard: từ chối `..`, `\`, `\0`, `%2e%2e`, key của tenant khác (`tenants/<tenantB>/...`), dùng nhầm purpose prefix (`tenants/<tenantA>/receipts/...` đưa vào PDF đề thi), MIME không hợp lệ (`text/html`, `image/svg+xml`), `contentLength` vượt trần, và tái sử dụng 1 `receiptR2Key` cho 2 hóa đơn khác nhau.
  - Stored XSS / URL Protocol Guard: kiểm tra `javascript:alert(1)`, `data:text/html,<script>...`, `<iframe>` giả mạo trong Google Maps embed, `zaloGroupUrl`, tài liệu miễn phí, `teacherComment`, `HonorEntry`.
  - Formula Injection (CSV & Excel): chèn payload `=CMD|'/C calc'!A0`, `+1+1`, `-2+3`, `@SUM(1,1)`, `\t=1` vào `fullName`, `school`, tên/ghi chú Trial Lead → xuất CSV Leads và xuất Excel Reports/Matrix → xác nhận ký tự thoát an toàn `'` hoặc escaping hợp lệ, không còn cell/CSV thô bắt đầu bằng `=`, `+`, `-`, `@`, `\t`, `\r`.

- [ ] **Step 3: Tạo `e2e/security/rsc-leak-and-headers.spec.ts` (Playwright)**
  - **RSC Flight & Network Answer-Leak Scanner:** Cắm 3 chuỗi canary duy nhất (`CANARY_ANS_99182`, `CANARY_SOL_KEY_88271`, `CANARY_YT_99182`) vào `answerKey`, `solutionPdfKey`, `solutionYoutubeUrl` của 1 đề chưa mở đáp án và 1 đề thi thử chưa mở khóa Lead. Chặn đọc toàn bộ response network + `await page.content()` (bao gồm `self.__next_f.push(...)` của Next.js App Router) trên `/student/exams/[examId]` và `/trial-exams/[examId]` → assert **0 lần xuất hiện** của cả 3 chuỗi canary.
  - **Orphan R2 Cleanup E2E:** Giáo viên thay PDF đề thi mới + xóa 1 tài liệu bài học + xóa 1 dòng Bảng vàng → gọi `GET /__qa/objects` trên `r2-mock-server` → xác nhận các key R2 cũ đã bị xóa vật lý, chỉ key mới đang dùng còn tồn tại.
  - **Security Headers & Cookie Flags:** Kiểm tra `response.headers()` từ app standalone phải có `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy`; kiểm tra cookie phiên có `HttpOnly`, `SameSite=Lax`, `Path=/`. Nếu thiếu header ở app standalone, bổ sung `async headers()` vào `next.config.ts` và đồng bộ `docker/Caddyfile`.

- [ ] **Step 4: Chạy toàn bộ Security Suite & Vá mọi lỗ hổng tìm thấy**
  - Run: `npm run qa:security && npm run qa:e2e:security`
  - Expected: 100% PASS (Fix-on-Discovery nếu phát hiện rò rỉ hoặc thiếu header).

- [ ] **Step 5: Commit Task 3**
  - `git add tests/security/ e2e/security/ next.config.ts docker/Caddyfile src/`
  - `git commit -m "test(security): add cross-tenant IDOR matrix, RSC payload leak scanner, R2 cleanup audit, and HTTP security headers"`

---

### Task 4: Kiểm thử Giao diện (UI), Đa Thiết bị, Zalo WebView, Accessibility (`WCAG 2.2 AA`) & Trải nghiệm Chịu lỗi (UX Chaos)

**Files:**
- Create: `e2e/ui-ux/responsive-touch-and-zalo.spec.ts`
- Create: `e2e/ui-ux/accessibility-and-chaos-ux.spec.ts`
- Modify (Fix-on-Discovery if violations found): affected `src/app/**` components

- [ ] **Step 1: Tạo `e2e/ui-ux/responsive-touch-and-zalo.spec.ts` (Playwright)**
  - Viewport & Overflow Audit trên 4 kích thước (`360×800`, `375×667`, `768×1024`, `1440×900`) qua các trang `/`, `/lich-hoc`, `/login`, `/register`, `/student`, `/student/classes/[id]`, `/student/exams/[id]`, `/student/tuition`, `/admin`, `/admin/attendance`, `/admin/reports`:
    - Assert `document.documentElement.scrollWidth <= window.innerWidth` (không tràn ngang toàn trang; các bảng rộng phải cuộn gọn bên trong container `overflow-x-auto`).
    - Assert mọi nút/link hành động chính trên mobile `375×667` có kích thước vùng chạm cao `>= 44px` (tuân thủ `COLLABORATOR_GUIDE.md` mục 3.5; nếu nút nào `< 44px`, sửa CSS `min-h-[44px]` trong UI).
    - Kiểm tra phòng thi mobile: cuộn tới cuối trang ở `/student/exams/[id]` → thanh tiến độ dính đáy không được che khuất ô nhập câu cuối, nút `±` Phần III hay nút upload ảnh Phần IV (`boundingBox` không đè chéo vùng tương tác cuối cùng).
  - **Zalo WebView (`zalo-webview` project):** Truy cập bài học có PDF và phòng thi có PDF bằng UA `Zalo/24.11.01` → xác nhận banner hướng dẫn *"Mở bằng Safari / Chrome"* hiển thị rõ ràng và có nút/link mở ngoài.
  - **Visual Export PNG Integrity:** Bấm xuất ảnh PNG trên `BrandedScoreCardModal` và `ExamProgressMatrixPanel` (bảng có 15+ cột gây scroll ngang trên giao diện) → giải mã PNG IHDR header (`bytes 16..24`) từ file tải về → assert `byteLength > 15_000`, `width >= 900` và không bị cắt cụt cột cuối.

- [ ] **Step 2: Tạo `e2e/ui-ux/accessibility-and-chaos-ux.spec.ts` (Playwright)**
  - **WCAG 2.2 AA Automated Audit (`@axe-core/playwright`):** Quét 11 màn hình chính (`/`, `/lich-hoc`, `/login`, `/student`, `/student/exams/[id]`, `/student/tuition`, `/admin`, `/admin/courses`, `/admin/tuition`, `/admin/attendance`, `/admin/reports`) với `.withTags(["wcag2a", "wcag2aa", "wcag21aa"])`. Sửa toàn bộ lỗi `critical` / `serious` (thiếu `<label>`/`aria-label`, tương phản màu `< 4.5:1`, thứ tự heading, nút chỉ có icon thiếu tên truy cập) trong `src/app/**` cho tới khi `violations.length === 0`.
  - **Offline Mid-Exam Chaos:** Vào thi → chọn 5 câu đầu → `await context.setOffline(true)` → chọn tiếp 5 câu (đảm bảo `localStorage` `wdh_draft_<slug>_<attemptId>` giữ đủ 10 đáp án sau khi reload/chờ) → `await context.setOffline(false)` → đồng bộ & nộp bài → kiểm tra DB lưu và chấm đủ cả 10 câu.
  - **Camera Exemption vs Tab Switch:** Bấm tải ảnh Phần IV (kích hoạt `beginCameraExemption` 90s) + giả lập sự kiện `blur` & `visibilitychange` → `tabSwitchCount` giữ nguyên `0`; sau khi kết thúc exemption trong pha trắc nghiệm, giả lập `visibilitychange` → `tabSwitchCount` tăng thành `1`; sau khi khóa trắc nghiệm sang `MCQ_LOCKED_UPLOADING_ESSAY`, giả lập `visibilitychange` → `tabSwitchCount` giữ nguyên `1`.
  - **Slow-3G Double-Click Idempotency:** Bật độ trễ mạng 400ms (CDP `Network.emulateNetworkConditions`) → thực hiện `dblclick` liên tiếp vào nút Nộp bài thi, Nộp minh chứng học phí và Lưu điểm danh → xác nhận nút bị khóa `disabled` tức thì và server chỉ ghi nhận đúng 1 tác vụ hợp lệ.

- [ ] **Step 3: Chạy UI/UX/A11y Suite & Fix-on-Discovery mọi lỗi giao diện**
  - Run: `npm run qa:e2e:ui`
  - Expected: 100% PASS (0 axe critical/serious violations, 0 mobile overflow).

- [ ] **Step 4: Commit Task 4**
  - `git add e2e/ui-ux/ src/`
  - `git commit -m "test(ui-ux): add responsive mobile/Zalo WebView checks, WCAG 2.2 AA axe-core scans, and chaos UX recovery tests"`

---

### Task 5: Kiểm thử Hiệu năng, Chịu tải 500 Học sinh Đồng thời (PostgreSQL 16), Core Web Vitals & Docker/R2 Smoke

**Files:**
- Create: `scripts/qa-load-benchmark.ts`
- Create: `e2e/ui-ux/web-vitals-and-bundle.spec.ts`
- Create: `scripts/qa-smoke-r2-real.ts`
- Create: `scripts/qa-docker-dr-drill.ts`
- Modify (only if query/index SLA fails): `prisma/schema.prisma` / new migration or `src/modules/**` query optimization

- [ ] **Step 1: Tạo `scripts/qa-load-benchmark.ts` chạy trên Docker PostgreSQL 16 + `next start`**
  - Script sử dụng connection pool HTTP/1.1 (`undici.Pool` hoặc `fetch` keep-alive) nhắm tới production standalone server kết nối PostgreSQL 16 (`docker-compose.dev.yml`).
  - Tự bootstrap tenant cô lập `qa-load-500` gồm: 500 tài khoản + session `STUDENT`, 1 `TEACHER` session, 1 lớp `MONTHLY` (`500,000đ`) gắn 2 `BankAccount` `ROTATE_BY_CAP` (STK #1 hạn mức `15,000,000 VND`, STK #2 hạn mức `100,000,000 VND`), 1 đề 4 phần đang mở và 30 đề × 500 HS dữ liệu lịch sử (15.000 ô ma trận); tự xóa sạch `qa-load-500` ở khối `finally`.
  - Thực thi 5 bài đo SLA bắt buộc:
    1. **500 Concurrent Exam Starts (`POST /api/student/exams/[examId]/attempts`):** Ramp 3s → SLA: `0%` HTTP 5xx, `p95 < 600ms`, đúng 500 `ExamAttempt` `IN_PROGRESS`.
    2. **500 Draft Syncs + Concurrent Teacher Reads (`PATCH /draft` + `GET /admin`):** SLA: `0%` HTTP 5xx, `p95 < 400ms`.
    3. **500 Exam Submissions với Jitter 0–8s (`POST /submit`):** SLA: `0%` HTTP 5xx / PostgreSQL deadlock, `100%` `SUBMITTED` có `totalScore` & `autoComment`, `p95 < 800ms`.
    4. **100 Simultaneous VietQR `ROTATE_BY_CAP` (`GET /api/student/tuition/invoices/[id]/qr`):** `Promise.all` đồng loạt → SLA: `0%` HTTP 5xx, `pg_advisory_xact_lock` chia chuẩn xác **30 hóa đơn STK #1** và **70 hóa đơn STK #2** (không tràn hạn mức STK #1).
    5. **Heavy Matrix & Excel Export (500 HS × 30 đề = 15.000 ô):** `GET /api/admin/reports/matrix` (`p95 < 1500ms`) và `GET /api/admin/reports/matrix/export-excel` (`< 3000ms`, RSS delta server `< 250MB`).
  - Xuất kết quả chi tiết ra `.qa-artifacts/load-benchmark.json` (p50/p95/p99/max/errors) và exit code `!= 0` nếu bất kỳ SLA nào vi phạm.

- [ ] **Step 2: Tạo `e2e/ui-ux/web-vitals-and-bundle.spec.ts`**
  - Dùng `PerformanceObserver` trong Chromium đo LCP (`< 2500ms`), CLS (`< 0.05`), TTFB (`< 400ms`) trên `/t/loptoancomai`, `/lich-hoc`, `/student`, `/student/exams/[id]`, `/admin/reports`.
  - Đọc manifest build trong `.next/` kiểm tra First Load JS shared bundle (`< 180 kB`).

- [ ] **Step 3: Tạo `scripts/qa-smoke-r2-real.ts` & `scripts/qa-docker-dr-drill.ts`**
  - `scripts/qa-smoke-r2-real.ts`: Nếu `.env` có R2 thật (`R2_ACCOUNT_ID` khác giá trị mẫu `dummy`/`test` và `R2_ENDPOINT_URL` trống), thực hiện chu trình 4 bước trên R2 thật (`createPresignedUpload` → `PUT` 1KB WebP vào `tenants/_qa_smoke/...` → `createPresignedDownloadUrlForTenant` `GET` so khớp byte → `deleteObjectFromR2BestEffort` → kiểm tra `GET` trả `404`). Nếu chạy ở môi trường offline/CI không có key R2 thật, in rõ `SKIPPED (live R2 credentials not configured)` và thoát mã `0`.
  - `scripts/qa-docker-dr-drill.ts`: Chạy `docker compose build web backup`, kiểm tra chạy `node scripts/seed.mjs` và `node scripts/seed-production-tenants.mjs` trong container, xác minh `/api/health` và `/api/internal/caddy-ask`, thực hiện dump `pg_dump | gzip` → restore vào DB test → đối chiếu `COUNT(*)` toàn bộ bảng cốt lõi.

- [ ] **Step 4: Chạy Load Benchmark trên PostgreSQL 16 + Web Vitals + Smoke Tests & Tối ưu nếu vượt SLA**
  - Start PG16: `docker compose -f docker-compose.dev.yml up -d db`
  - Run build + load benchmark: `npm run build && npm run qa:load`
  - Run web-vitals spec: `npm run qa:e2e:ui -- e2e/ui-ux/web-vitals-and-bundle.spec.ts`
  - Run R2 smoke (hoặc xác nhận skip sạch khi chưa cấu hình `.env` R2 thật): `npm run qa:smoke:r2`
  - Run Docker DR drill (nếu Docker daemon sẵn sàng trên máy): `npm run qa:docker`

- [ ] **Step 5: Commit Task 5**
  - `git add scripts/qa-*.ts e2e/ui-ux/web-vitals-and-bundle.spec.ts src/ prisma/`
  - `git commit -m "test(perf): add 500-VU PostgreSQL load benchmark, Web Vitals budgets, R2 smoke, and Docker DR drill"`

---

### Task 6: Tự động hóa GitHub Actions CI, Tổng hợp Báo cáo (`docs/QA_REPORT.md`), Merge `main` & Push

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `docs/QA_REPORT.md`
- Modify: `docs/STATUS.md`

- [ ] **Step 1: Tạo `.github/workflows/ci.yml`**
  - Trigger: `push` trên `main` và `pull_request` hướng về `main`.
  - Job 1 `verify-unit-security-build` (`ubuntu-latest`, Node 22): `actions/checkout@v4`, `actions/setup-node@v4` (cache npm), `npm ci`, `npx prisma generate`, `npx tsc --noEmit`, `npm test`, `npm run build`.
  - Job 2 `verify-e2e-ui-a11y` (`ubuntu-latest`, Node 22, phụ thuộc hoặc song song + build): `npm ci`, `npx prisma generate`, `npx playwright install --with-deps chromium`, `npm run build`, `npm run qa:e2e`, `actions/upload-artifact@v4` upload `playwright-report/` khi fail (`if: failure()`).

- [ ] **Step 2: Viết báo cáo `docs/QA_REPORT.md` bằng số liệu chạy thực tế**
  - Bảng tổng hợp kết quả từng tầng (Vitest Unit/Integration/Security + Playwright Functional/Security/UI/A11y/Chaos + Load Benchmark 500 HS trên PostgreSQL 16 + Docker/R2 Smoke).
  - Bảng số liệu hiệu năng thực tế (`p50`, `p95`, `p99`, `0% 5xx`, RSS memory, rotation split 30/70, bundle JS).
  - Nhật ký toàn bộ lỗi đã phát hiện trong quá trình QA và cách khắc phục triệt để trong `src/**`.
  - Checklist Go-Live cuối cùng trước khi trỏ DNS `loptoancomai` & `loptoancokimnga` trên VPS.

- [ ] **Step 3: Chạy Final Quality Gate trên nhánh `feat/phase-7-qa-suite` & cập nhật `docs/STATUS.md`**
  - Run after final edit:
    - `npx tsc --noEmit` (0 errors)
    - `npm test` (toàn bộ unit + integration + security Vitest tests PASS 100%)
    - `npm run build` (`next build --turbopack` exit 0)
    - `npm run qa:e2e` (toàn bộ Playwright E2E + Security RSC + Responsive + Zalo + WCAG 2.2 AA + Chaos PASS 100%)
    - `npm run qa:load` (toàn bộ 5 benchmark 500 HS đạt SLA)
  - Update `docs/STATUS.md` ghi kết quả kiểm thử thực tế, số lượng test files/tests/specs pass và tham chiếu [docs/QA_REPORT.md](./QA_REPORT.md).

- [ ] **Step 4: Commit, xác minh vệ sinh workspace, merge vào `main` & push**
  - Verify `cau-hoi-khao-sat-co-giao.html` and `docs/superpowers/**` are completely untouched (`git diff --name-only main`).
  - `git add .github/workflows/ci.yml docs/QA_REPORT.md docs/STATUS.md`
  - `git commit -m "chore(qa): add GitHub Actions CI, publish QA_REPORT.md, and update STATUS"`
  - `git checkout main && git merge --no-ff feat/phase-7-qa-suite -m "Merge feat/phase-7-qa-suite into main"`
  - `git branch -d feat/phase-7-qa-suite`
  - `git push origin main`
